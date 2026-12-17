// Roteador da SPA: autenticação, perfil e carregamento do módulo de cada tipo de usuário.
import { sb, rpc } from './sb.js';
import * as ui from './ui.js';
import * as auth from './auth.js';
import { salvarCache, lerCache, limparCaches, ehErroDeRede, sincronizarCheckins, filaParaEnviar } from './offline.js';
import { upload } from './sb.js';
import { ligarSino } from './notificacoes.js';

const $ = s => document.querySelector(s);
const view = $('#view'), tabs = $('#tabs'), who = $('#who');
const PREFIX = { trabalhador: 't', contratante: 'c', admin: 'a', profissional: 'p' };
const MODULE = { trabalhador: './trabalhador.js', contratante: './contratante.js', admin: './admin.js', profissional: './profissional.js' };
const AUTH_ROUTES = ['entrar', 'criar', 'esqueci', 'nova-senha'];

let user = null, perfil = null, mod = null, modTipo = null, rendering = 0, recovery = false, semRede = false;

$('#brand').innerHTML = ui.LOGO_SVG + '<div>freela<span>Sinop</span></div>';
$('#brand').addEventListener('click', e => { e.preventDefault(); go(user ? '#' : '#entrar'); });

function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }

// "#entrar?perfil=contratante" vindo da página inicial: guarda a intenção.
function lerHash() {
  let h = location.hash.replace(/^#/, '');
  const [path, q] = h.split('?');
  // com perfil: abre aquele cadastro; "#criar" sem perfil (link antigo ou botão Cadastre-se): sempre a 1ª pergunta
  const pq = q ? new URLSearchParams(q).get('perfil') : null;
  try {
    if (pq) { localStorage.setItem('fs-perfil', pq); if (pq === 'ambos') localStorage.setItem('fs-ambos', '1'); else localStorage.removeItem('fs-ambos'); }
    else if (path === 'criar') { localStorage.removeItem('fs-perfil'); localStorage.removeItem('fs-ambos'); }
  } catch (e) { /* */ }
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
  try {
    perfil = await rpc('meu_perfil');
    if (window.FS_VERSAO) rpc('registrar_versao', { p_versao: window.FS_VERSAO }).catch(() => {});
    if (!perfil || typeof perfil !== 'object') perfil = { tipo: null, dados: null };
    aplicarModo();
    if (user) { salvarCache('perfil-' + user.id, perfil); try { localStorage.setItem('fs-usuario', JSON.stringify({ id: user.id, email: user.email })); } catch (e) {} }
  } catch (e) {
    const c = user && ehErroDeRede(e) ? lerCache('perfil-' + user.id) : null;
    if (!c) throw e;
    perfil = c.v; aplicarModo(); semRede = true; avisoRede();
  }
}

// Moderador (sem ser conta só de moderação): alterna entre o próprio perfil e a moderação.
const modoModeracao = () => { try { return sessionStorage.getItem('fs-modo') === 'mod'; } catch (e) { return false; } };
function aplicarModo() {
  if (!perfil || !perfil.moderador || perfil.tipo === 'admin') return;
  if (modoModeracao() || !perfil.tipo) perfil = { ...perfil, tipoReal: perfil.tipo, tipo: 'admin' };
}

// Faixa "sem internet" e envio automático dos check-ins guardados quando a internet volta.
function avisoRede() {
  let el = $('#semrede');
  const off = !navigator.onLine || semRede;
  if (!off) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'semrede'; el.className = 'semrede'; el.setAttribute('role', 'status'); document.body.prepend(el); }
  const n = filaParaEnviar().filter(x => !x.uid || !user || x.uid === user.id).length;
  el.textContent = 'Sem internet. ' + (n ? `${n} check-in guardado no aparelho: será enviado quando a internet voltar.` : 'Você ainda pode ver suas diárias e fazer check-in.');
}
async function enviarPendentes() {
  // Envia mesmo no modo "contratar": o check-in é da conta, não do perfil aberto. Não envia com usuário só do
  // cache (aberto sem internet): o banco recusaria sem sessão.
  if (!user || semRede || !filaParaEnviar().length || !navigator.onLine) return;
  const r = await sincronizarCheckins(rpc, upload, user.id);
  if (r.enviados) ui.toast(r.enviados === 1 ? 'Check-in guardado no aparelho foi enviado.' : `${r.enviados} check-ins guardados foram enviados.`);
  if (r.erros.length) ui.toast('Um check-in guardado não foi aceito: ' + r.erros[0].erro);
  avisoRede();
  if (r.enviados && /^#t\/minhas/.test(location.hash)) route();
}
window.addEventListener('offline', avisoRede);
window.addEventListener('fs-fila', avisoRede);
window.addEventListener('online', () => {
  if (semRede) { location.reload(); return; } // abriu sem internet: recarrega para entrar normalmente
  avisoRede(); enviarPendentes();
});
setInterval(enviarPendentes, 60000);
// Este módulo só roda depois de /api/config responder (await no config.js): o evento "load" normalmente já passou.
if ('serviceWorker' in navigator) {
  const registrar = () => navigator.serviceWorker.register('/sw.js').catch(() => {});
  if (document.readyState === 'complete') registrar(); else window.addEventListener('load', registrar);
}

function cabecalho() {
  if (!user) { who.innerHTML = ''; document.querySelector('#modlink')?.remove(); return; }
  const nome = perfil?.dados?.nome || (perfil?.tipo === 'admin' ? 'Moderação' : user.email || '');
  const outro = ['trabalhador', 'contratante', 'profissional'].includes(perfil?.tipo);
  const modoBtn = (t, txt) => `<button class="${perfil.tipo === t ? 'on' : ''}" type="button" data-modo="${t}" aria-pressed="${perfil.tipo === t}">${txt}</button>`;
  who.innerHTML = `<b title="${ui.esc(nome)}">${ui.esc(String(nome).split(' ')[0])}</b>` +
    (outro ? `<div class="modos" role="group" aria-label="Modo da conta">${ui.modosDaConta(perfil).map(([t, txt]) => modoBtn(t, txt)).join('')}<a class="buscar" href="/profissionais" title="Buscar profissionais">Buscar</a></div>` : '') +
    (perfil?.tipoReal ? `<button class="btn ghost sm" id="modo" type="button">Sair da moderação</button>` : '') +
    `<button class="sino" id="sino" type="button" aria-label="Notificações">🔔<span hidden></span></button>` +
    `<button class="linkbtn" id="sair" type="button">Sair</button>`;
  // Moderação fica no rodapé: só moderadores usam.
  const foot = document.querySelector('.foot');
  if (foot) {
    let lk = foot.querySelector('#modlink');
    const mostrar = perfil?.moderador && perfil?.tipo !== 'admin';
    if (mostrar && !lk) { lk = document.createElement('button'); lk.type = 'button'; lk.id = 'modlink'; lk.className = 'linkbtn'; lk.textContent = 'Moderação'; foot.appendChild(lk);
      lk.addEventListener('click', async () => { try { sessionStorage.setItem('fs-modo', 'mod'); } catch (e) {} await carregarPerfil(); cabecalho(); go('#a/'); }); }
    if (!mostrar && lk) lk.remove();
  }
  ligarSino({ rpc, ui, el: $('#sino') });
  $('#sair').addEventListener('click', async () => {
    await sb.auth.signOut(); user = null; perfil = null; mod = null; modTipo = null; tabs.innerHTML = '';
    document.querySelector('#modlink')?.remove(); try { sessionStorage.removeItem('fs-modo'); } catch (e) {}
    go('#entrar');
  });
  const md = $('#modo');
  if (md) md.addEventListener('click', async () => {
    const entrar = perfil.tipo !== 'admin';
    try { entrar ? sessionStorage.setItem('fs-modo', 'mod') : sessionStorage.removeItem('fs-modo'); } catch (e) {}
    await carregarPerfil(); cabecalho();
    go('#' + PREFIX[perfil.tipo || 'admin'] + '/');
  });
  who.querySelectorAll('[data-modo]').forEach(b => b.addEventListener('click', () => { if (b.dataset.modo !== perfil.tipo) trocarPara(b); }));

}

function trocarPara(b) {
  const outro = b.dataset.modo;
  // limpa a tela na hora: não deixa o conteúdo do modo anterior aparecer enquanto o novo carrega
  rendering++; ui.closeModal(); tabs.innerHTML = ''; view.innerHTML = ui.spinner();
  who.querySelectorAll('[data-modo]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
  return ui.busy(b, async () => {
    try { await rpc('definir_tipo', { p_tipo: outro }); }
    catch (e) { ui.toast(ui.traduzErro(e)); cabecalho(); route(); return; }
    await carregarPerfil(); cabecalho();
    ui.toast(outro === 'contratante' ? 'Modo Contratar: publique vagas e libere contatos.' : outro === 'profissional' ? 'Modo Vitrine: seu negócio para quem procura.' : 'Modo Diárias: veja as vagas perto de você.');
    go('#' + PREFIX[outro] + '/');
  });
}

// Veio da vitrine de profissionais (para avaliar ou chamar com a conta): volta para lá depois de entrar.
function voltarParaVitrine() {
  let v = null; try { v = localStorage.getItem('fs-voltar'); localStorage.removeItem('fs-voltar'); } catch (e) {}
  if (v && /^\/(profissionais|p\/|avaliar\/)/.test(v)) { location.href = v; return true; }
  return false;
}

async function onLogin() {
  recovery = false;
  const { data } = await sb.auth.getUser(); user = data?.user || null;
  if (!user) { go('#entrar'); return; }
  if (voltarParaVitrine()) return;
  await carregarPerfil(); cabecalho();
  go(perfil.tipo ? '#' + PREFIX[perfil.tipo] + '/' : '#cadastro-tipo');
  enviarPendentes(); // check-in guardado enquanto a sessão estava vencida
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
    if (path === 'escolher' && perfil.tipo !== 'admin') { tabs.innerHTML = ''; auth.renderTipo(view, { rpc, onLogin, forcar: true }); return; }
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
    if (semRede && perfil.tipo === 'trabalhador' && rota !== 'minhas' && p !== pre) rota = 'minhas';
    if (perfil.tipo !== 'admin' && !perfil.dados && abaPerfil && rota !== abaPerfil) {
      ui.toast('Complete seu cadastro para continuar.'); rota = abaPerfil;
    }
    if (location.hash !== '#' + pre + '/' + rota) history.replaceState(null, '', '#' + pre + '/' + rota);
    tabs.innerHTML = abas.map(([k, t]) => `<button type="button" data-tab="${ui.esc(k)}" class="${k === rota ? 'on' : ''}" ${k === rota ? 'aria-current="page"' : ''}>${ui.esc(t)}</button>`).join('');
    tabs.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => go('#' + pre + '/' + b.dataset.tab)));
    // no celular as abas rolam para o lado: deixa a aba atual sempre à vista
    const atual = tabs.querySelector('.on'); if (atual) tabs.scrollLeft = Math.max(0, atual.offsetLeft - (tabs.clientWidth - atual.offsetWidth) / 2);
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

ui.limparErrosAoDigitar();
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') ui.closeModal(); });
// Todo campo de arquivo que aparecer (telas e modais) ganha botão e texto em português.
new MutationObserver(() => { ui.arquivosEmPortugues(document.body); ui.senhasComOlho(document.body); }).observe(document.body, { childList: true, subtree: true });
document.addEventListener('keydown', e => { if (e.key === 'Escape') ui.closeModal(); });
window.addEventListener('hashchange', route);

sb.auth.onAuthStateChange((evt, session) => {
  if (evt === 'PASSWORD_RECOVERY') { recovery = true; user = session?.user || user; route(); }
  if (evt === 'SIGNED_OUT') { user = null; perfil = null; recovery = false; limparCaches(); }
});

(async () => {
  try {
    let sess = null;
    try { ({ data: { session: sess } } = await sb.auth.getSession()); } catch (e) { if (!ehErroDeRede(e)) throw e; }
    user = sess?.user || null;
    // Sem internet e com a sessão vencida: usa o último usuário deste aparelho (só para ver diárias e fazer check-in).
    if (!user && !navigator.onLine) {
      try { const u = JSON.parse(localStorage.getItem('fs-usuario') || 'null'); if (u && lerCache('perfil-' + u.id)) { user = u; semRede = true; } } catch (e) {}
    }
    if (user && voltarParaVitrine()) return;
    if (user) { await carregarPerfil(); cabecalho(); }
  } catch (e) { console.error(e); ui.toast('Sem conexão com o servidor.'); }
  avisoRede();
  await route();
  enviarPendentes();
})();
