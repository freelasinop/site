// Telas do trabalhador: vagas (cartões que deslizam), minhas diárias e cadastro.
import { fotoUrl, upload } from './sb.js';

export const abas = [['vagas', 'Vagas'], ['minhas', 'Minhas diárias'], ['perfil', 'Meu cadastro']];

const IX = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const IOK = '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const ST = { enviada: 'Aguardando contratante', liberada: 'Confirme presença', confirmada: 'Confirmada', concluida: 'Concluída', falta: 'Falta registrada', contestada: 'Em análise', recusada: 'Você desistiu', dispensada: 'Não selecionado', cancelada: 'Cancelada' };
const ORD = { liberada: 0, falta: 1, confirmada: 2, concluida: 3, enviada: 4, contestada: 5, recusada: 6, dispensada: 7, cancelada: 8 };

// estado que sobrevive entre trocas de aba
const S = { sel: null, skip: new Set(), keyBound: false, decide: null };

export async function render(rota, root, ctx) {
  if (rota === 'minhas') return minhas(root, ctx);
  if (rota === 'perfil') return perfil(root, ctx);
  return vagas(root, ctx);
}

function situacao(d) {
  if (!d) return { ok: true, txt: 'Ativo' };
  if (d.banido) return { ok: false, txt: 'Banido' };
  if (d.suspenso_ate && new Date(d.suspenso_ate) > new Date()) return { ok: false, txt: 'Suspenso até ' + new Date(d.suspenso_ate).toLocaleDateString('pt-BR') };
  return { ok: true, txt: 'Ativo' };
}

// ---------------- VAGAS ----------------
async function vagas(root, ctx) {
  const { ui, rpc, perfil } = ctx;
  const sit = situacao(perfil.dados);
  if (!sit.ok) {
    root.innerHTML = ui.empty(`<h3>Conta ${ui.esc(sit.txt.toLowerCase())}</h3><span>Uma falta foi confirmada. Durante a suspensão você não vê vagas nem se candidata. Dúvidas: fale com o freelaSinop pelo WhatsApp.</span>`);
    return;
  }
  const dias = ui.proximosDias(14);
  const ocup = new Set((await rpc('dias_ocupados') || []).map(d => String(d).slice(0, 10)));
  if (!S.sel) S.sel = new Set(dias.slice(0, 3));
  for (const d of [...S.sel]) if (!dias.includes(d) || ocup.has(d)) S.sel.delete(d);
  const livres = [...S.sel];
  let lista = livres.length ? (await rpc('vagas_disponiveis', { p_dias: livres }) || []) : [];
  lista = lista.filter(v => !S.skip.has(v.id))
    .sort((a, b) => cnt(b) - cnt(a) || Number(b.valor_diaria) - Number(a.valor_diaria));
  function cnt(v) { return (v.dias || []).filter(d => S.sel.has(String(d).slice(0, 10))).length; }

  const diasHtml = `<h2>Quais dias você pode trabalhar?</h2><div class="days" role="group" aria-label="Dias disponíveis">${dias.map(d => {
    const o = ocup.has(d), on = S.sel.has(d);
    return `<button type="button" class="day ${on ? 'on' : ''}" data-day="${d}" ${o ? 'disabled' : ''} aria-pressed="${on}"><small>${ui.esc(ui.wd(d))}</small><b>${ui.esc(ui.dm(d))}</b>${o ? '<i>ocupado</i>' : ''}</button>`;
  }).join('')}</div>`;

  let corpo;
  if (!S.sel.size) corpo = ui.empty('<b>Marque os dias em que você está livre</b><span>As vagas desses dias aparecem aqui.</span>');
  else if (!lista.length) corpo = ui.empty(`<b>Nenhuma vaga para os dias marcados</b><span>Marque outros dias${S.skip.size ? ' ou reveja as que você pulou' : ''}. Novas vagas entram todo dia.</span>${S.skip.size ? '<button class="btn ghost" type="button" id="unskip">Rever vagas puladas</button>' : ''}`);
  else corpo = `<p class="mut" style="margin:10px 0 0">${lista.length} vaga(s) · arraste para a direita para se candidatar</p>
    <div class="deck" id="deck">${lista.slice(0, 2).reverse().map((v, i, arr) => card(v, i === arr.length - 1 ? 'top' : 'back', ui)).join('')}</div>
    <div class="acts"><button class="ra" type="button" id="bNo" aria-label="Pular vaga">${IX}</button><button class="ra yes" type="button" id="bYes" aria-label="Quero essa vaga">${IOK}</button></div>`;
  root.innerHTML = diasHtml + corpo;

  root.querySelectorAll('[data-day]').forEach(b => b.addEventListener('click', () => {
    const d = b.dataset.day; S.sel.has(d) ? S.sel.delete(d) : S.sel.add(d); vagas(root, ctx).catch(e => ui.toast(e.message));
  }));
  const un = root.querySelector('#unskip'); if (un) un.addEventListener('click', () => { S.skip.clear(); vagas(root, ctx); });
  if (!lista.length) { S.decide = null; return; }

  const decide = async yes => {
    const top = root.querySelector('.vc.top'); if (!top || top.dataset.busy) return;
    const v = lista.find(x => x.id === top.dataset.id); if (!v) return;
    top.dataset.busy = '1';
    if (yes) {
      const escolhidos = (v.dias || []).map(d => String(d).slice(0, 10)).filter(d => S.sel.has(d) && !ocup.has(d));
      try { await rpc('candidatar', { p_vaga: v.id, p_dias: escolhidos }); }
      catch (e) { delete top.dataset.busy; top.style.transform = ''; ui.toast(e.message); return; }
    }
    top.style.transform = `translateX(${yes ? 640 : -640}px) rotate(${yes ? 28 : -28}deg)`;
    top.style.setProperty(yes ? '--y' : '--n', 1);
    if (!yes) S.skip.add(v.id);
    if (yes) ui.toast(`Candidatura enviada. ${v.contratante_nome} foi avisado(a).`);
    setTimeout(() => vagas(root, ctx).catch(e => ui.toast(e.message)), 240);
  };
  S.decide = decide;
  root.querySelector('#bYes').addEventListener('click', () => decide(true));
  root.querySelector('#bNo').addEventListener('click', () => decide(false));
  bindSwipe(root.querySelector('.vc.top'), decide);
  if (!S.keyBound) {
    S.keyBound = true;
    document.addEventListener('keydown', e => {
      if (!S.decide || !location.hash.startsWith('#t/vagas') || !document.getElementById('modal').hidden) return;
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) return;
      if (e.key === 'ArrowRight') S.decide(true);
      if (e.key === 'ArrowLeft') S.decide(false);
    });
  }
}

function card(v, cls, ui) {
  const conf = Number(v.confirmados || 0), qtd = Number(v.qtd || 1);
  return `<article class="vc ${cls}" data-id="${ui.esc(v.id)}" aria-label="${ui.esc(v.funcao)}">
    <span class="kick">Vaga freela</span>
    <div class="vtop"><div class="logo">${ui.esc(ui.ini(v.contratante_nome))}</div><div><b>${ui.esc(v.contratante_nome)}</b>
      ${v.contratante_pf ? '<span class="pf">Pessoa física · CPF verificado</span>' : ''}
      ${v.contratante_plano ? '<span class="selo">Contratante Plano · contrata com frequência</span>' : ''}
      <span class="mut">${ui.stars(v.contratante_nota)} ${Number(v.contratante_nota || 5).toFixed(1)} · ${Number(v.contratante_n || 0)} avaliação(ões)</span></div></div>
    <h3>${ui.esc(v.funcao)}</h3>
    <div class="price">${ui.brl(v.valor_diaria)}<small>por dia</small></div>
    ${ui.daysChips(v.dias, S.sel)}
    <dl class="kv"><dt>Horário</dt><dd>${ui.esc(ui.hora(v.hora_inicio))} às ${ui.esc(ui.hora(v.hora_fim))}</dd><dt>Local</dt><dd>${ui.esc(v.bairro || '')}</dd>
      <dt>Pagamento</dt><dd>${ui.esc(v.pagamento || 'A combinar')}</dd><dt>Vagas</dt><dd>${qtd} pessoa(s)${conf ? ` · ${conf} confirmada(s)` : ''}</dd></dl>
    ${(v.extras || []).length ? `<div class="chips">${v.extras.map(e => `<span class="chip soft">${ui.esc(e)}</span>`).join('')}</div>` : ''}
    <p class="info">${ui.esc(v.info || '')}</p>
    <span class="stamp s-yes">QUERO</span><span class="stamp s-no">PULAR</span></article>`;
}

function bindSwipe(top, decide) {
  if (!top) return; let x0 = null, dx = 0;
  top.addEventListener('pointerdown', e => { if (e.button > 0) return; x0 = e.clientX; dx = 0; top.setPointerCapture(e.pointerId); top.style.transition = 'none'; });
  top.addEventListener('pointermove', e => {
    if (x0 === null) return; dx = e.clientX - x0;
    top.style.transform = `translateX(${dx}px) rotate(${dx / 18}deg)`;
    top.style.setProperty('--y', Math.max(0, Math.min(1, dx / 110)));
    top.style.setProperty('--n', Math.max(0, Math.min(1, -dx / 110)));
  });
  const end = () => {
    if (x0 === null) return; x0 = null; top.style.transition = '';
    if (dx > 110) decide(true); else if (dx < -110) decide(false);
    else { top.style.transform = ''; top.style.setProperty('--y', 0); top.style.setProperty('--n', 0); }
  };
  top.addEventListener('pointerup', end); top.addEventListener('pointercancel', end);
}

// ---------------- MINHAS DIÁRIAS ----------------
const precisaAcao = a => a.status === 'liberada' || (a.status === 'falta' && !a.disputa_status) || (a.status === 'concluida' && !a.aval_trab) || (a.status === 'confirmada' && !a.checkin_em);

async function minhas(root, ctx) {
  const { ui, rpc } = ctx;
  const L = (await rpc('minhas_candidaturas') || []).slice()
    .sort((x, y) => (precisaAcao(y) - precisaAcao(x)) || ((ORD[x.status] ?? 9) - (ORD[y.status] ?? 9)) || String((y.dias || [])[0]).localeCompare(String((x.dias || [])[0])));
  if (!L.length) { root.innerHTML = ui.empty('<b>Você ainda não se candidatou</b><span>Vá em Vagas, marque seus dias livres e deslize para a direita.</span><a class="btn" href="#t/vagas">Ver vagas</a>'); return; }
  root.innerHTML = '<h2>Minhas diárias</h2>' + L.map(a => item(a, ui)).join('');
  root.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => {
    const a = L.find(x => x.id === b.dataset.id); if (a) ACT[b.dataset.act](a, b, root, ctx);
  }));
}

function item(a, ui) {
  const v = a.vaga || {}, st = a.status; let act = '';
  const wa = a.contratante_whatsapp ? `<a class="btn wa" href="${ui.esc(ui.waLink(a.contratante_whatsapp, `Olá! Sou do freelaSinop, sobre a vaga de ${v.funcao || ''}.`))}" target="_blank" rel="noopener">Chamar no WhatsApp</a>` : '';
  if (st === 'enviada') act = `<p class="note">O contratante recebeu seu perfil (sem CPF e sem endereço). Se ele liberar seu contato, a diária aparece aqui para você confirmar.</p><button class="btn ghost" type="button" data-act="cancelar" data-id="${ui.esc(a.id)}">Cancelar candidatura</button>`;
  if (st === 'liberada') act = `<p class="note">O contratante quer você e vai chamar no WhatsApp. Confirme em até 12 h.${a.contratante_whatsapp ? ` WhatsApp: <b>${ui.esc(ui.fmtWa(a.contratante_whatsapp))}</b>` : ''}</p><div class="brow"><button class="btn" type="button" data-act="confirmar" data-id="${ui.esc(a.id)}">Confirmo presença</button><button class="btn ghost" type="button" data-act="desistir" data-id="${ui.esc(a.id)}">Não posso mais</button></div>${wa}`;
  if (st === 'confirmada') act = (a.checkin_em
    ? `<p class="note">Check-in feito em <b>${ui.esc(ui.dataHora(a.checkin_em))}</b>${a.checkin_dist_m != null ? `, a ${Number(a.checkin_dist_m)} m do local` : ''}. Aguardando o contratante registrar a presença.</p>`
    : `<p class="note">Local: ${ui.esc(v.endereco || '')}${v.bairro ? ' – ' + ui.esc(v.bairro) : ''}. No dia, faça o check-in ao chegar: é a sua prova de presença.</p><button class="btn dark" type="button" data-act="checkin" data-id="${ui.esc(a.id)}">Fazer check-in no local</button>`) + wa;
  if (st === 'concluida') act = a.aval_trab ? '<p class="mut">Você já avaliou este contratante.</p>' : `<button class="btn" type="button" data-act="avaliar" data-id="${ui.esc(a.id)}">Avaliar contratante</button>`;
  if (st === 'falta') act = a.disputa_status
    ? '<p class="note">Sua contestação está em análise pela moderação.</p>'
    : `<p class="note warn">O contratante registrou falta. Se você foi, conteste em até 48 h com provas. Sem contestação, vira ocorrência na sua conta.</p><button class="btn" type="button" data-act="contestar" data-id="${ui.esc(a.id)}">Contestar falta</button>`;
  if (st === 'contestada') act = '<p class="note">A moderação analisa em até 72 h. Nenhuma punição até a decisão.</p>';
  return `<div class="item"><div class="ih"><b>${ui.esc(v.funcao || 'Vaga')}</b><span class="tag t-${ui.esc(st)}">${ui.esc(ST[st] || st)}</span></div>
    <div class="mut">${ui.esc(a.contratante_nome || '')} · ${ui.brl(v.valor_diaria)}/dia · ${ui.esc(ui.hora(v.hora_inicio))}–${ui.esc(ui.hora(v.hora_fim))}</div>
    ${ui.daysChips(a.dias)}${act}</div>`;
}

const ACT = {
  cancelar: (a, b, root, ctx) => ctx.ui.busy(b, async () => {
    if (!await ctx.ui.confirmar('Cancelar candidatura?', 'O contratante deixa de ver seu perfil nesta vaga.', 'Cancelar candidatura')) return;
    await ctx.rpc('cancelar_candidatura', { p_cand: a.id }); ctx.ui.toast('Candidatura cancelada.'); await minhas(root, ctx);
  }),
  confirmar: (a, b, root, ctx) => ctx.ui.busy(b, async () => {
    await ctx.rpc('confirmar_presenca', { p_cand: a.id }); ctx.ui.toast('Presença confirmada. O contratante foi avisado.'); await minhas(root, ctx);
  }),
  desistir: (a, b, root, ctx) => ctx.ui.busy(b, async () => {
    if (!await ctx.ui.confirmar('Não vai poder ir?', 'Tudo bem avisar agora: o contratante é avisado para chamar outra pessoa. Desistir depois de confirmar pode gerar falta.', 'Não posso mais')) return;
    await ctx.rpc('desistir', { p_cand: a.id }); ctx.ui.toast('Pronto. O contratante foi avisado.'); await minhas(root, ctx);
  }),
  avaliar: async (a, b, root, ctx) => {
    const r = await ctx.ui.rateModal({ alvo: 'contratante', nome: a.contratante_nome });
    if (!r) return;
    await ctx.ui.busy(b, async () => {
      await ctx.rpc('avaliar', { p_cand: a.id, p_estrelas: r.estrelas, p_motivos: r.motivos, p_comentario: r.comentario });
      ctx.ui.toast('Avaliação enviada. Ela aparece quando o contratante também avaliar, ou em 7 dias.'); await minhas(root, ctx);
    });
  },
  checkin: (a, b, root, ctx) => {
    const { ui } = ctx, v = a.vaga || {};
    const box = ui.openModal(`<h3>Check-in no local</h3><p class="note">Local da vaga: ${ui.esc(v.endereco || '')}${v.bairro ? ' – ' + ui.esc(v.bairro) : ''}</p>
      <p>O app registra o horário e a sua localização. Isso vale como prova de presença se houver disputa.</p>
      <label class="lbl">Foto no local (opcional, ajuda como prova)<input type="file" id="ckf" accept="image/*" capture="environment"></label>
      <p class="err" id="cke"></p>
      <div class="mact"><button class="btn ghost" data-close>Cancelar</button><button class="btn" id="ckok">Registrar check-in</button></div>`);
    const ok = box.querySelector('#ckok'), err = box.querySelector('#cke');
    const enviar = async (lat, lng) => {
      const f = box.querySelector('#ckf').files[0];
      const foto = f ? await upload('provas', f) : null;
      await ctx.rpc('fazer_checkin', { p_cand: a.id, p_lat: lat, p_lng: lng, p_foto: foto });
      ui.closeModal(); ui.toast('Check-in registrado.'); await minhas(root, ctx);
    };
    ok.addEventListener('click', () => {
      ok.disabled = true; err.textContent = 'Pegando sua localização…';
      if (!navigator.geolocation) { semLocal('Este aparelho não informa a localização.'); return; }
      navigator.geolocation.getCurrentPosition(
        p => ui.busy(ok, () => enviar(p.coords.latitude, p.coords.longitude)).then(() => { if (box.isConnected) err.textContent = ''; }),
        e => semLocal(e.code === 1 ? 'Você não permitiu a localização. Libere a localização do navegador para este site e tente de novo.' : 'Não foi possível pegar a localização.'),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
    });
    function semLocal(msg) {
      ok.disabled = false; err.textContent = msg + ' Você também pode registrar sem localização (a prova fica mais fraca: envie a foto).';
      if (!box.querySelector('#cksem')) {
        const s = document.createElement('button'); s.className = 'btn ghost'; s.id = 'cksem'; s.type = 'button'; s.textContent = 'Registrar sem localização';
        s.addEventListener('click', () => ui.busy(s, () => enviar(null, null)));
        box.querySelector('.mact').prepend(s);
      }
    }
  },
  contestar: (a, b, root, ctx) => {
    const { ui } = ctx;
    const box = ui.openModal(`<h3>Contestar falta</h3><p>${ui.esc(a.contratante_nome || 'O contratante')} registrou que você faltou em ${ui.esc((a.dias || []).map(ui.lbl).join(', '))}.</p>
      ${a.checkin_em ? `<p class="note">Seu check-in vai anexado: ${ui.esc(ui.dataHora(a.checkin_em))}${a.checkin_dist_m != null ? `, a ${Number(a.checkin_dist_m)} m do local` : ''}.</p>` : '<p class="note">Você não fez check-in. Envie outras provas: foto no local, conversa no WhatsApp, comprovante do PIX, testemunha.</p>'}
      <label class="lbl">O que aconteceu<textarea id="ctx" rows="3" maxlength="1500"></textarea></label>
      <label class="lbl">Provas (fotos, prints)<input type="file" id="ctf" multiple accept="image/*,.pdf"></label>
      <p class="err" id="cte"></p>
      <div class="mact"><button class="btn ghost" data-close>Cancelar</button><button class="btn" id="ctok">Enviar para análise</button></div>`);
    const ok = box.querySelector('#ctok');
    ok.addEventListener('click', () => {
      const t = box.querySelector('#ctx').value.trim(), fs = [...box.querySelector('#ctf').files], e = box.querySelector('#cte');
      if (t.length < 10) { e.textContent = 'Conte o que aconteceu (mínimo 10 caracteres).'; return; }
      if (!a.checkin_em && !fs.length) { e.textContent = 'Sem check-in, anexe pelo menos uma prova.'; return; }
      if (fs.length > 5) { e.textContent = 'Envie no máximo 5 arquivos.'; return; }
      ui.busy(ok, async () => {
        const paths = []; for (const f of fs) paths.push(await upload('provas', f));
        await ctx.rpc('contestar_falta', { p_cand: a.id, p_texto: t, p_arquivos: paths });
        ui.closeModal(); ui.toast('Contestação enviada. A moderação responde em até 72 h.'); await minhas(root, ctx);
      });
    });
  }
};

// ---------------- MEU CADASTRO ----------------
async function perfil(root, ctx) {
  const { ui, rpc } = ctx;
  const d = ctx.perfil.dados || {}, novo = !ctx.perfil.dados, sit = situacao(ctx.perfil.dados);
  let fotoNova = null;
  const foto = fotoUrl(d.foto_path);
  root.innerHTML = `${novo ? '<div class="note" style="margin-bottom:12px">Complete seu cadastro para ver as vagas. CPF e endereço nunca aparecem para quem contrata.</div>' : ''}
  <div class="phead"><span id="pv">${ui.avatar(d.nome || 'Você', foto, 72)}</span><div><h2>${ui.esc(d.nome || 'Meu cadastro')}</h2>
    ${novo ? '' : `<span class="mut">${ui.stars(d.nota)} ${Number(d.nota || 5).toFixed(1)} · ${ui.esc(sit.txt)}</span>`}</div></div>
  ${novo ? '' : `<div class="stats"><div class="stat"><b>${Number(d.presencas || 0)}</b><span>diárias</span></div><div class="stat"><b>${Number(d.faltas || 0)}</b><span>faltas</span></div><div class="stat"><b>${Number(d.strikes || 0)}</b><span>ocorrências</span></div><div class="stat"><b>${Number(d.n_avaliacoes || 0)}</b><span>avaliações</span></div></div>`}
  <form id="fTrab" class="form" novalidate>
    <label>Foto do rosto (obrigatória)<input type="file" id="tf" accept="image/*"></label>
    <label>Nome completo<input id="tn" value="${ui.esc(d.nome || '')}" autocomplete="name"></label>
    <div class="row2"><label>Data de nascimento<input id="tb" type="date" value="${ui.esc(String(d.nascimento || '').slice(0, 10))}"></label><label>Idade<input id="ta" value="${d.nascimento ? ui.idade(d.nascimento) + ' anos' : ''}" disabled></label></div>
    <div class="row2"><label>WhatsApp<input id="tw" value="${ui.esc(ui.fmtWa(d.whatsapp || ''))}" inputmode="tel" autocomplete="tel" placeholder="(66) 99999-9999"></label><label>CPF<input id="tc" value="${ui.esc(ui.fmtCpf(d.cpf || ''))}" inputmode="numeric" placeholder="000.000.000-00"></label></div>
    <div class="row2"><label>CEP<input id="tcep" value="${ui.esc(ui.fmtCep(d.cep || ''))}" inputmode="numeric" autocomplete="postal-code"></label><label>Cidade<input id="tcid" value="${ui.esc(d.cidade || 'Sinop-MT')}"></label></div>
    <div class="row3"><label>Rua<input id="tr" value="${ui.esc(d.rua || '')}" autocomplete="address-line1"></label><label>Nº<input id="tnum" value="${ui.esc(d.numero || '')}"></label></div>
    <div class="row2"><label>Bairro<input id="tbai" value="${ui.esc(d.bairro || '')}"></label><label>Complemento<input id="tcomp" value="${ui.esc(d.complemento || '')}"></label></div>
    <p class="mut small" style="margin:-4px 0 0">Quem contrata vê só seu primeiro nome, idade, bairro e a apresentação. Nome completo e WhatsApp só depois de liberar o contato. CPF e endereço nunca.</p>
    <label>Mini apresentação: onde você já trabalhou e o que sabe fazer<textarea id="tp" rows="5">${ui.esc(d.apresentacao || '')}</textarea><span class="mut small" id="tpc"></span></label>
    <label class="ck"><input type="checkbox" id="tl" ${d.lgpd_aceite_em ? 'checked' : ''}> <span>Li e aceito os <a href="/legal/termos.html" target="_blank" rel="noopener">termos de uso</a> e a <a href="/legal/privacidade.html" target="_blank" rel="noopener">política de privacidade</a> (LGPD).</span></label>
    <p class="err" id="terr"></p><button class="btn full" id="tsave">Salvar cadastro</button></form>`;

  const $ = s => root.querySelector(s);
  const upW = () => { const n = ui.words($('#tp').value); $('#tpc').textContent = n + ' de 200 palavras'; $('#tpc').className = 'small ' + (n > 200 ? 'warn' : 'mut'); };
  upW();
  $('#tp').addEventListener('input', upW);
  $('#fTrab').addEventListener('input', e => { if (e.target.getAttribute('aria-invalid') === 'true') e.target.setAttribute('aria-invalid', 'false'); });
  $('#tw').addEventListener('input', e => e.target.value = ui.fmtWa(e.target.value));
  $('#tc').addEventListener('input', e => e.target.value = ui.fmtCpf(e.target.value));
  $('#tcep').addEventListener('input', e => e.target.value = ui.fmtCep(e.target.value));
  $('#tb').addEventListener('input', e => { const a = ui.idade(e.target.value); $('#ta').value = a == null || isNaN(a) ? '' : a + ' anos'; });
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
    const id = ui.idade(g('tb')); if (!g('tb') || id == null || isNaN(id) || id < 18) { E.push('O cadastro é só para maiores de 18 anos.'); bad.add('tb'); }
    if (id > 100) { E.push('Confira a data de nascimento.'); bad.add('tb'); }
    if (!fotoNova && !d.foto_path) E.push('Envie uma foto do rosto.');
    const w = ui.digits(g('tw')); if (w.length !== 11 || w[2] !== '9') { E.push('WhatsApp inválido: use DDD + 9 dígitos.'); bad.add('tw'); }
    if (!ui.cpfOk(g('tc'))) { E.push('CPF inválido.'); bad.add('tc'); }
    ['tr', 'tnum', 'tbai', 'tcid'].forEach(i => { if (!g(i)) bad.add(i); });
    if (['tr', 'tnum', 'tbai', 'tcid'].some(i => bad.has(i))) E.push('Preencha o endereço (rua, número, bairro e cidade).');
    const nw = ui.words(g('tp')); if (nw < 10 || nw > 200) { E.push(`Apresentação: entre 10 e 200 palavras (agora: ${nw}).`); bad.add('tp'); }
    if (!$('#tl').checked) E.push('É preciso aceitar os termos e a política de privacidade.');
    root.querySelectorAll('#fTrab input,#fTrab textarea').forEach(i => i.setAttribute('aria-invalid', bad.has(i.id)));
    if (E.length) { $('#terr').innerHTML = E.map(ui.esc).join('<br>'); return; }
    $('#terr').textContent = '';
    ui.busy($('#tsave'), async () => {
      const foto_path = fotoNova ? await upload('fotos', fotoNova) : d.foto_path;
      await rpc('salvar_trabalhador', { p: {
        nome: g('tn'), nascimento: g('tb'), foto_path, whatsapp: w, cpf: ui.digits(g('tc')), cep: ui.digits(g('tcep')),
        rua: g('tr'), numero: g('tnum'), complemento: g('tcomp'), bairro: g('tbai'), cidade: g('tcid'),
        apresentacao: g('tp'), lgpd_aceite: true, lgpd_aceite_em: d.lgpd_aceite_em || new Date().toISOString()
      } });
      ui.toast(novo ? 'Cadastro feito! Agora escolha seus dias e veja as vagas.' : 'Cadastro salvo.');
      if (novo) { await ctx.refresh(); ctx.go('#t/vagas'); } else await ctx.refresh();
    });
  });
}
