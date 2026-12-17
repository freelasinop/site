// freelaSinop – telas do contratante (empresa CNPJ ou pessoa física CPF)
import { fotoUrl, upload } from './sb.js';
import { seletorDeLocal, buscarEndereco, minhaPosicao, enderecoDoPonto } from './mapa.js';
import { codigoPresenca, segundosParaTrocar, guardarSegredos, segredosGuardados } from './codigo.js';
import { ehErroDeRede } from './offline.js';
import { blocoConta, ligarConta, blocoPerfis, ligarPerfis } from './conta.js';
import { faixaCadastro, CADASTRO } from './escolha.js';
let campanhaAtiva = false; // campanha de lançamento: contatos grátis (50 primeiros que publicam vaga)

export const abas = [['vagas', 'Minhas vagas'], ['nova', 'Nova vaga'], ['perfil', 'Cadastro e plano']];

const PLANO = 200, LIM = { avulso: 5, mensal: 20 }, HAB_30 = 8, HAB_SEMANA_PF = 2;
const FUNCOES = ['Servente de obra', 'Pedreiro', 'Carpinteiro', 'Armador', 'Ajudante geral', 'Carga e descarga', 'Ajudante de mudança', 'Limpeza pós-obra', 'Faxina residencial', 'Garçom', 'Repositor', 'Ajudante de colheita'];
const STE = { enviada: 'Novo', liberada: 'Aguardando confirmação', confirmada: 'Confirmado', concluida: 'Compareceu', falta: 'Faltou', contestada: 'Falta contestada', recusada: 'Desistiu', dispensada: 'Dispensado', cancelada: 'Cancelou', sem_resposta: 'Não confirmou', ocorrencia: 'Pedido de crédito', justificada: 'Falta justificada', encerrada: 'Pedido negado' };
const LIBERADO = ['liberada', 'confirmada', 'concluida', 'falta', 'contestada', 'sem_resposta', 'ocorrencia', 'justificada', 'encerrada'];
const IX_PAG = { contato: 'Contato liberado', plano: 'Plano Mensal' };

let aberta = null; // vaga com candidatos abertos
let ultimasVagas = [];

const hoje = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const isPlano = c => !!c && c.plano === 'mensal' && (!c.plano_ate || c.plano_ate >= hoje());
const ativa = v => v.status === 'aberta' && (v.dias || []).some(d => d >= hoje());
const num = v => Number(v || 0);

// Crédito, desconto e plano mudam por ações de outras pessoas (desistência, decisão da moderação, PIX confirmado):
// relê o cadastro para a tela não mostrar valores velhos.
async function atualizarDados(ctx) {
  const p = await ctx.rpc('meu_perfil');
  if (p && p.dados && p.tipo === 'contratante') ctx.perfil.dados = p.dados;
  return ctx.perfil.dados;
}

export async function render(rota, root, ctx) {
  const c = ctx.perfil?.dados;
  if (!c || rota === 'perfil') return vPerfil(root, ctx, !c);
  if (rota === 'nova') return vNova(root, ctx);
  return vVagas(root, ctx);
}

/* ---------------- Minhas vagas ---------------- */
async function vVagas(root, ctx) {
  const u = ctx.ui;
  root.innerHTML = u.spinner();
  let preco, vagas, c;
  let camp = null;
  try { [preco, vagas, c, camp] = await Promise.all([ctx.rpc('preco_contato'), ctx.rpc('minhas_vagas'), atualizarDados(ctx), ctx.rpc('campanhas').catch(() => null)]); }
  catch (e) {
    if (ehErroDeRede(e)) return vagasSemInternet(root, ctx);
    root.innerHTML = `<p class="err">${u.esc(e.message)}</p>`; return;
  }
  vagas = vagas || [];
  ultimasVagas = vagas;
  guardarSegredos(vagas);
  preco = num(preco);
  const pl = isPlano(c), lim = LIM[pl ? 'mensal' : 'avulso'];
  const at = vagas.filter(ativa).length;
  const novos = vagas.reduce((s, v) => s + num(v.n_novos), 0);
  const conf = vagas.reduce((s, v) => s + num(v.n_confirmados), 0);
  vagas.sort((a, b) => (ativa(b) - ativa(a)) || String(a.dias?.[0] || '').localeCompare(String(b.dias?.[0] || '')));

  const hojeIso = new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
  const geralAte = camp && camp.contatos_gratis_ate;  // lançamento: grátis para todos até a data
  campanhaAtiva = !pl && ((!!c.gratis_ate && c.gratis_ate >= hojeIso) || !!geralAte);
  const bar = !pl && geralAte
    ? `<div class="pbar on"><div><b>🎁 Lançamento: contatos grátis até ${u.esc(u.dm(geralAte))}</b><span>Até essa data, todas as empresas e pessoas liberam quantos contatos quiserem sem pagar.</span></div></div>`
    : campanhaAtiva
    ? `<div class="pbar on"><div><b>🎁 Contatos grátis até ${u.esc(u.dm(c.gratis_ate))}</b><span>Você está entre as 50 primeiras empresas e pessoas que publicaram vaga no freelaSinop: libere quantos contatos quiser sem pagar até essa data.</span></div></div>`
    : pl
    ? `<div class="pbar on"><div><b>Plano Mensal ativo</b><span>Contatos ilimitados e até 20 vagas ativas${c.plano_ate ? (c.plano_renovar === false ? ' · vale até ' + u.esc(u.dm(c.plano_ate)) + ' (renovação cancelada)' : ' · renova em ' + u.esc(u.dm(c.plano_ate))) : ''}${num(c.desconto_prox) && c.plano_renovar !== false ? ` por ${u.brl(PLANO - num(c.desconto_prox))} (desconto de ${u.brl(c.desconto_prox)} por desistência)` : ''}</span></div><button class="btn ghost" data-act="go" data-h="#c/perfil">Gerenciar</button></div>`
    : `<div class="pbar"><div><b>Avulso · próximo contato ${u.brl(preco)}</b><span>O Plano Mensal (${u.brl(PLANO)}) tem contatos ilimitados e compensa a partir de 10 contatos por mês.</span></div><button class="btn" data-act="assinar">Assinar plano</button></div>`;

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

// Editável até o início do primeiro dia da vaga
function podeEditar(v) {
  const d = [...(v.dias || [])].sort()[0];
  if (!d) return false;
  return new Date(d + 'T' + String(v.hora_inicio || '00:00').slice(0, 5) + ':00') > new Date();
}

function stat(u, v, t) { return `<div class="stat"><b>${u.esc(v)}</b><span>${u.esc(t)}</span></div>`; }

function vagaItem(u, v) {
  const op = aberta === v.id, enc = !ativa(v);
  const mod = enc ? '' : v.moderacao === 'analise' ? `<p class="note warn" style="margin-bottom:8px"><b>Em análise pela moderação.</b> A vaga não aparece para os trabalhadores até ser liberada (normalmente em até 24 h). ${v.valor_combinar ? 'Vagas com valor a combinar são conferidas antes de aparecer.' : 'Ela tem palavras que exigem conferência; se quiser, edite o texto.'}</p>`
    : v.moderacao === 'oculta' ? `<p class="note warn" style="margin-bottom:8px"><b>Vaga oculta pela moderação.</b>${v.moderacao_motivo ? ' Motivo: ' + u.esc(v.moderacao_motivo) + '.' : ''} Ela não aparece para os trabalhadores. Dúvidas: <a href="/fale-conosco">Fale conosco</a>.</p>` : '';
  return `<div class="item">${mod}${v.sos && !mod ? `<span class="sos">SOS · serviço imediato</span>` : ''}<div class="ih"><b>${u.esc(v.funcao)}</b><span class="price sm">${u.esc(u.valorVaga(v, ''))}</span></div>
  <div class="mut">${u.esc(String(v.hora_inicio || '').slice(0, 5))}–${u.esc(String(v.hora_fim || '').slice(0, 5))} · ${u.esc(v.bairro)} · ${num(v.n_confirmados)}/${num(v.qtd)} confirmados${enc ? ' · encerrada' : ''}</div>
  ${u.daysChips(v.dias || [], new Set())}
  <div class="brow"><button class="btn ghost" data-act="toggle" data-id="${u.esc(v.id)}" aria-expanded="${op}">${op ? 'Fechar' : 'Candidatos'} (${num(v.n_candidatos)})${num(v.n_novos) && !op ? ` · ${num(v.n_novos)} novo` : ''}</button>
  ${!enc && num(v.n_confirmados) ? `<button class="btn dark" data-act="codigo" data-id="${u.esc(v.id)}">Código de presença</button>` : ''}
  ${!enc && podeEditar(v) ? `<button class="btn ghost" data-act="editar" data-id="${u.esc(v.id)}">Editar</button>` : ''}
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
    act += `<div class="brow"><button class="btn" data-act="liberar" data-id="${id}">Liberar contato · ${preco ? u.brl(preco) : campanhaAtiva ? 'grátis' : 'incluso no plano'}</button><button class="btn ghost" data-act="dispensar" data-id="${id}">Dispensar</button></div>`;
  const credTxt = isPlano(c) ? 'R$ 20 de desconto na próxima mensalidade' : 'o valor pago de volta como crédito';
  const oc = a.ocorrencia, ini = a.inicio ? new Date(a.inicio) : null, comecou = ini && ini <= new Date();
  const wTxt = waLink ? `WhatsApp: ${waLink}. ` : '';
  if (a.status === 'liberada')
    act += `<p class="note">${wTxt}Aguardando a pessoa confirmar presença (até 12 h${a.liberada_em ? `, ${u.esc(u.dataHora(new Date(new Date(a.liberada_em).getTime() + 12 * 36e5)))}` : ''}). Se ela desistir, você recebe ${credTxt}.</p>
    ${comecou ? `<div class="brow"><button class="btn dark" data-act="presenca" data-id="${id}">Compareceu</button><button class="btn ghost" data-act="credito" data-motivo="sem_resposta" data-id="${id}" data-nome="${u.esc(a.nome)}">Não respondeu: pedir crédito</button></div>` : ''}`;
  if (a.status === 'sem_resposta')
    act += `<p class="note warn">${wTxt}Não confirmou em 12 h. Se a pessoa não respondeu suas mensagens e ligações, peça o crédito anexando os prints. Ela tem 48 h para se explicar; comprovado, conta como falta para ela.</p>
    <div class="brow"><button class="btn" data-act="credito" data-motivo="sem_resposta" data-id="${id}" data-nome="${u.esc(a.nome)}">Pedir crédito</button>${comecou ? `<button class="btn ghost" data-act="presenca" data-id="${id}">Ela foi trabalhar</button>` : ''}</div>`;
  if (a.status === 'confirmada')
    act += `<p class="note">${wTxt}${ckTxt(u, a)}</p>
    <div class="brow"><button class="btn dark" data-act="presenca" data-id="${id}" ${comecou ? '' : 'disabled'}>Compareceu</button><button class="btn ghost" data-act="credito" data-motivo="faltou" data-id="${id}" data-nome="${u.esc(a.nome)}" data-ck="${a.checkin_em ? u.esc(hora(a.checkin_em)) : ''}" ${comecou ? '' : 'disabled'}>Não compareceu: pedir crédito</button></div>
    ${comecou ? '' : `<p class="mut small">Os dois botões liberam no horário de início (${u.esc(u.dataHora(ini))}). Quando a pessoa chegar, mostre o <b>Código de presença</b> da vaga para ela fazer o check-in.</p>`}`;
  if (a.status === 'ocorrencia' && oc) {
    const quem = oc.aberta_por === 'trabalhador'
      ? 'A pessoa desmarcou com menos de 12 h e enviou uma justificativa. A moderação analisa: aceita, você recebe o crédito e ela não é negativada; recusada, conta como falta e você também recebe o crédito.'
      : oc.respondida_em ? 'A pessoa respondeu ao seu pedido. A moderação decide em até 72 h.'
        : `A pessoa tem até ${u.esc(u.dataHora(oc.prazo_resposta))} para responder. Sem resposta, o crédito sai automaticamente e conta falta para ela.`;
    act += `<p class="note">${wTxt}<b>Pedido de crédito em análise.</b> ${quem}</p><button class="btn ghost" data-act="complementar" data-id="${id}">Enviar mais provas</button>`;
  }
  if (a.status === 'falta') act += `<p class="note">Falta confirmada: você recebeu ${credTxt}.</p>`;
  if (a.status === 'justificada') act += `<p class="note">Falta justificada: você recebeu ${credTxt}. A pessoa não foi negativada.</p>`;
  if (a.status === 'encerrada') act += `<p class="note">Pedido de crédito negado pela moderação${oc && oc.decisao_obs ? ': ' + u.esc(oc.decisao_obs) : '.'}</p>`;
  if (a.status === 'concluida')
    act += (a.aval_contr ? `<p class="mut">Você já avaliou.</p>` : `<button class="btn" data-act="avaliar" data-id="${id}" data-nome="${u.esc(a.nome)}">Avaliar trabalhador</button>`)
      + (!a.aval_contr && a.concluida_em && Date.now() - new Date(a.concluida_em) < 12 * 36e5
        ? `<p class="mut small">Marcou "Compareceu" por engano? <button class="linkbtn" data-act="desfazer" data-id="${id}">Desfazer</button> (até 12 h, antes de avaliar)</p>` : '');
  if (a.status === 'contestada') act += `<p class="mut">Falta contestada: a moderação está analisando.</p>`;
  const tag = a.status === 'enviada' ? 't-enviada-e' : 't-' + a.status;
  return `<div class="cand">${u.avatar(a.nome || '?', fotoUrl(a.foto_path), 52)}<div class="cb">
  <div class="ih"><b>${u.esc(a.nome)}</b><span class="tag ${tag}">${u.esc(STE[a.status] || a.status)}</span></div>
  ${a.alteracao_pendente && ['enviada', 'liberada', 'confirmada'].includes(a.status) ? `<p class="note small">Avisado da alteração da vaga. Ainda não respondeu: pode continuar ou desistir sem penalidade até o início.</p>` : ''}
  <span class="mut">${a.idade != null ? u.esc(a.idade) + ' anos · ' : ''}${u.esc(a.bairro || '')}</span>
  <span class="small">${u.notaOuNova(a.nota, a.n_avaliacoes)}${num(a.n_avaliacoes) ? ` <button type="button" class="linkbtn" data-act="vaval" data-id="${id}" data-nome="${u.esc(a.nome)}">ver ${num(a.n_avaliacoes)} avaliação(ões)</button>` : ''} · ${num(a.presencas)} diárias · ${num(a.faltas)} falta(s)</span>
  ${a.mensagem ? `<p class="recado"><b>Recado para você:</b> “${u.esc(a.mensagem)}”</p>` : ''}
  <p class="apres" style="margin:0">${u.esc(a.apresentacao || '')}</p>
  ${u.daysChips(a.dias || [], new Set())}${act}</div></div>`;
}

// Resumo do check-in para o contratante (inclui se foi feito sem internet e se o código conferiu).
function ckTxt(u, a) {
  if (!a.checkin_em) return 'Sem check-in ainda';
  let t = `Check-in às <b>${u.esc(hora(a.checkin_em))}</b>`;
  if (a.checkin_dist_m != null) t += `, a ${num(a.checkin_dist_m)} m do local`;
  if (a.checkin_codigo_ok === true) t += ' · <b>código de presença conferido</b>';
  if (a.checkin_codigo_ok === false) t += ' · código de presença não conferiu';
  if (a.checkin_offline) t += ` · feito sem internet, enviado às ${u.esc(hora(a.checkin_recebido_em))}`;
  if (a.checkin_relogio_dif_s != null && Math.abs(a.checkin_relogio_dif_s) > 300) t += ' · atenção: o relógio do aparelho estava diferente';
  return t;
}

const hora = ts => { try { const d = new Date(ts); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); } catch { return ''; } };

async function acaoVagas(e, root, ctx, preco) {
  const t = e.target.closest('[data-act]'); if (!t) return;
  const u = ctx.ui, act = t.dataset.act, id = t.dataset.id;
  const reload = () => vVagas(root, ctx);
  if (act === 'codigo') return mostrarCodigo(u, id);
  try {
    if (act === 'go') return ctx.go(t.dataset.h);
    if (act === 'assinar') return assinarPlano(ctx, () => ctx.refresh());
    if (act === 'editar') { const v = ultimasVagas.find(x => x.id === id); if (v) return vNova(root, ctx, v); return; }
    if (act === 'toggle') { aberta = aberta === id ? null : id; return reload(); }
    if (act === 'encerrar') {
      const box = u.openModal(`<h3>Encerrar vaga?</h3><p>Ela sai da lista de vagas dos trabalhadores. Candidaturas já confirmadas continuam valendo.</p><div class="brow"><button class="btn ghost" data-x>Voltar</button><button class="btn" data-ok>Encerrar</button></div>`);
      box.querySelector('[data-x]').onclick = () => u.closeModal();
      box.querySelector('[data-ok]').onclick = async () => { try { await ctx.rpc('encerrar_vaga', { p_vaga: id }); u.closeModal(); u.toast('Vaga encerrada.'); reload(); } catch (er) { u.toast(er.message); } };
      return;
    }
    if (act === 'liberar') return liberar(ctx, id, preco, reload);
    if (act === 'vaval') return u.verAvaliacoes(ctx.rpc, id, 'candidatura', 'Avaliações de ' + (t.dataset.nome || 'candidato'));
    if (act === 'dispensar') { await ctx.rpc('dispensar', { p_cand: id }); u.toast('Candidato dispensado.'); return reload(); }
    if (act === 'desfazer') {
      if (!await u.confirmar('Desfazer "Compareceu"?', 'A diária volta para "Confirmado" e você poderá informar a falta (pedir crédito).', 'Desfazer')) return;
      await ctx.rpc('desfazer_presenca', { p_cand: id });
      u.toast('Presença desfeita.'); return reload();
    }
    if (act === 'presenca') {
      const nome0 = t.closest('.cand')?.querySelector('.ih b')?.textContent || 'o trabalhador';
      if (!await u.confirmar('Confirmar presença?', `${u.esc(nome0)} compareceu e trabalhou?`, 'Sim, compareceu')) return;
      await ctx.rpc('registrar_presenca', { p_cand: id });
      u.toast('Presença registrada.');
      const nome = t.closest('.cand')?.querySelector('.ih b')?.textContent || 'o trabalhador';
      await avaliar(ctx, id, nome);
      return reload();
    }
    if (act === 'avaliar') { await avaliar(ctx, id, t.dataset.nome || 'o trabalhador'); return reload(); }
    if (act === 'credito') return pedirCredito(ctx, id, t.dataset.motivo, t.dataset.nome, t.dataset.ck, reload);
    if (act === 'complementar') return complementar(ctx, id, reload);
  } catch (er) { u.toast(er.message); }
}

async function enviarProvas(fs) { const p = []; for (const f of fs) p.push(await upload('provas', f)); return p; }

// Situações 1 e 3: pedido de crédito com provas. A pessoa tem 48 h para responder.
function pedirCredito(ctx, cand, motivo, nome, ck, reload) {
  const u = ctx.ui, sr = motivo === 'sem_resposta';
  const box = u.openModal(`<h3>Pedir crédito${nome ? ' – ' + u.esc(nome) : ''}</h3>
  <p>${sr ? 'A pessoa não confirmou nem respondeu depois que você liberou o contato.' : 'A pessoa confirmou e não foi, ou desmarcou em cima da hora.'}</p>
  ${ck ? `<p class="note warn">Atenção: há check-in às ${u.esc(ck)}. Se ficar comprovado que ela foi, sua conta leva advertência; na reincidência, é banida.</p>` : ''}
  <ul class="mut small" style="margin:0;padding-left:18px"><li>A pessoa tem 48 h para responder. Sem resposta, você recebe o crédito e conta falta para ela.</li>
  <li>Se ela justificar (atestado, emergência), você recebe o crédito e ela não é negativada.</li><li>Se ela provar que respondeu ou que foi, o pedido é negado.</li></ul>
  <label class="lbl">O que aconteceu<textarea data-t rows="3" maxlength="1500" placeholder="${sr ? 'Ex.: mandei 3 mensagens e liguei 2 vezes, sem resposta.' : 'Ex.: não apareceu e não avisou.'}"></textarea></label>
  <label class="lbl">Provas ${sr ? '(obrigatório: prints das mensagens e ligações)' : '(prints, se tiver)'}<input type="file" data-f multiple accept="image/*,.pdf"></label>
  <p class="err" data-e></p>
  <div class="brow"><button class="btn ghost" data-x>Voltar</button><button class="btn" data-ok>Enviar pedido</button></div>`);
  box.querySelector('[data-x]').onclick = () => u.closeModal();
  const ok = box.querySelector('[data-ok]'), err = box.querySelector('[data-e]');
  ok.onclick = () => {
    const tx = box.querySelector('[data-t]').value.trim(), fs = [...box.querySelector('[data-f]').files];
    if (tx.length < 10) { err.textContent = 'Conte o que aconteceu (mínimo 10 caracteres).'; return; }
    if (sr && !fs.length) { err.textContent = 'Anexe os prints das mensagens e ligações.'; return; }
    if (fs.length > 5) { err.textContent = 'Envie no máximo 5 arquivos.'; return; }
    u.busy(ok, async () => {
      const paths = await enviarProvas(fs);
      await ctx.rpc('pedir_credito', { p_cand: cand, p_motivo: motivo, p_texto: tx, p_arquivos: paths });
      u.closeModal(); u.toast('Pedido enviado. A pessoa tem 48 h para responder.'); reload();
    });
  };
}

function complementar(ctx, cand, reload) {
  const u = ctx.ui;
  const box = u.openModal(`<h3>Enviar mais provas</h3><p class="mut">Ex.: prints da conversa em que a pessoa justificou a falta.</p>
  <label class="lbl">Comentário<textarea data-t rows="2" maxlength="1000"></textarea></label>
  <label class="lbl">Arquivos<input type="file" data-f multiple accept="image/*,.pdf"></label><p class="err" data-e></p>
  <div class="brow"><button class="btn ghost" data-x>Voltar</button><button class="btn" data-ok>Enviar</button></div>`);
  box.querySelector('[data-x]').onclick = () => u.closeModal();
  const ok = box.querySelector('[data-ok]');
  ok.onclick = () => {
    const tx = box.querySelector('[data-t]').value.trim(), fs = [...box.querySelector('[data-f]').files];
    if (!tx && !fs.length) { box.querySelector('[data-e]').textContent = 'Escreva algo ou anexe um arquivo.'; return; }
    u.busy(ok, async () => {
      const paths = await enviarProvas(fs);
      await ctx.rpc('complementar_ocorrencia', { p_cand: cand, p_texto: tx, p_arquivos: paths });
      u.closeModal(); u.toast('Enviado para a moderação.'); reload();
    });
  };
}

async function avaliar(ctx, cand, nome) {
  const u = ctx.ui;
  const r = await u.rateModal({ alvo: 'trabalhador', nome });
  if (!r) return;
  try { await ctx.rpc('avaliar', { p_cand: cand, p_estrelas: r.estrelas, p_motivos: r.motivos || [], p_comentario: r.comentario || '' }); u.toast('Avaliação enviada: aparece no perfil quando os dois avaliarem ou em 7 dias.'); }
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
  const box = u.openModal(`<h3>Liberar contato</h3><p>Você paga <b>${u.brl(preco)}</b> e recebe nome completo e WhatsApp. Se a pessoa desistir antes, o valor volta como crédito na hora. Se ela sumir ou faltar, você pede o crédito com provas.</p>
  <div class="brow"><button class="btn ghost" data-x>Cancelar</button>${temCredito ? `<button class="btn ghost" data-cr>Usar crédito (${u.brl(c.credito)})</button>` : ''}<button class="btn" data-pix>Pagar com PIX</button></div>`);
  box.querySelector('[data-x]').onclick = () => u.closeModal();
  box.querySelector('[data-pix]').onclick = () => go(false);
  const cr = box.querySelector('[data-cr]'); if (cr) cr.onclick = () => go(true);
}

async function assinarPlano(ctx, depois) {
  const u = ctx.ui, c = ctx.perfil.dados, desc = num(c.desconto_prox);
  const box = u.openModal(`<h3>Assinar Plano Mensal</h3><p><b>${u.brl(PLANO - desc)}</b>${desc ? ` (já com ${u.brl(desc)} de desconto)` : ''} por 30 dias: contatos ilimitados, até 20 vagas ativas e selo "Contratante Plano".</p><p class="mut small">Se alguém desistir no mês, a próxima mensalidade tem R$ 20 de desconto (um por mês).</p>
  <div class="brow"><button class="btn ghost" data-x>Cancelar</button><button class="btn" data-ok>Gerar PIX</button></div>`);
  box.querySelector('[data-x]').onclick = () => u.closeModal();
  box.querySelector('[data-ok]').onclick = async () => {
    try { const r = await ctx.rpc('assinar_plano'); u.closeModal(); pagar(ctx, r.pagamento_id, r.valor, () => { u.toast('Plano Mensal ativo.'); depois && depois(); }); }
    catch (e) { u.toast(e.message); }
  };
}

/* ---------------- Modal de pagamento PIX ---------------- */
async function desenharQr(el, texto) {
  try {
    const m = await import('https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/+esm');
    const qrcode = m.default || m, q = qrcode(0, 'M');
    q.addData(texto); q.make();
    el.innerHTML = q.createSvgTag({ cellSize: 5, margin: 2, scalable: true, alt: 'QR Code PIX' });
    const svg = el.querySelector('svg'); if (svg) { svg.setAttribute('width', '220'); svg.setAttribute('height', '220'); }
  } catch (e) { el.innerHTML = '<p class="mut small">Não foi possível desenhar o QR Code. Use o PIX copia e cola abaixo.</p>'; }
}

export async function pagar(ctx, pagamentoId, valor, aoPagar) {
  const u = ctx.ui;
  const box = u.openModal(`<h3>Pagamento PIX</h3><div data-area>${u.spinner()}</div><div class="brow"><button class="btn ghost" data-x>Fechar</button></div>`);
  let timer = null, fechado = false, cupom = null;
  const parar = () => { fechado = true; if (timer) clearInterval(timer); };
  box.querySelector('[data-x]').onclick = () => { parar(); u.closeModal(); };
  const area = box.querySelector('[data-area]');
  const pago = () => { parar(); u.closeModal(); aoPagar && aoPagar(); };

  async function gerar() {
    area.innerHTML = u.spinner();
    let d;
    try {
      const { data } = await ctx.sb.auth.getSession();
      const token = data?.session?.access_token;
      const r = await fetch('/api/pix', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ pagamento_id: pagamentoId }) });
      d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.erro || d.error || 'Não foi possível gerar o PIX. Tente de novo.');
    } catch (e) { area.innerHTML = `<p class="err">${u.esc(e.message)}</p>`; return; }
    const v = d.valor ?? valor;
    const img = /^[A-Za-z0-9+/=]+$/.test(d.qr_base64 || '') ? `<img src="data:image/png;base64,${d.qr_base64}" width="220" height="220" alt="QR Code PIX">` : '';
    area.innerHTML = `<p>Valor: <b>${u.brl(v)}</b>${cupom ? ` <span class="mut small">(cupom ${u.esc(cupom.cupom)}, era ${u.brl(cupom.valor_original)})</span>` : ''}. Abra o app do seu banco, escolha <b>PIX › Ler QR Code</b> e aponte para o código. Ou use o <b>PIX copia e cola</b>.</p>
      ${cupom ? '' : u.campoCupom()}
      ${d.copia_cola ? `<div class="pix" data-qr>${img || u.spinner()}</div>
      <label class="small" style="display:grid;gap:4px">PIX copia e cola<textarea readonly rows="3" data-cc>${u.esc(d.copia_cola)}</textarea></label>
      <button class="btn full" data-copy>Copiar código PIX</button>` : ''}
      ${d.modo === 'manual' && d.chave ? `<p class="mut small" style="margin:0">Chave PIX: <b>${u.esc(d.chave)}</b>${d.recebedor ? ` · ${u.esc(d.recebedor)}` : ''}</p>` : ''}
      <p class="mut small" data-st>${d.modo !== 'manual' ? 'Aguardando o pagamento… a tela atualiza sozinha.' : `Código do pagamento: ${u.esc(String(pagamentoId).slice(0, 8))}. Depois de pagar, aguarde a confirmação (normalmente em minutos). Esta tela atualiza sozinha.`}</p>`;
    if (d.copia_cola && !img) desenharQr(area.querySelector('[data-qr]'), d.copia_cola);
    const cp = area.querySelector('[data-copy]');
    if (cp) cp.onclick = async () => { const txt = area.querySelector('[data-cc]').value; try { await navigator.clipboard.writeText(txt); u.toast('Copiado.'); } catch { area.querySelector('[data-cc]').select(); u.toast('Selecione e copie o código.'); } };
    u.ligarCupom(area, async codigo => {
      const r = await ctx.rpc('aplicar_cupom', { p_pag: pagamentoId, p_codigo: codigo });
      if (r.liberado) { u.toast(`Cupom ${r.cupom} aplicado: não há nada a pagar.`); return pago(); }
      cupom = r; u.toast(`Cupom ${r.cupom} aplicado. Novo valor: ${u.brl(r.valor)}.`); gerar();
    });
  }
  await gerar();
  timer = setInterval(async () => {
    if (fechado || !area.isConnected || box.offsetParent === null) return parar();
    try {
      const { data } = await ctx.sb.from('pagamentos').select('status').eq('id', pagamentoId).single();
      if (data && data.status === 'pago') pago();
    } catch { /* tenta de novo no próximo ciclo */ }
  }, 4000);
}

/* ---------------- Nova vaga ---------------- */
function vNova(root, ctx, ed) {
  const u = ctx.ui, ini = ed || {};
  const dias = [...new Set([...u.proximosDias(14, false), ...(ini.dias || []).filter(d => d >= hoje())])].sort();
  const marc = new Set(ini.dias || []);
  if (ed) root.onclick = null;
  const temCand = ed && num(ed.n_candidatos) > 0;
  root.innerHTML = `<h2>${ed ? 'Editar vaga' : 'Nova vaga'}</h2>
  ${temCand ? `<p class="note warn">Esta vaga já tem candidato. Se você mudar algo, cada candidato recebe um aviso com o que mudou e pode <b>desistir sem penalidade</b> até o início da diária (o valor do contato volta para você como crédito). Não dá para tirar um dia em que já há trabalhador liberado ou confirmado.</p>` : ''}
  <form class="form" novalidate data-f>
  <label>O que a pessoa vai fazer<input name="funcao" list="dl-funcoes" placeholder="Ex.: Servente de obra" autocomplete="off"></label>
  <datalist id="dl-funcoes">${FUNCOES.map(f => `<option value="${u.esc(f)}">`).join('')}</datalist>
  <fieldset style="border:0;padding:0;margin:0"><legend style="font-weight:600;margin-bottom:6px">Dias que precisa</legend><div class="days">${dias.map(d => `<button type="button" class="day${marc.has(d) ? ' on' : ''}" data-nday="${d}" aria-pressed="${marc.has(d)}"><small>${u.esc(u.wd(d))}</small><b>${u.esc(u.dm(d))}</b></button>`).join('')}</div></fieldset>
  <div class="row2"><label>Quantas pessoas<input name="qtd" type="number" min="1" value="1" inputmode="numeric"></label><label>Valor da diária (R$)<input name="valor" type="number" min="1" step="any" inputmode="decimal"></label></div>
  <label class="ck"><input type="checkbox" name="combinar"> <span><b>Valor a combinar</b> – para serviços sem diária fixa (ex.: arrumar o carro, montar um móvel). A moderação confere antes da vaga aparecer.</span></label>
  <div class="row2"><label>Início<input name="hi" type="time" value="07:00"></label><label>Fim<input name="hf" type="time" value="17:00"></label></div>
  <label>Endereço do local<input name="endereco" placeholder="Rua, número ou quadra/lote"></label>
  <label>Bairro / loteamento<input name="bairro"></label>
  <fieldset><legend>Local do serviço no mapa (obrigatório)</legend>
   <p class="mut small" style="margin:0 0 6px">Toque no mapa para marcar o ponto ou arraste o alfinete. Serve para mostrar a vaga a quem mora perto e para conferir o check-in.</p>
   <div class="brow" style="margin-bottom:8px"><button type="button" class="btn ghost" data-busca>Buscar o endereço no mapa</button><button type="button" class="btn ghost" data-geo>Estou no local agora</button></div>
   <div class="mapa" data-mapa role="application" aria-label="Mapa para marcar o local do serviço"></div>
   <p class="mut small" data-geotxt style="margin:6px 0 0">Nenhum ponto marcado ainda.</p></fieldset>
  <label>Forma de pagamento da diária<select name="pagamento"><option>PIX no fim do dia</option><option>Dinheiro no fim do dia</option><option>PIX no fim da semana</option></select></label>
  <fieldset style="border:0;padding:0;margin:0"><legend style="font-weight:600;margin-bottom:6px">Você oferece</legend><div class="chips">${['EPI fornecido', 'Almoço incluso', 'Transporte', 'Água e café'].map(x => `<label class="chip" style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" name="extras" value="${x}">${x}</label>`).join('')}</div></fieldset>
  <label>Informações complementares<textarea name="info" rows="3" placeholder="O que levar, roupa, ponto de encontro…"></textarea></label>
  <div class="note" data-cost></div><p class="err" data-err></p>
  ${ed ? `<div class="brow"><button type="button" class="btn ghost" data-voltar>Voltar sem salvar</button><button class="btn">Salvar alterações</button></div>` : '<button class="btn full">Publicar vaga</button>'}</form>`;
  const f = root.querySelector('[data-f]');
  let lat = ed ? ed.lat : null, lng = ed ? ed.lng : null, mapaSel = null;
  if (ed) {
    f.funcao.value = ed.funcao || ''; f.qtd.value = ed.qtd || 1; f.valor.value = ed.valor_diaria || ''; f.combinar.checked = !!ed.valor_combinar;
    f.hi.value = String(ed.hora_inicio || '07:00').slice(0, 5); f.hf.value = String(ed.hora_fim || '17:00').slice(0, 5);
    f.endereco.value = ed.endereco || ''; f.bairro.value = ed.bairro || ''; f.info.value = ed.info || '';
    if (ed.pagamento) { if (![...f.pagamento.options].some(o => o.value === ed.pagamento)) f.pagamento.add(new Option(ed.pagamento)); f.pagamento.value = ed.pagamento; }
    f.querySelectorAll('[name=extras]').forEach(i => { i.checked = (ed.extras || []).includes(i.value); });
    f.querySelector('[data-voltar]').onclick = () => vVagas(root, ctx);
  }
  const txt = f.querySelector('[data-geotxt]');
  if (lat != null) txt.textContent = 'Ponto marcado. Arraste o alfinete se precisar ajustar.';
  seletorDeLocal(f.querySelector('[data-mapa]'), lat != null ? { lat, lng } : null, p => { lat = p.lat; lng = p.lng; if (!/encontrado|onde você está/.test(txt.textContent)) txt.textContent = 'Ponto marcado. Arraste o alfinete se precisar ajustar.'; })
    .then(x => { mapaSel = x; }).catch(er => { txt.textContent = er.message; });
  const sel = () => [...f.querySelectorAll('[data-nday].on')].map(b => b.dataset.nday).sort();
  const custo = () => {
    f.valor.disabled = f.combinar.checked;
    if (f.combinar.checked) { f.querySelector('[data-cost]').innerHTML = 'Valor a combinar: você acerta o preço direto com a pessoa. A vaga aparece depois que a moderação conferir (normalmente em até 24 h).'; return; }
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
      txt.textContent = 'Buscando sua localização…';
      minhaPosicao().then(async p => {
        if (mapaSel) mapaSel.marcar(p.lat, p.lng, 17);
        txt.textContent = `Ponto marcado onde você está (precisão de ${p.precisao} m). Buscando o endereço…`;
        const end = await enderecoDoPonto(p.lat, p.lng).catch(() => null);
        if (!end) { txt.textContent = `Ponto marcado onde você está (precisão de ${p.precisao} m). O mapa não tem o nome da rua aqui (comum em loteamento novo): digite o endereço e o bairro.`; return; }
        const mudou = [];
        if (end.endereco && f.endereco.value.trim() !== end.endereco) { f.endereco.value = end.endereco; mudou.push('endereço'); }
        if (end.bairro && f.bairro.value.trim() !== end.bairro) { f.bairro.value = end.bairro; mudou.push('bairro'); }
        f.endereco.dispatchEvent(new Event('input', { bubbles: true }));
        txt.textContent = `Ponto marcado onde você está (precisão de ${p.precisao} m).` +
          (mudou.length ? ` Preenchemos ${mudou.join(' e ')}: confira${end.numero ? '' : ' e coloque o número'}.` : ' O endereço já confere.') +
          (end.bairro ? '' : ' Preencha o bairro.');
        if (!end.numero) f.endereco.focus();
      }).catch(er => { txt.textContent = er.message; });
    }
    if (e.target.closest('[data-busca]')) {
      if (!f.endereco.value.trim() && !f.bairro.value.trim()) { txt.textContent = 'Preencha o endereço e o bairro primeiro.'; return; }
      txt.textContent = 'Procurando o endereço…';
      buscarEndereco(f.endereco.value, f.bairro.value).then(p => {
        if (p && mapaSel && !p.aprox) { mapaSel.marcar(p.lat, p.lng, 17); txt.textContent = 'Endereço encontrado. Confira e, se precisar, arraste o alfinete para o ponto certo.'; }
        else if (p && mapaSel) { mapaSel.marcar(p.lat, p.lng, 15); txt.textContent = 'Não achamos a rua no mapa, então marcamos o centro do bairro. Toque no ponto certo do serviço ou arraste o alfinete.'; }
        else txt.textContent = 'Não achamos esse endereço no mapa (ruas novas às vezes ainda não estão lá). Toque no mapa para marcar o ponto.';
      }).catch(() => { txt.textContent = 'A busca falhou. Toque no mapa para marcar o ponto.'; });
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
    if (!f.combinar.checked && !(num(f.valor.value) > 0)) E.push('Informe o valor da diária (ou marque "Valor a combinar").');
    if (!f.hi.value || !f.hf.value) E.push('Informe o horário.');
    if (!f.endereco.value.trim() || !f.bairro.value.trim()) E.push('Informe endereço e bairro.');
    if (lat == null || lng == null) E.push('Marque no mapa o local do serviço.');
    const err = f.querySelector('[data-err]');
    if (E.length) { err.innerHTML = E.map(u.esc).join('<br>'); return; }
    err.textContent = '';
    const btn = f.querySelector('button:not([type=button])'); btn.disabled = true;
    const dados = {
      funcao: f.funcao.value.trim(), dias, valor_combinar: f.combinar.checked, valor_diaria: f.combinar.checked ? null : num(f.valor.value), hora_inicio: f.hi.value, hora_fim: f.hf.value,
      endereco: f.endereco.value.trim(), bairro: f.bairro.value.trim(), lat, lng, qtd: num(f.qtd.value), pagamento: f.pagamento.value,
      extras: [...f.querySelectorAll('[name=extras]:checked')].map(i => i.value), info: f.info.value.trim() };
    try {
      if (ed) {
        const r = await ctx.rpc('editar_vaga', { p_vaga: ed.id, p: dados });
        const n = num(r && r.avisados), m = (r && r.mudancas) || [];
        u.toast(!m.length ? 'Nada mudou para os trabalhadores. Vaga salva.' : n ? `Vaga alterada. ${n} candidato(s) avisado(s): podem continuar ou desistir sem penalidade.` : 'Vaga alterada.');
        return vVagas(root, ctx);
      }
      const nova = await ctx.rpc('criar_vaga', { p: dados });
      const gratis = nova && nova.gratis_ate ? ` 🎁 Seus contatos são grátis até ${u.dm(nova.gratis_ate)}.` : '';
      u.toast((nova && nova.moderacao === 'analise' ? 'Vaga enviada para análise da moderação: ela aparece para os trabalhadores depois de liberada.' : 'Vaga publicada. Trabalhadores com esses dias livres já podem ver.') + gratis);
      ctx.go('#c/vagas');
    } catch (er) { err.textContent = er.message; btn.disabled = false; }
  };
}

/* ---------------- Cadastro e plano ---------------- */
async function vPerfil(root, ctx, novo) {
  const u = ctx.ui;
  root.innerHTML = u.spinner();
  let preco = 20, pags = [];
  if (!novo) { try { [preco, pags] = await Promise.all([ctx.rpc('preco_contato'), ctx.rpc('meus_pagamentos'), atualizarDados(ctx)]); preco = num(preco); pags = pags || []; } catch (e) { u.toast(e.message); } }
  const c = ctx.perfil.dados || {};
  const pl = isPlano(c), pf = c.tipo_doc === 'pf';
  const total = pags.filter(p => p.status === 'pago').reduce((s, p) => s + num(p.valor), 0);
  root.innerHTML = `${novo ? `<h1 class="cad-titulo">${u.esc(CADASTRO.contratante.titulo)}</h1>${faixaCadastro('contratante', '#escolher')}<p class="note" style="margin-bottom:12px">Complete seu cadastro para publicar vagas. Empresas entram com CNPJ; casas, produtores rurais e autônomos, com CPF.</p>` : `
  <div class="stats">${stat(u, num(c.n_avaliacoes) ? num(c.nota).toFixed(1).replace('.', ',') : '–', 'nota')}${stat(u, num(c.n_avaliacoes), 'avaliações')}${stat(u, u.brl(c.credito || 0), 'crédito')}${stat(u, num(c.strikes), 'ocorrências')}</div>
  ${num(c.n_avaliacoes) ? '<button type="button" class="btn ghost" data-minhasav style="margin-bottom:12px">Ver as avaliações que você recebeu</button>' : ''}
  <h2>Plano</h2><div class="plans">
   <div class="plan"${pl ? '' : ' style="border-color:var(--acc,#FF7900)"'}><b>Avulso</b><div class="price sm">${u.brl(20)} <small>por contato</small></div>
    <span class="mut">Se a pessoa desistir, o valor volta como crédito. Até 5 vagas ativas. Sem mensalidade.</span>${pl ? '' : '<span class="tag">Seu plano</span>'}</div>
   <div class="plan"${pl ? ' style="border-color:var(--acc,#FF7900)"' : ''}><b>Plano Mensal</b><div class="price sm">${u.brl(PLANO)} <small>por mês</small></div>
    <span class="mut">Contatos ilimitados, até 20 vagas ativas ao mesmo tempo, selo "Contratante Plano". Se alguém desistir no mês, a próxima mensalidade tem R$ 20 de desconto (um por mês).</span>
    ${num(c.desconto_prox) ? `<span class="note">Próxima mensalidade: <b>${u.brl(PLANO - num(c.desconto_prox))}</b></span>` : ''}
    ${pl ? `<span class="tag">Ativo${c.plano_ate ? ' até ' + u.esc(u.dm(c.plano_ate)) : ''}</span>${c.plano_renovar === false
      ? `<span class="mut small">Renovação cancelada: depois dessa data, volta para o avulso.</span><button class="btn ghost" data-act="assinar">Renovar plano</button>`
      : '<button class="btn ghost" data-act="cancelar">Cancelar renovação</button>'}` : `<button class="btn" data-act="assinar">Assinar</button>`}</div>
  </div>`}
  <h2>Dados do contratante</h2>
  <form class="form" novalidate data-f>
   <div class="phead"><span data-lprev>${c.logo_path ? `<img class="logo lg" src="${u.esc(fotoUrl(c.logo_path))}" alt="Logo atual" width="72" height="72">` : `<span class="logo lg">${u.esc(u.ini(c.nome || 'Logo'))}</span>`}</span>
    <label style="flex:1"><span data-llogo>${pf ? 'Foto ou logo (opcional)' : 'Logo da empresa (opcional)'}</span><input type="file" name="logo" accept="image/png,image/jpeg,image/webp"><span class="mut small" style="font-weight:400">Aparece nas suas vagas. PNG ou JPG, até 4 MB.</span></label></div>
   ${c.logo_path ? '<button type="button" class="linkbtn" data-rmlogo style="justify-self:start">Remover logo</button>' : ''}
   <label>Tipo de cadastro<select name="tipo"><option value="pj"${pf ? '' : ' selected'}>Empresa (CNPJ)</option><option value="pf"${pf ? ' selected' : ''}>Pessoa física (CPF): casa, produtor rural, autônomo</option></select></label>
   <label><span data-lnome>${pf ? 'Nome completo' : 'Razão social'}</span><input name="nome" value="${u.esc(c.nome || '')}"></label>
   <label><span data-ldoc>${pf ? 'CPF' : 'CNPJ'}</span><input name="documento" value="${u.esc(c.documento ? (pf ? u.fmtCpf(c.documento) : fmtCnpj(c.documento)) : '')}" inputmode="numeric"></label>
   <div class="row2"><label>Responsável<input name="responsavel" value="${u.esc(c.responsavel || '')}"></label><label>WhatsApp<input name="whatsapp" value="${u.esc(c.whatsapp ? u.fmtWa(c.whatsapp) : '')}" inputmode="tel"></label></div>
   <label>Endereço<input name="endereco" value="${u.esc(c.endereco || '')}"></label>
   <label class="ck"><input type="checkbox" name="lgpd"${c.lgpd_aceite_em ? ' checked' : ''}> <span>Li e aceito os <a href="/legal/termos.html" target="_blank" rel="noopener">termos de uso</a> e a <a href="/legal/privacidade.html" target="_blank" rel="noopener">política de privacidade</a>.</span></label>
   <p class="err" data-err></p><button class="btn full">Salvar</button></form>
  ${novo ? '' : `<h2 style="margin-top:20px">Extrato</h2>${pags.length ? `<table class="stack"><thead><tr><th>Data</th><th>Descrição</th><th>Situação</th><th style="text-align:right">Valor</th></tr></thead><tbody>${pags.map(p => `<tr><td data-l="Data">${u.esc(dataBR(p.created_at))}</td><td data-l="Descrição">${u.esc(IX_PAG[p.tipo] || p.tipo)}</td><td data-l="Situação">${u.esc(p.status === 'pago' ? 'Pago' : p.status === 'pendente' ? 'Aguardando PIX' : 'Cancelado')}</td><td data-l="Valor" style="text-align:right">${u.brl(p.valor)}</td></tr>`).join('')}<tr><td></td><td><b>Total pago</b></td><td></td><td style="text-align:right"><b>${u.brl(total)}</b></td></tr></tbody></table>` : `<p class="mut">Nenhum pagamento ainda.</p>`}`}`;

  root.querySelector('[data-minhasav]')?.addEventListener('click', () => u.verAvaliacoes(ctx.rpc, null, 'eu', 'Suas avaliações'));
  if (!novo) { root.insertAdjacentHTML('beforeend', blocoPerfis(ctx.perfil) + blocoConta()); ligarPerfis(root, ctx); ligarConta(root); }
  const f = root.querySelector('[data-f]');
  let logoNovo = null, logoRemover = false;
  f.tipo.onchange = () => { const p = f.tipo.value === 'pf'; f.querySelector('[data-lnome]').textContent = p ? 'Nome completo' : 'Razão social'; f.querySelector('[data-ldoc]').textContent = p ? 'CPF' : 'CNPJ'; f.querySelector('[data-llogo]').textContent = p ? 'Foto ou logo (opcional)' : 'Logo da empresa (opcional)'; };
  f.logo.onchange = () => {
    const x = f.logo.files[0]; if (!x) return;
    if (!/^image\//.test(x.type)) { u.toast('Escolha uma imagem.'); f.logo.value = ''; return; }
    if (x.size > 4 * 1024 * 1024) { u.toast('Imagem muito grande (máximo 4 MB).'); f.logo.value = ''; return; }
    logoNovo = x; logoRemover = false;
    f.querySelector('[data-lprev]').innerHTML = `<img class="logo lg" src="${URL.createObjectURL(x)}" alt="Prévia do logo" width="72" height="72">`;
  };
  const rm = f.querySelector('[data-rmlogo]');
  if (rm) rm.onclick = () => { logoNovo = null; logoRemover = true; f.logo.value = ''; f.querySelector('[data-lprev]').innerHTML = `<span class="logo lg">${u.esc(u.ini(f.nome.value || 'Logo'))}</span>`; rm.remove(); };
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
      const extra = {};
      if (logoNovo) extra.logo_path = await upload('fotos', logoNovo);
      else if (logoRemover) extra.logo_path = '';
      await ctx.rpc('salvar_contratante', { p: { ...extra, tipo_doc: tipo, nome: f.nome.value.trim(), documento: doc, responsavel: f.responsavel.value.trim(), whatsapp: u.digits(f.whatsapp.value), endereco: f.endereco.value.trim(), lgpd_aceite_em: c.lgpd_aceite_em || new Date().toISOString() } });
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

/* ---------------- Código de presença (funciona sem internet) ---------------- */
function mostrarCodigo(u, vagaId) {
  const g = segredosGuardados()[vagaId];
  if (!g) { u.toast('Abra "Minhas vagas" com internet uma vez para liberar o código neste aparelho.'); return; }
  const box = u.openModal(`<h3>Código de presença</h3><p class="mut">${u.esc(g.f)}</p>
    <div class="codigo" data-cod aria-live="polite">······</div>
    <p class="mut center small" data-seg></p>
    <p class="note">Mostre este código para o trabalhador quando ele chegar. Ele digita no check-in e isso prova que esteve com você neste horário, <b>mesmo sem internet</b> (no seu aparelho e no dele). O código muda a cada 5 minutos.</p>
    <div class="mact"><button class="btn" data-close>Fechar</button></div>`);
  const el = box.querySelector('[data-cod]'), seg = box.querySelector('[data-seg]');
  let ultimo = '';
  const tick = async () => {
    if (!box.isConnected) { clearInterval(t); return; }
    const c = await codigoPresenca(g.s);
    if (c !== ultimo) { ultimo = c; el.textContent = c.slice(0, 3) + ' ' + c.slice(3); }
    const s = segundosParaTrocar();
    seg.textContent = `Muda em ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  const t = setInterval(tick, 1000); tick();
}

function vagasSemInternet(root, ctx) {
  const u = ctx.ui, g = segredosGuardados(), ids = Object.keys(g);
  root.innerHTML = `<p class="note warn"><b>Sem internet.</b> Você ainda pode mostrar o código de presença das suas vagas para o trabalhador fazer o check-in.</p>` +
    (ids.length ? ids.map(id => `<div class="item"><div class="ih"><b>${u.esc(g[id].f)}</b></div>
      <div class="mut">${u.esc((g[id].d || []).map(u.lbl).join(', '))}${g[id].h ? ' · ' + u.esc(g[id].h) : ''}</div>
      <button class="btn dark" data-cod="${u.esc(id)}">Código de presença</button></div>`).join('')
      : u.empty('Nenhuma vaga guardada neste aparelho. Abra "Minhas vagas" com internet uma vez.')) +
    `<button class="btn ghost full" data-recarregar style="margin-top:12px">Tentar de novo</button>`;
  root.onclick = e => {
    const b = e.target.closest('[data-cod]'); if (b) return mostrarCodigo(u, b.dataset.cod);
    if (e.target.closest('[data-recarregar]')) vVagas(root, ctx);
  };
}

