// POST /api/profissional-assinar  com  Authorization: Bearer <access_token do Supabase>
//  { acao: 'assinar', plano: 'mensal'|'anual', forma: 'cartao'|'pix' }  -> cria a assinatura no Asaas e devolve o link
//                                                                         da fatura (o cartão é digitado na página do
//                                                                         Asaas; no PIX o Asaas oferece o Pix Automático)
//  { acao: 'cancelar' }                                                -> cancela a renovação (o anúncio fica até pago_ate)
//  { acao: 'pix_manual', pagamento_id }                                -> sem ASAAS_API_KEY: PIX copia e cola na chave da dona
import { env, json, erro, lerJson, usuarioDoToken, sbSelect, sbRpc, asaas, hojeSinop, soDigitos, uuidValido } from './_lib.js';
import { brCode } from './pix.js';

const PRECO = { mensal: 9.9, anual: 100 };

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
    const temAsaas = !!env('ASAAS_API_KEY');

    if (acao === 'pix_manual') {
      const id = corpo.pagamento_id;
      if (!uuidValido(id)) return erro(res, 400, 'Pagamento inválido.');
      const [g] = await sbSelect('prof_pagamentos', `id=eq.${id}&select=*`);
      if (!g || g.profissional_id !== user.id) return erro(res, 404, 'Pagamento não encontrado.');
      if (g.status !== 'pendente') return erro(res, 409, 'Este pagamento não está mais pendente.');
      const chave = env('PIX_CHAVE_MANUAL');
      if (!chave) return erro(res, 503, 'Pagamento ainda não configurado. Fale com o freelaSinop pelo WhatsApp.');
      const recebedor = env('PIX_NOME', 'FREELASINOP');
      return json(res, 200, { modo: 'manual', chave, recebedor, valor: Number(g.valor),
        copia_cola: brCode({ chave, valor: Number(g.valor), nome: recebedor, cidade: env('PIX_CIDADE', 'SINOP'), txid: g.id }) });
    }

    if (acao === 'cancelar') {
      if (p.asaas_assinatura && temAsaas) {
        try { await asaas(`/subscriptions/${p.asaas_assinatura}`, { method: 'DELETE' }); }
        catch (e) { if (!/not found|não encontrad/i.test(e.message)) throw e; }
      }
      await sbRpc('registrar_assinatura_prof', { p_prof: p.id, p_assinatura: null, p_cliente: null, p_forma: p.forma, p_plano: p.plano });
      return json(res, 200, { ok: true, pago_ate: p.pago_ate });
    }

    if (acao !== 'assinar') return erro(res, 400, 'Ação inválida.');
    const plano = corpo.plano === 'anual' ? 'anual' : 'mensal';
    const forma = corpo.forma === 'pix' ? 'pix' : 'cartao';
    if (!temAsaas) return json(res, 200, { modo: 'manual' }); // o app cai para o PIX manual

    // cliente no Asaas (com avisos de cobrança ligados: o Asaas manda a fatura por e-mail)
    const doc = soDigitos(p.documento);
    let cliente = p.asaas_cliente;
    if (!cliente) {
      const busca = await asaas(`/customers?cpfCnpj=${doc}&limit=1`);
      cliente = busca && busca.data && busca.data[0] ? busca.data[0].id : null;
      if (!cliente) {
        const novo = await asaas('/customers', { method: 'POST', body: {
          name: p.nome, cpfCnpj: doc, email: user.email || undefined, mobilePhone: soDigitos(p.whatsapp) || undefined,
          externalReference: p.id, notificationDisabled: false } });
        cliente = novo.id;
      }
    }
    // troca de plano/forma: cancela a assinatura anterior
    if (p.asaas_assinatura) {
      try { await asaas(`/subscriptions/${p.asaas_assinatura}`, { method: 'DELETE' }); } catch (e) { console.error('cancelar antiga', e.message); }
    }
    // Se ainda está no período pago/grátis, a 1ª cobrança vence no fim dele (pagar antes não perde dias: soma ao que falta).
    const hoje = hojeSinop();
    const vence = p.pago_ate && p.pago_ate > hoje ? p.pago_ate : hoje;
    const sub = await asaas('/subscriptions', { method: 'POST', body: {
      customer: cliente, billingType: forma === 'pix' ? 'PIX' : 'CREDIT_CARD', value: PRECO[plano],
      nextDueDate: vence, cycle: plano === 'anual' ? 'YEARLY' : 'MONTHLY',
      description: `freelaSinop – anúncio de profissional (${plano === 'anual' ? 'anual' : 'mensal'})`,
      externalReference: p.id } });
    await sbRpc('registrar_assinatura_prof', { p_prof: p.id, p_assinatura: sub.id, p_cliente: cliente, p_forma: forma, p_plano: plano });
    const pags = await asaas(`/subscriptions/${sub.id}/payments`);
    const primeira = pags && pags.data && pags.data[0];
    return json(res, 200, { modo: 'asaas', assinatura: sub.id, fatura: primeira ? primeira.invoiceUrl : null, vence });
  } catch (e) {
    console.error('api/profissional-assinar', e);
    return erro(res, 500, e && e.message ? e.message : 'Erro ao processar a assinatura.');
  }
}
