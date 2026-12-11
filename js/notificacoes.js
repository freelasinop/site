// freelaSinop – notificações: sininho no topo (avisos dentro do app) e push no celular.
let ctxN = null, timer = null;
const suportaPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const ehIphone = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const instalado = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const b64uParaBytes = s => { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)); return Uint8Array.from(b, c => c.charCodeAt(0)); };

// { rpc, ui, el } – el: botão do sino
export function ligarSino(c) {
  ctxN = c;
  c.el.addEventListener('click', abrir);
  atualizar();
  if (!timer) {
    timer = setInterval(atualizar, 60000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') atualizar(); });
  }
  avisoAtivar();
}

export async function atualizar() {
  if (!ctxN || !ctxN.el.isConnected) return;
  try {
    const n = Number(await ctxN.rpc('notificacoes_nao_lidas')) || 0;
    const b = ctxN.el.querySelector('span');
    b.textContent = n > 9 ? '9+' : String(n); b.hidden = !n;
    ctxN.el.setAttribute('aria-label', n ? `Notificações: ${n} nova(s)` : 'Notificações');
  } catch (e) { /* sem internet: tenta depois */ }
}

const quando = ts => {
  const d = (Date.now() - new Date(ts)) / 1000;
  if (d < 60) return 'agora'; if (d < 3600) return `há ${Math.floor(d / 60)} min`; if (d < 86400) return `há ${Math.floor(d / 3600)} h`;
  return new Date(ts).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
};

async function estadoPush() {
  if (!suportaPush()) return ehIphone() && !instalado() ? 'iphone' : 'sem';
  if (Notification.permission === 'denied') return 'negado';
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg && await reg.pushManager.getSubscription();
  return sub ? 'ativo' : 'desligado';
}

function blocoPush(st) {
  if (st === 'ativo') return '<p class="mut small">🔔 Notificações no celular ativadas neste aparelho. <button type="button" class="linkbtn" data-pushoff>Desativar</button></p>';
  if (st === 'desligado') return '<div class="note"><b>Receba os avisos no celular</b>, mesmo com o app fechado: vaga nova perto, contato liberado, candidato novo. <button type="button" class="btn sm" data-pushon style="margin-top:8px">Ativar notificações</button></div>';
  if (st === 'negado') return '<p class="note warn">As notificações estão bloqueadas neste aparelho. Libere nas configurações do navegador (cadeado ao lado do endereço › Notificações › Permitir) e abra o app de novo.</p>';
  if (st === 'iphone') return '<p class="note">No iPhone, as notificações funcionam com o app instalado: toque em <b>Compartilhar › Adicionar à Tela de Início</b>, abra o freelaSinop por lá e ative aqui.</p>';
  return '';
}

async function abrir() {
  const { ui, rpc } = ctxN;
  const box = ui.openModal(`<h3>Notificações</h3><div data-push></div><div data-lista>${ui.spinner()}</div><div class="mact"><button class="btn ghost" data-close>Fechar</button></div>`);
  const pintarPush = async () => {
    const area = box.querySelector('[data-push]'); if (!area) return;
    area.innerHTML = blocoPush(await estadoPush());
    const on = area.querySelector('[data-pushon]'), off = area.querySelector('[data-pushoff]');
    if (on) on.onclick = () => ui.busy(on, async () => { try { await ativarPush(); ui.toast('Pronto! Você vai receber os avisos no celular.'); } catch (e) { ui.toast(e.message); } pintarPush(); });
    if (off) off.onclick = async () => { await desativarPush(); pintarPush(); };
  };
  pintarPush();
  try {
    const L = (await rpc('minhas_notificacoes')) || [];
    const lista = box.querySelector('[data-lista]');
    lista.innerHTML = L.length ? L.map(n => `<a class="notif${n.lida ? '' : ' nova'}" href="${ui.esc(n.link || '#')}">
        <b>${ui.esc(n.titulo)}</b>${n.texto ? `<span>${ui.esc(n.texto)}</span>` : ''}<small>${ui.esc(quando(n.created_at))}</small></a>`).join('')
      : '<p class="mut">Nenhum aviso por enquanto.</p>';
    lista.querySelectorAll('a.notif').forEach(a => a.addEventListener('click', () => ui.closeModal()));
    if (L.some(n => !n.lida)) { await rpc('marcar_notificacoes_lidas'); atualizar(); }
  } catch (e) { box.querySelector('[data-lista]').innerHTML = `<p class="err">${ui.esc(e.message)}</p>`; }
}

export async function ativarPush() {
  if (!suportaPush()) throw new Error(ehIphone() ? 'No iPhone, instale o app na tela de início e abra por lá para ativar.' : 'Este navegador não recebe notificações.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Permissão não concedida. Você pode liberar depois nas configurações do navegador.');
  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const { chave } = await fetch('/api/push').then(r => r.json());
  if (!chave) throw new Error('Não foi possível ativar agora. Tente de novo em instantes.');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uParaBytes(chave) });
  const j = sub.toJSON();
  await ctxN.rpc('salvar_push', { p: { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, aparelho: navigator.userAgent.slice(0, 120) } });
  try { localStorage.setItem('fs-push-aviso', 'ok'); } catch (e) { /* sem storage */ }
  document.getElementById('aviso-push')?.remove();
}

async function desativarPush() {
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && await reg.pushManager.getSubscription();
    if (sub) { await ctxN.rpc('remover_push', { p_endpoint: sub.endpoint }); await sub.unsubscribe(); }
    ctxN.ui.toast('Notificações desativadas neste aparelho.');
  } catch (e) { ctxN.ui.toast(e.message); }
}

// Convite (uma vez por aparelho) para ativar o push
async function avisoAtivar() {
  try { if (localStorage.getItem('fs-push-aviso')) return; } catch (e) { return; }
  if (document.getElementById('aviso-push')) return;
  const st = await estadoPush();
  if (st !== 'desligado' && st !== 'iphone') return;
  const view = document.getElementById('view'); if (!view) return;
  const d = document.createElement('div');
  d.id = 'aviso-push'; d.className = 'aviso-push';
  d.innerHTML = st === 'iphone'
    ? '<span>🔔 Quer receber avisos de vagas e contatos no iPhone? Instale o app: <b>Compartilhar › Adicionar à Tela de Início</b>.</span><button type="button" class="linkbtn" data-x>Agora não</button>'
    : '<span>🔔 Receba no celular os avisos de vagas, contatos e candidatos.</span><span><button type="button" class="btn sm" data-on>Ativar</button> <button type="button" class="linkbtn" data-x>Agora não</button></span>';
  view.before(d);
  const fechar = () => { try { localStorage.setItem('fs-push-aviso', 'dispensado'); } catch (e) { /* */ } d.remove(); };
  d.querySelector('[data-x]').onclick = fechar;
  const on = d.querySelector('[data-on]');
  if (on) on.onclick = () => ctxN.ui.busy(on, async () => { try { await ativarPush(); ctxN.ui.toast('Pronto! Você vai receber os avisos no celular.'); } catch (e) { ctxN.ui.toast(e.message); fechar(); } });
}
