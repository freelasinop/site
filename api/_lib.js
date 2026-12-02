// Helpers compartilhados pelas funções da pasta /api (Vercel Serverless, Node 18+, sem dependências).
// Arquivos que começam com "_" não viram rota no Vercel.

export function env(nome, padrao = '') {
  const v = process.env[nome];
  return v === undefined || v === null || v === '' ? padrao : String(v).trim();
}

export function json(res, status, corpo) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(corpo));
}

export function erro(res, status, mensagem) {
  return json(res, status, { erro: mensagem });
}

// Lê o corpo JSON da requisição, seja ele já interpretado pelo Vercel, texto ou stream.
export async function lerJson(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  let texto = '';
  if (typeof req.body === 'string') texto = req.body;
  else if (Buffer.isBuffer(req.body)) texto = req.body.toString('utf8');
  else {
    texto = await new Promise((ok, falha) => {
      let acc = '';
      req.on('data', (c) => { acc += c; if (acc.length > 1e6) falha(new Error('Corpo muito grande.')); });
      req.on('end', () => ok(acc));
      req.on('error', falha);
    });
  }
  if (!texto) return {};
  try { return JSON.parse(texto); } catch { throw new Error('Corpo da requisição não é um JSON válido.'); }
}

function supabaseBase() {
  const url = env('SUPABASE_URL').replace(/\/+$/, '');
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) throw new Error('Servidor sem SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY configurados.');
  return { url, key };
}

function headersServico(extra = {}) {
  const { key } = supabaseBase();
  return { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...extra };
}

async function lerResposta(r) {
  const t = await r.text();
  if (!t) return null;
  try { return JSON.parse(t); } catch { return t; }
}

function mensagemDe(corpo, padrao) {
  if (corpo && typeof corpo === 'object') return corpo.message || corpo.msg || corpo.error_description || corpo.error || padrao;
  if (typeof corpo === 'string' && corpo) return corpo;
  return padrao;
}

// Confere o access token do usuário no Supabase Auth e devolve o usuário ({id, email, ...}) ou null.
export async function usuarioDoToken(req) {
  const h = req.headers?.authorization || req.headers?.Authorization || '';
  const m = /^Bearer\s+(.+)$/i.exec(String(h));
  if (!m) return null;
  const { url, key } = supabaseBase();
  const r = await fetch(`${url}/auth/v1/user`, { headers: { apikey: key, Authorization: `Bearer ${m[1]}` } });
  if (!r.ok) return null;
  const u = await lerResposta(r);
  return u && u.id ? u : null;
}

// REST do Supabase com a service role (ignora RLS – usar só depois de checar permissões).
export async function sbSelect(tabela, query) {
  const { url } = supabaseBase();
  const r = await fetch(`${url}/rest/v1/${tabela}?${query}`, { headers: headersServico() });
  const corpo = await lerResposta(r);
  if (!r.ok) throw new Error(mensagemDe(corpo, `Erro ao ler ${tabela}.`));
  return Array.isArray(corpo) ? corpo : [];
}

export async function sbUpdate(tabela, filtro, valores) {
  const { url } = supabaseBase();
  const r = await fetch(`${url}/rest/v1/${tabela}?${filtro}`, {
    method: 'PATCH', headers: headersServico({ Prefer: 'return=minimal' }), body: JSON.stringify(valores),
  });
  if (!r.ok) throw new Error(mensagemDe(await lerResposta(r), `Erro ao atualizar ${tabela}.`));
}

export async function sbRpc(funcao, params = {}) {
  const { url } = supabaseBase();
  const r = await fetch(`${url}/rest/v1/rpc/${funcao}`, { method: 'POST', headers: headersServico(), body: JSON.stringify(params) });
  const corpo = await lerResposta(r);
  if (!r.ok) throw new Error(mensagemDe(corpo, `Erro na função ${funcao}.`));
  return corpo;
}

// Chamada à API do Asaas.
export async function asaas(caminho, { method = 'GET', body } = {}) {
  const key = env('ASAAS_API_KEY');
  const base = env('ASAAS_BASE_URL', 'https://api.asaas.com/v3').replace(/\/+$/, '');
  const r = await fetch(`${base}${caminho}`, {
    method,
    headers: { access_token: key, 'Content-Type': 'application/json', 'User-Agent': 'freelaSinop' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const corpo = await lerResposta(r);
  if (!r.ok) {
    const det = corpo && Array.isArray(corpo.errors) && corpo.errors.length ? corpo.errors.map((e) => e.description).join(' ') : mensagemDe(corpo, '');
    throw new Error(`Asaas recusou a operação${det ? ': ' + det : '.'}`);
  }
  return corpo;
}

// Data de hoje no fuso de Sinop-MT, no formato AAAA-MM-DD.
export function hojeSinop() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Cuiaba' });
}

export const soDigitos = (s) => String(s || '').replace(/\D/g, '');
export const uuidValido = (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || ''));
