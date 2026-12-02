// freelaSinop – painel de moderação (somente admin)
export const abas = [['disputas', 'Disputas'], ['pagamentos', 'Pagamentos'], ['usuarios', 'Usuários']];

const pen = s => s >= 3 ? 'Banido (CPF bloqueado)' : s === 2 ? 'Suspenso 30 dias' : s === 1 ? 'Suspenso 7 dias' : 'Ativo';
const num = v => Number(v || 0);
const dataHora = ts => { if (!ts) return ''; try { const d = new Date(ts); return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
const ST_D = { aberta: 'Aberta', falta_confirmada: 'Falta confirmada', presenca_comprovada: 'Presença comprovada' };

export async function render(rota, root, ctx) {
  const u = ctx.ui;
  root.onclick = e => acao(e, root, ctx, rota);
  const topo = `<div class="brow" style="margin-bottom:12px"><button class="btn ghost" data-act="pendencias">Processar pendências agora</button></div>`;
  root.innerHTML = topo + u.spinner();
  try {
    if (rota === 'pagamentos') return await vPagamentos(root, ctx, topo);
    if (rota === 'usuarios') return await vUsuarios(root, ctx, topo);
    return await vDisputas(root, ctx, topo);
  } catch (e) { root.innerHTML = topo + `<p class="err">${u.esc(e.message)}</p>`; }
}

/* ---------------- Disputas ---------------- */
async function vDisputas(root, ctx, topo) {
  const u = ctx.ui;
  const L = (await ctx.rpc('admin_disputas')) || [];
  const abertas = L.filter(d => d.status === 'aberta');
  root.innerHTML = topo + `<p class="note" style="margin-bottom:12px">Trabalhador: 1ª falta confirmada = 7 dias fora, 2ª = 30 dias, 3ª = CPF banido. Contratante: falta falsa comprovada = advertência; 2ª = banido.</p>
  <h2>Disputas ${abertas.length ? `(${abertas.length} aberta${abertas.length > 1 ? 's' : ''})` : ''}</h2>` +
    (L.length ? L.map(d => disputaItem(u, d)).join('') : u.empty('Nenhuma disputa.'));
  // links assinados das provas (bucket privado)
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

function disputaItem(u, d) {
  const id = d.disputa_id ?? d.id;
  const provas = [...(d.arquivos || []), ...(d.checkin_foto ? [d.checkin_foto] : [])];
  return `<div class="item"><div class="ih"><b>${u.esc(d.contratante_nome || 'Contratante')} × ${u.esc(d.trabalhador_nome || 'Trabalhador')}</b><span class="tag ${d.status === 'aberta' ? 't-falta' : ''}">${u.esc(ST_D[d.status] || d.status)}</span></div>
  <div class="mut">${u.esc(d.funcao || '')}${d.dias?.length ? ' · ' + d.dias.map(x => u.esc(u.lbl(x))).join(', ') : ''} · aberta em ${u.esc(dataHora(d.created_at))}</div>
  <p class="note"><b>Contratante:</b> registrou falta${d.falta_em ? ' em ' + u.esc(dataHora(d.falta_em)) : ''}.<br><b>Trabalhador:</b> ${u.esc(d.texto || '')}</p>
  <dl class="kv"><dt>Check-in</dt><dd>${d.checkin_em ? u.esc(dataHora(d.checkin_em)) + (d.checkin_dist_m != null ? ` · ${num(d.checkin_dist_m)} m do local` : '') : 'Não fez'}</dd>
  <dt>Provas</dt><dd data-provas="${u.esc(JSON.stringify(provas))}">${provas.length ? 'Carregando…' : 'Nenhum anexo.'}</dd>
  ${d.trabalhador_faltas != null || d.trabalhador_strikes != null ? `<dt>Trabalhador</dt><dd>${num(d.trabalhador_presencas)} diárias · ${num(d.trabalhador_faltas)} falta(s) · ${num(d.trabalhador_strikes)} ocorr.</dd>` : ''}
  ${d.contratante_strikes != null ? `<dt>Contratante</dt><dd>${d.contratante_nota != null ? 'nota ' + num(d.contratante_nota).toFixed(1) + ' · ' : ''}${num(d.contratante_strikes)} ocorr.</dd>` : ''}</dl>
  ${d.status === 'aberta' ? `<div class="brow"><button class="btn ghost" data-act="resolver" data-id="${u.esc(id)}" data-falta="1">Falta confirmada</button><button class="btn dark" data-act="resolver" data-id="${u.esc(id)}" data-falta="0">Trabalhador compareceu</button></div>` : ''}</div>`;
}

/* ---------------- Pagamentos pendentes ---------------- */
async function vPagamentos(root, ctx, topo) {
  const u = ctx.ui;
  const L = (await ctx.rpc('admin_pagamentos_pendentes')) || [];
  const tot = L.reduce((s, p) => s + num(p.valor), 0);
  root.innerHTML = topo + `<h2>PIX aguardando confirmação</h2>
  <p class="mut" style="margin-top:0">Confira no extrato do banco se o PIX caiu antes de confirmar. A confirmação libera o contato ou ativa o plano na hora.</p>` +
    (L.length ? L.map(p => `<div class="item"><div class="ih"><b>${u.esc(p.contratante_nome || 'Contratante')}</b><span class="price sm">${u.brl(p.valor)}</span></div>
    <div class="mut">${u.esc(p.tipo === 'plano' ? 'Plano Mensal' : 'Liberação de contato')}${p.trabalhador_nome ? ' – ' + u.esc(p.trabalhador_nome) : ''} · ${u.esc(dataHora(p.created_at))} · código ${u.esc(String(p.id).slice(0, 8))}${p.metodo === 'asaas' ? ' · Asaas' : ''}</div>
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
  const sit = t => t.banido ? 'Banido' : (t.suspenso_ate && new Date(t.suspenso_ate) > new Date() ? 'Suspenso até ' + new Date(t.suspenso_ate).toLocaleDateString('pt-BR') : pen(num(t.strikes)) === 'Ativo' ? 'Ativo' : pen(num(t.strikes)));
  root.innerHTML = topo + `<h2>Trabalhadores (${T.length})</h2>
  ${T.length ? `<table class="stack"><thead><tr><th>Nome</th><th>Bairro</th><th style="text-align:right">Nota</th><th style="text-align:right">Diárias</th><th style="text-align:right">Faltas</th><th>Situação</th></tr></thead><tbody>${T.map(t => `<tr><td>${u.esc(t.nome)}</td><td>${u.esc(t.bairro || '')}</td><td style="text-align:right">${num(t.nota || 5).toFixed(1)}</td><td style="text-align:right">${num(t.presencas)}</td><td style="text-align:right">${num(t.faltas)}</td><td>${u.esc(sit(t))}</td></tr>`).join('')}</tbody></table>` : u.empty('Nenhum trabalhador cadastrado.')}
  <h2>Contratantes (${C.length})</h2>
  ${C.length ? `<table class="stack"><thead><tr><th>Nome</th><th>Tipo</th><th>Plano</th><th style="text-align:right">Nota</th><th style="text-align:right">Ocorr.</th><th>Situação</th></tr></thead><tbody>${C.map(c => `<tr><td>${u.esc(c.nome)}</td><td>${c.tipo_doc === 'pf' ? 'CPF' : 'CNPJ'}</td><td>${c.plano === 'mensal' ? 'Mensal' : 'Avulso'}</td><td style="text-align:right">${num(c.nota || 5).toFixed(1)}</td><td style="text-align:right">${num(c.strikes)}</td><td>${u.esc(c.status === 'banida' ? 'Banido' : c.status === 'advertida' ? 'Advertido' : 'Ativo')}</td></tr>`).join('')}</tbody></table>` : u.empty('Nenhum contratante cadastrado.')}`;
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
  if (t.dataset.act === 'resolver') {
    const falta = t.dataset.falta === '1';
    const box = u.openModal(`<h3>${falta ? 'Confirmar a falta?' : 'Confirmar que o trabalhador compareceu?'}</h3>
    <p>${falta ? 'O trabalhador recebe uma ocorrência (7 dias fora na 1ª, 30 dias na 2ª, banimento na 3ª).' : 'A falta é desfeita e o contratante recebe uma ocorrência (advertência na 1ª, banimento na 2ª).'}</p>
    <div class="brow"><button class="btn ghost" data-x>Voltar</button><button class="btn" data-ok>Confirmar decisão</button></div>`);
    box.querySelector('[data-x]').onclick = () => u.closeModal();
    box.querySelector('[data-ok]').onclick = async () => { try { await ctx.rpc('resolver_disputa', { p_disputa: t.dataset.id, p_falta_confirmada: falta }); u.closeModal(); u.toast('Disputa resolvida.'); again(); } catch (er) { u.toast(er.message); } };
    return;
  }
  if (t.dataset.act === 'confirmar') {
    const box = u.openModal(`<h3>Confirmar PIX de ${u.brl(t.dataset.valor)}?</h3><p>Só confirme se o valor já caiu na sua conta${t.dataset.nome ? ', vindo de ' + u.esc(t.dataset.nome) : ''}. Essa ação libera o contato ou ativa o plano e não pode ser desfeita.</p>
    <div class="brow"><button class="btn ghost" data-x>Voltar</button><button class="btn" data-ok>Confirmar PIX recebido</button></div>`);
    box.querySelector('[data-x]').onclick = () => u.closeModal();
    box.querySelector('[data-ok]').onclick = async () => { try { await ctx.rpc('confirmar_pagamento', { p_pag: t.dataset.id }); u.closeModal(); u.toast('Pagamento confirmado.'); again(); } catch (er) { u.toast(er.message); } };
  }
}

function resumo(r) {
  try { return Object.entries(r).filter(([, v]) => typeof v === 'number').map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`).join(', '); } catch { return ''; }
}
