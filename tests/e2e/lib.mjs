// Utilidades do harness E2E: navegador com CDNs interceptados, verificações de idioma e de layout no celular.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
export const SHOTS = path.join(AQUI, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const FAKE = n => fs.readFileSync(path.join(AQUI, 'fakes', n), 'utf8');

export const SINOP = { latitude: -11.8642, longitude: -55.5093 };
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
export const PDF = Buffer.from('%PDF-1.1\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
export const img = (nome = 'foto.png') => ({ name: nome, mimeType: 'image/png', buffer: PNG });
export const pdf = (nome = 'atestado.pdf') => ({ name: nome, mimeType: 'application/pdf', buffer: PDF });

// ---------- resultado ----------
export const R = { cenarios: [], atual: null, falhas: 0, ingles: new Map(), layout: [], errosJs: [] };
export function check(cond, msg, extra) {
  const c = R.atual;
  if (cond) { c.ok.push(msg); return true; }
  c.falhas.push(msg + (extra !== undefined ? ' → ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''));
  R.falhas++;
  console.log('    ✗ ' + msg + (extra !== undefined ? ' → ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 400) : ''));
  return false;
}
export async function cenario(nome, fn) {
  const filtro = process.env.E2E_SO;
  if (filtro && !filtro.split(',').some(f => nome.toLowerCase().includes(f.toLowerCase()))) return;
  const c = { nome, ok: [], falhas: [], erro: null };
  R.cenarios.push(c); R.atual = c;
  const t0 = Date.now();
  console.log('▶ ' + nome);
  try { await fn(); }
  catch (e) { c.erro = e; R.falhas++; console.log('    ✗ EXCEÇÃO: ' + (e.stack || e).toString().split('\n').slice(0, 4).join('\n      ')); }
  for (const p of paginasAbertas) { try { await p.screenshot({ path: path.join(SHOTS, 'falha-' + slug(nome) + '-' + p.__nome + '.png') }); } catch {} }
  console.log(`  ${c.falhas.length || c.erro ? '✗' : '✓'} ${c.ok.length} ok, ${c.falhas.length + (c.erro ? 1 : 0)} falha(s) (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  for (const ctx of contextosAbertos.splice(0)) await ctx.close().catch(() => {});
  paginasAbertas.length = 0;
}
export const slug = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase();

// ---------- navegador ----------
let browser = null, BASE = '';
const contextosAbertos = [], paginasAbertas = [];
export async function abrirNavegador(base) {
  BASE = base;
  browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--lang=pt-BR'] });
  return browser;
}
export async function fecharNavegador() { if (browser) await browser.close(); }

const ESPERADOS = /nominatim\.openstreetmap\.org/;
export async function novaPagina(nome, { mobile = false, geo = true, nominatim = null, sw = false } = {}) {
  const ctx = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1100, height: 900 },
    deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile,
    locale: 'pt-BR', timezoneId: 'America/Cuiaba', serviceWorkers: sw ? 'allow' : 'block',
    ...(geo ? { geolocation: SINOP, permissions: ['geolocation', 'clipboard-read', 'clipboard-write'] } : { permissions: [] })
  });
  contextosAbertos.push(ctx);
  await ctx.route('**/*', async route => {
    const u = route.request().url();
    if (u.startsWith(BASE)) return route.continue();
    const cors = { 'Access-Control-Allow-Origin': '*' };
    if (u.includes('@supabase/supabase-js')) return route.fulfill({ status: 200, contentType: 'text/javascript', headers: cors, body: FAKE('supabase.js') });
    if (/leaflet@[\d.]+\/dist\/leaflet\.js/.test(u)) return route.fulfill({ status: 200, contentType: 'text/javascript', headers: cors, body: FAKE('leaflet.js') });
    if (/leaflet@[\d.]+\/dist\/leaflet\.css/.test(u)) return route.fulfill({ status: 200, contentType: 'text/css', headers: cors, body: '' });
    if (u.includes('qrcode-generator')) return route.fulfill({ status: 200, contentType: 'text/javascript', headers: cors, body: FAKE('qrcode.js') });
    if (/fonts\.(googleapis|gstatic)\.com/.test(u)) return route.fulfill({ status: 200, contentType: 'text/css', headers: cors, body: '' });
    if (ESPERADOS.test(u)) {
      const n = ctx.__nominatim ?? nominatim;
      if (n === null) return route.abort('internetdisconnected');
      return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(n) });
    }
    if (/wa\.me|whatsapp/.test(u)) return route.fulfill({ status: 200, contentType: 'text/html', body: 'whatsapp' });
    if (u.startsWith('https://sdk.mercadopago.com/js/v2')) return route.fulfill({ status: 200, contentType: 'text/javascript', headers: cors, body: FAKE('mercadopago.js') });
    R.errosJs.push(`[${nome}] requisição externa inesperada: ${u}`);
    return route.abort('blockedbyclient');
  });
  await ctx.addInitScript(() => {
    window.__toasts = []; window.__toastsTodos = [];
    document.addEventListener('DOMContentLoaded', () => {
      const t = document.getElementById('toast'); if (!t) return;
      new MutationObserver(() => { const x = t.textContent; if (x) { window.__toasts.push(x); window.__toastsTodos.push(x); } })
        .observe(t, { childList: true, characterData: true, subtree: true });
    });
  });
  const page = await ctx.newPage();
  page.__nome = nome; page.__mobile = mobile;
  paginasAbertas.push(page);
  page.on('pageerror', e => { R.errosJs.push(`[${nome}] erro JS não tratado: ${e.message}`); console.log(`    ! [${nome}] pageerror: ${e.message}`); });
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/Failed to load resource.*(ERR_INTERNET_DISCONNECTED|ERR_BLOCKED_BY_CLIENT|status of 4\d\d)/.test(t)) return; // falhas de rede simuladas / respostas 4xx esperadas
    if (page.__offline && /Failed to load resource|ERR_INTERNET_DISCONNECTED|Failed to fetch/i.test(t)) return; // sem internet de propósito
    R.errosJs.push(`[${nome}] console.error: ${t}`); console.log(`    ! [${nome}] console.error: ${t.slice(0, 300)}`);
  });
  page.on('dialog', d => { R.errosJs.push(`[${nome}] diálogo nativo do navegador: ${d.message()}`); d.dismiss(); });
  return { ctx, page };
}

// ---------- esperas ----------
export async function toast(page, re, timeout = 8000) {
  const src = re instanceof RegExp ? re.source : String(re);
  try {
    await page.waitForFunction(s => window.__toasts.some(x => new RegExp(s, 'i').test(x)), src, { timeout });
    return true;
  } catch { return false; }
}
export async function limparToasts(page) { await page.evaluate(() => { window.__toasts.length = 0; }); }
export async function toasts(page) { return page.evaluate(() => window.__toasts.slice()); }
export const modal = page => page.locator('#modal .box');
export async function esperarModal(page, texto, timeout = 6000) {
  await page.waitForFunction(t => { const m = document.getElementById('modal'); return m && !m.hidden && m.textContent.includes(t); }, texto, { timeout });
}
export async function modalFechado(page, timeout = 6000) {
  try { await page.waitForFunction(() => document.getElementById('modal').hidden, null, { timeout }); return true; } catch { return false; }
}
export async function semSpinner(page) {
  await page.waitForFunction(() => !document.querySelector('#view .spin'), null, { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(150);
}
export async function textoView(page) { return (await page.locator('#view').innerText()).replace(/\s+/g, ' '); }

// ---------- idioma ----------
const INGLES = /\b(the|and|you|your|please|loading|error|errors|failed|failure|invalid|required|submit|cancel|save|password|sign ?in|sign ?up|log ?out|logout|upload|uploading|file|files|search|close|back|next|continue|confirm|delete|edit|settings|dashboard|user|users|account|welcome|success|warning|not found|request|seconds|try again|rate limit|expired|email|choose|select|unknown|network|retry|already|registered|credentials|should|must|with|this|that|from|have|has|been|is|are|was|were|undefined|null|NaN)\b|\[object Object\]/i;
const IGNORAR = /freelaSinop|WhatsApp|OpenStreetMap|Leaflet/g;
export async function idioma(page, tela) {
  const dados = await page.evaluate(() => {
    const vis = e => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
    const out = [['title', document.title]];
    const modal = document.getElementById('modal');
    out.push(['texto', document.body.innerText]);
    document.querySelectorAll('[placeholder],[aria-label],[alt],[title]').forEach(e => {
      if (!vis(e) && !e.closest('#modal:not([hidden])') && e.tagName !== 'svg') return;
      for (const a of ['placeholder', 'aria-label', 'alt', 'title']) { const v = e.getAttribute(a); if (v) out.push([a, v]); }
    });
    document.querySelectorAll('option').forEach(o => out.push(['option', o.textContent]));
    document.querySelectorAll('input[type=submit],input[type=button]').forEach(o => out.push(['value', o.value]));
    (window.__toastsTodos || []).forEach(t => out.push(['toast', t]));
    return out;
  });
  for (const [onde, txt] of dados) {
    for (const linha of String(txt || '').split('\n')) {
      const l = linha.replace(IGNORAR, '');
      const m = l.match(INGLES);
      if (m) {
        const k = `${onde}: "${linha.trim().slice(0, 160)}" (palavra: ${m[0]})`;
        if (!R.ingles.has(k)) { R.ingles.set(k, tela); check(false, `[idioma] ${tela}: texto suspeito em inglês`, k); }
      }
    }
  }
}

// ---------- layout no celular ----------
export async function layout(page, tela) {
  const probs = await page.evaluate(() => {
    const W = document.documentElement.clientWidth, out = [];
    const vis = e => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'; };
    const rolavel = e => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (/(auto|scroll)/.test(s.overflowX)) return true; } return false; };
    const desc = e => (e.id ? '#' + e.id : e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).join('.') : '')) + ' "' + (e.innerText || e.value || e.getAttribute('aria-label') || '').trim().slice(0, 40) + '"';
    for (const e of document.querySelectorAll('body *')) {
      if (!vis(e) || e.closest('svg') || e.closest('.cartao.tras, .cartao.meio')) continue; // cartões decorativos girados da página inicial
      const r = e.getBoundingClientRect();
      if ((r.right > W + 1 || r.left < -1) && !rolavel(e)) out.push('estoura a largura (' + Math.round(r.left) + '..' + Math.round(r.right) + ' de ' + W + '): ' + desc(e));
    }
    const alvo = [...document.querySelectorAll('button, a.btn, input, select, textarea, .tag, .price, h1, h2, h3, .who b')].filter(vis);
    for (let i = 0; i < alvo.length; i++) for (let j = i + 1; j < alvo.length; j++) {
      const a = alvo[i], b = alvo[j];
      if (a.contains(b) || b.contains(a)) continue;
      if (a.classList.contains('olho') || b.classList.contains('olho')) continue; // botão "Mostrar" fica de propósito dentro do campo de senha
      const mod = document.getElementById('modal');
      if (mod && !mod.hidden && (mod.contains(a) !== mod.contains(b))) continue; // o modal cobre a página de propósito
      const A = a.getBoundingClientRect(), B = b.getBoundingClientRect();
      const ix = Math.min(A.right, B.right) - Math.max(A.left, B.left), iy = Math.min(A.bottom, B.bottom) - Math.max(A.top, B.top);
      if (ix > 2 && iy > 2) {
        if (getComputedStyle(a).position === 'fixed' || getComputedStyle(b).position === 'fixed') continue;
        if (rolavel(a) && rolavel(b)) continue;
        out.push('sobreposição: ' + desc(a) + ' × ' + desc(b));
      }
    }
    return [...new Set(out)].slice(0, 12);
  });
  for (const p of probs) { R.layout.push(`${tela}: ${p}`); check(false, `[celular] ${tela}`, p); }
  return probs;
}

// Tela visitada: confere idioma, layout (no celular) e tira screenshot.
export async function tela(page, nome) {
  await page.waitForTimeout(120);
  await idioma(page, nome);
  if (page.__mobile) await layout(page, nome);
  await page.screenshot({ path: path.join(SHOTS, (page.__mobile ? 'cel-' : 'pc-') + slug(nome) + '.png'), fullPage: true }).catch(() => {});
}

// ---------- documentos válidos ----------
export function cpf(seed) {
  const b = String(100000000 + (seed * 7919) % 899999999).slice(0, 9).split('').map(Number);
  const dv = n => { let t = 0; for (let i = 0; i < n; i++) t += b[i] * (n + 1 - i); const d = (t * 10) % 11; return d === 10 ? 0 : d; };
  b.push(dv(9)); b.push(dv(10));
  return b.join('');
}
export function cnpj(seed) {
  const b = (String(10000000 + (seed * 104729) % 89999999) + '0001').split('').map(Number);
  const calc = n => { const w = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; let t = 0; for (let i = 0; i < n; i++) t += b[i] * w[i]; const r = t % 11; return r < 2 ? 0 : 11 - r; };
  b.push(calc(12)); b.push(calc(13));
  return b.join('');
}
export function diaLocal(offset) {
  const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Cuiaba' }));
  d.setDate(d.getDate() + offset);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
