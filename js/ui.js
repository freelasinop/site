// Utilidades de interface compartilhadas (trabalhador, contratante e moderação).

export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const brl = n => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const digits = s => String(s ?? '').replace(/\D/g, '');
// Mesma regra do banco (_tem_contato): mini currículo sem telefone, e-mail, rede social ou link.
export const temContato = t => { t = String(t ?? '');
  return /(\d[\s.()\/-]*){8,}\d/.test(t) || /@|https?:\/\/|www\.|\.com/i.test(t)
    || /(^|[^a-zà-ú])(whatsapp|whatsap|watsapp|watsap|whats|wats|wpp|zap|zapzap|insta|instagram|facebook|telegram|tiktok)(?![a-zà-ú])/i.test(t); };
export const words = t => (String(t ?? '').trim().match(/\S+/g) || []).length;

// ---------- mensagens de erro: nunca mostrar inglês para o usuário ----------
const ERROS = [
  [/only request this (?:after|once every) (\d+) seconds?/i, m => `Por segurança, aguarde ${m[1]} segundos e tente de novo.`],
  [/rate limit|too many requests|over_email_send_rate_limit|email rate/i, () => 'Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.'],
  [/link is invalid or has expired|otp_expired|token has expired|expired/i, () => 'O link expirou ou já foi usado. Peça um novo.'],
  [/invalid login credentials|invalid_credentials/i, () => 'E-mail ou senha incorretos.'],
  [/email not confirmed/i, () => 'Confirme seu e-mail antes de entrar (veja a caixa de entrada e o spam).'],
  [/already registered|already been registered|user_already_exists|email_exists/i, () => 'Este e-mail já tem conta. Use "Entrar" ou "Esqueci a senha".'],
  [/password should be at least (\d+)/i, m => `A senha precisa ter pelo menos ${m[1]} caracteres.`],
  [/password.*(weak|pwned|leaked|known to be)/i, () => 'Senha muito fraca ou já vazada na internet. Escolha outra.'],
  [/password.*(contain|characters)/i, () => 'A senha precisa ter letras e números.'],
  [/new password should be different/i, () => 'A nova senha precisa ser diferente da anterior.'],
  [/invalid.*email|email.*invalid|unable to validate email/i, () => 'E-mail inválido. Confira se digitou certo.'],
  [/auth session missing|jwt expired|invalid jwt|not authenticated|refresh token/i, () => 'Sua sessão expirou. Entre novamente.'],
  [/signups? not allowed|signup is disabled/i, () => 'Cadastros temporariamente fechados. Tente mais tarde.'],
  [/failed to fetch|networkerror|load failed|network request failed/i, () => 'Sem conexão. Verifique a internet e tente de novo.'],
  [/payload too large|maximum allowed size|entity too large/i, () => 'Arquivo muito grande. Envie um menor (até 8 MB).'],
  [/mime type|invalid_mime/i, () => 'Tipo de arquivo não aceito. Envie foto (JPG/PNG) ou PDF.'],
  [/row-level security|permission denied|not authorized|unauthorized/i, () => 'Você não tem permissão para fazer isso.'],
  [/duplicate key|already exists|unique constraint/i, () => 'Isso já foi cadastrado antes. Atualize a página e confira.'],
  [/could not find the function|schema cache/i, () => 'O sistema está sendo atualizado. Recarregue a página em instantes.'],
  [/timeout|timed out/i, () => 'O servidor demorou para responder. Tente de novo.']
];
const PARECE_INGLES = /\b(the|is|are|was|were|has|have|be|not|of|to|for|with|this|that|you|your|must|should|unable|error|failed|invalid|cannot|could|please|request|requested|something|went|wrong|happened|missing|required|found|already|value|violates|constraint|object|rows?|returned|multiple|syntax|input|type|function|column|relation|does|exist|internal|server|bad|gateway|unavailable|denied|null|undefined)\b/i;
// Mensagens do próprio banco (em português) costumam ter acento ou uma destas palavras.
const PARECE_PORTUGUES = /[ãõçáéíóúâêôà]|\b(não|de|da|do|das|dos|para|com|um|uma|em|na|sem|por|seu|sua|você|os|as|ou|já|é)\b/i;
export function traduzErro(e) {
  const bruto = e && typeof e === 'object' ? (e.message || e.error_description || e.msg || e.error || '') : e;
  const msg = String(bruto ?? '').trim();
  for (const [re, f] of ERROS) { const m = msg.match(re); if (m) return f(m); }
  if (!msg || (PARECE_INGLES.test(msg) && !PARECE_PORTUGUES.test(msg))) {
    if (msg) console.warn('Erro original:', msg);
    return 'Algo deu errado. Tente de novo em instantes.';
  }
  return msg;
}

// ---------- datas (sempre em horário local, formato YYYY-MM-DD) ----------
const toDate = s => { const p = String(s).slice(0, 10).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); };
const isoD = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
export const hoje = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return isoD(d); };
export const wd = s => toDate(s).toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
export const dm = s => { const d = toDate(s); return d.getDate() + '/' + (d.getMonth() + 1); };
export const lbl = s => wd(s) + ' ' + dm(s);
export function proximosDias(n = 14, aPartirDeAmanha = true) {
  const b = new Date(); b.setHours(0, 0, 0, 0);
  return Array.from({ length: n }, (_, i) => { const d = new Date(b); d.setDate(d.getDate() + i + (aPartirDeAmanha ? 1 : 0)); return isoD(d); });
}
export function idade(nascimento) {
  if (!nascimento) return null;
  const b = toDate(nascimento); if (isNaN(b)) return null;
  const t = new Date(); let a = t.getFullYear() - b.getFullYear();
  const m = t.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && t.getDate() < b.getDate())) a--;
  return a;
}
export const hora = t => String(t ?? '').slice(0, 5);
export const dataHora = ts => ts ? new Date(ts).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';

// ---------- documentos e máscaras ----------
export function cpfOk(v) {
  const s = digits(v); if (s.length !== 11 || /^(\d)\1+$/.test(s)) return false;
  let t = 0; for (let i = 0; i < 9; i++) t += +s[i] * (10 - i);
  let d = (t * 10) % 11 % 10; if (d !== +s[9]) return false;
  t = 0; for (let i = 0; i < 10; i++) t += +s[i] * (11 - i);
  d = (t * 10) % 11 % 10; return d === +s[10];
}
export function cnpjOk(v) {
  const s = digits(v); if (s.length !== 14 || /^(\d)\1+$/.test(s)) return false;
  const calc = n => { const w = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; let t = 0; for (let i = 0; i < n; i++) t += +s[i] * w[i]; const r = t % 11; return r < 2 ? 0 : 11 - r; };
  return calc(12) === +s[12] && calc(13) === +s[13];
}
export const fmtCpf = s => digits(s).slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
export const fmtCnpj = s => digits(s).slice(0, 14).replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2');
export function fmtWa(s) {
  s = digits(s).slice(0, 11);
  if (s.length < 3) return s;
  if (s.length < 8) return '(' + s.slice(0, 2) + ') ' + s.slice(2);
  return '(' + s.slice(0, 2) + ') ' + s.slice(2, 7) + '-' + s.slice(7);
}
export const fmtCep = s => digits(s).slice(0, 8).replace(/(\d{5})(\d)/, '$1-$2');
export const waLink = (numero, texto = '') => 'https://wa.me/55' + digits(numero) + (texto ? '?text=' + encodeURIComponent(texto) : '');

// ---------- componentes ----------
// Nota com estrelas; quem ainda não foi avaliado aparece como "Sem avaliação" (e não 5 estrelas).
export const notaOuNova = (nota, n, comContagem = true) => !Number(n) ? '<span class="sem-aval">Sem avaliação ainda</span>'
  : `${stars(nota)} ${(Number(nota) || 0).toFixed(1).replace('.', ',')}${comContagem ? ` · ${Number(n)} avaliação(ões)` : ''}`;
// Valor da vaga: "R$ 150,00/dia" ou "A combinar"
// Vitrine de profissionais: quem se cadastra até 10/01/2027 ganha 3 meses grátis (selo Fundador); depois R$ 5/mês desde o início.
export const PRECO_PROF = 5;
export const PROMO_PROF_ATE = '2027-01-10';
export const promoProfAtiva = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10) <= PROMO_PROF_ATE;
export const textoPrecoProf = () => promoProfAtiva() ? 'Cadastre-se até 10 de janeiro e ganhe 3 meses grátis; depois, R$ 5 por mês' : 'R$ 5 por mês';
// modos que aparecem no topo: só os perfis que a pessoa tem (e o que está usando agora)
export const modosDaConta = pf => [['trabalhador', 'tem_trabalhador', 'Diárias'], ['profissional', 'tem_profissional', 'Vitrine'], ['contratante', 'tem_contratante', 'Contratar']]
  .filter(([t, k]) => pf?.tipo === t || pf?.[k]).map(([t, , txt]) => [t, txt]);
// selo do perfil: "Aceita diária", "Negócio próprio" ou os dois
export const selosPerfil = pf => (pf?.tem_trabalhador || pf?.tem_profissional)
  ? `<span class="selos-perfil" aria-label="Seu perfil">${pf.tem_trabalhador ? '<span>Aceita diária</span>' : ''}${pf.tem_profissional ? '<span>Negócio próprio</span>' : ''}</span>` : '';
export const valorVaga = (v, sufixo = '/dia') => v && v.valor_combinar ? 'A combinar' : brl(v && v.valor_diaria) + sufixo;
// Avaliações das diárias, como na vitrine: primeiro nome, estrelas, motivos e comentário.
export function listaAvaliacoes(itens) {
  if (!itens || !itens.length) return '<p class="mut">Nenhuma avaliação ainda.</p>';
  return itens.map(a => `<div class="item"><div class="ih"><b>${esc(a.nome)}</b><span>${stars(a.estrelas)} ${esc(String(a.estrelas))},0</span></div>
    ${(a.motivos || []).length ? `<div class="chips" style="margin:4px 0">${a.motivos.map(m => `<span class="tag">${esc(m)}</span>`).join(' ')}</div>` : ''}
    ${a.comentario ? `<p style="margin:4px 0">“${esc(a.comentario)}”</p>` : ''}
    <span class="mut small">${esc(a.funcao || '')} · ${esc(a.data || '')}</span></div>`).join('');
}
export async function verAvaliacoes(rpc, ref, de, titulo) {
  const box = openModal(`<h3>${esc(titulo)}</h3><div data-av>${spinner()}</div><div class="mact"><button class="btn ghost" data-close>Fechar</button></div>`);
  const area = box.querySelector('[data-av]');
  try { const r = await rpc('avaliacoes_recebidas', { p_ref: ref, p_de: de }); area.innerHTML = listaAvaliacoes(r && r.itens); }
  catch (e) { area.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}
export const stars = n => { const r = Math.max(0, Math.min(5, Math.round(Number(n) || 0))); return '★'.repeat(r) + '☆'.repeat(5 - r); };
const COLS = ['#FF7900', '#003F4B', '#1d7437', '#8a4baf', '#b7791f'];
export const ini = n => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase();
export function avatar(nome, url, tamanho = 48) {
  const sz = Number(tamanho) || 48;
  if (url) return `<img class="av" src="${esc(url)}" width="${sz}" height="${sz}" alt="Foto de ${esc(String(nome || '').split(' ')[0])}" style="width:${sz}px;height:${sz}px">`;
  let h = 0; for (const c of String(nome || '')) h = (h + c.charCodeAt(0)) % 997;
  return `<span class="av" style="width:${sz}px;height:${sz}px;background:${COLS[h % COLS.length]};font-size:${Math.round(sz / 3)}px">${esc(ini(nome))}</span>`;
}
export const daysChips = (dias, destacados = new Set()) =>
  `<div class="chips">${(dias || []).map(d => `<span class="chip ${destacados && destacados.has && destacados.has(String(d).slice(0, 10)) ? 'hit' : ''}">${esc(lbl(d))}</span>`).join('')}</div>`;
export const spinner = () => '<div class="spin" role="status" aria-label="Carregando"><i></i></div>';
export const empty = msg => `<div class="empty">${msg}</div>`;

export const LOGO_SVG = '<svg viewBox="0 0 48 48" width="34" height="34" aria-hidden="true"><rect x="4" y="8" width="35" height="33" rx="7" fill="none" stroke="currentColor" stroke-width="3.4"/><path d="M5.7 15.5a6 6 0 0 1 6-5.8h19.6a6 6 0 0 1 6 5.8v1.6H5.7z" fill="#FF7900"/><rect x="11.5" y="3" width="4.4" height="10" rx="2.2" fill="currentColor"/><rect x="27" y="3" width="4.4" height="10" rx="2.2" fill="currentColor"/><circle cx="21.5" cy="24" r="4" fill="currentColor"/><circle cx="13.5" cy="26" r="2.8" fill="currentColor"/><circle cx="29.5" cy="26" r="2.8" fill="currentColor"/><path d="M14.5 36.5a7 7 0 0 1 14 0z" fill="currentColor"/><path d="M8.5 36.5a5 5 0 0 1 7-4.4v4.4z" fill="currentColor"/><path d="M34.5 36.5a5 5 0 0 0-7-4.4v4.4z" fill="currentColor"/><circle cx="38" cy="38" r="8.2" fill="#FF7900" stroke="#fff" stroke-width="2.6"/><path d="M34.4 38.2l2.6 2.6 4.6-5" stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// ---------- campo de arquivo em português ----------
// O botão nativo ("Choose File / No file chosen") segue o idioma do aparelho; este troca por textos nossos.
export function arquivoEmPortugues(inp) {
  if (!inp || inp.dataset.pt) return;
  inp.dataset.pt = '1';
  const vazio = 'Nenhum arquivo escolhido';
  const box = document.createElement('span'); box.className = 'fileui';
  const bt = document.createElement('button'); bt.type = 'button'; bt.className = 'btn ghost sm';
  bt.textContent = inp.multiple ? 'Escolher arquivos' : 'Escolher arquivo';
  const nome = document.createElement('span'); nome.className = 'mut small'; nome.textContent = vazio;
  bt.addEventListener('click', e => { e.preventDefault(); inp.click(); });
  inp.addEventListener('change', () => {
    const n = inp.files ? inp.files.length : 0;
    nome.textContent = n === 0 ? vazio : n === 1 ? inp.files[0].name : n + ' arquivos';
  });
  inp.classList.add('fileui-inp'); inp.tabIndex = -1;
  inp.after(box); box.append(bt, nome);
  if (document.activeElement === inp) bt.focus();
}
export function arquivosEmPortugues(raiz = document) { raiz.querySelectorAll('input[type=file]').forEach(arquivoEmPortugues); }

// Campo de senha com botão "Mostrar/Ocultar" (o olho do navegador não aparece em todos os aparelhos).
export function senhasComOlho(raiz = document) {
  raiz.querySelectorAll('input[type=password]:not([data-olho]), input[data-olho="texto"]:not([data-olho-ok])').forEach(inp => {
    if (inp.dataset.olhoOk) return;
    inp.dataset.olho = 'senha'; inp.dataset.olhoOk = '1';
    const caixa = document.createElement('span'); caixa.className = 'senha';
    inp.parentNode.insertBefore(caixa, inp); caixa.appendChild(inp);
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'olho'; b.textContent = 'Mostrar'; b.setAttribute('aria-label', 'Mostrar senha'); b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => {
      const ver = inp.type === 'password';
      inp.type = ver ? 'text' : 'password';
      b.textContent = ver ? 'Ocultar' : 'Mostrar';
      b.setAttribute('aria-label', ver ? 'Ocultar senha' : 'Mostrar senha'); b.setAttribute('aria-pressed', String(ver));
      inp.focus();
    });
    caixa.appendChild(b);
  });
}

// ---------- toast e modal ----------
let tt;
export function toast(msg) {
  const t = document.getElementById('toast'); if (!t) return;
  t.textContent = msg; t.classList.add('on'); clearTimeout(tt);
  tt = setTimeout(() => t.classList.remove('on'), 3600);
}
let onClose = null;
export function openModal(html) {
  const m = document.getElementById('modal'), box = m.querySelector('.box');
  if (onClose) { const f = onClose; onClose = null; f(); }
  box.innerHTML = html; m.hidden = false;
  box.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeModal));
  const f = box.querySelector('input,textarea,select,button'); if (f) f.focus();
  return box;
}
export function closeModal() {
  const m = document.getElementById('modal'); if (!m || m.hidden) return;
  m.hidden = true;
  if (onClose) { const f = onClose; onClose = null; f(); }
}
function setOnClose(f) { onClose = f; }

const R_CONTRATANTE = ['Não pagou a diária', 'Atrasou o pagamento', 'Serviço diferente do anunciado', 'Passou do horário combinado', 'Sem EPI ou condição insegura', 'Local diferente do anunciado', 'Falta de respeito'];
const R_TRABALHADOR = ['Chegou atrasado', 'Saiu antes do horário', 'Baixa produtividade', 'Não seguiu orientação de segurança', 'Comportamento inadequado', 'Perfil não condiz com a experiência'];

// Avaliação às cegas (aparece com o primeiro nome, como na vitrine): abaixo de 5 estrelas o motivo é obrigatório. Resolve com os dados ou null (cancelou).
export function rateModal({ alvo = 'contratante', nome = '' } = {}) {
  return new Promise(resolve => {
    let n = 0; const sel = new Set(); const R = alvo === 'contratante' ? R_CONTRATANTE : R_TRABALHADOR; let done = false;
    const box = openModal(`<h3>Avaliar ${esc(nome)}</h3>
      <div class="stars">${[1, 2, 3, 4, 5].map(i => `<button type="button" data-s="${i}" aria-label="${i} estrela(s)">★</button>`).join('')}</div>
      <div id="rs" hidden><p class="mut">Menos de 5 estrelas: marque o que aconteceu (obrigatório).</p><div class="chips" style="margin-top:8px">${R.map(r => `<button type="button" class="chip pick" data-r="${esc(r)}">${esc(r)}</button>`).join('')}</div></div>
      <label class="lbl">Comentário (opcional)<textarea id="rc" rows="2" maxlength="500"></textarea></label>
      <p class="mut small">Como na vitrine de profissionais: sua avaliação aparece no perfil da pessoa com o seu <b>primeiro nome</b>, as estrelas, os motivos e o comentário. Ela só aparece quando os dois avaliarem, ou depois de 7 dias. Não coloque telefone nem dados pessoais.</p>
      <p class="err" id="re"></p>
      <div class="mact"><button class="btn ghost" data-close>Cancelar</button><button class="btn" id="rok">Enviar avaliação</button></div>`);
    setOnClose(() => { if (!done) { done = true; resolve(null); } });
    box.querySelectorAll('[data-s]').forEach(b => b.addEventListener('click', () => {
      n = +b.dataset.s; box.querySelectorAll('[data-s]').forEach(x => x.classList.toggle('on', +x.dataset.s <= n));
      box.querySelector('#rs').hidden = n === 5;
    }));
    box.querySelectorAll('[data-r]').forEach(b => b.addEventListener('click', () => {
      const r = b.dataset.r; sel.has(r) ? sel.delete(r) : sel.add(r); b.classList.toggle('on');
    }));
    box.querySelector('#rok').addEventListener('click', () => {
      const e = box.querySelector('#re');
      if (!n) { e.textContent = 'Escolha de 1 a 5 estrelas.'; return; }
      if (n < 5 && !sel.size) { e.textContent = 'Abaixo de 5 estrelas, marque pelo menos um motivo.'; return; }
      done = true; const out = { estrelas: n, motivos: n < 5 ? [...sel] : [], comentario: box.querySelector('#rc').value.trim() };
      closeModal(); resolve(out);
    });
  });
}

// Confirmação simples dentro da página (alert/confirm do navegador não são usados).
export function confirmar(titulo, texto, ok = 'Confirmar') {
  return new Promise(resolve => {
    let done = false;
    const box = openModal(`<h3>${esc(titulo)}</h3><p>${texto}</p><div class="mact"><button class="btn ghost" data-close>Voltar</button><button class="btn" id="cfok">${esc(ok)}</button></div>`);
    setOnClose(() => { if (!done) { done = true; resolve(false); } });
    box.querySelector('#cfok').addEventListener('click', () => { done = true; closeModal(); resolve(true); });
  });
}

// Liga um botão a uma ação assíncrona: desabilita enquanto roda e mostra erro no toast.
export async function busy(btn, fn) {
  if (btn) btn.disabled = true;
  try { return await fn(); } catch (e) { toast(traduzErro(e)); }
  finally { if (btn) btn.disabled = false; }
}

// QR Code a partir de um texto (PIX copia e cola). Carrega o gerador só quando precisa.
export async function desenharQr(el, texto) {
  try {
    const m = await import('https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/+esm');
    const qrcode = m.default || m, q = qrcode(0, 'M');
    q.addData(texto); q.make();
    el.innerHTML = q.createSvgTag({ cellSize: 5, margin: 2, scalable: true, alt: 'QR Code PIX' });
    const svg = el.querySelector('svg'); if (svg) { svg.setAttribute('width', '220'); svg.setAttribute('height', '220'); }
  } catch (e) { el.innerHTML = '<p class="mut small">Não foi possível desenhar o QR Code. Use o PIX copia e cola abaixo.</p>'; }
}

// Selos e nota do profissional (vitrine, página pública e painel).
export const SELOS = {
  destaque: ['🏆', 'Destaque freelaSinop', 'Nota 4,7 ou mais, 10+ avaliações e nenhum "não apareceu" em 6 meses'],
  pontual: ['⏰', 'Pontual', '90% ou mais dos clientes disseram que chegou no horário (com 5 avaliações ou mais)'],
  verificado: ['🪪', 'Identidade verificada', 'Documento conferido pela moderação'],
  fundador: ['⭐', 'Fundador', 'Anunciou no lançamento do freelaSinop'],
  novo: ['🆕', 'Novo', 'Chegou ao freelaSinop nos últimos 30 dias'],
};
export const selosHtml = (lista = []) => (lista || []).filter(s => SELOS[s])
  .map(s => `<span class="selo-p s-${s}" title="${esc(SELOS[s][2])}">${SELOS[s][0]} ${esc(SELOS[s][1])}</span>`).join('');
export const notaBr = n => Number(n || 0).toFixed(1).replace('.', ',');
export const nomeServico = (lista, id) => (lista.find(s => s.id === id) || {}).nome || id;

// Mensagem de erro em vermelho some assim que a pessoa mexe no formulário (volta se ainda houver erro ao enviar).
// Ao corrigir um campo, tira só a marcação de erro DESSE campo. A lista de erros continua na tela até a
// pessoa tentar salvar de novo (assim ela vê o que ainda falta).
export function limparErrosAoDigitar() {
  const limpar = e => {
    const el = e.target;
    if (el && el.getAttribute && el.getAttribute('aria-invalid') === 'true') el.setAttribute('aria-invalid', 'false');
  };
  document.addEventListener('input', limpar);
  document.addEventListener('change', limpar);
}

// Campo "Tem cupom de desconto?" (fechado por padrão) nas telas de PIX. aplicar(codigo) chama a RPC e redesenha.
export function campoCupom() {
  return `<details class="cupom" data-cupom><summary>🏷️ Tem cupom de desconto? Toque aqui</summary>
    <div class="cupom-l"><input data-cupcod maxlength="20" placeholder="Código do cupom" autocomplete="off" autocapitalize="characters" aria-label="Código do cupom">
    <button type="button" class="btn ghost" data-cupok>Aplicar</button></div></details>`;
}
export function ligarCupom(area, aplicar) {
  const bt = area.querySelector('[data-cupok]'), inp = area.querySelector('[data-cupcod]');
  if (!bt || !inp) return;
  const ir = () => {
    const cod = inp.value.trim().toUpperCase();
    if (cod.length < 3) { toast('Digite o código do cupom.'); inp.focus(); return; }
    busy(bt, () => aplicar(cod));
  };
  bt.onclick = ir;
  inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); ir(); } };
}
