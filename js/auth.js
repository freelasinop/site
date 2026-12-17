// Telas de entrada: entrar, criar conta, esqueci a senha, nova senha e escolha do tipo de cadastro.
import { esc, toast, busy, traduzErro } from './ui.js';
import { montarEscolha, faixaCadastro, CADASTRO, ambos } from './escolha.js';

const hero = (t, s) => `<div class="hero"><h1>${t}</h1><p>${s}</p></div>`;
const perfilDesejado = () => { try { return localStorage.getItem('fs-perfil') || ''; } catch (e) { return ''; } };

export function render(rota, root, { sb, go, onLogin }) {
  if (rota === 'criar') return criar(root, sb, go, onLogin);
  if (rota === 'esqueci') return esqueci(root, sb, go);
  if (rota === 'nova-senha') return novaSenha(root, sb, go, onLogin);
  return entrar(root, sb, go, onLogin);
}

function entrar(root, sb, go, onLogin) {
  const p = perfilDesejado();
  root.innerHTML = `<div class="auth">${hero('Trabalho e oportunidades em Sinop.', p === 'contratante' ? 'Encontre reforço para o seu negócio em poucos cliques.' : 'Diárias perto de você, com regra clara para os dois lados.')}
  <form class="form" id="fIn" novalidate>
    <h2>Entrar</h2>
    <label>E-mail<input id="ie" type="email" autocomplete="email" inputmode="email" required></label>
    <label>Senha<input id="ip" type="password" autocomplete="current-password" required></label>
    <p class="err" id="ierr"></p>
    <button class="btn full" id="ibtn">Entrar</button>
    <div class="brow"><a class="btn ghost" href="#criar">Criar conta</a><a class="btn ghost" href="#esqueci">Esqueci a senha</a></div>
  </form></div>`;
  root.querySelector('#fIn').addEventListener('submit', e => {
    e.preventDefault();
    const em = root.querySelector('#ie').value.trim(), pw = root.querySelector('#ip').value, er = root.querySelector('#ierr');
    if (!em || !pw) { er.textContent = 'Preencha e-mail e senha.'; return; }
    busy(root.querySelector('#ibtn'), async () => {
      const { error } = await sb.auth.signInWithPassword({ email: em, password: pw });
      if (error) { er.textContent = /invalid/i.test(error.message) ? 'E-mail ou senha incorretos.' : traduzErro(error); return; }
      await onLogin();
    });
  });
}

// guarda o que já foi digitado quando a pessoa volta para trocar a escolha
const guardaEmail = v => { try { sessionStorage.setItem('fs-email', v); } catch (e) { /* */ } };
const emailGuardado = () => { try { return sessionStorage.getItem('fs-email') || ''; } catch (e) { return ''; } };
const nomeGuardado = () => { try { return sessionStorage.getItem('fs-nome') || ''; } catch (e) { return ''; } };
const guardaPerfil = p => { try { localStorage.setItem('fs-perfil', p); } catch (e) { /* */ } };

function criar(root, sb, go, onLogin) {
  let pf = perfilDesejado();
  if (pf === 'trabalhador' && ambos.get()) pf = 'ambos';
  if (pf === 'ambos' && !ambos.get()) ambos.set(true);
  // sem escolha feita (link direto "Criar conta"): primeiro as 2 perguntas
  if (!CADASTRO[pf]) {
    root.innerHTML = '<div class="auth"><div class="escolha" data-escolha></div><a class="btn ghost full" href="#entrar" style="margin-top:18px">Já tenho conta</a></div>';
    const q = new URLSearchParams(location.hash.split('?')[1] || '').get('q');
    montarEscolha(root.querySelector('[data-escolha]'), { inicio: ['alguem', 'trabalhar'].includes(q) ? q : null, onEscolha: p => {
      if (p === 'servico') { location.href = '/profissionais'; return; }
      ambos.set(p === 'ambos'); guardaPerfil(p === 'ambos' ? 'trabalhador' : p); criar(root, sb, go, onLogin);
    } });
    return;
  }
  const sub = pf === 'contratante' ? 'Criar a conta é grátis. Você paga R$ 20 por contato liberado ou assina o plano de R$ 200 por mês. Até 10/01/2027 os contatos são grátis para todos; depois, as 50 primeiras empresas que publicarem vaga ganham 30 dias grátis.'
    : pf === 'trabalhador' ? 'Marque os dias livres e veja as diárias perto de você. Seu WhatsApp só aparece para quem liberar o contato.'
    : pf === 'profissional' ? 'Seu anúncio aparece na vitrine para quem procura serviço em Sinop. Clientes chamam você direto no WhatsApp.'
    : 'Um cadastro só: você aparece para quem contrata diária e também na vitrine de profissionais.';
  root.innerHTML = `<div class="auth">${hero(esc(CADASTRO[pf].titulo), sub)}
  ${faixaCadastro(pf, '#criar')}
  <form class="form" id="fUp" novalidate>
    <h2>Criar conta</h2>
    <label>${pf === 'contratante' ? 'Seu nome completo (de quem cuida da conta)' : 'Nome completo'}<input id="un" autocomplete="name" maxlength="80" value="${esc(nomeGuardado())}" placeholder="Nome e sobrenome"></label>
    <label>E-mail<input id="ue" type="email" autocomplete="email" inputmode="email" value="${esc(emailGuardado())}"></label>
    <label>Senha (mínimo 8 caracteres)<input id="up" type="password" autocomplete="new-password"></label>
    <label>Confirmar senha<input id="up2" type="password" autocomplete="new-password"></label>
    <label class="ck"><input type="checkbox" id="ut"> <span>Li e aceito os <a href="/legal/termos.html" target="_blank" rel="noopener">termos de uso</a> e a <a href="/legal/privacidade.html" target="_blank" rel="noopener">política de privacidade</a>.</span></label>
    <p class="err" id="uerr"></p>
    <button class="btn full" id="ubtn">Criar conta</button>
    <a class="btn ghost full" href="#entrar">Já tenho conta</a>
  </form></div>`;
  root.querySelector('[data-trocar]').addEventListener('click', e => {
    e.preventDefault(); guardaEmail(root.querySelector('#ue').value.trim());
    try { sessionStorage.setItem('fs-nome', root.querySelector('#un').value.trim()); } catch (x) { /* */ }
    try { localStorage.removeItem('fs-perfil'); } catch (x) { /* */ } ambos.set(false);
    criar(root, sb, go, onLogin); window.scrollTo(0, 0);
  });
  root.querySelector('#fUp').addEventListener('submit', e => {
    e.preventDefault();
    const em = root.querySelector('#ue').value.trim(), p1 = root.querySelector('#up').value, p2 = root.querySelector('#up2').value, er = root.querySelector('#uerr');
    const nome = root.querySelector('#un').value.trim().replace(/\s+/g, ' ');
    if (nome.split(' ').filter(x => x.length >= 2).length < 2) { er.textContent = 'Informe seu nome e sobrenome.'; return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) { er.textContent = 'Informe um e-mail válido.'; return; }
    if (p1.length < 8) { er.textContent = 'A senha precisa ter pelo menos 8 caracteres.'; return; }
    if (p1 !== p2) { er.textContent = 'As senhas não conferem.'; return; }
    if (!root.querySelector('#ut').checked) { er.textContent = 'É preciso aceitar os termos de uso e a política de privacidade.'; return; }
    const btn = root.querySelector('#ubtn');
    btn.textContent = 'Criando sua conta…';
    er.textContent = '';
    let av = root.querySelector('#uaviso');
    if (!av) { av = document.createElement('p'); av.id = 'uaviso'; av.className = 'mut'; btn.after(av); }
    av.textContent = 'Isso pode levar alguns segundos (enviamos um e-mail de confirmação).';
    busy(btn, async () => {
      // O envio do e-mail de confirmação às vezes demora: depois de 12 s mostra a tela de "confira seu e-mail"
      // (a conta já foi criada; o e-mail chega em seguida).
      const demorou = new Promise(r => setTimeout(() => r({ demorou: true }), 12000));
      const res = await Promise.race([sb.auth.signUp({ email: em, password: p1, options: { emailRedirectTo: location.origin + '/app.html', data: { nome } } }), demorou]);
      btn.textContent = 'Criar conta'; av.remove();
      const { data, error } = res.demorou ? { data: null, error: null } : res;
      if (error) { er.textContent = traduzErro(error); return; }
      // Sem confirmação de e-mail o Supabase já devolve a sessão: entra direto.
      if (data && data.session) { await onLogin(); return; }
      root.innerHTML = `<div class="auth">${hero('Confira seu e-mail', 'Enviamos um link de confirmação.')}
        <p>Abra o e-mail enviado para <b>${esc(em)}</b> e clique no link para ativar a conta. Se não aparecer, olhe a caixa de spam.</p>
        <a class="btn full" href="#entrar">Já confirmei, quero entrar</a></div>`;
    });
  });
}

function esqueci(root, sb, go) {
  root.innerHTML = `<div class="auth"><form class="form" id="fRe" novalidate>
    <h2>Esqueci a senha</h2><p class="mut">Enviaremos um link para você criar uma senha nova.</p>
    <label>E-mail<input id="re" type="email" autocomplete="email" inputmode="email"></label>
    <p class="err" id="rerr"></p>
    <button class="btn full" id="rbtn">Enviar link</button>
    <a class="btn ghost full" href="#entrar">Voltar</a></form></div>`;
  root.querySelector('#fRe').addEventListener('submit', e => {
    e.preventDefault();
    const em = root.querySelector('#re').value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) { root.querySelector('#rerr').textContent = 'Informe um e-mail válido.'; return; }
    busy(root.querySelector('#rbtn'), async () => {
      const { error } = await sb.auth.resetPasswordForEmail(em, { redirectTo: location.origin + '/app.html#nova-senha' });
      if (error) { root.querySelector('#rerr').textContent = traduzErro(error); return; }
      root.innerHTML = `<div class="auth">${hero('Link enviado', 'Confira seu e-mail (e o spam).')}<a class="btn full" href="#entrar">Voltar para entrar</a></div>`;
    });
  });
}

function novaSenha(root, sb, go, onLogin) {
  root.innerHTML = `<div class="auth"><form class="form" id="fNs" novalidate>
    <h2>Criar senha nova</h2>
    <label>Senha nova (mínimo 8 caracteres)<input id="n1" type="password" autocomplete="new-password"></label>
    <label>Confirmar senha<input id="n2" type="password" autocomplete="new-password"></label>
    <p class="err" id="nerr"></p><button class="btn full" id="nbtn">Salvar senha</button></form></div>`;
  root.querySelector('#fNs').addEventListener('submit', e => {
    e.preventDefault();
    const a = root.querySelector('#n1').value, b = root.querySelector('#n2').value, er = root.querySelector('#nerr');
    if (a.length < 8) { er.textContent = 'A senha precisa ter pelo menos 8 caracteres.'; return; }
    if (a !== b) { er.textContent = 'As senhas não conferem.'; return; }
    busy(root.querySelector('#nbtn'), async () => {
      const { error } = await sb.auth.updateUser({ password: a });
      if (error) { er.textContent = /session|missing/i.test(error.message) ? 'O link expirou. Peça um novo em "Esqueci a senha".' : traduzErro(error); return; }
      toast('Senha alterada.'); history.replaceState(null, '', location.pathname); await onLogin();
    });
  });
}

// Primeira vez depois do login (ou "Cliquei errado, quero trocar"): as mesmas 2 perguntas da página inicial.
// Se a pessoa já escolheu antes de criar a conta, aplica direto, sem perguntar de novo.
export function renderTipo(root, { rpc, onLogin, forcar = false }) {
  const p = perfilDesejado();
  const aplicar = async tipo => {
    await rpc('definir_tipo', { p_tipo: tipo });
    try { localStorage.removeItem('fs-perfil'); sessionStorage.removeItem('fs-email'); } catch (e) { /* */ }
    await onLogin();
  };
  if (!forcar && ['trabalhador', 'contratante', 'profissional', 'ambos'].includes(p)) {
    if (p === 'ambos') ambos.set(true);
    root.innerHTML = '<div class="auth"><p class="mut">Preparando seu cadastro…</p></div>';
    aplicar(p === 'ambos' ? 'trabalhador' : p).catch(e => { toast(traduzErro(e)); renderTipo(root, { rpc, onLogin, forcar: true }); });
    return;
  }
  root.innerHTML = '<div class="auth"><div class="escolha" data-escolha></div><p class="mut" style="margin-top:16px">Você pode trocar depois pelo botão no topo da tela.</p></div>';
  montarEscolha(root.querySelector('[data-escolha]'), { onEscolha: e => {
    if (e === 'servico') { location.href = '/profissionais'; return; }
    ambos.set(e === 'ambos');
    root.querySelector('[data-escolha]').innerHTML = '<p class="mut">Preparando seu cadastro…</p>';
    aplicar(e === 'ambos' ? 'trabalhador' : e).catch(x => toast(traduzErro(x)));
  } });
}
