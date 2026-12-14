// Telas de entrada: entrar, criar conta, esqueci a senha, nova senha e escolha do tipo de cadastro.
import { esc, toast, busy, traduzErro, textoPrecoProf } from './ui.js';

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
  root.innerHTML = `<div class="auth">${hero('Trabalho e oportunidades em Sinop.', p === 'contratante' ? 'Encontre reforço para o seu negócio em poucos cliques.' : p === 'profissional' ? 'Anuncie seus serviços e receba clientes no WhatsApp.' : 'Diárias perto de você, com regra clara para os dois lados.')}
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

function criar(root, sb, go, onLogin) {
  const pf = perfilDesejado();
  const sub = pf === 'profissional' ? `Anuncie seus serviços por ${textoPrecoProf()}.`
    : pf === 'contratante' ? 'Criar a conta é grátis. Você só paga ao liberar o contato de um trabalhador, ou assina o plano. Até 10/01/2027 os contatos são grátis para todos; depois, as 50 primeiras que publicarem vaga ganham 30 dias grátis.'
    : 'Criar a conta é grátis. Procurar diárias e encontrar profissionais não custa nada. Quem contrata diárias paga ao liberar um contato, e quem anuncia serviços paga R$ 5 por mês.';
  root.innerHTML = `<div class="auth">${hero('Crie sua conta', sub)}
  <form class="form" id="fUp" novalidate>
    <h2>Criar conta</h2>
    <label>E-mail<input id="ue" type="email" autocomplete="email" inputmode="email"></label>
    <label>Senha (mínimo 8 caracteres)<input id="up" type="password" autocomplete="new-password"></label>
    <label>Confirmar senha<input id="up2" type="password" autocomplete="new-password"></label>
    <label class="ck"><input type="checkbox" id="ut"> <span>Li e aceito os <a href="/legal/termos.html" target="_blank" rel="noopener">termos de uso</a> e a <a href="/legal/privacidade.html" target="_blank" rel="noopener">política de privacidade</a>.</span></label>
    <p class="err" id="uerr"></p>
    <button class="btn full" id="ubtn">Criar conta</button>
    <a class="btn ghost full" href="#entrar">Já tenho conta</a>
  </form></div>`;
  root.querySelector('#fUp').addEventListener('submit', e => {
    e.preventDefault();
    const em = root.querySelector('#ue').value.trim(), p1 = root.querySelector('#up').value, p2 = root.querySelector('#up2').value, er = root.querySelector('#uerr');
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
      const res = await Promise.race([sb.auth.signUp({ email: em, password: p1, options: { emailRedirectTo: location.origin + '/app.html' } }), demorou]);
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

// Primeira vez depois do login: escolher se vai trabalhar ou contratar.
export function renderTipo(root, { rpc, onLogin }) {
  const p = perfilDesejado();
  root.innerHTML = `<div class="auth"><h1>Como você vai usar o freelaSinop?</h1>
  <p class="mut">Você pode trocar quando quiser pelo botão no topo da tela: quem faz freela também pode contratar ou anunciar.</p>
  <div class="choice">
    <button type="button" data-tipo="trabalhador" ${p === 'trabalhador' ? 'style="border-color:var(--acc)"' : ''}><b>Quero trabalhar</b><span class="mut">Encontre diárias em Sinop nos dias em que você está livre. Grátis.</span></button>
    <button type="button" data-tipo="contratante" ${p === 'contratante' ? 'style="border-color:var(--acc)"' : ''}><b>Quero contratar</b><span class="mut">Empresa (CNPJ) ou pessoa física (CPF): publique vagas e libere o contato de quem quiser.<span data-camp></span></span></button>
    <button type="button" data-tipo="profissional" ${p === 'profissional' ? 'style="border-color:var(--acc)"' : ''}><b>Quero anunciar meus serviços</b><span class="mut">Eletricista, diarista, personal, jardineiro… Apareça para quem procura em Sinop por ${esc(textoPrecoProf())}.</span></button>
    <a class="buscar-prof" href="/profissionais"><b>Quero encontrar um profissional</b><span class="mut">Eletricista, encanador, diarista, jardineiro e mais de 40 serviços em Sinop. Veja a nota e chame no WhatsApp. Grátis.</span></a>
  </div></div>`;
  // campanha de lançamento: mostra enquanto houver vagas
  rpc('campanhas').then(cp => {
    const el = root.querySelector('[data-camp]');
    if (el && cp && cp.contatos_gratis_ate) { const [a, m, d] = String(cp.contatos_gratis_ate).split('-'); el.innerHTML = ` <b style="color:var(--acc)">🎁 Lançamento: contatos grátis para todos até ${esc(d + '/' + m)}.</b>`; }
    else if (el && cp && cp.contratantes_restantes > 0) el.innerHTML = ` <b style="color:var(--acc)">🎁 As 50 primeiras que publicarem vaga liberam contatos grátis por ${esc(String(cp.contratantes_dias))} dias. Restam ${esc(String(cp.contratantes_restantes))}.</b>`;
  }).catch(() => {});
  root.querySelectorAll('[data-tipo]').forEach(b => b.addEventListener('click', () => busy(b, async () => {
    await rpc('definir_tipo', { p_tipo: b.dataset.tipo });
    try { localStorage.removeItem('fs-perfil'); } catch (e) {}
    await onLogin();
  })));
}
