// freelaSinop – painel do profissional com negócio próprio na vitrine (cadastro até 10/01/2027: 3 meses grátis; depois R$ 5/mês)
import { fotoUrl, upload } from './sb.js';
import { minhaPosicao } from './mapa.js';
import { blocoConta, ligarConta, blocoPerfis, ligarPerfis } from './conta.js';
import { faixaCadastro, CADASTRO, precoVitrine } from './escolha.js';

export const abas = [['perfil', 'Meu anúncio'], ['horarios', 'Horários livres'], ['avaliacoes', 'Avaliações'], ['assinatura', 'Assinatura']];

export const BAIRROS = ['Centro', 'Jardim Botânico', 'Jardim Imperial', 'Jardim Maringá', 'Jardim Paraíso', 'Jardim das Palmeiras',
  'Jardim Primaveras', 'Jardim Itália', 'Jardim Jacarandás', 'Residencial Florença', 'Aquarela das Artes', 'Setor Industrial'];

let servicosCache = null;
async function servicos(ctx) {
  if (!servicosCache) servicosCache = (await ctx.rpc('servicos_lista')) || [];
  return servicosCache;
}
const linkPublico = slug => location.origin + '/p/' + encodeURIComponent(slug);

export async function render(rota, root, ctx) {
  const u = ctx.ui;
  root.innerHTML = u.spinner();
  let a, sv;
  try { [a, sv] = await Promise.all([ctx.rpc('meu_anuncio'), servicos(ctx)]); }
  catch (e) { root.innerHTML = `<p class="err">${u.esc(e.message)}</p>`; return; }
  if (!a || !a.existe || rota === 'perfil') await vAnuncio(root, ctx, a || {}, sv);
  else if (rota === 'horarios') await vHorarios(root, ctx, a, sv);
  else if (rota === 'avaliacoes') await vAvaliacoes(root, ctx, a, sv);
  else if (rota === 'assinatura') {
    let cfg = {};
    try { cfg = await fetch('/api/config').then(r => r.json()); } catch (e) { /* sem config: só PIX */ }
    await vAssinatura(root, ctx, a, !!cfg.pagamentoAuto, cfg.mpPublicKey || '');
  } else await vAnuncio(root, ctx, a, sv);
  // topo do modo Vitrine: o que é
  if (!root.querySelector('.vitrine-intro')) root.insertAdjacentHTML('afterbegin', `<div class="vitrine-intro"><h2>Vitrine de profissionais</h2>
    <p>Um espaço para quem tem negócio próprio em Sinop e região: eletricista, diarista, jardineiro, personal e outros. Quem precisa de um serviço encontra você na <a href="/profissionais">vitrine</a>, vê suas avaliações e chama direto no WhatsApp.</p></div>`);
}

/* ---------------- Situação do anúncio (topo) ---------------- */
function situacao(u, a) {
  if (!a.existe) return '';
  const pago = a.pago_ate ? u.esc(new Date(a.pago_ate + 'T12:00:00').toLocaleDateString('pt-BR')) : '';
  let txt, cls = 'pbar';
  if (a.moderacao === 'analise' && a.status === 'ativo') txt = `<b>Anúncio em análise pela moderação</b><span>Ele tem palavras que precisam ser conferidas e fica fora da vitrine até ser liberado (normalmente em até 24 h). Se quiser, ajuste o texto.</span>`;
  else if (a.moderacao === 'oculta' && a.status === 'ativo') txt = `<b>Anúncio oculto pela moderação</b><span>${a.moderacao_motivo ? 'Motivo: ' + u.esc(a.moderacao_motivo) + '. ' : ''}Ele não aparece para os clientes. Dúvidas: fale com o freelaSinop.</span>`;
  else if (a.status === 'suspenso' || a.status === 'banido') txt = `<b>Anúncio ${a.status === 'banido' ? 'banido' : 'suspenso'} pela moderação</b><span>Ele não aparece para os clientes. Dúvidas: fale com o freelaSinop.</span>`;
  else if (a.status === 'pausado') txt = `<b>Anúncio pausado</b><span>Você escondeu o anúncio. Toque em "Reativar" quando quiser voltar.</span>`;
  else if (a.visivel) {
    const dias = Math.round((new Date(a.pago_ate + 'T12:00:00') - new Date(u.hoje() + 'T12:00:00')) / 864e5);
    const vence = !a.renovar && dias <= 5;
    cls = vence ? 'pbar' : 'pbar on';
    txt = `<b>${vence ? (dias < 0 ? 'Pagamento atrasado: o anúncio sai do ar em breve' : dias === 0 ? 'Seu anúncio vence hoje' : `Seu anúncio vence em ${dias} dia(s)`) : 'Seu anúncio está no ar'}</b><span>${a.plano === 'fundador' ? 'Fundador: grátis' : 'Pago'} até ${pago}${a.renovar ? ' · renova sozinho no cartão' : ''}</span>`;
    if (vence) return `<div class="${cls}"><div>${txt}</div><button class="btn" data-act="go" data-h="#p/assinatura">Renovar</button></div>`;
  }
  else txt = `<b>Anúncio fora do ar</b><span>${a.pago_ate ? 'O período pago acabou em ' + pago + '.' : 'Falta ativar a assinatura.'} Assine para voltar a aparecer.</span>`;
  const btn = a.moderacao && a.moderacao !== 'ok' && a.status === 'ativo' ? '' : a.status === 'pausado' ? `<button class="btn" data-act="reativar">Reativar</button>`
    : !a.visivel && a.status === 'ativo' ? `<button class="btn" data-act="go" data-h="#p/assinatura">Assinar</button>`
    : a.visivel ? `<a class="btn ghost" href="${u.esc(linkPublico(a.slug))}" target="_blank" rel="noopener">Ver como cliente</a>` : '';
  return `<div class="${cls}"><div>${txt}</div>${btn}</div>`;
}

async function acoesComuns(e, ctx, root) {
  const t = e.target.closest('[data-act]'); if (!t) return false;
  const u = ctx.ui;
  if (t.dataset.act === 'go') { ctx.go(t.dataset.h); return true; }
  if (t.dataset.act === 'reativar') { await u.busy(t, async () => { await ctx.rpc('pausar_anuncio', { p_pausar: false }); u.toast('Anúncio no ar de novo.'); ctx.refresh(); }); return true; }
  if (t.dataset.act === 'pausar') {
    if (!await u.confirmar('Pausar o anúncio?', 'Ele some da lista até você reativar. A assinatura continua contando.', 'Pausar')) return true;
    await u.busy(t, async () => { await ctx.rpc('pausar_anuncio', { p_pausar: true }); u.toast('Anúncio pausado.'); ctx.refresh(); }); return true;
  }
  if (t.dataset.act === 'copiar') {
    try { await navigator.clipboard.writeText(t.dataset.txt); u.toast('Link copiado.'); } catch { u.toast(t.dataset.txt); }
    return true;
  }
  return false;
}

/* ---------------- Meu anúncio (cadastro e edição) ---------------- */
function vAnuncio(root, ctx, a, sv) {
  const u = ctx.ui, novo = !a.existe;
  const sug = novo && a.sugestao ? a.sugestao : null;
  if (sug) a = { ...a, nome: sug.nome, whatsapp: sug.whatsapp, foto_path: sug.foto_path || null };
  else if (novo && !a.nome && ctx.user?.user_metadata?.nome) a = { ...a, nome: ctx.user.user_metadata.nome };
  const marcados = new Set(a.servicos || []);
  const grupos = [...new Set(sv.map(s => s.grupo))];
  let bairros = [...(a.bairros || [])];
  let fotos = [...(a.fotos || [])];
  let fotoNova = null, lat = a.lat ?? null, lng = a.lng ?? null;
  const exigeDoc = sv.filter(s => s.exige_doc);
  const docs = a.documentos || [];
  const docDe = id => docs.find(d => d.servico === id) || null;
  const docId = docs.find(d => d.servico == null) || null;

  root.innerHTML = `${situacao(u, a)}
  ${novo ? `<h1 class="cad-titulo">${u.esc(CADASTRO.profissional.titulo)}</h1>${faixaCadastro('profissional', '#escolher')}<div class="note" style="margin-bottom:12px"><b>Anuncie seu trabalho para quem procura em Sinop.</b> ${u.esc(precoVitrine())} Clientes chamam você direto no WhatsApp e só quem chamou pelo app pode avaliar.${a.promo_ate ? ' Quem entra no lançamento ganha o selo ⭐ Fundador.' : ''}</div>` : `
  <div class="note" style="margin-bottom:12px">Seu link: <b>${u.esc(linkPublico(a.slug))}</b>
   <div class="brow" style="margin-top:8px"><button class="btn ghost" data-act="copiar" data-txt="${u.esc(linkPublico(a.slug))}">Copiar link</button>
   <a class="btn wa" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent('Veja meu trabalho e minhas avaliações no freelaSinop: ' + linkPublico(a.slug))}">Divulgar no WhatsApp</a></div></div>`}
  <h2>${novo ? 'Criar meu anúncio' : 'Meu anúncio'}</h2>${novo ? '' : u.selosPerfil(ctx.perfil)}
  <form class="form" novalidate data-f>
    <div class="phead"><span data-pv>${u.avatar(a.nome || 'Você', fotoUrl(a.foto_path), 72)}</span>
      <label class="lbl" style="flex:1">Sua foto ou logo (recomendada: anúncio com foto recebe mais clientes)<input type="file" accept="image/*" data-foto></label></div>
    <label>Nome que aparece no anúncio<input name="nome" maxlength="60" value="${u.esc(a.nome || '')}" autocomplete="name" placeholder="Ex.: Carlos Souza ou Elétrica Souza"></label>
    <div class="row2"><label>WhatsApp<input name="whatsapp" inputmode="tel" autocomplete="tel" value="${u.esc(a.whatsapp ? u.fmtWa(a.whatsapp) : '')}" placeholder="(66) 99999-9999"></label>
    <label>CPF ou CNPJ<input name="documento" inputmode="numeric" ${a.verificado ? 'disabled' : ''} value="${a.existe ? '•••' + u.esc(a.documento_final || '') : sug && sug.documento ? u.esc(String(sug.documento).length === 11 ? u.fmtCpf(sug.documento) : (u.fmtCnpj ? u.fmtCnpj(sug.documento) : sug.documento)) : ''}" placeholder="Não aparece no anúncio"></label></div>
    ${sug ? `<p class="mut small" style="margin:-6px 0 0">Trouxemos nome, WhatsApp, documento${sug.foto_path ? ' e foto' : ''} do seu cadastro. Confira e mude o que quiser.</p>` : ''}
    ${a.existe ? '<p class="mut small" style="margin:-6px 0 0">Para manter o CPF/CNPJ atual, deixe como está.</p>' : ''}
    <fieldset><legend>Serviços que você faz (escolha até 3)</legend>
      ${grupos.map(g => `<p class="mut small" style="margin:8px 0 4px"><b>${u.esc(g)}</b></p><div class="chips">${sv.filter(s => s.grupo === g).map(s =>
        `<button type="button" class="chip pick${marcados.has(s.id) ? ' on' : ''}" data-sv="${u.esc(s.id)}" aria-pressed="${marcados.has(s.id)}">${u.esc(s.nome)}${s.exige_doc ? ' 📄' : ''}</button>`).join('')}</div>`).join('')}
      <div data-outro ${marcados.has('outros') ? '' : 'hidden'}>
        <label>Qual é o seu serviço?<input name="outro" maxlength="60" value="${u.esc(a.servico_outro || '')}" placeholder="Ex.: Afiação de facas e tesouras"></label>
        <p class="mut small" style="margin:-6px 0 0">${a.servico_outro && a.servico_outro_ok ? '✔ Liberado pela moderação.' : a.servico_outro ? '⏳ Aguardando a moderação liberar (até 72 h). Os outros serviços já aparecem.' : 'A moderação confere antes de aparecer no anúncio. Saúde, segurança armada, transporte de passageiros, empréstimos e atividades ilegais não são aceitos.'}</p>
      </div>
      <p class="mut small" style="margin:8px 0 0">📄 = precisa de documento conferido pela moderação para aparecer. Não achou o seu? Marque "Outro serviço (digite qual)".</p>
    </fieldset>
    <label>Sobre o seu trabalho<textarea name="descricao" rows="3" maxlength="300" placeholder="Ex.: Reboco, contrapiso, muro e pequenas reformas. 10 anos de experiência. Orçamento sem compromisso.">${u.esc(a.descricao || '')}</textarea><span class="mut small" data-cont></span></label>
    <fieldset><legend>Onde você atende</legend>
      <label class="ck"><input type="checkbox" name="toda" ${a.toda_sinop !== false ? 'checked' : ''}> <span>Toda Sinop</span></label>
      <div data-bairros ${a.toda_sinop !== false ? 'hidden' : ''}>
        <div class="copy"><input data-bin list="dl-bairros" placeholder="Digite um bairro e toque em Incluir"><button type="button" class="btn ghost" data-badd>Incluir</button></div>
        <datalist id="dl-bairros">${BAIRROS.map(b => `<option value="${u.esc(b)}">`).join('')}</datalist>
        <div class="chips" data-blist style="margin-top:6px"></div>
      </div>
      <div class="brow" style="margin-top:6px"><button type="button" class="btn ghost" data-geo>Usar minha localização como base</button></div>
      <p class="mut small" data-geotxt style="margin:4px 0 0">${lat != null ? 'Base marcada: clientes perto de você veem seu anúncio primeiro.' : 'Opcional: ajuda a mostrar seu anúncio primeiro para quem está perto.'}</p>
    </fieldset>
    <div class="row2"><label>Preço a partir de (R$, opcional)<input name="preco" type="number" min="1" step="any" inputmode="decimal" value="${a.preco_a_partir ?? ''}"></label><div></div></div>
    <label class="ck"><input type="checkbox" name="fds" ${a.fim_de_semana ? 'checked' : ''}> <span>Atendo no fim de semana</span></label>
    <label class="ck"><input type="checkbox" name="urg" ${a.urgencia ? 'checked' : ''}> <span>Atendo urgência (no mesmo dia)</span></label>
    <fieldset><legend>Fotos de trabalhos feitos (até 6)</legend>
      <div class="galeria" data-gal></div>
      <input type="file" accept="image/*" multiple data-fotos>
    </fieldset>
    ${novo ? `<label class="ck"><input type="checkbox" name="lgpd"> <span>Li e aceito os <a href="/legal/termos.html#profissionais" target="_blank" rel="noopener">termos de uso</a> (incluindo as regras de avaliação e a lista de serviços permitidos) e a <a href="/legal/privacidade.html" target="_blank" rel="noopener">política de privacidade</a>.</span></label>` : ''}
    <p class="err" data-err></p>
    <button class="btn full">${novo ? 'Criar anúncio' : 'Salvar alterações'}</button>
  </form>
  ${a.existe ? `
  <h2 style="margin-top:22px">Selos e documentos</h2>
  <div class="item"><b>🪪 Identidade verificada</b>
    ${a.verificado ? '<p class="mut small">Selo ativo no seu anúncio.</p>' : docId && docId.status === 'pendente' ? '<p class="mut small">Documento em análise (até 72 h).</p>'
      : `<p class="mut small">Envie foto do documento com foto (RG ou CNH)${docId && docId.status === 'recusado' ? ` – o anterior foi recusado${docId.obs ? ': ' + u.esc(docId.obs) : ''}` : ''}. Ele não aparece para ninguém, só para a moderação.</p>
      <div class="copy"><input type="file" accept="image/*,.pdf" multiple data-docf="__id"><button type="button" class="btn ghost" data-doc="__id">Enviar</button></div>`}</div>
  ${exigeDoc.filter(s => marcados.has(s.id)).map(s => { const d = docDe(s.id); return `<div class="item"><b>📄 ${u.esc(s.nome)}</b>
    ${d && d.status === 'aprovado' ? '<p class="mut small">Documento aprovado: este serviço aparece no seu anúncio.</p>' : d && d.status === 'pendente' ? '<p class="mut small">Documento em análise (até 72 h). Até lá, este serviço não aparece.</p>'
      : `<p class="mut small">Para aparecer em ${u.esc(s.nome)}, envie: ${u.esc(s.doc_desc || 'documento')}.${d && d.status === 'recusado' ? ` O anterior foi recusado${d.obs ? ': ' + u.esc(d.obs) : ''}.` : ''}</p>
      <div class="copy"><input type="file" accept="image/*,.pdf" multiple data-docf="${u.esc(s.id)}"><button type="button" class="btn ghost" data-doc="${u.esc(s.id)}">Enviar</button></div>`}</div>`; }).join('')}
  <div class="brow" style="margin-top:12px">${a.status === 'ativo' ? '<button class="btn ghost" data-act="pausar">Pausar anúncio</button>' : ''}</div>` : ''}`;

  if (a.existe) { root.insertAdjacentHTML('beforeend', blocoPerfis(ctx.perfil) + blocoConta()); ligarPerfis(root, ctx); ligarConta(root); }
  const f = root.querySelector('[data-f]');
  const cont = () => { root.querySelector('[data-cont]').textContent = `${f.descricao.value.length}/300`; };
  cont(); f.descricao.oninput = cont;
  const desBairros = () => {
    root.querySelector('[data-blist]').innerHTML = bairros.map((b, i) => `<button type="button" class="chip" data-brm="${i}" aria-label="Tirar ${u.esc(b)}">${u.esc(b)} ✕</button>`).join('');
  };
  const desFotos = () => {
    root.querySelector('[data-gal]').innerHTML = fotos.map((p, i) => `<div class="gf"><img src="${u.esc(typeof p === 'string' ? fotoUrl(p) : URL.createObjectURL(p))}" alt="Foto de trabalho ${i + 1}"><button type="button" data-frm="${i}" aria-label="Tirar foto ${i + 1}">✕</button></div>`).join('');
    root.querySelector('[data-fotos]').disabled = fotos.length >= 6;
  };
  desBairros(); desFotos();
  f.toda.onchange = () => { root.querySelector('[data-bairros]').hidden = f.toda.checked; };
  root.querySelector('[data-foto]').onchange = e => {
    fotoNova = e.target.files[0] || null;
    if (fotoNova) root.querySelector('[data-pv]').innerHTML = u.avatar(f.nome.value || 'Você', URL.createObjectURL(fotoNova), 72);
  };
  root.querySelector('[data-fotos]').onchange = e => {
    const novas = [...e.target.files].filter(x => /^image\//.test(x.type));
    if (fotos.length + novas.length > 6) u.toast('Máximo de 6 fotos.');
    fotos = fotos.concat(novas).slice(0, 6); e.target.value = ''; desFotos();
  };
  const addBairro = () => {
    const inp = root.querySelector('[data-bin]'), v = inp.value.trim();
    if (v && !bairros.some(b => b.toLowerCase() === v.toLowerCase())) bairros.push(v.slice(0, 50));
    inp.value = ''; desBairros();
  };
  root.querySelector('[data-bin]').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addBairro(); } });

  root.onclick = async e => {
    if (await acoesComuns(e, ctx, root)) return;
    const b = e.target.closest('[data-sv]');
    if (b) {
      const id = b.dataset.sv;
      if (marcados.has(id)) marcados.delete(id);
      else if (marcados.size >= 3) { u.toast('Escolha no máximo 3 serviços.'); return; }
      else marcados.add(id);
      b.classList.toggle('on', marcados.has(id)); b.setAttribute('aria-pressed', marcados.has(id));
      if (id === 'outros') { root.querySelector('[data-outro]').hidden = !marcados.has('outros'); if (marcados.has('outros')) f.outro.focus(); }
      return;
    }
    if (e.target.closest('[data-badd]')) return addBairro();
    const rm = e.target.closest('[data-brm]'); if (rm) { bairros.splice(+rm.dataset.brm, 1); return desBairros(); }
    const fr = e.target.closest('[data-frm]'); if (fr) { fotos.splice(+fr.dataset.frm, 1); return desFotos(); }
    if (e.target.closest('[data-geo]')) {
      const tx = root.querySelector('[data-geotxt]'); tx.textContent = 'Buscando sua localização…';
      minhaPosicao().then(p => { lat = p.lat; lng = p.lng; tx.textContent = 'Base marcada. Salve o anúncio para valer.'; }).catch(er => { tx.textContent = er.message; });
      return;
    }
    const dd = e.target.closest('[data-doc]');
    if (dd) {
      const sid = dd.dataset.doc, inp = root.querySelector(`[data-docf="${CSS.escape(sid)}"]`), fs = [...(inp.files || [])];
      if (!fs.length) { u.toast('Escolha o arquivo do documento.'); return; }
      if (fs.length > 5) { u.toast('Envie no máximo 5 arquivos.'); return; }
      return u.busy(dd, async () => {
        const paths = []; for (const x of fs) paths.push(await upload('provas', x));
        await ctx.rpc('enviar_documento_prof', { p_servico: sid === '__id' ? null : sid, p_arquivos: paths });
        u.toast('Documento enviado. A moderação confere em até 72 h.'); ctx.refresh();
      });
    }
  };

  f.onsubmit = async e => {
    e.preventDefault();
    const err = f.querySelector('[data-err]'), E = [];
    const zap = u.digits(f.whatsapp.value), docTxt = f.documento.value, doc = u.digits(docTxt);
    const manterDoc = a.existe && (docTxt.startsWith('•') || a.verificado);
    if (f.nome.value.trim().length < 3) E.push('Informe seu nome.');
    if (!/^[1-9]{2}9\d{8}$/.test(zap)) E.push('WhatsApp inválido: use DDD + 9 dígitos.');
    if (!manterDoc && !(u.cpfOk(doc) || u.cnpjOk(doc))) E.push('CPF ou CNPJ inválido.');
    if (!marcados.size) E.push('Escolha pelo menos 1 serviço.');
    if (marcados.has('outros') && f.outro.value.trim().length < 3) E.push('Digite qual é o outro serviço.');
    if (!f.toda.checked && !bairros.length) E.push('Inclua os bairros que você atende ou marque "Toda Sinop".');
    if (novo && !f.lgpd.checked) E.push('É preciso aceitar os termos de uso e a política de privacidade.');
    if (E.length) { err.innerHTML = E.map(u.esc).join('<br>'); return; }
    err.textContent = '';
    const btn = f.querySelector('button:not([type=button])');
    await u.busy(btn, async () => {
      try {
        const foto_path = fotoNova ? await upload('fotos', fotoNova) : a.foto_path;
        const fotosPaths = [];
        for (const x of fotos) fotosPaths.push(typeof x === 'string' ? x : await upload('fotos', x));
        const r = await ctx.rpc('salvar_profissional', { p: {
          nome: f.nome.value.trim(), foto_path, whatsapp: zap, documento: manterDoc ? '__manter__' : doc,
          servicos: [...marcados], servico_outro: marcados.has('outros') ? f.outro.value.trim() : null, descricao: f.descricao.value.trim(), toda_sinop: f.toda.checked, bairros,
          lat, lng, preco_a_partir: f.preco.value ? Number(f.preco.value) : null, fotos: fotosPaths,
          fim_de_semana: f.fds.checked, urgencia: f.urg.checked, lgpd: novo ? f.lgpd.checked : undefined } });
        if (novo) {
          u.toast(r.fundador ? 'Anúncio no ar! Você é Fundador: 3 meses grátis.' : 'Anúncio criado. Falta ativar a assinatura.');
          await ctx.refresh(); ctx.go(r.fundador ? '#p/avaliacoes' : '#p/assinatura');
        } else { u.toast('Anúncio salvo.'); ctx.refresh(); }
      } catch (er) { err.textContent = er.message; }
    });
  };
}

/* ---------------- Horários livres ---------------- */
async function vHorarios(root, ctx, a, sv) {
  const u = ctx.ui;
  let lista = [];
  try { lista = (await ctx.rpc('meus_horarios')) || []; } catch (e) { u.toast(e.message); }
  const meus = (a.servicos_ok || []).map(id => sv.find(s => s.id === id)).filter(Boolean);
  const dias = u.proximosDias(15, false);
  const hm = ts => new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const dia = ts => { const d = new Date(ts); return d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }).replace('.', ''); };
  const textoZap = h => `Tenho horário livre ${dia(h.inicio)} das ${hm(h.inicio)} às ${hm(h.fim)} para ${u.nomeServico(sv, h.servico)}${h.valor_hora ? ` (${u.brl(h.valor_hora)}/hora)` : ''}. Chame pelo freelaSinop: ${linkPublico(a.slug)}`;
  const abertos = lista.filter(h => h.status === 'aberto' && new Date(h.fim) > new Date());
  root.innerHTML = `${situacao(u, a)}
  <h2>Horários livres</h2>
  <p class="mut">Um cliente desmarcou ou o serviço acabou antes? Divulgue o horário vago: ele aparece em destaque para quem procura, com o botão "Quero esse horário".</p>
  ${!a.visivel ? '<p class="note warn">Seu anúncio precisa estar no ar para divulgar horários.</p>' : !meus.length ? '<p class="note warn">Nenhum serviço do seu anúncio está liberado ainda.</p>' : `
  <form class="form" novalidate data-f>
    <label>Serviço<select name="sv">${meus.map(s => `<option value="${u.esc(s.id)}">${u.esc(s.nome)}</option>`).join('')}</select></label>
    <label>Dia<select name="dia">${dias.map((d, i) => `<option value="${d}">${i === 0 ? 'Hoje' : i === 1 ? 'Amanhã' : u.esc(u.lbl(d))}</option>`).join('')}</select></label>
    <div class="row2"><label>Das<input name="ini" type="time" required></label><label>Até<input name="fim" type="time" required></label></div>
    <div class="row2"><label>Valor por hora (R$, opcional)<input name="vh" type="number" min="1" step="any" inputmode="decimal"></label><div></div></div>
    <label>Observação (opcional)<input name="obs" maxlength="200" placeholder="Ex.: atendo na academia do bairro ou a domicílio"></label>
    <p class="err" data-err></p>
    <button class="btn full">Divulgar horário</button>
  </form>`}
  <h2 style="margin-top:20px">Divulgados</h2>
  ${abertos.length ? abertos.map(h => `<div class="item"><div class="ih"><b>${u.esc(dia(h.inicio))} · ${hm(h.inicio)}–${hm(h.fim)}</b><span class="tag acc">Livre</span></div>
     <div class="mut">${u.esc(h.servico_nome)}${h.valor_hora ? ' · ' + u.brl(h.valor_hora) + '/hora' : ''}${h.obs ? ' · ' + u.esc(h.obs) : ''}</div>
     <div class="brow"><button class="btn dark" data-fechar="${u.esc(h.id)}" data-st="preenchido">Preenchido</button><button class="btn ghost" data-fechar="${u.esc(h.id)}" data-st="cancelado">Cancelar</button>
     <a class="btn wa" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(textoZap(h))}">Divulgar no WhatsApp</a></div></div>`).join('')
    : u.empty('Nenhum horário livre divulgado agora.')}`;
  const f = root.querySelector('[data-f]');
  if (f) f.onsubmit = e => {
    e.preventDefault();
    const err = f.querySelector('[data-err]');
    if (!f.ini.value || !f.fim.value) { err.textContent = 'Informe o horário.'; return; }
    if (f.fim.value <= f.ini.value) { err.textContent = 'O fim precisa ser depois do início.'; return; }
    u.busy(f.querySelector('button'), async () => {
      try {
        await ctx.rpc('publicar_horario', { p_servico: f.sv.value, p_data: f.dia.value, p_ini: f.ini.value, p_fim: f.fim.value,
          p_valor_hora: f.vh.value ? Number(f.vh.value) : null, p_obs: f.obs.value.trim() || null });
        u.toast('Horário divulgado.'); vHorarios(root, ctx, a, sv);
      } catch (er) { err.textContent = er.message; }
    });
  };
  root.onclick = async e => {
    if (await acoesComuns(e, ctx, root)) return;
    const b = e.target.closest('[data-fechar]'); if (!b) return;
    u.busy(b, async () => { await ctx.rpc('fechar_horario', { p_hor: b.dataset.fechar, p_status: b.dataset.st }); u.toast(b.dataset.st === 'preenchido' ? 'Ótimo! Horário preenchido.' : 'Horário cancelado.'); vHorarios(root, ctx, a, sv); });
  };
}

/* ---------------- Avaliações e reputação ---------------- */
const PONT = { no_horario: 'Chegou no horário', pouco: 'Atrasou pouco', muito: 'Atrasou muito', faltou: 'Não apareceu' };
async function vAvaliacoes(root, ctx, a, sv) {
  const u = ctx.ui, r = a.reputacao || {}, avs = a.avaliacoes || [];
  let convite = a.convite;
  if (!convite) { try { convite = await ctx.rpc('gerar_convite_prof'); } catch (e) { /* segue sem link */ } }
  const linkConv = convite ? location.origin + '/avaliar/' + convite : '';
  root.innerHTML = `${situacao(u, a)}
  <div class="stats">${st(u, r.n ? u.notaBr(r.ajustada) : '–', 'nota')}${st(u, r.n || 0, 'avaliações')}${st(u, r.pontual_pct != null ? r.pontual_pct + '%' : '–', 'pontual')}${st(u, a.contatos_30d || 0, 'contatos 30 dias')}</div>
  ${(r.selos || []).length ? `<div class="chips" style="margin-bottom:10px">${u.selosHtml(r.selos)}</div>` : ''}
  <div class="note"><b>Como subir sua nota:</b> chegue no horário combinado, cumpra o preço do orçamento e deixe o local limpo. Os selos ⏰ Pontual e 🏆 Destaque saem sozinhos quando os clientes confirmam isso. A nota é a média simples das avaliações e aparece junto com a quantidade de avaliações.</div>
  <h2 style="margin-top:18px">Peça avaliação aos seus clientes</h2>
  <p class="mut">Clientes que chamam você pelo botão do app podem avaliar 24 h depois. Para clientes antigos, mande este link (avaliação pelo link aparece como "indicada pelo profissional").</p>
  ${linkConv ? `<div class="brow"><button class="btn ghost" data-act="copiar" data-txt="${u.esc(linkConv)}">Copiar link</button>
   <a class="btn wa" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent('Olá! Pode avaliar o serviço que fiz para você? Leva 1 minuto: ' + linkConv)}">Pedir no WhatsApp</a></div>` : ''}
  <h2 style="margin-top:18px">Avaliações recebidas</h2>
  ${avs.length ? avs.map(v => `<div class="item"><div class="ih"><b>${u.esc(v.nome_cliente)}${v.origem === 'verificado' ? ' <span class="mut small">· cliente verificado</span>' : ' <span class="mut small">· indicado por você</span>'}</b><span>${u.stars(v.nota)} ${u.notaBr(v.nota)}</span></div>
    <div class="mut small">${u.esc(new Date(v.created_at).toLocaleDateString('pt-BR'))}${v.servico ? ' · ' + u.esc(u.nomeServico(sv, v.servico)) : ''} · ${u.esc(PONT[v.pontualidade] || '')}${v.contrataria === true ? ' · contrataria de novo' : v.contrataria === false ? ' · não contrataria de novo' : ''}${v.status === 'oculta' ? ' · <b>oculta pela moderação</b>' : ''}</div>
    ${v.comentario ? `<p style="margin:0">${u.esc(v.comentario)}</p>` : ''}
    ${v.resposta ? `<p class="note small" style="margin:0"><b>Sua resposta:</b> ${u.esc(v.resposta)}</p>` : `<div class="brow"><button class="btn ghost" data-resp="${u.esc(v.id)}">Responder publicamente</button>${v.status === 'publicada' ? `<button class="btn ghost" data-den="${u.esc(v.id)}">Contestar</button>` : ''}</div>`}
  </div>`).join('') : u.empty('Ainda sem avaliações. Peça aos clientes pelo link acima.')}`;
  root.onclick = async e => {
    if (await acoesComuns(e, ctx, root)) return;
    const rb = e.target.closest('[data-resp]');
    if (rb) {
      const box = u.openModal(`<h3>Responder publicamente</h3><p class="mut small">Sua resposta aparece embaixo da avaliação. Só dá para responder uma vez: seja educado e objetivo.</p>
        <label class="lbl">Resposta<textarea id="rt" rows="4" maxlength="600"></textarea></label><p class="err" id="re"></p>
        <div class="mact"><button class="btn ghost" data-close>Voltar</button><button class="btn" id="rok">Publicar</button></div>`);
      box.querySelector('[data-close]').onclick = () => u.closeModal();
      box.querySelector('#rok').onclick = ev => u.busy(ev.currentTarget, async () => {
        try { await ctx.rpc('responder_avaliacao_prof', { p_av: rb.dataset.resp, p_texto: box.querySelector('#rt').value }); u.closeModal(); u.toast('Resposta publicada.'); ctx.refresh(); }
        catch (er) { box.querySelector('#re').textContent = er.message; }
      });
      return;
    }
    const db = e.target.closest('[data-den]');
    if (db) {
      const box = u.openModal(`<h3>Contestar avaliação</h3><p class="mut small">A moderação analisa. A avaliação só sai do ar se for falsa ou ofensiva (por exemplo, de quem nunca foi seu cliente). Nota baixa verdadeira não é removida.</p>
        <label class="lbl">Motivo<select id="dm"><option>Nunca atendi esta pessoa</option><option>Conteúdo ofensivo</option><option>Informação falsa</option><option>Outro</option></select></label>
        <label class="lbl">Explique (opcional)<textarea id="dt" rows="3" maxlength="1000"></textarea></label><p class="err" id="de"></p>
        <div class="mact"><button class="btn ghost" data-close>Voltar</button><button class="btn" id="dok">Enviar</button></div>`);
      box.querySelector('[data-close]').onclick = () => u.closeModal();
      box.querySelector('#dok').onclick = ev => u.busy(ev.currentTarget, async () => {
        try { await ctx.rpc('denunciar_prof', { p_prof: a.id, p_avaliacao: db.dataset.den, p_motivo: box.querySelector('#dm').value, p_texto: box.querySelector('#dt').value }); u.closeModal(); u.toast('Enviado para a moderação.'); }
        catch (er) { box.querySelector('#de').textContent = er.message; }
      });
    }
  };
}
function st(u, v, t) { return `<div class="stat"><b>${u.esc(v)}</b><span>${u.esc(t)}</span></div>`; }

/* ---------------- Assinatura ---------------- */
async function api(ctx, corpo) {
  const { data } = await ctx.sb.auth.getSession();
  const r = await fetch('/api/profissional-assinar', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (data?.session?.access_token || '') }, body: JSON.stringify(corpo) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Não foi possível concluir. Tente de novo.');
  return d;
}

function vAssinatura(root, ctx, a, cartaoOk, chavePublica = '') {
  const u = ctx.ui, pr = a.precos || { mensal: u.PRECO_PROF };
  const pago = a.pago_ate ? new Date(a.pago_ate + 'T12:00:00').toLocaleDateString('pt-BR') : null;
  const pags = (a.pagamentos || []).filter(g => g.status === 'pago');
  const cartaoAtivo = a.renovar && a.forma === 'cartao';
  root.innerHTML = `${situacao(u, a)}
  <h2>Assinatura</h2>
  ${a.plano === 'fundador' ? `<p class="note">⭐ Você é Fundador: anúncio grátis até <b>${u.esc(pago)}</b>. Depois, R$ 5 por mês. Para não sair do ar depois, cadastre o cartão agora: a 1ª cobrança só acontece no fim do período grátis. Ou pague pelo PIX quando estiver perto de vencer.</p>` : ''}
  ${cartaoAtivo ? `<p class="note">Renovação automática no cartão ativa (${a.plano === 'anual' ? 'anual' : 'mensal'}). Pago até <b>${u.esc(pago || '')}</b>.</p>` : ''}
  <form class="form" data-f>
    <fieldset><legend>Plano</legend><div class="plans">
      <label class="plan cur" data-pl="mensal"><span class="ck"><input type="radio" name="pl" value="mensal" checked> <b>Mensal</b></span><div class="price sm">${u.brl(pr.mensal)} <small>por mês</small></div><span class="mut small">Cancele quando quiser.</span></label>
    </div></fieldset>
    <fieldset><legend>Forma de pagamento</legend>
      <label class="ck"><input type="radio" name="fm" value="cartao" ${cartaoOk ? 'checked' : 'disabled'}> <span><b>Cartão de crédito</b>${cartaoOk ? '' : ' <span class="tag">em breve</span>'} – renova sozinho a cada mês. Não precisa ter conta no Mercado Pago: o cartão vai direto para ele, e o freelaSinop não vê o número.</span></label>
      <label class="ck"><input type="radio" name="fm" value="pix" ${cartaoOk ? '' : 'checked'}> <span><b>PIX</b> – você paga 1 mês agora. Perto do vencimento, o painel avisa para pagar o próximo.</span></label>
    </fieldset>
    <p class="err" data-err></p>
    <button class="btn full">Continuar para o pagamento</button>
  </form>
  ${cartaoAtivo ? '<button class="btn ghost full" data-cancelar style="margin-top:10px">Cancelar renovação no cartão</button><p class="mut small">Ao cancelar, o anúncio continua no ar até o fim do período já pago. Sem multa.</p>' : ''}
  <h2 style="margin-top:20px">Pagamentos</h2>
  ${pags.length ? `<table class="stack"><thead><tr><th>Data</th><th>Plano</th><th class="n">Valor</th></tr></thead><tbody>${pags.map(g => `<tr><td data-l="Data">${u.esc(new Date(g.pago_em).toLocaleDateString('pt-BR'))}</td><td data-l="Plano">${g.plano === 'anual' ? 'Anual' : 'Mensal'}</td><td class="n" data-l="Valor">${u.brl(g.valor)}</td></tr>`).join('')}</tbody></table>` : '<p class="mut">Nenhum pagamento ainda.</p>'}`;
  const f = root.querySelector('[data-f]');
  f.onchange = () => f.querySelectorAll('[data-pl]').forEach(l => l.classList.toggle('cur', l.dataset.pl === f.pl.value));
  f.onsubmit = e => {
    e.preventDefault();
    const err = f.querySelector('[data-err]'); err.textContent = '';
    if (f.fm.value === 'pix') return pixPeriodo(ctx, f.pl.value);
    if (chavePublica) return cartaoNoSite(ctx, f.pl.value, Number(pr[f.pl.value]), a.pago_ate, chavePublica);
    u.busy(f.querySelector('button'), async () => {
      try {
        const d = await api(ctx, { acao: 'assinar', plano: f.pl.value });
        const box = u.openModal(`<h3>Cadastre o cartão</h3><p>Abra a página segura do Mercado Pago para cadastrar o cartão.${d.inicio ? ` A 1ª cobrança só acontece em ${u.esc(new Date(d.inicio + 'T12:00:00').toLocaleDateString('pt-BR'))}, no fim do seu período atual.` : ' A 1ª cobrança é feita agora e depois renova sozinha.'}</p>
          <a class="btn full" href="${u.esc(d.link)}" target="_blank" rel="noopener">Abrir o Mercado Pago</a><p class="mut small">Depois de cadastrar, a confirmação chega em alguns minutos e esta tela é atualizada sozinha.</p>
          <div class="mact"><button class="btn ghost" data-close>Fechar</button></div>`);
        box.querySelector('[data-close]').onclick = () => { u.closeModal(); ctx.refresh(); };
      } catch (er) { err.textContent = er.message; }
    });
  };
  const c = root.querySelector('[data-cancelar]');
  if (c) c.onclick = async () => {
    if (!await u.confirmar('Cancelar a renovação?', `O anúncio fica no ar até ${u.esc(pago || 'o fim do período pago')} e depois sai da lista.`, 'Cancelar renovação')) return;
    u.busy(c, async () => { try { await api(ctx, { acao: 'cancelar' }); u.toast('Renovação cancelada.'); ctx.refresh(); } catch (er) { u.toast(er.message); } });
  };
}

// Cartão sem conta no Mercado Pago: os campos do cartão são do próprio Mercado Pago (Card Payment Brick), dentro do site.
// Eles devolvem só um token; o servidor cria a assinatura com esse token (status "authorized").
let sdkMP = null;
function carregarSdkMP() {
  if (window.MercadoPago) return Promise.resolve();
  if (!sdkMP) sdkMP = new Promise((ok, falha) => {
    const s = document.createElement('script'); s.src = 'https://sdk.mercadopago.com/js/v2';
    s.onload = () => ok(); s.onerror = () => { sdkMP = null; falha(new Error('Não foi possível abrir o formulário do cartão. Confira a internet e tente de novo.')); };
    document.head.appendChild(s);
  });
  return sdkMP;
}
async function cartaoNoSite(ctx, plano, preco, pagoAte, chave) {
  const u = ctx.ui;
  const hoje = new Date().toISOString().slice(0, 10);
  const inicio = pagoAte && pagoAte > hoje ? new Date(pagoAte + 'T12:00:00').toLocaleDateString('pt-BR') : null;
  const box = u.openModal(`<h3>Cartão de crédito</h3>
    <p class="small" style="margin:0">Plano ${plano === 'anual' ? 'anual' : 'mensal'}: <b>${u.brl(preco)}</b> ${plano === 'anual' ? 'por ano' : 'por mês'}, renova sozinho.
    ${inicio ? `A 1ª cobrança só acontece em <b>${u.esc(inicio)}</b>, no fim do seu período atual.` : 'A 1ª cobrança é feita agora.'}
    Não precisa ter conta no Mercado Pago.</p>
    <div id="mp-cartao" style="min-height:120px">${u.spinner()}</div>
    <p class="err" data-err></p>
    <p class="mut small" style="margin:0">Os dados do cartão vão direto para o Mercado Pago. O freelaSinop não vê nem guarda o número do cartão.</p>
    <div class="mact"><button class="btn ghost" data-close>Fechar</button></div>`);
  const err = box.querySelector('[data-err]');
  let ctrl = null, feito = false;
  const fechar = () => { try { ctrl && ctrl.unmount(); } catch (e) { /* já saiu */ } u.closeModal(); if (feito) ctx.refresh(); };
  box.querySelector('[data-close]').onclick = fechar;
  try {
    await carregarSdkMP();
    const mp = new window.MercadoPago(chave, { locale: 'pt-BR' });
    ctrl = await mp.bricks().create('cardPayment', 'mp-cartao', {
      initialization: { amount: preco, payer: { email: ctx.user?.email || '' } },
      customization: {
        paymentMethods: { minInstallments: 1, maxInstallments: 1, types: { excluded: ['debit_card', 'prepaid_card'] } },
        visual: { texts: { formSubmit: inicio ? 'Cadastrar cartão' : 'Assinar' } },
      },
      callbacks: {
        onReady: () => {},
        onSubmit: dados => new Promise((ok, falha) => {
          err.textContent = '';
          api(ctx, { acao: 'assinar_cartao', plano, token: dados.token, email: dados.payer && dados.payer.email })
            .then(() => {
              feito = true; ok();
              u.toast(inicio ? `Cartão cadastrado. A 1ª cobrança será em ${inicio}.` : 'Assinatura ativa! A confirmação do pagamento chega em instantes.');
              fechar();
            })
            .catch(e => { err.textContent = e.message; falha(e); });
        }),
        onError: () => { err.textContent = 'Confira os dados do cartão.'; },
      },
    });
  } catch (e) { err.textContent = e.message || 'Não foi possível abrir o formulário do cartão.'; box.querySelector('#mp-cartao').innerHTML = ''; }
}

// PIX de 1 mês ou 1 ano. Com o Mercado Pago ligado, a confirmação é automática; sem ele, PIX na chave da dona
// e a moderação confirma.
async function pixPeriodo(ctx, plano) {
  const u = ctx.ui;
  const box = u.openModal(`<h3>Pagamento PIX</h3><div data-area>${u.spinner()}</div><div class="mact"><button class="btn ghost" data-close>Fechar</button></div>`);
  let timer = null, g = null, cupom = null;
  const fechar = () => { if (timer) clearInterval(timer); u.closeModal(); ctx.refresh(); };
  box.querySelector('[data-close]').onclick = fechar;
  const area = box.querySelector('[data-area]');
  const pago = msg => { if (timer) clearInterval(timer); u.closeModal(); u.toast(msg); ctx.refresh(); };

  async function gerar() {
    area.innerHTML = u.spinner();
    const d = await api(ctx, { acao: 'pix', pagamento_id: g.id });
    const auto = d.modo === 'mp';
    const img = auto && /^[A-Za-z0-9+/=]+$/.test(d.qr_base64 || '') ? `<img src="data:image/png;base64,${d.qr_base64}" width="220" height="220" alt="QR Code PIX">` : '';
    area.innerHTML = `<p>Valor: <b>${u.brl(d.valor)}</b> (${plano === 'anual' ? '1 ano' : '1 mês'})${cupom ? ` <span class="mut small">(cupom ${u.esc(cupom.cupom)}, era ${u.brl(cupom.valor_original)})</span>` : ''}. Abra o app do banco em <b>PIX › Ler QR Code</b> ou use o copia e cola.</p>
      ${cupom ? '' : u.campoCupom()}
      <div class="pix" data-qr>${img || u.spinner()}</div>
      <label class="small" style="display:grid;gap:4px">PIX copia e cola<textarea readonly rows="3" data-cc>${u.esc(d.copia_cola)}</textarea></label>
      <button class="btn full" data-copy>Copiar código PIX</button>
      <p class="mut small" data-st>${auto ? 'Aguardando o pagamento… esta tela atualiza sozinha.' : `Chave: <b>${u.esc(d.chave)}</b> · ${u.esc(d.recebedor || '')}. A moderação confirma o pagamento (normalmente no mesmo dia) e o período é somado ao seu anúncio.`}</p>`;
    if (!img) u.desenharQr(area.querySelector('[data-qr]'), d.copia_cola);
    area.querySelector('[data-copy]').onclick = async () => { try { await navigator.clipboard.writeText(d.copia_cola); u.toast('Copiado.'); } catch { area.querySelector('[data-cc]').select(); } };
    u.ligarCupom(area, async codigo => {
      const r = await ctx.rpc('aplicar_cupom_prof', { p_pag: g.id, p_codigo: codigo });
      if (r.liberado) return pago(`Cupom ${r.cupom} aplicado: período somado ao seu anúncio, sem custo.`);
      cupom = r; u.toast(`Cupom ${r.cupom} aplicado. Novo valor: ${u.brl(r.valor)}.`);
      try { await gerar(); } catch (e) { area.innerHTML = `<p class="err">${u.esc(e.message)}</p>`; }
    });
  }
  try {
    g = await ctx.rpc('criar_pagamento_prof', { p_plano: plano });
    await gerar();
    timer = setInterval(async () => {
      if (!area.isConnected) { clearInterval(timer); return; }
      try {
        const { data } = await ctx.sb.from('prof_pagamentos').select('status').eq('id', g.id).single();
        if (data && data.status === 'pago') pago('Pagamento confirmado! Período somado ao seu anúncio.');
      } catch { /* tenta no próximo ciclo */ }
    }, 4000);
  } catch (e) { area.innerHTML = `<p class="err">${u.esc(e.message)}</p>`; }
}
