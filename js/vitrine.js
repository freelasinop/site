// freelaSinop – vitrine pública de profissionais: /profissionais, /p/<slug> e /avaliar/<token>
import { sb, rpc, fotoUrl } from './sb.js';
import * as ui from './ui.js';
import { minhaPosicao } from './mapa.js';
import { BAIRROS } from './profissional.js';

const $ = s => document.querySelector(s);
const view = $('#view'), who = $('#who');
$('#brand').innerHTML = ui.LOGO_SVG + '<div>freela<span>Sinop</span></div>';

let user = null, servicos = [], pos = null;
const FILTROS = [['destaque', '🏆 Destaque'], ['pontual', '⏰ Pontual'], ['verificado', '🪪 Identidade verificada'], ['horario_livre', '🕒 Horário livre'], ['urgencia', '⚡ Urgência'], ['fim_de_semana', 'Fim de semana']];
const PONT = { no_horario: 'Chegou no horário', pouco: 'Atrasou pouco', muito: 'Atrasou muito', faltou: 'Não apareceu' };
const estado = { servico: null, bairro: '', filtros: new Set() };
// Filtros guardados só valem ao VOLTAR para a lista (botão voltar do celular). Visita nova começa sem filtro.
try {
  const nav = performance.getEntriesByType('navigation')[0];
  if (nav && nav.type === 'back_forward') Object.assign(estado, JSON.parse(sessionStorage.getItem('fs-vitrine') || '{}'));
  else sessionStorage.removeItem('fs-vitrine');
  estado.filtros = new Set(estado.filtros || []);
} catch (e) { estado.filtros = new Set(); }
const guardarEstado = () => { try { sessionStorage.setItem('fs-vitrine', JSON.stringify({ ...estado, filtros: [...estado.filtros] })); } catch (e) {} };

const hm = ts => new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const diaTxt = ts => {
  const d = new Date(ts), h = new Date(); const am = new Date(); am.setDate(h.getDate() + 1);
  if (d.toDateString() === h.toDateString()) return 'Hoje';
  if (d.toDateString() === am.toDateString()) return 'Amanhã';
  return d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }).replace('.', '');
};
const nomeSv = id => id === 'outros' ? 'Outros serviços' : ui.nomeServico(servicos, id);
// nomes dos serviços de um anúncio; "outros" vira o que a pessoa digitou (já liberado pela moderação)
const svDe = p => (p.servicos || []).map(id => id === 'outros' && p.servico_outro ? p.servico_outro : nomeSv(id));
const notaTxt = r => r && r.n ? `<span class="nota"><b>★ ${ui.notaBr(r.ajustada)}</b> <span class="mut small">(${r.n} ${r.n === 1 ? 'avaliação' : 'avaliações'})</span></span>` : '<span class="mut small">Sem avaliações ainda</span>';

// Logado: mesmos botões do app (Trabalhar, Contratar, Anunciar) com "Buscar" marcado.
const PREFIXO = { trabalhador: 't', contratante: 'c', profissional: 'p' };
async function cabecalho() {
  if (!user) {
    who.innerHTML = `<a class="btn ghost sm" href="/app.html#entrar" data-login>Entrar</a>`;
    who.querySelector('[data-login]').addEventListener('click', voltarDepois);
    return;
  }
  let perfil = null;
  try { perfil = await rpc('meu_perfil'); } catch (e) { perfil = null; }
  const tipo = perfil && perfil.tipo;
  if (!PREFIXO[tipo]) { who.innerHTML = `<a class="linkbtn" href="/app.html">Minha conta</a>`; return; }
  const bt = (t, txt) => `<button type="button" data-modo="${t}" aria-pressed="false">${txt}</button>`;
  who.innerHTML = `<div class="modos" role="group" aria-label="Modo da conta">${bt('trabalhador', 'Trabalhar')}${bt('contratante', 'Contratar')}${bt('profissional', 'Anunciar')}<a class="buscar on" href="/profissionais" aria-current="page">Buscar</a></div>
    <button class="linkbtn" type="button" data-sair>Sair</button>`;
  who.querySelectorAll('[data-modo]').forEach(b => b.addEventListener('click', () => ui.busy(b, async () => {
    const t = b.dataset.modo;
    if (t !== tipo) await rpc('definir_tipo', { p_tipo: t });
    location.href = '/app.html#' + PREFIXO[t] + '/';
  })));
  who.querySelector('[data-sair]').addEventListener('click', async () => { try { await sb.auth.signOut(); } catch (e) {} location.reload(); });
}
function voltarDepois() { try { localStorage.setItem('fs-voltar', location.pathname + location.search + location.hash); } catch (e) {} }

/* ---------------- WhatsApp: registra o contato (libera a avaliação em 24 h) ---------------- */
async function chamar(p, servico, texto) {
  const abrir = () => window.open(ui.waLink(p.whatsapp, texto), '_blank', 'noopener');
  if (user) {
    try { await rpc('registrar_contato_prof', { p_prof: p.id, p_servico: servico || null }); } catch (e) { /* não impede o contato */ }
    abrir(); ui.toast('Depois do serviço, volte aqui para avaliar: ajuda quem trabalha bem.');
    return;
  }
  const box = ui.openModal(`<h3>Quer poder avaliar depois?</h3>
    <p>Só quem chama pelo app com a conta aberta pode avaliar o profissional. Leva 1 minuto para entrar ou criar a conta (grátis).</p>
    <div class="mact"><button class="btn ghost" data-sem>Chamar sem conta</button><a class="btn" href="/app.html#entrar" data-ent>Entrar e chamar</a></div>`);
  box.querySelector('[data-ent]').addEventListener('click', voltarDepois);
  box.querySelector('[data-sem]').onclick = async () => {
    ui.closeModal();
    try { await rpc('registrar_contato_prof', { p_prof: p.id, p_servico: servico || null }); } catch (e) {}
    abrir();
  };
}

// Endereço oficial da página (Google): a lista e cada perfil têm o seu.
function canonical(caminho) {
  let l = document.querySelector('link[rel=canonical]');
  if (!l) { l = document.createElement('link'); l.rel = 'canonical'; document.head.appendChild(l); }
  l.href = 'https://www.freelasinop.com.br' + caminho;
}

/* ---------------- Lista ---------------- */
async function lista() {
  document.title = 'Profissionais em Sinop-MT com avaliações reais | freelaSinop';
  canonical('/profissionais');
  const grupos = [...new Set(servicos.map(s => s.grupo))];
  view.innerHTML = `<div class="vhero"><h1>Profissionais em Sinop</h1><p>Notas de quem realmente contratou, selo de pontualidade e contato direto no WhatsApp.</p></div>
  <div data-avaliar></div>
  <label class="lbl">Qual serviço você precisa?<select data-sv><option value="">Todos os serviços</option>${grupos.map(g => `<optgroup label="${ui.esc(g)}">${servicos.filter(s => s.grupo === g).map(s => `<option value="${ui.esc(s.id)}" ${estado.servico === s.id ? 'selected' : ''}>${ui.esc(nomeSv(s.id))}${s.n ? ` (${s.n})` : ''}</option>`).join('')}</optgroup>`).join('')}</select></label>
  <div class="row2" style="margin-top:8px"><label class="lbl">Bairro<input data-bairro list="dl-b" value="${ui.esc(estado.bairro || '')}" placeholder="Toda Sinop"><datalist id="dl-b">${BAIRROS.map(b => `<option value="${ui.esc(b)}">`).join('')}</datalist></label>
    <div style="display:grid;align-content:end"><button type="button" class="btn ghost" data-perto>${pos ? '📍 Perto de mim ✓' : '📍 Perto de mim'}</button></div></div>
  <div class="chips" style="margin:10px 0">${FILTROS.map(([k, t]) => `<button type="button" class="chip pick${estado.filtros.has(k) ? ' on' : ''}" data-fl="${k}" aria-pressed="${estado.filtros.has(k)}">${t}</button>`).join('')}</div>
  <div data-hor></div>
  <div data-res>${ui.spinner()}</div>
  <div class="note" style="margin-top:16px"><b>É profissional?</b> Anuncie por R$ 5/mês e receba clientes no WhatsApp. <a href="/app.html#criar?perfil=profissional">Criar meu anúncio</a></div>`;
  const carregar = async () => {
    guardarEstado();
    const res = view.querySelector('[data-res]'), hor = view.querySelector('[data-hor]');
    res.innerHTML = ui.spinner();
    try {
      const [L, H] = await Promise.all([
        rpc('listar_profissionais', { p_servico: estado.servico || null, p_bairro: estado.bairro || null, p_lat: pos?.lat ?? null, p_lng: pos?.lng ?? null, p_filtros: [...estado.filtros] }),
        rpc('horarios_livres', { p_servico: estado.servico || null })]);
      const hs = (H || []).slice(0, 12);
      hor.innerHTML = hs.length ? `<h2>🕒 Horários livres</h2><p class="mut small" style="margin-top:-6px">Vagas que abriram na agenda: chame agora.</p><div class="hscroll">${hs.map(cardHorario).join('')}</div>` : '';
      hor.querySelectorAll('[data-hq]').forEach(b => b.addEventListener('click', () => {
        const h = hs.find(x => x.id === b.dataset.hq);
        chamar(h.profissional, h.servico, `Olá, ${h.profissional.nome.split(' ')[0]}! Vi no freelaSinop seu horário livre ${diaTxt(h.inicio).toLowerCase()} das ${hm(h.inicio)} às ${hm(h.fim)} (${h.servico_nome}). Ainda está disponível?`);
      }));
      const lst = L || [];
      res.innerHTML = lst.length ? `<p class="mut small">${lst.length} ${lst.length === 1 ? 'profissional' : 'profissionais'}${estado.servico ? ' em ' + ui.esc(nomeSv(estado.servico)) : ''}. Ordem: nota e número de avaliações${pos ? ' e distância' : ''}.</p><div class="grade">` + lst.map(cardProf).join('') + '</div>'
        : ui.empty(`<b>Ninguém encontrado com esses filtros.</b><span>Tire algum filtro ou escolha outro serviço. Conhece um bom profissional? Mostre o freelaSinop para ele.</span>${estado.servico || estado.bairro || estado.filtros.size ? '<button class="btn" type="button" data-limpafiltro>Limpar filtros</button>' : ''}`);
      res.querySelector('[data-limpafiltro]')?.addEventListener('click', () => { try { sessionStorage.removeItem('fs-vitrine'); } catch (e) { /* */ } location.href = '/profissionais'; });
      res.querySelectorAll('[data-wa]').forEach(b => b.addEventListener('click', () => {
        const p = lst.find(x => x.id === b.dataset.wa);
        chamar(p, estado.servico || p.servicos[0], `Olá, ${p.nome.split(' ')[0]}! Vi seu anúncio no freelaSinop e gostaria de um orçamento${estado.servico ? ' de ' + nomeSv(estado.servico).toLowerCase() : ''}.`);
      }));
    } catch (e) { res.innerHTML = `<p class="err">${ui.esc(ui.traduzErro(e))}</p>`; }
  };
  view.querySelector('[data-sv]').onchange = e => { estado.servico = e.target.value || null; carregar(); };
  let tb; view.querySelector('[data-bairro]').oninput = e => { clearTimeout(tb); tb = setTimeout(() => { estado.bairro = e.target.value.trim(); carregar(); }, 500); };
  view.querySelectorAll('[data-fl]').forEach(b => b.onclick = () => {
    const k = b.dataset.fl; estado.filtros.has(k) ? estado.filtros.delete(k) : estado.filtros.add(k);
    b.classList.toggle('on', estado.filtros.has(k)); b.setAttribute('aria-pressed', estado.filtros.has(k)); carregar();
  });
  view.querySelector('[data-perto]').onclick = e => ui.busy(e.currentTarget, async () => {
    try { pos = await minhaPosicao(); e.currentTarget.textContent = '📍 Perto de mim ✓'; carregar(); } catch (er) { ui.toast(er.message); }
  });
  carregar();
  pendentesDeAvaliar(view.querySelector('[data-avaliar]'));
}

function cardHorario(h) {
  const p = h.profissional;
  return `<div class="hcard"><div class="hct"><b>${ui.esc(diaTxt(h.inicio))} · ${hm(h.inicio)}–${hm(h.fim)}</b>${h.hoje ? '<span class="sos">Hoje</span>' : ''}</div>
    <a class="hcp" href="/p/${encodeURIComponent(p.slug)}">${ui.avatar(p.nome, fotoUrl(p.foto_path), 36)}<span><b>${ui.esc(p.nome)}</b><span class="mut small">${ui.esc(h.servico_nome)}${p.reputacao && p.reputacao.n ? ` · ★ ${ui.notaBr(p.reputacao.ajustada)} (${p.reputacao.n})` : ''}</span></span></a>
    ${h.valor_hora ? `<span class="price sm">${ui.brl(h.valor_hora)}<small>/hora</small></span>` : ''}
    ${h.obs ? `<span class="mut small">${ui.esc(h.obs)}</span>` : ''}
    <button class="btn wa" type="button" data-hq="${ui.esc(h.id)}">Quero esse horário</button></div>`;
}

function cardProf(p) {
  const r = p.reputacao || {};
  const onde = p.toda_sinop ? 'Toda Sinop' : (p.bairros || []).slice(0, 3).join(', ') + ((p.bairros || []).length > 3 ? '…' : '');
  const hor = (p.horarios || [])[0];
  return `<article class="item pcard">
    <a class="pct" href="/p/${encodeURIComponent(p.slug)}">${ui.avatar(p.nome, fotoUrl(p.foto_path), 64)}
      <span class="pci"><b class="pn">${ui.esc(p.nome)}</b>${notaTxt(r)}<span class="mut small">${svDe(p).map(ui.esc).join(' · ')}</span></span></a>
    ${(r.selos || []).length ? `<div class="chips">${ui.selosHtml(r.selos)}</div>` : ''}
    <div class="mut small">${ui.esc(onde)}${p.dist_km != null ? ` · ${String(p.dist_km).replace('.', ',')} km` : ''}${p.preco_a_partir ? ` · a partir de ${ui.brl(p.preco_a_partir)}` : ''}${p.urgencia ? ' · atende urgência' : ''}${p.fim_de_semana ? ' · fim de semana' : ''}</div>
    ${r.pontual_pct != null && r.n >= 3 ? `<div class="small">⏰ ${r.pontual_pct}% chegou no horário${r.recontrata_pct != null ? ` · 👍 ${r.recontrata_pct}% contrataria de novo` : ''}</div>` : ''}
    ${r.diarias ? `<div class="small">📋 ${r.diarias.presencas} diárias pelo freelaSinop · ${Math.round(100 * r.diarias.presencas / (r.diarias.presencas + r.diarias.faltas))}% de presença</div>` : ''}
    ${hor ? `<div class="note small">🕒 Horário livre: <b>${ui.esc(diaTxt(hor.inicio))} ${hm(hor.inicio)}–${hm(hor.fim)}</b>${hor.valor_hora ? ` · ${ui.brl(hor.valor_hora)}/hora` : ''}</div>` : ''}
    <div class="brow"><a class="btn ghost" href="/p/${encodeURIComponent(p.slug)}">Ver perfil e avaliações</a><button class="btn wa" type="button" data-wa="${ui.esc(p.id)}">Chamar no WhatsApp</button></div>
  </article>`;
}

// "Avalie quem você chamou": contatos dos últimos 30 dias que já liberaram avaliação.
async function pendentesDeAvaliar(el) {
  if (!user || !el) return;
  try {
    const L = ((await rpc('meus_contatos_prof')) || []).filter(c => c.pode);
    const vistos = new Set(); const u = L.filter(c => !vistos.has(c.profissional_id) && vistos.add(c.profissional_id));
    if (!u.length) return;
    el.innerHTML = `<div class="item" style="border-color:var(--acc)"><b>Avalie quem você chamou</b><span class="mut small">Sua avaliação ajuda quem trabalha bem e alerta os outros clientes.</span>
      ${u.map(c => `<div class="brow" style="align-items:center">${ui.avatar(c.nome, fotoUrl(c.foto_path), 36)}<span style="flex:1">${ui.esc(c.nome)}${c.servico ? ` <span class="mut small">· ${ui.esc(nomeSv(c.servico))}</span>` : ''}</span><a class="btn" href="/p/${encodeURIComponent(c.slug)}#avaliar">Avaliar</a></div>`).join('')}</div>`;
  } catch (e) { /* opcional */ }
}

/* ---------------- Página do profissional ---------------- */
async function perfil(slug) {
  view.innerHTML = ui.spinner();
  let p;
  try { p = await rpc('perfil_profissional', { p_slug: slug }); }
  catch (e) { view.innerHTML = ui.empty(`<b>${ui.esc(ui.traduzErro(e))}</b><a class="btn" href="/profissionais">Ver outros profissionais</a>`); return; }
  const r = p.reputacao || {}, avs = p.avaliacoes || [];
  document.title = `${p.nome} – ${svDe(p).join(', ')} em Sinop | freelaSinop`;
  canonical('/p/' + encodeURIComponent(p.slug || slug));
  const onde = p.toda_sinop ? 'Atende toda Sinop' : 'Atende: ' + (p.bairros || []).join(', ');
  view.innerHTML = `<p><a href="/profissionais" class="mut small">‹ Todos os profissionais</a></p>
  ${p.meu && !p.visivel ? '<p class="note warn">Seu anúncio está fora do ar: só você está vendo esta página.</p>' : ''}
  <div class="phead">${ui.avatar(p.nome, fotoUrl(p.foto_path), 84)}<div><h1 style="margin:0">${ui.esc(p.nome)}</h1>
    <div class="mut">${svDe(p).map(ui.esc).join(' · ')}</div>${notaTxt(r)}</div></div>
  ${(r.selos || []).length ? `<div class="chips" style="margin-bottom:10px">${ui.selosHtml(r.selos)}</div>` : ''}
  <div class="brow" style="margin-bottom:12px"><button class="btn wa" type="button" data-wa>Chamar no WhatsApp</button><button class="btn ghost" type="button" data-share>Compartilhar</button></div>
  ${r.n ? `<div class="stats">${st(ui.notaBr(r.ajustada), 'nota')}${st(r.n, r.n === 1 ? 'avaliação' : 'avaliações')}${st(r.pontual_pct != null ? r.pontual_pct + '%' : '–', 'no horário')}${st(r.recontrata_pct != null ? r.recontrata_pct + '%' : '–', 'contrataria de novo')}${st(r.preco_pct != null ? r.preco_pct + '%' : '–', 'cumpriu o preço')}</div>` : ''}
  ${r.diarias ? `<p class="small">📋 Também trabalha por diária no freelaSinop: <b>${r.diarias.presencas}</b> diárias, ${Math.round(100 * r.diarias.presencas / (r.diarias.presencas + r.diarias.faltas))}% de presença.</p>` : ''}
  ${p.descricao ? `<p>${ui.esc(p.descricao)}</p>` : ''}
  <p class="mut small">${ui.esc(onde)}${p.preco_a_partir ? ` · a partir de ${ui.brl(p.preco_a_partir)}` : ''}${p.urgencia ? ' · atende urgência' : ''}${p.fim_de_semana ? ' · atende fim de semana' : ''} · no freelaSinop desde ${ui.esc(p.membro_desde)}</p>
  ${(p.horarios || []).length ? `<h2>🕒 Horários livres</h2>${p.horarios.map(h => `<div class="item"><div class="ih"><b>${ui.esc(diaTxt(h.inicio))} · ${hm(h.inicio)}–${hm(h.fim)}</b>${h.valor_hora ? `<span class="price sm">${ui.brl(h.valor_hora)}<small>/hora</small></span>` : ''}</div>
     <span class="mut small">${ui.esc(nomeSv(h.servico))}${h.obs ? ' · ' + ui.esc(h.obs) : ''}</span><button class="btn wa" type="button" data-hq="${ui.esc(h.id)}">Quero esse horário</button></div>`).join('')}` : ''}
  ${(p.fotos || []).length ? `<h2>Trabalhos feitos</h2><div class="galeria">${p.fotos.map((f, i) => `<a class="gf" href="${ui.esc(fotoUrl(f))}" target="_blank" rel="noopener"><img src="${ui.esc(fotoUrl(f))}" alt="Trabalho ${i + 1} de ${ui.esc(p.nome)}" loading="lazy"></a>`).join('')}</div>` : ''}
  <h2 style="margin-top:16px">Avaliações</h2>
  ${!p.meu ? `<div data-avbox></div>` : ''}
  ${avs.length ? avs.map(v => `<div class="item"><div class="ih"><b>${ui.esc(v.nome)}</b><span>${ui.stars(v.nota)}</span></div>
    <div class="mut small">${ui.esc(v.data)}${v.servico ? ' · ' + ui.esc(nomeSv(v.servico)) : ''} · ${v.origem === 'verificado' ? '✔ Cliente verificado' : 'Cliente indicado pelo profissional'}</div>
    <div class="small">${ui.esc(PONT[v.pontualidade] || '')}${v.contrataria === true ? ' · 👍 Contrataria de novo' : v.contrataria === false ? ' · Não contrataria de novo' : ''}</div>
    ${v.comentario ? `<p style="margin:0">${ui.esc(v.comentario)}</p>` : ''}
    ${v.resposta ? `<p class="note small" style="margin:0"><b>Resposta de ${ui.esc(p.nome.split(' ')[0])}:</b> ${ui.esc(v.resposta)}</p>` : ''}
    ${user && !p.meu ? `<button class="linkbtn small" data-den="${ui.esc(v.id)}" style="justify-self:start">Denunciar avaliação</button>` : ''}</div>`).join('')
    : '<p class="mut">Ainda sem avaliações. Contratou? Chame pelo botão acima e avalie depois do serviço.</p>'}
  <div class="note small" style="margin-top:12px"><b>Como funcionam as notas:</b> só avalia quem chamou o profissional pelo app (✔ cliente verificado) ou recebeu o link dele (aparece como "indicada pelo profissional"). A nota é a média simples das avaliações e aparece sempre com a quantidade de avaliações. Ninguém paga para mudar nota.</div>
  ${user && !p.meu ? '<p style="margin-top:10px"><button class="linkbtn small" data-denp>Denunciar este anúncio</button></p>' : ''}`;

  view.querySelector('[data-wa]').onclick = () => chamar(p, p.servicos[0], `Olá, ${p.nome.split(' ')[0]}! Vi seu anúncio no freelaSinop e gostaria de um orçamento.`);
  view.querySelectorAll('[data-hq]').forEach(b => b.onclick = () => {
    const h = p.horarios.find(x => x.id === b.dataset.hq);
    chamar(p, h.servico, `Olá, ${p.nome.split(' ')[0]}! Vi no freelaSinop seu horário livre ${diaTxt(h.inicio).toLowerCase()} das ${hm(h.inicio)} às ${hm(h.fim)} (${nomeSv(h.servico)}). Ainda está disponível?`);
  });
  view.querySelector('[data-share]').onclick = async () => {
    const url = location.origin + '/p/' + encodeURIComponent(p.slug);
    if (navigator.share) { try { await navigator.share({ title: p.nome + ' no freelaSinop', url }); return; } catch (e) { return; } }
    try { await navigator.clipboard.writeText(url); ui.toast('Link copiado.'); } catch { ui.toast(url); }
  };
  view.querySelectorAll('[data-den]').forEach(b => b.onclick = () => denunciar(p, b.dataset.den));
  const dp = view.querySelector('[data-denp]'); if (dp) dp.onclick = () => denunciar(p, null);
  const box = view.querySelector('[data-avbox]');
  if (box) {
    if (!user) box.innerHTML = `<p class="mut small">Contratou ${ui.esc(p.nome.split(' ')[0])}? <a href="/app.html#entrar" data-ent>Entre</a> para avaliar.</p>`;
    else if (p.pode_avaliar) box.innerHTML = `<button class="btn full" data-av>Avaliar ${ui.esc(p.nome.split(' ')[0])}</button>`;
    const en = box.querySelector('[data-ent]'); if (en) en.addEventListener('click', voltarDepois);
    const av = box.querySelector('[data-av]'); if (av) av.onclick = () => avaliar(p, null);
    if (location.hash === '#avaliar' && p.pode_avaliar) avaliar(p, null);
  }
}
const st = (v, t) => `<div class="stat"><b>${ui.esc(v)}</b><span>${ui.esc(t)}</span></div>`;

function denunciar(p, avId) {
  const box = ui.openModal(`<h3>${avId ? 'Denunciar avaliação' : 'Denunciar anúncio'}</h3>
    <label class="lbl">Motivo<select id="dm">${(avId ? ['Avaliação falsa', 'Conteúdo ofensivo', 'Dados pessoais expostos', 'Outro'] : ['Serviço ilegal ou proibido', 'Golpe ou cobrança indevida', 'Perfil falso', 'Comportamento inadequado', 'Outro']).map(m => `<option>${m}</option>`).join('')}</select></label>
    <label class="lbl">O que aconteceu (opcional)<textarea id="dt" rows="3" maxlength="1000"></textarea></label><p class="err" id="de"></p>
    <div class="mact"><button class="btn ghost" data-close>Voltar</button><button class="btn" id="dok">Enviar</button></div>`);
  box.querySelector('[data-close]').onclick = () => ui.closeModal();
  box.querySelector('#dok').onclick = ev => ui.busy(ev.currentTarget, async () => {
    try { await rpc('denunciar_prof', { p_prof: p.id, p_avaliacao: avId, p_motivo: box.querySelector('#dm').value, p_texto: box.querySelector('#dt').value }); ui.closeModal(); ui.toast('Denúncia enviada. A moderação analisa em até 72 h.'); }
    catch (er) { box.querySelector('#de').textContent = er.message; }
  });
}

/* ---------------- Formulário de avaliação (5 perguntas) ---------------- */
function avaliar(p, convite, aoFim) {
  const estrelas = nome => `<div class="stars" role="radiogroup" data-st="${nome}">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-n="${n}" aria-label="${n} de 5">★</button>`).join('')}</div>`;
  const box = ui.openModal(`<h3>Avaliar ${ui.esc(p.nome.split(' ')[0])}</h3>
    ${(p.servicos || []).length > 1 ? `<label class="lbl">Serviço<select id="as">${p.servicos.map(s => `<option value="${ui.esc(s)}">${ui.esc(nomeSv(s))}</option>`).join('')}</select></label>` : ''}
    <fieldset><legend>Chegou no horário combinado?</legend><div class="chips">${Object.entries(PONT).map(([k, t]) => `<button type="button" class="chip pick" data-pt="${k}">${t}</button>`).join('')}</div></fieldset>
    <div data-resto>
      <fieldset><legend>Qualidade do serviço</legend>${estrelas('qualidade')}</fieldset>
      <fieldset><legend>Cumpriu o preço combinado?</legend><div class="chips">${[['sim', 'Sim'], ['parcial', 'Cobrou um pouco a mais'], ['nao', 'Não']].map(([k, t]) => `<button type="button" class="chip pick" data-pr="${k}">${t}</button>`).join('')}</div></fieldset>
      <fieldset><legend>Deixou o local limpo e organizado? <span class="mut small">(opcional)</span></legend>${estrelas('limpeza')}</fieldset>
      <fieldset><legend>Atendimento e educação</legend>${estrelas('atendimento')}</fieldset>
      <fieldset><legend>Contrataria de novo?</legend><div class="chips"><button type="button" class="chip pick" data-ct="true">Sim</button><button type="button" class="chip pick" data-ct="false">Não</button></div></fieldset>
    </div>
    <label class="lbl">Comentário (opcional)<textarea id="ac" rows="3" maxlength="600" placeholder="Conte como foi. Não coloque telefone, endereço ou dados pessoais."></textarea></label>
    <label class="lbl">Seu primeiro nome (aparece na avaliação)<input id="an" maxlength="30" autocomplete="given-name"></label>
    <p class="mut small">Seja justo: avaliações falsas ou pagas são removidas e podem levar ao bloqueio da conta.</p>
    <p class="err" id="ae"></p>
    <div class="mact"><button class="btn ghost" data-close>Voltar</button><button class="btn" id="aok">Enviar avaliação</button></div>`);
  const r = { pontualidade: null, preco: null, contrataria: null, qualidade: null, limpeza: null, atendimento: null };
  box.querySelector('[data-close]').onclick = () => ui.closeModal();
  const marcar = (sel, attr, campo) => box.querySelectorAll(sel).forEach(b => b.onclick = () => {
    box.querySelectorAll(sel).forEach(x => x.classList.toggle('on', x === b)); r[campo] = b.dataset[attr];
    if (campo === 'pontualidade') box.querySelector('[data-resto]').hidden = r.pontualidade === 'faltou';
  });
  marcar('[data-pt]', 'pt', 'pontualidade'); marcar('[data-pr]', 'pr', 'preco'); marcar('[data-ct]', 'ct', 'contrataria');
  box.querySelectorAll('[data-st]').forEach(g => g.querySelectorAll('button').forEach(b => b.onclick = () => {
    const n = +b.dataset.n; r[g.dataset.st] = n; g.querySelectorAll('button').forEach(x => x.classList.toggle('on', +x.dataset.n <= n));
  }));
  box.querySelector('#aok').onclick = ev => {
    const e = box.querySelector('#ae');
    if (!r.pontualidade) { e.textContent = 'Responda se chegou no horário.'; return; }
    if (r.pontualidade !== 'faltou' && (!r.qualidade || !r.preco || !r.atendimento || r.contrataria == null)) { e.textContent = 'Responda qualidade, preço, atendimento e se contrataria de novo.'; return; }
    ui.busy(ev.currentTarget, async () => {
      try {
        const sv = box.querySelector('#as');
        await rpc('avaliar_profissional', { p_prof: p.id, p_convite: convite, p: {
          servico: sv ? sv.value : (p.servicos || [])[0], pontualidade: r.pontualidade, qualidade: r.qualidade, preco: r.preco,
          limpeza: r.limpeza, atendimento: r.atendimento, contrataria: r.contrataria === null ? null : r.contrataria === 'true',
          comentario: box.querySelector('#ac').value, nome: box.querySelector('#an').value } });
        ui.closeModal(); ui.toast('Obrigado! Sua avaliação foi publicada.');
        if (aoFim) aoFim(); else perfil(p.slug);
      } catch (er) { e.textContent = er.message; }
    });
  };
}

/* ---------------- Link de avaliação do profissional ---------------- */
async function convite(token) {
  view.innerHTML = ui.spinner();
  let c;
  try { c = await rpc('convite_prof', { p_token: token }); } catch (e) { c = null; }
  if (!c) { view.innerHTML = ui.empty('<b>Link de avaliação inválido.</b><a class="btn" href="/profissionais">Ver profissionais</a>'); return; }
  view.innerHTML = `<div class="phead">${ui.avatar(c.nome, fotoUrl(c.foto_path), 72)}<div><h1 style="margin:0">Avaliar ${ui.esc(c.nome)}</h1><span class="mut">${(c.servicos || []).map(nomeSv).map(ui.esc).join(' · ')}</span></div></div>
    ${!user ? `<p>Para avaliar, entre ou crie sua conta (grátis, só com e-mail). Isso evita avaliações falsas.</p><a class="btn full" href="/app.html#entrar" data-ent>Entrar ou criar conta</a>`
      : c.motivo ? `<p class="note warn">${ui.esc(c.motivo)}</p><a class="btn ghost" href="/p/${encodeURIComponent(c.slug)}">Ver o perfil</a>`
      : `<p>Leva 1 minuto. Sua avaliação aparece no perfil como "cliente indicado pelo profissional".</p><button class="btn full" data-av>Começar</button>`}`;
  const en = view.querySelector('[data-ent]'); if (en) en.addEventListener('click', voltarDepois);
  const av = view.querySelector('[data-av]');
  if (av) av.onclick = () => avaliar({ id: c.profissional_id, nome: c.nome, servicos: c.servicos, slug: c.slug }, token, () => { location.href = '/p/' + encodeURIComponent(c.slug); });
}

/* ---------------- Roteamento ---------------- */
async function route() {
  ui.closeModal();
  const m = location.pathname.match(/^\/(p|avaliar)\/([^/]+)/);
  if (m && m[1] === 'p') return perfil(decodeURIComponent(m[2]));
  if (m && m[1] === 'avaliar') return convite(decodeURIComponent(m[2]));
  return lista();
}

ui.limparErrosAoDigitar();
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') ui.closeModal(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') ui.closeModal(); });
(async () => {
  try { const { data } = await sb.auth.getSession(); user = data?.session?.user || null; } catch (e) { user = null; }
  cabecalho();
  try { servicos = (await rpc('servicos_lista')) || []; } catch (e) { servicos = []; }
  await route();
})();
