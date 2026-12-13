// POST /api/pix  { pagamento_id }  com  Authorization: Bearer <access_token do Supabase>
// Gera (ou reaproveita) a cobrança PIX de um pagamento pendente do contratante logado.
// Com MP_ACCESS_TOKEN: PIX do Mercado Pago, confirmado sozinho pelo /api/mp-webhook.
// Sem a chave: PIX manual na chave da dona (a moderação confirma).
import { env, json, erro, msgSegura, lerJson, usuarioDoToken, sbSelect, sbUpdate, mp, siteUrl, dataMP, soDigitos, uuidValido } from './_lib.js';

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  if (req.method !== 'POST') return erro(res, 405, 'Use o método POST.');

  try {
    let corpo;
    try { corpo = await lerJson(req); } catch (e) { return erro(res, 400, e.message); }
    const pagamentoId = corpo && corpo.pagamento_id;
    if (!uuidValido(pagamentoId)) return erro(res, 400, 'Informe um pagamento_id válido.');

    const user = await usuarioDoToken(req);
    if (!user) return erro(res, 401, 'Sessão expirada. Entre novamente.');

    const [pag] = await sbSelect('pagamentos', `id=eq.${pagamentoId}&select=*`);
    if (!pag || pag.contratante_id !== user.id) return erro(res, 404, 'Pagamento não encontrado.');
    if (pag.status === 'pago') return erro(res, 409, 'Este pagamento já foi confirmado.');
    if (pag.status !== 'pendente') return erro(res, 409, 'Este pagamento foi cancelado. Gere uma nova cobrança.');

    const valor = Number(pag.valor);

    if (!env('MP_ACCESS_TOKEN')) {
      const chave = env('PIX_CHAVE_MANUAL');
      if (!chave) return erro(res, 503, 'Pagamento por PIX ainda não configurado. Fale com o freelaSinop em freelasinop.com.br/fale-conosco.');
      const recebedor = env('PIX_NOME', 'FREELASINOP');
      const copiaCola = brCode({ chave, valor, nome: recebedor, cidade: env('PIX_CIDADE', 'SINOP'), txid: pag.id });
      return json(res, 200, { modo: 'manual', chave, recebedor, copia_cola: copiaCola, valor, pagamento_id: pag.id });
    }

    const [c] = await sbSelect('contratantes', `id=eq.${pag.contratante_id}&select=nome,documento`);
    if (!c) return erro(res, 400, 'Complete o cadastro do contratante antes de pagar.');
    const r = await pixMercadoPago({
      ref: 'c:' + pag.id, valor, email: user.email, nome: c.nome, documento: c.documento,
      descricao: pag.tipo === 'plano' ? 'freelaSinop – Plano Mensal' : 'freelaSinop – liberação de contato',
      anterior: pag.gateway_id ? { id: pag.gateway_id, copia_cola: pag.pix_copia_cola, qr_base64: pag.pix_qr_base64 } : null,
    });
    await sbUpdate('pagamentos', `id=eq.${pag.id}`, { gateway_id: r.id, metodo: 'mp', pix_copia_cola: r.copia_cola, pix_qr_base64: r.qr_base64 });
    return json(res, 200, { modo: 'mp', copia_cola: r.copia_cola, qr_base64: r.qr_base64, valor });
  } catch (e) {
    console.error('api/pix', e);
    return erro(res, 500, msgSegura(e, 'Não foi possível gerar o PIX agora. Tente de novo em instantes.'));
  }
}

// Cria (ou reaproveita, se ainda estiver valendo) um PIX no Mercado Pago. Vale 24 h.
// ref vai em external_reference: "c:<pagamento do contratante>" ou "p:<pagamento do profissional>".
export async function pixMercadoPago({ ref, valor, email, nome, documento, descricao, anterior }) {
  if (anterior && anterior.id && anterior.copia_cola) {
    try {
      const atual = await mp(`/v1/payments/${encodeURIComponent(anterior.id)}`);
      if (atual && atual.status === 'pending' && (!atual.date_of_expiration || new Date(atual.date_of_expiration) > new Date(Date.now() + 10 * 60e3))) {
        return { id: String(atual.id), copia_cola: anterior.copia_cola, qr_base64: anterior.qr_base64 };
      }
    } catch (e) { /* gera outro */ }
  }
  const doc = soDigitos(documento);
  const payer = { email };
  if (nome) payer.first_name = String(nome).slice(0, 60);
  if (doc.length === 11 || doc.length === 14) payer.identification = { type: doc.length === 11 ? 'CPF' : 'CNPJ', number: doc };
  const hora = Math.floor(Date.now() / 3600e3);
  const criar = (pagador, sufixo) => mp('/v1/payments', {
    method: 'POST',
    idem: ref + ':' + hora + sufixo, // repetir na mesma hora não cria PIX duplicado
    body: {
      transaction_amount: Number(Number(valor).toFixed(2)), description: descricao, payment_method_id: 'pix', payer: pagador,
      external_reference: ref, notification_url: siteUrl() + '/api/mp-webhook',
      date_of_expiration: dataMP(new Date(Date.now() + 24 * 3600e3)),
    },
  });
  let cobranca;
  try {
    cobranca = await criar(payer, '');
  } catch (e) {
    // O Mercado Pago recusa alguns CPFs/CNPJs do pagador ("Financial Identity", documento que não confere etc.).
    // O PIX não precisa do documento: tenta de novo só com o e-mail.
    if (!payer.identification) throw e;
    console.error('pix com documento recusado, tentando só com e-mail:', e.message);
    cobranca = await criar({ email }, ':e');
  }
  const td = cobranca && cobranca.point_of_interaction && cobranca.point_of_interaction.transaction_data;
  if (!td || !td.qr_code) throw Object.assign(new Error('O Mercado Pago não devolveu o código PIX. Tente de novo em instantes.'), { publico: true });
  return { id: String(cobranca.id), copia_cola: td.qr_code, qr_base64: td.qr_code_base64 || null };
}

// ---------------------------------------------------------------------
// PIX "copia e cola" estático (BR Code, padrão EMV do Banco Central) com valor e identificador.
// ---------------------------------------------------------------------
function semAcento(t) { return String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase(); }
function campo(id, valor) { const v = String(valor); return id + String(v.length).padStart(2, '0') + v; }

// Ajusta a chave ao formato do PIX: e-mail minúsculo, telefone +55..., CPF/CNPJ só dígitos, aleatória como está.
export function normalizarChave(chave) {
  const c = String(chave || '').trim();
  if (c.includes('@')) return c.toLowerCase();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(c)) return c.toLowerCase();
  const d = c.replace(/\D/g, '');
  if (c.startsWith('+')) return '+' + d;
  if (d.length === 14) return d;                                        // CNPJ
  if (d.length === 13 && d.startsWith('55')) return '+' + d;           // telefone com DDI
  if (d.length === 11 && !c.includes('.') && (/[()\s]/.test(c) || !cpfValido(d)) && d[2] === '9') return '+55' + d; // telefone
  return d || c;                                                       // CPF
}

function cpfValido(s) {
  if (!/^\d{11}$/.test(s) || /^(\d)\1+$/.test(s)) return false;
  const dv = n => { let t = 0; for (let i = 0; i < n; i++) t += +s[i] * (n + 1 - i); return (t * 10) % 11 % 10; };
  return dv(9) === +s[9] && dv(10) === +s[10];
}

export function crc16(txt) {
  let crc = 0xffff;
  for (let i = 0; i < txt.length; i++) {
    crc ^= txt.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function brCode({ chave, valor, nome, cidade, txid }) {
  const conta = campo('00', 'br.gov.bcb.pix') + campo('01', normalizarChave(chave));
  const id = String(txid || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***';
  let p = campo('00', '01') + campo('26', conta) + campo('52', '0000') + campo('53', '986');
  if (Number(valor) > 0) p += campo('54', Number(valor).toFixed(2));
  p += campo('58', 'BR') + campo('59', semAcento(nome).slice(0, 25) || 'FREELASINOP') +
    campo('60', semAcento(cidade).slice(0, 15) || 'SINOP') + campo('62', campo('05', id)) + '6304';
  return p + crc16(p);
}
