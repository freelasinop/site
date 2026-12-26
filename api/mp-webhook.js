// POST /api/mp-webhook  – notificações do Mercado Pago (Webhooks da aplicação).
// Configure em "Suas integrações › Webhooks": URL https://www.freelasinop.com.br/api/mp-webhook, eventos
// "Pagamentos" e "Planos e assinaturas"; a "assinatura secreta" vai em MP_WEBHOOK_SECRET.
// Nunca confia no corpo da notificação: busca o pagamento na API do Mercado Pago e confere valor e status.
import { json, lerJson, sbRpc, sbSelect, mp, assinaturaMPValida, uuidValido } from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { erro: 'Use o método POST.' });
  let corpo = {};
  try { corpo = await lerJson(req); } catch { corpo = {}; }
  const q = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  const dataId = String(q['data.id'] || q.id || (corpo.data && corpo.data.id) || '');
  const tipo = String(q.type || q.topic || corpo.type || corpo.topic || '');
  if (!assinaturaMPValida(req, dataId)) return json(res, 401, { erro: 'Assinatura inválida.' });
  if (!dataId) return json(res, 200, { ok: true, ignorado: 'sem id' });

  try {
    if (tipo === 'payment') return json(res, 200, await pagamento(dataId));
    if (tipo === 'subscription_authorized_payment') return json(res, 200, await cobrancaAssinatura(dataId));
    if (tipo === 'subscription_preapproval') return json(res, 200, await situacaoAssinatura(dataId));
    return json(res, 200, { ok: true, ignorado: tipo || 'sem tipo' });
  } catch (e) {
    console.error('mp-webhook', tipo, dataId, e && e.message);
    // Só responde 200 quando tentar de novo não muda nada. Em qualquer outra falha (banco ou Mercado Pago fora
    // do ar, chave errada) responde 500: o Mercado Pago reenvia o aviso e o pagamento é liberado depois.
    if (definitivo(e)) return json(res, 200, { ok: true, ignorado: 'sem nova tentativa' });
    return json(res, 500, { erro: 'Falha temporária. Envie o aviso de novo.' });
  }
}

// Aviso que não adianta repetir: id que não existe no Mercado Pago (ex.: "Simular notificação") ou pagamento
// que o nosso banco já deu por confirmado, cancelado ou inexistente.
function definitivo(e) {
  if (!e) return false;
  if (e.mpStatus === 404) return true;
  return !!e.publico && /já foi confirmado|foi cancelado|Pagamento não encontrado/i.test(e.message);
}

async function pagamento(id) {
  const p = await mp(`/v1/payments/${encodeURIComponent(id)}`);
  if (!p || p.status !== 'approved') return { ok: true, ignorado: 'status ' + (p && p.status) };
  const ref = String(p.external_reference || '');
  const pago = Number(p.transaction_amount);
  const [pref, uuid] = ref.includes(':') ? ref.split(':', 2) : ['c', ref];

  if (pref === 'c' && uuidValido(uuid)) {                      // contato ou plano do contratante
    const [g] = await sbSelect('pagamentos', `id=eq.${uuid}&select=valor,status`);
    if (!g) return { ok: true, ignorado: 'pagamento não encontrado' };
    if (pago + 0.001 < Number(g.valor)) return { ok: true, ignorado: 'valor menor que o devido' };
    if (g.status === 'pago') return { ok: true, repetido: true };
    await sbRpc('confirmar_pagamento', { p_pag: uuid });
    return { ok: true, confirmado: uuid };
  }
  if (pref === 'p' && uuidValido(uuid)) {                      // PIX do anúncio de profissional
    const [g] = await sbSelect('prof_pagamentos', `id=eq.${uuid}&select=valor,status`);
    if (!g) return { ok: true, ignorado: 'pagamento não encontrado' };
    if (pago + 0.001 < Number(g.valor)) return { ok: true, ignorado: 'valor menor que o devido' };
    if (g.status === 'pago') return { ok: true, repetido: true };
    await sbRpc('confirmar_pagamento_prof', { p_pag: uuid });
    return { ok: true, confirmado: uuid };
  }
  if (pref === 'a' && uuidValido(uuid)) {                      // cobrança da assinatura no cartão
    const [pr] = await sbSelect('profissionais', `id=eq.${uuid}&select=asaas_assinatura`);
    if (!pr) return { ok: true, ignorado: 'anúncio não encontrado' };
    // a cobrança pode chegar antes de a assinatura ser gravada no anúncio: pede para o Mercado Pago reenviar
    if (!pr.asaas_assinatura) throw new Error('assinatura ainda não gravada no anúncio');
    const r = await sbRpc('confirmar_pagamento_prof', { p_asaas_assinatura: pr.asaas_assinatura, p_asaas_payment: 'mp_' + p.id, p_valor: pago });
    return { ok: true, assinatura: r };
  }
  return { ok: true, ignorado: 'referência desconhecida' };
}

// Cada cobrança mensal/anual da assinatura. O mesmo pagamento pode chegar também pelo tópico "payment":
// os dois usam a chave "mp_<id do pagamento>", então ele só é contado uma vez.
async function cobrancaAssinatura(id) {
  const a = await mp(`/authorized_payments/${encodeURIComponent(id)}`);
  const pay = a && a.payment;
  if (!pay || pay.status !== 'approved' || !a.preapproval_id) return { ok: true, ignorado: 'cobrança não aprovada' };
  const r = await sbRpc('confirmar_pagamento_prof', { p_asaas_assinatura: a.preapproval_id, p_asaas_payment: 'mp_' + pay.id,
    p_valor: Number(a.transaction_amount) || null });
  return { ok: true, assinatura: r };
}

// Assinatura autorizada (cartão aceito) ou cancelada/pausada.
async function situacaoAssinatura(id) {
  const s = await mp(`/preapproval/${encodeURIComponent(id)}`);
  const ref = String(s && s.external_reference || '');
  const uuid = ref.startsWith('a:') ? ref.slice(2) : '';
  if (!uuidValido(uuid)) return { ok: true, ignorado: 'sem referência' };
  const [pr] = await sbSelect('profissionais', `id=eq.${uuid}&select=asaas_assinatura,plano`);
  if (!pr || pr.asaas_assinatura !== s.id) return { ok: true, ignorado: 'assinatura antiga' };
  const ativa = s.status === 'authorized';
  const plano = s.auto_recurring && Number(s.auto_recurring.frequency) === 12 ? 'anual' : 'mensal';
  await sbRpc('registrar_assinatura_prof', { p_prof: uuid, p_assinatura: s.id, p_cliente: null, p_forma: 'cartao', p_plano: plano, p_ativa: ativa });
  return { ok: true, assinatura: s.id, ativa };
}
