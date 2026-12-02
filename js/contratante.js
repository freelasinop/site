// freelaSinop – telas do contratante (empresa CNPJ ou pessoa física CPF)
import { fotoUrl } from './sb.js';

export const abas = [['vagas', 'Minhas vagas'], ['nova', 'Nova vaga'], ['perfil', 'Cadastro e plano']];

const PLANO = 200, LIM = { avulso: 5, mensal: 20 }, HAB_30 = 8, HAB_SEMANA_PF = 2;
const FUNCOES = ['Servente de obra', 'Pedreiro', 'Carpinteiro', 'Armador', 'Ajudante geral', 'Carga e descarga', 'Ajudante de mudança', 'Limpeza pós-obra', 'Faxina residencial', 'Garçom', 'Repositor', 'Ajudante de colheita'];
const STE = { enviada: 'Novo', liberada: 'Aguardando confirmação', confirmada: 'Confirmado', concluida: 'Compareceu', falta: 'Faltou', contestada: 'Falta contestada', recusada: 'Desistiu', dispensada: 'Dispensado', cancelada: 'Cancelou' };
const LIBERADO = ['liberada', 'confirmada', 'concluida', 'falta', 'contestada'];
const IX_PAG = { contato: 'Contato liberado', plano: 'Plano Mensal' };

let aberta = null; // vaga com candidatos abertos

const hoje = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const isPlano = c => !!c && c.plano === 'mensal' && (!c.plano_ate || c.plano_ate >= hoje());
const ativa = v => v.status === 'aberta' && (v.dias || []).some(d => d >= hoje());
const num = v => Number(v || 0);

export async function render(rota, root, ctx) {
  const c = ctx.perfil?.dados;
  if (!c || rota === 'perfil') return vPerfil(root, ctx, !c);
  if (rota === 'nova') return vNova(root, ctx);
  return vVagas(root, ctx);
}

/* ---------------- Minhas vagas ---------------- */
async function vVagas(root, ctx) {
  const u = ctx.ui, c = ctx.perfil.dados;
  root.innerHTML = u.spinner();
  let preco, vagas;
  try { [preco, vagas] = await Promise.all([ctx.rpc('preco_contato'), ctx.rpc('minhas_vagas')]); }
  catch (e) { root.innerHTML = `<p class="err">${u.esc(e.message)}</p>`; return; }
  vagas = vagas || [];
  preco = num(preco);
  const pl = isPlano(c), lim = LIM[pl ? 'mensal' : 'avulso'];
  const at = vagas.filter(ativa).length;
  const novos = vagas.reduce((s, v) => s + num(v.n_novos), 0);
  const conf = vagas.reduce((s, v) => s + num(v.n_confirmados), 0);
  vagas.sort((a, b) => (ativa(b) - ativa(a)) || String(a.dias?.[0] || '').localeCompare(String(b.dias?.[0] || '')));

  const bar = pl
    ? `<div class="pbar on"><div><b>Plano Mensal ativo</b><span>Vagas e contatos ilimitados${c.plano_ate ? ' · renova em ' + u.esc(u.dm(c.plano_ate)) : ''}${num(c.desconto_prox) ? ` por ${u.brl(PLANO - num(c.desconto_prox))} (desconto de ${u.brl(c.desconto_prox)} por desistência)` : ''}</span></div><button class="btn ghost" data-act="go" data-h="#c/perfil">Gerenciar</button></div>`
    : `<div class="pbar"><div><b>Avulso · próximo contato ${u.brl(preco)}${preco === 10 ? ' (1º contato)' : ''}</b><span>O Plano Mensal (${u.brl(PLANO)}) tem contatos ilimitados e compensa a partir de 10 contatos por mês.</span></div><button class="btn" data-act="assinar">Assinar plano</button></div>`;

  root.innerHTML = `${bar}
  <div class="stats">${stat(u, at + '/' + lim, 'vagas ativas')}${stat(u, novos, 'novos candidatos')}${stat(u, conf, 'confirmados')}${stat(u, u.brl(c.credito || 0), 'crédito')}</div>
  ${c.status === 'banida' ? `<p class="note warn">Cadastro banido: não é possível publicar vagas.</p>` :
      at >= lim ? `<p class="note warn">Limite de ${lim} vagas ativas atingido.${pl ? '' : ' No Plano Mensal o limite é 20.'}</p>` :
        `<button class="btn full" data-act="go" data-h="#c/nova" style="margin-bottom:12px">Publicar nova vaga</button>`}
  ${c.status === 'advertida' ? `<p class="note warn">Sua conta recebeu uma advertência por falta registrada indevidamente. Uma nova ocorrência leva ao banimento.</p>` : ''}
  ${vagas.length ? vagas.map(v => vagaItem(u, v)).join('') : u.empty('Você ainda não publicou vagas. Toque em "Publicar nova vaga".')}`;

  root.onclick = e => acaoVagas(e, root, ctx, preco);
  if (aberta && vagas.some(v => v.id === aberta)) carregarCandidatos(root, ctx, aberta, preco);
}

function stat(u, v, t) { return `<div class="stat"><b>${u.esc(v)}</b><span>${u.esc(t)}</span></div>`; }

function vagaItem(u, v) {
  const op = aberta === v.id, enc = !ativa(v);
  return `<div class="item"><div class="ih"><b>${u.esc(v.funcao)}</b><span class="price sm">${u.brl(v.valor_diaria)}</span></div>
  <div class="mut">${u.esc(String(v.hora_inicio || '').slice(0, 5))}–${u.esc(String(v.hora_fim || '').slice(0, 5))} · ${u.esc(v.bairro)} · ${num(v.n_confirmados)}/${num(v.qtd)} confirmados${enc ? ' · encerrada' : ''}</div>
  ${u.daysChips(v.dias || [], new Set())}
  <div class="brow"><button class="btn ghost" data-act="toggle" data-id="${u.esc(v.id)}" aria-expanded="${op}">${op ? 'Fechar' : 'Candidatos'} (${num(v.n_candidatos)})${num(v.n_novos) && !op ? ` · ${num(v.n_novos)} novo` : ''}</button>
  ${!enc ? `<button class="btn ghost" data-act="encerrar" data-id="${u.esc(v.id)}">Encerrar vaga</button>` : ''}</div>
  <div id="cands-${u.esc(v.id)}">${op ? u.spinner() : ''}</div></div>`;
}

async function carregarCandidatos(root, ctx, vagaId, preco) {
  const u = ctx.ui, box = root.querySelector(`#cands-${CSS.escape(vagaId)}`);
  if (!box) return;
  box.innerHTML = u.spinner();
  try {
    const L = (await ctx.rpc('candidatos_da_vaga', { p_vaga: vagaId })) || [];
    const vis = L.filter(a => a.status !== 'dispensada' && a.status !== 'cancelada');
    box.innerHTML = vis.length ? vis.map(a => candCard(u, ctx, a, preco)).join('') : `<p class="mut">Ninguém se candidatou ainda.</p>`;
  } catch (e) { box.innerHTML = `<p class="err">${u.esc(e.message)}</p>`; }
}

function candCard(u, ctx, a, preco) {
  const c = ctx.perfil.dados, un = LIBERADO.includes(a.status), id = u.esc(a.cand_id);
  const wa = u.digits(a.whatsapp || '');
  const waLink = wa ? `<a href="https://wa.me/55${wa}" target="_blank" rel="noopener">${u.esc(u.fmtWa(wa))}</a>` : '';
  let act = '';
  if (num(a.dias_30) >= HAB_30 && ['confirmada', 'concluida'].includes(a.status))
    act += `<p class="note warn">${u.esc(a.nome)} já soma ${num(a.dias_30)} diárias com você em 30 dias. Trabalho frequente pode caracterizar vínculo de emprego (CLT, art. 3º): avalie registrar em CLT ou contratar como MEI.</p>`;
  if (c.tipo_doc === 'pf' && num(a.max_semana) > HAB_SEMANA_PF)
    act += `<p class="note warn">Mais de ${HAB_SEMANA_PF} diárias na mesma semana com a mesma pessoa física pode caracterizar empregado doméstico (LC 150/2015, art. 1º).</p>`;
  if (a.status === 'enviada')
    act += `<div class="brow"><button class="btn" data-act="liberar" data-id="${id}">Liberar contato · ${preco ? u.brl(preco) : 'incluso no plano'}</button><button class="btn ghost" data-act="dispensar" data-id="${id}">Dispensar</button></div>`;
  if (a.status === 'liberada')
    act += `<p class="note">WhatsApp: ${waLink}. Aguardando o trabalhador confirmar presença (até 12 h). Se ele não confirmar ou desistir, ${isPlano(c) ? 'você ganha R$ 20 de desconto na próxima mensalidade' : 'o valor pago volta como crédito'}.</p>`;
  if (a.status === 'confirmada')
    act += `<p class="note">WhatsApp: ${waLink} · ${a.checkin_em ? `Check-in às <b>${u.esc(hora(a.checkin_em))}</b>${a.checkin_dist_m != null ? `, a ${num(a.checkin_dist_m)} m do local` : ''}` : 'Sem check-in ainda'}</p>
    <div class="brow"><button class="btn dark" data-act="presenca" data-id="${id}">Compareceu</button><button class="btn ghost" data-act="falta" data-id="${id}" data-ck="${a.checkin_em ? u.esc(hora(a.checkin_em)) : ''}" data-dist="${a.checkin_dist_m ?? ''}" data-nome="${u.esc(a.nome)}">Faltou</button></div>`;
  if (a.status === 'concluida')
    act += a.aval_contr ? `<p class="mut">Você já avaliou.</p>` : `<button class="btn" data-act="avaliar" data-id="${id}" data-nome="${u.esc(a.nome)}">Avaliar trabalhador</button>`;
  if (a.status === 'falta') act += `<p class="mut">Falta registrada. O trabalhador tem 48 h para contestar.</p>`;
  if (a.status === 'contestada') act += `<p class="mut">Falta contestada: a moderação está analisando.</p>`;
  const tag = a.status === 'enviada' ? 't-enviada-e' : 't-' + a.status;
  return `<div class="cand">${u.avatar(a.nome || '?', fotoUrl(a.foto_path), 52)}<div class="cb">
  <div class="ih"><b>${u.esc(a.nome)}</b><span class="tag ${tag}">${u.esc(STE[a.status] || a.status)}</span></div>
  <span class="mut">${a.idade != null ? u.esc(a.idade) + ' anos · ' : ''}${u.esc(a.bairro || '')}</span>
  <span class="small">${u.stars(num(a.nota) || 5)} ${num(a.nota || 5).toFixed(1)} · ${num(a.presencas)} diárias · ${num(a.faltas)} falta(s)</span>
  <p class="apres" style="margin:0">${u.esc(a.apresentacao || '')}</p>
  ${u.daysChips(a.dias || [], new Set())}${act}</div></div>`;
}

const hora = ts => { try { const d = new Date(ts); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); } catch { return ''; } };

async function acaoVagas(e, root, ctx, preco) {
  const t = e.target.closest('[data-act]'); if (!t) return;
  const u = ctx.ui, act = t.dataset.act, id = t.dataset.id;
  const reload = () => vVagas(root, ctx);
  try {
    if (act === 'go') return ctx.go(t.dataset.h);
    if (act === 'assinar') return assinarPlano(ctx, () => ctx.refresh());
    if (act === 'toggle') { aberta = aberta === id ? null : id; return reload(); }
    if (act === 'encerrar') {
      const box = u.openModal(`<h3>Encerrar vaga?</h3><p>Ela sai da lista de vagas dos trabalhadores. Candidaturas já confirmadas continuam valendo.</p><div class="brow"><button class="btn ghost" data-x>Voltar</button><button class="btn" data-ok>Encerrar</button></div>`);
      box.querySelector('[data-x]').onclick = () => u.closeModal();
      box.querySelector('[data-ok]').onclick = async () => { try { await ctx.rpc('encerrar_vaga', { p_vaga: id }); u.closeModal(); u.toast('Vaga encerrada.'); reload(); } catch (er) { u.toast(er.message); } };
      return;
    }
    if (act === 'liberar') return liberar(ctx, id, preco, reload);
    if (act === 'dispensar') { await ctx.rpc('dispensar', { p_cand: id }); u.toast('Candidato dispensado.'); return reload(); }
    if (act === 'presenca') {
      await ctx.rpc('registrar_presenca', { p_cand: id });
      u.toast('Presença registrada.');
      const nome = t.closest('.cand')?.querySelector('.ih b')?.textContent || 'o trabalhador';
      await avaliar(ctx, id, nome);
      return reload();
    }
    if (act === 'avaliar') { await avaliar(ctx, id, t.dataset.nome || 'o trabalhador'); return reload(); }
    if (act === 'falta') {
      const ck = t.dataset.ck, dist = t.dataset.dist;
      const box = u.openModal(`<h3>Registrar falta de ${u.esc(t.dataset.nome || 'trabalhador')}?</h3>
      ${ck ? `<p class="note warn">Atenção: há check-in às ${u.esc(ck)}${dist !== '' ? `, a ${u.esc(dist)} m do local` : ''}. Se a falta for contestada e a presença comprovada, sua conta leva advertência; na reincidência, é banida.</p>` : `<p class="note">Sem check-in registrado.</p>`}
      <p>O trabalhador tem 48 h para contestar. Sem contestação, vira ocorrência na conta dele.</p>
      <div class="brow"><button class="btn ghost" data-x>Voltar</button><button class="btn" data-ok>Registrar falta</button></div>`);
      box.querySelector('[data-x]').onclick = () => u.closeModal();
      box.querySelector('[data-ok]').onclick = async () => { try { await ctx.rpc('registrar_falta', { p_cand: id }); u.closeModal(); u.toast('Falta registrada.'); reload(); } catch (er) { u.toast(er.message); } };
      return;
    }
  } catch (er) { u.toast(er.message); }
}

async function avaliar(ctx, cand, nome) {
  const u = ctx.ui;
  const r = await u.rateModal({ alvo: 'trabalhador', nome });
  if (!r) return;
  try { await ctx.rpc('avaliar', { p_cand: cand, p_estrelas: r.estrelas, p_motivos: r.motivos || [], p_comentario: r.comentario || '' }); u.toast('Avaliação enviada às cegas: aparece quando os dois avaliarem ou em 7 dias.'); }
  catch (e) { u.toast(e.message); }
}

function liberar(ctx, cand, preco, reload) {
  const u = ctx.ui, c = ctx.perfil.dados;
  const go = async usar => {
    try {
      const r = await ctx.rpc('solicitar_liberacao', { p_cand: cand, p_usar_credito: !!usar });
      u.closeModal();
      if (r && r.status === 'liberada') { u.toast('Contato liberado. O trabalhador foi avisado para confirmar.'); return reload(); }
      if (r && r.status === 'pagamento') return pagar(ctx, r.pagamento_id, r.valor, () => { u.toast('Pagamento confirmado. Contato liberado.'); reload(); });
      reload();
    } catch (e) { u.toast(e.message); }
  };
  if (!preco) return go(false);
  const temCredito = num(c.credito) >= preco;
  const box = u.openModal(`<h3>Liberar contato</h3><p>Você paga <b>${u.brl(preco)}</b>${preco === 10 ? ' (1º contato, uma vez por CPF/CNPJ)' : ''} e recebe nome completo e WhatsApp. Se o trabalhador não confirmar em 12 h ou desistir, o valor volta como crédito.</p>
  <div class="brow"><button class="btn ghost" data-x>Cancelar</button>${temCredito ? `<button class="btn ghost" data-cr>Usar crédito (${u.brl(c.credito)})</button>` : ''}<button class="btn" data-pix>Pagar com PIX</button></div>`);
  box.querySelector('[data-x]').onclick = () => u.closeModal();
  box.querySelector('[data-pix]').onclick = () => go(false);
  const cr = box.querySelector('[data-cr]'); if (cr) cr.onclick = () => go(true);
}

async function assinarPlano(ctx, depois) {
  const u = ctx.ui, c = ctx.perfil.dados, desc = num(c.desconto_prox);
  const box = u.openModal(`<h3>Assinar Plano Mensal</h3><p><b>${u.brl(PLANO - desc)}</b>${desc ? ` (já com ${u.brl(desc)} de desconto)` : ''} por 30 dias: vagas e contatos ilimitados, até 20 vagas ativas e selo "Contratante Plano".</p><p class="mut small">Se alguém desistir no mês, a próxima mensalidade tem R$ 20 de desconto (um por mês).</p>
  <div class="brow"><button class="btn ghost" data-x>Cancelar</button><button class="btn" data-ok>Gerar PIX</button></div>`);
  box.querySelector('[data-x]').onclick = () => u.closeModal();
  box.querySelector('[data-ok]').onclick = async () => {
    try { const r = await ctx.rpc('assinar_plano'); u.closeModal(); pagar(ctx, r.pagamento_id, r.valor, () => { u.toast('Plano Mensal ativo.'); depois && depois(); }); }
    catch (e) { u.toast(e.message); }
  };
}

/* ---------------- Modal de pagamento PIX ---------------- */
export async function pagar(ctx, pagamentoId, valor, aoPagar) {
  const u = ctx.ui;
  const box = u.openModal(`<h3>Pagamento PIX</h3><div data-area>${u.spinner()}</div><div class="brow"><button class="btn ghost" data-x>Fechar</button></div>`);
  let timer = null, fechado = false;
  const parar = () => { fechado = true; if (timer) clearInterval(timer); };
  box.querySelector('[data-x]').onclick = () => { parar(); u.closeModal(); };
  const area = box.querySelector('[data-area]');
  let d;
  try {
    const { data } = await ctx.sb.auth.getSession();
    const token = data?.session?.access_token;
    const r = await fetch('/api/pix', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ pagamento_id: pagamentoId }) });
    d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.erro || d.error || 'Não foi possível gerar o PIX. Tente de novo.');
  } catch (e) { area.innerHTML = `<p class="err">${u.esc(e.message)}</p>`; return; }
  const v = d.valor ?? valor;
  if (d.modo === 'asaas') {
    const qr = /^[A-Za-z0-9+/=]+$/.test(d.qr_base64 || '') ? d.qr_base64 : '';
    area.innerHTML = `<p>Valor: <b>${u.brl(v)}</b>. Pague pelo app do seu banco lendo o QR Code ou com o PIX copia e cola.</p>
    ${qr ? `<div style="display:grid;place-items:center;background:#fff;border-radius:12px;padding:12px"><img src="data:image/png;base64,${qr}" width="200" height="200" alt="QR Code PIX"></div>` : ''}
    <label class="small" style="display:grid;gap:4px">PIX copia e cola<textarea readonly rows="3" data-cc>${u.esc(d.copia_cola || '')}</textarea></label>
    <button class="btn full" data-copy>Copiar código PIX</button>
    <p class="mut small" data-st>Aguardando o pagamento… a tela atualiza sozinha.</p>`;
  } else {
    area.innerHTML = `<p>Valor: <b>${u.brl(v)}</b>.</p>
    <p class="note">Faça um PIX para a chave abaixo. Após pagar, aguarde a confirmação (até algumas horas). Você não precisa fazer mais nada.</p>
    <label class="small" style="display:grid;gap:4px">Chave PIX<textarea readonly rows="2" data-cc>${u.esc(d.chave || '')}</textarea></label>
    <button class="btn full" data-copy>Copiar chave PIX</button>
    <p class="mut small" data-st>Código do pagamento: ${u.esc(String(pagamentoId).slice(0, 8))}. Esta tela atualiza sozinha quando confirmarmos.</p>`;
  }
  const cp = area.querySelector('[data-copy]');
  if (cp) cp.onclick = async () => { const txt = area.querySelector('[data-cc]').value; try { await navigator.clipboard.writeText(txt); u.toast('Copiado.'); } catch { area.querySelector('[data-cc]').select(); u.toast('Selecione e copie o código.'); } };
  timer = setInterval(async () => {
    if (fechado || !area.isConnected || box.offsetParent === null) return parar();
    try {
      const { data } = await ctx.sb.from('pagamentos').select('status').eq('id', pagamentoId).single();
      if (data && data.status === 'pago') { parar(); u.closeModal(); aoPagar && aoPagar(); }
    } catch { /* tenta de novo no próximo ciclo */ }
  }, 4000);
}

/* ---------------- Nova vaga ---------------- */
function vNova(root, ctx) {
  const u = ctx.ui, dias = u.proximosDias(14);
  root.innerHTML = `<h2>Nova vaga</h2><form class="form" novalidate data-f>
  <label>O que a pessoa vai fazer<input name="funcao" list="dl-funcoes" placeholder="Ex.: Servente de obra" autocomplete="off"></label>
  <datalist id="dl-funcoes">${FUNCOES.map(f => `<option value="${u.esc(f)}">`).join('')}</datalist>
  <fieldset style="border:0;padding:0;margin:0"><legend style="font-weight:600;margin-bottom:6px">Dias que precisa</legend><div class="days">${dias.map(d => `<button type="button" class="day" data-nday="${d}" aria-pressed="false"><small>${u.esc(u.wd(d))}</small><b>${u.esc(u.dm(d))}</b></button>`).join('')}</div></fieldset>
  <div class="row2"><label>Quantas pessoas<input name="qtd" type="number" min="1" value="1" inputmode="numeric"></label><label>Valor da diária (R$)<input name="valor" type="number" min="1" step="5" inputmode="decimal" placeholder="150"></label></div>
  <div class="row2"><label>Início<input name="hi" type="time" value="07:00"></label><label>Fim<input name="hf" type="time" value="17:00"></label></div>
  <label>Endereço do local<input name="endereco" placeholder="Rua, número ou quadra/lote"></label>
  <label>Bairro / loteamento<input name="bairro"></label>
  <div><button type="button" class="btn ghost" data-geo>Usar minha localização atual (para o check-in)</button><p class="mut small" data-geotxt style="margin:6px 0 0">Opcional: se você estiver no local, isso permite conferir a distância no check-in.</p></div>
  <label>Forma de pagamento da diária<select name="pagamento"><option>PIX no fim do dia</option><option>Dinheiro no fim do dia</option><option>PIX no fim da semana</option></select></label>
  <fieldset style="border:0;padding:0;margin:0"><legend style="font-weight:600;margin-bottom:6px">Você oferece</legend><div class="chips">${['EPI fornecido', 'Almoço incluso', 'Transporte', 'Água e café'].map(x => `<label class="chip" style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" name="extras" value="${x}">${x}</label>`).join('')}</div></fieldset>
  <label>Informações complementares<textarea name="info" rows="3" placeholder="O que levar, roupa, ponto de encontro…"></textarea></label>
  <div class="note" data-cost></div><p class="err" data-err></p>
  <button class="btn full">Publicar vaga</button></form>`;
  const f = root.querySelector('[data-f]');
  let lat = null, lng = null;
  const sel = () => [...f.querySelectorAll('[data-nday].on')].map(b => b.dataset.nday).sort();
  const custo = () => {
    const q = num(f.qtd.value), v = num(f.valor.value), d = sel().length;
    const p = s => { const [h, m] = String(s || '0:0').split(':').map(Number); return h + m / 60; };
    let span = f.hi.value && f.hf.value ? p(f.hf.value) - p(f.hi.value) : 0; if (span <= 0 && f.hi.value && f.hf.value) span += 24;
    const work = span > 6 ? span - 1 : span;
    f.querySelector('[data-cost]').innerHTML = `Custo estimado: <b>${u.brl(q * v * d)}</b> em diárias (${q} × ${d} dia(s) × ${u.brl(v)}), pagos por você direto ao trabalhador.` +
      (work > 8 ? `<br><span class="warn">Jornada de ${String(Math.round(work * 10) / 10).replace('.', ',')} h de trabalho (descontada 1 h de almoço). Acima de 8 h, pague hora extra; o limite é 2 h extras por dia (CLT, art. 59).</span>` : '');
  };
  f.onclick = e => {
    const b = e.target.closest('[data-nday]');
    if (b) { b.classList.toggle('on'); b.setAttribute('aria-pressed', b.classList.contains('on')); custo(); return; }
    if (e.target.closest('[data-geo]')) {
      const txt = f.querySelector('[data-geotxt]');
      if (!navigator.geolocation) { txt.textContent = 'Seu navegador não permite localização.'; return; }
      txt.textContent = 'Buscando localização…';
      navigator.geolocation.getCurrentPosition(p => { lat = p.coords.latitude; lng = p.coords.longitude; txt.textContent = `Localização salva (precisão de ${Math.round(p.coords.accuracy)} m).`; },
        () => { txt.textContent = 'Não foi possível pegar a localização. A vaga pode ser publicada sem ela.'; }, { enableHighAccuracy: true, timeout: 15000 });
    }
  };
  f.oninput = custo;
  custo();
  f.onsubmit = async e => {
    e.preventDefault();
    const E = [], dias = sel();
    if (!f.funcao.value.trim()) E.push('Diga o que a pessoa vai fazer.');
    if (!dias.length) E.push('Escolha pelo menos um dia.');
    if (!(num(f.qtd.value) >= 1)) E.push('Quantidade mínima: 1 pessoa.');
    if (!(num(f.valor.value) > 0)) E.push('Informe o valor da diária.');
    if (!f.hi.value || !f.hf.value) E.push('Informe o horário.');
    if (!f.endereco.value.trim() || !f.bairro.value.trim()) E.push('Informe endereço e bairro.');
    const err = f.querySelector('[data-err]');
    if (E.length) { err.innerHTML = E.map(u.esc).join('<br>'); return; }
    err.textContent = '';
    const btn = f.querySelector('button:not([type=button])'); btn.disabled = true;
    try {
      await ctx.rpc('criar_vaga', { p: {
        funcao: f.funcao.value.trim(), dias, valor_diaria: num(f.valor.value), hora_inicio: f.hi.value, hora_fim: f.hf.value,
        endereco: f.endereco.value.trim(), bairro: f.bairro.value.trim(), lat, lng, qtd: num(f.qtd.value), pagamento: f.pagamento.value,
        extras: [...f.querySelectorAll('[name=extras]:checked')].map(i => i.value), info: f.info.value.trim() } });
      u.toast('Vaga publicada. Trabalhadores com esses dias livres já podem ver.');
      ctx.go('#c/vagas');
    } catch (er) { err.textContent = er.message; btn.disabled = false; }
  };
}

/* ---------------- Cadastro e plano ---------------- */
async function vPerfil(root, ctx, novo) {
  const u = ctx.ui, c = ctx.perfil.dados || {};
  root.innerHTML = u.spinner();
  let preco = 20, pags = [];
  if (!novo) { try { [preco, pags] = await Promise.all([ctx.rpc('preco_contato'), ctx.rpc('meus_pagamentos')]); preco = num(preco); pags = pags || []; } catch (e) { u.toast(e.message); } }
  const pl = isPlano(c), pf = c.tipo_doc === 'pf';
  const total = pags.filter(p => p.status === 'pago').reduce((s, p) => s + num(p.valor), 0);
  root.innerHTML = `${novo ? `<p class="note" style="margin-bottom:12px">Complete seu cadastro para publicar vagas. Empresas entram com CNPJ; casas, produtores rurais e autônomos, com CPF.</p>` : `
  <div class="stats">${stat(u, num(c.nota || 5).toFixed(1), 'nota')}${stat(u, num(c.n_avaliacoes), 'avaliações')}${stat(u, u.brl(c.credito || 0), 'crédito')}${stat(u, num(c.strikes), 'ocorrências')}</div>
  <h2>Plano</h2><div class="plans">
   <div class="plan"${pl ? '' : ' style="border-color:var(--acc,#FF7900)"'}><b>Avulso</b><div class="price sm">${u.brl(20)} <small>por contato</small></div>
    <span class="mut">1º contato: <b>${u.brl(10)}</b>, uma vez por CNPJ ou CPF${preco === 10 ? ' (disponível)' : ' (já usado)'}. Se a pessoa desistir, o valor volta como crédito. Até 5 vagas ativas. Sem mensalidade.</span>${pl ? '' : '<span class="tag">Seu plano</span>'}</div>
   <div class="plan"${pl ? ' style="border-color:var(--acc,#FF7900)"' : ''}><b>Plano Mensal</b><div class="price sm">${u.brl(PLANO)} <small>por mês</small></div>
    <span class="mut">Vagas e contatos ilimitados, até 20 vagas ativas ao mesmo tempo, selo "Contratante Plano". Se alguém desistir no mês, a próxima mensalidade tem R$ 20 de desconto (um por mês).</span>
    ${num(c.desconto_prox) ? `<span class="note">Próxima mensalidade: <b>${u.brl(PLANO - num(c.desconto_prox))}</b></span>` : ''}
    ${pl ? `<span class="tag">Ativo${c.plano_ate ? ' até ' + u.esc(u.dm(c.plano_ate)) : ''}</span><button class="btn ghost" data-act="cancelar">Cancelar renovação</button>` : `<button class="btn" data-act="assinar">Assinar</button>`}</div>
  </div>`}
  <h2>Dados do contratante</h2>
  <form class="form" novalidate data-f>
   <label>Tipo de cadastro<select name="tipo"><option value="pj"${pf ? '' : ' selected'}>Empresa (CNPJ)</option><option value="pf"${pf ? ' selected' : ''}>Pessoa física (CPF): casa, produtor rural, autônomo</option></select></label>
   <label><span data-lnome>${pf ? 'Nome completo' : 'Razão social'}</span><input name="nome" value="${u.esc(c.nome || '')}"></label>
   <label><span data-ldoc>${pf ? 'CPF' : 'CNPJ'}</span><input name="documento" value="${u.esc(c.documento ? (pf ? u.fmtCpf(c.documento) : fmtCnpj(c.documento)) : '')}" inputmode="numeric"></label>
   <div class="row2"><label>Responsável<input name="responsavel" value="${u.esc(c.responsavel || '')}"></label><label>WhatsApp<input name="whatsapp" value="${u.esc(c.whatsapp ? u.fmtWa(c.whatsapp) : '')}" inputmode="tel"></label></div>
   <label>Endereço<input name="endereco" value="${u.esc(c.endereco || '')}"></label>
   <label style="display:flex;gap:8px;align-items:center;font-weight:500"><input type="checkbox" name="lgpd" style="width:20px;min-height:20px"${c.lgpd_aceite_em ? ' checked' : ''}> Li e aceito os <a href="/legal/termos.html" target="_blank" rel="noopener">termos de uso</a> e a <a href="/legal/privacidade.html" target="_blank" rel="noopener">política de privacidade</a>.</label>
   <p class="err" data-err></p><button class="btn full">Salvar</button></form>
  ${novo ? '' : `<h2 style="margin-top:20px">Extrato</h2>${pags.length ? `<table class="stack"><thead><tr><th>Data</th><th>Descrição</th><th>Situação</th><th style="text-align:right">Valor</th></tr></thead><tbody>${pags.map(p => `<tr><td>${u.esc(dataBR(p.created_at))}</td><td>${u.esc(IX_PAG[p.tipo] || p.tipo)}</td><td>${u.esc(p.status === 'pago' ? 'Pago' : p.status === 'pendente' ? 'Aguardando PIX' : 'Cancelado')}</td><td style="text-align:right">${u.brl(p.valor)}</td></tr>`).join('')}<tr><td></td><td><b>Total pago</b></td><td></td><td style="text-align:right"><b>${u.brl(total)}</b></td></tr></tbody></table>` : `<p class="mut">Nenhum pagamento ainda.</p>`}`}`;

  const f = root.querySelector('[data-f]');
  f.tipo.onchange = () => { const p = f.tipo.value === 'pf'; f.querySelector('[data-lnome]').textContent = p ? 'Nome completo' : 'Razão social'; f.querySelector('[data-ldoc]').textContent = p ? 'CPF' : 'CNPJ'; };
  f.oninput = e => {
    if (e.target.name === 'whatsapp') e.target.value = u.fmtWa(e.target.value);
    if (e.target.name === 'documento') e.target.value = f.tipo.value === 'pf' ? u.fmtCpf(e.target.value) : fmtCnpj(e.target.value);
  };
  f.onsubmit = async e => {
    e.preventDefault();
    const E = [], tipo = f.tipo.value, doc = u.digits(f.documento.value);
    if (f.nome.value.trim().length < 3) E.push('Informe o nome.');
    if (tipo === 'pj' ? !u.cnpjOk(doc) : !u.cpfOk(doc)) E.push(tipo === 'pj' ? 'CNPJ inválido.' : 'CPF inválido.');
    if (u.digits(f.whatsapp.value).length !== 11) E.push('WhatsApp inválido: use DDD + 9 dígitos.');
    if (!f.endereco.value.trim()) E.push('Informe o endereço.');
    if (!f.lgpd.checked) E.push('É preciso aceitar os termos de uso e a política de privacidade.');
    const err = f.querySelector('[data-err]');
    if (E.length) { err.innerHTML = E.map(u.esc).join('<br>'); return; }
    err.textContent = '';
    const btn = f.querySelector('button:not([type=button])'); btn.disabled = true;
    try {
      await ctx.rpc('salvar_contratante', { p: { tipo_doc: tipo, nome: f.nome.value.trim(), documento: doc, responsavel: f.responsavel.value.trim(), whatsapp: u.digits(f.whatsapp.value), endereco: f.endereco.value.trim(), lgpd_aceite_em: c.lgpd_aceite_em || new Date().toISOString() } });
      u.toast('Cadastro salvo.');
      await ctx.refresh();
    } catch (er) { err.textContent = er.message; btn.disabled = false; }
  };
  root.onclick = async e => {
    const t = e.target.closest('[data-act]'); if (!t) return;
    if (t.dataset.act === 'assinar') return assinarPlano(ctx, () => ctx.refresh());
    if (t.dataset.act === 'cancelar') {
      const box = u.openModal(`<h3>Cancelar renovação?</h3><p>O plano continua valendo${c.plano_ate ? ' até ' + u.esc(u.dm(c.plano_ate)) : ''}. Depois, volta para o avulso (${u.brl(20)} por contato).</p><div class="brow"><button class="btn ghost" data-x>Manter plano</button><button class="btn" data-ok>Cancelar renovação</button></div>`);
      box.querySelector('[data-x]').onclick = () => u.closeModal();
      box.querySelector('[data-ok]').onclick = async () => { try { await ctx.rpc('cancelar_plano'); u.closeModal(); u.toast('Renovação cancelada.'); ctx.refresh(); } catch (er) { u.toast(er.message); } };
    }
  };
}

function fmtCnpj(v) {
  const s = String(v || '').replace(/\D/g, '').slice(0, 14);
  return s.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2');
}
function dataBR(ts) { try { const d = new Date(ts); return d.toLocaleDateString('pt-BR'); } catch { return ''; } }
