// Telas do trabalhador: lista de vagas (com raio de distância), minhas diárias e cadastro.
import { fotoUrl, upload } from './sb.js';
import { minhaPosicao } from './mapa.js';
import { salvarCache, lerCache, ehErroDeRede, guardarCheckin, checkinPendente, comprimirFoto, sincronizarCheckins, descartarCheckin } from './offline.js';
import { blocoConta, ligarConta, blocoPerfis, ligarPerfis } from './conta.js';
import { faixaCadastro, CADASTRO, ambos, precoVitrine } from './escolha.js';

export const abas = [['vagas', 'Vagas'], ['minhas', 'Minhas diárias'], ['perfil', 'Meu cadastro']];

const ST = { enviada: 'Aguardando contratante', liberada: 'Confirme presença', confirmada: 'Confirmada', concluida: 'Concluída', falta: 'Falta', contestada: 'Em análise', recusada: 'Você desistiu', dispensada: 'Não selecionado', cancelada: 'Cancelada', sem_resposta: 'Sem confirmação', ocorrencia: 'Pedido de crédito', justificada: 'Falta justificada', encerrada: 'Encerrada' };
const ORD = { liberada: 0, ocorrencia: 1, confirmada: 2, sem_resposta: 3, enviada: 4, concluida: 5, falta: 6, justificada: 7, contestada: 8, encerrada: 9, recusada: 10, dispensada: 11, cancelada: 12 };
const RAIOS = [[5, '5 km'], [10, '10 km'], [20, '20 km'], [0, 'Toda Sinop']];

// estado que sobrevive entre trocas de aba
const S = { sel: null, raio: 10, pos: null, posErr: '', ord: 'perto', posTentou: false, atual: null, ultimaDispensada: null };

export async function render(rota, root, ctx) {
  if (rota === 'minhas') return minhas(root, ctx);
  if (rota === 'perfil') return perfil(root, ctx);
  await atualizarDados(ctx);
  return vagas(root, ctx);
}

// Suspensão ou banimento podem acontecer com a página aberta (decisão da moderação): relê o cadastro.
async function atualizarDados(ctx) {
  try { const p = await ctx.rpc('meu_perfil'); if (p && p.tipo === 'trabalhador' && p.dados) ctx.perfil.dados = p.dados; } catch (e) { /* segue com o que tem */ }
}

function situacao(d) {
  if (!d) return { ok: true, txt: 'Ativo' };
  if (d.banido) return { ok: false, txt: 'Banido' };
  if (d.suspenso_ate && new Date(d.suspenso_ate) > new Date()) return { ok: false, txt: 'Suspenso até ' + new Date(d.suspenso_ate).toLocaleDateString('pt-BR') };
  return { ok: true, txt: 'Ativo' };
}

const dia = d => String(d).slice(0, 10);
const km = n => n == null ? '' : (Number(n) < 1 ? Math.round(Number(n) * 1000) + ' m' : String(Number(n).toFixed(1)).replace('.', ',') + ' km');

async function pegarPosicao() {
  S.posTentou = true;
  try { S.pos = await minhaPosicao(); S.posErr = ''; }
  catch (e) { S.pos = null; S.posErr = e.message; }
}

// ---------------- VAGAS ----------------
async function vagas(root, ctx) {
  const { ui, rpc, perfil } = ctx;
  const sit = situacao(perfil.dados);
  if (!sit.ok) {
    const d = perfil.dados;
    root.innerHTML = d.banido
      ? ui.empty('<h3>Conta banida</h3><span>A conta foi bloqueada (3 faltas confirmadas ou decisão da moderação). Você não vê vagas nem se candidata. Dúvidas: <a href="/fale-conosco">Fale conosco</a>.</span>')
      : ui.empty(`<h3>Conta suspensa até ${ui.esc(new Date(d.suspenso_ate).toLocaleDateString('pt-BR'))}</h3><span>Uma falta foi confirmada. Durante a suspensão você não vê vagas nem se candidata. Dúvidas: <a href="/fale-conosco">Fale conosco</a>.</span>`);
    return;
  }
  if (!S.posTentou) { root.innerHTML = ui.spinner() + '<p class="mut center">Buscando vagas perto de você…</p>'; await pegarPosicao(); }
  const dias = ui.proximosDias(14, false);
  const ocup = new Set((await rpc('dias_ocupados') || []).map(dia));
  if (!S.sel) S.sel = new Set(dias.filter(d => !ocup.has(d)));
  for (const d of [...S.sel]) if (!dias.includes(d) || ocup.has(d)) S.sel.delete(d);
  const usarRaio = S.pos && S.raio > 0;
  let lista = S.sel.size ? (await rpc('vagas_disponiveis', {
    p_dias: [...S.sel], p_lat: S.pos?.lat ?? null, p_lng: S.pos?.lng ?? null, p_raio_km: usarRaio ? S.raio : null
  }) || []) : [];
  // guarda onde e quando a pessoa procura, para avisar de vaga nova perto nos dias livres
  if (S.sel.size && S.pos) rpc('salvar_alerta_vagas', { p_dias: [...S.sel], p_lat: S.pos.lat, p_lng: S.pos.lng, p_raio_km: usarRaio ? S.raio : 20 }).catch(() => {});
  const val = v => Number(v.valor_diaria) || 0;  // valor a combinar vai para o fim
  if (S.ord === 'valor') lista.sort((a, b) => val(b) - val(a));
  else lista.sort((a, b) => (a.dist_km ?? 9e9) - (b.dist_km ?? 9e9) || val(b) - val(a));
  const nDisp = S.sel.size ? Number(await rpc('vagas_dispensadas_qtd').catch(() => 0)) || 0 : 0;
  // uma vaga por vez, como um baralho: guarda em qual a pessoa está
  let pos = Math.max(0, lista.findIndex(v => v.id === S.atual));

  const filtroLocal = S.pos
    ? `<div class="chips" role="group" aria-label="Distância">${RAIOS.map(([r, t]) => `<button type="button" class="chip pick ${S.raio === r ? 'on' : ''}" data-raio="${r}" aria-pressed="${S.raio === r}">${t}</button>`).join('')}</div>`
    : `<div class="note warn"><b>Mostrando todas as vagas de Sinop.</b><br>${S.posErr ? ui.esc(S.posErr) + '<br>' : ''}Para ver só as perto de você, permita a localização.<br><button type="button" class="btn ghost" id="geo" style="margin-top:8px">Usar minha localização</button></div>`;
  const diasHtml = `<div class="days" role="group" aria-label="Dias disponíveis">${dias.map(d => {
    const o = ocup.has(d), on = S.sel.has(d);
    return `<button type="button" class="day ${on ? 'on' : ''}" data-day="${d}" ${o ? 'disabled' : ''} aria-pressed="${on}"><small>${ui.esc(ui.wd(d))}</small><b>${ui.esc(ui.dm(d))}</b>${o ? '<i>ocupado</i>' : ''}</button>`;
  }).join('')}</div>
  <div class="brow sm"><button type="button" class="linkbtn" id="dTodos">Todos os dias</button><button type="button" class="linkbtn" id="dLimpar">Limpar dias</button></div>`;

  let corpo;
  if (!S.sel.size) corpo = ui.empty('<b>Marque os dias em que você está livre</b><span>As vagas desses dias aparecem aqui.</span>');
  else if (!lista.length) corpo = ui.empty(`<b>Nenhuma vaga ${usarRaio ? `num raio de ${S.raio} km` : 'nesses dias'}</b><span>${usarRaio ? 'Aumente a distância ou marque outros dias.' : 'Marque outros dias.'} Novas vagas entram todo dia.</span>${ctx.perfil?.tem_contratante ? '<span>As vagas que você publicou no modo Contratar não aparecem aqui: ninguém pode se candidatar à própria vaga.</span>' : ''}`);
  else corpo = `<div class="lhead"><span class="mut" id="vcont"></span><label class="mut small">Ordenar <select id="ord"><option value="perto"${S.ord === 'perto' ? ' selected' : ''}>Mais perto</option><option value="valor"${S.ord === 'valor' ? ' selected' : ''}>Maior diária</option></select></label></div>
    <div id="deck"></div>`;
  const rodapeDisp = nDisp ? `<p class="mut small center" style="margin-top:14px">Você marcou ${nDisp} vaga(s) como "não tenho interesse". <button type="button" class="linkbtn" id="recDisp">Mostrar de novo</button></p>` : '';
  if (S.sel.size && !lista.length && nDisp) corpo += rodapeDisp;

  root.innerHTML = `<h2>Vagas perto de você</h2>${filtroLocal}<h3 class="sub">Quais dias você pode trabalhar?</h3>${diasHtml}${corpo}`;
  const deck = root.querySelector('#deck');

  const again = () => vagas(root, ctx).catch(e => ui.toast(e.message));
  root.querySelectorAll('[data-day]').forEach(b => b.addEventListener('click', () => { const d = b.dataset.day; S.sel.has(d) ? S.sel.delete(d) : S.sel.add(d); again(); }));
  root.querySelector('#dTodos').addEventListener('click', () => { S.sel = new Set(dias.filter(d => !ocup.has(d))); again(); });
  root.querySelector('#dLimpar').addEventListener('click', () => { S.sel = new Set(); again(); });
  root.querySelectorAll('[data-raio]').forEach(b => b.addEventListener('click', () => { S.raio = Number(b.dataset.raio); again(); }));
  const geo = root.querySelector('#geo'); if (geo) geo.addEventListener('click', () => ui.busy(geo, async () => { await pegarPosicao(); if (S.posErr) ui.toast(S.posErr); await vagas(root, ctx); }));
  const ord = root.querySelector('#ord'); if (ord) ord.addEventListener('change', () => { S.ord = ord.value; again(); });
  const rec = root.querySelector('#recDisp');
  if (rec) rec.addEventListener('click', () => ui.busy(rec, async () => { await rpc('recuperar_vagas_dispensadas'); S.atual = null; await vagas(root, ctx); }));
  if (!deck) return;

  const candidatar = async (v, b) => {
    const escolhidos = [...deck.querySelectorAll('[data-vd].on')].map(x => x.dataset.d);
    if (!escolhidos.length) { ui.toast('Marque pelo menos um dia nesta vaga.'); return false; }
    let recado = '';
    const pOk = ui.confirmar(`Quero a vaga de ${v.funcao}`,
      `${ui.esc(v.contratante_nome)} vai ver seu perfil (sem CPF e sem endereço) para ${escolhidos.length} dia(s): ${ui.esc(escolhidos.map(ui.lbl).join(', '))}.</p>
      <label class="lbl">Recado para ${ui.esc(v.contratante_nome)} <span class="mut small">(opcional)</span>
        <textarea id="cmsg" rows="3" maxlength="300" placeholder="Por que você é a pessoa certa para esta vaga? Ex.: Já trabalhei 2 anos como garçom em buffet, sou pontual e tenho roupa preta."></textarea>
        <span class="mut small" id="cmsgc">0 / 300 · não coloque telefone nem redes sociais</span></label>
      <p class="mut small">Se ele liberar seu contato, confirme em até 12 h. Sumir depois de liberado conta como falta.`, 'Enviar candidatura');
    const ta = document.getElementById('cmsg');
    if (ta) ta.addEventListener('input', () => { recado = ta.value; document.getElementById('cmsgc').textContent = `${ta.value.length} / 300 · não coloque telefone nem redes sociais`; });
    const ok = await pOk;
    if (!ok) return false;
    recado = recado.trim();
    if (recado && ui.temContato(recado)) { ui.toast('Tire do recado telefone, WhatsApp, e-mail, redes sociais e links. O contratante recebe seu WhatsApp quando liberar o contato.'); return false; }
    await ui.busy(b, async () => {
      await rpc('candidatar', { p_vaga: v.id, p_dias: escolhidos, p_mensagem: recado || null });
      ui.toast(`Candidatura enviada. ${v.contratante_nome} foi avisado(a).`);
      lista = lista.filter(x => x.id !== v.id);
      mostrar('sim');
    });
    return true;
  };

  const dispensar = async (v, b) => {
    await ui.busy(b, async () => {
      await rpc('dispensar_vaga', { p_vaga: v.id });
      S.ultimaDispensada = v;
      lista = lista.filter(x => x.id !== v.id);
      mostrar('nao');
    });
  };

  function mostrar(saida) {
    if (pos >= lista.length) pos = Math.max(0, lista.length - 1);
    const v = lista[pos]; S.atual = v ? v.id : null;
    root.querySelector('#vcont').textContent = lista.length ? `Vaga ${pos + 1} de ${lista.length}` : '';
    const desf = S.ultimaDispensada ? `<p class="mut small center" style="margin:10px 0 0">Vaga de ${ui.esc(S.ultimaDispensada.funcao)} marcada como sem interesse. <button type="button" class="linkbtn" data-desfazer>Desfazer</button></p>` : '';
    if (!v) {
      deck.innerHTML = ui.empty('<b>Você viu todas as vagas desses dias</b><span>Novas vagas entram todo dia. Marque outros dias ou aumente a distância.</span>') + desf + (nDisp || S.ultimaDispensada ? `<p class="mut small center"><button type="button" class="linkbtn" id="recDisp2">Mostrar as vagas que marquei como sem interesse</button></p>` : '');
    } else {
      deck.innerHTML = `<div class="pilha-vagas${saida ? ' entra-' + saida : ''}">${lista.length > 2 ? '<div class="vcartao tras" aria-hidden="true"></div>' : ''}${lista.length > 1 ? '<div class="vcartao meio" aria-hidden="true"></div>' : ''}${cartao(v, ui, ocup)}</div>
        <div class="decide">
          <button type="button" class="decide-b nao" data-nao><span class="bola" aria-hidden="true"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></span><span>Não tenho interesse</span></button>
          <button type="button" class="decide-b sim" data-sim><span>Quero me candidatar</span><span class="bola sim" aria-hidden="true"><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span></button>
        </div>
        <div class="brow sm center navv">${pos > 0 ? '<button type="button" class="linkbtn" data-ant>‹ Vaga anterior</button>' : ''}${pos < lista.length - 1 ? '<button type="button" class="linkbtn" data-prox>Pular por agora ›</button>' : ''}</div>
        <p class="note small">Só se candidate se puder ir: quando o contratante liberar seu contato, você tem 12 h para confirmar.</p>${desf}`;
    }
    // a própria vaga aparece para a pessoa ver que foi publicada, sem os botões de candidatura
    if (v && v.minha) {
      deck.querySelector('.decide')?.replaceWith(Object.assign(document.createElement('p'), { className: 'note sua-vaga',
        innerHTML: `<b>Esta é a sua vaga${v.em_analise ? ', aguardando a moderação' : ''}.</b> É assim que os trabalhadores a veem${v.em_analise ? ' depois de aprovada' : ''}. Você não pode se candidatar a ela; acompanhe os candidatos no modo Contratar.` }));
      deck.querySelector('.note.small')?.remove();
      deck.querySelectorAll('[data-vd]').forEach(b => { b.disabled = true; });
    }
    deck.querySelectorAll('[data-vd]').forEach(b => b.addEventListener('click', () => { b.classList.toggle('on'); b.setAttribute('aria-pressed', b.classList.contains('on')); }));
    deck.querySelectorAll('[data-vavalc]').forEach(b => b.addEventListener('click', () => ui.verAvaliacoes(rpc, b.dataset.vavalc, 'vaga', 'Avaliações de ' + (b.dataset.nome || 'quem contrata'))));
    const bs = deck.querySelector('[data-sim]'), bn = deck.querySelector('[data-nao]');
    if (bs) bs.addEventListener('click', () => candidatar(v, bs).catch(e => ui.toast(e.message)));
    if (bn) bn.addEventListener('click', () => dispensar(v, bn).catch(e => ui.toast(e.message)));
    const ant = deck.querySelector('[data-ant]'); if (ant) ant.addEventListener('click', () => { pos--; S.ultimaDispensada = null; mostrar(); });
    const prox = deck.querySelector('[data-prox]'); if (prox) prox.addEventListener('click', () => { pos++; S.ultimaDispensada = null; mostrar(); });
    const df = deck.querySelector('[data-desfazer]');
    if (df) df.addEventListener('click', () => ui.busy(df, async () => { const u = S.ultimaDispensada; await rpc('dispensar_vaga', { p_vaga: u.id, p_desfazer: true }); S.ultimaDispensada = null; S.atual = u.id; await vagas(root, ctx); }));
    const r2 = deck.querySelector('#recDisp2');
    if (r2) r2.addEventListener('click', () => ui.busy(r2, async () => { await rpc('recuperar_vagas_dispensadas'); S.ultimaDispensada = null; S.atual = null; await vagas(root, ctx); }));
  }
  mostrar();
}

// Cartão da vaga no mesmo visual da página inicial
function cartao(v, ui, ocup) {
  const conf = Number(v.confirmados || 0), qtd = Number(v.qtd || 1);
  const logo = v.contratante_logo ? `<img class="logo" src="${ui.esc(fotoUrl(v.contratante_logo))}" alt="Logo de ${ui.esc(v.contratante_nome)}" width="40" height="40">` : `<div class="logo">${ui.esc(ui.ini(v.contratante_nome))}</div>`;
  const vd = (v.dias || []).map(dia).filter(d => !ocup.has(d) && d >= ui.hoje());
  return `<article class="vcartao frente" aria-label="${ui.esc(v.funcao)}">
    ${v.minha ? '<span class="tag-sua">Sua vaga</span>' : ''}<span class="k">Vaga freela${v.sos ? ` <span class="sos-b" title="Serviço imediato">SOS · começa ${ui.esc(quandoComeca(v.proximo_inicio))}</span>` : ''}</span>
    <h3>${ui.esc(v.funcao)}</h3>
    <div class="val">${v.valor_combinar ? 'A combinar' : `${ui.brl(v.valor_diaria).replace(',00', '')}<small>por dia</small>`}</div>
    <div class="chips" role="group" aria-label="Dias que você quer">${vd.map(d => { const on = S.sel.has(d); return `<button type="button" class="chip pick ${on ? 'on' : ''}" data-vd="${ui.esc(v.id)}" data-d="${d}" aria-pressed="${on}">${ui.esc(ui.lbl(d))}</button>`; }).join('')}</div>
    <dl><dt>Horário</dt><dd>${ui.esc(ui.hora(v.hora_inicio))} às ${ui.esc(ui.hora(v.hora_fim))}</dd>
      <dt>Local</dt><dd>${ui.esc(v.bairro || 'Sinop')}${v.dist_km != null ? ` · <b class="dist">${km(v.dist_km)}</b>` : ''}</dd>
      <dt>Pagamento</dt><dd>${ui.esc(v.pagamento || 'A combinar')}</dd>
      <dt>Vagas</dt><dd>${qtd} pessoa(s)${conf ? ` · ${conf} já fechada(s)` : ''}</dd></dl>
    ${(v.extras || []).length ? `<div class="chips">${v.extras.map(e => `<span class="chip soft">${ui.esc(e)}</span>`).join('')}</div>` : ''}
    ${v.info ? `<p class="info">${ui.esc(v.info)}</p>` : ''}
    <div class="vtop quem">${logo}<div><b>${ui.esc(v.contratante_nome)}</b>
      <span class="mut small">${ui.notaOuNova(v.contratante_nota, v.contratante_n, true)}${Number(v.contratante_n) ? ` <button type="button" class="linkbtn" data-vavalc="${ui.esc(v.id)}" data-nome="${ui.esc(v.contratante_nome || '')}">ver</button>` : ''}${v.contratante_pf ? ' · Pessoa física' : ''}</span>
      ${v.contratante_plano ? '<span class="selo">Contratante Plano · contrata com frequência</span>' : ''}</div></div>
  </article>`;
}

function quandoComeca(iso) {
  if (!iso) return 'em breve';
  const d = new Date(iso), h = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const hoje = new Date(); const am = new Date(); am.setDate(am.getDate() + 1);
  if (d.toDateString() === hoje.toDateString()) return 'hoje às ' + h;
  if (d.toDateString() === am.toDateString()) return 'amanhã às ' + h;
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' às ' + h;
}

// ---------------- MINHAS DIÁRIAS ----------------
const ocAguardaMim = a => a.status === 'ocorrencia' && a.ocorrencia && a.ocorrencia.status === 'aberta' && a.ocorrencia.aberta_por === 'contratante' && !a.ocorrencia.respondida_em;
const precisaAcao = a => (a.alteracao_pendente && ['enviada', 'liberada', 'confirmada'].includes(a.status)) || a.status === 'liberada' || ocAguardaMim(a) || (a.status === 'concluida' && !a.aval_trab) || (a.status === 'confirmada' && !a.checkin_em);

async function minhas(root, ctx) {
  const { ui, rpc } = ctx;
  let lista, offline = null;
  try {
    lista = await rpc('minhas_candidaturas') || [];
    salvarCache('minhas-' + ctx.user.id, lista);
  } catch (e) {
    const c = ehErroDeRede(e) ? lerCache('minhas-' + ctx.user.id) : null;
    if (!c) throw e;
    lista = c.v || []; offline = c.em;
  }
  const L = lista.slice()
    .sort((x, y) => (precisaAcao(y) - precisaAcao(x)) || ((ORD[x.status] ?? 20) - (ORD[y.status] ?? 20)) || String((y.dias || [])[0]).localeCompare(String((x.dias || [])[0])));
  if (!L.length) { root.innerHTML = ui.empty('<b>Você ainda não se candidatou</b><span>Vá em Vagas, veja as oportunidades perto de você e toque em "Quero me candidatar".</span><a class="btn" href="#t/vagas">Ver vagas</a>'); return; }
  root.innerHTML = '<h2>Minhas diárias</h2>' +
    (offline ? `<p class="note warn">Sem internet: mostrando o que estava salvo no aparelho (${ui.esc(ui.dataHora(new Date(offline)))}). O check-in funciona mesmo assim.</p>` : '') +
    L.map(a => item(a, ui, offline)).join('');
  root.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => {
    const a = L.find(x => x.id === b.dataset.id); if (a) ACT[b.dataset.act](a, b, root, ctx);
  }));
}

// limite da data de nascimento (AAAA-MM-DD) para 'anos' atrás
// data de nascimento sempre em dia/mês/ano (o campo de data do celular às vezes mostra mm/dd/yyyy)
const isoParaBr = v => { const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
const brParaIso = v => {
  v = String(v || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const m = v.match(/^(\d{2})\/(\d{2})\/(\d{4})$/); if (!m) return '';
  const iso = `${m[3]}-${m[2]}-${m[1]}`, d = new Date(iso + 'T12:00:00');
  return !isNaN(d) && d.getDate() === +m[1] && d.getMonth() + 1 === +m[2] ? iso : '';
};
const mascaraData = v => { const d = String(v).replace(/\D/g, '').slice(0, 8); return d.length > 4 ? `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}` : d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d; };
const limiteNasc = anos => { const d = new Date(); d.setFullYear(d.getFullYear() - anos); return d.toISOString().slice(0, 10); };

const MOTIVO_TXT = { sem_resposta: 'informou que você não respondeu depois que ele liberou seu contato', faltou: 'informou que você confirmou e não foi', desmarcou: 'recebeu seu aviso de que não ia' };

function item(a, ui, offline) {
  const v = a.vaga || {}, st = a.status, oc = a.ocorrencia; let act = '';
  const wa = a.contratante_whatsapp ? `<a class="btn wa" href="${ui.esc(ui.waLink(a.contratante_whatsapp, `Olá! Sou do freelaSinop, sobre a vaga de ${v.funcao || ''}.`))}" target="_blank" rel="noopener">Chamar no WhatsApp</a>` : '';
  if (st === 'enviada') act = `<p class="note">O contratante recebeu seu perfil (sem CPF e sem endereço). Se ele liberar seu contato, a diária aparece aqui para você confirmar.</p><button class="btn ghost" type="button" data-act="cancelar" data-id="${ui.esc(a.id)}">Cancelar candidatura</button>`;
  if (st === 'liberada') act = `<p class="note">O contratante quer você e vai chamar no WhatsApp. <b>Confirme em até 12 h.</b> Se não confirmar nem responder, ele pode pedir crédito e isso pode contar como falta.${a.contratante_whatsapp ? ` WhatsApp: <b>${ui.esc(ui.fmtWa(a.contratante_whatsapp))}</b>` : ''}</p><div class="brow"><button class="btn" type="button" data-act="confirmar" data-id="${ui.esc(a.id)}">Confirmo presença</button><button class="btn ghost" type="button" data-act="desistir" data-id="${ui.esc(a.id)}">Não posso</button></div>${wa}`;
  const pend = checkinPendente(a.id);
  if (pend && (st === 'confirmada' || st === 'ocorrencia')) {
    act = pend.erro
      ? `<p class="note warn">O check-in guardado no aparelho (${ui.esc(ui.dataHora(pend.quando))}) não foi aceito: ${ui.esc(pend.erro)}</p><button class="btn ghost" type="button" data-act="descartar" data-id="${ui.esc(a.id)}">Descartar e fazer de novo</button>`
      : `<p class="note"><b>Check-in guardado no aparelho às ${ui.esc(ui.dataHora(pend.quando))}</b>${pend.codigo ? ' com o código do contratante' : ''}. Ele é enviado sozinho quando a internet voltar: não limpe os dados do navegador até lá.</p>${navigator.onLine ? `<button class="btn ghost" type="button" data-act="enviarpend" data-id="${ui.esc(a.id)}">Enviar agora</button>` : ''}`;
  } else if (st === 'confirmada') act = (a.checkin_em
    ? `<p class="note">Check-in feito em <b>${ui.esc(ui.dataHora(a.checkin_em))}</b>${a.checkin_dist_m != null ? `, a ${Number(a.checkin_dist_m)} m do local` : ''}${a.checkin_offline ? ' (sem internet, enviado depois)' : ''}. Aguardando o contratante registrar a presença.</p>`
    : `<p class="note">Local: ${ui.esc(v.endereco || '')}${v.bairro ? ' – ' + ui.esc(v.bairro) : ''}. No dia, faça o check-in ao chegar: é a sua prova de presença.</p><div class="brow"><button class="btn dark" type="button" data-act="checkin" data-id="${ui.esc(a.id)}">Fazer check-in no local</button><button class="btn ghost" type="button" data-act="desistir" data-id="${ui.esc(a.id)}">Não vou poder ir</button></div>`) + wa;
  if (st === 'sem_resposta') act = `<p class="note warn">Você não confirmou em 12 h. O contratante pode pedir o crédito com provas. Se ficar comprovado que você não respondeu, conta como falta.</p>${wa}`;
  if (st === 'ocorrencia' && oc && !pend) {
    if (ocAguardaMim(a)) act = `<p class="note warn">O contratante ${ui.esc(MOTIVO_TXT[oc.motivo] || 'abriu um pedido de crédito')}. <b>Responda até ${ui.esc(ui.dataHora(oc.prazo_resposta))}</b>: sem resposta, conta como falta. Se teve um motivo (atestado, emergência), envie a prova: falta justificada não negativa você.</p><button class="btn" type="button" data-act="responder" data-id="${ui.esc(a.id)}">Responder</button>`;
    else act = '<p class="note">Em análise pela moderação (até 72 h). Nenhuma punição até a decisão.</p>';
  }
  if (st === 'falta') act = `<p class="note warn">Falta confirmada${oc && oc.automatica ? ' (sem resposta no prazo ou desmarcou em cima da hora sem justificativa)' : ''}. Ela conta para suspensão: 1ª falta 7 dias, 2ª 30 dias, 3ª banimento.</p>`;
  if (st === 'justificada') act = '<p class="note">Falta justificada aceita: o contratante recebeu o crédito e você não foi negativado.</p>';
  if (st === 'encerrada') act = '<p class="note">O pedido de crédito do contratante foi negado. Sem penalidade para você.</p>';
  if (st === 'concluida') act = a.aval_trab ? '<p class="mut">Você já avaliou este contratante.</p>' : `<button class="btn" type="button" data-act="avaliar" data-id="${ui.esc(a.id)}">Avaliar contratante</button>`;
  if (st === 'contestada') act = '<p class="note">A moderação analisa em até 72 h. Nenhuma punição até a decisão.</p>';
  // check-in guardado recusado numa diária que já mudou de situação: avisa em vez de sumir com ele
  if (pend && pend.erro && st !== 'confirmada' && st !== 'ocorrencia')
    act = `<p class="note warn">O check-in guardado no aparelho (${ui.esc(ui.dataHora(pend.quando))}) não foi aceito: ${ui.esc(pend.erro)}</p><button class="btn ghost" type="button" data-act="descartar" data-id="${ui.esc(a.id)}">Descartar</button>` + act;
  const ativo = ['enviada', 'liberada', 'confirmada'].includes(st);
  if (a.alteracao_pendente && ativo && !pend) {
    const naoComecou = !a.inicio || new Date(a.inicio) > new Date();
    act = `<div class="note warn"><b>O contratante alterou esta vaga</b>${a.alteracao_em ? ' em ' + ui.esc(ui.dataHora(a.alteracao_em)) : ''}.<br>O que mudou: ${ui.esc(a.alteracao_txt || '')}.<br>${naoComecou ? 'Se não servir mais para você, pode sair <b>sem penalidade</b> até o início da diária.' : ''}</div>
      <div class="brow"><button class="btn" type="button" data-act="ciente" data-id="${ui.esc(a.id)}">Continuo na vaga</button>${naoComecou ? `<button class="btn ghost" type="button" data-act="${st === 'enviada' ? 'cancelar' : 'desistiralt'}" data-id="${ui.esc(a.id)}">${st === 'enviada' ? 'Cancelar candidatura' : 'Desistir sem penalidade'}</button>` : ''}</div>${st === 'enviada' ? '' : wa}`;
  }
  if (offline && !pend) act = act.replace(/<button class="btn( ghost)?" type="button" data-act="(cancelar|confirmar|desistir|desistiralt|ciente|responder|avaliar)"[^>]*>[^<]*<\/button>/g, '');
  return `<div class="item"><div class="ih"><b>${ui.esc(v.funcao || 'Vaga')}</b><span class="tag t-${ui.esc(st)}">${ui.esc(ST[st] || st)}</span></div>
    <div class="mut">${ui.esc(a.contratante_nome || '')} · ${ui.esc(ui.valorVaga(v))} · ${ui.esc(ui.hora(v.hora_inicio))}–${ui.esc(ui.hora(v.hora_fim))}</div>
    ${ui.daysChips(a.dias)}${act}</div>`;
}

async function enviarArquivos(fs) { const paths = []; for (const f of fs) paths.push(await upload('provas', f)); return paths; }

const ACT = {
  cancelar: (a, b, root, ctx) => ctx.ui.busy(b, async () => {
    if (!await ctx.ui.confirmar('Cancelar candidatura?', 'O contratante deixa de ver seu perfil nesta vaga.', 'Cancelar candidatura')) return;
    await ctx.rpc('cancelar_candidatura', { p_cand: a.id }); ctx.ui.toast('Candidatura cancelada.'); await minhas(root, ctx);
  }),
  confirmar: (a, b, root, ctx) => ctx.ui.busy(b, async () => {
    await ctx.rpc('confirmar_presenca', { p_cand: a.id }); ctx.ui.toast('Presença confirmada. Suas outras candidaturas nesses dias foram retiradas.'); await minhas(root, ctx);
  }),
  ciente: (a, b, root, ctx) => ctx.ui.busy(b, async () => {
    await ctx.rpc('ciente_alteracao', { p_cand: a.id }); ctx.ui.toast('Certo, você continua na vaga.'); await minhas(root, ctx);
  }),
  desistiralt: (a, b, root, ctx) => ctx.ui.busy(b, async () => {
    if (!await ctx.ui.confirmar('Sair desta vaga?', 'Como o contratante alterou a vaga, você sai sem penalidade e o contratante é avisado.', 'Sair sem penalidade')) return;
    await ctx.rpc('desistir', { p_cand: a.id }); ctx.ui.toast('Pronto. Você saiu da vaga sem penalidade.'); await minhas(root, ctx);
  }),
  desistir: (a, b, root, ctx) => {
    const { ui } = ctx;
    const horas = a.inicio ? (new Date(a.inicio) - new Date()) / 36e5 : 99;
    if (a.status === 'liberada' || horas >= 12) {
      return ui.busy(b, async () => {
        if (!await ui.confirmar('Não vai poder ir?', 'Avisando agora não há penalidade: o contratante recebe o valor de volta e chama outra pessoa.', 'Não vou poder ir')) return;
        await ctx.rpc('desistir', { p_cand: a.id }); ui.toast('Pronto. O contratante foi avisado.'); await minhas(root, ctx);
      });
    }
    const box = ui.openModal(`<h3>Faltam menos de 12 h</h3>
      <p class="note warn">Desmarcar agora <b>sem justificativa</b> conta como falta (1ª: 7 dias fora; 2ª: 30 dias; 3ª: banimento).</p>
      <p>Se você tem um motivo válido (atestado médico, emergência familiar, acidente), conte o que houve e anexe a prova. A moderação analisa e, se aceitar, você não é negativado.</p>
      <label class="lbl">O que aconteceu<textarea id="dt" rows="3" maxlength="1500"></textarea></label>
      <label class="lbl">Prova (atestado, declaração, foto)<input type="file" id="df" multiple accept="image/*,.pdf"></label>
      <p class="err" id="de"></p>
      <div class="mact"><button class="btn ghost" data-close>Voltar</button><button class="btn ghost" id="dsem">Desmarcar sem justificativa</button><button class="btn" id="dok">Enviar justificativa</button></div>`);
    const err = box.querySelector('#de');
    box.querySelector('#dsem').addEventListener('click', e => ui.busy(e.currentTarget, async () => {
      await ctx.rpc('desistir', { p_cand: a.id }); ui.closeModal(); ui.toast('Desmarcado. A falta foi registrada.'); await minhas(root, ctx);
    }));
    box.querySelector('#dok').addEventListener('click', e => {
      const t = box.querySelector('#dt').value.trim(), fs = [...box.querySelector('#df').files];
      if (t.length < 10) { err.textContent = 'Conte o que aconteceu (mínimo 10 caracteres).'; return; }
      if (!fs.length) { err.textContent = 'Anexe pelo menos uma prova.'; return; }
      if (fs.length > 5) { err.textContent = 'Envie no máximo 5 arquivos.'; return; }
      ui.busy(e.currentTarget, async () => {
        const paths = await enviarArquivos(fs);
        await ctx.rpc('desistir', { p_cand: a.id, p_texto: t, p_arquivos: paths });
        ui.closeModal(); ui.toast('Justificativa enviada para análise. O contratante foi avisado.'); await minhas(root, ctx);
      });
    });
  },
  responder: (a, b, root, ctx) => {
    const { ui } = ctx;
    const box = ui.openModal(`<h3>Responder ao pedido</h3>
      <fieldset><legend>O que aconteceu?</legend>
        <label class="ck"><input type="radio" name="rt" value="justificou"> <span>Tive um motivo para não ir ou não responder (atestado, emergência)</span></label>
        <label class="ck"><input type="radio" name="rt" value="contestou"> <span>Não é verdade: eu fui trabalhar / eu respondi o contratante</span></label></fieldset>
      ${a.checkin_em ? `<p class="note">Seu check-in vai anexado: ${ui.esc(ui.dataHora(a.checkin_em))}${a.checkin_dist_m != null ? `, a ${Number(a.checkin_dist_m)} m do local` : ''}.</p>` : ''}
      <label class="lbl">Explique<textarea id="rx" rows="3" maxlength="1500"></textarea></label>
      <label class="lbl">Provas (atestado, prints do WhatsApp, fotos)<input type="file" id="rf" multiple accept="image/*,.pdf"></label>
      <p class="err" id="re2"></p>
      <div class="mact"><button class="btn ghost" data-close>Cancelar</button><button class="btn" id="rok2">Enviar resposta</button></div>`);
    const ok = box.querySelector('#rok2'), err = box.querySelector('#re2');
    ok.addEventListener('click', () => {
      const tipo = box.querySelector('[name=rt]:checked')?.value, t = box.querySelector('#rx').value.trim(), fs = [...box.querySelector('#rf').files];
      if (!tipo) { err.textContent = 'Escolha uma das opções.'; return; }
      if (t.length < 10) { err.textContent = 'Explique o que aconteceu (mínimo 10 caracteres).'; return; }
      if (!fs.length && (tipo === 'justificou' || !a.checkin_em)) { err.textContent = 'Anexe pelo menos uma prova.'; return; }
      if (fs.length > 5) { err.textContent = 'Envie no máximo 5 arquivos.'; return; }
      ui.busy(ok, async () => {
        const paths = await enviarArquivos(fs);
        await ctx.rpc('responder_ocorrencia', { p_cand: a.id, p_tipo: tipo, p_texto: t, p_arquivos: paths });
        ui.closeModal(); ui.toast('Resposta enviada. A moderação decide em até 72 h.'); await minhas(root, ctx);
      });
    });
  },
  avaliar: async (a, b, root, ctx) => {
    const r = await ctx.ui.rateModal({ alvo: 'contratante', nome: a.contratante_nome });
    if (!r) return;
    await ctx.ui.busy(b, async () => {
      await ctx.rpc('avaliar', { p_cand: a.id, p_estrelas: r.estrelas, p_motivos: r.motivos, p_comentario: r.comentario });
      ctx.ui.toast('Avaliação enviada. Ela aparece quando o contratante também avaliar, ou em 7 dias.'); await minhas(root, ctx);
    });
  },
  descartar: (a, b, root, ctx) => { descartarCheckin(a.id); ctx.ui.toast('Check-in guardado descartado.'); minhas(root, ctx); },
  enviarpend: (a, b, root, ctx) => ctx.ui.busy(b, async () => {
    const r = await sincronizarCheckins(ctx.rpc, upload, ctx.user.id);
    if (r.erros.length) ctx.ui.toast('Não foi aceito: ' + r.erros[0].erro);
    else if (r.enviados) ctx.ui.toast('Check-in enviado.');
    else ctx.ui.toast('Ainda sem internet. Tente de novo em instantes.');
    await minhas(root, ctx);
  }),
  checkin: (a, b, root, ctx) => {
    const { ui } = ctx, v = a.vaga || {};
    const box = ui.openModal(`<h3>Check-in no local</h3><p class="note">Local da vaga: ${ui.esc(v.endereco || '')}${v.bairro ? ' – ' + ui.esc(v.bairro) : ''}</p>
      <p>O app registra o horário e a sua localização. Isso vale como prova de presença se houver disputa. <b>Funciona sem internet:</b> fica guardado no aparelho e é enviado quando a internet voltar.</p>
      <label class="lbl">Código de presença (opcional, a prova mais forte)
        <input id="ckc" inputmode="numeric" autocomplete="off" maxlength="6" pattern="[0-9]*" placeholder="6 números">
        <span class="mut small" style="font-weight:400">Peça ao contratante: ele abre "Código de presença" no app dele (funciona sem internet). O código muda a cada 5 minutos e prova que você estava lá nesse horário.</span></label>
      <label class="lbl">Foto no local (opcional, ajuda como prova)<input type="file" id="ckf" accept="image/*" capture="environment"></label>
      <p class="err" id="cke"></p>
      <div class="mact"><button class="btn ghost" data-close>Cancelar</button><button class="btn" id="ckok">Registrar check-in</button></div>`);
    const ok = box.querySelector('#ckok'), err = box.querySelector('#cke');
    const cod = () => box.querySelector('#ckc').value.replace(/\D/g, '');
    const guardar = async (lat, lng, precisao, quando) => {
      const f = box.querySelector('#ckf').files[0];
      let foto = null;
      if (f) { try { foto = await comprimirFoto(f); } catch (e) { foto = null; } }
      guardarCheckin({ uid: ctx.user.id, cand: a.id, lat, lng, precisao, quando, codigo: cod() || null, foto });
      ui.closeModal();
      ui.toast(`Sem internet: check-in guardado no aparelho às ${new Date(quando).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}. Será enviado quando a internet voltar.`);
      await minhas(root, ctx);
    };
    const enviar = async (lat, lng, precisao) => {
      const quando = new Date().toISOString();
      if (cod() && cod().length !== 6) { err.textContent = 'O código de presença tem 6 números.'; return; }
      if (!navigator.onLine) return guardar(lat, lng, precisao, quando);
      try {
        const f = box.querySelector('#ckf').files[0];
        const foto = f ? await upload('provas', f) : null;
        await ctx.rpc('fazer_checkin', { p_cand: a.id, p_lat: lat, p_lng: lng, p_foto: foto, p_codigo: cod() || null, p_precisao: precisao ?? null });
        ui.closeModal(); ui.toast('Check-in registrado.'); await minhas(root, ctx);
      } catch (e) {
        if (ehErroDeRede(e)) return guardar(lat, lng, precisao, quando); // caiu a internet no meio: guarda
        throw e;
      }
    };
    ok.addEventListener('click', () => {
      ok.disabled = true; err.textContent = 'Pegando sua localização…';
      if (!navigator.geolocation) { semLocal('Este aparelho não informa a localização.'); return; }
      // O GPS funciona sem internet (pode demorar um pouco mais).
      navigator.geolocation.getCurrentPosition(
        p => ui.busy(ok, () => enviar(p.coords.latitude, p.coords.longitude, Math.round(p.coords.accuracy))).then(() => { if (box.isConnected) err.textContent = ''; }),
        e => semLocal(e.code === 1 ? 'Você não permitiu a localização. Libere a localização do navegador para este site e tente de novo.' : 'Não foi possível pegar a localização.'),
        { enableHighAccuracy: true, timeout: 30000, maximumAge: 0 });
    });
    function semLocal(msg) {
      ok.disabled = false; err.textContent = msg + ' Você também pode registrar sem localização (a prova fica mais fraca: envie a foto ou o código).';
      if (!box.querySelector('#cksem')) {
        const s = document.createElement('button'); s.className = 'btn ghost'; s.id = 'cksem'; s.type = 'button'; s.textContent = 'Registrar sem localização';
        s.addEventListener('click', () => ui.busy(s, () => enviar(null, null, null)));
        box.querySelector('.mact').prepend(s);
      }
    }
  }
};

// ---------------- MEU CADASTRO ----------------
async function perfil(root, ctx) {
  const { ui, rpc } = ctx;
  const novo = !ctx.perfil.dados, sit = situacao(ctx.perfil.dados);
  let d = ctx.perfil.dados || {}, sug = null;
  // já tem cadastro como profissional ou contratante: traz nome, WhatsApp, CPF e foto para não digitar de novo
  if (novo) { try { sug = await rpc('sugestao_trabalhador'); } catch (e) { sug = null; } if (sug) d = { ...sug }; }
  // nome informado ao criar a conta
  if (novo && !d.nome && ctx.user?.user_metadata?.nome) d = { ...d, nome: ctx.user.user_metadata.nome };
  let fotoNova = null;
  const foto = fotoUrl(d.foto_path);
  const comVitrine = novo && ambos.get() && !ctx.perfil.tem_profissional;
  let servicos = [];
  if (comVitrine) { try { servicos = (await rpc('servicos_lista')) || []; } catch (e) { servicos = []; } }
  const escolhidos = new Set();
  root.innerHTML = `${novo ? `<h1 class="cad-titulo">${ui.esc(CADASTRO[comVitrine ? 'ambos' : 'trabalhador'].titulo)}</h1>${faixaCadastro(comVitrine ? 'ambos' : 'trabalhador', '#escolher')}<div class="note" style="margin-bottom:12px">Complete seu cadastro para ver as vagas. CPF e endereço nunca aparecem para quem contrata.</div>` : ''}
  <div class="phead"><span id="pv">${ui.avatar(d.nome || 'Você', foto, 72)}</span><div><h2>${ui.esc(d.nome || 'Meu cadastro')}</h2>
    ${novo ? '' : `<span class="mut">${ui.notaOuNova(d.nota, d.n_avaliacoes)} · ${ui.esc(sit.txt)}</span>${ui.selosPerfil(ctx.perfil)}`}</div></div>
  ${novo ? '' : `<div class="stats"><div class="stat"><b>${Number(d.presencas || 0)}</b><span>diárias</span></div><div class="stat"><b>${Number(d.faltas || 0)}</b><span>faltas</span></div><div class="stat"><b>${Number(d.strikes || 0)}</b><span>ocorrências</span></div><div class="stat"><b>${Number(d.n_avaliacoes || 0)}</b><span>avaliações</span></div></div>${Number(d.n_avaliacoes) ? '<button type="button" class="btn ghost" data-minhasav style="margin-bottom:12px">Ver as avaliações que você recebeu</button>' : ''}`}
  <form id="fTrab" class="form" novalidate>
    ${sug ? `<p class="note" style="margin:0">Trouxemos ${['nome', 'whatsapp', 'cpf', 'foto_path'].filter(k => sug[k]).map(k => ({ nome: 'nome', whatsapp: 'WhatsApp', cpf: 'CPF', foto_path: 'foto' })[k]).join(', ')} do seu outro cadastro. Confira e complete o resto.</p>` : ''}
    <label>Foto do rosto (recomendada: quem contrata escolhe mais quem tem foto)<input type="file" id="tf" accept="image/*"></label>
    <label>Nome completo<input id="tn" value="${ui.esc(d.nome || '')}" autocomplete="name"></label>
    <div class="row2"><label>Data de nascimento<input id="tb" type="text" inputmode="numeric" autocomplete="bday" maxlength="10" placeholder="dd/mm/aaaa" value="${ui.esc(isoParaBr(d.nascimento))}"><span class="err small" data-nascerr></span></label><label>Idade<input id="ta" value="${d.nascimento ? ui.idade(d.nascimento) + ' anos' : ''}" disabled></label></div>
    <div class="row2"><label>WhatsApp<input id="tw" value="${ui.esc(ui.fmtWa(d.whatsapp || ''))}" inputmode="tel" autocomplete="tel" placeholder="(66) 99999-9999"></label><label>CPF<input id="tc" value="${ui.esc(ui.fmtCpf(d.cpf || ''))}" inputmode="numeric" placeholder="000.000.000-00"></label></div>
    <div class="row2"><label>CEP<input id="tcep" value="${ui.esc(ui.fmtCep(d.cep || ''))}" inputmode="numeric" autocomplete="postal-code"></label><label>Cidade<input id="tcid" value="${ui.esc(d.cidade || 'Sinop-MT')}"></label></div>
    <div class="row3"><label>Rua<input id="tr" value="${ui.esc(d.rua || '')}" autocomplete="address-line1"></label><label>Nº<input id="tnum" value="${ui.esc(d.numero || '')}"></label></div>
    <div class="row2"><label>Bairro<input id="tbai" value="${ui.esc(d.bairro || '')}"></label><label>Complemento<input id="tcomp" value="${ui.esc(d.complemento || '')}"></label></div>
    <p class="mut small" style="margin:-4px 0 0">Quem contrata vê só seu primeiro nome (com a inicial do sobrenome), foto, idade, bairro, nota e a apresentação. Nome completo e WhatsApp só depois de liberar o contato. CPF e endereço nunca.</p>
    <label>Mini apresentação: onde você já trabalhou e o que sabe fazer<textarea id="tp" rows="5" placeholder="Ex.: Trabalhei 2 anos como garçom em buffet e sei montar mesa e servir. Não coloque telefone nem redes sociais.">${ui.esc(d.apresentacao || '')}</textarea><span class="mut small" id="tpc"></span></label>
    ${comVitrine ? `<fieldset class="vit-extra"><legend>Seu negócio na vitrine</legend>
      <p class="mut small" style="margin:0 0 8px">${ui.esc(precoVitrine())} A diária continua grátis sempre, mesmo se a vitrine não for paga.</p>
      <label>Nome do negócio (opcional)<input id="vn" maxlength="60" placeholder="Ex.: Elétrica Souza. Em branco, usamos seu nome"></label>
      <p class="mut small" style="margin:4px 0">Serviços que você faz (até 3)</p>
      <div class="chips">${servicos.filter(x => x.id !== 'outros').map(x => `<button type="button" class="chip pick" data-vsv="${ui.esc(x.id)}" aria-pressed="false">${ui.esc(x.nome)}${x.exige_doc ? ' 📄' : ''}</button>`).join('')}</div>
      <label>Sobre o seu trabalho (opcional)<textarea id="vd" rows="2" maxlength="300" placeholder="Ex.: Instalação elétrica residencial, 10 anos de experiência."></textarea></label>
      <p class="mut small" style="margin:0">📄 = precisa de documento conferido pela moderação. Depois você completa fotos, bairros e preço em Vitrine.</p>
    </fieldset>` : ''}
    <label class="ck"><input type="checkbox" id="tl" ${d.lgpd_aceite_em ? 'checked' : ''}> <span>Li e aceito os <a href="/legal/termos.html" target="_blank" rel="noopener">termos de uso</a> e a <a href="/legal/privacidade.html" target="_blank" rel="noopener">política de privacidade</a> (LGPD).</span></label>
    <p class="err" id="terr"></p><button class="btn full" id="tsave">Salvar cadastro</button></form>`;

  const $ = s => root.querySelector(s);
  const upW = () => { const n = ui.words($('#tp').value); $('#tpc').textContent = n + ' de 200 palavras'; $('#tpc').className = 'small ' + (n > 200 ? 'warn' : 'mut'); };
  upW();
  $('#tp').addEventListener('input', upW);
  root.querySelector('[data-minhasav]')?.addEventListener('click', () => ui.verAvaliacoes(rpc, null, 'eu', 'Suas avaliações'));
  if (!novo) { root.insertAdjacentHTML('beforeend', blocoPerfis(ctx.perfil) + blocoConta()); ligarPerfis(root, ctx); ligarConta(root); }
  root.querySelectorAll('[data-vsv]').forEach(b => b.addEventListener('click', () => {
    const id = b.dataset.vsv;
    if (escolhidos.has(id)) escolhidos.delete(id); else if (escolhidos.size < 3) escolhidos.add(id); else { ui.toast('Escolha até 3 serviços.'); return; }
    b.classList.toggle('on', escolhidos.has(id)); b.setAttribute('aria-pressed', escolhidos.has(id));
  }));
  $('#fTrab').addEventListener('input', e => { if (e.target.getAttribute('aria-invalid') === 'true') e.target.setAttribute('aria-invalid', 'false'); });
  $('#tw').addEventListener('input', e => e.target.value = ui.fmtWa(e.target.value));
  $('#tc').addEventListener('input', e => e.target.value = ui.fmtCpf(e.target.value));
  $('#tcep').addEventListener('input', e => e.target.value = ui.fmtCep(e.target.value));
  $('#tb').addEventListener('input', e => {
    if (!/^\d{4}-/.test(e.target.value)) e.target.value = mascaraData(e.target.value);
    const iso = brParaIso(e.target.value);
    const a = iso ? ui.idade(iso) : null; $('#ta').value = a == null || isNaN(a) ? '' : a + ' anos';
    const msg = e.target.value.length < 10 ? '' : a == null || isNaN(a) ? 'Data inválida.' : a < 18 ? 'O cadastro é só para maiores de 18 anos.' : a > 100 ? 'Confira a data de nascimento.' : '';
    root.querySelector('[data-nascerr]').textContent = msg; e.target.setAttribute('aria-invalid', msg ? 'true' : 'false');
  });
  $('#tf').addEventListener('change', e => {
    const f = e.target.files[0]; if (!f) return;
    if (!/^image\//.test(f.type)) { ui.toast('Escolha uma imagem.'); e.target.value = ''; return; }
    if (f.size > 8 * 1024 * 1024) { ui.toast('Foto muito grande (máximo 8 MB).'); e.target.value = ''; return; }
    fotoNova = f; $('#pv').innerHTML = ui.avatar(d.nome || 'Você', URL.createObjectURL(f), 72);
  });

  $('#fTrab').addEventListener('submit', e => {
    e.preventDefault();
    const g = id => $('#' + id).value.trim(), E = [], bad = new Set();
    if (g('tn').split(/\s+/).length < 2) { E.push('Informe nome e sobrenome.'); bad.add('tn'); }
    const nasc = brParaIso(g('tb')), id = nasc ? ui.idade(nasc) : null; if (!nasc || id == null || isNaN(id) || id < 18) { E.push('O cadastro é só para maiores de 18 anos.'); bad.add('tb'); }
    if (id > 100) { E.push('Confira a data de nascimento.'); bad.add('tb'); }
    const w = ui.digits(g('tw')); if (w.length !== 11 || w[2] !== '9') { E.push('WhatsApp inválido: use DDD + 9 dígitos.'); bad.add('tw'); }
    if (!ui.cpfOk(g('tc'))) { E.push('CPF inválido.'); bad.add('tc'); }
    ['tr', 'tnum', 'tbai', 'tcid'].forEach(i => { if (!g(i)) bad.add(i); });
    if (['tr', 'tnum', 'tbai', 'tcid'].some(i => bad.has(i))) E.push('Preencha o endereço (rua, número, bairro e cidade).');
    const nw = ui.words(g('tp')); if (nw < 3 || nw > 200) { E.push(`Apresentação: entre 3 e 200 palavras (agora: ${nw}).`); bad.add('tp'); }
    if (ui.temContato(g('tp'))) { E.push('Tire da apresentação telefone, WhatsApp, e-mail, redes sociais e links. Quem contrata recebe seu WhatsApp quando liberar o contato.'); bad.add('tp'); }
    if (!$('#tl').checked) E.push('É preciso aceitar os termos e a política de privacidade.');
    if (comVitrine && !escolhidos.size) E.push('Seu negócio na vitrine: escolha pelo menos 1 serviço.');
    root.querySelectorAll('#fTrab input,#fTrab textarea').forEach(i => i.setAttribute('aria-invalid', bad.has(i.id)));
    if (E.length) { $('#terr').innerHTML = E.map(ui.esc).join('<br>'); return; }
    $('#terr').textContent = '';
    ui.busy($('#tsave'), async () => {
      const foto_path = fotoNova ? await upload('fotos', fotoNova) : d.foto_path;
      const pt = {
        nome: g('tn'), nascimento: nasc, foto_path, whatsapp: w, cpf: ui.digits(g('tc')), cep: ui.digits(g('tcep')),
        rua: g('tr'), numero: g('tnum'), complemento: g('tcomp'), bairro: g('tbai'), cidade: g('tcid'),
        apresentacao: g('tp'), lgpd_aceite: true, lgpd_aceite_em: d.lgpd_aceite_em || new Date().toISOString()
      };
      if (comVitrine) {
        // um cadastro só: cria o perfil de diária e o anúncio do negócio na vitrine juntos (tudo ou nada)
        await rpc('salvar_ambos', { p_trab: pt, p_prof: {
          nome: g('vn') || g('tn'), foto_path, whatsapp: w, documento: ui.digits(g('tc')), servicos: [...escolhidos],
          descricao: g('vd'), toda_sinop: true, bairros: [], fotos: [], lgpd: true } });
        ambos.set(false);
        ui.toast('Cadastro feito! Você aparece nas diárias e na vitrine.');
      } else {
        await rpc('salvar_trabalhador', { p: pt });
        ui.toast(novo ? 'Cadastro feito! Agora escolha seus dias e veja as vagas.' : 'Cadastro salvo. Veja as vagas.');
      }
      // ao terminar o cadastro (novo ou editado), vai direto para as vagas
      await ctx.refresh();
      ctx.go('#t/vagas');
      window.scrollTo(0, 0);
    });
  });
}
