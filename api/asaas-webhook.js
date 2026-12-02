// POST /api/asaas-webhook  – notificações do Asaas.
// Configure no Asaas: URL https://freelasinop.com.br/api/asaas-webhook e o mesmo token de ASAAS_WEBHOOK_TOKEN.
// Sempre responde 200 quando o token é válido (o Asaas pausa a fila se receber erro).
import { env, json, lerJson, sbRpc, uuidValido } from './_lib.js';

const EVENTOS_PAGO = new Set(['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED']);

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { erro: 'Use o método POST.' });

  const esperado = env('ASAAS_WEBHOOK_TOKEN');
  const recebido = req.headers?.['asaas-access-token'] || '';
  if (!esperado || recebido !== esperado) return json(res, 401, { erro: 'Token inválido.' });

  let evento;
  try { evento = await lerJson(req); } catch { return json(res, 200, { ok: true, ignorado: 'corpo inválido' }); }

  const tipo = evento && evento.event;
  const ref = evento && evento.payment && evento.payment.externalReference;
  if (!EVENTOS_PAGO.has(tipo)) return json(res, 200, { ok: true, ignorado: tipo || 'sem evento' });
  if (!uuidValido(ref)) return json(res, 200, { ok: true, ignorado: 'sem externalReference' });

  try {
    await sbRpc('confirmar_pagamento', { p_pag: ref });
    return json(res, 200, { ok: true, confirmado: ref });
  } catch (e) {
    // Ex.: pagamento já confirmado antes (evento repetido). Registra e responde 200 (idempotente).
    console.error('asaas-webhook', ref, e && e.message);
    return json(res, 200, { ok: true, aviso: e && e.message ? e.message : 'falha ao confirmar' });
  }
}
