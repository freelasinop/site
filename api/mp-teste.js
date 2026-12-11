// freelaSinop – teste da moderação: confere se o Mercado Pago aceita a assinatura no valor do anúncio.
// Cria uma assinatura "pendente" (sem cartão, nada é cobrado) e cancela na hora. Só para admin.
import { json, erro, usuarioDoToken, sbSelect, mp, env } from './_lib.js';

export default async function handler(req, res) {
  try {
    const user = await usuarioDoToken(req);
    if (!user) return erro(res, 401, 'Faça login.');
    const [pf] = await sbSelect('profiles', `id=eq.${encodeURIComponent(user.id)}&select=tipo,moderador`);
    if (!pf || (pf.tipo !== 'admin' && !pf.moderador)) return erro(res, 403, 'Só a moderação.');
    if (!env('MP_ACCESS_TOKEN')) return erro(res, 503, 'Mercado Pago não configurado.');
    const valor = Number(new URL(req.url, 'http://x').searchParams.get('valor') || 5);
    let sub;
    try {
      sub = await mp('/preapproval', { method: 'POST', body: {
        reason: 'freelaSinop – teste de valor (cancelada automaticamente)', external_reference: 'teste:' + Date.now(),
        payer_email: user.email, back_url: 'https://www.freelasinop.com.br/',
        auto_recurring: { frequency: 1, frequency_type: 'months', transaction_amount: valor, currency_id: 'BRL' }, status: 'pending' } });
    } catch (e) {
      return json(res, 200, { aceito: false, valor, motivo: e.message });
    }
    let cancelada = false;
    try { await mp(`/preapproval/${encodeURIComponent(sub.id)}`, { method: 'PUT', body: { status: 'cancelled' } }); cancelada = true; }
    catch (e) { console.error('cancelar teste', e.message); }
    return json(res, 200, { aceito: true, valor, status: sub.status, cancelada });
  } catch (e) {
    return erro(res, 500, e.message);
  }
}
