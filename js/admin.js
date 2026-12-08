// freelaSinop – painel de moderação (somente admin)
export const abas = [['ocorrencias', 'Pedidos de crédito'], ['pagamentos', 'Pagamentos'], ['profissionais', 'Profissionais'], ['usuarios', 'Usuários']];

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

/* ---------------- Usuários ---------------- */
async function vUsuarios(root, ctx, topo) {
  const u = ctx.ui;
  const r = (await ctx.rpc('admin_usuarios')) || [];
  let T = [], C = [];
  if (Array.isArray(r)) { T = r.filter(x => x.tipo === 'trabalhador'); C = r.filter(x => x.tipo === 'contratante'); }
  else { T = r.trabalhadores || []; C = r.contratantes || []; }
  // Suspensão vencida volta a "Ativo" (mostrando quantas ocorrências a pessoa já tem).
  const sit = t => t.banido ? 'Banido' : t.suspenso_ate && new Date(t.suspenso_ate) > new Date() ? 'Suspenso até ' + new Date(t.suspenso_ate).toLocaleDateString('pt-BR')
    : num(t.strikes) ? `Ativo · ${num(t.strikes)} ocorrência(s)` : 'Ativo';
  root.innerHTML = topo + `<h2>Trabalhadores (${T.length})</h2>
  ${T.length ? `<table class="stack"><thead><tr><th>Nome</th><th>Bairro</th><th style="text-align:right">Nota</th><th style="text-align:right">Diárias</th><th style="text-align:right">Faltas</th><th>Situação</th></tr></thead><tbody>${T.map(t => `<tr><td data-l="Nome">${u.esc(t.nome)}</td><td data-l="Bairro">${u.esc(t.bairro || '')}</td><td data-l="Nota" style="text-align:right">${num(t.nota || 5).toFixed(1).replace('.', ',')}</td><td data-l="Diárias" style="text-align:right">${num(t.presencas)}</td><td data-l="Faltas" style="text-align:right">${num(t.faltas)}</td><td data-l="Situação">${u.esc(sit(t))}</td></tr>`).join('')}</tbody></table>` : u.empty('Nenhum trabalhador cadastrado.')}
  <h2>Contratantes (${C.length})</h2>
  ${C.length ? `<table class="stack"><thead><tr><th>Nome</th><th>Tipo</th><th>Plano</th><th style="text-align:right">Nota</th><th style="text-align:right">Ocorr.</th><th>Situação</th></tr></thead><tbody>${C.map(c => `<tr><td data-l="Nome">${u.esc(c.nome)}</td><td data-l="Tipo">${c.tipo_doc === 'pf' ? 'CPF' : 'CNPJ'}</td><td data-l="Plano">${c.plano === 'mensal' && c.plano_ate && new Date(c.plano_ate + 'T23:59:59') >= new Date() ? 'Mensal' : 'Avulso'}</td><td data-l="Nota" style="text-align:right">${num(c.nota || 5).toFixed(1).replace('.', ',')}</td><td data-l="Ocorrências" style="text-align:right">${num(c.strikes)}</td><td data-l="Situação">${u.esc(c.status === 'banida' ? 'Banido' : c.status === 'advertida' ? 'Advertido' : 'Ativo')}</td></tr>`).join('')}</tbody></table>` : u.empty('Nenhum contratante cadastrado.')}`;
}

/* ---------------- Ações ---------------- */
async function acao(e, root, ctx, rota) {
  const t = e.target.closest('[data-act]'); if (!t) return;
  const u = ctx.ui, again = () => render(rota, root, ctx);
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
  if (t.dataset.act === 'pconf') {
    if (!await u.confirmar(`Confirmar PIX de ${u.brl(t.dataset.valor)}?`, `Só confirme se o valor já caiu na sua conta, vindo de ${u.esc(t.dataset.nome)}. O período é somado ao anúncio.`, 'Confirmar PIX recebido')) return;
    try { await ctx.rpc('confirmar_pagamento_prof', { p_pag: t.dataset.id }); u.toast('Pagamento confirmado.'); again(); } catch (er) { u.toast(er.message); }
    return;
  }
  if (['pdoc', 'pden', 'pped'].includes(t.dataset.act)) {
    const sim = t.dataset.sim === '1', act = t.dataset.act;
    const tit = act === 'pdoc' ? (sim ? 'Aprovar documento?' : 'Recusar documento?') : act === 'pden' ? (sim ? 'Denúncia procedente?' : 'Denúncia improcedente?') : (sim ? 'Marcar como incluído?' : 'Recusar pedido?');
    const txt = act === 'pden' && sim ? (t.dataset.av ? 'A avaliação sai do ar.' : 'O anúncio é suspenso (some da vitrine).') : act === 'pdoc' && sim ? 'O selo ou serviço passa a aparecer no anúncio.' : act === 'pped' && sim ? 'Lembre de incluir o serviço na lista (tabela servicos) pelo SQL.' : 'Nada muda no anúncio.';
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
  <h2>Pedidos de novo serviço ${peds.length ? `(${peds.length})` : ''}</h2>
  ${peds.length ? peds.map(x => `<div class="item"><b>${u.esc(x.texto)}</b><span class="mut small">${u.esc(x.nome)} · ${u.esc(dataHora(x.created_at))}</span>
    <div class="brow"><button class="btn" data-act="pped" data-sim="1" data-id="${u.esc(x.id)}">Incluído</button><button class="btn ghost" data-act="pped" data-sim="0" data-id="${u.esc(x.id)}">Recusar</button></div></div>`).join('') : '<p class="mut">Nenhum.</p>'}`;
  for (const el of root.querySelectorAll('[data-provas]')) {
    const paths = JSON.parse(el.dataset.provas || '[]');
    const links = await Promise.all(paths.map(async (p, i) => {
      try { const { data } = await ctx.sb.storage.from('provas').createSignedUrl(p, 3600); return data?.signedUrl ? `<a href="${u.esc(data.signedUrl)}" target="_blank" rel="noopener">Arquivo ${i + 1}</a>` : `Arquivo ${i + 1} (indisponível)`; }
      catch { return `Arquivo ${i + 1} (indisponível)`; }
    }));
    el.innerHTML = links.join(' · ') || 'Nenhum arquivo.';
  }
}
