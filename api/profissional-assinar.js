// POST /api/profissional-assinar  com  Authorization: Bearer <access_token do Supabase>
//  { acao: 'assinar_cartao', plano, token }      -> assinatura no CARTÃO sem precisar de conta no Mercado Pago: o cartão é
//                                                  digitado nos campos seguros do Mercado Pago (Brick) dentro do site, que
//                                                  devolvem só um token; o freelaSinop nunca vê o número do cartão
//  { acao: 'assinar', plano: 'mensal'|'anual' } -> (reserva, sem MP_PUBLIC_KEY) link do checkout do Mercado Pago
//  { acao: 'pix', pagamento_id }                 -> PIX do período (1 mês ou 1 ano) de um pagamento criado por
//                                                  criar_pagamento_prof. Sem MP_ACCESS_TOKEN: PIX manual na chave da dona
//  { acao: 'cancelar' }                          -> cancela a renovação no cartão (o anúncio fica até pago_ate)
import { env, json, erro, msgSegura, lerJson, usuarioDoToken, sbSelect, sbUpdate, sbRpc, mp, siteUrl, dataMP, hojeSinop, uuidValido } from './_lib.js';
import { brCode, pixMercadoPago } from './pix.js';

const PRECO = { mensal: 5, anual: 60 }; // só o mensal é oferecido; 'anual' fica para assinaturas antigas

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  if (req.method !== 'POST') return erro(res, 405, 'Use o método POST.');
  try {
    let corpo;
    try { corpo = await lerJson(req); } catch (e) { return erro(res, 400, e.message); }
    const user = await usuarioDoToken(req);
    if (!user) return erro(res, 401, 'Sessão expirada. Entre novamente.');
    const [p] = await sbSelect('profissionais', `id=eq.${user.id}&select=*`);
    if (!p) return erro(res, 400, 'Salve o seu anúncio antes de assinar.');
    const acao = corpo && corpo.acao;
    const temMP = !!env('MP_ACCESS_TOKEN');

    if (acao === 'pix' || acao === 'pix_manual') {
      const id = corpo.pagamento_id;
      if (!uuidValido(id)) return erro(res, 400, 'Pagamento inválido.');
      const [g] = await sbSelect('prof_pagamentos', `id=eq.${id}&select=*`);
      if (!g || g.profissional_id !== user.id) return erro(res, 404, 'Pagamento não encontrado.');
      if (g.status !== 'pendente') return erro(res, 409, 'Este pagamento não está mais pendente.');
      const valor = Number(g.valor);
      if (temMP) {
        const r = await pixMercadoPago({
          ref: 'p:' + g.id, valor, email: user.email, nome: p.nome, documento: p.documento,
          descricao: `freelaSinop – anúncio de profissional (${g.plano === 'anual' ? '1 ano' : '1 mês'})`,
          anterior: g.gateway_id ? { id: g.gateway_id, copia_cola: g.pix_copia_cola, qr_base64: g.pix_qr_base64 } : null,
        });
        await sbUpdate('prof_pagamentos', `id=eq.${g.id}`, { gateway_id: r.id, metodo: 'mp', pix_copia_cola: r.copia_cola, pix_qr_base64: r.qr_base64 });
        return json(res, 200, { modo: 'mp', valor, copia_cola: r.copia_cola, qr_base64: r.qr_base64 });
      }
      const chave = env('PIX_CHAVE_MANUAL');
      if (!chave) return erro(res, 503, 'Pagamento ainda não configurado. Fale com o freelaSinop em freelasinop.com.br/fale-conosco.');
      const recebedor = env('PIX_NOME', 'FREELASINOP');
      return json(res, 200, { modo: 'manual', chave, recebedor, valor,
        copia_cola: brCode({ chave, valor, nome: recebedor, cidade: env('PIX_CIDADE', 'SINOP'), txid: g.id }) });
    }

    if (acao === 'cancelar') {
      if (p.asaas_assinatura && temMP) {
        try { await mp(`/preapproval/${encodeURIComponent(p.asaas_assinatura)}`, { method: 'PUT', body: { status: 'cancelled' } }); }
        catch (e) { if (!/not found|cancel/i.test(e.message)) throw e; }
      }
      await sbRpc('registrar_assinatura_prof', { p_prof: p.id, p_assinatura: null, p_cliente: null, p_forma: p.forma, p_plano: p.plano, p_ativa: false });
      return json(res, 200, { ok: true, pago_ate: p.pago_ate });
    }

    if (acao !== 'assinar' && acao !== 'assinar_cartao') return erro(res, 400, 'Ação inválida.');
    if (!temMP) return erro(res, 503, 'O pagamento no cartão ainda não está disponível. Por enquanto, pague pelo PIX.');
    const plano = 'mensal'; // plano anual saiu em dez/2026

    // Troca de plano: cancela a assinatura anterior no cartão
    if (p.asaas_assinatura) {
      try { await mp(`/preapproval/${encodeURIComponent(p.asaas_assinatura)}`, { method: 'PUT', body: { status: 'cancelled' } }); }
      catch (e) { console.error('cancelar assinatura anterior', e.message); }
    }
    // Se ainda está no período pago/grátis, a 1ª cobrança só acontece no fim dele (o Mercado Pago exige end_date junto).
    const hoje = hojeSinop();
    const auto = { frequency: plano === 'anual' ? 12 : 1, frequency_type: 'months', transaction_amount: PRECO[plano], currency_id: 'BRL' };
    if (p.pago_ate && p.pago_ate > hoje) {
      const ini = new Date(p.pago_ate + 'T09:00:00-04:00');
      auto.start_date = dataMP(ini);
      auto.end_date = dataMP(new Date(ini.getTime() + 10 * 365 * 24 * 3600e3));
    }
    const inicio = p.pago_ate && p.pago_ate > hoje ? p.pago_ate : null;
    const base = {
      reason: `freelaSinop – anúncio de profissional (${plano === 'anual' ? 'anual' : 'mensal'})`,
      external_reference: 'a:' + p.id, auto_recurring: auto, back_url: siteUrl() + '/app.html#p/assinatura',
    };

    if (acao === 'assinar_cartao') {
      const token = String(corpo.token || '');
      if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return erro(res, 400, 'Cartão inválido. Confira os dados e tente de novo.');
      const email = String(corpo.email || user.email || '').trim();
      let sub;
      try {
        sub = await mp('/preapproval', { method: 'POST', body: { ...base, payer_email: email, card_token_id: token, status: 'authorized' } });
      } catch (e) {
        console.error('cartão recusado', e.message);
        return erro(res, 400, 'O Mercado Pago recusou o cartão. Confira os dados ou use outro cartão.');
      }
      const ativa = sub.status === 'authorized';
      await sbRpc('registrar_assinatura_prof', { p_prof: p.id, p_assinatura: sub.id, p_cliente: null, p_forma: 'cartao', p_plano: plano, p_ativa: ativa });
      if (!ativa) return erro(res, 400, 'O cartão não foi aceito. Confira os dados ou use outro cartão.');
      return json(res, 200, { modo: 'mp', ok: true, inicio });
    }

    const sub = await mp('/preapproval', { method: 'POST', body: { ...base, payer_email: user.email, status: 'pending' } });
    await sbRpc('registrar_assinatura_prof', { p_prof: p.id, p_assinatura: sub.id, p_cliente: null, p_forma: 'cartao', p_plano: plano, p_ativa: false });
    return json(res, 200, { modo: 'mp', link: sub.init_point, inicio });
  } catch (e) {
    console.error('api/profissional-assinar', e);
    return erro(res, 500, msgSegura(e, 'Não foi possível processar a assinatura agora. Tente de novo em instantes.'));
  }
}
