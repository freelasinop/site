// freelaSinop – página "Fale conosco": sugestão, reclamação ou dúvida (vai para a moderação).
import { sb, rpc } from './sb.js';
import { fmtWa, digits } from './ui.js';

const f = document.getElementById('ff'), err = document.getElementById('err'), ok = document.getElementById('okbox');
const btn = document.getElementById('enviar'), cont = document.getElementById('cont');

const assunto = new URLSearchParams(location.search).get('assunto');
if (assunto && f.tipo.querySelector(`option[value="${CSS.escape(assunto)}"]`)) f.tipo.value = assunto;

f.telefone.addEventListener('input', e => { e.target.value = fmtWa(e.target.value); });
f.mensagem.addEventListener('input', () => { cont.textContent = f.mensagem.value.length + ' / 2000'; });
f.addEventListener('input', () => { if (err.textContent) err.textContent = ''; });

// quem está logado já vem com nome, telefone e e-mail preenchidos
(async () => {
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return;
    if (!f.email.value && session.user.email) f.email.value = session.user.email;
    const p = await rpc('meu_perfil');
    const d = (p && p.dados) || {};
    const nome = d.tipo_doc === 'pj' ? (d.responsavel || '') : (d.nome || '');
    if (!f.nome.value && nome) f.nome.value = nome;
    if (!f.telefone.value && d.whatsapp) f.telefone.value = fmtWa(d.whatsapp);
  } catch (e) { /* sem login ou sem cadastro: a pessoa digita */ }
})();

f.addEventListener('submit', async e => {
  e.preventDefault();
  const E = [];
  const nome = f.nome.value.trim().replace(/\s+/g, ' '), tel = digits(f.telefone.value), mail = f.email.value.trim();
  if (!f.tipo.value) E.push('Escolha o assunto.');
  if (nome.length < 5 || !nome.includes(' ')) E.push('Informe seu nome completo (nome e sobrenome).');
  if (!/^[1-9]\d{9,10}$/.test(tel)) E.push('Telefone inválido: use DDD + número.');
  if (mail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) E.push('E-mail inválido (ou deixe em branco).');
  if (f.mensagem.value.trim().length < 10) E.push('Escreva sua mensagem (pelo menos 10 letras).');
  if (E.length) { err.innerHTML = E.map(x => x.replace(/</g, '&lt;')).join('<br>'); return; }
  btn.disabled = true; btn.textContent = 'Enviando…';
  try {
    if (!f.site.value) {  // campo escondido: só robô preenche
      await rpc('enviar_fale_conosco', { p: { tipo: f.tipo.value, nome, telefone: tel, email: mail || null,
        mensagem: f.mensagem.value.trim(), pagina: document.referrer ? new URL(document.referrer).pathname : null } });
    }
    f.hidden = true;
    ok.hidden = false;
    ok.textContent = `Mensagem enviada, ${nome.split(' ')[0]}! A equipe do freelaSinop vai responder pelo telefone${mail ? ' ou e-mail' : ''} que você informou. Voltando para a página inicial…`;
    scrollTo({ top: 0, behavior: 'smooth' });
    // volta para onde a pessoa estava no site (ou para o início)
    let volta = '/';
    try { const r = document.referrer && new URL(document.referrer); if (r && r.origin === location.origin && !r.pathname.startsWith('/fale-conosco')) volta = r.pathname + r.search + r.hash; } catch (e) { /* início */ }
    setTimeout(() => { location.href = volta; }, 3500);
  } catch (er) {
    err.textContent = er.message;
    btn.disabled = false; btn.textContent = 'Enviar mensagem';
  }
});

document.documentElement.dataset.pronto = '1';
