// freelaSinop – painel de moderação (somente admin)
export const abas = [['ocorrencias', 'Pedidos de crédito'], ['conteudo', 'Vagas e anúncios'], ['pagamentos', 'Pagamentos'], ['profissionais', 'Profissionais'], ['cupons', 'Cupons'], ['contato', 'Fale conosco'], ['usuarios', 'Usuários']];

const num = v => Number(v || 0);
const dataHora = ts => { if (!ts) return ''; try { const d = new Date(ts); return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
const ST_D = { aberta: 'Aberta', falta: 'Falta (crédito + penalidade)', justificada: 'Justificada (crédito, sem penalidade)', improcedente: 'Negado', presenca_comprovada: 'Presença comprovada' };
const MOT = { sem_resposta: 'Sumiu depois de liberado o contato (situação 1)', faltou: 'Confirmou e não foi (situação 3)', desmarcou: 'Desmarcou com menos de 12 h (situação 2/3)' };

export async function render(rota, root, ctx) {
  const u = ctx.ui;
  root.onclick = e => acao(e, root, ctx, rota);
  const topo = `<div class="brow" style="margin-bottom:12px"><button class="btn ghost" data-act="pendencias">Processar pendências agora</button></div>`;
  root.innerHTML = topo + u.spinner();
  try {
    if (rota === 'pagamentos') return await vPagamentos(root, ctx, topo);
    if (rota === 'usuarios') return await vUsuarios(root, ctx, topo);
    if (rota === 'profissionais') return await vProfissionais(root, ctx, topo);
    if (rota === 'cupons') return await vCupons(root, ctx, topo);
    if (rota === 'contato') return await vContato(root, ctx, topo);
    if (rota === 'conteudo') return await vConteudo(root, ctx, topo);
    return await vOcorrencias(root, ctx, topo);
  } catch (e) { root.innerHTML = topo + `<p class="err">${u.esc(e.message)}</p>`; }
}

/* ---------------- Pedidos de crédito (ocorrências) ---------------- */
async function vOcorrencias(root, ctx, topo) {
  const u = ctx.ui;
  const L = (await ctx.rpc('admin_ocorrencias')) || [];
  const abertas = L.filter(d => d.status === 'aberta');
  root.innerHTML = topo + `<div class="note" style="margin-bottom:12px"><b>Regras</b><br>
  1. Sumiu depois de liberado: comprovado que não respondeu = <b>Falta</b> (crédito + penalidade).<br>
  2. Não foi mas justificou (atestado etc.) = <b>Justificada</b> (crédito, sem penalidade).<br>
  3. Confirmou e não foi, ou desmarcou com menos de 12 h, sem justificativa = <b>Falta</b>.<br>
  Provas de que foi ou respondeu: <b>Negar</b> ou <b>Presença comprovada</b> (advertência ao contratante; 2ª = banimento).<br>
  Penalidade do trabalhador: 1ª falta 7 dias fora, 2ª 30 dias, 3ª banimento. Sem resposta do trabalhador em 48 h, o sistema decide Falta sozinho.</div>
  <h2>Pedidos ${abertas.length ? `(${abertas.length} em aberto)` : ''}</h2>` +
    (L.length ? L.map(d => ocItem(u, d)).join('') : u.empty('Nenhum pedido de crédito.'));
  for (const el of root.querySelectorAll('[data-provas]')) {
    const paths = JSON.parse(el.dataset.provas || '[]');
    if (!paths.length) { el.textContent = 'Nenhum anexo.'; continue; }
    const links = await Promise.all(paths.map(async (p, i) => {
      try { const { data } = await ctx.sb.storage.from('provas').createSignedUrl(p, 3600); return data?.signedUrl ? `<a href="${u.esc(data.signedUrl)}" target="_blank" rel="noopener">Anexo ${i + 1}</a>` : `Anexo ${i + 1} (indisponível)`; }
      catch { return `Anexo ${i + 1} (indisponível)`; }
    }));
    el.innerHTML = links.join(' · ');
  }
}

// botão "Chamar no WhatsApp" da moderação (abre o WhatsApp com a mensagem já escrita)
const MSG_MOD = 'Olá! Aqui é a moderação do freelaSinop. ';
function chamar(u, numero, rotulo, texto) {
  if (!numero || u.digits(numero).length < 10) return '';
  return `<a class="btn ghost zap" href="${u.esc(u.waLink(numero, MSG_MOD + (texto || '')))}" target="_blank" rel="noopener">💬 ${u.esc(rotulo)}</a>`;
}

function ocItem(u, d) {
  const id = u.esc(d.id), ab = d.status === 'aberta';
  const provC = d.contratante_arquivos || [], provT = [...(d.trabalhador_arquivos || []), ...(d.checkin_foto ? [d.checkin_foto] : [])];
  const resp = d.trabalhador_resposta === 'justificou' ? 'Justificou' : d.trabalhador_resposta === 'contestou' ? 'Contestou (diz que foi/respondeu)' : null;
  return `<div class="item"><div class="ih"><b>${u.esc(d.contratante_nome || 'Contratante')} × ${u.esc(d.trabalhador_nome || 'Trabalhador')}</b><span class="tag ${ab ? 't-falta' : ''}">${u.esc(ST_D[d.status] || d.status)}</span></div>
  <div class="mut">${u.esc(d.funcao || '')}${d.dias?.length ? ' · ' + d.dias.map(x => u.esc(u.lbl(x))).join(', ') : ''} · início ${u.esc(dataHora(d.inicio))} · ${u.brl(d.valor_pago)}${d.contratante_plano ? ' · Plano' : ''}</div>
  <p class="note"><b>${u.esc(MOT[d.motivo] || d.motivo)}</b> · aberto por ${d.aberta_por === 'trabalhador' ? 'trabalhador' : 'contratante'} em ${u.esc(dataHora(d.created_at))}</p>
  <dl class="kv">
   <dt>Liberado</dt><dd>${u.esc(dataHora(d.liberada_em)) || '–'}${d.confirmada_em ? ' · confirmou ' + u.esc(dataHora(d.confirmada_em)) : ' · não confirmou no app'}</dd>
   <dt>Check-in</dt><dd>${d.checkin_em ? u.esc(dataHora(d.checkin_em)) + (d.checkin_dist_m != null ? ` · ${num(d.checkin_dist_m)} m do local` : '')
     + (d.checkin_precisao_m != null ? ` (GPS ±${num(d.checkin_precisao_m)} m)` : '')
     + (d.checkin_codigo_ok === true ? ' · <b>código de presença conferido</b>' : d.checkin_codigo_ok === false ? ' · <b>código NÃO conferiu</b>' : ' · sem código')
     + (d.checkin_offline ? ` · feito sem internet, recebido ${u.esc(dataHora(d.checkin_recebido_em))}` : '')
     + (d.checkin_relogio_dif_s != null ? ` · relógio do aparelho ${Math.abs(d.checkin_relogio_dif_s) > 300 ? '<b>diferente em ' + Math.round(Math.abs(d.checkin_relogio_dif_s) / 60) + ' min</b>' : 'certo'}` : '')
     : 'Não fez'}</dd>
   <dt>Contratante</dt><dd>${u.esc(d.contratante_texto || '–')}<br><span class="small" data-provas="${u.esc(JSON.stringify(provC))}">${provC.length ? 'Carregando…' : 'Nenhum anexo.'}</span><br><span class="mut small">${u.esc(u.fmtWa(d.contratante_whatsapp || ''))} · nota ${num(d.contratante_nota || 5).toFixed(1).replace('.', ',')} · ${num(d.contratante_strikes)} ocorr.</span></dd>
   <dt>Trabalhador</dt><dd>${resp ? `<b>${resp}</b> em ${u.esc(dataHora(d.respondida_em))}: ${u.esc(d.trabalhador_texto || '')}` : ab ? `Ainda não respondeu (prazo ${u.esc(dataHora(d.prazo_resposta))})` : 'Não respondeu'}<br><span class="small" data-provas="${u.esc(JSON.stringify(provT))}">${provT.length ? 'Carregando…' : 'Nenhum anexo.'}</span><br><span class="mut small">${u.esc(u.fmtWa(d.trabalhador_whatsapp || ''))} · ${num(d.trabalhador_presencas)} diárias · ${num(d.trabalhador_faltas)} falta(s) · ${num(d.trabalhador_strikes)} ocorr.</span></dd>
   ${d.decisao_obs ? `<dt>Decisão</dt><dd>${u.esc(d.decisao_obs)}${d.automatica ? ' (automática)' : ''}</dd>` : ''}
  </dl>
  <div class="brow">${chamar(u, d.contratante_whatsapp, 'Chamar contratante', `Sobre a ocorrência da diária de ${d.funcao || ''} (${d.trabalhador_nome || ''}).`)}${chamar(u, d.trabalhador_whatsapp, 'Chamar trabalhador', `Sobre a ocorrência da diária de ${d.funcao || ''} (${d.contratante_nome || ''}).`)}</div>
  ${ab ? `<div class="brow"><button class="btn" data-act="decidir" data-dec="falta" data-id="${id}">Falta</button><button class="btn dark" data-act="decidir" data-dec="justificada" data-id="${id}">Justificada</button></div>
  <div class="brow"><button class="btn ghost" data-act="decidir" data-dec="improcedente" data-id="${id}">Negar pedido</button><button class="btn ghost" data-act="decidir" data-dec="presenca_comprovada" data-id="${id}">Presença comprovada</button></div>` : ''}</div>`;
}

const DEC = {
  falta: ['Confirmar falta?', 'O contratante recebe o crédito (avulso: valor pago; plano: R$ 20 de desconto). O trabalhador leva falta: 7 dias fora na 1ª, 30 dias na 2ª, banimento na 3ª.'],
  justificada: ['Aceitar a justificativa?', 'O contratante recebe o crédito e o trabalhador NÃO é negativado.'],
  improcedente: ['Negar o pedido?', 'Sem crédito para o contratante e sem penalidade para o trabalhador.'],
  presenca_comprovada: ['Presença comprovada?', 'Sem crédito. A diária conta como trabalhada e o contratante recebe uma ocorrência (advertência na 1ª, banimento na 2ª).']
};

/* ---------------- Pagamentos pendentes ---------------- */
async function vPagamentos(root, ctx, topo) {
  const u = ctx.ui;
  const L = (await ctx.rpc('admin_pagamentos_pendentes')) || [];
  const tot = L.reduce((s, p) => s + num(p.valor), 0);
  root.innerHTML = topo + `<h2>PIX aguardando confirmação</h2>
  <p class="mut" style="margin-top:0">Confira no extrato do banco se o PIX caiu antes de confirmar. A confirmação libera o contato ou ativa o plano na hora.</p>` +
    (L.length ? L.map(p => `<div class="item"><div class="ih"><b>${u.esc(p.contratante_nome || 'Contratante')}</b><span class="price sm">${u.brl(p.valor)}</span></div>
    <div class="mut">${u.esc(p.tipo === 'plano' ? 'Plano Mensal' : 'Liberação de contato')}${p.trabalhador_nome ? ' – ' + u.esc(p.trabalhador_nome) : ''} · ${u.esc(dataHora(p.created_at))} · código ${u.esc(String(p.id).slice(0, 8))}${p.metodo === 'mp' ? ' · Mercado Pago' : p.metodo === 'asaas' ? ' · Asaas' : ''}</div>
    <button class="btn" data-act="confirmar" data-id="${u.esc(p.id)}" data-valor="${num(p.valor)}" data-nome="${u.esc(p.contratante_nome || '')}">Confirmar PIX recebido</button></div>`).join('') +
      `<p class="mut">Total pendente: <b>${u.brl(tot)}</b></p>` : u.empty('Nenhum PIX aguardando confirmação.'));
}

/* ---------------- Cupons de desconto ---------------- */
const ALVOS = [['contato', 'Liberação de contato'], ['plano', 'Plano Mensal'], ['vitrine', 'Anúncio de profissional']];
const dataBr = d => d ? String(d).slice(0, 10).split('-').reverse().join('/') : '';
const descCupom = (u, k) => k.tipo === 'percentual' ? `${String(num(k.valor)).replace('.', ',')}% de desconto` : `${u.brl(k.valor)} de desconto`;
let cuponsCache = [];

/* ---------------- Vagas e anúncios: moderação de conteúdo ---------------- */
const TIPO_IT = { vaga: 'Vaga', anuncio: 'Anúncio', curriculo: 'Mini currículo' };
const DONO = { contratante: 'Contratante', trabalhador: 'Trabalhador', profissional: 'Profissional' };
const CAT = { sexual: 'Sexual / exploração', menores: 'Menores de idade', drogas: 'Drogas', crime: 'Crime e violência', golpe: 'Golpe / cobrança', trabalho: 'Trabalho degradante', proibido: 'Serviço não aceito', discriminacao: 'Discriminação', ofensa: 'Ofensa', contato: 'Contato fora do app', outros: 'Outros' };
let buscaConteudo = '';
let todosTipo = 'vaga', todosPaginas = 1;  // lista de todas as vagas/anúncios
// destaca os termos no texto (sem diferenciar acento e maiúscula)
function destacar(u, txt, termos) {
  txt = String(txt || '');
  const norm = [...txt].map(c => c.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().charAt(0) || c).join('');
  const marcas = new Array(txt.length).fill(false);
  for (const t of termos || []) {
    if (t === 'telefone no texto') {
      for (const m of txt.matchAll(/(\d[\s.()\/-]*){8,}\d|\S+@\S+\.\S+/g)) for (let i = m.index; i < m.index + m[0].length; i++) marcas[i] = true;
      continue;
    }
    const re = new RegExp('(?<![a-z0-9])' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![a-z0-9])', 'g');
    for (const m of norm.matchAll(re)) for (let i = m.index; i < m.index + m[0].length; i++) marcas[i] = true;
  }
  let out = '', dentro = false;
  for (let i = 0; i < txt.length; i++) {
    if (marcas[i] && !dentro) { out += '<mark>'; dentro = true; }
    if (!marcas[i] && dentro) { out += '</mark>'; dentro = false; }
    out += u.esc(txt[i]);
  }
  return out + (dentro ? '</mark>' : '');
}
function itemConteudo(u, x) {
  const graves = new Set(x.graves || []);
  const tags = (x.alertas || []).map(t => `<span class="tag ${graves.has(t) ? 't-falta' : ''}">${u.esc(t)}</span>`).join(' ');
  const link = x.tipo === 'anuncio' && x.slug ? ` · <a href="/p/${encodeURIComponent(x.slug)}" target="_blank" rel="noopener">ver anúncio</a>` : '';
  const sit = (x.valor_combinar ? '<span class="tag">Valor a combinar</span> ' : '') + (x.moderacao === 'analise' ? '<span class="tag t-falta">Oculto: aguardando análise</span>' : x.moderacao === 'oculta' ? '<span class="tag">Oculto pela moderação</span>' : '')
    + (x.tipo === 'vaga' && x.situacao && x.situacao !== 'aberta' ? ` <span class="tag">${x.situacao === 'encerrada' ? 'Encerrada' : u.esc(x.situacao)}</span>` : '')
    + (x.tipo === 'anuncio' && x.situacao && x.situacao !== 'ativo' ? ` <span class="tag">${x.situacao === 'pausado' ? 'Pausado' : x.situacao === 'banido' ? 'Bloqueado' : u.esc(x.situacao)}</span>` : '');
  const d = `data-tipo="${u.esc(x.tipo)}" data-id="${u.esc(x.id)}"`;
  const b = `data-dtipo="${u.esc(x.dono_tipo)}" data-did="${u.esc(x.dono_id)}" data-dnome="${u.esc(x.dono_nome)}"`;
  const bts = [];
  if (x.tipo !== 'curriculo') {
    if (x.moderacao !== 'ok') bts.push(`<button class="btn" data-act="mlib" ${d}>${x.moderacao === 'oculta' ? 'Mostrar de novo' : 'Liberar'}</button>`);
    if (x.moderacao !== 'oculta') bts.push(`<button class="btn ${x.moderacao === 'analise' ? '' : 'ghost'}" data-act="moc" ${d}>Ocultar</button>`);
  }
  const zap = chamar(u, x.dono_whatsapp, x.dono_tipo === 'contratante' ? 'Chamar contratante' : x.dono_tipo === 'profissional' ? 'Chamar profissional' : 'Chamar trabalhador', `Sobre ${x.tipo === 'vaga' ? 'a sua vaga' : 'o seu anúncio'} "${x.titulo || ''}".`);
  if (zap) bts.push(zap);
  if (x.tipo === 'vaga' || x.tipo === 'anuncio') bts.push(`<button class="btn ghost danger" data-act="mexc" ${d} data-tit="${u.esc(x.titulo || '')}">Excluir</button>`);
  if (x.moderado_em && (x.moderacao === 'ok' || x.tipo === 'curriculo') && x.revisado) bts.push(`<button class="btn ghost" data-act="mdesf" ${d}>Desfazer aprovação</button>`);
  if (x.moderacao === 'ok' && !x.revisado) bts.push(`<button class="btn ghost" data-act="mrev" ${d}>Está certo</button>`);
  bts.push(x.dono_bloqueado ? `<button class="btn ghost" data-act="mdesb" ${b}>Desbloquear conta</button>` : `<button class="btn ghost" data-act="mbloq" ${b}>Bloquear conta</button>`);
  return `<div class="item"><div class="ih"><b>${u.esc(TIPO_IT[x.tipo] || x.tipo)}: ${u.esc(x.titulo || '')}</b>${sit}</div>
    <p class="note" style="white-space:pre-wrap">${destacar(u, x.texto, x.alertas)}</p>
    ${tags ? `<div class="small">Palavras: ${tags}</div>` : ''}
    <div class="small mut">${u.esc(DONO[x.dono_tipo] || '')} ${u.esc(x.dono_nome || '')}${x.dono_whatsapp ? ` · ${u.esc(u.fmtWa(x.dono_whatsapp))}` : ''}${x.dono_bloqueado ? ' · <b>conta bloqueada</b>' : ''} · ${u.esc(x.detalhe || '')}${link} · ${u.esc(dataHora(x.created_at))}</div>
    ${x.motivo ? `<div class="small">Motivo: ${u.esc(x.motivo)}</div>` : ''}
    <div class="brow">${bts.join('')}</div></div>`;
}
async function vConteudo(root, ctx, topo) {
  const u = ctx.ui;
  const [m, achados, ...pags] = await Promise.all([ctx.rpc('admin_moderacao'), buscaConteudo ? ctx.rpc('admin_buscar_conteudo', { p_q: buscaConteudo }).catch(() => []) : null,
    ...Array.from({ length: todosPaginas }, (_, i) => ctx.rpc('admin_listar_conteudo', { p_tipo: todosTipo, p_pagina: i }).catch(() => ({ itens: [], total: 0, mais: false })))]);
  const todos = pags.flatMap(p => p.itens || []), totalTodos = pags[0]?.total || 0, maisTodos = !!pags.at(-1)?.mais;
  const termos = m.termos || [];
  const grupo = g => termos.filter(t => t.gravidade === g);
  const chips = lista => { const cats = [...new Set(lista.map(t => t.categoria))];
    return cats.map(c => `<p class="small" style="margin:8px 0 4px"><b>${u.esc(CAT[c] || c)}</b></p><div class="chips">${lista.filter(t => t.categoria === c).map(t =>
      `<span class="tag">${u.esc(t.termo)} <button type="button" class="linkbtn" data-act="mtrm" data-t="${u.esc(t.termo)}" aria-label="Tirar ${u.esc(t.termo)}">×</button></span>`).join(' ')}</div>`).join(''); };
  const sec = (tit, lista, vazio) => `<h2>${tit}${lista.length ? ` (${lista.length})` : ''}</h2>${lista.length ? lista.map(x => itemConteudo(u, x)).join('') : `<p class="mut">${vazio}</p>`}`;
  root.innerHTML = topo + `
  <form class="copy" data-mbusca style="margin-bottom:8px"><input name="q" value="${u.esc(buscaConteudo)}" placeholder="Buscar palavra ou nome em vagas, anúncios e currículos" aria-label="Buscar conteúdo"><button class="btn">Buscar</button></form>
  ${achados ? `<h2>Resultado da busca "${u.esc(buscaConteudo)}" (${achados.length})</h2>${achados.length ? achados.map(x => itemConteudo(u, x)).join('') : '<p class="mut">Nada encontrado.</p>'}<button class="btn ghost" data-act="mlimpa">Limpar busca</button>` : ''}
  <h2>${todosTipo === 'vaga' ? 'Todas as vagas' : 'Todos os anúncios da vitrine'} (${totalTodos})</h2>
  <div class="brow" role="group" aria-label="Mostrar"><button class="btn ${todosTipo === 'vaga' ? '' : 'ghost'}" data-act="mtodos" data-tipo="vaga" aria-pressed="${todosTipo === 'vaga'}">Vagas</button><button class="btn ${todosTipo === 'anuncio' ? '' : 'ghost'}" data-act="mtodos" data-tipo="anuncio" aria-pressed="${todosTipo === 'anuncio'}">Anúncios da vitrine</button></div>
  ${todos.length ? todos.map(x => itemConteudo(u, x)).join('') : `<p class="mut">Nenhum${todosTipo === 'vaga' ? 'a vaga' : ' anúncio'} cadastrad${todosTipo === 'vaga' ? 'a' : 'o'}.</p>`}
  ${maisTodos ? '<button class="btn ghost" data-act="mmais">Mostrar mais</button>' : ''}
  ${sec('Ocultos automaticamente: aguardando análise', m.analise || [], 'Nada aguardando. Vagas e anúncios com palavra grave, e vagas com valor a combinar, ficam ocultos aqui até você liberar.')}
  ${sec('Para conferir (palavras de atenção)', m.atencao || [], 'Nada para conferir.')}
  ${sec('Ocultos pela moderação', m.ocultas || [], 'Nenhum.')}
  ${sec('Aprovados nos últimos 30 dias', m.aprovados || [], 'Nada aprovado nos últimos 30 dias.')}
  <h2>Contas bloqueadas${(m.bloqueados || []).length ? ` (${m.bloqueados.length})` : ''}</h2>
  ${(m.bloqueados || []).length ? m.bloqueados.map(x => `<div class="item"><div class="ih"><b>${u.esc(DONO[x.dono_tipo])}: ${u.esc(x.dono_nome)}</b></div>${x.motivo ? `<div class="small">Motivo: ${u.esc(x.motivo)}</div>` : ''}
    <div class="brow"><button class="btn ghost" data-act="mdesb" data-dtipo="${u.esc(x.dono_tipo)}" data-did="${u.esc(x.dono_id)}" data-dnome="${u.esc(x.dono_nome)}">Desbloquear</button></div></div>`).join('') : '<p class="mut">Nenhuma.</p>'}
  <h2>Palavras monitoradas</h2>
  <p class="mut" style="margin-top:0"><b>Grave</b>: a vaga ou anúncio some na hora e espera sua análise. <b>Atenção</b>: continua no ar e aparece em "Para conferir". Acentos e maiúsculas não importam; vale a palavra inteira. Também é sinalizado telefone ou e-mail escrito no texto.</p>
  <form class="form item" data-mtermo novalidate><div class="row2"><label>Palavra ou expressão<input name="termo" maxlength="40" placeholder="Ex.: rinha de galo"></label>
    <label>Gravidade<select name="grav"><option value="grave">Grave (oculta na hora)</option><option value="atencao">Atenção (só sinaliza)</option></select></label></div>
    <button class="btn">Incluir palavra</button></form>
  <details class="item"><summary><b>Grave (${grupo('grave').length})</b></summary>${chips(grupo('grave'))}</details>
  <details class="item"><summary><b>Atenção (${grupo('atencao').length})</b></summary>${chips(grupo('atencao'))}</details>`;
  root.querySelector('[data-mbusca]').onsubmit = e => { e.preventDefault(); buscaConteudo = e.target.q.value.trim(); render('conteudo', root, ctx); };
  root.querySelector('[data-mtermo]').onsubmit = async e => {
    e.preventDefault();
    try { const r = await ctx.rpc('admin_termo', { p_termo: e.target.termo.value, p_gravidade: e.target.grav.value }); u.toast(`"${r.termo}" incluída. Vagas e anúncios já publicados foram conferidos de novo.`); render('conteudo', root, ctx); }
    catch (er) { u.toast(er.message); }
  };
}
async function acaoConteudo(t, ctx, again) {
  const u = ctx.ui, a = t.dataset.act;
  if (a === 'mlimpa') { buscaConteudo = ''; return again(); }
  if (a === 'mtodos') { todosTipo = t.dataset.tipo; todosPaginas = 1; return again(); }
  if (a === 'mmais') { todosPaginas++; return again(); }
  if (a === 'mexc') {
    const vaga = t.dataset.tipo === 'vaga';
    const box = u.openModal(`<h3>Excluir ${vaga ? 'esta vaga' : 'este anúncio'}?</h3>
      <p><b>${u.esc(t.dataset.tit || '')}</b></p>
      <p>${vaga ? 'A vaga some de vez, com as candidaturas e avaliações ligadas a ela. Quem contratou e quem estava se candidatando recebem aviso.' : 'O anúncio sai da vitrine de vez, com avaliações e horários. A conta da pessoa continua. Pagamentos já feitos ficam guardados.'} Não dá para desfazer.</p>
      <label class="lbl">Motivo (o dono recebe)<textarea data-obs rows="2" maxlength="300" placeholder="Ex.: vaga duplicada / conteúdo proibido pelos termos de uso"></textarea></label>
      <p class="err" data-e></p><div class="brow"><button class="btn ghost" data-x>Voltar</button><button class="btn danger" data-ok>Excluir de vez</button></div>`);
    box.querySelector('[data-x]').onclick = () => u.closeModal();
    box.querySelector('[data-ok]').onclick = async () => {
      const mot = box.querySelector('[data-obs]').value.trim();
      if (!mot) { box.querySelector('[data-e]').textContent = 'Escreva o motivo.'; return; }
      try { await ctx.rpc('admin_excluir_conteudo', { p_tipo: t.dataset.tipo, p_id: t.dataset.id, p_motivo: mot }); u.closeModal(); u.toast(vaga ? 'Vaga excluída.' : 'Anúncio excluído.'); again(); }
      catch (er) { box.querySelector('[data-e]').textContent = er.message; }
    };
    return;
  }
  if (a === 'mtrm') {
    if (!await u.confirmar(`Tirar "${t.dataset.t}" da lista?`, 'Ela deixa de ser sinalizada em vagas e anúncios.', 'Tirar')) return;
    try { await ctx.rpc('admin_termo', { p_termo: t.dataset.t, p_gravidade: null }); u.toast('Palavra retirada.'); again(); } catch (er) { u.toast(er.message); }
    return;
  }
  if (a === 'mlib' || a === 'mrev') {
    try { await ctx.rpc('admin_moderar', { p_tipo: t.dataset.tipo, p_id: t.dataset.id, p_acao: a === 'mlib' ? 'liberar' : 'revisado', p_motivo: null }); u.toast(a === 'mlib' ? 'Liberado: voltou a aparecer.' : 'Marcado como conferido.'); again(); }
    catch (er) { u.toast(er.message); }
    return;
  }
  if (a === 'mdesf') {
    const vaga = t.dataset.tipo === 'vaga', cur = t.dataset.tipo === 'curriculo';
    if (!await u.confirmar('Desfazer a aprovação?', cur ? 'A apresentação volta para a lista "Para conferir".' : `${vaga ? 'A vaga' : 'O anúncio'} sai do site e volta para "aguardando análise" até você decidir de novo.`, 'Desfazer')) return;
    try { await ctx.rpc('admin_moderar', { p_tipo: t.dataset.tipo, p_id: t.dataset.id, p_acao: 'desfazer', p_motivo: null }); u.toast('Aprovação desfeita: voltou para análise.'); again(); }
    catch (er) { u.toast(er.message); }
    return;
  }
  const bloq = a === 'mbloq', desb = a === 'mdesb';
  const tit = a === 'moc' ? 'Ocultar este conteúdo?' : bloq ? `Bloquear a conta de ${t.dataset.dnome}?` : `Desbloquear ${t.dataset.dnome}?`;
  const txt = a === 'moc' ? 'Ele some para todos. O dono continua vendo, com o motivo abaixo.'
    : bloq ? (t.dataset.dtipo === 'contratante' ? 'Todas as vagas abertas dessa conta somem e ela não publica mais.' : t.dataset.dtipo === 'profissional' ? 'O anúncio sai da vitrine e não volta.' : 'A pessoa não vê mais vagas nem se candidata.') + ' O motivo aparece para a pessoa.'
    : 'A conta volta a funcionar normalmente.';
  const box = u.openModal(`<h3>${u.esc(tit)}</h3><p>${u.esc(txt)}</p>${desb ? '' : '<label class="lbl">Motivo<textarea data-obs rows="2" maxlength="300" placeholder="Ex.: vaga em desacordo com os termos de uso (conteúdo sexual)"></textarea></label>'}
    <p class="err" data-e></p><div class="brow"><button class="btn ghost" data-x>Voltar</button><button class="btn" data-ok>${desb ? 'Desbloquear' : bloq ? 'Bloquear' : 'Ocultar'}</button></div>`);
  box.querySelector('[data-x]').onclick = () => u.closeModal();
  box.querySelector('[data-ok]').onclick = async () => {
    const mot = box.querySelector('[data-obs]')?.value.trim() || null;
    try {
      if (a === 'moc') await ctx.rpc('admin_moderar', { p_tipo: t.dataset.tipo, p_id: t.dataset.id, p_acao: 'ocultar', p_motivo: mot });
      else await ctx.rpc('admin_bloquear', { p_tipo: t.dataset.dtipo, p_id: t.dataset.did, p_bloquear: bloq, p_motivo: mot });
      u.closeModal(); u.toast('Feito.'); again();
    } catch (er) { box.querySelector('[data-e]').textContent = er.message; }
  };
}

/* ---------------- Fale conosco ---------------- */
const TIPO_FC = { sugestao: 'Sugestão', reclamacao: 'Reclamação', duvida: 'Dúvida', outro: 'Outro' };
async function vContato(root, ctx, topo) {
  const u = ctx.ui;
  const L = (await ctx.rpc('admin_fale_conosco')) || [];
  const abertos = L.filter(x => x.status === 'aberto'), feitos = L.filter(x => x.status !== 'aberto');
  const item = x => `<div class="item"><div class="ih"><b>${u.esc(x.nome)}</b><span class="tag ${x.tipo === 'reclamacao' ? 't-falta' : x.status === 'aberto' ? '' : 't-confirmada'}">${u.esc(TIPO_FC[x.tipo] || x.tipo)}</span></div>
    <p class="note" style="white-space:pre-wrap">${u.esc(x.mensagem)}</p>
    <div class="small mut">${u.esc(dataHora(x.created_at))} · <a href="https://wa.me/55${u.esc(x.telefone)}" target="_blank" rel="noopener">${u.esc(u.fmtWa(x.telefone))}</a>${x.email ? ` · <a href="mailto:${u.esc(x.email)}">${u.esc(x.email)}</a>` : ''}${x.usuario_id ? ' · tem conta no app' : ' · sem login'}${x.pagina ? ' · veio de ' + u.esc(x.pagina) : ''}</div>
    ${x.status === 'aberto' ? `<div class="brow"><button class="btn" data-act="fcres" data-id="${u.esc(x.id)}">Marcar como resolvido</button></div>`
      : `<div class="small mut">Resolvido em ${u.esc(dataHora(x.resolvido_em))}${x.obs ? ': ' + u.esc(x.obs) : ''}</div>`}</div>`;
  root.innerHTML = topo + `<h2>Fale conosco ${abertos.length ? `(${abertos.length} para responder)` : ''}</h2>
  <p class="mut" style="margin-top:0">Mensagens enviadas pela página <a href="/fale-conosco" target="_blank" rel="noopener">/fale-conosco</a>. Responda pelo WhatsApp ou e-mail e marque como resolvido.</p>
  ${abertos.length ? abertos.map(item).join('') : '<p class="mut">Nenhuma mensagem aberta.</p>'}
  ${feitos.length ? `<h3>Resolvidas (últimos 60 dias)</h3>${feitos.map(item).join('')}` : ''}`;
}

async function vCupons(root, ctx, topo) {
  const u = ctx.ui;
  cuponsCache = (await ctx.rpc('admin_cupons')) || [];
  const sit = k => !k.ativo ? ['Desativado', ''] : k.vencido ? ['Vencido', ''] : (k.max_usos && num(k.usos) >= num(k.max_usos)) ? ['Esgotado', ''] : ['Ativo', 't-confirmada'];
  root.innerHTML = topo + `<h2>Cupons de desconto</h2>
  <p class="mut" style="margin-top:0">O cliente digita o código na tela do PIX e paga o valor com desconto. Cupom de 100% libera na hora, sem cobrança. Não vale para a assinatura no cartão.</p>
  <form class="form item" data-fcupom novalidate>
    <input type="hidden" name="id">
    <h3 style="margin:0" data-ftit>Novo cupom</h3>
    <div class="row2"><label>Código<input name="codigo" maxlength="20" placeholder="Ex.: NATAL10" autocomplete="off" style="text-transform:uppercase"></label>
      <label>Descrição (só para vocês)<input name="descricao" maxlength="80" placeholder="Ex.: campanha de Natal"></label></div>
    <div class="row2"><label>Tipo de desconto<select name="tipo"><option value="percentual">% (porcentagem)</option><option value="valor">R$ (valor fixo)</option></select></label>
      <label>Desconto<input name="valor" type="number" min="0.01" step="any" inputmode="decimal" placeholder="Ex.: 10"></label></div>
    <fieldset style="border:0;padding:0;margin:0"><legend style="font-weight:600;margin-bottom:6px">Vale para</legend>
      ${ALVOS.map(([k, t]) => `<label class="ck"><input type="checkbox" name="aplica" value="${k}" checked> <span>${t}</span></label>`).join('')}</fieldset>
    <div class="row2"><label>Válido até (opcional)<input name="valido_ate" type="date"></label>
      <label>Limite de usos no total (opcional)<input name="max_usos" type="number" min="1" step="1" inputmode="numeric" placeholder="Sem limite"></label></div>
    <label class="ck"><input type="checkbox" name="um_por_pessoa" checked> <span>Cada pessoa usa uma vez só</span></label>
    <div class="brow"><button class="btn" type="submit" data-fbtn>Criar cupom</button><button class="btn ghost" type="button" data-act="cnovo" style="display:none">Cancelar edição</button></div>
  </form>
  <h2>Cupons criados ${cuponsCache.length ? `(${cuponsCache.length})` : ''}</h2>
  ${cuponsCache.length ? cuponsCache.map(k => { const [st, cl] = sit(k); return `<div class="item"><div class="ih"><b style="letter-spacing:.5px">${u.esc(k.codigo)}</b><span class="tag ${cl}">${st}</span></div>
    <div>${u.esc(descCupom(u, k))} · ${u.esc((k.aplica || []).map(a => (ALVOS.find(x => x[0] === a) || [a, a])[1]).join(', '))}</div>
    <div class="mut small">${k.descricao ? u.esc(k.descricao) + ' · ' : ''}${k.valido_ate ? 'até ' + u.esc(dataBr(k.valido_ate)) + ' · ' : ''}${num(k.usos)}${k.max_usos ? '/' + num(k.max_usos) : ''} uso${num(k.usos) === 1 ? '' : 's'}${k.um_por_pessoa ? ' · 1 por pessoa' : ''}</div>
    <div class="brow"><button class="btn ghost" data-act="ceditar" data-id="${u.esc(k.id)}">Editar</button>
      <button class="btn ghost" data-act="cativo" data-id="${u.esc(k.id)}" data-ativo="${k.ativo ? 0 : 1}">${k.ativo ? 'Desativar' : 'Reativar'}</button></div></div>`; }).join('') : u.empty('Nenhum cupom criado ainda.')}`;
  const f = root.querySelector('[data-fcupom]');
  f.onsubmit = ev => {
    ev.preventDefault();
    const fd = new FormData(f);
    const p = { id: fd.get('id') || null, codigo: String(fd.get('codigo') || '').trim().toUpperCase(), descricao: fd.get('descricao'),
      tipo: fd.get('tipo'), valor: String(fd.get('valor') || '').replace(',', '.'), aplica: fd.getAll('aplica'),
      valido_ate: fd.get('valido_ate') || null, max_usos: fd.get('max_usos') || null, um_por_pessoa: f.um_por_pessoa.checked };
    if (!/^[A-Z0-9_-]{3,20}$/.test(p.codigo)) return u.toast('Código com 3 a 20 letras ou números, sem espaço nem acento.');
    if (!(Number(p.valor) > 0)) return u.toast('Informe o desconto.');
    if (p.tipo === 'percentual' && Number(p.valor) > 100) return u.toast('O desconto em % vai até 100.');
    if (!p.aplica.length) return u.toast('Marque em que o cupom vale.');
    u.busy(f.querySelector('[data-fbtn]'), async () => {
      try { await ctx.rpc('admin_salvar_cupom', { p }); u.toast(p.id ? 'Cupom atualizado.' : `Cupom ${p.codigo} criado.`); render('cupons', root, ctx); }
      catch (er) { u.toast(er.message); }
    });
  };
}

/* ---------------- Usuários ---------------- */
// ---- Classificar cadastros: onde cada conta aparece (corrige quem entrou no lugar errado) ----
let CONTAS = new Map();
const PERFIL_ROT = { profissional: 'Vitrine (negócio próprio)', trabalhador: 'Trabalhador (aceita diária)', contratante: 'Divulga vaga (contratante)' };
const PERFIL_CURTO = { profissional: 'Vitrine', trabalhador: 'Trabalhador', contratante: 'Divulga vaga' };
function blocoClassificar(u, contas) {
  const dt = d => d ? new Date(d).toLocaleDateString('pt-BR') : '–';
  return `<h2>Classificar cadastros (${contas.length})</h2>
  <p class="mut small" style="margin-top:-6px">Marque onde cada pessoa aparece. Não apaga dados, não troca e-mail nem senha e mantém a data do cadastro, os meses grátis e o selo Fundador.</p>
  <input type="search" data-cbusca placeholder="Buscar por nome ou e-mail" style="margin-bottom:8px">
  ${contas.length ? `<table class="stack" data-ctab><thead><tr><th>Nome</th><th>E-mail</th><th>Cadastro</th><th>Aparece em</th><th></th></tr></thead><tbody>${contas.map(c => `<tr data-cbusca-txt="${u.esc(((c.nome || '') + ' ' + (c.email || '')).toLowerCase())}">
    <td data-l="Nome">${u.esc(c.nome || '(sem nome)')}${c.fundador ? ' <span class="tag">⭐ Fundador</span>' : ''}</td>
    <td data-l="E-mail">${u.esc(c.email || '–')}</td><td data-l="Cadastro">${u.esc(dt(c.criado_em))}</td>
    <td data-l="Aparece em"><span class="selos-perfil">${(c.perfis || []).map(t => `<span>${u.esc(PERFIL_CURTO[t] || t)}</span>`).join('')}</span>${c.classificado ? '<span class="mut small"> · pela moderação</span>' : ''}</td>
    <td><button type="button" class="btn ghost sm" data-act="ucla" data-id="${u.esc(c.id)}">Classificar</button></td></tr>`).join('')}</tbody></table>` : '<p class="mut">Nenhuma conta ainda.</p>'}`;
}
function modalClassificar(t, ctx, again) {
  const u = ctx.ui, c = CONTAS.get(t.dataset.id); if (!c) return;
  const tem = { trabalhador: c.cad_trabalhador, profissional: c.cad_profissional, contratante: c.cad_contratante };
  const box = u.openModal(`<h3>Onde ${u.esc(c.nome || c.email || 'esta conta')} aparece?</h3>
    <p class="mut small" style="margin-top:0">Pode marcar mais de um. A pessoa passa a ver só as abas desses perfis.</p>
    ${['profissional', 'trabalhador', 'contratante'].map(k => `<label class="ck" style="margin:8px 0"><input type="checkbox" value="${k}" ${(c.perfis || []).includes(k) ? 'checked' : ''}>
      <span><b>${PERFIL_ROT[k]}</b><br><span class="mut small">${tem[k] ? 'Cadastro já preenchido' : 'Sem cadastro: completa ao entrar'}</span></span></label>`).join('')}
    <p class="mut small">Não apaga dados, não troca e-mail nem senha. Mantém a data do cadastro (${u.esc(c.criado_em ? new Date(c.criado_em).toLocaleDateString('pt-BR') : '–')}), os meses grátis e o selo Fundador.</p>
    <p class="err" data-e></p>
    <div class="brow"><button class="btn ghost" data-x>Voltar</button><button class="btn" data-ok>Salvar classificação</button></div>`);
  box.querySelector('[data-x]').onclick = () => u.closeModal();
  box.querySelector('[data-ok]').onclick = async () => {
    const perfis = [...box.querySelectorAll('input[type=checkbox]:checked')].map(i => i.value);
    if (!perfis.length) { box.querySelector('[data-e]').textContent = 'Marque pelo menos um.'; return; }
    try { await ctx.rpc('admin_classificar_conta', { p_user: c.id, p_perfis: perfis }); u.closeModal(); u.toast('Classificação salva.'); again(); }
    catch (er) { box.querySelector('[data-e]').textContent = er.message; }
  };
}

async function vUsuarios(root, ctx, topo) {
  const u = ctx.ui;
  const [r0, contas] = await Promise.all([ctx.rpc('admin_usuarios'), ctx.rpc('admin_contas').catch(() => [])]);
  const r = r0 || [];
  CONTAS = new Map((contas || []).map(c => [c.id, c]));
  let T = [], C = [];
  if (Array.isArray(r)) { T = r.filter(x => x.tipo === 'trabalhador'); C = r.filter(x => x.tipo === 'contratante'); }
  else { T = r.trabalhadores || []; C = r.contratantes || []; }
  // Suspensão vencida volta a "Ativo" (mostrando quantas ocorrências a pessoa já tem).
  const sit = t => t.banido ? 'Banido' : t.suspenso_ate && new Date(t.suspenso_ate) > new Date() ? 'Suspenso até ' + new Date(t.suspenso_ate).toLocaleDateString('pt-BR')
    : num(t.strikes) ? `Ativo · ${num(t.strikes)} ocorrência(s)` : 'Ativo';
  const atual = window.FS_VERSAO || '';
  const vers = r.versoes || [];
  const ver = x => !x.versao ? '<span class="mut">–</span>' : x.versao === atual ? u.esc(x.versao) + ' ✔' : `<b class="warn">${u.esc(x.versao)}</b>`;
  const desat = vers.filter(v => v.versao && v.versao !== atual).reduce((s, v) => s + num(v.n), 0);
  root.innerHTML = topo + `<p class="note">Versão atual do app: <b>${u.esc(atual)}</b>. ${vers.filter(v => v.versao).map(v => `${u.esc(v.versao)}: ${num(v.n)} pessoa(s)`).join(' · ') || 'Ninguém registrado ainda.'}${desat ? ` · <b>${desat} desatualizada(s)</b>: recebem o aviso "Atualizar agora" ao abrir o app.` : ''}</p>
  ${blocoClassificar(u, contas || [])}
  <h2>Trabalhadores (${T.length})</h2>
  ${T.length ? `<table class="stack"><thead><tr><th>Nome</th><th>Bairro</th><th style="text-align:right">Nota</th><th style="text-align:right">Diárias</th><th style="text-align:right">Faltas</th><th>Situação</th><th>Versão</th><th>Contato</th></tr></thead><tbody>${T.map(t => `<tr><td data-l="Nome">${u.esc(t.nome)}</td><td data-l="Bairro">${u.esc(t.bairro || '')}</td><td data-l="Nota" style="text-align:right">${num(t.n_avaliacoes) ? num(t.nota).toFixed(1).replace('.', ',') : 'Sem aval.'}</td><td data-l="Diárias" style="text-align:right">${num(t.presencas)}</td><td data-l="Faltas" style="text-align:right">${num(t.faltas)}</td><td data-l="Situação">${u.esc(sit(t))}</td><td data-l="Versão">${ver(t)}</td><td data-l="Contato">${chamar(u, t.whatsapp, 'Chamar', `Olá, ${t.nome || ''}!`) || '–'}</td></tr>`).join('')}</tbody></table>` : u.empty('Nenhum trabalhador cadastrado.')}
  <h2>Contratantes (${C.length})</h2>
  ${C.length ? `<table class="stack"><thead><tr><th>Nome</th><th>Tipo</th><th>Plano</th><th style="text-align:right">Nota</th><th style="text-align:right">Ocorr.</th><th>Situação</th><th>Versão</th><th>Contato</th></tr></thead><tbody>${C.map(c => `<tr><td data-l="Nome">${u.esc(c.nome)}</td><td data-l="Tipo">${c.tipo_doc === 'pf' ? 'CPF' : 'CNPJ'}</td><td data-l="Plano">${c.plano === 'mensal' && c.plano_ate && new Date(c.plano_ate + 'T23:59:59') >= new Date() ? 'Mensal' : 'Avulso'}</td><td data-l="Nota" style="text-align:right">${num(c.n_avaliacoes) ? num(c.nota).toFixed(1).replace('.', ',') : 'Sem aval.'}</td><td data-l="Ocorrências" style="text-align:right">${num(c.strikes)}</td><td data-l="Situação">${u.esc(c.status === 'banida' ? 'Banido' : c.status === 'advertida' ? 'Advertido' : 'Ativo')}</td><td data-l="Versão">${ver(c)}</td><td data-l="Contato">${chamar(u, c.whatsapp, 'Chamar', `Olá, ${c.nome || ''}!`) || '–'}</td></tr>`).join('')}</tbody></table>` : u.empty('Nenhum contratante cadastrado.')}`;
  const busca = root.querySelector('[data-cbusca]');
  if (busca) busca.oninput = () => { const q = busca.value.trim().toLowerCase(); root.querySelectorAll('[data-cbusca-txt]').forEach(tr => { tr.hidden = q && !tr.dataset.cbuscaTxt.includes(q); }); };
}

/* ---------------- Ações ---------------- */
async function acao(e, root, ctx, rota) {
  const t = e.target.closest('[data-act]'); if (!t) return;
  const u = ctx.ui, again = () => render(rota, root, ctx);
  if (t.dataset.act === 'ucla') return modalClassificar(t, ctx, again);
  if (['mlimpa', 'mtrm', 'mlib', 'mrev', 'moc', 'mbloq', 'mdesb', 'mdesf', 'mtodos', 'mmais', 'mexc'].includes(t.dataset.act)) return acaoConteudo(t, ctx, again);
  if (t.dataset.act === 'fcres') {
    const box = u.openModal(`<h3>Marcar como resolvido?</h3><label class="lbl">Anotação (só a moderação vê)<textarea data-obs rows="2" maxlength="500" placeholder="Ex.: respondido pelo WhatsApp"></textarea></label>
      <div class="brow"><button class="btn ghost" data-x>Voltar</button><button class="btn" data-ok>Resolvido</button></div>`);
    box.querySelector('[data-x]').onclick = () => u.closeModal();
    box.querySelector('[data-ok]').onclick = async () => {
      try { await ctx.rpc('admin_fale_resolver', { p_id: t.dataset.id, p_obs: box.querySelector('[data-obs]').value.trim() || null }); u.closeModal(); u.toast('Feito.'); again(); }
      catch (er) { u.toast(er.message); }
    };
    return;
  }
  if (t.dataset.act === 'pendencias') {
    t.disabled = true;
    try { const r = await ctx.rpc('processar_pendencias'); u.toast('Pendências processadas.' + (r && typeof r === 'object' ? ' ' + resumo(r) : '')); again(); }
    catch (er) { u.toast(er.message); t.disabled = false; }
    return;
  }
  if (t.dataset.act === 'decidir') {
    const [tit, txt] = DEC[t.dataset.dec];
    const box = u.openModal(`<h3>${u.esc(tit)}</h3><p>${u.esc(txt)}</p>
    <label class="lbl">Observação (aparece para as partes)<textarea data-obs rows="2" maxlength="500"></textarea></label>
    <div class="brow"><button class="btn ghost" data-x>Voltar</button><button class="btn" data-ok>Confirmar decisão</button></div>`);
    box.querySelector('[data-x]').onclick = () => u.closeModal();
    box.querySelector('[data-ok]').onclick = async () => { try { await ctx.rpc('resolver_ocorrencia', { p_oc: t.dataset.id, p_decisao: t.dataset.dec, p_obs: box.querySelector('[data-obs]').value.trim() }); u.closeModal(); u.toast('Decisão registrada.'); again(); } catch (er) { u.toast(er.message); } };
    return;
  }
  if (t.dataset.act === 'cativo') {
    const ativar = t.dataset.ativo === '1';
    if (!ativar && !await u.confirmar('Desativar o cupom?', 'Ninguém mais consegue usar este código. Dá para reativar depois.', 'Desativar')) return;
    try { await ctx.rpc('admin_cupom_ativo', { p_cupom: t.dataset.id, p_ativo: ativar }); u.toast(ativar ? 'Cupom reativado.' : 'Cupom desativado.'); again(); } catch (er) { u.toast(er.message); }
    return;
  }
  if (t.dataset.act === 'ceditar' || t.dataset.act === 'cnovo') {
    const f = root.querySelector('[data-fcupom]'); if (!f) return;
    const k = t.dataset.act === 'ceditar' ? cuponsCache.find(x => x.id === t.dataset.id) : null;
    f.reset();
    f.id.value = k ? k.id : '';
    f.codigo.value = k ? k.codigo : ''; f.codigo.readOnly = !!k;
    if (k) {
      f.descricao.value = k.descricao || ''; f.tipo.value = k.tipo; f.valor.value = num(k.valor);
      for (const c of f.querySelectorAll('[name=aplica]')) c.checked = (k.aplica || []).includes(c.value);
      f.valido_ate.value = k.valido_ate ? String(k.valido_ate).slice(0, 10) : ''; f.max_usos.value = k.max_usos || '';
      f.um_por_pessoa.checked = !!k.um_por_pessoa;
    }
    f.querySelector('[data-ftit]').textContent = k ? `Editar cupom ${k.codigo}` : 'Novo cupom';
    f.querySelector('[data-fbtn]').textContent = k ? 'Salvar alterações' : 'Criar cupom';
    f.querySelector('[data-act=cnovo]').style.display = k ? '' : 'none';
    f.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  if (t.dataset.act === 'pconf') {
    if (!await u.confirmar(`Confirmar PIX de ${u.brl(t.dataset.valor)}?`, `Só confirme se o valor já caiu na sua conta, vindo de ${u.esc(t.dataset.nome)}. O período é somado ao anúncio.`, 'Confirmar PIX recebido')) return;
    try { await ctx.rpc('confirmar_pagamento_prof', { p_pag: t.dataset.id }); u.toast('Pagamento confirmado.'); again(); } catch (er) { u.toast(er.message); }
    return;
  }
  if (['pdoc', 'pden', 'pped'].includes(t.dataset.act)) {
    const sim = t.dataset.sim === '1', act = t.dataset.act;
    const tit = act === 'pdoc' ? (sim ? 'Aprovar documento?' : 'Recusar documento?') : act === 'pden' ? (sim ? 'Denúncia procedente?' : 'Denúncia improcedente?') : (sim ? (t.dataset.outro ? 'Liberar este serviço?' : 'Marcar como incluído?') : 'Recusar pedido?');
    const txt = act === 'pden' && sim ? (t.dataset.av ? 'A avaliação sai do ar.' : 'O anúncio é suspenso (some da vitrine).') : act === 'pdoc' && sim ? 'O selo ou serviço passa a aparecer no anúncio.' : act === 'pped' && sim ? (t.dataset.outro ? 'O serviço digitado passa a aparecer no anúncio. Libere só se for permitido (nada de saúde, segurança armada, transporte de passageiros, empréstimo ou atividade ilegal).' : 'Lembre de incluir o serviço na lista (tabela servicos) pelo SQL.') : act === 'pped' ? 'O serviço digitado não aparece no anúncio.' : 'Nada muda no anúncio.';
    const box = u.openModal(`<h3>${u.esc(tit)}</h3><p>${u.esc(txt)}</p>${act !== 'pped' ? '<label class="lbl">Observação (o profissional vê)<textarea data-obs rows="2" maxlength="500"></textarea></label>' : ''}
      <div class="brow"><button class="btn ghost" data-x>Voltar</button><button class="btn" data-ok>Confirmar</button></div>`);
    box.querySelector('[data-x]').onclick = () => u.closeModal();
    box.querySelector('[data-ok]').onclick = async () => {
      const obs = box.querySelector('[data-obs]')?.value.trim() || null;
      try {
        if (act === 'pdoc') await ctx.rpc('admin_decidir_documento', { p_doc: t.dataset.id, p_aprovar: sim, p_obs: obs });
        else if (act === 'pden') await ctx.rpc('admin_decidir_denuncia', { p_den: t.dataset.id, p_procedente: sim, p_obs: obs });
        else await ctx.rpc('admin_pedido_servico', { p_ped: t.dataset.id, p_incluido: sim });
        u.closeModal(); u.toast('Feito.'); again();
      } catch (er) { u.toast(er.message); }
    };
    return;
  }
  if (t.dataset.act === 'confirmar') {
    const box = u.openModal(`<h3>Confirmar PIX de ${u.brl(t.dataset.valor)}?</h3><p>Só confirme se o valor já caiu na sua conta${t.dataset.nome ? ', vindo de ' + u.esc(t.dataset.nome) : ''}. Essa ação libera o contato ou ativa o plano e não pode ser desfeita.</p>
    <div class="brow"><button class="btn ghost" data-x>Voltar</button><button class="btn" data-ok>Confirmar PIX recebido</button></div>`);
    box.querySelector('[data-x]').onclick = () => u.closeModal();
    box.querySelector('[data-ok]').onclick = async () => { try { await ctx.rpc('confirmar_pagamento', { p_pag: t.dataset.id }); u.closeModal(); u.toast('Pagamento confirmado.'); again(); } catch (er) { u.toast(er.message); } };
  }
}

const RESUMO = { faltas: 'faltas antigas', sem_resposta: 'sem confirmação em 12 h', ocorrencias: 'pedidos sem resposta em 48 h', avaliacoes: 'avaliações liberadas' };
function resumo(r) {
  try { return Object.entries(r).filter(([, v]) => typeof v === 'number').map(([k, v]) => `${RESUMO[k] || k.replace(/_/g, ' ')}: ${v}`).join(', ') + '.'; } catch { return ''; }
}

/* ---------------- Profissionais (vitrine) ---------------- */
async function vProfissionais(root, ctx, topo) {
  const u = ctx.ui, d = (await ctx.rpc('admin_profissionais')) || {};
  const r = d.resumo || {}, docs = d.documentos || [], dens = d.denuncias || [], peds = d.pedidos || [], pags = d.pagamentos || [];
  root.innerHTML = topo + `<div class="stats">${[[r.total, 'anúncios'], [r.visiveis, 'no ar'], [r.fundadores + '/50', 'fundadores'], [docs.length + dens.length + peds.length + pags.length, 'pendências']].map(([v, t]) => `<div class="stat"><b>${u.esc(v ?? 0)}</b><span>${t}</span></div>`).join('')}</div>
  <h2>PIX de anúncios ${pags.length ? `(${pags.length})` : ''}</h2>
  ${pags.length ? pags.map(g => `<div class="item"><div class="ih"><b>${u.esc(g.nome)}</b><span class="price sm">${u.brl(g.valor)}</span></div>
    <div class="mut small">${g.plano === 'anual' ? 'Anual' : 'Mensal'} · gerado ${u.esc(dataHora(g.created_at))} · código ${u.esc(String(g.id).slice(0, 8))} · ${u.esc(u.fmtWa(g.whatsapp || ''))}</div>
    <button class="btn" data-act="pconf" data-id="${u.esc(g.id)}" data-valor="${num(g.valor)}" data-nome="${u.esc(g.nome)}">Confirmar PIX recebido</button></div>`).join('') : '<p class="mut">Nenhum.</p>'}
  <h2>Documentos para conferir ${docs.length ? `(${docs.length})` : ''}</h2>
  ${docs.length ? docs.map(x => `<div class="item"><div class="ih"><b><a href="/p/${encodeURIComponent(x.slug)}" target="_blank" rel="noopener">${u.esc(x.nome)}</a></b><span class="tag">${x.servico ? u.esc(x.servico_nome) : 'Identidade'}</span></div>
    <div class="mut small">${x.servico ? 'Exigido: ' + u.esc(x.doc_desc || '') : 'Conferir se o documento é da mesma pessoa e se o CPF/CNPJ bate'} · CPF/CNPJ do cadastro: ${u.esc(x.documento)}</div>
    <span class="small" data-provas="${u.esc(JSON.stringify(x.arquivos || []))}">Carregando…</span>
    <div class="brow"><button class="btn" data-act="pdoc" data-sim="1" data-id="${u.esc(x.id)}">Aprovar</button><button class="btn ghost" data-act="pdoc" data-sim="0" data-id="${u.esc(x.id)}">Recusar</button></div></div>`).join('') : '<p class="mut">Nenhum.</p>'}
  <h2>Denúncias ${dens.length ? `(${dens.length})` : ''}</h2>
  ${dens.length ? dens.map(x => `<div class="item"><div class="ih"><b><a href="/p/${encodeURIComponent(x.slug)}" target="_blank" rel="noopener">${u.esc(x.nome)}</a></b><span class="tag t-falta">${x.alvo === 'avaliacao' ? 'Avaliação' : 'Anúncio'}</span></div>
    <p class="note"><b>${u.esc(x.motivo)}</b>${x.texto ? ': ' + u.esc(x.texto) : ''}</p>
    ${x.avaliacao ? `<div class="small">Avaliação de ${u.esc(x.avaliacao.nome_cliente)} (${x.avaliacao.origem === 'verificado' ? 'cliente verificado' : 'indicado pelo profissional'}), nota ${u.esc(String(x.avaliacao.nota).replace('.', ','))}: ${u.esc(x.avaliacao.comentario || 'sem comentário')}</div>` : ''}
    <div class="brow"><button class="btn" data-act="pden" data-sim="1" data-av="${x.avaliacao ? 1 : ''}" data-id="${u.esc(x.id)}">Procedente</button><button class="btn ghost" data-act="pden" data-sim="0" data-id="${u.esc(x.id)}">Improcedente</button></div></div>`).join('') : '<p class="mut">Nenhuma.</p>'}
  <h2>"Outro serviço" para liberar ${peds.length ? `(${peds.length})` : ''}</h2>
  ${peds.length ? peds.map(x => `<div class="item"><b>${u.esc(x.texto)}</b><span class="mut small">${u.esc(x.nome)} · ${u.esc(dataHora(x.created_at))}</span>
    <div class="brow"><button class="btn" data-act="pped" data-sim="1" data-outro="${x.outro ? 1 : ''}" data-id="${u.esc(x.id)}">${x.outro ? 'Liberar' : 'Incluído'}</button><button class="btn ghost" data-act="pped" data-sim="0" data-id="${u.esc(x.id)}">Recusar</button></div></div>`).join('') : '<p class="mut">Nenhum.</p>'}`;
  for (const el of root.querySelectorAll('[data-provas]')) {
    const paths = JSON.parse(el.dataset.provas || '[]');
    const links = await Promise.all(paths.map(async (p, i) => {
      try { const { data } = await ctx.sb.storage.from('provas').createSignedUrl(p, 3600); return data?.signedUrl ? `<a href="${u.esc(data.signedUrl)}" target="_blank" rel="noopener">Arquivo ${i + 1}</a>` : `Arquivo ${i + 1} (indisponível)`; }
      catch { return `Arquivo ${i + 1} (indisponível)`; }
    }));
    el.innerHTML = links.join(' · ') || 'Nenhum arquivo.';
  }
}
