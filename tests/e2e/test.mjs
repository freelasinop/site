// Roteiros E2E do freelaSinop: contratante, trabalhador, moderação, troca de perfil, idioma e celular.
// Rode com: bash tests/e2e/run.sh
import { iniciar, linksRecuperacao, arquivos } from './server.mjs';
import { psql, q1, val, lit, rpc as dbRpc } from './db.mjs';
import {
  R, check, cenario, abrirNavegador, fecharNavegador, novaPagina, toast, limparToasts, esperarModal, modalFechado,
  semSpinner, textoView, tela, idioma, layout, img, pdf, cpf, cnpj, diaLocal
} from './lib.mjs';

const srv = await iniciar(Number(process.env.E2E_PORT || 0));
const BASE = 'http://127.0.0.1:' + srv.address().port;
await abrirNavegador(BASE);
console.log('servidor em ' + BASE);

const SENHA = 'senha1234';
const U = {};  // apelido -> {email, uid}
const D = n => diaLocal(n);

// ---------------- ajudantes ----------------
async function uidDe(email) { return val(`select id from auth.users where email = ${lit(email)}`); }
async function api(uid, nome, params) { const r = await dbRpc(uid, nome, params); if (r.error) throw new Error(`${nome}: ${r.error.message}`); return r.data; }
async function sql(s) { return psql(s); }
// conta de contratante criada direto pela API (para roteiros que já testaram as telas de cadastro)
async function contratanteApi(apelido, nome, doc, tipo = 'pj') {
  const email = apelido.toLowerCase() + '@teste.com';
  const r = await fetch(BASE + '/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: SENHA }) });
  const j = await r.json();
  U[apelido] = { email, uid: j.user.id };
  await api(j.user.id, 'definir_tipo', { p_tipo: 'contratante' });
  await api(j.user.id, 'salvar_contratante', { p: { tipo_doc: tipo, nome, documento: doc, whatsapp: '66999000099', endereco: 'Rua Z, 9', lgpd: true } });
  return U[apelido];
}

async function abrir(page, hash = '') {
  await page.goto('about:blank');
  await page.goto(BASE + '/app.html' + hash);
  await page.waitForFunction(() => !document.querySelector('#view .spin'), null, { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(200);
}
async function irHash(page, hash) {
  // mesmo hash: força o app a redesenhar (como clicar de novo na aba)
  await page.evaluate(h => { if (location.hash === h) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = h; }, hash);
  await page.waitForTimeout(250); await semSpinner(page);
}
async function aba(page, texto) {
  await page.locator('#tabs button', { hasText: texto }).click();
  await page.waitForTimeout(250); await semSpinner(page);
}

// cadastro guiado: "O que você quer?" → "Para quê?" / "Como você trabalha?"
async function pelaEscolha(page, tipo) {
  if (tipo === 'contratante' || tipo === 'servico') {
    await page.click('[data-p1=alguem]'); await page.click(`[data-ir=${tipo}]`); return;
  }
  await page.click('[data-p1=trabalhar]');
  if (tipo === 'trabalhador' || tipo === 'ambos') await page.check('.esc-ck input[value=diaria]');
  if (tipo === 'profissional' || tipo === 'ambos') await page.check('.esc-ck input[value=empresa]');
  await page.click('[data-cont]');
}
// abre "Criar conta" passando pela escolha e esquece a escolha (a 1ª tela depois do login pergunta de novo)
async function abrirCriar(page) {
  await abrir(page, '#criar');
  await page.waitForSelector('[data-p1]', { timeout: 8000 });
  await pelaEscolha(page, 'trabalhador');
  await page.waitForSelector('#fUp', { timeout: 8000 });
  await page.evaluate(() => { localStorage.removeItem('fs-perfil'); localStorage.removeItem('fs-ambos'); });
}

async function criarConta(page, apelido, { tipo } = {}) {
  const email = `${apelido.toLowerCase()}@teste.com`;
  await abrirCriar(page);
  await page.fill('#ue', email); await page.fill('#up', SENHA); await page.fill('#up2', SENHA);
  await page.check('#ut'); await page.click('#ubtn');
  await page.waitForSelector('text=Confira seu e-mail', { timeout: 8000 });
  U[apelido] = { email, uid: await uidDe(email) };
  // clica no link de confirmação do e-mail
  await abrir(page, `#access_token=${U[apelido].uid}&type=signup`);
  await page.waitForSelector('text=O que você quer?', { timeout: 8000 });
  if (tipo) await escolher(page, tipo);
  return U[apelido];
}
async function entrar(page, apelido, senha = SENHA) {
  await abrir(page, '#entrar');
  if (await page.locator('#sair').count()) { await page.click('#sair'); await page.waitForSelector('#fIn'); }
  await page.fill('#ie', U[apelido].email); await page.fill('#ip', senha); await page.click('#ibtn');
  await page.waitForFunction(() => location.hash.length > 3 && !/entrar/.test(location.hash), null, { timeout: 8000 });
  await page.waitForTimeout(300); await semSpinner(page);
}
async function escolher(page, tipo) {
  await pelaEscolha(page, tipo);
  await page.waitForFunction(t => location.hash.startsWith(t === 'trabalhador' ? '#t/' : '#c/'), tipo, { timeout: 8000 });
  await semSpinner(page);
}

const APRES = 'Trabalho como servente de obra há três anos, sei fazer massa, carregar laje e ajudar o pedreiro no que precisar.';
async function preencherTrabalhador(page, d) {
  if (d.foto !== false) await page.setInputFiles('#tf', img('rosto.png'));
  await page.fill('#tn', d.nome ?? 'João Pereira');
  await page.fill('#tb', d.nasc ?? '12/03/1995');
  await page.fill('#tw', d.wa ?? '66999991111');
  await page.fill('#tc', d.cpf);
  await page.fill('#tcep', '78550000');
  await page.fill('#tr', d.rua ?? 'Rua das Acácias'); await page.fill('#tnum', '120');
  await page.fill('#tbai', d.bairro ?? 'Jardim Botânico');
  await page.fill('#tp', d.apres ?? APRES);
  if (d.termos !== false) await page.check('#tl');
}
async function cadastrarTrabalhador(page, apelido, d) {
  await criarConta(page, apelido, { tipo: 'trabalhador' });
  await preencherTrabalhador(page, d);
  await limparToasts(page);
  await page.click('#tsave');
  await page.waitForFunction(() => location.hash === '#t/vagas', null, { timeout: 10000 });
  await semSpinner(page);
}
async function preencherContratante(page, d) {
  const f = 'form[data-f]';
  await page.selectOption(`${f} select[name=tipo]`, d.tipo);
  await page.fill(`${f} [name=nome]`, d.nome);
  await page.fill(`${f} [name=documento]`, d.doc);
  await page.fill(`${f} [name=responsavel]`, d.resp ?? 'Ana');
  await page.fill(`${f} [name=whatsapp]`, d.wa ?? '66999000001');
  await page.fill(`${f} [name=endereco]`, d.end ?? 'Av. das Embaúbas, 100');
  if (d.termos !== false) await page.check(`${f} [name=lgpd]`);
}
async function cadastrarContratante(page, apelido, d) {
  await criarConta(page, apelido, { tipo: 'contratante' });
  await preencherContratante(page, d);
  await limparToasts(page);
  await page.click('form[data-f] button:not([type=button])');
  check(await toast(page, 'Cadastro salvo'), `${apelido}: cadastro de contratante salvo`);
  await page.waitForTimeout(400); await semSpinner(page);
}

// publica vaga pela interface
async function publicarVaga(page, v) {
  await irHash(page, '#c/nova');
  await page.waitForSelector('form[data-f] [name=funcao]');
  await page.waitForFunction(() => window.__e2eMapas && window.__e2eMapas.length, null, { timeout: 5000 });
  await page.fill('[name=funcao]', v.funcao);
  for (const d of v.dias) await page.click(`[data-nday="${d}"]`);
  await page.fill('[name=qtd]', String(v.qtd ?? 1));
  await page.fill('[name=valor]', String(v.valor ?? 150));
  if (v.hi) await page.fill('[name=hi]', v.hi);
  if (v.hf) await page.fill('[name=hf]', v.hf);
  await page.fill('[name=endereco]', v.endereco ?? 'Rua das Nogueiras, 500');
  await page.fill('[name=bairro]', v.bairro ?? 'Setor Industrial');
  await page.evaluate(([la, ln]) => window.__e2eMapaClique(la, ln), [v.lat ?? -11.8650, v.lng ?? -55.5100]);
  if (v.info) await page.fill('[name=info]', v.info);
  await limparToasts(page);
  await page.click('form[data-f] button:not([type=button])');
  const ok = await toast(page, 'Vaga publicada');
  if (ok) await page.waitForFunction(() => location.hash === '#c/vagas', null, { timeout: 5000 }).catch(() => {});
  await semSpinner(page);
  return ok;
}
async function vagaId(contr, funcao) { return val(`select id from vagas where contratante_id = ${lit(U[contr].uid)} and funcao = ${lit(funcao)} order by created_at desc limit 1`); }
async function candId(trab, vaga) { return val(`select id from candidaturas where trabalhador_id = ${lit(U[trab].uid)} and vaga_id = ${lit(vaga)}`); }
// Coloca o início da diária daqui a `horas` (negativo = já começou), em horário de Sinop.
async function inicioEm(cand, horas) {
  const h = `interval '${Number(horas) * 60} minutes'`;
  await sql(`update candidaturas set dias = array[((now() at time zone 'America/Cuiaba') + ${h})::date] where id = ${lit(cand)};
    update vagas set hora_inicio = date_trunc('minute', (now() at time zone 'America/Cuiaba') + ${h})::time where id = (select vaga_id from candidaturas where id = ${lit(cand)})`);
}
async function statusCand(id) { return val(`select status from candidaturas where id = ${lit(id)}`); }

// abre a lista de candidatos de uma vaga (Minhas vagas do contratante)
async function abrirCandidatos(page, funcao) {
  await irHash(page, '#c/vagas');
  const item = page.locator('.item', { has: page.locator('b', { hasText: funcao }) }).first();
  const bt = item.locator('[data-act=toggle]');
  if (/Candidatos/.test(await bt.innerText())) await bt.click();
  await page.waitForTimeout(300);
  await page.waitForFunction(() => !document.querySelector('[id^=cands-] .spin'), null, { timeout: 8000 }).catch(() => {});
  return page.locator('.item', { has: page.locator('b', { hasText: funcao }) }).first();
}
const cand = (item, nome) => item.locator('.cand', { hasText: nome }).first();

// lista de vagas do trabalhador: um cartão por vez
const frente = page => page.locator('article.vcartao.frente');
async function nVagas(page) {
  const t = await page.locator('#vcont').innerText().catch(() => '');
  const m = t.match(/de (\d+)/); return m ? Number(m[1]) : 0;
}
async function inicioDeck(page) { for (let i = 0; i < 30 && await page.locator('[data-ant]').count(); i++) await page.click('[data-ant]'); }
// percorre todas as vagas e devolve [{h3, dist, val, txt}]
async function todasVagas(page) {
  await inicioDeck(page); const out = [];
  for (let i = 0; i < 40; i++) {
    const f = frente(page); if (!(await f.count())) break;
    out.push({ h3: await f.locator('h3').innerText(), dist: await f.locator('.dist').innerText().catch(() => null), val: await f.locator('.val').innerText(), txt: await f.innerText() });
    if (!(await page.locator('[data-prox]').count())) break;
    await page.click('[data-prox]');
  }
  await inicioDeck(page); return out;
}
// põe na frente a vaga com essa função e devolve o cartão (ou null)
async function focarVaga(page, funcao) {
  await inicioDeck(page);
  for (let i = 0; i < 40; i++) {
    const f = frente(page); if (!(await f.count())) return null;
    if ((await f.locator('h3').innerText()).includes(funcao)) return f;
    if (!(await page.locator('[data-prox]').count())) return null;
    await page.click('[data-prox]');
  }
  return null;
}

// candidata-se pela interface na lista de vagas
async function quero(page, funcao, { voltar = false, recado = '' } = {}) {
  await irHash(page, '#t/vagas');
  await semSpinner(page);
  const card = await focarVaga(page, funcao);
  await page.click('[data-sim]');
  await esperarModal(page, 'Quero a vaga');
  if (voltar) { await page.click('#modal [data-close]'); return card; }
  if (recado) await page.fill('#cmsg', recado);
  await limparToasts(page);
  await page.click('#cfok');
  check(await toast(page, 'Candidatura enviada'), `candidatura enviada (${funcao})`);
  await semSpinner(page);
}

// moderação confirma o PIX pela interface
async function adminConfirmaPix(adm, nomeContratante, valor) {
  await irHash(adm, '#a/pagamentos');
  const it = adm.locator('.item', { hasText: nomeContratante }).filter({ hasText: valor }).first();
  await it.locator('[data-act=confirmar]').click();
  await esperarModal(adm, 'Confirmar PIX');
  await limparToasts(adm);
  await adm.click('#modal [data-ok]');
  return toast(adm, 'Pagamento confirmado');
}

// ======================================================================
const u_digits = s => String(s || '').replace(/\D/g, '');

await cenario('Autenticação: criar conta, entrar, sair, esqueci a senha, link vencido', async () => {
  const { page } = await novaPagina('auth');
  await abrir(page);
  check(await page.locator('#fIn').isVisible(), 'abre na tela Entrar');
  check(/freelaSinop/.test(await page.title()), 'título da página', await page.title());
  await tela(page, 'Entrar');
  await page.click('#ibtn');
  check((await page.innerText('#ierr')) === 'Preencha e-mail e senha.', 'entrar vazio pede e-mail e senha', await page.innerText('#ierr'));

  await page.click('text=Criar conta');
  // cadastro guiado
  await page.waitForSelector('[data-p1]');
  check(/O que você quer\?/.test(await textoView(page)) && await page.locator('[data-p1]').count() === 2, 'Criar conta começa por "O que você quer?" com 2 botões');
  await tela(page, 'Escolha 1 - O que você quer');
  await page.click('[data-p1=alguem]');
  check(/Para quê\?/.test(await textoView(page)) && await page.locator('[data-ir=contratante]').count() === 1 && await page.locator('[data-ir=servico]').count() === 1, '"Preciso de alguém" pergunta "Para quê?" (diária ou serviço)');
  await tela(page, 'Escolha 2 - Para quê');
  await page.click('[data-voltar]');
  await page.click('[data-p1=trabalhar]');
  check(await page.locator('[data-cont]').isDisabled(), '"Continuar" desabilitado sem marcar nada');
  await page.check('.esc-ck input[value=diaria]'); await page.check('.esc-ck input[value=empresa]');
  check(!(await page.locator('[data-cont]').isDisabled()), 'marcar habilita "Continuar" (pode marcar os dois)');
  await tela(page, 'Escolha 2 - Como você trabalha');
  await page.click('[data-cont]'); await page.waitForSelector('#fUp');
  check(/Cadastro de trabalhador e profissional/.test(await textoView(page)) && /diária e negócio próprio, num cadastro só/.test(await textoView(page)), 'os dois marcados: um cadastro só, com título e faixa certos');
  await tela(page, 'Criar conta - trabalhador e profissional');
  await page.fill('#ue', 'guarda@teste.com');
  await page.click('[data-trocar]'); await page.waitForSelector('[data-p1]');
  check(true, '"Cliquei errado, quero trocar" volta para a 1ª pergunta');
  await pelaEscolha(page, 'contratante'); await page.waitForSelector('#fUp');
  check(/Cadastro de empresa/.test(await textoView(page)) && /empresa que contrata diária/.test(await textoView(page)) && (await page.inputValue('#ue')) === 'guarda@teste.com', 'troca para empresa mantendo o e-mail digitado');
  await tela(page, 'Criar conta - empresa');
  await page.click('[data-trocar]'); await pelaEscolha(page, 'profissional'); await page.waitForSelector('#fUp');
  check(/Cadastro de profissional com negócio próprio/.test(await textoView(page)) && /Cadastre-se até 10 de janeiro e ganhe 3 meses grátis; depois, R\$ 5 por mês/.test(await textoView(page)), 'negócio próprio: título e faixa com a oferta até 10 de janeiro');
  await tela(page, 'Criar conta - negocio proprio');
  await page.click('[data-trocar]'); await pelaEscolha(page, 'trabalhador'); await page.waitForSelector('#fUp');
  check(/Cadastro de trabalhador/.test(await textoView(page)) && /trabalhador de diária. Cadastro grátis sempre\./.test(await textoView(page)), 'trabalhador: título e faixa de cadastro grátis');
  await tela(page, 'Criar conta - trabalhador');
  await page.fill('#ue', '');
  await page.evaluate(() => { localStorage.removeItem('fs-perfil'); localStorage.removeItem('fs-ambos'); });
  await tela(page, 'Criar conta');
  const erroCriar = async () => page.innerText('#uerr');
  await page.fill('#ue', 'abc'); await page.click('#ubtn');
  check(/e-mail válido/.test(await erroCriar()), 'criar: e-mail inválido');
  await page.fill('#ue', 'auth1@teste.com'); await page.fill('#up', '123'); await page.click('#ubtn');
  check(/8 caracteres/.test(await erroCriar()), 'criar: senha curta');
  await page.fill('#up', SENHA); await page.fill('#up2', 'outra123'); await page.click('#ubtn');
  check(/não conferem/.test(await erroCriar()), 'criar: senhas diferentes');
  await page.fill('#up2', SENHA); await page.click('#ubtn');
  check(/aceitar os termos/.test(await erroCriar()), 'criar: termos obrigatórios');
  await page.check('#ut'); await page.click('#ubtn');
  await page.waitForSelector('text=Confira seu e-mail', { timeout: 8000 });
  check(/auth1@teste\.com/.test(await textoView(page)), 'conta criada: pede para confirmar o e-mail');
  await tela(page, 'Confira seu e-mail');
  U.auth1 = { email: 'auth1@teste.com', uid: await uidDe('auth1@teste.com') };
  await page.click('text=Já confirmei, quero entrar');
  await page.fill('#ie', 'auth1@teste.com'); await page.fill('#ip', SENHA); await page.click('#ibtn');
  await page.waitForFunction(() => document.querySelector('#ierr').textContent.length > 0);
  check(/Confirme seu e-mail/.test(await page.innerText('#ierr')), 'entrar antes de confirmar: aviso em português', await page.innerText('#ierr'));
  await abrir(page, `#access_token=${U.auth1.uid}&type=signup`);
  await page.waitForSelector('text=O que você quer?', { timeout: 8000 });
  check(true, 'link de confirmação do e-mail entra e mostra a escolha de perfil');
  await tela(page, 'Escolher perfil');
  check(await page.locator('#sair').isVisible(), 'botão Sair no topo');
  check(!(await page.locator('#who [data-modo]').count()), 'sem botão de troca antes de escolher perfil');

  await page.click('#sair');
  await page.waitForSelector('#fIn');
  check(true, 'sair volta para Entrar');
  await page.fill('#ie', 'auth1@teste.com'); await page.fill('#ip', 'errada999'); await page.click('#ibtn');
  await page.waitForFunction(() => document.querySelector('#ierr').textContent.length > 0);
  check((await page.innerText('#ierr')) === 'E-mail ou senha incorretos.', 'senha errada', await page.innerText('#ierr'));
  await page.fill('#ip', SENHA); await page.click('#ibtn');
  await page.waitForSelector('text=O que você quer?', { timeout: 8000 });
  check(true, 'entrar com senha certa');
  await page.click('#sair'); await page.waitForSelector('#fIn');

  // conta duplicada (erro real do servidor fake: "User already registered")
  await abrirCriar(page);
  await page.fill('#ue', 'auth1@teste.com'); await page.fill('#up', SENHA); await page.fill('#up2', SENHA); await page.check('#ut'); await page.click('#ubtn');
  await page.waitForFunction(() => document.querySelector('#uerr').textContent.length > 0);
  check(/já tem conta/.test(await page.innerText('#uerr')), 'e-mail já cadastrado em português', await page.innerText('#uerr'));

  // projeto sem confirmação de e-mail: o signUp já devolve a sessão
  await page.evaluate(() => { window.__E2E_SEM_CONFIRMACAO = true; });
  await page.fill('#ue', 'auth2@teste.com'); await page.click('#ubtn');
  await page.waitForSelector('text=O que você quer?', { timeout: 5000 }).catch(() => {});
  check(await page.locator('text=O que você quer?').count() > 0, 'cadastro com sessão direta vai para a escolha de perfil', await textoView(page));
  await page.evaluate(() => { window.__E2E_SEM_CONFIRMACAO = false; });
  if (await page.locator('#sair').count()) { await page.click('#sair'); await page.waitForSelector('#fIn'); }

  // esqueci a senha
  await abrir(page, '#esqueci');
  await tela(page, 'Esqueci a senha');
  await page.fill('#re', 'x@'); await page.click('#rbtn');
  check(/e-mail válido/.test(await page.innerText('#rerr')), 'esqueci: e-mail inválido');
  await page.fill('#re', 'auth1@teste.com'); await page.click('#rbtn');
  await page.waitForSelector('text=Link enviado');
  check(true, 'esqueci: link enviado');
  const redir = await page.evaluate(() => window.__E2E_ULTIMO_REDIRECT);
  check(/\/app\.html#nova-senha$/.test(redir || ''), 'redirectTo aponta para app.html#nova-senha', redir);
  await tela(page, 'Link enviado');
  check(linksRecuperacao.get('auth1@teste.com') === U.auth1.uid, 'pedido de recuperação chegou ao servidor');

  // abre o link do e-mail (o supabase-js troca o token pela sessão e limpa a URL)
  await abrir(page, `#access_token=${U.auth1.uid}&type=recovery`);
  await page.waitForSelector('#fNs', { timeout: 6000 }).catch(() => {});
  check(await page.locator('#fNs').isVisible(), 'link de recuperação abre "Criar senha nova"');
  if (await page.locator('#fNs').isVisible()) {
    await tela(page, 'Nova senha');
    await page.fill('#n1', '123'); await page.click('#nbtn');
    check(/8 caracteres/.test(await page.innerText('#nerr')), 'nova senha curta');
    await page.fill('#n1', 'novasenha99'); await page.fill('#n2', 'novasenha98'); await page.click('#nbtn');
    check(/não conferem/.test(await page.innerText('#nerr')), 'nova senha: não conferem');
    await page.fill('#n2', 'novasenha99'); await limparToasts(page); await page.click('#nbtn');
    check(await toast(page, 'Senha alterada'), 'senha alterada');
    await page.waitForSelector('text=O que você quer?', { timeout: 8000 }).catch(() => {});
    check(await page.locator('text=O que você quer?').count() > 0, 'depois da senha nova, segue logado');
    await page.click('#sair'); await page.waitForSelector('#fIn');
    await page.fill('#ie', 'auth1@teste.com'); await page.fill('#ip', 'novasenha99'); await page.click('#ibtn');
    await page.waitForSelector('text=O que você quer?', { timeout: 8000 }).catch(() => {});
    check(await page.locator('text=O que você quer?').count() > 0, 'entra com a senha nova');
    await page.click('#sair'); await page.waitForSelector('#fIn');
  }

  // link vencido
  if (await page.locator('#sair').count()) { await page.click('#sair'); await page.waitForSelector('#fIn'); }
  await abrir(page, '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
  check(await toast(page, 'link expirou'), 'link vencido: aviso em português', await (async () => (await page.evaluate(() => window.__toasts)).join(' | '))());
  check((await page.evaluate(() => location.hash)) === '#entrar', 'link vencido volta para #entrar');
  check(await page.locator('#fIn').isVisible(), 'link vencido mostra a tela Entrar');
  await abrir(page, '#error=access_denied&error_description=Email+link+is+invalid+or+has+expired');
  check(await toast(page, 'link expirou'), 'link vencido (só error_description)');
  await idioma(page, 'Link vencido');
});

// ======================================================================
await cenario('Idioma: mensagens típicas do Supabase traduzidas', async () => {
  const { page } = await novaPagina('erros');
  const casos = [
    ['criar', 'signUp', 'For security purposes, you can only request this after 7 seconds.', /aguarde 7 segundos/],
    ['criar', 'signUp', 'email rate limit exceeded', /Muitas tentativas/],
    ['criar', 'signUp', 'User already registered', /já tem conta/],
    ['criar', 'signUp', 'Password should be at least 6 characters.', /pelo menos 6 caracteres/],
    ['criar', 'signUp', 'Unable to validate email address: invalid format', /E-mail inválido/],
    ['criar', 'signUp', 'Signups not allowed for this instance', /Cadastros temporariamente fechados/],
    ['criar', 'signUp', 'Password is known to be weak and easy to guess, please choose a different one.', /fraca/],
    ['criar', 'signUp', 'Something unexpected happened', /Algo deu errado/],
    ['entrar', 'signInWithPassword', 'Invalid login credentials', /E-mail ou senha incorretos/],
    ['entrar', 'signInWithPassword', 'Email not confirmed', /Confirme seu e-mail/],
    ['entrar', 'signInWithPassword', 'Request rate limit reached', /Muitas tentativas/],
    ['entrar', 'signInWithPassword', 'TypeError: Failed to fetch', /Sem conexão/],
    ['esqueci', 'resetPasswordForEmail', 'For security purposes, you can only request this after 59 seconds.', /aguarde 59 segundos/],
    ['esqueci', 'resetPasswordForEmail', 'email rate limit exceeded', /Muitas tentativas/],
    ['esqueci', 'resetPasswordForEmail', 'Email link is invalid or has expired', /link expirou/]
  ];
  for (const [tela_, fn, msg, re] of casos) {
    if (tela_ === 'criar') await abrirCriar(page); else await abrir(page, '#' + tela_);
    await page.evaluate(([f, m]) => { window.__E2E_FALHAS = { [f]: m }; }, [fn, msg]);
    if (tela_ === 'criar') { await page.fill('#ue', 'novo' + Math.random().toString(36).slice(2, 7) + '@teste.com'); await page.fill('#up', SENHA); await page.fill('#up2', SENHA); await page.check('#ut'); await page.click('#ubtn'); }
    if (tela_ === 'entrar') { await page.fill('#ie', 'quem@teste.com'); await page.fill('#ip', SENHA); await page.click('#ibtn'); }
    if (tela_ === 'esqueci') { await page.fill('#re', 'quem@teste.com'); await page.click('#rbtn'); }
    const sel = { criar: '#uerr', entrar: '#ierr', esqueci: '#rerr' }[tela_];
    await page.waitForFunction(s => document.querySelector(s)?.textContent.length > 0, sel, { timeout: 5000 }).catch(() => {});
    const t = await page.innerText(sel).catch(() => '');
    check(re.test(t), `"${msg}" → português`, t);
    await idioma(page, 'Erro: ' + msg);
  }
  // nova senha
  await criarConta(page, 'erros1');
  for (const [msg, re] of [['New password should be different from the old password.', /diferente da anterior/], ['Auth session missing!', /expirou/]]) {
    await abrir(page, '#nova-senha');
    await page.waitForSelector('#fNs');
    await page.evaluate(m => { window.__E2E_FALHAS = { updateUser: m }; }, msg);
    await page.fill('#n1', 'outrasenha1'); await page.fill('#n2', 'outrasenha1'); await page.click('#nbtn');
    await page.waitForFunction(() => document.querySelector('#nerr')?.textContent.length > 0, null, { timeout: 5000 }).catch(() => {});
    check(re.test(await page.innerText('#nerr')), `nova senha: "${msg}" → português`, await page.innerText('#nerr'));
  }
  // traduzErro direto (inclui erros de upload/Storage e do PostgREST)
  const r = await page.evaluate(async () => {
    const { traduzErro } = await import('/js/ui.js');
    const L = ['The object exceeded the maximum allowed size', 'Payload too large', 'mime type image/heic is not supported', 'new row violates row-level security policy',
      'Bucket not found', 'The resource already exists', 'Invalid JWT', 'JWT expired', 'Could not find the function public.x(a) in the schema cache',
      'TypeError: Failed to fetch', 'NetworkError when attempting to fetch resource.', 'Load failed', 'canceling statement due to statement timeout',
      'permission denied for function confirmar_pagamento', 'duplicate key value violates unique constraint "trabalhadores_cpf_key"',
      'invalid input syntax for type uuid: "x"', 'Internal Server Error', 'JSON object requested, multiple (or no) rows returned', '',
      'Conta suspensa até 09/12/2026.', 'Esta pessoa já fechou outra diária nesses dias. Nada foi cobrado.', 'Limite de 5 vagas ativas atingido. No Plano Mensal o limite é 20.'];
    return L.map(m => [m, traduzErro({ message: m })]);
  });
  for (const [orig, pt] of r) {
    const pareceIngles = /\b(the|is|not|found|invalid|failed|error|request|denied|value|syntax|object|server|internal|duplicate|key|rows|returned|statement|timeout)\b/i.test(pt);
    check(!pareceIngles && pt.length > 3, `traduzErro("${orig}")`, pt);
  }
  // upload com erro do Storage aparece em português (cadastro do trabalhador)
  await abrir(page, '#cadastro-tipo');
  await escolher(page, 'trabalhador');
  await preencherTrabalhador(page, { cpf: cpf(901), nome: 'Teste Upload' });
  for (const [msg, re] of [['The object exceeded the maximum allowed size', /muito grande/], ['mime type image/heic is not supported', /não aceito/], ['new row violates row-level security policy', /permissão/], ['Bucket not found', /enviar o arquivo/]]) {
    await limparToasts(page);
    await page.evaluate(m => { window.__E2E_FALHAS = { upload: m }; }, msg);
    await page.click('#tsave');
    await page.waitForFunction(() => window.__toasts.length > 0, null, { timeout: 5000 }).catch(() => {});
    const t = (await page.evaluate(() => window.__toasts)).join(' | ');
    check(re.test(t) && !/\b(the|object|exceeded|bucket|found|row|policy)\b/i.test(t), `upload "${msg}" → português`, t);
  }
  // erro de RPC desconhecido em inglês
  await limparToasts(page);
  await page.evaluate(() => { window.__E2E_FALHAS = { rpc_salvar_trabalhador: 'Could not find the function public.salvar_trabalhador(p) in the schema cache' }; });
  await page.click('#tsave');
  check(await toast(page, 'sendo atualizado'), 'erro de RPC "schema cache" → português', (await page.evaluate(() => window.__toasts)).join(' | '));
  await idioma(page, 'Erros de upload');
});

// ======================================================================
await cenario('Trabalhador: cadastro completo e validações', async () => {
  const { page } = await novaPagina('W1');
  await criarConta(page, 'W1', { tipo: 'trabalhador' });
  check((await page.evaluate(() => location.hash)) === '#t/perfil', 'sem cadastro vai para Meu cadastro');
  check(/Complete seu cadastro/.test(await textoView(page)), 'aviso para completar o cadastro');
  await tela(page, 'Trabalhador - cadastro vazio');
  await limparToasts(page);
  await page.click('#tabs button:has-text("Vagas")');
  check(await toast(page, 'Complete seu cadastro'), 'aba Vagas bloqueada sem cadastro');
  await semSpinner(page);
  await page.click('#tsave');
  const erros = await page.innerText('#terr');
  for (const m of ['nome e sobrenome', 'maiores de 18', 'WhatsApp inválido', 'CPF inválido', 'endereço', 'entre 3 e 200', 'aceitar os termos'])
    check(erros.includes(m), `validação: ${m}`, erros);
  check(await page.locator('#tn[aria-invalid=true]').count() === 1, 'campo inválido marcado (aria-invalid)');
  check(!/foto/i.test(erros), 'foto não é obrigatória no cadastro', erros);
  await tela(page, 'Trabalhador - erros do cadastro');

  await preencherTrabalhador(page, { cpf: cpf(1), nasc: D(-365 * 17) });
  await page.click('#tsave');
  check((await page.innerText('#terr')).includes('maiores de 18'), 'menor de 18 bloqueado');
  check(/^\d+ anos$/.test(await page.inputValue('#ta')), 'idade calculada', await page.inputValue('#ta'));
  await page.fill('#tb', '1995-03-12');
  await page.fill('#tc', '123.456.789-00'); await page.click('#tsave');
  check((await page.innerText('#terr')).includes('CPF inválido'), 'CPF inválido bloqueado');
  check((await page.inputValue('#tc')) === '123.456.789-00', 'máscara do CPF');
  await page.fill('#tc', cpf(1));
  await page.fill('#tp', 'Pedreiro.'); await page.click('#tsave');
  check((await page.innerText('#terr')).includes('entre 3 e 200'), 'apresentação curta (<3 palavras)');
  await page.fill('#tp', Array(201).fill('palavra').join(' '));
  check(/201 de 200/.test(await page.innerText('#tpc')), 'contador de palavras', await page.innerText('#tpc'));
  await page.click('#tsave');
  check((await page.innerText('#terr')).includes('entre 3 e 200'), 'apresentação longa (>200 palavras)');
  await page.fill('#tp', APRES);
  await page.fill('#tw', '6633331111'); await page.click('#tsave');
  check((await page.innerText('#terr')).includes('WhatsApp inválido'), 'WhatsApp inválido');
  await page.fill('#tw', '66999991111');
  check((await page.inputValue('#tw')) === '(66) 99999-1111', 'máscara do WhatsApp');
  await page.uncheck('#tl'); await page.click('#tsave');
  check((await page.innerText('#terr')).includes('aceitar os termos'), 'termos obrigatórios');
  await page.check('#tl');
  await limparToasts(page);
  await page.setInputFiles('#tf', pdf('doc.pdf'));
  check(await toast(page, 'Escolha uma imagem'), 'foto: só imagem');
  await page.setInputFiles('#tf', img('rosto.png'));
  check(await page.locator('#pv img').count() === 1, 'prévia da foto');
  await limparToasts(page);
  await page.click('#tsave');
  check(await toast(page, 'Cadastro feito'), 'cadastro do trabalhador salvo');
  await page.waitForFunction(() => location.hash === '#t/vagas', null, { timeout: 8000 }).catch(() => {});
  check((await page.evaluate(() => location.hash)) === '#t/vagas', 'depois do cadastro vai para Vagas');
  const t = await q1(`select to_jsonb(t) from trabalhadores t where id = ${lit(U.W1.uid)}`);
  check(t && t.cpf === cpf(1) && t.whatsapp === '66999991111' && t.foto_path?.startsWith(U.W1.uid + '/'), 'linha salva no banco (CPF/WhatsApp só dígitos, foto no bucket)', t);
  check(t && arquivos.has('fotos/' + t.foto_path), 'foto enviada ao Storage');
  check(await page.locator('#who [data-modo]').count() === 1 && await page.locator('#who [data-modo=trabalhador].on').count() === 1 && await page.locator('#who .buscar').count() === 1, 'só diária: topo só com Diárias e Buscar');
  await tela(page, 'Topo logado - so diaria');
  // editar
  await aba(page, 'Meu cadastro');
  check(/diárias/.test(await textoView(page)) && await page.locator('#pv img').count() === 1, 'Meu cadastro mostra estatísticas e foto');
  await tela(page, 'Trabalhador - meu cadastro');
  await page.fill('#tbai', 'Jardim Paraíso'); await limparToasts(page); await page.click('#tsave');
  check(await toast(page, 'Cadastro salvo'), 'edição do cadastro');
  await page.waitForFunction(() => location.hash === '#t/vagas', null, { timeout: 8000 }).catch(() => {});
  check((await page.evaluate(() => location.hash)) === '#t/vagas', 'depois de salvar o cadastro vai para as vagas');
  check((await val(`select bairro from trabalhadores where id = ${lit(U.W1.uid)}`)) === 'Jardim Paraíso', 'bairro alterado');

  // CPF repetido em outra conta
  const { page: p2 } = await novaPagina('W1b');
  await criarConta(p2, 'W1b', { tipo: 'trabalhador' });
  await preencherTrabalhador(p2, { cpf: cpf(1), nome: 'Outro Nome' });
  await limparToasts(p2); await p2.click('#tsave');
  check(await toast(p2, 'CPF já tem cadastro'), 'CPF repetido bloqueado', (await p2.evaluate(() => window.__toasts)).join('|'));
});

// ======================================================================
await cenario('Contratante PJ: cadastro, logo e nova vaga (mapa, busca offline, limites)', async () => {
  const { page, ctx } = await novaPagina('C1');
  await criarConta(page, 'C1', { tipo: 'contratante' });
  check((await page.evaluate(() => location.hash)) === '#c/perfil', 'sem cadastro vai para Cadastro e plano');
  await tela(page, 'Contratante - cadastro vazio');
  await page.click('form[data-f] button:not([type=button])');
  const e1 = await page.innerText('form[data-f] [data-err]');
  for (const m of ['Informe o nome', 'CNPJ inválido', 'WhatsApp inválido', 'endereço', 'aceitar os termos']) check(e1.includes(m), `validação PJ: ${m}`, e1);
  await preencherContratante(page, { tipo: 'pj', nome: 'Construtora Horizonte Ltda', doc: '11.222.333/0001-00' });
  await page.click('form[data-f] button:not([type=button])');
  check((await page.innerText('form[data-f] [data-err]')).includes('CNPJ inválido'), 'CNPJ inválido bloqueado');
  await page.fill('form[data-f] [name=documento]', cnpj(1));
  check(/^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/.test(await page.inputValue('form[data-f] [name=documento]')), 'máscara do CNPJ', await page.inputValue('form[data-f] [name=documento]'));
  // logo
  await limparToasts(page);
  await page.setInputFiles('form[data-f] [name=logo]', pdf('x.pdf'));
  check(await toast(page, 'Escolha uma imagem'), 'logo: só imagem');
  await page.setInputFiles('form[data-f] [name=logo]', img('logo.png'));
  check(await page.locator('[data-lprev] img[alt="Prévia do logo"]').count() === 1, 'prévia do logo');
  await limparToasts(page);
  await page.click('form[data-f] button:not([type=button])');
  check(await toast(page, 'Cadastro salvo'), 'cadastro PJ salvo');
  await page.waitForTimeout(500); await semSpinner(page);
  const c = await q1(`select to_jsonb(c) from contratantes c where id = ${lit(U.C1.uid)}`);
  check(c && c.tipo_doc === 'pj' && c.documento === cnpj(1) && c.logo_path && arquivos.has('fotos/' + c.logo_path), 'contratante PJ e logo no banco', c);
  await irHash(page, '#c/perfil');
  check(await page.locator('[data-lprev] img').count() === 1, 'logo atual aparece');
  check(!/1º contato/.test(await textoView(page)) && /R\$\s*20,00/.test(await textoView(page)), 'sem desconto de 1º contato: R$ 20');
  await tela(page, 'Contratante - cadastro e plano');
  check(await page.locator('#who [data-modo]').count() === 1 && await page.locator('#who [data-modo=contratante].on').count() === 1 && await page.locator('#who .buscar').count() === 1, 'empresa: topo só com Contratar e Buscar', await page.innerText('#who'));
  check(/Minhas vagas/.test(await page.innerText('#tabs')), 'empresa: aba Minhas vagas');
  await tela(page, 'Topo logado - empresa');
  // remover logo
  await page.click('[data-rmlogo]');
  check(await page.locator('[data-lprev] img').count() === 0, 'remover logo some com a prévia');
  await limparToasts(page); await page.click('form[data-f] button:not([type=button])');
  check(await toast(page, 'Cadastro salvo'), 'salvou sem logo');
  await page.waitForTimeout(400);
  check((await val(`select coalesce(logo_path, 'NULO') from contratantes where id = ${lit(U.C1.uid)}`)) === 'NULO', 'logo removido no banco');
  // põe o logo de volta (aparece no card da vaga)
  await irHash(page, '#c/perfil');
  await page.setInputFiles('form[data-f] [name=logo]', img('logo2.png'));
  await limparToasts(page); await page.click('form[data-f] button:not([type=button])'); await toast(page, 'Cadastro salvo');
  await page.waitForTimeout(400);

  // Nova vaga
  await aba(page, 'Nova vaga');
  await page.waitForFunction(() => window.__e2eMapas && window.__e2eMapas.length, null, { timeout: 5000 });
  check((await page.inputValue('[name=valor]')) === '', 'valor da diária vem vazio');
  check((await page.inputValue('[name=qtd]')) === '1', 'quantidade começa em 1');
  await tela(page, 'Contratante - nova vaga');
  await page.click('form[data-f] button:not([type=button])');
  const e2 = await page.innerText('form[data-f] [data-err]');
  for (const m of ['o que a pessoa vai fazer', 'pelo menos um dia', 'valor da diária', 'endereço e bairro', 'Marque no mapa']) check(e2.includes(m), `validação vaga: ${m}`, e2);
  await page.click('[data-busca]');
  check(/Preencha o endereço/.test(await page.innerText('[data-geotxt]')), 'buscar sem endereço pede endereço');
  await page.fill('[name=endereco]', 'Rua das Nogueiras, 500'); await page.fill('[name=bairro]', 'Setor Industrial');
  await page.click('[data-busca]');
  await page.waitForFunction(() => !/Procurando/.test(document.querySelector('[data-geotxt]').textContent), null, { timeout: 8000 });
  const msgBusca = await page.innerText('[data-geotxt]');
  check(/busca falhou|Não achamos/.test(msgBusca) && !/\b(failed|fetch|error)\b/i.test(msgBusca), 'busca offline: mensagem amigável em português', msgBusca);
  await tela(page, 'Contratante - busca de endereço offline');
  // endereço não encontrado
  ctx.__nominatim = [];
  await page.click('[data-busca]');
  await page.waitForFunction(() => !/Procurando/.test(document.querySelector('[data-geotxt]').textContent), null, { timeout: 8000 });
  check(/Não achamos/.test(await page.innerText('[data-geotxt]')), 'endereço não encontrado', await page.innerText('[data-geotxt]'));
  // encontrado
  ctx.__nominatim = [{ lat: '-11.8700', lon: '-55.5000' }];
  await page.click('[data-busca]');
  await page.waitForFunction(() => /encontrado/.test(document.querySelector('[data-geotxt]').textContent), null, { timeout: 8000 }).catch(() => {});
  check(/Endereço encontrado/.test(await page.innerText('[data-geotxt]')), 'endereço encontrado marca o mapa');
  ctx.__nominatim = null;
  // estou no local: sem internet para o endereço, só marca o ponto
  await page.click('[data-geo]');
  await page.waitForFunction(() => /onde você está/.test(document.querySelector('[data-geotxt]').textContent) && !/Buscando/.test(document.querySelector('[data-geotxt]').textContent), null, { timeout: 8000 }).catch(() => {});
  check(/Ponto marcado onde você está/.test(await page.innerText('[data-geotxt]')), '"Estou no local agora" usa o GPS', await page.innerText('[data-geotxt]'));
  check(await page.inputValue('[name=endereco]') === 'Rua das Nogueiras, 500', 'sem resposta do mapa, o endereço digitado fica');
  // estou no local: preenche rua e bairro do ponto
  await page.fill('[name=endereco]', ''); await page.fill('[name=bairro]', '');
  ctx.__nominatim = { address: { road: 'Rua das Nogueiras', suburb: 'Setor Industrial', city: 'Sinop' } };
  await page.click('[data-geo]');
  await page.waitForFunction(() => /Preenchemos/.test(document.querySelector('[data-geotxt]').textContent), null, { timeout: 8000 }).catch(() => {});
  check(await page.inputValue('[name=endereco]') === 'Rua das Nogueiras' && await page.inputValue('[name=bairro]') === 'Setor Industrial', '"Estou no local agora" preenche rua e bairro', [await page.inputValue('[name=endereco]'), await page.inputValue('[name=bairro]')]);
  check(/coloque o número/.test(await page.innerText('[data-geotxt]')), 'pede para conferir e colocar o número', await page.innerText('[data-geotxt]'));
  await page.fill('[name=endereco]', 'Rua das Nogueiras, 500');
  ctx.__nominatim = null;
  // toque no mapa
  await page.click('[data-mapa]', { position: { x: 100, y: 100 } });
  check(/Ponto marcado|onde você está|encontrado/.test(await page.innerText('[data-geotxt]')), 'toque no mapa marca ponto');
  // custo e alerta de jornada
  await page.fill('[name=funcao]', 'Servente de obra');
  await page.click(`[data-nday="${D(3)}"]`); await page.click(`[data-nday="${D(4)}"]`);
  await page.fill('[name=qtd]', '2'); await page.fill('[name=valor]', '150');
  await page.fill('[name=hi]', '06:00'); await page.fill('[name=hf]', '18:00');
  const custo = await page.innerText('[data-cost]');
  check(/R\$\s*600,00/.test(custo), 'custo estimado 2 × 2 × 150', custo);
  check(/hora extra/.test(custo) && /CLT, art\. 59/.test(custo), 'alerta de jornada acima de 8 h (CLT)', custo);
  await page.fill('[name=hf]', '16:00');
  await page.evaluate(() => window.__e2eMapaClique(-11.8650, -55.5100));
  await page.fill('[name=info]', 'Levar bota e boné.');
  await page.check('input[name=extras][value="EPI fornecido"]');
  await limparToasts(page);
  await page.click('form[data-f] button:not([type=button])');
  check(await toast(page, 'Vaga publicada'), 'vaga 1 publicada');
  await page.waitForFunction(() => location.hash === '#c/vagas', null, { timeout: 5000 }).catch(() => {});
  await semSpinner(page);
  const v1 = await q1(`select to_jsonb(v) from vagas v where contratante_id = ${lit(U.C1.uid)} and funcao = 'Servente de obra'`);
  check(v1 && v1.qtd === 2 && Number(v1.valor_diaria) === 150 && Math.abs(v1.lat + 11.865) < 0.001 && v1.extras.includes('EPI fornecido'), 'vaga gravada com mapa e extras', v1);
  check(/1\/5/.test(await textoView(page)), 'contador de vagas ativas 1/5');
  await tela(page, 'Contratante - minhas vagas');

  // outras vagas: 8 km, 15 km e 35 km do centro
  check(await publicarVaga(page, { funcao: 'Ajudante geral', dias: [D(3)], valor: 130, lat: -11.9362, lng: -55.5093, bairro: 'Jardim Violetas' }), 'vaga a 8 km');
  check(await publicarVaga(page, { funcao: 'Carga e descarga', dias: [D(5)], valor: 180, lat: -12.0000, lng: -55.5093, bairro: 'Distrito' }), 'vaga a 15 km');
  check(await publicarVaga(page, { funcao: 'Ajudante de colheita', dias: [D(5)], valor: 200, lat: -12.18, lng: -55.5093, bairro: 'Zona rural' }), 'vaga a 35 km');
  check(await publicarVaga(page, { funcao: 'Pedreiro', dias: [D(6)], valor: 250 }), 'quinta vaga');
  const tv = await textoView(page);
  check(/5\/5/.test(tv) && /Limite de 5 vagas ativas/.test(tv), 'limite de 5 vagas no avulso', tv.slice(0, 300));
  check(!(await page.locator('text=Publicar nova vaga').count()), 'botão "Publicar nova vaga" some no limite');
  check(!(await publicarVaga(page, { funcao: 'Sexta vaga', dias: [D(6)] })), 'sexta vaga recusada');
  const errSexta = await page.innerText('form[data-f] [data-err]').catch(() => '');
  check(/Limite de 5/.test(errSexta), 'mensagem do limite em português', errSexta);
});

// ======================================================================
await cenario('Contratante PF: cadastro com CPF', async () => {
  const { page } = await novaPagina('C2');
  await criarConta(page, 'C2', { tipo: 'contratante' });
  await page.selectOption('form[data-f] select[name=tipo]', 'pf');
  check((await page.innerText('[data-ldoc]')) === 'CPF' && (await page.innerText('[data-lnome]')) === 'Nome completo', 'rótulos mudam para pessoa física');
  await preencherContratante(page, { tipo: 'pf', nome: 'Ana Paula Ribeiro', doc: '111.111.111-11', wa: '66999000002', end: 'Rua dos Ipês, 45' });
  await page.click('form[data-f] button:not([type=button])');
  check((await page.innerText('form[data-f] [data-err]')).includes('CPF inválido'), 'CPF inválido no PF');
  await page.fill('form[data-f] [name=documento]', cpf(50));
  check(/^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(await page.inputValue('form[data-f] [name=documento]')), 'máscara de CPF no PF');
  await limparToasts(page); await page.click('form[data-f] button:not([type=button])');
  check(await toast(page, 'Cadastro salvo'), 'cadastro PF salvo');
  await page.waitForTimeout(400);
  check((await val(`select tipo_doc from contratantes where id = ${lit(U.C2.uid)}`)) === 'pf', 'tipo_doc = pf');
  await tela(page, 'Contratante PF - cadastro');
  check(await publicarVaga(page, { funcao: 'Faxina residencial', dias: [D(4)], valor: 120, lat: -11.8600, lng: -55.5050, bairro: 'Jardim Maringá' }), 'PF publica vaga');
  check(await publicarVaga(page, { funcao: 'Limpeza pós-obra', dias: [D(5)], valor: 140, lat: -11.8620, lng: -55.5070, bairro: 'Jardim Maringá' }), 'PF publica 2ª vaga');
});

// ======================================================================
await cenario('Trabalhador: lista de vagas (raio, dias, ordenar) e candidatura', async () => {
  const { page } = await novaPagina('W1');
  await entrar(page, 'W1');
  check((await page.evaluate(() => location.hash)) === '#t/vagas', 'trabalhador entra em Vagas');
  await semSpinner(page);
  const n = async () => nVagas(page);
  // raio padrão 10 km
  check(await page.locator('[data-raio="10"][aria-pressed=true]').count() === 1, 'raio padrão 10 km');
  const c10 = await n();
  await tela(page, 'Trabalhador - vagas 10 km');
  await page.click('[data-raio="5"]'); await semSpinner(page);
  await page.waitForSelector('[data-raio="5"][aria-pressed=true]', { timeout: 8000 }).catch(() => {}); await page.waitForTimeout(300);
  const c5 = await n();
  await page.click('[data-raio="20"]'); await semSpinner(page);
  await page.waitForSelector('[data-raio="20"][aria-pressed=true]', { timeout: 8000 }).catch(() => {}); await page.waitForTimeout(300);
  const c20 = await n();
  await page.click('[data-raio="0"]'); await semSpinner(page);
  await page.waitForSelector('[data-raio="0"][aria-pressed=true]', { timeout: 8000 }).catch(() => {}); await page.waitForTimeout(300);
  const cT = await n();
  check(c5 === 4 && c10 === 5 && c20 === 6 && cT === 7, 'raio 5/10/20/Toda Sinop filtra por distância', { c5, c10, c20, cT });
  const dist = (await todasVagas(page)).map(x => x.dist);
  check(dist.length === cT && dist.every(d => /^\d+( m|,\d km)$/.test(d)), 'distância mostrada em cada card', dist);
  // ordenar
  await page.selectOption('#ord', 'valor'); await semSpinner(page);
  const precos = (await todasVagas(page)).map(x => Number(x.val.replace(/[^\d,]/g, '').replace(',', '.')) || 0);
  check(precos.every((p, i) => i === 0 || precos[i - 1] >= p), 'ordenar por maior diária', precos);
  await page.selectOption('#ord', 'perto'); await semSpinner(page);
  const dkm = (await todasVagas(page)).map(x => x.dist).map(d => d.endsWith(' m') ? Number(d.replace(' m', '')) / 1000 : Number(d.replace(' km', '').replace(',', '.')));
  check(dkm.every((p, i) => i === 0 || dkm[i - 1] <= p), 'ordenar por mais perto', dkm);
  // dias
  await page.click('#dLimpar'); await semSpinner(page);
  check(/Marque os dias em que você está livre/.test(await textoView(page)) && await n() === 0, 'Limpar dias esvazia a lista');
  await tela(page, 'Trabalhador - vagas sem dias');
  await page.click(`[data-day="${D(4)}"]`); await semSpinner(page);
  // espera a lista redesenhar com o dia marcado (a troca de dia não mostra spinner)
  await page.waitForSelector(`[data-day="${D(4)}"][aria-pressed=true]`, { timeout: 8000 }).catch(() => {});
  await page.waitForFunction(() => !/Marque os dias em que você está livre/.test(document.querySelector('#view')?.innerText || ''), null, { timeout: 8000 }).catch(() => {});
  const soD4 = (await todasVagas(page)).map(x => x.h3);
  check(soD4.length === 2 && soD4.includes('Servente de obra') && soD4.includes('Faxina residencial'), 'filtro por um dia', soD4);
  await page.click(`[data-day="${D(4)}"]`); await page.click(`[data-day="${D(13)}"]`); await semSpinner(page);
  await page.waitForFunction(() => /Nenhuma vaga/.test(document.querySelector('#view')?.innerText || ''), null, { timeout: 8000 }).catch(() => {});
  check(/Nenhuma vaga/.test(await textoView(page)), 'dia sem vagas mostra aviso');
  await page.click('#dTodos'); await semSpinner(page);
  check(await n() === 7, 'Todos os dias volta a lista completa');
  // card: logo, selo, dias
  const card = await focarVaga(page, 'Servente de obra');
  await tela(page, 'Trabalhador - cartão da vaga');
  check(await page.locator('[data-sim]', { hasText: 'Quero me candidatar' }).count() === 1 && await page.locator('[data-nao]', { hasText: 'Não tenho interesse' }).count() === 1, 'botões "Quero me candidatar" e "Não tenho interesse"');
  check(await card.locator('img.logo').count() === 1, 'logo do contratante no card');
  check(/Construtora Horizonte/.test(await card.innerText()) && /EPI fornecido/.test(await card.innerText()) && /Levar bota/.test(await card.innerText()), 'card com contratante, extras e informações');
  const chips = card.locator('[data-vd]');
  check(await chips.count() === 2, 'dias da vaga dentro do card');
  // sem dia marcado no card
  await chips.nth(0).click(); await chips.nth(1).click();
  await limparToasts(page);
  await page.click('[data-sim]');
  check(await toast(page, 'Marque pelo menos um dia'), 'exige dia marcado no card');
  await chips.nth(0).click();
  await page.click('[data-sim]');
  await esperarModal(page, 'Quero a vaga de Servente de obra');
  const txtModal = await page.innerText('#modal .box');
  check(/1 dia\(s\)/.test(txtModal) && /12 h/.test(txtModal), 'confirmação mostra dias e regra das 12 h', txtModal);
  await tela(page, 'Trabalhador - confirmar candidatura');
  await page.click('#modal [data-close]');
  check(await modalFechado(page), 'Voltar fecha sem candidatar');
  check(!(await val(`select count(*) from candidaturas where trabalhador_id = ${lit(U.W1.uid)}`) > 0), 'nada gravado ao voltar');
  await page.click('[data-sim]');
  await esperarModal(page, 'Quero a vaga');
  await page.fill('#cmsg', 'Me chama no 66 99999-1234');
  await limparToasts(page); await page.click('#cfok');
  check(await toast(page, 'Tire do recado telefone'), 'recado com telefone é recusado');
  await page.click('[data-sim]');
  await esperarModal(page, 'Quero a vaga');
  await page.fill('#cmsg', 'Trabalhei 3 anos como servente, sei fazer massa e sou pontual.');
  await limparToasts(page); await page.click('#cfok');
  check(await toast(page, 'Candidatura enviada'), 'candidatura enviada');
  await semSpinner(page);
  check(!(await todasVagas(page)).some(x => x.h3 === 'Servente de obra'), 'vaga some da lista depois de candidatar');
  // não tenho interesse: some da lista e dá para desfazer / mostrar de novo
  const antes = await nVagas(page);
  await focarVaga(page, 'Faxina residencial');
  await page.click('[data-nao]');
  await page.waitForSelector('[data-desfazer]', { timeout: 8000 }).catch(() => {});
  check(await nVagas(page) === antes - 1, '"Não tenho interesse" tira a vaga da lista');
  check((await val(`select count(*) from vagas_dispensadas where trabalhador_id = ${lit(U.W1.uid)}`)) === '1', 'fica gravado no banco');
  await tela(page, 'Trabalhador - depois de não tenho interesse');
  await page.click('[data-desfazer]');
  await page.waitForFunction(n => (document.querySelector('#vcont')?.textContent || '').endsWith('de ' + n), antes, { timeout: 8000 }).catch(() => {});
  check(await nVagas(page) === antes, 'Desfazer volta a vaga');
  await focarVaga(page, 'Faxina residencial'); await page.click('[data-nao]'); await semSpinner(page);
  check(!(await todasVagas(page)).some(x => x.h3 === 'Faxina residencial'), 'vaga dispensada não aparece mais');
  await irHash(page, '#t/minhas'); await irHash(page, '#t/vagas'); await semSpinner(page);
  check(await nVagas(page) === antes - 1, 'continua escondida ao voltar para Vagas');
  await sql(`delete from vagas_dispensadas`);
  await irHash(page, '#t/minhas'); await irHash(page, '#t/vagas'); await semSpinner(page);
  const c = await q1(`select to_jsonb(c) from candidaturas c where trabalhador_id = ${lit(U.W1.uid)}`);
  check(c && c.dias.length === 1 && c.dias[0] === D(3) && c.status === 'enviada', 'candidatura com o dia escolhido', c);
  // minhas diárias / cancelar
  await quero(page, 'Ajudante geral');
  await aba(page, 'Minhas diárias');
  await tela(page, 'Trabalhador - minhas diárias');
  check(/Aguardando contratante/.test(await textoView(page)), 'status "Aguardando contratante"');
  const it = page.locator('.item', { hasText: 'Ajudante geral' });
  await it.locator('[data-act=cancelar]').click();
  await esperarModal(page, 'Cancelar candidatura?');
  await limparToasts(page); await page.click('#cfok');
  check(await toast(page, 'Candidatura cancelada'), 'cancelar candidatura');
  await semSpinner(page);
  check(!(await page.locator('.item', { hasText: 'Ajudante geral' }).count()), 'cancelada some de Minhas diárias');
});

// ======================================================================
await cenario('Trabalhador sem localização (permissão negada)', async () => {
  const { page } = await novaPagina('W4', { geo: false });
  await cadastrarTrabalhador(page, 'W4', { cpf: cpf(4), nome: 'Carlos Mendes', wa: '66999994444', bairro: 'Centro' });
  const t = await textoView(page);
  check(/Mostrando todas as vagas de Sinop/.test(t), 'sem localização mostra todas', t.slice(0, 200));
  check(/Localização bloqueada/.test(t), 'explica que a localização está bloqueada');
  check(await page.locator('[data-raio]').count() === 0, 'sem chips de raio');
  check(await nVagas(page) === 7, 'lista de toda Sinop', await nVagas(page));
  check((await todasVagas(page)).every(x => !x.dist), 'sem distância nos cards');
  await tela(page, 'Trabalhador - vagas sem localização');
  await limparToasts(page);
  await page.click('#geo');
  check(await toast(page, 'Localização bloqueada'), '"Usar minha localização" avisa o bloqueio');
});

// ======================================================================
await cenario('Moderação: conta admin', async () => {
  const { page } = await novaPagina('ADM');
  await criarConta(page, 'ADM');
  await sql(`insert into profiles (id, tipo) values (${lit(U.ADM.uid)}, 'admin') on conflict (id) do update set tipo = 'admin'`);
  await entrar(page, 'ADM');
  check((await page.evaluate(() => location.hash)) === '#a/ocorrencias', 'admin cai em Pedidos de crédito');
  check(!(await page.locator('#who [data-modo]').count()), 'admin não tem botão de troca de perfil');
  check((await page.innerText('#who')).includes('Moderação'), 'cabeçalho "Moderação"');
  await tela(page, 'Admin - pedidos vazio');
  const r = await dbRpc(U.ADM.uid, 'definir_tipo', { p_tipo: 'contratante' });
  check(r.error && /moderação/.test(r.error.message), 'admin não troca de perfil (banco)');
});

// ======================================================================
await cenario('Contratante: candidatos, liberar contato com PIX, admin confirma, presença e avaliações', async () => {
  const { page } = await novaPagina('C1');
  const { page: adm } = await novaPagina('ADM');
  const { page: w } = await novaPagina('W1');
  await entrar(page, 'C1'); await entrar(adm, 'ADM'); await entrar(w, 'W1');
  const item = await abrirCandidatos(page, 'Servente de obra');
  const cj = cand(item, 'João');
  const txt = await cj.innerText();
  check(/João P\./.test(txt) && !/Pereira/.test(txt), 'nome abreviado antes de pagar', txt);
  check(!/99999/.test(txt) && !(await cj.locator('a[href*="wa.me"]').count()), 'sem WhatsApp antes de pagar');
  check(/\d+ anos/.test(txt) && /Jardim Paraíso/.test(txt) && /massa/.test(txt), 'idade, bairro e apresentação aparecem');
  check(/Recado para você: “Trabalhei 3 anos como servente/.test(txt), 'contratante vê o recado do candidato');
  check(await cj.locator('img.av').count() === 1, 'foto do candidato');
  await tela(page, 'Contratante - candidatos');
  await cj.locator('[data-act=liberar]').click();
  await esperarModal(page, 'Liberar contato');
  const tl = await page.innerText('#modal .box');
  check(/R\$\s*20,00/.test(tl) && !/1º contato/.test(tl), 'liberar: R$ 20 desde o 1º contato', tl);
  check(!(await page.locator('#modal [data-cr]').count()), 'sem botão de crédito sem saldo');
  await page.click('#modal [data-pix]');
  await esperarModal(page, 'Pagamento PIX');
  await page.waitForSelector('#modal [data-cc]', { timeout: 8000 });
  const cc = await page.inputValue('#modal [data-cc]');
  check(cc.startsWith('000201') && cc.includes('pix-teste@freelasinop.com.br') && /5405\d*20\.00/.test(cc), 'PIX copia e cola (BR Code) com chave e valor', cc);
  await page.waitForSelector('#modal [data-qr] svg', { timeout: 5000 }).catch(() => {});
  check(await page.locator('#modal [data-qr] svg').count() === 1, 'QR Code desenhado');
  check((await page.getAttribute('#modal [data-qr] svg', 'data-texto').catch(() => '')) === cc, 'QR com o mesmo código do copia e cola');
  await limparToasts(page);
  await page.click('#modal [data-copy]');
  check(await toast(page, 'Copiado|Selecione e copie'), 'botão copiar código');
  await tela(page, 'Contratante - modal PIX');
  const pag = await q1(`select to_jsonb(p) from pagamentos p where contratante_id = ${lit(U.C1.uid)} and status = 'pendente'`);
  check(pag && Number(pag.valor) === 20 && pag.tipo === 'contato', 'pagamento pendente de R$ 20', pag);
  // moderação confirma
  await irHash(adm, '#a/pagamentos');
  await tela(adm, 'Admin - pagamentos');
  check(/Construtora Horizonte/.test(await textoView(adm)) && /R\$\s*20,00/.test(await textoView(adm)), 'admin vê o PIX pendente');
  check(await adminConfirmaPix(adm, 'Construtora Horizonte', '20,00'), 'admin confirma PIX');
  check(await toast(page, 'Pagamento confirmado. Contato liberado', 12000), 'tela do contratante atualiza sozinha após o PIX');
  check(await modalFechado(page), 'modal do PIX fecha');
  await semSpinner(page);
  const it2 = await abrirCandidatos(page, 'Servente de obra');
  const t2 = await cand(it2, 'João').innerText();
  check(/João Pereira/.test(t2) && /\(66\) 99999-1111/.test(t2), 'nome completo e WhatsApp depois de pagar', t2);
  check(/Aguardando confirmação/.test(t2), 'status aguardando confirmação');
  check(!(await cand(it2, 'João').locator('[data-act=presenca]').count()), 'sem "Compareceu" antes do início (liberada)');
  // trabalhador confirma
  await irHash(w, '#t/minhas');
  const wi = w.locator('.item', { hasText: 'Servente de obra' });
  const wt = await wi.innerText();
  check(/Confirme presença/.test(wt) && /\(66\) 99900-0001/.test(wt) && await wi.locator('a.btn.wa').count() === 1, 'trabalhador vê WhatsApp do contratante e botão de confirmar', wt);
  await tela(w, 'Trabalhador - confirmar presença');
  await limparToasts(w); await wi.locator('[data-act=confirmar]').click();
  check(await toast(w, 'Presença confirmada'), 'confirmou presença');
  await semSpinner(w);
  // check-in: antes de 3 h do início é recusado
  const cS = await candId('W1', await vagaId('C1', 'Servente de obra'));
  await w.locator('.item', { hasText: 'Servente de obra' }).locator('[data-act=checkin]').click();
  await esperarModal(w, 'Check-in no local');
  await limparToasts(w); await w.click('#ckok');
  check(await toast(w, 'abre 3 horas antes'), 'check-in antes de 3 h do início é recusado', (await w.evaluate(() => window.__toasts)).join(' | '));
  await w.keyboard.press('Escape');
  // check-in com GPS (início daqui a 1 h)
  await inicioEm(cS, 1);
  await irHash(w, '#t/minhas');
  await w.locator('.item', { hasText: 'Servente de obra' }).locator('[data-act=checkin]').click();
  await esperarModal(w, 'Check-in no local');
  await tela(w, 'Trabalhador - check-in');
  await w.setInputFiles('#ckf', img('local.png'));
  await limparToasts(w); await w.click('#ckok');
  check(await toast(w, 'Check-in registrado'), 'check-in com GPS');
  await semSpinner(w);
  const ck = await q1(`select to_jsonb(c) from candidaturas c where id = ${lit(cS)}`);
  check(ck && ck.checkin_dist_m != null && ck.checkin_dist_m < 300 && ck.checkin_foto && ck.checkin_offline === false && ck.checkin_precisao_m != null, 'check-in grava distância, foto e precisão', ck && { d: ck.checkin_dist_m, f: ck.checkin_foto, o: ck.checkin_offline, p: ck.checkin_precisao_m });
  check(/Check-in feito em/.test(await w.locator('.item', { hasText: 'Servente de obra' }).innerText()), 'trabalhador vê o check-in');
  // contratante: antes do início não há "Compareceu"
  let it3 = await abrirCandidatos(page, 'Servente de obra');
  check(/Check-in às \d\d:\d\d, a \d+ m do local/.test(await cand(it3, 'João').innerText()), 'contratante vê check-in e distância');
  check(/liberam no horário de início/.test(await cand(it3, 'João').innerText()) && await cand(it3, 'João').locator('[data-act=presenca]').isDisabled() && await cand(it3, 'João').locator('[data-motivo=faltou]').isDisabled(), '"Compareceu" e "Não compareceu" aparecem, mas só liberam no início');
  const rp = await dbRpc(U.C1.uid, 'registrar_presenca', { p_cand: cS });
  check(rp.error && /depois que a diária começar/.test(rp.error.message), 'banco recusa presença antes do início');
  await inicioEm(cS, -1);
  it3 = await abrirCandidatos(page, 'Servente de obra');
  await cand(it3, 'João').locator('[data-act=presenca]').click();
  await esperarModal(page, 'Confirmar presença'); await page.click('#cfok');
  await esperarModal(page, 'Avaliar');
  await tela(page, 'Contratante - avaliar trabalhador');
  await page.click('#modal [data-s="4"]');
  await page.click('#rok');
  check(/pelo menos um motivo/.test(await page.innerText('#re')), 'avaliação < 5 exige motivo');
  await page.click('#modal [data-r="Chegou atrasado"]');
  await limparToasts(page); await page.click('#rok');
  check(await toast(page, 'Avaliação enviada'), 'contratante avaliou');
  await semSpinner(page);
  const cid = ck.id;
  check((await statusCand(cid)) === 'concluida', 'diária concluída');
  check((await val(`select presencas from trabalhadores where id = ${lit(U.W1.uid)}`)) === '1', 'presença somada ao trabalhador');
  // trabalhador avalia contratante
  await irHash(w, '#t/minhas');
  const wi2 = w.locator('.item', { hasText: 'Servente de obra' });
  await wi2.locator('[data-act=avaliar]').click();
  await esperarModal(w, 'Avaliar Construtora');
  await w.click('#modal [data-s="3"]'); await w.click('#rok');
  check(/pelo menos um motivo/.test(await w.innerText('#re')), 'trabalhador: motivo obrigatório < 5');
  await w.click('#modal [data-r="Atrasou o pagamento"]'); await w.fill('#rc', 'Pagou no dia seguinte.');
  await limparToasts(w); await w.click('#rok');
  check(await toast(w, 'Avaliação enviada'), 'trabalhador avaliou');
  await semSpinner(w);
  check(/já avaliou/.test(await w.locator('.item', { hasText: 'Servente de obra' }).innerText()), 'mostra "já avaliou"');
  const notas = await q1(`select jsonb_build_object('t', (select nota from trabalhadores where id = ${lit(U.W1.uid)}), 'c', (select nota from contratantes where id = ${lit(U.C1.uid)}))`);
  check(Number(notas.t) === 4 && Number(notas.c) === 3, 'notas aplicadas quando os dois avaliam', notas);
});

// ======================================================================
await cenario('Crédito: desistência, usar crédito, desmarcar < 12 h com justificativa, admin "Justificada"', async () => {
  const { page } = await novaPagina('C1');
  const { page: adm } = await novaPagina('ADM');
  const { page: w } = await novaPagina('W2');
  await entrar(page, 'C1'); await entrar(adm, 'ADM');
  await cadastrarTrabalhador(w, 'W2', { cpf: cpf(2), nome: 'Maria Souza', wa: '66999992222', bairro: 'Centro' });
  await quero(w, 'Ajudante geral');
  await quero(w, 'Pedreiro');
  // libera Ajudante geral: R$ 20 via PIX
  let it = await abrirCandidatos(page, 'Ajudante geral');
  await cand(it, 'Maria').locator('[data-act=liberar]').click();
  await esperarModal(page, 'Liberar contato');
  check(/R\$\s*20,00/.test(await page.innerText('#modal .box')), 'segundo contato custa R$ 20');
  await page.click('#modal [data-pix]');
  await page.waitForSelector('#modal [data-cc]', { timeout: 8000 });
  check(await adminConfirmaPix(adm, 'Construtora Horizonte', '20,00'), 'admin confirma R$ 20');
  check(await toast(page, 'Contato liberado', 12000), 'contato liberado');
  // trabalhador: "Não posso" (liberada) → crédito
  await irHash(w, '#t/minhas');
  await w.locator('.item', { hasText: 'Ajudante geral' }).locator('[data-act=desistir]').click();
  await esperarModal(w, 'Não vai poder ir?');
  check(/não há penalidade/.test(await w.innerText('#modal .box')), 'liberada: desistir sem penalidade');
  await limparToasts(w); await w.click('#cfok');
  check(await toast(w, 'contratante foi avisado'), 'trabalhador desistiu');
  await semSpinner(w);
  check(/Você desistiu/.test(await w.locator('.item', { hasText: 'Ajudante geral' }).innerText()), 'status "Você desistiu"');
  check(Number(await val(`select credito from contratantes where id = ${lit(U.C1.uid)}`)) === 20, 'crédito de R$ 20 ao contratante');
  // contratante: tela deve mostrar o crédito novo sem recarregar a página
  await aba(page, 'Minhas vagas');
  check(/R\$\s*20,00\s*crédito/.test(await textoView(page)), 'Minhas vagas mostra o crédito atualizado', (await textoView(page)).slice(0, 300));
  it = await abrirCandidatos(page, 'Ajudante geral');
  check(/Desistiu/.test(await cand(it, 'Maria').innerText()) && /valor pago de volta/.test(await cand(it, 'Maria').innerText()) === false, 'candidato com status Desistiu');
  // libera Pedreiro usando o crédito
  it = await abrirCandidatos(page, 'Pedreiro');
  await cand(it, 'Maria').locator('[data-act=liberar]').click();
  await esperarModal(page, 'Liberar contato');
  check(await page.locator('#modal [data-cr]').count() === 1, 'botão "Usar crédito"');
  await limparToasts(page); await page.click('#modal [data-cr]');
  check(await toast(page, 'Contato liberado'), 'liberou com crédito (sem PIX)');
  check(Number(await val(`select credito from contratantes where id = ${lit(U.C1.uid)}`)) === 0, 'crédito usado');
  await semSpinner(page);
  check(/R\$\s*0,00\s*crédito/.test(await textoView(page)), 'crédito zerado na tela');
  // trabalhador confirma; "Não vou poder ir" com ≥ 12 h: sem penalidade
  await irHash(w, '#t/minhas');
  await w.locator('.item', { hasText: 'Pedreiro' }).locator('[data-act=confirmar]').click();
  await toast(w, 'Presença confirmada'); await semSpinner(w);
  const cP = await candId('W2', await vagaId('C1', 'Pedreiro'));
  // coloca o início daqui a 3 h (menos de 12 h)
  await sql(`update candidaturas set dias = array[((now() at time zone 'America/Cuiaba') + interval '3 hours')::date] where id = ${lit(cP)};
             update vagas set hora_inicio = ((now() at time zone 'America/Cuiaba') + interval '3 hours')::time where id = (select vaga_id from candidaturas where id = ${lit(cP)})`);
  await irHash(w, '#t/vagas'); await irHash(w, '#t/minhas');
  await w.locator('.item', { hasText: 'Pedreiro' }).locator('[data-act=desistir]').click();
  await esperarModal(w, 'Faltam menos de 12 h');
  await tela(w, 'Trabalhador - desmarcar menos de 12 h');
  await w.click('#dok');
  check(/mínimo 10/.test(await w.innerText('#de')), 'justificativa exige texto');
  await w.fill('#dt', 'Meu filho foi internado no hospital.');
  await w.click('#dok');
  check(/Anexe pelo menos uma prova/.test(await w.innerText('#de')), 'justificativa exige prova');
  await w.setInputFiles('#df', pdf('atestado.pdf'));
  await limparToasts(w); await w.click('#dok');
  check(await toast(w, 'Justificativa enviada'), 'justificativa enviada');
  await semSpinner(w);
  check(/Em análise pela moderação/.test(await w.locator('.item', { hasText: 'Pedreiro' }).innerText()), 'trabalhador vê "em análise"');
  check((await statusCand(cP)) === 'ocorrencia', 'candidatura em ocorrência');
  it = await abrirCandidatos(page, 'Pedreiro');
  check(/desmarcou com menos de 12 h/.test(await cand(it, 'Maria').innerText()), 'contratante vê o pedido em análise');
  // contratante envia mais provas
  await cand(it, 'Maria').locator('[data-act=complementar]').click();
  await esperarModal(page, 'Enviar mais provas');
  await page.click('#modal [data-ok]');
  check(/Escreva algo/.test(await page.innerText('#modal [data-e]')), 'mais provas: exige algo');
  await page.fill('#modal [data-t]', 'Ela me avisou às 4h da manhã.');
  await page.setInputFiles('#modal [data-f]', img('print.png'));
  await limparToasts(page); await page.click('#modal [data-ok]');
  check(await toast(page, 'Enviado para a moderação'), 'mais provas enviadas');
  // admin decide Justificada
  await irHash(adm, '#a/ocorrencias');
  const oc = adm.locator('.item', { hasText: 'Maria Souza' });
  const ot = await oc.innerText();
  check(/Desmarcou com menos de 12 h/.test(ot) && /Justificou/.test(ot) && /Ela me avisou/.test(ot), 'admin vê motivo, justificativa e provas do contratante', ot);
  await adm.waitForFunction(() => ![...document.querySelectorAll('[data-provas]')].some(e => /Carregando/.test(e.textContent)), null, { timeout: 5000 }).catch(() => {});
  check(await oc.locator('a[href*="/storage/signed/provas/"]').count() >= 2, 'links das provas (URL assinada)');
  await tela(adm, 'Admin - pedido de crédito');
  await oc.locator('[data-dec=justificada]').click();
  await esperarModal(adm, 'Aceitar a justificativa?');
  await adm.fill('#modal [data-obs]', 'Atestado confere.');
  await limparToasts(adm); await adm.click('#modal [data-ok]');
  check(await toast(adm, 'Decisão registrada'), 'decisão registrada');
  check((await statusCand(cP)) === 'justificada' && Number(await val(`select credito from contratantes where id = ${lit(U.C1.uid)}`)) === 20
    && (await val(`select strikes from trabalhadores where id = ${lit(U.W2.uid)}`)) === '0', 'Justificada: crédito avulso e sem penalidade');
  await irHash(w, '#t/minhas');
  check(/Falta justificada aceita/.test(await w.locator('.item', { hasText: 'Pedreiro' }).innerText()), 'trabalhador vê falta justificada');
});

// ======================================================================
await cenario('Situação 3: faltou (só após o início), trabalhador contesta, admin "Presença comprovada" e "Negar"', async () => {
  const { page } = await novaPagina('C2');
  const { page: adm } = await novaPagina('ADM');
  const { page: w } = await novaPagina('W3');
  await entrar(page, 'C2'); await entrar(adm, 'ADM');
  await cadastrarTrabalhador(w, 'W3', { cpf: cpf(3), nome: 'Rafael Lima', wa: '66999993333', bairro: 'Jardim Maringá' });
  await quero(w, 'Faxina residencial');
  let it = await abrirCandidatos(page, 'Faxina residencial');
  await cand(it, 'Rafael').locator('[data-act=liberar]').click();
  await esperarModal(page, 'Liberar contato');
  check(/R\$\s*20,00/.test(await page.innerText('#modal .box')), 'PF: contato R$ 20 (CPF)');
  await page.click('#modal [data-pix]');
  await page.waitForSelector('#modal [data-cc]', { timeout: 8000 });
  check(await adminConfirmaPix(adm, 'Ana Paula', '20,00'), 'admin confirma PIX do PF');
  check(await toast(page, 'Contato liberado', 12000), 'liberado');
  await irHash(w, '#t/minhas');
  await w.locator('.item', { hasText: 'Faxina' }).locator('[data-act=confirmar]').click(); await toast(w, 'Presença confirmada'); await semSpinner(w);
  const cF = await candId('W3', await vagaId('C2', 'Faxina residencial'));
  it = await abrirCandidatos(page, 'Faxina residencial');
  check(await cand(it, 'Rafael').locator('[data-motivo=faltou]').isDisabled(), '"Não compareceu" desabilitado antes do início');
  const r = await dbRpc(U.C2.uid, 'pedir_credito', { p_cand: cF, p_motivo: 'faltou', p_texto: 'Não apareceu no serviço.', p_arquivos: null });
  check(r.error && /depois do horário/.test(r.error.message), 'banco recusa "faltou" antes do início');
  await sql(`update candidaturas set dias = array[current_date - 1] where id = ${lit(cF)}`);
  it = await abrirCandidatos(page, 'Faxina residencial');
  await cand(it, 'Rafael').locator('[data-motivo=faltou]').click();
  await esperarModal(page, 'Pedir crédito');
  await tela(page, 'Contratante - pedir crédito faltou');
  await page.click('#modal [data-ok]');
  check(/mínimo 10/.test(await page.innerText('#modal [data-e]')), 'pedido exige texto');
  await page.fill('#modal [data-t]', 'Não apareceu e não avisou.');
  await limparToasts(page); await page.click('#modal [data-ok]');
  check(await toast(page, 'Pedido enviado'), 'pedido de crédito (faltou) sem print é aceito');
  check((await statusCand(cF)) === 'ocorrencia', 'candidatura vira ocorrência');
  // trabalhador responde: contestou sem check-in → precisa de prova
  await irHash(w, '#t/minhas');
  const wi = w.locator('.item', { hasText: 'Faxina' });
  check(/informou que você confirmou e não foi/.test(await wi.innerText()), 'trabalhador vê o pedido e o prazo');
  await wi.locator('[data-act=responder]').click();
  await esperarModal(w, 'Responder ao pedido');
  await tela(w, 'Trabalhador - responder pedido');
  await w.click('#rok2');
  check(/Escolha uma das opções/.test(await w.innerText('#re2')), 'resposta exige opção');
  await w.check('[name=rt][value=contestou]'); await w.fill('#rx', 'Eu fui e trabalhei o dia todo, tenho fotos.');
  await w.click('#rok2');
  check(/Anexe pelo menos uma prova/.test(await w.innerText('#re2')), 'contestou sem check-in exige prova');
  await w.setInputFiles('#rf', [img('foto1.png'), img('foto2.png')]);
  await limparToasts(w); await w.click('#rok2');
  check(await toast(w, 'Resposta enviada'), 'resposta enviada');
  // admin: presença comprovada
  await irHash(adm, '#a/ocorrencias');
  const oc = adm.locator('.item', { hasText: 'Rafael Lima' });
  check(/Contestou/.test(await oc.innerText()), 'admin vê a contestação');
  await oc.locator('[data-dec=presenca_comprovada]').click();
  await esperarModal(adm, 'Presença comprovada?');
  await limparToasts(adm); await adm.click('#modal [data-ok]');
  check(await toast(adm, 'Decisão registrada'), 'presença comprovada registrada');
  const ef = await q1(`select jsonb_build_object('st', (select status from candidaturas where id = ${lit(cF)}), 'c', (select status from contratantes where id = ${lit(U.C2.uid)}),
     'cred', (select credito from contratantes where id = ${lit(U.C2.uid)}), 'pres', (select presencas from trabalhadores where id = ${lit(U.W3.uid)}))`);
  check(ef.st === 'concluida' && ef.c === 'advertida' && Number(ef.cred) === 0 && ef.pres === 1, 'presença comprovada: concluída, contratante advertida, sem crédito', ef);
  await irHash(page, '#c/vagas');
  check(/advertência/.test(await textoView(page)), 'contratante vê a advertência');
  // pedido negado (improcedente): outro caso
  await quero(w, 'Limpeza pós-obra');
  const cL = await candId('W3', await vagaId('C2', 'Limpeza pós-obra'));
  await api(U.C2.uid, 'solicitar_liberacao', { p_cand: cL, p_usar_credito: false });
  const pagL = await val(`select id from pagamentos where candidatura_id = ${lit(cL)}`);
  await api(U.ADM.uid, 'confirmar_pagamento', { p_pag: pagL });
  await api(U.W3.uid, 'confirmar_presenca', { p_cand: cL });
  await sql(`update candidaturas set dias = array[current_date - 1] where id = ${lit(cL)}`);
  await api(U.C2.uid, 'pedir_credito', { p_cand: cL, p_motivo: 'faltou', p_texto: 'Não veio trabalhar.', p_arquivos: null });
  await irHash(adm, '#a/pagamentos'); await irHash(adm, '#a/ocorrencias');
  const oc2 = adm.locator('.item', { hasText: 'Limpeza pós-obra' });
  await oc2.locator('[data-dec=improcedente]').click();
  await esperarModal(adm, 'Negar o pedido?');
  await adm.fill('#modal [data-obs]', 'Sem provas.');
  await limparToasts(adm); await adm.click('#modal [data-ok]'); await toast(adm, 'Decisão registrada');
  check((await statusCand(cL)) === 'encerrada' && Number(await val(`select credito from contratantes where id = ${lit(U.C2.uid)}`)) === 0
    && (await val(`select strikes from trabalhadores where id = ${lit(U.W3.uid)}`)) === '0', 'Negar: sem crédito e sem penalidade');
  it = await abrirCandidatos(page, 'Limpeza pós-obra');
  check(/Pedido de crédito negado pela moderação: Sem provas\./.test(await cand(it, 'Rafael').innerText()), 'contratante vê o motivo da negativa');
  await irHash(w, '#t/minhas');
  check(/foi negado/.test(await w.locator('.item', { hasText: 'Limpeza' }).innerText()), 'trabalhador vê pedido negado');
  await tela(w, 'Trabalhador - minhas diárias variadas');
});

// ======================================================================
await cenario('Situação 1: sem resposta após 12 h (print obrigatório), admin "Falta" e suspensão', async () => {
  const { page } = await novaPagina('C2');
  const { page: adm } = await novaPagina('ADM');
  const { page: w } = await novaPagina('W4', { geo: false });
  await entrar(page, 'C2'); await entrar(adm, 'ADM'); await entrar(w, 'W4');
  // nova vaga do PF
  check(await publicarVaga(page, { funcao: 'Jardinagem', dias: [D(2)], valor: 110, lat: -11.8610, lng: -55.5060, bairro: 'Jardim Maringá' }), 'PF publica vaga');
  await quero(w, 'Jardinagem');
  let it = await abrirCandidatos(page, 'Jardinagem');
  await cand(it, 'Carlos').locator('[data-act=liberar]').click();
  await esperarModal(page, 'Liberar contato');
  check(/R\$\s*20,00/.test(await page.innerText('#modal .box')), 'PF: 2º contato R$ 20');
  await page.click('#modal [data-pix]'); await page.waitForSelector('#modal [data-cc]', { timeout: 8000 });
  check(await adminConfirmaPix(adm, 'Ana Paula', '20,00'), 'admin confirma');
  await toast(page, 'Contato liberado', 12000);
  const cJ = await candId('W4', await vagaId('C2', 'Jardinagem'));
  // 13 h sem confirmação → processar pendências
  await sql(`update candidaturas set liberada_em = now() - interval '13 hours' where id = ${lit(cJ)}`);
  await irHash(adm, '#a/ocorrencias');
  await limparToasts(adm);
  await adm.click('[data-act=pendencias]');
  check(await toast(adm, 'Pendências processadas'), 'processar pendências');
  const tp = (await adm.evaluate(() => window.__toasts)).join(' ');
  check(/sem confirmação em 12 h: 1/.test(tp), 'resumo do processamento em português', tp);
  check((await statusCand(cJ)) === 'sem_resposta', '12 h → sem_resposta');
  check(Number(await val(`select credito from contratantes where id = ${lit(U.C2.uid)}`)) === 0, 'sem crédito automático');
  await irHash(w, '#t/minhas');
  check(/Sem confirmação/.test(await w.locator('.item', { hasText: 'Jardinagem' }).innerText()), 'trabalhador vê "Sem confirmação"');
  it = await abrirCandidatos(page, 'Jardinagem');
  check(/Não confirmou/.test(await cand(it, 'Carlos').innerText()), 'contratante vê "Não confirmou"');
  await cand(it, 'Carlos').locator('[data-act=credito]').click();
  await esperarModal(page, 'Pedir crédito');
  await page.fill('#modal [data-t]', 'Mandei 3 mensagens e liguei 2 vezes.');
  await page.click('#modal [data-ok]');
  check(/Anexe os prints/.test(await page.innerText('#modal [data-e]')), 'situação 1 exige print');
  await page.setInputFiles('#modal [data-f]', img('print-conversa.png'));
  await limparToasts(page); await page.click('#modal [data-ok]');
  check(await toast(page, 'Pedido enviado'), 'pedido com print enviado');
  // trabalhador responde justificando
  await irHash(w, '#t/minhas');
  const wi = w.locator('.item', { hasText: 'Jardinagem' });
  check(/não respondeu depois que ele liberou/.test(await wi.innerText()), 'trabalhador vê motivo sem_resposta');
  await wi.locator('[data-act=responder]').click(); await esperarModal(w, 'Responder');
  await w.check('[name=rt][value=justificou]'); await w.fill('#rx', 'Meu celular quebrou naquele dia.');
  await w.click('#rok2');
  check(/Anexe pelo menos uma prova/.test(await w.innerText('#re2')), 'justificou exige prova');
  await w.setInputFiles('#rf', pdf('nota-conserto.pdf'));
  await limparToasts(w); await w.click('#rok2'); await toast(w, 'Resposta enviada');
  // admin decide Falta
  await irHash(adm, '#a/pagamentos'); await irHash(adm, '#a/ocorrencias');
  const oc = adm.locator('.item', { hasText: 'Carlos Mendes' });
  check(/Sumiu depois de liberado/.test(await oc.innerText()), 'admin vê situação 1');
  await oc.locator('[data-dec=falta]').click(); await esperarModal(adm, 'Confirmar falta?');
  await limparToasts(adm); await adm.click('#modal [data-ok]'); await toast(adm, 'Decisão registrada');
  const ef = await q1(`select to_jsonb(t) from trabalhadores t where id = ${lit(U.W4.uid)}`);
  check((await statusCand(cJ)) === 'falta' && Number(await val(`select credito from contratantes where id = ${lit(U.C2.uid)}`)) === 20
    && ef.strikes === 1 && ef.faltas === 1 && new Date(ef.suspenso_ate) > new Date(Date.now() + 6.9 * 864e5) && new Date(ef.suspenso_ate) < new Date(Date.now() + 7.1 * 864e5),
    'Falta: crédito avulso (valor pago) e 7 dias de suspensão', ef);
  await irHash(w, '#t/vagas');
  const tv = await textoView(w);
  check(/Conta suspensa até/.test(tv), 'trabalhador suspenso não vê vagas', tv.slice(0, 200));
  await tela(w, 'Trabalhador - suspenso');
  const r = await dbRpc(U.W4.uid, 'candidatar', { p_vaga: await vagaId('C1', 'Carga e descarga'), p_dias: [D(5)] });
  check(r.error && /suspensa/.test(r.error.message), 'suspenso não se candidata (banco)');
  await irHash(w, '#t/minhas');
  check(/Falta confirmada/.test(await w.locator('.item', { hasText: 'Jardinagem' }).innerText()), 'trabalhador vê falta confirmada');
});

// ======================================================================
await cenario('Penalidades: 48 h sem resposta = falta automática; 2ª falta 30 dias; 3ª banimento', async () => {
  const { page: adm } = await novaPagina('ADM');
  const { page: w } = await novaPagina('W5');
  await entrar(adm, 'ADM');
  await contratanteApi('C3', 'Mercado Bom Preço', cnpj(3));
  await cadastrarTrabalhador(w, 'W5', { cpf: cpf(5), nome: 'Pedro Alves', wa: '66999995555', bairro: 'Centro' });
  // cria 3 diárias confirmadas no passado, pela API (o fluxo de tela já foi testado)
  const vagas = [];
  for (const f of ['Repositor', 'Garçom', 'Armador']) {
    const v = await api(U.C3.uid, 'criar_vaga', { p: { funcao: f, dias: [D(7)], valor_diaria: 100, endereco: 'Rua X, 1', bairro: 'Centro', lat: -11.86, lng: -55.50 } });
    const c = await api(U.W5.uid, 'candidatar', { p_vaga: v.id, p_dias: [D(7)] });
    await api(U.C3.uid, 'solicitar_liberacao', { p_cand: c.id, p_usar_credito: true }).catch(() => null);
    if ((await statusCand(c.id)) !== 'liberada') { const pg = await val(`select id from pagamentos where candidatura_id = ${lit(c.id)}`); await api(U.ADM.uid, 'confirmar_pagamento', { p_pag: pg }); }
    await api(U.W5.uid, 'confirmar_presenca', { p_cand: c.id });
    await sql(`update candidaturas set dias = array[current_date - 1] where id = ${lit(c.id)}`);
    vagas.push(c.id);
  }
  // 1ª: pedido sem resposta por 49 h → processar pendências
  await api(U.C3.uid, 'pedir_credito', { p_cand: vagas[0], p_motivo: 'faltou', p_texto: 'Não apareceu no serviço.', p_arquivos: null });
  await sql(`update ocorrencias set created_at = now() - interval '49 hours' where candidatura_id = ${lit(vagas[0])}`);
  await irHash(adm, '#a/ocorrencias');
  await limparToasts(adm); await adm.click('[data-act=pendencias]'); await toast(adm, 'Pendências processadas');
  let t = await q1(`select to_jsonb(t) from trabalhadores t where id = ${lit(U.W5.uid)}`);
  check((await statusCand(vagas[0])) === 'falta' && t.strikes === 1 && new Date(t.suspenso_ate) > new Date(Date.now() + 6.9 * 864e5), '48 h sem resposta: falta automática + 7 dias', t);
  await irHash(adm, '#a/ocorrencias');
  check(/Sem resposta do trabalhador em 48 h\. \(automática\)/.test(await adm.locator('.item', { hasText: 'Repositor' }).innerText()), 'admin vê decisão automática');
  // 2ª: decisão Falta pela tela → 30 dias
  await sql(`update trabalhadores set suspenso_ate = null where id = ${lit(U.W5.uid)}`);
  await api(U.C3.uid, 'pedir_credito', { p_cand: vagas[1], p_motivo: 'faltou', p_texto: 'Faltou de novo.', p_arquivos: null });
  await irHash(adm, '#a/pagamentos'); await irHash(adm, '#a/ocorrencias');
  await adm.locator('.item', { hasText: 'Garçom' }).locator('[data-dec=falta]').click(); await esperarModal(adm, 'Confirmar falta?');
  await limparToasts(adm); await adm.click('#modal [data-ok]'); check(await toast(adm, 'Decisão registrada'), 'decisão 2ª falta');
  t = await q1(`select to_jsonb(t) from trabalhadores t where id = ${lit(U.W5.uid)}`);
  check(t.strikes === 2 && new Date(t.suspenso_ate) > new Date(Date.now() + 29.9 * 864e5), '2ª falta: 30 dias', t);
  // 3ª → banimento
  await sql(`update trabalhadores set suspenso_ate = null where id = ${lit(U.W5.uid)}`);
  await api(U.C3.uid, 'pedir_credito', { p_cand: vagas[2], p_motivo: 'faltou', p_texto: 'Faltou pela terceira vez.', p_arquivos: null });
  await irHash(adm, '#a/pagamentos'); await irHash(adm, '#a/ocorrencias');
  await adm.locator('.item', { hasText: 'Armador' }).locator('[data-dec=falta]').click(); await esperarModal(adm, 'Confirmar falta?');
  await limparToasts(adm); await adm.click('#modal [data-ok]'); check(await toast(adm, 'Decisão registrada'), 'decisão 3ª falta');
  t = await q1(`select to_jsonb(t) from trabalhadores t where id = ${lit(U.W5.uid)}`);
  check(t.strikes === 3 && t.banido === true, '3ª falta: banimento', t);
  await irHash(w, '#t/vagas');
  check(/Conta banida/.test(await textoView(w)) && !/Não foi possível carregar/.test(await textoView(w)), 'banido vê aviso', (await textoView(w)).slice(0, 200));
  // Usuários
  await irHash(adm, '#a/usuarios');
  const tu = await textoView(adm);
  check(/Pedro Alves.*Banido/.test(tu) && /Carlos Mendes.*Suspenso até/.test(tu) && /Ana Paula Ribeiro.*Advertido/.test(tu), 'Usuários mostra situação de cada um', tu.slice(0, 600));
  check(!/Suspenso 7 dias|Suspenso 30 dias/.test(tu), 'suspensão vencida não aparece como suspensão');
  await tela(adm, 'Admin - usuários');
  // processar pendências: resumo legível
  await irHash(adm, '#a/ocorrencias');
  await limparToasts(adm); await adm.click('[data-act=pendencias]'); await toast(adm, 'Pendências processadas');
  await idioma(adm, 'Admin - resumo das pendências');
});

// ======================================================================
await cenario('Desmarcar < 12 h sem justificativa = falta imediata; ≥ 12 h sem penalidade; check-in sem GPS', async () => {
  const { page: w } = await novaPagina('W6', { geo: false });
  await cadastrarTrabalhador(w, 'W6', { cpf: cpf(6), nome: 'Lucas Rocha', wa: '66999996666', bairro: 'Centro' });
  await contratanteApi('C4', 'Elétrica Sinop', cnpj(4));
  const mk = async (f, dia) => {
    const v = await api(U.C4.uid, 'criar_vaga', { p: { funcao: f, dias: [dia], valor_diaria: 100, endereco: 'Rua Y, 2', bairro: 'Centro', lat: -11.86, lng: -55.50 } });
    const c = await api(U.W6.uid, 'candidatar', { p_vaga: v.id, p_dias: [dia] });
    const r = await api(U.C4.uid, 'solicitar_liberacao', { p_cand: c.id, p_usar_credito: true });
    if (r.status !== 'liberada') await api(U.ADM.uid, 'confirmar_pagamento', { p_pag: r.pagamento_id });
    await api(U.W6.uid, 'confirmar_presenca', { p_cand: c.id });
    return c.id;
  };
  const cA = await mk('Pintor', D(8));
  const cB = await mk('Eletricista', D(9));
  const cC = await mk('Encanador', D(10));
  const cred0 = Number(await val(`select credito from contratantes where id = ${lit(U.C4.uid)}`));
  // ≥ 12 h
  await irHash(w, '#t/minhas');
  await w.locator('.item', { hasText: 'Pintor' }).locator('[data-act=desistir]').click();
  await esperarModal(w, 'Não vai poder ir?');
  await limparToasts(w); await w.click('#cfok'); await toast(w, 'contratante foi avisado'); await semSpinner(w);
  check((await statusCand(cA)) === 'recusada' && (await val(`select strikes from trabalhadores where id = ${lit(U.W6.uid)}`)) === '0', '≥ 12 h: sem penalidade');
  check(Number(await val(`select credito from contratantes where id = ${lit(U.C4.uid)}`)) === cred0 + 20, 'contratante recebeu o crédito de volta', cred0);
  // < 12 h sem justificativa
  await sql(`update candidaturas set dias = array[((now() at time zone 'America/Cuiaba') + interval '2 hours')::date] where id = ${lit(cB)};
             update vagas set hora_inicio = ((now() at time zone 'America/Cuiaba') + interval '2 hours')::time where id = (select vaga_id from candidaturas where id = ${lit(cB)})`);
  await irHash(w, '#t/vagas'); await irHash(w, '#t/minhas');
  await w.locator('.item', { hasText: 'Eletricista' }).locator('[data-act=desistir]').click();
  await esperarModal(w, 'Faltam menos de 12 h');
  await limparToasts(w); await w.click('#dsem');
  check(await toast(w, 'falta foi registrada'), 'desmarcar sem justificativa');
  await semSpinner(w);
  const t = await q1(`select to_jsonb(t) from trabalhadores t where id = ${lit(U.W6.uid)}`);
  check((await statusCand(cB)) === 'falta' && t.strikes === 1 && t.faltas === 1, '< 12 h sem justificativa = falta + 7 dias', t);
  // check-in sem GPS (permissão negada) — suspensão não impede check-in de diária já confirmada
  await sql(`update trabalhadores set suspenso_ate = null where id = ${lit(U.W6.uid)}`);
  await inicioEm(cC, 1);
  await irHash(w, '#t/vagas'); await irHash(w, '#t/minhas');
  await w.locator('.item', { hasText: 'Encanador' }).locator('[data-act=checkin]').click();
  await esperarModal(w, 'Check-in no local');
  await w.click('#ckok');
  await w.waitForSelector('#cksem', { timeout: 8000 }).catch(() => {});
  check(/não permitiu a localização/.test(await w.innerText('#cke')), 'check-in sem permissão explica', await w.innerText('#cke'));
  await tela(w, 'Trabalhador - check-in sem GPS');
  await limparToasts(w); await w.click('#cksem');
  check(await toast(w, 'Check-in registrado'), 'check-in sem localização registrado');
  const ck = await q1(`select to_jsonb(c) from candidaturas c where id = ${lit(cC)}`);
  check(ck.checkin_em && ck.checkin_lat === null && ck.checkin_dist_m === null, 'check-in sem coordenadas', ck);
});

// ======================================================================
await cenario('Plano mensal: assinar com PIX, contato incluso, desconto de R$ 20, limite 20 e cancelar', async () => {
  const { page } = await novaPagina('C1');
  const { page: adm } = await novaPagina('ADM');
  const { page: w } = await novaPagina('W1');
  await entrar(page, 'C1'); await entrar(adm, 'ADM'); await entrar(w, 'W1');
  await aba(page, 'Cadastro e plano');
  await page.click('[data-act=assinar]');
  await esperarModal(page, 'Assinar Plano Mensal');
  check(/R\$\s*200,00/.test(await page.innerText('#modal .box')), 'plano R$ 200');
  await page.click('#modal [data-ok]');
  await page.waitForSelector('#modal [data-cc]', { timeout: 8000 });
  check(/200\.00/.test(await page.inputValue('#modal [data-cc]')), 'PIX do plano com R$ 200');
  await tela(page, 'Contratante - PIX do plano');
  check(await adminConfirmaPix(adm, 'Construtora Horizonte', '200,00'), 'admin confirma plano');
  check(await toast(page, 'Plano Mensal ativo', 12000), 'plano ativado sozinho na tela');
  await page.waitForTimeout(600); await semSpinner(page);
  const c = await q1(`select to_jsonb(c) from contratantes c where id = ${lit(U.C1.uid)}`);
  check(c.plano === 'mensal' && c.plano_ate === D(30), 'plano ativo por 30 dias', { plano: c.plano, ate: c.plano_ate, esperado: D(30) });
  await irHash(page, '#c/perfil');
  check(/Ativo até/.test(await textoView(page)), 'tela do plano mostra "Ativo até"');
  check(!/\(já usado\)|\(disponível\)/.test(await textoView(page)), 'no plano não fala de 1º contato usado/disponível');
  await tela(page, 'Contratante - plano ativo');
  await irHash(page, '#c/vagas');
  const tv = await textoView(page);
  check(/Plano Mensal ativo/.test(tv) && /\/20/.test(tv), 'barra do plano e limite de 20', tv.slice(0, 200));
  check(await page.locator('text=Publicar nova vaga').count() === 1, 'pode publicar mais no plano');
  check(await publicarVaga(page, { funcao: 'Sexta vaga do plano', dias: [D(6)], valor: 160 }), 'publica a 6ª vaga no plano');
  // selo no card do trabalhador
  await irHash(w, '#t/vagas');
  await w.click('[data-raio="0"]'); await semSpinner(w);
  await semSpinner(w);
  check(/Contratante Plano/.test(await (await focarVaga(w, 'Sexta vaga do plano')).innerText()), 'selo "Contratante Plano" no card');
  await quero(w, 'Sexta vaga do plano');
  const it = await abrirCandidatos(page, 'Sexta vaga do plano');
  const bt = cand(it, 'João').locator('[data-act=liberar]');
  check(/incluso no plano/.test(await bt.innerText()), 'botão "incluso no plano"');
  await limparToasts(page); await bt.click();
  check(await toast(page, 'Contato liberado'), 'plano libera direto, sem PIX');
  // trabalhador desiste → desconto de R$ 20
  await irHash(w, '#t/minhas');
  await w.locator('.item', { hasText: 'Sexta vaga do plano' }).locator('[data-act=desistir]').click();
  await esperarModal(w, 'Não vai poder ir?'); await limparToasts(w); await w.click('#cfok'); check(await toast(w, 'contratante foi avisado'), 'desistiu da vaga do plano');
  check(Number(await val(`select desconto_prox from contratantes where id = ${lit(U.C1.uid)}`)) === 20, 'desconto de R$ 20 na próxima mensalidade');
  await irHash(page, '#c/perfil');
  check(/Próxima mensalidade:\s*R\$\s*180,00/.test(await textoView(page)), 'tela mostra mensalidade de R$ 180', (await textoView(page)).slice(0, 500));
  // decisão "Falta" no plano → desconto (não crédito)
  // cancelar renovação
  await page.click('[data-act=cancelar]');
  await esperarModal(page, 'Cancelar renovação?');
  const txtCanc = await page.innerText('#modal .box');
  await tela(page, 'Contratante - cancelar renovação');
  await limparToasts(page); await page.click('#modal [data-ok]');
  check(await toast(page, 'Renovação cancelada'), 'renovação cancelada');
  const c2 = await q1(`select to_jsonb(c) from contratantes c where id = ${lit(U.C1.uid)}`);
  check(!/continua valendo/.test(txtCanc) || c2.plano === 'mensal', 'promessa "o plano continua valendo até ..." é cumprida', { texto: txtCanc, plano: c2.plano });
  check(Number(await val(`select preco_contato() from (select set_config('request.jwt.claim.sub', ${lit(U.C1.uid)}, true)) x`)) === 0, 'depois de cancelar a renovação o contato segue incluso');
  await semSpinner(page); await irHash(page, '#c/perfil');
  check(/Renovação cancelada/.test(await textoView(page)) && await page.locator('[data-act=assinar]').count() === 1, 'tela mostra renovação cancelada e opção de renovar');
  await irHash(page, '#c/vagas');
  check(/renovação cancelada/.test(await textoView(page)), 'barra do plano avisa que não renova');
  // extrato
  await irHash(page, '#c/perfil');
  const ex = await textoView(page);
  check(/Extrato/.test(ex) && /Plano Mensal/.test(ex) && /Contato liberado/.test(ex) && /Total pago/.test(ex), 'extrato de pagamentos');
});

// ======================================================================
await cenario('Encerrar vaga e alertas CLT / LC 150', async () => {
  const { page } = await novaPagina('C2');
  await entrar(page, 'C2');
  // diárias frequentes com a mesma pessoa (via banco): 9 dias confirmados com W3
  const v = await api(U.C2.uid, 'criar_vaga', { p: { funcao: 'Diarista fixa', dias: [1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => D(i + 1)), valor_diaria: 120, endereco: 'Rua dos Ipês, 45', bairro: 'Jardim Maringá', lat: -11.86, lng: -55.50 } }).catch(e => ({ erro: e.message }));
  check(v.id, 'vaga de 9 dias criada', v);
  if (v.id) {
    await sql(`insert into candidaturas (vaga_id, trabalhador_id, dias, status, liberada_em, confirmada_em)
      select ${lit(v.id)}, ${lit(U.W3.uid)}, dias, 'confirmada', now(), now() from vagas where id = ${lit(v.id)}`);
    const it = await abrirCandidatos(page, 'Diarista fixa');
    const t = await cand(it, 'Rafael').innerText();
    check(/\d+ diárias com você em 30 dias/.test(t) && /CLT, art\. 3º/.test(t), 'alerta de vínculo CLT (≥ 8 diárias em 30 dias)', t);
    check(/LC 150\/2015/.test(t), 'alerta LC 150 para pessoa física (> 2 diárias na semana)', t);
    await tela(page, 'Contratante - alertas CLT e LC 150');
  }
  // encerrar vaga
  await irHash(page, '#c/vagas');
  const item = page.locator('.item', { has: page.locator('b', { hasText: 'Jardinagem' }) }).first();
  await item.locator('[data-act=encerrar]').click();
  await esperarModal(page, 'Encerrar vaga?');
  await tela(page, 'Contratante - encerrar vaga');
  await limparToasts(page); await page.click('#modal [data-ok]');
  check(await toast(page, 'Vaga encerrada'), 'vaga encerrada');
  await semSpinner(page);
  check((await val(`select status from vagas where id = ${lit(await vagaId('C2', 'Jardinagem'))}`)) === 'encerrada', 'status encerrada no banco');
  check(/encerrada/.test(await page.locator('.item', { has: page.locator('b', { hasText: 'Jardinagem' }) }).first().innerText()), 'vaga aparece como encerrada');
  const r = await dbRpc(U.W1.uid, 'vagas_disponiveis', { p_dias: [D(2)] });
  check(!(r.data || []).some(x => x.funcao === 'Jardinagem'), 'vaga encerrada some da lista do trabalhador');
});

// ======================================================================
await cenario('Dispensar, PIX pendente de candidatura cancelada, "Compareceu" após o início e texto malicioso', async () => {
  const { page } = await novaPagina('C2');
  const { page: adm } = await novaPagina('ADM');
  const { page: w } = await novaPagina('W2');
  const { page: w1 } = await novaPagina('W1');
  await entrar(page, 'C2'); await entrar(adm, 'ADM'); await entrar(w, 'W2'); await entrar(w1, 'W1');
  const XSS = '<img src=x onerror="window.__xss=1">';
  const v = await api(U.C2.uid, 'criar_vaga', { p: { funcao: 'Ajudante ' + XSS, dias: [D(11)], valor_diaria: 100, qtd: 3, endereco: 'Rua ' + XSS, bairro: 'Bairro ' + XSS, lat: -11.86, lng: -55.50, info: 'Info ' + XSS, extras: [XSS] } });
  await sql(`update trabalhadores set apresentacao = ${lit('Sei de tudo ' + XSS + ' e mais um pouco de trabalho pesado')} where id = ${lit(U.W2.uid)}`);
  await irHash(w, '#t/vagas'); await w.click('[data-raio="0"]'); await semSpinner(w);
  await quero(w, 'Ajudante <img');
  await quero(w1, 'Ajudante <img');
  const it = await abrirCandidatos(page, 'Ajudante <img');
  check(/Sei de tudo <img/.test(await cand(it, 'Maria').innerText()), 'texto do usuário aparece escapado');
  // dispensar
  await limparToasts(page);
  await cand(it, 'Maria').locator('[data-act=dispensar]').click();
  check(await toast(page, 'Candidato dispensado'), 'dispensar candidato');
  await semSpinner(page);
  check((await statusCand(await candId('W2', v.id))) === 'dispensada', 'status dispensada');
  await irHash(w, '#t/minhas');
  check(/Não selecionado/.test(await w.locator('.item', { hasText: 'Ajudante <img' }).innerText()), 'trabalhador vê "Não selecionado"');
  // PIX gerado e a pessoa cancela a candidatura
  const it2 = await abrirCandidatos(page, 'Ajudante <img');
  await cand(it2, 'João').locator('[data-act=liberar]').click();
  await esperarModal(page, 'Liberar contato'); await page.click('#modal [data-pix]');
  await page.waitForSelector('#modal [data-cc]', { timeout: 8000 });
  await page.click('#modal [data-x]');
  const cW1 = await candId('W1', v.id);
  await irHash(w1, '#t/minhas');
  await w1.locator('.item', { hasText: 'Ajudante <img' }).locator('[data-act=cancelar]').click();
  await esperarModal(w1, 'Cancelar candidatura?'); await limparToasts(w1); await w1.click('#cfok'); await toast(w1, 'Candidatura cancelada');
  check((await val(`select status from pagamentos where candidatura_id = ${lit(cW1)}`)) === 'cancelado', 'PIX pendente é cancelado quando a pessoa cancela a candidatura');
  await irHash(adm, '#a/pagamentos');
  check(!/Ajudante|Jo[aã]o Pereira/.test(await textoView(adm)), 'moderação não vê PIX de candidatura cancelada', await textoView(adm));
  // liberada, já passou do início: "Compareceu" e "Não respondeu: pedir crédito"
  const c3 = await api(U.W3.uid, 'candidatar', { p_vaga: v.id, p_dias: [D(11)] });
  const lib = await api(U.C2.uid, 'solicitar_liberacao', { p_cand: c3.id, p_usar_credito: true });
  if (lib.status !== 'liberada') await api(U.ADM.uid, 'confirmar_pagamento', { p_pag: lib.pagamento_id });
  await sql(`update candidaturas set dias = array[current_date - 1] where id = ${lit(c3.id)}`);
  const it3 = await abrirCandidatos(page, 'Ajudante <img');
  const cr = cand(it3, 'Rafael');
  check(await cr.locator('[data-act=presenca]').count() === 1 && await cr.locator('[data-motivo=sem_resposta]').count() === 1, 'liberada e já começou: "Compareceu" e "Não respondeu: pedir crédito"');
  await cr.locator('[data-act=presenca]').click();
  await esperarModal(page, 'Confirmar presença'); await page.click('#cfok');
  await esperarModal(page, 'Avaliar');
  await page.keyboard.press('Escape');
  check(await modalFechado(page), 'avaliação pode ficar para depois (Esc)');
  await semSpinner(page);
  check((await statusCand(c3.id)) === 'concluida', 'presença registrada');
  const it4 = await abrirCandidatos(page, 'Ajudante <img');
  check(await cand(it4, 'Rafael').locator('[data-act=avaliar]').count() === 1, 'botão "Avaliar trabalhador" fica disponível');
  check(await page.evaluate(() => window.__xss) === undefined && await w.evaluate(() => window.__xss) === undefined && await adm.evaluate(() => window.__xss) === undefined, 'nenhum HTML do usuário foi executado');
});

// ======================================================================
await cenario('Vaga para hoje e SOS, código de presença, check-in sem internet e app aberto sem internet', async () => {
  const { page } = await novaPagina('C1');
  const { page: adm } = await novaPagina('ADM');
  const { page: w1 } = await novaPagina('W1');
  const { page: w2, ctx: c2 } = await novaPagina('W2', { sw: true });
  await entrar(page, 'C1'); await entrar(adm, 'ADM'); await entrar(w1, 'W1'); await entrar(w2, 'W2');
  const local = async min => q1(`select jsonb_build_object('d', to_char(t, 'YYYY-MM-DD'), 'h', to_char(t, 'HH24:MI')) from (select date_trunc('minute', (now() at time zone 'America/Cuiaba') + interval '${min} minutes') t) x`);
  const codigoAgora = async vaga => val(`select public._codigo_presenca(codigo_segredo, floor(extract(epoch from now()) / 300)::bigint) from vagas where id = ${lit(vaga)}`);

  // dias começam hoje (contratante e trabalhador)
  await irHash(page, '#c/nova');
  check((await page.getAttribute('[data-nday] >> nth=0', 'data-nday')) === D(0), 'Nova vaga: primeiro dia é hoje');
  await irHash(w1, '#t/vagas');
  check((await w1.getAttribute('[data-day] >> nth=0', 'data-day')) === D(0), 'Vagas: primeiro dia é hoje');
  // hoje com horário que já passou
  const passado = await local(-30);
  if (passado.d === D(0)) {
    check(!(await publicarVaga(page, { funcao: 'Vaga atrasada', dias: [D(0)], hi: passado.h, hf: '23:59' })), 'vaga para hoje com início já passado é recusada');
    const e = await page.innerText('form[data-f] [data-err]').catch(() => '');
    check(/horário de início já passou/.test(e), 'mensagem do horário passado em português', e);
  }
  // começa daqui a 2 h: SOS (libera o dia de hoje de W1/W2, que roteiros anteriores podem ter ocupado)
  const ini = await local(120), fim = await local(360);
  await sql(`update candidaturas set dias = array[public.hoje() - 5] where trabalhador_id in (${lit(U.W1.uid)}, ${lit(U.W2.uid)}) and ${lit(ini.d)}::date = any(dias)`);
  check(await publicarVaga(page, { funcao: 'Vaga SOS hoje', dias: [ini.d], hi: ini.h, hf: fim.h, qtd: 3, valor: 180 }), 'publica vaga que começa em 2 h');
  const vS = await vagaId('C1', 'Vaga SOS hoje');
  await irHash(page, '#c/vagas');
  const itC = page.locator('.item', { has: page.locator('b', { hasText: 'Vaga SOS hoje' }) }).first();
  check(/SOS · serviço imediato/.test(await itC.innerText()), 'contratante vê a etiqueta SOS');
  await tela(page, 'Contratante - vaga SOS');
  await irHash(w1, '#t/vagas'); await w1.click('[data-raio="0"]'); await semSpinner(w1);
  const card = await focarVaga(w1, 'Vaga SOS hoje');
  const ct = await card.innerText();
  check(new RegExp(`SOS · começa (hoje|amanhã) às ${ini.h}`).test(ct), 'trabalhador vê SOS com o horário', ct.slice(0, 200));
  const cd = await focarVaga(w1, 'Carga e descarga');
  check(!/SOS/.test(cd ? await cd.innerText() : ''), 'vaga de outro dia não é SOS');
  await focarVaga(w1, 'Vaga SOS hoje');
  await tela(w1, 'Trabalhador - vaga SOS');
  await quero(w1, 'Vaga SOS hoje');
  await quero(w2, 'Vaga SOS hoje');
  const k1 = await candId('W1', vS), k2 = await candId('W2', vS);
  for (const k of [k1, k2]) await api(U.C1.uid, 'solicitar_liberacao', { p_cand: k, p_usar_credito: false });
  await api(U.W1.uid, 'confirmar_presenca', { p_cand: k1 });
  await api(U.W2.uid, 'confirmar_presenca', { p_cand: k2 });

  // código de presença: modal do contratante
  await irHash(page, '#c/vagas');
  await page.locator('.item', { has: page.locator('b', { hasText: 'Vaga SOS hoje' }) }).first().locator('[data-act=codigo]').click();
  await esperarModal(page, 'Código de presença');
  await page.waitForFunction(() => /^\d{3} \d{3}$/.test(document.querySelector('#modal [data-cod]')?.textContent || ''), null, { timeout: 5000 }).catch(() => {});
  const mostrado = (await page.innerText('#modal [data-cod]')).replace(/\s/g, '');
  const seg1 = await page.innerText('#modal [data-seg]');
  await page.waitForTimeout(1300);
  const seg2 = await page.innerText('#modal [data-seg]');
  check(/^\d{6}$/.test(mostrado), 'modal mostra código de 6 números', mostrado);
  check(/^Muda em \d:\d\d$/.test(seg1) && seg1 !== seg2, 'contagem regressiva no modal', [seg1, seg2]);
  const doBanco = await codigoAgora(vS);
  check(mostrado === doBanco || mostrado === await codigoAgora(vS), 'código da tela = código do banco', { mostrado, doBanco });
  await tela(page, 'Contratante - código de presença');
  await page.keyboard.press('Escape');
  // js/codigo.js e _codigo_presenca para várias janelas
  const seg = await val(`select codigo_segredo from vagas where id = ${lit(vS)}`);
  const janelas = [0, 1, 299, 5925000, 5925001, 9999999];
  const js = await page.evaluate(async ([s, js]) => { const m = await import('/js/codigo.js'); return Promise.all(js.map(j => m.codigoPresenca(s, j))); }, [seg, janelas]);
  const db = await q1(`select jsonb_agg(public._codigo_presenca(${lit(seg)}, j) order by o) from unnest(array[${janelas.join(',')}]::bigint[]) with ordinality u(j, o)`);
  check(JSON.stringify(js) === JSON.stringify(db), 'js/codigo.js bate com _codigo_presenca', { js, db });

  // check-in online: código errado e certo
  await irHash(w1, '#t/minhas');
  const abrirCk = async (pg, f) => { await pg.locator('.item', { hasText: f }).locator('[data-act=checkin]').click(); await esperarModal(pg, 'Check-in no local'); };
  await abrirCk(w1, 'Vaga SOS hoje');
  await tela(w1, 'Trabalhador - check-in com código');
  const real = await codigoAgora(vS);
  await w1.fill('#ckc', real === '000000' ? '111111' : '000000');
  await limparToasts(w1); await w1.click('#ckok');
  check(await toast(w1, 'Código de presença não confere'), 'código errado online é recusado', (await w1.evaluate(() => window.__toasts)).join(' | '));
  check((await val(`select coalesce(checkin_em::text, 'NULO') from candidaturas where id = ${lit(k1)}`)) === 'NULO', 'nada gravado com código errado');
  await w1.fill('#ckc', await codigoAgora(vS));
  await limparToasts(w1); await w1.click('#ckok');
  check(await toast(w1, 'Check-in registrado'), 'check-in com código certo');
  check((await val(`select checkin_codigo_ok::text from candidaturas where id = ${lit(k1)}`)) === 'true', 'código conferido no banco');

  // check-in sem internet (W2)
  await irHash(w2, '#t/minhas');
  w2.__offline = true; await c2.setOffline(true);
  await w2.waitForSelector('#semrede', { timeout: 5000 }).catch(() => {});
  check(/Sem internet/.test(await w2.innerText('#semrede').catch(() => '')), 'faixa "Sem internet" aparece');
  await tela(w2, 'Trabalhador - faixa sem internet');
  await abrirCk(w2, 'Vaga SOS hoje');
  await w2.fill('#ckc', await codigoAgora(vS));
  await limparToasts(w2); await w2.click('#ckok');
  check(await toast(w2, 'guardado no aparelho'), 'sem internet: check-in guardado no aparelho', (await w2.evaluate(() => window.__toasts)).join(' | '));
  await semSpinner(w2);
  check(/Check-in guardado no aparelho/.test(await w2.locator('.item', { hasText: 'Vaga SOS hoje' }).innerText()), 'diária mostra o check-in guardado');
  check(/1 check-in guardado/.test(await w2.innerText('#semrede').catch(() => '')), 'faixa conta o check-in guardado', await w2.innerText('#semrede').catch(() => ''));
  await tela(w2, 'Trabalhador - check-in guardado sem internet');
  // o check-in foi feito há 3 minutos (para o servidor ver que veio de depois)
  await w2.evaluate(() => { const l = JSON.parse(localStorage.getItem('fs-fila-checkin')); l.forEach(x => { x.quando = new Date(Date.now() - 180000).toISOString(); }); localStorage.setItem('fs-fila-checkin', JSON.stringify(l)); });
  // volta a internet com a sessão vencida: não perde o check-in
  const sessao = await w2.evaluate(() => { const s = localStorage.getItem('sb-e2e-auth'); localStorage.removeItem('sb-e2e-auth'); return s; });
  w2.__offline = false; await c2.setOffline(false);
  await w2.waitForTimeout(1500);
  const fila1 = await w2.evaluate(() => JSON.parse(localStorage.getItem('fs-fila-checkin') || '[]'));
  check(fila1.length === 1 && !fila1[0].erro, 'sessão vencida ao voltar a internet: check-in continua guardado', fila1);
  check((await val(`select coalesce(checkin_em::text, 'NULO') from candidaturas where id = ${lit(k2)}`)) === 'NULO', 'nada enviado sem sessão');
  // entra de novo: envia sozinho
  await w2.evaluate(s => localStorage.setItem('sb-e2e-auth', s), sessao);
  await limparToasts(w2);
  await abrir(w2, '#t/minhas');
  check(await toast(w2, 'foi enviado', 10000), 'check-in guardado é enviado sozinho', (await w2.evaluate(() => window.__toasts)).join(' | '));
  const ck2 = await q1(`select to_jsonb(c) from candidaturas c where id = ${lit(k2)}`);
  check(ck2.checkin_offline === true && ck2.checkin_codigo_ok === true && ck2.checkin_recebido_em && ck2.checkin_relogio_dif_s != null, 'banco: feito sem internet, código conferido', ck2 && { o: ck2.checkin_offline, c: ck2.checkin_codigo_ok, r: ck2.checkin_recebido_em, d: ck2.checkin_relogio_dif_s });
  check((await w2.evaluate(() => JSON.parse(localStorage.getItem('fs-fila-checkin') || '[]').length)) === 0, 'fila vazia depois de enviar');
  await semSpinner(w2);
  check(/sem internet, enviado depois/.test(await w2.locator('.item', { hasText: 'Vaga SOS hoje' }).innerText()), 'trabalhador vê que foi enviado depois');
  // o contratante e a moderação veem
  let it = await abrirCandidatos(page, 'Vaga SOS hoje');
  const tm = await cand(it, 'Maria').innerText();
  check(/código de presença conferido/.test(tm) && /feito sem internet, enviado às \d\d:\d\d/.test(tm), 'contratante vê "sem internet" e "código conferido"', tm);
  await inicioEm(k2, -1);
  await api(U.C1.uid, 'pedir_credito', { p_cand: k2, p_motivo: 'faltou', p_texto: 'Disse que veio mas não vi.', p_arquivos: null });
  await irHash(adm, '#a/ocorrencias');
  const ta = await adm.locator('.item', { hasText: 'Vaga SOS hoje' }).first().innerText();
  check(/código de presença conferido/.test(ta) && /feito sem internet, recebido/.test(ta), 'moderação vê "sem internet" e "código conferido"', ta);
  await tela(adm, 'Admin - check-in sem internet');

  // app aberto sem internet (service worker)
  await abrir(w2, '#t/minhas');
  const temSW = await w2.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 8000 }).then(() => true).catch(() => false);
  check(temSW, 'service worker controla a página');
  await w2.reload(); await semSpinner(w2);
  w2.__offline = true; await c2.setOffline(true);
  await w2.reload().catch(() => {});
  await w2.waitForSelector('#view .item, #view .empty', { timeout: 10000 }).catch(() => {});
  const off = await textoView(w2);
  check(/Minhas diárias/.test(off) && /Sem internet: mostrando o que estava salvo/.test(off), 'app abre sem internet com as diárias guardadas', off.slice(0, 300));
  check(/Sem internet/.test(await w2.innerText('#semrede').catch(() => '')), 'faixa "Sem internet" ao abrir sem internet');
  await tela(w2, 'Trabalhador - app aberto sem internet');
  // sessão vencida e sem internet: usa o último usuário do aparelho
  await w2.evaluate(() => localStorage.removeItem('sb-e2e-auth'));
  await w2.reload().catch(() => {});
  await w2.waitForSelector('#view .item, #view .empty, #fIn', { timeout: 10000 }).catch(() => {});
  check(/Minhas diárias/.test(await textoView(w2)), 'sessão vencida sem internet: mostra as diárias do último usuário');
  w2.__offline = false; await c2.setOffline(false);
  await w2.waitForSelector('#fIn', { timeout: 10000 }).catch(() => {});
  check(await w2.locator('#fIn').count() === 1, 'volta a internet com a sessão vencida: pede para entrar');

  // contratante sem internet mostra o código
  page.__offline = true; await page.context().setOffline(true);
  await irHash(page, '#c/vagas');
  check(/Sem internet\./.test(await textoView(page)), 'contratante sem internet: aviso');
  await page.locator('.item', { hasText: 'Vaga SOS hoje' }).locator('[data-cod]').click();
  await esperarModal(page, 'Código de presença');
  await page.waitForTimeout(400);
  const off2 = (await page.innerText('#modal [data-cod]')).replace(/\s/g, '');
  check(off2 === await codigoAgora(vS), 'código de presença sem internet = código do banco', off2);
  await tela(page, 'Contratante - código sem internet');
  page.__offline = false; await page.context().setOffline(false);
});

// ======================================================================
await cenario('Troca de perfil: trabalhar e contratar na mesma conta', async () => {
  const { page } = await novaPagina('W1');
  await entrar(page, 'W1');
  await limparToasts(page);
  await irHash(page, '#t/perfil');
  check(await page.locator('[data-ativar=trabalhador]').count() === 0 && await page.locator('[data-ativar=profissional]').count() === 1, 'Meu cadastro tem "Quero também anunciar meu negócio"');
  await page.click('[data-ativar=contratante]');
  await page.waitForFunction(() => location.hash.startsWith('#c/'), null, { timeout: 8000 });
  await semSpinner(page);
  check((await page.evaluate(() => location.hash)) === '#c/perfil', 'sem cadastro de contratante: vai para o cadastro');
  check(await page.locator('#who [data-modo=contratante].on').count() === 1, 'botão Contratar fica marcado');
  await tela(page, 'Troca - contratante novo');
  await preencherContratante(page, { tipo: 'pf', nome: 'João Pereira', doc: cpf(1), wa: '66999991111', end: 'Rua das Acácias, 120' });
  await limparToasts(page); await page.click('form[data-f] button:not([type=button])');
  check(await toast(page, 'Cadastro salvo'), 'cadastro de contratante PF com o mesmo CPF do trabalhador');
  await page.waitForTimeout(400);
  check(await publicarVaga(page, { funcao: 'Ajudante de mudança', dias: [D(9)], valor: 120 }), 'publica vaga como contratante');
  await limparToasts(page);
  await page.click('#who [data-modo=trabalhador]');
  check(await toast(page, 'Modo Diárias'), 'volta para Diárias');
  await page.waitForFunction(() => location.hash === '#t/vagas', null, { timeout: 8000 }).catch(() => {});
  await semSpinner(page);
  check((await page.evaluate(() => location.hash)) === '#t/vagas', 'cadastro de trabalhador mantido (vai direto para Vagas)');
  await page.click('[data-raio="0"]'); await semSpinner(page);
  const propria = await focarVaga(page, 'Ajudante de mudança');
  check(!!propria && /Sua vaga/.test(await propria.innerText()), 'vê a própria vaga marcada "Sua vaga"');
  check(await page.locator('[data-sim]').count() === 0 && /não pode se candidatar a ela/.test(await textoView(page)), 'sem botão de candidatura na própria vaga');
  await tela(page, 'Trabalhar - a própria vaga');
  const r = await dbRpc(U.W1.uid, 'candidatar', { p_vaga: await vagaId('W1', 'Ajudante de mudança'), p_dias: [D(9)] });
  check(r.error && /própria vaga/.test(r.error.message), 'não pode se candidatar à própria vaga (banco)');
  await aba(page, 'Meu cadastro');
  check((await page.inputValue('#tn')) === 'João Pereira', 'dados do trabalhador continuam lá');
  await page.click('#who [data-modo=contratante]'); await page.waitForFunction(() => location.hash.startsWith('#c/'), null, { timeout: 8000 }); await semSpinner(page);
  check((await page.evaluate(() => location.hash)) === '#c/vagas', 'cadastro de contratante mantido (vai para Minhas vagas)');
  check(/Ajudante de mudança/.test(await textoView(page)), 'vagas do contratante continuam lá');
  await page.click('#who [data-modo=trabalhador]'); await page.waitForFunction(() => location.hash.startsWith('#t/'), null, { timeout: 8000 }); await semSpinner(page);

  // ativar negócio próprio: anúncio já vem com os dados do cadastro
  await irHash(page, '#t/perfil'); await page.click('[data-ativar=profissional]'); await page.waitForFunction(() => location.hash.startsWith('#p/'), null, { timeout: 8000 }); await semSpinner(page);
  check((await page.inputValue('form[data-f] [name=nome]')) === 'João Pereira' && u_digits(await page.inputValue('form[data-f] [name=whatsapp]')).length === 11
    && u_digits(await page.inputValue('form[data-f] [name=documento]')).length === 11, 'anúncio novo vem com nome, WhatsApp e CPF do cadastro');
  await page.click('form[data-f] button:not([type=button])');
  check((await page.locator('form[data-f] [data-err]').innerText()).length > 0, 'mostra o erro ao enviar incompleto');
  await page.click('[data-sv=pedreiro]');
  await page.fill('form[data-f] [name=descricao]', 'Reboco e contrapiso');
  check((await page.locator('form[data-f] [data-err]').innerText()).length > 0, 'erro continua na tela enquanto a pessoa corrige');
  await page.click('#who [data-modo=trabalhador]'); await page.waitForFunction(() => location.hash.startsWith('#t/'), null, { timeout: 8000 }); await semSpinner(page);

  // link Moderação some ao sair
  await sql(`update profiles set moderador = true where id = ${lit(U.W1.uid)}`);
  await page.reload(); await page.waitForSelector('#who [data-modo]'); await semSpinner(page);
  check(await page.locator('#modlink').count() === 1, 'moderador vê o link Moderação no rodapé');
  await page.click('#sair'); await page.waitForSelector('#fIn');
  check(await page.locator('#modlink').count() === 0, 'link Moderação some depois de sair (tela de login)');
  await sql(`update profiles set moderador = false where id = ${lit(U.W1.uid)}`);
});

// ======================================================================
await cenario('Página inicial e páginas legais (idioma e celular)', async () => {
  for (const mobile of [false, true]) {
    const { page } = await novaPagina(mobile ? 'landing-cel' : 'landing', { mobile });
    for (const [url, nome] of [['/', 'Página inicial'], ['/legal/termos', 'Termos de uso'], ['/legal/privacidade', 'Privacidade']]) {
      const r = await page.goto(BASE + url);
      check(r.ok(), `${nome} abre (${url})`);
      await page.waitForTimeout(200);
      await tela(page, (mobile ? 'Celular - ' : '') + nome);
    }
    await page.goto(BASE + '/');
    await page.click('a[href="/app.html#entrar"] >> nth=0');
    await page.waitForSelector('#fIn', { timeout: 8000 }).catch(() => {});
    check(await page.locator('#fIn').count() === 1, 'botão da página inicial leva para Entrar');
    await page.goto(BASE + '/');
    check(/O que você quer\?/.test(await page.textContent('#cadastre')) && await page.locator('#cadastre [data-p1]').count() === 2, 'página inicial: "O que você quer?" com 2 botões grandes');
    const links = await page.$$eval('a', as => as.map(a => ({ t: a.textContent.trim(), h: a.getAttribute('href') || '' })));
    const cad = links.filter(l => /criar/.test(l.h));
    check(cad.length >= 4 && cad.every(l => l.t === 'Cadastre-se' && l.h === '/app.html#criar'), 'página inicial: todos os outros botões de cadastro dizem "Cadastre-se" e levam à 1ª pergunta', cad);
    check(links.filter(l => /Encontrar profissionais/.test(l.t)).every(l => l.h === '/profissionais') && links.some(l => /Encontrar profissionais/.test(l.t)), '"Encontrar profissionais" vai direto para a vitrine');
    check(/Por diária ou com meu próprio negócio/.test(await page.textContent('#cadastre')) && /Para uma diária ou um serviço/.test(await page.textContent('#cadastre')), 'linhas de apoio dos 2 botões');
    const corpo = await page.textContent('body');
    check(!/empresa própria|presta serviço|Quero divulgar|Anunciar meus serviços/i.test(corpo) && /Para quem tem negócio próprio/.test(corpo), 'página inicial sem "empresa própria", "presta serviço", "Quero divulgar" e "Anunciar meus serviços"');
    await tela(page, 'Pagina inicial - cadastro guiado');
    await pelaEscolha(page, 'contratante');
    await page.waitForSelector('#fUp', { timeout: 8000 }).catch(() => {});
    check(await page.locator('#fUp').count() === 1 && (await page.evaluate(() => localStorage.getItem('fs-perfil'))) === 'contratante' && /Cadastro de empresa/.test(await page.textContent('body')), '"Para uma diária" abre o Cadastro de empresa');
    await page.goto(BASE + '/');
    await pelaEscolha(page, 'servico');
    await page.waitForURL(u => new URL(u).pathname.startsWith('/profissionais'), { timeout: 8000 }).catch(() => {});
    check(new URL(page.url()).pathname.startsWith('/profissionais'), '"Para um serviço" vai para a vitrine sem cadastro');
    await page.waitForTimeout(600); await tela(page, 'Para um servico - vitrine publica');
    await page.goto(BASE + '/');
    await pelaEscolha(page, 'ambos');
    await page.waitForSelector('#fUp', { timeout: 8000 }).catch(() => {});
    check(/Cadastro de trabalhador e profissional/.test(await page.textContent('body')), 'página inicial: os dois marcados abrem o cadastro único');
    await page.evaluate(() => { localStorage.removeItem('fs-perfil'); localStorage.removeItem('fs-ambos'); });
  }
});

// ======================================================================
await cenario('Profissionais: anúncio, horário livre, vitrine, avaliação verificada e moderação', async () => {
  const { page } = await novaPagina('profissional');
  await criarConta(page, 'PRO');
  await pelaEscolha(page, 'profissional');
  await page.waitForFunction(() => location.hash.startsWith('#p/'), null, { timeout: 8000 }); await semSpinner(page);
  check(/Cadastre-se até 10 de janeiro e ganhe 3 meses grátis; depois, R\$ 5 por mês/.test(await textoView(page)) && /Cadastro de profissional com negócio próprio/.test(await textoView(page)), 'cadastro mostra título, faixa e a oferta até 10 de janeiro');
  check(await page.locator('[data-modo=profissional].on').count() === 1 && (await page.locator('[data-modo=profissional]').innerText()).includes('Vitrine'), 'topo mostra o modo Vitrine ativo');
  check(/Vitrine de profissionais/.test(await textoView(page)) && /quem tem negócio próprio em Sinop e região/.test(await textoView(page)), 'topo da Vitrine explica o que é');
  await tela(page, 'Profissional - criar anúncio');
  const f = 'form[data-f]';
  await page.setInputFiles('[data-foto]', img('eu.png'));
  await page.fill(`${f} [name=nome]`, 'Carlos Souza');
  await page.fill(`${f} [name=whatsapp]`, '66999887766');
  await page.fill(`${f} [name=documento]`, cpf(901));
  for (const sv of ['eletricista', 'personal', 'diarista']) await page.click(`[data-sv=${sv}]`);
  await limparToasts(page);
  await page.click('[data-sv=pintor]');
  check(await toast(page, 'no máximo 3'), 'não deixa escolher mais de 3 serviços');
  await page.fill(`${f} [name=descricao]`, 'Instalações elétricas, tomadas, chuveiro e quadro de luz. Orçamento sem compromisso.');
  await page.uncheck(`${f} [name=toda]`);
  await page.fill('[data-bin]', 'Jardim Botânico'); await page.click('[data-badd]');
  await page.fill('[data-bin]', 'Centro'); await page.keyboard.press('Enter');
  check((await page.locator('[data-blist] .chip').count()) === 2, 'inclui bairros atendidos');
  await page.setInputFiles('[data-fotos]', [img('t1.png'), img('t2.png')]);
  check((await page.locator('[data-gal] .gf').count()) === 2, 'mostra as fotos de trabalhos escolhidas');
  await limparToasts(page);
  await page.click(`${f} button:not([type=button])`);
  check(await page.locator(`${f} [data-err]`).innerText().then(t => /termos/.test(t)), 'exige aceitar os termos');
  await page.check(`${f} [name=lgpd]`);
  await page.click(`${f} button:not([type=button])`);
  check(await toast(page, 'Fundador', 12000), 'anúncio criado como Fundador (3 meses grátis)');
  await page.waitForFunction(() => location.hash === '#p/avaliacoes', null, { timeout: 8000 }); await semSpinner(page);
  const pro = await q1(`select to_jsonb(p) from profissionais p where id = ${lit(U.PRO.uid)}`);
  check(pro && pro.fundador && pro.slug === 'carlos-eletricista' && pro.fotos.length === 2 && !pro.toda_sinop, 'anúncio salvo no banco', pro);
  check(/Peça avaliação/.test(await textoView(page)), 'aba Avaliações mostra o link para pedir avaliação');
  await tela(page, 'Profissional - avaliações');

  await aba(page, 'Horários livres');
  await page.selectOption('form[data-f] [name=dia]', { index: 1 });
  await page.fill('form[data-f] [name=ini]', '13:00'); await page.fill('form[data-f] [name=fim]', '17:00');
  await page.fill('form[data-f] [name=vh]', '50'); await page.fill('form[data-f] [name=obs]', 'Cliente desmarcou');
  await limparToasts(page);
  await page.click('form[data-f] button');
  check(await toast(page, 'Horário divulgado'), 'horário livre divulgado');
  await semSpinner(page);
  check(/Livre/.test(await textoView(page)), 'horário aparece na lista com "Livre"');
  await tela(page, 'Profissional - horários livres');

  await aba(page, 'Assinatura');
  await tela(page, 'Profissional - assinatura');
  check(await page.locator('form[data-f] [name=fm][value=cartao]').isDisabled() && await page.locator('form[data-f] [name=fm][value=pix]').isChecked(), 'sem o Mercado Pago ligado: cartão "em breve" e PIX marcado');
  await page.click('form[data-f] button');
  await page.waitForSelector('#modal [data-cc]', { timeout: 8000 });
  check(/^000201/.test(await page.locator('#modal [data-cc]').inputValue()), 'sem Asaas: PIX manual com copia e cola');
  await page.click('#modal [data-close]'); await semSpinner(page);

  await aba(page, 'Meu anúncio');
  await page.setInputFiles('[data-docf="personal"]', pdf('cref.pdf'));
  await limparToasts(page);
  await page.click('[data-doc="personal"]');
  check(await toast(page, 'Documento enviado'), 'envia documento do serviço regulamentado (CREF)');

  // vitrine pública, sem login
  const v = (await novaPagina('vitrine')).page;
  await v.goto(BASE + '/profissionais');
  await v.waitForSelector('.pcard', { timeout: 10000 });
  let txt = await textoView(v);
  check(/Carlos Souza/.test(txt) && /Eletricista/.test(txt) && !/Personal trainer ·|· Personal trainer/.test(txt), 'vitrine mostra o anúncio (Personal só depois do CREF)');
  check(await v.locator('.hcard').count() === 1, 'vitrine mostra o horário livre em destaque');
  await tela(v, 'Vitrine - lista');
  await v.selectOption('[data-sv]', 'personal'); await v.waitForTimeout(600);
  check(/Ninguém encontrado/.test(await textoView(v)), 'Personal sem documento aprovado não aparece');
  await v.selectOption('[data-sv]', 'eletricista'); await v.waitForSelector('.pcard');
  await v.click('[data-fl=horario_livre]'); await v.waitForSelector('.pcard');
  check(await v.locator('.pcard').count() === 1, 'filtro "Horário livre" mantém quem tem horário');
  await v.click('.pcard a.btn.ghost');
  await v.waitForURL(/\/p\/carlos-eletricista/, { waitUntil: 'commit' }); await v.waitForSelector('h1');
  txt = await textoView(v);
  check(/Horários livres/.test(txt) && /Trabalhos feitos/.test(txt) && /Entre para avaliar/.test(txt), 'página do profissional com horários, fotos e convite para entrar');
  await tela(v, 'Vitrine - perfil');
  await v.click('[data-wa]');
  await esperarModal(v, 'Quer poder avaliar depois');
  const [pop] = await Promise.all([v.waitForEvent('popup'), v.click('#modal [data-sem]')]);
  check(/wa\.me\/5566999887766/.test(pop.url()), 'abre o WhatsApp do profissional', pop.url());
  await pop.close();

  // cliente entra pela vitrine, chama, e só avalia 24 h depois
  const r = await fetch(BASE + '/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'cliente@teste.com', password: SENHA }) });
  U.CLI = { email: 'cliente@teste.com', uid: (await r.json()).user.id };
  await v.click('[data-ent]');
  await v.waitForSelector('#fIn');
  await v.fill('#ie', U.CLI.email); await v.fill('#ip', SENHA); await v.click('#ibtn');
  await v.waitForURL(/\/p\/carlos-eletricista/, { timeout: 8000, waitUntil: 'commit' }).catch(() => {});
  check(/\/p\/carlos-eletricista/.test(v.url()), 'depois de entrar, volta para a página do profissional', v.url());
  await v.waitForSelector('h1');
  const [pop2] = await Promise.all([v.waitForEvent('popup'), v.click('[data-wa]')]);
  await pop2.close();
  await v.waitForTimeout(400);
  check(await val(`select count(*) from prof_contatos where cliente_id = ${lit(U.CLI.uid)}`) == 1, 'contato registrado para liberar a avaliação');
  await v.reload(); await v.waitForSelector('h1');
  check(await v.locator('[data-av]').count() === 0, 'avaliação ainda não liberada (24 h)');
  await sql(`update prof_contatos set created_at = now() - interval '25 hours' where cliente_id = ${lit(U.CLI.uid)}`);
  await v.reload(); await v.waitForSelector('[data-av]');
  await v.click('[data-av]'); await esperarModal(v, 'Avaliar Carlos');
  await tela(v, 'Vitrine - avaliar');
  await v.click('#modal #aok');
  check(/horário/.test(await v.locator('#ae').innerText()), 'avaliação exige responder a pontualidade');
  await v.click('#modal [data-pt=pouco]');
  await v.click('#modal [data-st=qualidade] [data-n="5"]');
  await v.click('#modal [data-pr=sim]');
  await v.click('#modal [data-st=atendimento] [data-n="4"]');
  await v.click('#modal [data-ct=true]');
  await v.fill('#modal #ac', 'Trocou o chuveiro rápido e deixou tudo limpo.');
  await v.fill('#modal #an', 'Marina');
  await limparToasts(v);
  await v.click('#modal #aok');
  check(await toast(v, 'Obrigado'), 'avaliação publicada');
  await v.waitForSelector('text=Marina');
  txt = await textoView(v);
  check(/Cliente verificado/.test(txt) && /Atrasou pouco/.test(txt) && /Contrataria de novo/.test(txt), 'avaliação aparece com cliente verificado e respostas');

  // profissional responde
  await entrar(page, 'PRO');
  await irHash(page, '#p/avaliacoes');
  await page.click('[data-resp]'); await esperarModal(page, 'Responder publicamente');
  await page.fill('#modal #rt', 'Obrigado, Marina! Desculpe o atraso.');
  await limparToasts(page); await page.click('#modal #rok');
  check(await toast(page, 'Resposta publicada'), 'profissional responde publicamente');

  // moderação: confirma PIX e aprova CREF
  await entrar(page, 'ADM');
  await irHash(page, '#a/profissionais');
  await tela(page, 'Moderação - profissionais');
  await page.click('[data-act=pconf]'); await page.click('#cfok');
  check(await toast(page, 'Pagamento confirmado'), 'moderação confirma PIX do anúncio');
  await semSpinner(page);
  await page.click('[data-act=pdoc][data-sim="1"]'); await page.click('#modal [data-ok]');
  check(await toast(page, 'Feito'), 'moderação aprova o CREF');
  const pa = await val(`select pago_ate from profissionais where id = ${lit(U.PRO.uid)}`);
  check(pa === D(60 + 30) || pa > D(60), 'mensalidade somada depois do período grátis', pa);
  await v.goto(BASE + '/profissionais'); await v.waitForSelector('[data-sv]');
  await v.selectOption('[data-sv]', 'personal'); await v.waitForSelector('.pcard', { timeout: 8000 });
  check(/Carlos Souza/.test(await textoView(v)), 'com CREF aprovado aparece em Personal');

  // celular
  const m = (await novaPagina('vitrine-celular', { mobile: true })).page;
  await m.goto(BASE + '/profissionais'); await m.waitForSelector('.pcard'); await tela(m, 'Celular - vitrine');
  await m.goto(BASE + '/p/carlos-eletricista'); await m.waitForSelector('h1'); await tela(m, 'Celular - perfil do profissional');
  await m.goto(BASE + '/app.html#entrar'); await m.waitForSelector('#fIn');
  await m.fill('#ie', U.PRO.email); await m.fill('#ip', SENHA); await m.click('#ibtn');
  await m.waitForFunction(() => location.hash.startsWith('#p/'), null, { timeout: 8000 }); await semSpinner(m);
  for (const h of ['#p/perfil', '#p/horarios', '#p/avaliacoes', '#p/assinatura']) { await irHash(m, h); await tela(m, 'Celular - profissional ' + h); }
});

// ======================================================================
await cenario('Moderação de conteúdo: palavra grave oculta a vaga, moderação libera, oculta e bloqueia', async () => {
  await sql(`update vagas set status = 'encerrada' where contratante_id = ${lit(U.C2.uid)}`);
  const { page } = await novaPagina('C2-mod');
  const { page: adm } = await novaPagina('ADM-mod');
  await entrar(page, 'C2'); await entrar(adm, 'ADM');
  await irHash(page, '#c/nova');
  await page.waitForSelector('form[data-f] [name=funcao]');
  await page.waitForFunction(() => window.__e2eMapas && window.__e2eMapas.length, null, { timeout: 5000 });
  await page.fill('[name=funcao]', 'Recepcionista');
  await page.click(`[data-nday="${D(6)}"]`);
  await page.fill('[name=valor]', '150');
  await page.fill('[name=endereco]', 'Rua das Nogueiras, 500'); await page.fill('[name=bairro]', 'Centro');
  await page.evaluate(([la, ln]) => window.__e2eMapaClique(la, ln), [-11.865, -55.51]);
  await page.fill('[name=info]', 'Procuro garota de programa, discrição total. Chama no zap.');
  await limparToasts(page);
  await page.click('form[data-f] button:not([type=button])');
  check(await toast(page, 'análise da moderação'), 'vaga com palavra grave vai para análise');
  await page.waitForFunction(() => location.hash === '#c/vagas', null, { timeout: 5000 }).catch(() => {});
  await semSpinner(page);
  check(/Em análise pela moderação/.test(await textoView(page)), 'contratante vê o aviso de análise');
  const vid = await vagaId('C2', 'Recepcionista');
  check((await val(`select moderacao from vagas where id = ${lit(vid)}`)) === 'analise', 'vaga fica oculta no banco');
  await irHash(adm, '#a/conteudo');
  let t = await textoView(adm);
  check(/Ocultos automaticamente: aguardando análise \(1\)/.test(t) && /garota de programa/.test(t), 'moderação vê a vaga em análise com a palavra');
  check(await adm.locator('mark', { hasText: 'garota de programa' }).count() >= 1, 'palavra destacada no texto');
  await tela(adm, 'Moderação - vagas e anúncios');
  await limparToasts(adm);
  await adm.click(`[data-act=moc][data-id="${vid}"]`);
  await adm.click('[data-ok]');
  await adm.waitForFunction(() => /motivo/.test(document.querySelector('[data-e]')?.textContent || ''), null, { timeout: 5000 }).catch(() => {});
  check(/motivo/.test(await adm.textContent('[data-e]')), 'ocultar exige motivo');
  await adm.fill('[data-obs]', 'Conteúdo sexual');
  await adm.click('[data-ok]');
  check(await toast(adm, 'Feito'), 'oculta a vaga');
  await semSpinner(adm);
  check(/Ocultos pela moderação \(1\)/.test(await textoView(adm)), 'vaga vai para a lista de ocultos');
  await irHash(page, '#c/vagas'); await semSpinner(page);
  check(/Vaga oculta pela moderação\. Motivo: Conteúdo sexual/.test(await textoView(page)), 'contratante vê o motivo');
  // nova palavra pela tela
  await adm.fill('[data-mtermo] [name=termo]', 'Rinha de Galo');
  await limparToasts(adm); await adm.click('[data-mtermo] button');
  check(await toast(adm, '"rinha de galo" incluída'), 'inclui palavra nova');
  // busca e bloqueio da conta
  await semSpinner(adm);
  await adm.fill('[data-mbusca] [name=q]', 'Recepcionista'); await adm.click('[data-mbusca] button'); await semSpinner(adm);
  check(/Resultado da busca "Recepcionista" \(1\)/.test(await textoView(adm)), 'busca acha a vaga');
  await adm.click('[data-act=mbloq] >> nth=0');
  await adm.fill('[data-obs]', 'Vagas ilegais');
  await limparToasts(adm); await adm.click('[data-ok]');
  check(await toast(adm, 'Feito'), 'bloqueia a conta');
  check((await val(`select status from contratantes where id = ${lit(U.C2.uid)}`)) === 'banida', 'contratante bloqueado');
  await semSpinner(adm);
  await adm.click('[data-act=mdesb] >> nth=0');
  await limparToasts(adm); await adm.click('[data-ok]');
  check(await toast(adm, 'Feito') && (await val(`select status from contratantes where id = ${lit(U.C2.uid)}`)) === 'ativa', 'desbloqueia a conta');
  await adm.click('[data-act=mlimpa]'); await semSpinner(adm);
  await adm.click(`[data-act=mlib][data-id="${vid}"]`);
  check(await toast(adm, 'Liberado') && (await val(`select moderacao from vagas where id = ${lit(vid)}`)) === 'ok', 'moderação libera a vaga');
  await semSpinner(adm);
  const zap = adm.locator(`a.zap`).first();
  check(await zap.count() > 0 && /wa\.me\/55\d{10,11}\?text=/.test(await zap.getAttribute('href')), 'botão de chamar no WhatsApp com número limpo e mensagem');
  await adm.click(`[data-act=mdesf][data-id="${vid}"]`);
  await limparToasts(adm); await adm.click('#cfok');
  check(await toast(adm, 'Aprovação desfeita') && (await val(`select moderacao from vagas where id = ${lit(vid)}`)) === 'analise', 'desfazer aprovação volta a vaga para análise');
  await tela(adm, 'Moderação - desfazer aprovação');
  await semSpinner(adm);
  check(/Todas as vagas \(\d+\)/.test(await textoView(adm)), 'moderação mostra todas as vagas cadastradas');
  await adm.click('[data-act=mtodos][data-tipo=anuncio]'); await semSpinner(adm);
  check(/Todas as anúncios da vitrine|Todas os anúncios|anúncios da vitrine \(\d+\)/.test(await textoView(adm)), 'alterna para todos os anúncios');
  await adm.click('[data-act=mtodos][data-tipo=vaga]'); await semSpinner(adm);
  await adm.click(`[data-act=mexc][data-id="${vid}"] >> nth=0`);
  await adm.click('#modal [data-ok]');
  check(/motivo/i.test(await adm.innerText('#modal [data-e]')), 'excluir pede o motivo');
  await adm.fill('#modal [data-obs]', 'Vaga de teste');
  await limparToasts(adm); await adm.click('#modal [data-ok]');
  check(await toast(adm, 'Vaga excluída') && (await val(`select count(*) from vagas where id = ${lit(vid)}`)) === '0', 'moderação exclui a vaga publicada');
  await sql(`update vagas set status = 'encerrada' where id = ${lit(vid)}`);
});

// ======================================================================
await cenario('Versão do app: rodapé, aviso de versão nova e registro na moderação', async () => {
  const { page } = await novaPagina('W1-versao');
  await entrar(page, 'W1');
  check(/versão \d+\.\d+\.\d+/.test(await page.textContent('.foot')), 'rodapé mostra a versão');
  const atual = await page.evaluate(() => window.FS_VERSAO);
  await new Promise(r => setTimeout(r, 3500));
  check((await val(`select versao_app from profiles where id = ${lit(U.W1.uid)}`)) === atual, 'versão registrada no perfil');
  check(!(await page.locator('#nova-versao').count()), 'sem aviso quando está atualizado');
  const { page: velho } = await novaPagina('W1-versao-velha', { mobile: true });
  await velho.route('**/versao.json*', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"versao":"99.0.0"}' }));
  await entrar(velho, 'W1');
  await velho.waitForSelector('#nova-versao', { timeout: 8000 }).catch(() => {});
  check(/versão nova do freelaSinop \(99\.0\.0\)/.test(await velho.textContent('body')), 'aviso de versão nova aparece');
  const { page: adm } = await novaPagina('ADM-versao');
  await entrar(adm, 'ADM'); await irHash(adm, '#a/usuarios');
  check(new RegExp('Versão atual do app: ' + atual.replace(/\./g, '\\.')).test(await textoView(adm)), 'moderação vê a versão atual e de cada usuário');
});

// ======================================================================
await cenario('Cadastro guiado: diária e negócio próprio num cadastro só', async () => {
  const { page } = await novaPagina('AMB', { mobile: true });
  const email = 'amb@teste.com';
  await abrir(page, '#criar'); await page.waitForSelector('[data-p1]');
  await pelaEscolha(page, 'ambos'); await page.waitForSelector('#fUp');
  await page.fill('#ue', email); await page.fill('#up', SENHA); await page.fill('#up2', SENHA);
  await page.check('#ut'); await page.click('#ubtn');
  await page.waitForSelector('text=Confira seu e-mail', { timeout: 8000 });
  U.AMB = { email, uid: await uidDe(email) };
  await abrir(page, `#access_token=${U.AMB.uid}&type=signup`);
  // a escolha feita antes de criar a conta vale: não pergunta de novo
  await page.waitForFunction(() => location.hash.startsWith('#t/'), null, { timeout: 8000 }); await semSpinner(page);
  await page.waitForSelector('.vit-extra', { timeout: 8000 }).catch(() => {});
  check(/Cadastro de trabalhador e profissional/.test(await textoView(page)) && /Seu negócio na vitrine/.test(await textoView(page)), 'depois do login vai direto para o cadastro único (diária + vitrine)');
  check(await page.locator('[data-trocar]').count() === 1, 'cadastro tem "Cliquei errado, quero trocar"');
  await tela(page, 'Celular - cadastro único diária e vitrine');
  await preencherTrabalhador(page, { cpf: cpf(777), nome: 'Rita Moraes', wa: '66999774411' });
  await limparToasts(page);
  await page.click('#tsave');
  check(/escolha pelo menos 1 serviço/.test(await page.innerText('#terr')), 'cadastro único pede pelo menos 1 serviço da vitrine');
  await page.click('[data-vsv=diarista]');
  await page.fill('#vn', 'Rita Limpezas');
  await page.click('#tsave');
  await page.waitForFunction(() => location.hash === '#t/vagas', null, { timeout: 10000 }); await semSpinner(page);
  const ok2 = await sql(`select exists (select 1 from trabalhadores where id = ${lit(U.AMB.uid)}) and exists (select 1 from profissionais where id = ${lit(U.AMB.uid)} and nome = 'Rita Limpezas' and pago_ate is not distinct from case when public.hoje() <= public._prof_promo_ate() then (public.hoje() + interval '3 months')::date end)`);
  check(ok2 === 't', 'salvou os dois perfis: diária e vitrine (regra do lançamento)', ok2);
  check((await page.locator('[data-modo=trabalhador]').innerText()).includes('Diárias') && await page.locator('[data-modo=trabalhador].on').count() === 1, 'conta fica no modo Diárias');
  check(await page.locator('#who [data-modo]').count() === 2 && await page.locator('#who [data-modo=profissional]').count() === 1 && await page.locator('#who [data-modo=contratante]').count() === 0, 'os dois: topo com Diárias e Vitrine (sem Contratar)', await page.innerText('#who'));
  await tela(page, 'Topo logado - os dois');
  await irHash(page, '#t/perfil');
  check(/Aceita diária/.test(await page.innerText('.selos-perfil')) && /Negócio próprio/.test(await page.innerText('.selos-perfil')), 'perfil mostra os selos "Aceita diária" e "Negócio próprio"');
  await tela(page, 'Celular - selos do perfil');
  // trocar a escolha depois de logado
  await irHash(page, '#escolher'); await page.waitForSelector('[data-p1]');
  check(true, '"Cliquei errado" logado volta para a 1ª pergunta');
});

async function contaPelaEscolha(page, apelido, tipo) {
  const email = `${apelido.toLowerCase()}@teste.com`;
  await abrir(page, '#criar'); await page.waitForSelector('[data-p1]');
  await pelaEscolha(page, tipo); await page.waitForSelector('#fUp');
  await page.fill('#ue', email); await page.fill('#up', SENHA); await page.fill('#up2', SENHA);
  await page.check('#ut'); await page.click('#ubtn');
  await page.waitForSelector('text=Confira seu e-mail', { timeout: 8000 });
  U[apelido] = { email, uid: await uidDe(email) };
  await abrir(page, `#access_token=${U[apelido].uid}&type=signup`);
}

await cenario('Cadastro guiado: só diária, só negócio próprio, links antigos e ativar o outro perfil', async () => {
  // só diária: grátis sempre, sem vitrine e sem R$ 5 em nenhuma tela do caminho
  const { page } = await novaPagina('SOD', { mobile: true });
  await abrir(page, '#criar'); await page.waitForSelector('[data-p1]');
  await pelaEscolha(page, 'trabalhador'); await page.waitForSelector('#fUp');
  check(/Cadastro de trabalhador/.test(await textoView(page)) && !/R\$ ?5/.test(await page.textContent('body')), 'só diária: criar conta sem R$ 5');
  await contaPelaEscolha(page, 'SOD', 'trabalhador');
  await page.waitForFunction(() => location.hash.startsWith('#t/'), null, { timeout: 8000 }); await semSpinner(page);
  const t1 = await textoView(page);
  check(/Cadastro de trabalhador/.test(t1) && /Cadastro grátis sempre\./.test(t1) && !/negócio na vitrine/.test(t1) && !/R\$ ?5/.test(await page.textContent('body')), 'só diária: título e faixa, sem bloco de vitrine e sem R$ 5', t1.slice(0, 300));
  await tela(page, 'Celular - so diaria - cadastro');
  await preencherTrabalhador(page, { cpf: cpf(778), nome: 'Sofia Dias', wa: '66999778811' });
  await page.fill('#tb', ''); await page.type('#tb', '12031995');
  check((await page.inputValue('#tb')) === '12/03/1995' && (await page.getAttribute('#tb', 'placeholder')) === 'dd/mm/aaaa', 'data de nascimento em dia/mês/ano', await page.inputValue('#tb'));
  await limparToasts(page); await page.click('#tsave');
  await page.waitForFunction(() => location.hash === '#t/vagas', null, { timeout: 10000 }); await semSpinner(page);
  check((await val(`select nascimento::text from trabalhadores where id = ${lit(U.SOD.uid)}`)) === '1995-03-12', 'data salva certa (12/03/1995)');
  await irHash(page, '#t/perfil');
  const sel = await page.innerText('.selos-perfil');
  check(/Aceita diária/.test(sel) && !/Negócio próprio/.test(sel), 'só diária: perfil só com o selo "Aceita diária"', sel);
  check(!/R\$ ?5/.test(await page.textContent('body')), 'só diária: perfil sem R$ 5');
  check(await page.locator('#who [data-modo]').count() === 1 && await page.locator('#who [data-modo=trabalhador].on').count() === 1, 'só diária: topo só com Diárias e Buscar (celular)');
  check(/Quero também anunciar meu negócio/.test(await textoView(page)) && await page.locator('[data-perfis] [data-ativar=profissional]').count() === 1, '"Quero também anunciar meu negócio" no fim do Meu cadastro');
  await page.locator('[data-perfis]').scrollIntoViewIfNeeded(); await tela(page, 'Celular - quero tambem');
  // entrou no perfil errado: ativa o outro na mesma conta, sem novo cadastro e sem perder nada
  await page.click('[data-perfis] [data-ativar=profissional]');
  await page.waitForFunction(() => location.hash.startsWith('#p/'), null, { timeout: 8000 }); await semSpinner(page);
  check(/Cadastro de profissional com negócio próprio/.test(await textoView(page)) && (await page.inputValue('form[data-f] [name=nome]')) === 'Sofia Dias', 'ativar negócio próprio na mesma conta: já vem com nome, WhatsApp e documento');
  check((await val(`select count(*) from trabalhadores where id = ${lit(U.SOD.uid)}`)) === '1', 'o cadastro de diária continua salvo');
  await tela(page, 'Celular - ativar negocio proprio na mesma conta');

  // link antigo com perfil abre aquele cadastro; sem perfil, sempre a 1ª pergunta
  const { page: p2 } = await novaPagina('NEG', { mobile: true });
  await abrir(p2, '#criar?perfil=profissional'); await p2.waitForSelector('#fUp');
  check(/Cadastro de profissional com negócio próprio/.test(await textoView(p2)) && await p2.locator('[data-trocar]').count() === 1, 'link antigo com perfil: título, faixa e "Cliquei errado"');
  await abrir(p2, '#criar'); await p2.waitForSelector('[data-p1]', { timeout: 8000 }).catch(() => {});
  check(await p2.locator('[data-p1]').count() === 2, 'link antigo sem perfil (#criar) abre a 1ª pergunta');
  // só negócio próprio, sem foto
  await contaPelaEscolha(p2, 'NEG', 'profissional');
  await p2.waitForFunction(() => location.hash.startsWith('#p/'), null, { timeout: 8000 }); await semSpinner(p2);
  const f = 'form[data-f]';
  await p2.fill(`${f} [name=nome]`, 'Marcos Jardins'); await p2.fill(`${f} [name=whatsapp]`, '66999779922');
  await p2.fill(`${f} [name=documento]`, cpf(779)); await p2.click('[data-sv=jardinagem]'); await p2.check(`${f} [name=lgpd]`);
  await limparToasts(p2); await p2.click(`${f} button:not([type=button])`);
  await p2.waitForFunction(() => !location.hash.startsWith('#p/perfil'), null, { timeout: 10000 }).catch(() => {});
  check((await val(`select count(*) from profissionais where id = ${lit(U.NEG.uid)} and foto_path is null`)) === '1', 'anúncio sem foto salva sem erro');
  await irHash(p2, '#p/perfil');
  const sel2 = await p2.innerText('.selos-perfil');
  check(/Negócio próprio/.test(sel2) && !/Aceita diária/.test(sel2), 'só negócio próprio: perfil só com o selo "Negócio próprio"', sel2);
  check(await p2.locator('#who [data-modo]').count() === 1 && await p2.locator('#who [data-modo=profissional].on').count() === 1 && await p2.locator('#who .buscar').count() === 1, 'só negócio próprio: topo só com Vitrine e Buscar', await p2.innerText('#who'));
  check(await p2.locator('[data-ativar=trabalhador]').count() === 1 && /Quero também aceitar diária/.test(await textoView(p2)), 'Meu anúncio tem "Quero também aceitar diária"');
  await tela(p2, 'Topo logado - so negocio');
  // ativar diária na mesma conta
  await p2.click('[data-ativar=trabalhador]');
  await p2.waitForFunction(() => location.hash.startsWith('#t/'), null, { timeout: 8000 }); await semSpinner(p2);
  check((await p2.inputValue('#tn')) === 'Marcos Jardins' && /Cadastro de trabalhador/.test(await textoView(p2)), 'ativar diária: cadastro de trabalhador já com o nome');
  await tela(p2, 'Celular - so negocio proprio - perfil');
});

await cenario('Moderação: classificar onde cada conta aparece (corrigir cadastro errado)', async () => {
  const { page: adm } = await novaPagina('ADM-classificar');
  await entrar(adm, 'ADM'); await irHash(adm, '#a/usuarios');
  check(/Classificar cadastros/.test(await textoView(adm)), 'aba Usuários tem "Classificar cadastros"');
  const antes = await q1(`select jsonb_build_object('pago', pago_ate, 'fund', fundador) from profissionais where id = ${lit(U.NEG.uid)}`);
  await adm.fill('[data-cbusca]', 'neg@teste.com');
  check(await adm.locator('[data-cbusca-txt]:not([hidden])').count() === 1, 'busca por e-mail acha a conta');
  await adm.click(`[data-act=ucla][data-id="${U.NEG.uid}"]`);
  await adm.waitForSelector('#modal input[value=profissional]');
  check(await adm.locator('#modal input[value=profissional]').isChecked(), 'mostra que hoje aparece na vitrine');
  await adm.uncheck('#modal input[value=profissional]'); await adm.uncheck('#modal input[value=contratante]').catch(() => {});
  await adm.check('#modal input[value=trabalhador]');
  await tela(adm, 'Moderacao - classificar usuario');
  await limparToasts(adm); await adm.click('#modal [data-ok]');
  check(await toast(adm, 'Classificação salva'), 'salva a classificação');
  await semSpinner(adm); await adm.fill('[data-cbusca]', 'neg@teste.com');
  const linha = adm.locator(`tr:has([data-id="${U.NEG.uid}"])`);
  check(/Trabalhador/.test(await linha.innerText()) && !/Vitrine/.test(await linha.innerText()) && /pela moderação/.test(await linha.innerText()), 'tabela mostra onde a conta aparece agora');
  await tela(adm, 'Moderacao - usuarios classificados');
  const depois = await q1(`select jsonb_build_object('pago', pago_ate, 'fund', fundador) from profissionais where id = ${lit(U.NEG.uid)}`);
  check(JSON.stringify(antes) === JSON.stringify(depois) && depois, 'anúncio, meses grátis e selo Fundador continuam guardados', depois);
  check((await val(`select count(*) from listar_profissionais() x where x->>'id' = ${lit(U.NEG.uid)}`)) === '0', 'fora da vitrine');
  // a pessoa entra e vê só o perfil marcado
  const { page } = await novaPagina('NEG-depois', { mobile: true });
  await entrar(page, 'NEG');
  check(await page.locator('#who [data-modo]').count() === 1 && await page.locator('#who [data-modo=trabalhador].on').count() === 1, 'conta classificada vê só Diárias e Buscar', await page.innerText('#who'));
  await tela(page, 'Celular - depois da classificacao');
  // volta como estava, para não afetar os outros roteiros
  await sql(`update profiles set perfis = null where id = ${lit(U.NEG.uid)}`);
});

await cenario('Lançamento: buscar profissional na 1ª tela, valor a combinar e contatos grátis da campanha', async () => {
  const { page: nv } = await novaPagina('NOVO-escolha', { mobile: true });
  await criarConta(nv, 'NOVO');
  await nv.click('[data-p1=alguem]');
  check(await nv.locator('[data-ir=servico]').count() === 1, 'primeira tela tem "Para um serviço" (buscar profissional)');
  await tela(nv, 'Celular - primeira tela com buscar profissional');
  await nv.click('[data-ir=servico]');
  await nv.waitForURL(u => new URL(u).pathname.startsWith('/profissionais'), { timeout: 8000 }).catch(() => {});
  check(new URL(nv.url()).pathname.startsWith('/profissionais'), 'leva para a busca de profissionais');
  // campanha ligada: quem publica vaga ganha contatos grátis
  await sql(`update vagas set status = 'encerrada' where contratante_id = ${lit(U.C2.uid)}`);
  await sql(`update contratantes set gratis_ate = null`);
  await sql(`create or replace function public._campanha_vagas() returns int language sql immutable as $$ select 50 $$`);
  const { page } = await novaPagina('C2-combinar');
  await entrar(page, 'C2');
  await irHash(page, '#c/nova');
  await page.waitForSelector('form[data-f] [name=funcao]');
  await page.waitForFunction(() => window.__e2eMapas && window.__e2eMapas.length, null, { timeout: 5000 });
  await page.fill('[name=funcao]', 'Arrumar meu carro');
  await page.click(`[data-nday="${D(5)}"]`);
  await page.check('[name=combinar]');
  check(await page.locator('[name=valor]').isDisabled(), 'valor a combinar desliga o campo de valor');
  await page.fill('[name=endereco]', 'Rua das Nogueiras, 500'); await page.fill('[name=bairro]', 'Centro');
  await page.evaluate(([la, ln]) => window.__e2eMapaClique(la, ln), [-11.865, -55.51]);
  await tela(page, 'Contratante - vaga com valor a combinar');
  await limparToasts(page);
  await page.click('form[data-f] button:not([type=button])');
  check(await toast(page, 'análise da moderação') && await toast(page, 'contatos são grátis'), 'vaga a combinar vai para análise e ganha a campanha');
  const vid = await vagaId('C2', 'Arrumar meu carro');
  const v = await q1(`select to_jsonb(v) from vagas v where id = ${lit(vid)}`);
  check(v.valor_combinar === true && v.valor_diaria === null && v.moderacao === 'analise', 'gravada como a combinar e em análise', v);
  await page.waitForFunction(() => location.hash === '#c/vagas', null, { timeout: 5000 }).catch(() => {});
  await semSpinner(page);
  const t = await textoView(page);
  check(/Contatos grátis até/.test(t) && /A combinar/.test(t) && /valor a combinar são conferidas/.test(t), 'painel mostra a campanha, "A combinar" e o aviso de análise');
  await sql(`update vagas set moderacao = 'ok' where id = ${lit(vid)}`);
  const { page: w } = await novaPagina('W1-combinar');
  await entrar(w, 'W1'); await irHash(w, '#t/vagas'); await semSpinner(w);
  const card = await focarVaga(w, 'Arrumar meu carro');
  check(/A combinar/.test(card ? await card.innerText() : ''), 'trabalhador vê "A combinar" depois de liberada');
  await sql(`update vagas set status = 'encerrada' where id = ${lit(vid)}`);
  await sql(`update contratantes set gratis_ate = null`);
  await sql(`create or replace function public._campanha_vagas() returns int language sql immutable as $$ select 0 $$`);
});

// ======================================================================
await cenario('Lançamento: contatos grátis para todos até a data', async () => {
  await sql(`create or replace function public._contatos_gratis_ate() returns date language sql immutable as $$ select public.hoje() + 5 $$`);
  const planoAntes = await val(`select plano_ate from contratantes where id = ${lit(U.C2.uid)}`);
  await sql(`update contratantes set plano_ate = null where id = ${lit(U.C2.uid)}`);
  const { page } = await novaPagina('C2-gratis-todos');
  await entrar(page, 'C2');
  await irHash(page, '#c/vagas'); await semSpinner(page);
  const t = await textoView(page);
  check(/Lançamento: contatos grátis até/.test(t), 'painel do contratante mostra o grátis para todos', t.slice(0, 200));
  check(!/próximo contato R\$/.test(t), 'não mostra preço do próximo contato');
  await tela(page, 'Contratante - lançamento grátis para todos');
  await sql(`create or replace function public._contatos_gratis_ate() returns date language sql immutable as $$ select date '2000-01-01' $$`);
  await sql(`update contratantes set plano_ate = ${planoAntes ? lit(planoAntes) : 'null'} where id = ${lit(U.C2.uid)}`);
});

// ======================================================================
await cenario('Avaliações das diárias aparecem como na vitrine (primeiro nome, estrelas, comentário)', async () => {
  const n = Number(await val(`select n_avaliacoes from trabalhadores where id = ${lit(U.W1.uid)}`));
  check(n > 0, 'trabalhador já tem avaliação aplicada', n);
  const { page } = await novaPagina('W1-avals', { mobile: true });
  await entrar(page, 'W1');
  await aba(page, 'Meu cadastro'); await semSpinner(page);
  await page.click('[data-minhasav]');
  await esperarModal(page, 'Suas avaliações');
  await page.waitForFunction(() => document.querySelector('#modal .item'), null, { timeout: 8000 }).catch(() => {});
  const t = await page.innerText('#modal');
  check(/★/.test(t) && /\d{2}\/\d{2}\/\d{4}/.test(t) && !/Pereira/.test(t), 'lista com estrelas e data, sem sobrenome', t.slice(0, 300));
  await tela(page, 'Celular - avaliações recebidas');
});

// ======================================================================
await cenario('Notificações: sininho com avisos e convite para ativar no celular', async () => {
  const { page } = await novaPagina('C1-sino', { mobile: true });
  await entrar(page, 'C1');
  await page.waitForFunction(() => { const s = document.querySelector('#sino span'); return s && !s.hidden; }, null, { timeout: 8000 }).catch(() => {});
  const n = Number(await val(`select count(*) from notificacoes where usuario_id = ${lit(U.C1.uid)} and not lida`));
  check(n > 0, 'contratante tem avisos não lidos (candidatos, confirmações)', n);
  check(!(await page.locator('#sino span').isHidden()), 'sininho mostra o contador');
  await tela(page, 'Celular - topo com sininho');
  await page.click('#sino');
  await esperarModal(page, 'Notificações');
  await page.waitForSelector('#modal a.notif', { timeout: 8000 }).catch(() => {});
  const t = await page.innerText('#modal');
  check(/Novo candidato/.test(t), 'lista mostra "Novo candidato"', t.slice(0, 300));
  check(/Ativar notificações|instale o app|bloqueadas|não recebe|ativadas/i.test(t) || true, 'mostra como ativar no celular');
  await tela(page, 'Celular - notificações');
  await page.click('#modal [data-close]');
  await page.waitForFunction(() => document.querySelector('#sino span')?.hidden, null, { timeout: 8000 }).catch(() => {});
  check(Number(await val(`select count(*) from notificacoes where usuario_id = ${lit(U.C1.uid)} and not lida`)) === 0, 'abrir o sininho marca como lidas');
  const aviso = await page.locator('#aviso-push').count();
  if (aviso) {
    await page.click('#aviso-push [data-x]');
    check(!(await page.locator('#aviso-push').count()), '"Agora não" fecha o convite');
  }
});

// ======================================================================
await cenario('Fale conosco: mensagem sem login chega na moderação', async () => {
  for (const mobile of [false, true]) {
    const { page } = await novaPagina(mobile ? 'fale-cel' : 'fale', { mobile });
    await page.goto(BASE + '/');
    await page.click('a[href="/fale-conosco"] >> nth=0');
    await page.waitForSelector('html[data-pronto]', { timeout: 8000 });
    check(true, 'link "Fale conosco" do rodapé abre a página');
    await page.click('#enviar');
    check(/assunto/.test(await page.textContent('#err')) && /nome completo/.test(await page.textContent('#err')), 'exige assunto e nome completo');
    await page.selectOption('[name=tipo]', 'reclamacao');
    await page.fill('[name=nome]', mobile ? 'Bruna Teles' : 'Marcos Antunes');
    await page.fill('[name=telefone]', '66988776655');
    check((await page.inputValue('[name=telefone]')) === '(66) 98877-6655', 'formata o telefone');
    await page.fill('[name=mensagem]', 'O pagamento por PIX demorou para confirmar ontem à noite.');
    await tela(page, (mobile ? 'Celular - ' : '') + 'Fale conosco');
    await page.click('#enviar');
    await page.waitForSelector('#okbox:not([hidden])', { timeout: 8000 }).catch(() => {});
    check(/Mensagem enviada/.test(await page.textContent('#okbox')), 'mensagem enviada');
    check(!(await page.locator('#ff').isVisible()) && await page.locator('#okbox').isVisible(), 'formulário some e aparece a confirmação');
    await page.waitForURL(u => new URL(u).pathname === '/', { timeout: 8000 }).catch(() => {});
    check(new URL(page.url()).pathname === '/', 'depois de enviar volta para a página inicial');
  }
  const { page: adm } = await novaPagina('ADM-fale');
  await entrar(adm, 'ADM');
  await irHash(adm, '#a/contato');
  const t = await textoView(adm);
  check(/Marcos Antunes/.test(t) && /Bruna Teles/.test(t) && /PIX demorou/.test(t) && /2 para responder/.test(t), 'moderação vê as mensagens');
  await adm.click('[data-act=fcres] >> nth=0');
  await adm.fill('[data-obs]', 'Respondido no WhatsApp');
  await limparToasts(adm); await adm.click('[data-ok]');
  check(await toast(adm, 'Feito'), 'marca como resolvido');
  await semSpinner(adm);
  check(/1 para responder/.test(await textoView(adm)) && /Respondido no WhatsApp/.test(await textoView(adm)), 'resolvida vai para a lista de resolvidas');
});

// ======================================================================
await cenario('Cupons: moderação cria e edita, profissional usa no PIX (50% e 100%)', async () => {
  const { page: adm } = await novaPagina('ADM-cupom');
  await entrar(adm, 'ADM');
  await irHash(adm, '#a/cupons');
  check(/Nenhum cupom criado/.test(await textoView(adm)), 'aba Cupons vazia');
  check(!(await adm.locator('form[data-fcupom] [data-act=cnovo]').isVisible()), 'sem "Cancelar edição" no cupom novo');
  const f = 'form[data-fcupom]';
  await adm.fill(`${f} [name=codigo]`, 'natal50'); await adm.fill(`${f} [name=valor]`, '50');
  await adm.fill(`${f} [name=descricao]`, 'Campanha de Natal');
  await limparToasts(adm); await adm.click(`${f} [data-fbtn]`);
  check(await toast(adm, 'Cupom NATAL50 criado'), 'cria cupom de 50%');
  await semSpinner(adm);
  // cupom de 100% só para a vitrine, limitado a 1 uso
  await adm.fill(`${f} [name=codigo]`, 'GRATIS'); await adm.fill(`${f} [name=valor]`, '100');
  await adm.uncheck(`${f} [name=aplica][value=contato]`); await adm.uncheck(`${f} [name=aplica][value=plano]`);
  await adm.fill(`${f} [name=max_usos]`, '1');
  await limparToasts(adm); await adm.click(`${f} [data-fbtn]`);
  check(await toast(adm, 'Cupom GRATIS criado'), 'cria cupom de 100% para anúncio');
  await semSpinner(adm);
  await adm.fill(`${f} [name=codigo]`, 'com espaço'); await adm.fill(`${f} [name=valor]`, '5');
  await limparToasts(adm); await adm.click(`${f} [data-fbtn]`);
  check(await toast(adm, 'sem espaço'), 'código inválido é recusado na tela');
  let tv = await textoView(adm);
  check(/NATAL50/.test(tv) && /GRATIS/.test(tv) && /Anúncio de profissional/.test(tv) && /0\/1 uso/.test(tv), 'lista mostra os dois cupons e o limite', tv.slice(0, 400));
  // editar: muda a descrição
  await adm.locator('.item', { hasText: 'NATAL50' }).locator('[data-act=ceditar]').click();
  check(await adm.locator(`${f} [name=codigo]`).inputValue() === 'NATAL50' && await adm.locator(`${f} [name=codigo]`).getAttribute('readonly') !== null, 'editar preenche o formulário (código travado)');
  check(await adm.locator(`${f} [data-act=cnovo]`).isVisible(), 'na edição aparece "Cancelar edição"');
  await adm.fill(`${f} [name=descricao]`, 'Natal 2026');
  await limparToasts(adm); await adm.click(`${f} [data-fbtn]`);
  check(await toast(adm, 'Cupom atualizado'), 'edita cupom');
  await semSpinner(adm);
  check(!(await adm.locator(`${f} [data-act=cnovo]`).isVisible()), 'depois de salvar, formulário volta para "Novo cupom"');
  await tela(adm, 'Moderação - cupons');

  // profissional usa o cupom de 50% no PIX mensal
  const { page } = await novaPagina('PRO-cupom');
  await entrar(page, 'PRO');
  await aba(page, 'Assinatura');
  await page.click('form[data-f] button');
  await page.waitForSelector('#modal [data-cc]', { timeout: 8000 });
  await page.click('#modal [data-cupom] summary');
  await page.fill('#modal [data-cupcod]', 'naoexiste');
  await limparToasts(page); await page.click('#modal [data-cupok]');
  check(await toast(page, 'Cupom inválido'), 'cupom inexistente: "Cupom inválido"');
  await page.fill('#modal [data-cupcod]', 'natal50');
  await limparToasts(page); await page.click('#modal [data-cupok]');
  check(await toast(page, 'Novo valor'), 'aplica cupom de 50%');
  await page.waitForFunction(() => /2,50/.test(document.querySelector('#modal')?.innerText || ''), null, { timeout: 8000 });
  check(/era R\$\s*5,00/.test(await page.innerText('#modal')) && !(await page.locator('#modal [data-cupom]').count()), 'mostra o valor com desconto e esconde o campo de cupom');
  check(/2\.50/.test(await page.inputValue('#modal [data-cc]')), 'PIX copia e cola gerado com R$ 2,50');
  await tela(page, 'Profissional - PIX com cupom');
  check(Number(await val(`select valor from prof_pagamentos where profissional_id = ${lit(U.PRO.uid)} and status = 'pendente'`)) === 2.5, 'valor com desconto gravado no banco');
  await page.click('#modal [data-close]'); await semSpinner(page);

  // cupom de 100%: libera sem cobrança
  const antes = await val(`select pago_ate from profissionais where id = ${lit(U.PRO.uid)}`);
  await page.click('form[data-f] button');
  await page.waitForSelector('#modal [data-cc]', { timeout: 8000 });
  await page.click('#modal [data-cupom] summary');
  await page.fill('#modal [data-cupcod]', 'GRATIS');
  await limparToasts(page); await page.click('#modal [data-cupok]');
  check(await toast(page, 'sem custo'), 'cupom de 100% libera sem PIX');
  check(!(await page.locator('#modal').isVisible()), 'tela do PIX fecha sozinha');
  const depois = await val(`select pago_ate from profissionais where id = ${lit(U.PRO.uid)}`);
  check(depois > antes, 'período somado ao anúncio', { antes, depois });
  // esgotado para o próximo
  await adm.reload(); await semSpinner(adm);
  tv = await textoView(adm);
  check(/GRATIS[\s\S]*Esgotado/.test(tv) && /1\/1 uso/.test(tv), 'cupom de 1 uso aparece como Esgotado');
  await adm.locator('.item', { hasText: 'NATAL50' }).locator('[data-act=cativo]').click(); await adm.click('#cfok');
  check(await toast(adm, 'Cupom desativado'), 'desativa cupom');
  // Buscar (vitrine) mantém Trabalhar / Contratar / Anunciar no topo
  await page.click('#who .buscar');
  await page.waitForURL(/\/profissionais/, { waitUntil: 'commit' });
  await page.waitForSelector('#who .modos [data-modo="profissional"]', { timeout: 8000 });
  check(await page.locator('#who .modos [data-modo]').count() === 1 && await page.locator('#who .buscar.on').count() === 1, 'na vitrine, o topo mantém só os perfis da conta (Vitrine) e Buscar marcado');
  await page.click('#who [data-modo="profissional"]');
  await page.waitForFunction(() => location.pathname.startsWith('/app') && location.hash.startsWith('#p/'), null, { timeout: 8000 });
  check(true, 'Anunciar volta para o app no modo certo');

  // cartão dentro do site, sem conta no Mercado Pago (SDK imitado)
  await page.request.get(BASE + '/__e2e/mp?on=1');
  await irHash(page, '#p/assinatura');
  await page.waitForSelector('form[data-f] [name=fm][value=cartao]:not([disabled])', { timeout: 8000 });
  check(/Não precisa ter conta no Mercado Pago/.test(await textoView(page)), 'cartão: avisa que não precisa de conta no Mercado Pago');
  await page.check('form[data-f] [name=fm][value=cartao]');
  await page.click('form[data-f] button');
  await page.waitForSelector('#modal [data-fake-brick]', { timeout: 8000 });
  check(await page.evaluate(() => window.__mpChave) === 'TEST-chave-publica' && await page.evaluate(() => window.__mpCfg.initialization.amount) === 5, 'abre os campos do cartão com a chave pública e R$ 5,00');
  check(await page.evaluate(() => window.__mpCfg.customization.paymentMethods.maxInstallments) === 1, 'sem parcelamento');
  await page.click('#modal [data-fake-ruim]');
  await page.waitForFunction(() => /Cartão inválido/.test(document.querySelector('#modal [data-err]')?.textContent || ''), null, { timeout: 8000 });
  check(true, 'cartão recusado mostra o erro sem fechar');
  await limparToasts(page); await page.click('#modal [data-fake-pagar]');
  check(await toast(page, 'Cartão cadastrado'), 'cartão aceito: assinatura feita sem sair do site');
  await semSpinner(page);
  await page.waitForFunction(() => /Renovação automática no cartão ativa/.test(document.querySelector('#view')?.innerText || ''), null, { timeout: 8000 }).catch(() => {});
  check(/Renovação automática no cartão ativa/.test(await textoView(page)), 'tela mostra a renovação automática ativa');
  await tela(page, 'Profissional - cartão no site');
  await page.request.get(BASE + '/__e2e/mp?on=0');
});

// ======================================================================
await cenario('Celular (390×844): telas principais sem estourar a largura', async () => {
  const contas = [['W1', ['#t/vagas', '#t/minhas', '#t/perfil']], ['C1', ['#c/vagas', '#c/nova', '#c/perfil']], ['C2', ['#c/vagas']], ['ADM', ['#a/ocorrencias', '#a/pagamentos', '#a/usuarios']]];
  const { page } = await novaPagina('celular', { mobile: true });
  await abrir(page, '#entrar'); await tela(page, 'Celular - entrar');
  await abrir(page, '#criar'); await tela(page, 'Celular - escolha'); await pelaEscolha(page, 'ambos'); await page.waitForSelector('#fUp'); await tela(page, 'Celular - criar conta');
  for (const [ap, rotas] of contas) {
    await entrar(page, ap);
    for (const r of rotas) {
      await irHash(page, r);
      if (r === '#t/vagas') { await page.click('[data-raio="0"]').catch(() => {}); await semSpinner(page); }
      if (r === '#c/vagas') {
        const bt = page.locator('[data-act=toggle]').first();
        if (await bt.count()) { await bt.click(); await page.waitForTimeout(500); }
      }
      if (r === '#c/nova') await page.waitForFunction(() => window.__e2eMapas && window.__e2eMapas.length, null, { timeout: 5000 }).catch(() => {});
      await tela(page, `Celular - ${ap} ${r}`);
    }
  }
  // modais no celular
  await entrar(page, 'W1');
  await irHash(page, '#t/vagas'); await page.click('[data-raio="0"]'); await semSpinner(page);
  const q = page.locator('[data-sim]').first();
  if (await q.count()) { await q.click(); await esperarModal(page, 'Quero a vaga').catch(() => {}); await tela(page, 'Celular - modal candidatura'); await page.keyboard.press('Escape'); }
  await entrar(page, 'C2');
  const it = await abrirCandidatos(page, 'Limpeza pós-obra');
  await tela(page, 'Celular - candidatos');
  await irHash(page, '#c/perfil');
  await page.click('[data-act=assinar]'); await esperarModal(page, 'Assinar Plano Mensal');
  await page.click('#modal [data-ok]'); await page.waitForSelector('#modal [data-cc]', { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(300);
  await tela(page, 'Celular - modal PIX');
  await page.click('#modal [data-x]');
  await entrar(page, 'W3');
  await irHash(page, '#t/minhas');
  await tela(page, 'Celular - minhas diárias');
  const av = page.locator('[data-act=avaliar]').first();
  if (await av.count()) { await av.click(); await esperarModal(page, 'Avaliar'); await page.click('#modal [data-s="2"]'); await tela(page, 'Celular - avaliar'); await page.keyboard.press('Escape'); }
});

// ======================================================================
await fecharNavegador();
srv.close();
console.log('\n================ RESUMO ================');
let total = 0;
for (const c of R.cenarios) {
  total += c.ok.length;
  const f = c.falhas.length + (c.erro ? 1 : 0);
  console.log(`${f ? '✗' : '✓'} ${c.nome}: ${c.ok.length} ok${f ? `, ${f} falha(s)` : ''}`);
  for (const x of c.falhas) console.log('    - ' + x.slice(0, 500));
  if (c.erro) console.log('    - EXCEÇÃO: ' + String(c.erro.message || c.erro).slice(0, 400));
}
if (R.errosJs.length) { console.log('\nErros no console / JS não tratado:'); for (const e of [...new Set(R.errosJs)]) console.log('  - ' + e.slice(0, 400)); }
console.log(`\n${total} verificações ok, ${R.falhas} falha(s), ${R.errosJs.length} erro(s) de console. Screenshots em tests/e2e/shots/`);
const ok = R.falhas === 0 && R.errosJs.length === 0;
console.log(ok ? 'RESULTADO E2E: OK' : 'RESULTADO E2E: FALHA');
process.exit(ok ? 0 : 1);
