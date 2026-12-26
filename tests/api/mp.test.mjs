// Testa as funções de pagamento (/api/pix, /api/profissional-assinar, /api/mp-webhook) com o Mercado Pago
// e o Supabase simulados (fetch falso). Rodar: node tests/api/mp.test.mjs
import crypto from 'node:crypto';

process.env.SUPABASE_URL = 'https://sb.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
process.env.MP_WEBHOOK_SECRET = 'segredo-teste';
process.env.PIX_CHAVE_MANUAL = 'pix@freelasinop.com.br';

const UID = '11111111-1111-1111-1111-111111111111';
const PAG = '22222222-2222-2222-2222-222222222222';
const PPAG = '33333333-3333-3333-3333-333333333333';
let falhaRpc = null, falhaMP = 0, falhaBanco = false;
let db, chamadas, mpPagamentos, mpAuthorized, mpPreapproval;

function reset() {
  db = {
    pagamentos: [{ id: PAG, contratante_id: UID, tipo: 'contato', valor: 20, status: 'pendente', gateway_id: null }],
    contratantes: [{ id: UID, nome: 'Construtora Teste', documento: '52998224725' }],
    profissionais: [{ id: UID, nome: 'Carlos Souza', documento: '11144477735', pago_ate: '2099-01-10', asaas_assinatura: null, forma: null, plano: 'fundador' }],
    prof_pagamentos: [{ id: PPAG, profissional_id: UID, plano: 'mensal', valor: 9.9, status: 'pendente', gateway_id: null }],
  };
  chamadas = []; mpPagamentos = {}; mpAuthorized = {}; mpPreapproval = {};
}

const resp = (status, corpo) => new Response(corpo === undefined ? null : JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async (url, op = {}) => {
  const u = new URL(url), m = op.method || 'GET', body = op.body ? JSON.parse(op.body) : null;
  chamadas.push({ host: u.host, path: u.pathname + u.search, m, body, headers: op.headers || {} });
  if (u.host === 'sb.test') {
    if (falhaBanco) throw new TypeError('fetch failed');
    if (u.pathname === '/auth/v1/user') return resp(200, { id: UID, email: 'cliente@teste.com' });
    const tab = u.pathname.split('/').pop();
    if (u.pathname.startsWith('/rest/v1/rpc/')) return falhaRpc ? resp(falhaRpc.status, falhaRpc.corpo) : resp(200, { ok: true, rpc: tab, params: body });
    const id = (u.searchParams.get('id') || '').replace('eq.', '');
    const linhas = (db[tab] || []).filter(r => r.id === id);
    if (m === 'GET') return resp(200, linhas);
    if (m === 'PATCH') { linhas.forEach(r => Object.assign(r, body)); return resp(204); }
  }
  if (u.host === 'api.mercadopago.com') {
    if (falhaMP) return resp(falhaMP, { message: 'erro simulado' });
    if (u.pathname === '/v1/payments' && m === 'POST' && body.payer.identification && body.payer.identification.number === '39053344705') {
      return resp(400, { message: 'Error in Financial Identity Use Case' });
    }
    if (u.pathname === '/v1/payments' && m === 'POST') {
      const id = String(1000 + Object.keys(mpPagamentos).length);
      mpPagamentos[id] = { id: Number(id), status: 'pending', ...body, point_of_interaction: { transaction_data: { qr_code: '000201PIXMP' + id, qr_code_base64: 'QUJD' } } };
      return resp(201, mpPagamentos[id]);
    }
    let mm;
    if ((mm = u.pathname.match(/^\/v1\/payments\/(\w+)$/))) return mpPagamentos[mm[1]] ? resp(200, mpPagamentos[mm[1]]) : resp(404, { message: 'not found' });
    if ((mm = u.pathname.match(/^\/authorized_payments\/(\w+)$/))) return resp(200, mpAuthorized[mm[1]]);
    if (u.pathname === '/preapproval' && m === 'POST') {
      mpPreapproval.criada = body;
      if (body.card_token_id === 'tokenrecusado0000000') return resp(400, { message: 'Card token invalid' });
      return resp(201, { id: 'pre_1', init_point: 'https://www.mercadopago.com.br/subscriptions/checkout?preapproval_id=pre_1', status: body.status || 'pending' });
    }
    if ((mm = u.pathname.match(/^\/preapproval\/(\w+)$/))) { if (m === 'PUT') return resp(200, { id: mm[1], ...body }); return resp(200, mpPreapproval[mm[1]]); }
  }
  return resp(500, { message: 'rota não simulada ' + url });
};

const { default: pix } = await import('../../api/pix.js');
const { default: assinar } = await import('../../api/profissional-assinar.js');
const { default: webhook } = await import('../../api/mp-webhook.js');

async function chamar(h, { body, headers = {}, query, url = '/' } = {}) {
  const req = { method: 'POST', body, headers: { authorization: 'Bearer tok', ...headers }, query, url };
  let status = 0, saida = '';
  const res = { statusCode: 200, setHeader() {}, end(t) { status = this.statusCode; saida = t || ''; } };
  await h(req, res);
  return { status, json: saida ? JSON.parse(saida) : null };
}
function assinado(id, tipo) {
  const ts = String(Date.now()), rid = 'req-' + Math.random().toString(16).slice(2);
  const v1 = crypto.createHmac('sha256', process.env.MP_WEBHOOK_SECRET).update(`id:${String(id).toLowerCase()};request-id:${rid};ts:${ts};`).digest('hex');
  return { headers: { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': rid }, query: { 'data.id': String(id), type: tipo }, body: { type: tipo, data: { id: String(id) } } };
}

let ok = 0, falhas = 0;
const check = (c, msg, extra) => { if (c) { ok++; console.log('✓', msg); } else { falhas++; console.log('✗', msg, extra !== undefined ? JSON.stringify(extra) : ''); } };
const rpcs = () => chamadas.filter(c => c.path.startsWith('/rest/v1/rpc/'));

// 1) sem chave do Mercado Pago: PIX manual
reset(); delete process.env.MP_ACCESS_TOKEN;
let r = await chamar(pix, { body: { pagamento_id: PAG } });
check(r.status === 200 && r.json.modo === 'manual' && /^000201/.test(r.json.copia_cola), 'sem MP_ACCESS_TOKEN: PIX manual na chave da dona', r.json);
r = await chamar(assinar, { body: { acao: 'assinar', plano: 'mensal' } });
check(r.status === 503 && /PIX/.test(r.json.erro), 'sem chave: cartão indisponível, orienta usar PIX', r.json);

// 2) com chave: PIX do contato no Mercado Pago
process.env.MP_ACCESS_TOKEN = 'APP_USR-teste';
reset();
r = await chamar(pix, { body: { pagamento_id: PAG } });
const criado = chamadas.find(c => c.path === '/v1/payments' && c.m === 'POST');
check(r.status === 200 && r.json.modo === 'mp' && r.json.copia_cola.startsWith('000201PIXMP'), 'gera PIX do contato no Mercado Pago', r.json);
check(criado && criado.body.external_reference === 'c:' + PAG && criado.body.transaction_amount === 20 && criado.body.payment_method_id === 'pix', 'PIX com referência, valor e método certos', criado && criado.body);
check(criado && criado.body.payer.email === 'cliente@teste.com' && criado.body.payer.identification.type === 'CPF', 'pagador com e-mail e CPF', criado && criado.body.payer);
check(criado && /\/api\/mp-webhook$/.test(criado.body.notification_url) && /-04:00$/.test(criado.body.date_of_expiration), 'avisa o webhook e expira em 24 h (horário de Sinop)', criado && criado.body);
check(criado && criado.headers['X-Idempotency-Key'] && criado.headers.Authorization === 'Bearer APP_USR-teste', 'envia chave de idempotência e o token', criado && criado.headers);
check(db.pagamentos[0].gateway_id === '1000' && db.pagamentos[0].metodo === 'mp', 'guarda o id do pagamento do Mercado Pago', db.pagamentos[0]);
const antes = Object.keys(mpPagamentos).length;
r = await chamar(pix, { body: { pagamento_id: PAG } });
check(Object.keys(mpPagamentos).length === antes && r.json.copia_cola === '000201PIXMP1000', 'abrir de novo reaproveita o mesmo PIX (não duplica)', r.json);

// 3) webhook
r = await chamar(webhook, { headers: { 'x-signature': 'ts=1,v1=abc', 'x-request-id': 'x' }, query: { 'data.id': '1000', type: 'payment' }, body: {} });
check(r.status === 401, 'webhook com assinatura falsa é recusado', r);
r = await chamar(webhook, assinado('1000', 'payment'));
check(r.status === 200 && r.json.ignorado && !rpcs().length, 'PIX ainda pendente: não libera nada', r.json);
mpPagamentos['1000'].status = 'approved';
r = await chamar(webhook, assinado('1000', 'payment'));
let rp = rpcs().pop();
check(r.status === 200 && rp && rp.path.endsWith('/confirmar_pagamento') && rp.body.p_pag === PAG, 'PIX aprovado: confirma o pagamento do contato', r.json);
reset(); mpPagamentos['77'] = { id: 77, status: 'approved', transaction_amount: 5, external_reference: 'c:' + PAG };
r = await chamar(webhook, assinado('77', 'payment'));
check(!rpcs().length && /menor/.test(r.json.ignorado), 'valor pago menor que o devido não libera', r.json);
reset(); db.pagamentos[0].status = 'pago'; mpPagamentos['78'] = { id: 78, status: 'approved', transaction_amount: 20, external_reference: 'c:' + PAG };
r = await chamar(webhook, assinado('78', 'payment'));
check(!rpcs().length && r.json.repetido, 'aviso repetido de pagamento já confirmado não faz nada', r.json);

// 4) profissional: PIX do período
reset();
r = await chamar(assinar, { body: { acao: 'pix', pagamento_id: PPAG } });
const cp = chamadas.find(c => c.path === '/v1/payments' && c.m === 'POST');
check(r.status === 200 && r.json.modo === 'mp' && cp.body.external_reference === 'p:' + PPAG && cp.body.transaction_amount === 9.9, 'PIX do anúncio (R$ 9,90) no Mercado Pago', cp && cp.body);
mpPagamentos[String(cp ? 1000 : 0)].status = 'approved';
r = await chamar(webhook, assinado('1000', 'payment'));
rp = rpcs().pop();
check(rp && rp.path.endsWith('/confirmar_pagamento_prof') && rp.body.p_pag === PPAG, 'PIX do anúncio aprovado: soma o período', r.json);

// 5) profissional: assinatura no cartão
reset();
r = await chamar(assinar, { body: { acao: 'assinar', plano: 'anual' } });
const pre = mpPreapproval.criada;
check(r.status === 200 && /preapproval_id=pre_1/.test(r.json.link), 'assinatura no cartão devolve o link do checkout do Mercado Pago', r.json);
check(pre && pre.auto_recurring.frequency === 12 && pre.auto_recurring.transaction_amount === 100 && pre.auto_recurring.currency_id === 'BRL', 'anual: R$ 100 a cada 12 meses', pre && pre.auto_recurring);
check(pre && pre.auto_recurring.start_date.startsWith('2099-01-10') && pre.auto_recurring.end_date, 'no período grátis, a 1ª cobrança fica para o fim dele', pre && pre.auto_recurring);
check(pre && pre.external_reference === 'a:' + UID && pre.status === 'pending' && pre.payer_email === 'cliente@teste.com', 'assinatura com referência do profissional', pre);
rp = rpcs().pop();
check(rp && rp.body.p_assinatura === 'pre_1' && rp.body.p_ativa === false, 'guarda a assinatura, ainda sem ativar a renovação', rp && rp.body);
db.profissionais[0].asaas_assinatura = 'pre_1';
mpPreapproval.pre_1 = { id: 'pre_1', status: 'authorized', external_reference: 'a:' + UID, auto_recurring: { frequency: 12 } };
r = await chamar(webhook, assinado('pre_1', 'subscription_preapproval'));
rp = rpcs().pop();
check(rp && rp.body.p_ativa === true && rp.body.p_plano === 'anual', 'cartão aceito: renovação automática ligada', r.json);
mpAuthorized['5005'] = { id: 5005, preapproval_id: 'pre_1', transaction_amount: 100, payment: { id: 999, status: 'approved' } };
r = await chamar(webhook, assinado('5005', 'subscription_authorized_payment'));
rp = rpcs().pop();
check(rp && rp.path.endsWith('/confirmar_pagamento_prof') && rp.body.p_asaas_payment === 'mp_999' && rp.body.p_valor === 100, 'cobrança da assinatura aprovada: soma 1 ano (chave mp_<id>)', rp && rp.body);
mpPagamentos['999'] = { id: 999, status: 'approved', transaction_amount: 100, external_reference: 'a:' + UID };
r = await chamar(webhook, assinado('999', 'payment'));
rp = rpcs().pop();
check(rp && rp.body.p_asaas_payment === 'mp_999', 'o mesmo pagamento pelo tópico "payment" usa a mesma chave (o banco não soma duas vezes)', rp && rp.body);
r = await chamar(assinar, { body: { acao: 'cancelar' } });
const put = chamadas.find(c => c.path === '/preapproval/pre_1' && c.m === 'PUT');
rp = rpcs().pop();
check(put && put.body.status === 'cancelled' && rp.body.p_ativa === false, 'cancelar renovação cancela no Mercado Pago', put && put.body);

// 5b) Mercado Pago recusa o CPF do pagador: tenta de novo só com o e-mail
reset(); db.profissionais[0].documento = '39053344705';
r = await chamar(assinar, { body: { acao: 'pix', pagamento_id: PPAG } });
const tent = chamadas.filter(c => c.path === '/v1/payments' && c.m === 'POST');
check(r.status === 200 && r.json.copia_cola && tent.length === 2 && !tent[1].body.payer.identification && tent[0].headers['X-Idempotency-Key'] !== tent[1].headers['X-Idempotency-Key'],
  'CPF recusado ("Financial Identity"): gera o PIX só com o e-mail', { status: r.status, tent: tent.length });

// 6) cartão dentro do site (sem conta no Mercado Pago): token dos campos seguros
reset();
r = await chamar(assinar, { body: { acao: 'assinar_cartao', plano: 'mensal', token: 'x' } });
check(r.status === 400 && /Cartão inválido/.test(r.json.erro), 'token inválido é recusado', r.json);
r = await chamar(assinar, { body: { acao: 'assinar_cartao', plano: 'mensal', token: 'tokenrecusado0000000' } });
check(r.status === 400 && /recusou o cartão/.test(r.json.erro), 'cartão recusado pelo Mercado Pago: mensagem clara', r.json);
reset();
r = await chamar(assinar, { body: { acao: 'assinar_cartao', plano: 'mensal', token: 'abcdef0123456789abcdef', email: 'outro@teste.com' } });
const preC = mpPreapproval.criada;
check(r.status === 200 && r.json.ok && r.json.inicio === '2099-01-10', 'assinatura no cartão sem conta no Mercado Pago', r.json);
check(preC && preC.card_token_id === 'abcdef0123456789abcdef' && preC.status === 'authorized' && preC.payer_email === 'outro@teste.com' && preC.auto_recurring.transaction_amount === 9.9, 'usa o token do cartão e já autoriza (R$ 9,90/mês)', preC);
rp = rpcs().pop();
check(rp && rp.body.p_ativa === true && rp.body.p_forma === 'cartao' && rp.body.p_plano === 'mensal', 'renovação automática ligada na hora', rp && rp.body);

// 7) falha temporária: responde 500 para o Mercado Pago reenviar; aviso sem conserto: 200
const aprovado = () => { reset(); mpPagamentos['80'] = { id: 80, status: 'approved', transaction_amount: 20, external_reference: 'c:' + PAG }; };
const avisar = () => chamar(webhook, assinado('80', 'payment'));
aprovado(); falhaBanco = true; r = await avisar(); falhaBanco = false;
check(r.status === 500, 'banco fora do ar: responde 500 (o Mercado Pago reenvia)', r);
r = await avisar();
check(r.status === 200 && rpcs().pop().body.p_pag === PAG, 'no reenvio, o pagamento é confirmado', r);
aprovado(); falhaRpc = { status: 503, corpo: { message: 'timeout' } }; r = await avisar();
check(r.status === 500, 'banco falha na hora de confirmar: 500', r);
falhaRpc = { status: 400, corpo: { code: 'P0001', message: 'Acesso restrito à administração.' } }; r = await avisar();
check(r.status === 500, 'chave do servidor errada: 500 (não perde o pagamento)', r);
for (const m of ['Este pagamento já foi confirmado.', 'Este pagamento foi cancelado.']) {
  falhaRpc = { status: 400, corpo: { code: 'P0001', message: m } }; r = await avisar();
  check(r.status === 200, `"${m}": 200, não reenvia`, r);
}
falhaRpc = null; aprovado(); falhaMP = 503; r = await avisar(); falhaMP = 0;
check(r.status === 500, 'Mercado Pago fora do ar na consulta: 500', r);
reset(); r = await chamar(webhook, assinado('123456', 'payment'));
check(r.status === 200 && !rpcs().length, 'id inexistente (simulação do painel): 200, não libera nada', r);
reset(); mpPagamentos['81'] = { id: 81, status: 'approved', transaction_amount: 5, external_reference: 'a:' + UID };
r = await chamar(webhook, assinado('81', 'payment'));
check(r.status === 500, 'cobrança do cartão chega antes da assinatura: 500, tenta de novo', r);

console.log(`\n${ok} ok, ${falhas} falha(s)`);
process.exit(falhas ? 1 : 0);
