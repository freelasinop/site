// Servidor local do harness E2E: arquivos estáticos do site + imitação mínima de Supabase (auth, rpc,
// storage, select em pagamentos) + /api/config e /api/pix (PIX manual com o brCode() de api/pix.js).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { psql, q1, lit, rpc, comoUsuario } from './db.mjs';
import { brCode } from '../../api/pix.js';
// cabeçalho de segurança (CSP) igual ao publicado no Vercel
const CSP = (JSON.parse(fs.readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8')).headers[0].headers
  .find(h => h.key === 'Content-Security-Policy') || {}).value || '';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
export const RAIZ = path.resolve(AQUI, '../..');
const PIX_CHAVE = 'pix-teste@freelasinop.com.br';
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json', '.pdf': 'application/pdf', '.ico': 'image/x-icon', '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2' };

export const arquivos = new Map();       // "bucket/path" -> {tipo, dados}
export const linksRecuperacao = new Map(); // email -> uid
export const log = [];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(res, status, corpo) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(corpo));
}
function corpo(req) {
  return new Promise((ok, falha) => { const b = []; req.on('data', c => b.push(c)); req.on('end', () => ok(Buffer.concat(b))); req.on('error', falha); });
}
async function corpoJson(req) { const b = await corpo(req); try { return b.length ? JSON.parse(b.toString('utf8')) : {}; } catch { return {}; } }
function uidDe(req) {
  const t = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  return UUID.test(t) ? t : null;
}
const senhaHash = s => crypto.createHash('sha256').update('e2e:' + s).digest('hex');

async function usuario(uid) { return q1(`select to_jsonb(u) - 'senha' - 'confirmado' from auth.users u where id = ${lit(uid)}`); }

let MP_LIGADO = false; // liga a imitação do Mercado Pago (cartão no site) para um roteiro
async function rota(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = decodeURIComponent(url.pathname);

  if (p === '/__e2e/mp') { MP_LIGADO = url.searchParams.get('on') === '1'; return json(res, 200, { MP_LIGADO }); }
  if (p === '/api/config') return json(res, 200, { url: `http://${req.headers.host}`, anonKey: 'anon-e2e',
    ...(MP_LIGADO ? { pagamentoAuto: true, mpPublicKey: 'TEST-chave-publica' } : {}) });

  // ---------- auth ----------
  if (p === '/auth/signup' && req.method === 'POST') {
    const { email, password, confirmar } = await corpoJson(req);
    const e = String(email || '').trim().toLowerCase();
    if (await q1(`select to_jsonb(1) from auth.users where email = ${lit(e)}`)) return json(res, 422, { message: 'User already registered' });
    if (String(password || '').length < 6) return json(res, 422, { message: 'Password should be at least 6 characters.' });
    const id = crypto.randomUUID();
    await psql(`insert into auth.users (id, email, senha, confirmado) values (${lit(id)}, ${lit(e)}, ${lit(senhaHash(password))}, ${confirmar ? 'false' : 'true'})`);
    return json(res, 200, { user: { id, email: e }, confirmar: !!confirmar });
  }
  if (p === '/auth/login' && req.method === 'POST') {
    const { email, password } = await corpoJson(req);
    const u = await q1(`select jsonb_build_object('id', id, 'email', email, 'confirmado', confirmado) from auth.users where email = ${lit(String(email || '').trim().toLowerCase())} and senha = ${lit(senhaHash(password || ''))}`);
    if (!u) return json(res, 400, { message: 'Invalid login credentials' });
    if (!u.confirmado) return json(res, 400, { message: 'Email not confirmed' });
    delete u.confirmado;
    return json(res, 200, { user: u });
  }
  if (p === '/auth/user') {
    const uid = uidDe(req);
    if (uid && url.searchParams.get('confirmar')) await psql(`update auth.users set confirmado = true where id = ${lit(uid)}`);
    const u = uid && await usuario(uid);
    return u ? json(res, 200, { user: u }) : json(res, 401, { message: 'Auth session missing!' });
  }
  if (p === '/auth/update' && req.method === 'POST') {
    const uid = uidDe(req); if (!uid) return json(res, 401, { message: 'Auth session missing!' });
    const { password } = await corpoJson(req);
    if (String(password || '').length < 6) return json(res, 422, { message: 'Password should be at least 6 characters.' });
    await psql(`update auth.users set senha = ${lit(senhaHash(password))} where id = ${lit(uid)}`);
    return json(res, 200, { user: await usuario(uid) });
  }
  if (p === '/auth/recover' && req.method === 'POST') {
    const { email } = await corpoJson(req);
    const u = await q1(`select to_jsonb(id) from auth.users where email = ${lit(String(email || '').trim().toLowerCase())}`);
    if (u) linksRecuperacao.set(String(email).trim().toLowerCase(), u);
    return json(res, 200, {});
  }

  // ---------- rpc (PostgREST) ----------
  if (p.startsWith('/rpc/') && req.method === 'POST') {
    const nome = p.slice(5), params = await corpoJson(req), uid = uidDe(req);
    const r = await rpc(uid, nome, params);
    log.push({ nome, uid, params, erro: r.error && r.error.message });
    if (r.error) return json(res, r.status || 400, r.error);
    return json(res, 200, r.data);
  }

  // ---------- select em tabela (só o que o app usa: pagamentos.status) ----------
  if (p.startsWith('/table/')) {
    const tabela = p.slice(7), uid = uidDe(req);
    if (!/^[a-z_]+$/.test(tabela)) return json(res, 400, { message: 'bad table' });
    const cols = String(url.searchParams.get('select') || '*').split(',').map(s => s.trim()).filter(s => /^[a-z_*]+$/.test(s));
    const filtros = [...url.searchParams].filter(([k]) => k !== 'select' && /^[a-z_]+$/.test(k)).map(([k, v]) => `${k} = ${lit(v)}`);
    try {
      const txt = await comoUsuario(uid, `select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from (select ${cols.join(', ') || '*'} from public.${tabela}${filtros.length ? ' where ' + filtros.join(' and ') : ''}) t`);
      return json(res, 200, JSON.parse(txt));
    } catch (e) { return json(res, 400, { message: e.message, code: e.code }); }
  }

  // ---------- storage ----------
  if (p === '/storage/upload' && req.method === 'POST') {
    const uid = uidDe(req), bucket = url.searchParams.get('bucket'), caminho = url.searchParams.get('path') || '';
    const dados = await corpo(req);
    if (!uid) return json(res, 400, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' });
    if (!['fotos', 'provas'].includes(bucket)) return json(res, 400, { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' });
    if (caminho.split('/')[0] !== uid) return json(res, 400, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' });
    if (arquivos.has(bucket + '/' + caminho)) return json(res, 400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' });
    arquivos.set(bucket + '/' + caminho, { tipo: req.headers['content-type'] || 'application/octet-stream', dados, uid });
    return json(res, 200, { Key: bucket + '/' + caminho, path: caminho });
  }
  if (p.startsWith('/storage/public/') || p.startsWith('/storage/signed/')) {
    const chave = p.replace(/^\/storage\/(public|signed)\//, '');
    if (p.startsWith('/storage/public/') && !chave.startsWith('fotos/')) return json(res, 400, { message: 'Bucket not public' });
    const a = arquivos.get(chave);
    if (!a) return json(res, 404, { message: 'Object not found' });
    res.writeHead(200, { 'Content-Type': a.tipo }); return res.end(a.dados);
  }

  // ---------- /api/pix (modo manual, como na produção sem MP_ACCESS_TOKEN) ----------
  if (p === '/api/pix') {
    if (req.method !== 'POST') return json(res, 405, { erro: 'Use o método POST.' });
    const { pagamento_id } = await corpoJson(req), uid = uidDe(req);
    if (!UUID.test(String(pagamento_id || ''))) return json(res, 400, { erro: 'Informe um pagamento_id válido.' });
    if (!uid) return json(res, 401, { erro: 'Sessão expirada. Entre novamente.' });
    const pag = await q1(`select to_jsonb(p) from public.pagamentos p where id = ${lit(pagamento_id)}`);
    if (!pag || pag.contratante_id !== uid) return json(res, 404, { erro: 'Pagamento não encontrado.' });
    if (pag.status === 'pago') return json(res, 409, { erro: 'Este pagamento já foi confirmado.' });
    if (pag.status !== 'pendente') return json(res, 409, { erro: 'Este pagamento foi cancelado. Gere uma nova cobrança.' });
    const valor = Number(pag.valor);
    const copia_cola = brCode({ chave: PIX_CHAVE, valor, nome: 'FREELASINOP', cidade: 'SINOP', txid: pag.id });
    return json(res, 200, { modo: 'manual', chave: PIX_CHAVE, recebedor: 'FREELASINOP', copia_cola, valor, pagamento_id: pag.id });
  }

  // ---------- /api/profissional-assinar (modo manual: sem MP_ACCESS_TOKEN) ----------
  if (p === '/api/profissional-assinar') {
    if (req.method !== 'POST') return json(res, 405, { erro: 'Use o método POST.' });
    const corpo = await corpoJson(req), uid = uidDe(req);
    if (!uid) return json(res, 401, { erro: 'Sessão expirada. Entre novamente.' });
    const pr = await q1(`select to_jsonb(p) from public.profissionais p where id = ${lit(uid)}`);
    if (!pr) return json(res, 400, { erro: 'Salve o seu anúncio antes de assinar.' });
    if (corpo.acao === 'assinar') return json(res, 503, { erro: 'O pagamento no cartão ainda não está disponível. Por enquanto, pague pelo PIX.' });
    if (corpo.acao === 'cancelar') return json(res, 200, { ok: true });
    if (corpo.acao === 'assinar_cartao') {
      if (!MP_LIGADO) return json(res, 503, { erro: 'O pagamento no cartão ainda não está disponível.' });
      if (!/^[A-Za-z0-9_-]{16,64}$/.test(String(corpo.token || ''))) return json(res, 400, { erro: 'Cartão inválido. Confira os dados e tente de novo.' });
      await psql(`update public.profissionais set asaas_assinatura = 'pre_e2e', forma = 'cartao', renovar = true where id = ${lit(uid)}`);
      return json(res, 200, { modo: 'mp', ok: true, inicio: pr.pago_ate > new Date().toISOString().slice(0, 10) ? pr.pago_ate : null });
    }
    if (corpo.acao === 'pix_manual' || corpo.acao === 'pix') {
      const g = await q1(`select to_jsonb(g) from public.prof_pagamentos g where id = ${lit(corpo.pagamento_id)}`);
      if (!g || g.profissional_id !== uid) return json(res, 404, { erro: 'Pagamento não encontrado.' });
      const valor = Number(g.valor);
      return json(res, 200, { modo: 'manual', chave: PIX_CHAVE, recebedor: 'FREELASINOP', valor, copia_cola: brCode({ chave: PIX_CHAVE, valor, nome: 'FREELASINOP', cidade: 'SINOP', txid: g.id }) });
    }
    return json(res, 400, { erro: 'Ação inválida.' });
  }
  // ---------- rewrites do vercel.json ----------
  if (/^\/(p|avaliar)\/[^/]+$/.test(p)) {
    res.writeHead(200, { 'Content-Type': TIPOS['.html'], 'Cache-Control': 'no-store', 'Content-Security-Policy': CSP });
    return fs.createReadStream(path.join(RAIZ, 'profissionais.html')).pipe(res);
  }

  // ---------- estáticos (como o Vercel com cleanUrls: /app.html -> 308 /app) ----------
  if (p.endsWith('.html') && !p.startsWith('/storage/')) {
    const limpo = p === '/index.html' ? '/' : p.slice(0, -5);
    res.writeHead(308, { Location: limpo + url.search }); return res.end();
  }
  let arq = p === '/' ? '/index.html' : p;
  let full = path.join(RAIZ, path.normalize(arq));
  if (!full.startsWith(RAIZ) || /\/(\.git|tests|supabase)\//.test(full + '/')) { res.writeHead(404); return res.end('não encontrado'); }
  if (!fs.existsSync(full) && fs.existsSync(full + '.html')) full += '.html';
  if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Página não encontrada'); }
  const cab = { 'Content-Type': TIPOS[path.extname(full)] || 'application/octet-stream', 'Cache-Control': 'no-store' };
  if (full.endsWith('.html')) cab['Content-Security-Policy'] = CSP;  // mesmo cabeçalho do vercel.json
  res.writeHead(200, cab);
  fs.createReadStream(full).pipe(res);
}

export function iniciar(porta = 0) {
  const srv = http.createServer((req, res) => {
    rota(req, res).catch(e => { console.error('servidor:', e); if (!res.headersSent) json(res, 500, { message: String(e.message || e) }); });
  });
  return new Promise(ok => srv.listen(porta, '127.0.0.1', () => ok(srv)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const srv = await iniciar(Number(process.env.PORT || 8787));
  console.log('freelaSinop E2E em http://127.0.0.1:' + srv.address().port + '/app.html');
}
