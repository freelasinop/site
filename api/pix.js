// POST /api/pix  { pagamento_id }  com  Authorization: Bearer <access_token do Supabase>
// Gera (ou reaproveita) a cobrança PIX de um pagamento pendente do contratante logado.
// Com ASAAS_API_KEY: cobrança automática no Asaas. Sem a chave: PIX manual na chave da dona.
import { env, json, erro, lerJson, usuarioDoToken, sbSelect, sbUpdate, asaas, hojeSinop, soDigitos, uuidValido } from './_lib.js';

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

    if (!env('ASAAS_API_KEY')) {
      const chave = env('PIX_CHAVE_MANUAL');
      if (!chave) return erro(res, 503, 'Pagamento por PIX ainda não configurado. Fale com o freelaSinop pelo WhatsApp.');
      const recebedor = env('PIX_NOME', 'FREELASINOP');
      const copiaCola = brCode({ chave, valor, nome: recebedor, cidade: env('PIX_CIDADE', 'SINOP'), txid: pag.id });
      return json(res, 200, { modo: 'manual', chave, recebedor, copia_cola: copiaCola, valor, pagamento_id: pag.id });
    }

    // Já existe cobrança no Asaas para este pagamento: reaproveita.
    if (pag.asaas_id && pag.pix_copia_cola) {
      return json(res, 200, { modo: 'asaas', copia_cola: pag.pix_copia_cola, qr_base64: pag.pix_qr_base64, valor });
    }

    let asaasId = pag.asaas_id;
    if (!asaasId) {
      const [c] = await sbSelect('contratantes', `id=eq.${pag.contratante_id}&select=nome,documento,whatsapp`);
      if (!c) return erro(res, 400, 'Complete o cadastro do contratante antes de pagar.');
      const doc = soDigitos(c.documento);
      if (doc.length !== 11 && doc.length !== 14) return erro(res, 400, 'CPF ou CNPJ do cadastro inválido.');

      const busca = await asaas(`/customers?cpfCnpj=${doc}&limit=1`);
      let clienteId = busca && Array.isArray(busca.data) && busca.data[0] ? busca.data[0].id : null;
      if (!clienteId) {
        const novo = await asaas('/customers', {
          method: 'POST',
          body: { name: c.nome, cpfCnpj: doc, mobilePhone: soDigitos(c.whatsapp) || undefined, notificationDisabled: true },
        });
        clienteId = novo.id;
      }

      const descricao = pag.tipo === 'plano' ? 'freelaSinop – Plano Mensal' : 'freelaSinop – liberação de contato';
      const cobranca = await asaas('/payments', {
        method: 'POST',
        body: { customer: clienteId, billingType: 'PIX', value: valor, dueDate: hojeSinop(), description: descricao, externalReference: pag.id },
      });
      asaasId = cobranca.id;
      // Grava o id logo, para não duplicar a cobrança se o QR falhar.
      await sbUpdate('pagamentos', `id=eq.${pag.id}`, { asaas_id: asaasId, metodo: 'asaas' });
    }

    const qr = await asaas(`/payments/${asaasId}/pixQrCode`);
    const copiaCola = qr && qr.payload;
    const qrBase64 = qr && qr.encodedImage;
    if (!copiaCola) return erro(res, 502, 'O Asaas não devolveu o código PIX. Tente de novo em instantes.');

    await sbUpdate('pagamentos', `id=eq.${pag.id}`, { asaas_id: asaasId, metodo: 'asaas', pix_copia_cola: copiaCola, pix_qr_base64: qrBase64 });
    return json(res, 200, { modo: 'asaas', copia_cola: copiaCola, qr_base64: qrBase64, valor });
  } catch (e) {
    console.error('api/pix', e);
    return erro(res, 500, e && e.message ? e.message : 'Erro ao gerar o PIX.');
  }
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
