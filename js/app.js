// Roteador da SPA: autenticação, perfil e carregamento do módulo de cada tipo de usuário.
import { sb, rpc } from './sb.js';
import * as ui from './ui.js';
import * as auth from './auth.js';

const $ = s => document.querySelector(s);
const view = $('#view'), tabs = $('#tabs'), who = $('#who');
const PREFIX = { trabalhador: 't', contratante: 'c', admin: 'a' };
const MODULE = { trabalhador: './trabalhador.js', contratante: './contratante.js', admin: './admin.js' };
const AUTH_ROUTES = ['entrar', 'criar', 'esqueci', 'nova-senha'];

let user = null, perfil = null, mod = null, modTipo = null, rendering = 0, recovery = false;

$('#brand').innerHTML = ui.LOGO_SVG + '<div>freela<span>Sinop</span></div>';
$('#brand').addEventListener('click', e => { e.preventDefault(); go(user ? '#' : '#entrar'); });

function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }

// "#entrar?perfil=contratante" vindo da página inicial: guarda a intenção.
function lerHash() {
  let h = location.hash.replace(/^#/, '');
  const [path, q] = h.split('?');
  if (q) { const p = new URLSearchParams(q).get('perfil'); if (p) try { localStorage.setItem('fs-perfil', p); } catch (e) {} }
  // Link de recuperação de senha do Supabase chega como "#access_token=...&type=recovery"
  // Link vencido ou já usado: "#error=access_denied&error_code=otp_expired&error_description=..."
  if (/error_code=|error_description=/.test(h)) {
    const p = new URLSearchParams(h.replace(/^.*?(error)/, '$1'));
    setTimeout(() => ui.toast(ui.traduzErro(p.get('error_code') || p.get('error_description') || 'expired')), 300);
    history.replaceState(null, '', location.pathname + '#entrar');
    return 'entrar';
  }
  if (/type=recovery/.test(h)) return 'nova-senha';
  if (/access_token=/.test(h)) return '';
  return path;
}

async function carregarPerfil() {
  perfil = await rpc('meu_perfil');
  if (!perfil || typeof perfil !== 'object') perfil = { tipo: null, dados: null };
}

function cabecalho() {
  if (!user) { who.innerHTML = ''; return; }
  const nome = perfil?.dados?.nome || (perfil?.tipo === 'admin' ? 'Moderação' : user.email || '');
  const outro = perfil?.tipo === 'trabalhador' ? 'contratante' : perfil?.tipo === 'contratante' ? 'trabalhador' : null;
  who.innerHTML = `<b title="${ui.esc(nome)}">${ui.esc(String(nome).split(' ')[0])}</b>` +
    (outro ? `<button class="btn ghost sm" id="trocar" type="button" title="Trocar de perfil">${outro === 'contratante' ? 'Quero contratar' : 'Quero trabalhar'}</button>` : '') +
    `<button class="linkbtn" id="sair" type="button">Sair</button>`;
  $('#sair').addEventListener('click', async () => {
    await sb.auth.signOut(); user = null; perfil = null; mod = null; modTipo = null; tabs.innerHTML = ''; go('#entrar');
  });
  const tr = $('#trocar');
  if (tr) tr.addEventListener('click', () => ui.busy(tr, async () => {
    await rpc('definir_tipo', { p_tipo: outro });
    await carregarPerfil(); cabecalho();
    ui.toast(outro === 'contratante' ? 'Modo contratar: publique vagas e libere contatos.' : 'Modo trabalhar: veja as vagas perto de você.');
    go('#' + PREFIX[outro] + '/');
  }));
}

async function onLogin() {
  recovery = false;
  const { data } = await sb.auth.getUser(); user = data?.user || null;
  if (!user) { go('#entrar'); return; }
  await carregarPerfil(); cabecalho();
  go(perfil.tipo ? '#' + PREFIX[perfil.tipo] + '/' : '#cadastro-tipo');
}

const ctx = () => ({ sb, rpc, user, perfil, ui, go, refresh });
async function refresh() { await carregarPerfil(); cabecalho(); await route(); }

async function route() {
  const meu = ++rendering;
  const path = lerHash();
  ui.closeModal();
  try {
    // Link de "esqueci a senha": fica na tela de senha nova até salvar (o supabase-js pode limpar o hash da URL
    // e a carga inicial da página chega depois do evento PASSWORD_RECOVERY).
    if (path === 'nova-senha' || recovery) {
      tabs.innerHTML = '';
      auth.render('nova-senha', view, { sb, go, onLogin }); return;
    }
    if (!user) {
      tabs.innerHTML = ''; cabecalho();
      auth.render(AUTH_ROUTES.includes(path) ? path : 'entrar', view, { sb, go, onLogin }); return;
    }
    if (!perfil) { view.innerHTML = ui.spinner(); await carregarPerfil(); cabecalho(); }
    if (!perfil.tipo) { tabs.innerHTML = ''; auth.renderTipo(view, { rpc, onLogin }); return; }
    if (AUTH_ROUTES.includes(path) || path === 'cadastro-tipo') { go('#' + PREFIX[perfil.tipo] + '/'); return; }

    const pre = PREFIX[perfil.tipo];
    if (modTipo !== perfil.tipo) { mod = await import(MODULE[perfil.tipo]); modTipo = perfil.tipo; }
    if (meu !== rendering) return;
    const abas = mod.abas || [];
    let [p, rota] = path.split('/');
    const temAba = r => abas.some(a => a[0] === r);
    const abaPerfil = temAba('perfil') ? 'perfil' : null;
    if (p !== pre || !temAba(rota)) rota = (perfil.tipo !== 'admin' && !perfil.dados && abaPerfil) ? abaPerfil : abas[0]?.[0];
    if (perfil.tipo !== 'admin' && !perfil.dados && abaPerfil && rota !== abaPerfil) {
      ui.toast('Complete seu cadastro para continuar.'); rota = abaPerfil;
    }
    if (location.hash !== '#' + pre + '/' + rota) history.replaceState(null, '', '#' + pre + '/' + rota);
    tabs.innerHTML = abas.map(([k, t]) => `<button type="button" data-tab="${ui.esc(k)}" class="${k === rota ? 'on' : ''}" ${k === rota ? 'aria-current="page"' : ''}>${ui.esc(t)}</button>`).join('');
    tabs.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => go('#' + pre + '/' + b.dataset.tab)));
    // Cada tela desenha num contêiner próprio: se a pessoa trocar de aba antes de uma tela lenta terminar
    // de carregar, a tela antiga escreve num elemento que já saiu da página e não sobrescreve a nova.
    const alvo = document.createElement('div');
    alvo.innerHTML = ui.spinner();
    view.replaceChildren(alvo);
    await mod.render(rota, alvo, ctx());
    if (meu !== rendering) return;
    window.scrollTo(0, 0);
  } catch (e) {
    console.error(e);
    if (meu !== rendering) return;
    view.innerHTML = ui.empty(`<b>Não foi possível carregar.</b><span>${ui.esc(ui.traduzErro(e))}</span><button class="btn" type="button" id="retry">Tentar de novo</button>`);
    const r = view.querySelector('#retry'); if (r) r.addEventListener('click', () => route());
    ui.toast(ui.traduzErro(e));
  }
}

$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') ui.closeModal(); });
// Todo campo de arquivo que aparecer (telas e modais) ganha botão e texto em português.
new MutationObserver(() => ui.arquivosEmPortugues(document.body)).observe(document.body, { childList: true, subtree: true });
document.addEventListener('keydown', e => { if (e.key === 'Escape') ui.closeModal(); });
window.addEventListener('hashchange', route);

sb.auth.onAuthStateChange((evt, session) => {
  if (evt === 'PASSWORD_RECOVERY') { recovery = true; user = session?.user || user; route(); }
  if (evt === 'SIGNED_OUT') { user = null; perfil = null; recovery = false; }
});

(async () => {
  try {
    const { data } = await sb.auth.getSession();
    user = data?.session?.user || null;
    if (user) { await carregarPerfil(); cabecalho(); }
  } catch (e) { console.error(e); ui.toast('Sem conexão com o servidor.'); }
  route();
})();
