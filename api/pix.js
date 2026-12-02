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
      return json(res, 200, { modo: 'manual', chave, valor, pagamento_id: pag.id });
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
