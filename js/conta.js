// freelaSinop – "Minha conta": trocar senha e excluir a conta (aparece no fim das telas de cadastro).
import { sb, rpc } from './sb.js';
import * as ui from './ui.js';

export const blocoConta = () => `<details class="item conta" data-conta style="margin-top:20px"><summary><b>Minha conta</b> <span class="mut small">· trocar senha ou excluir a conta</span></summary>
  <form class="form" data-senha novalidate style="margin-top:10px">
    <label>Nova senha<input type="password" name="s1" autocomplete="new-password" minlength="8"></label>
    <label>Repita a nova senha<input type="password" name="s2" autocomplete="new-password"></label>
    <p class="err" data-err></p>
    <button class="btn ghost">Trocar senha</button>
  </form>
  <hr style="border:0;border-top:1px solid var(--line);margin:16px 0">
  <p class="small" style="margin:0 0 8px">Excluir a conta apaga seu cadastro, vagas, candidaturas, anúncio e avaliações. Não dá para desfazer.</p>
  <button type="button" class="btn ghost danger" data-excluir>Excluir minha conta</button>
</details>`;

// Ativar outro perfil na mesma conta, sem novo cadastro e sem perder nada
// (nome, WhatsApp, CPF e foto vêm preenchidos do cadastro que já existe).
const OUTROS = [
  ['trabalhador', 'tem_trabalhador', 'Quero também aceitar diária', 'Pego trabalho por dia. Grátis sempre.'],
  ['profissional', 'tem_profissional', 'Quero também anunciar meu negócio', 'Atendo meus clientes direto, na vitrine.'],
  ['contratante', 'tem_contratante', 'Quero também contratar diária', 'Publico vagas e libero contatos.']
];
export const blocoPerfis = pf => {
  const falta = OUTROS.filter(([t, k]) => pf?.tipo !== t && !pf?.[k]);
  if (!falta.length) return '';
  return `<section class="item perfis" data-perfis style="margin-top:20px"><h3 style="margin:0 0 4px">Ativar outro perfil</h3>
  <p class="mut small" style="margin:0 0 10px">Na mesma conta, sem novo cadastro. Nada do que você já cadastrou se perde.</p>
  ${falta.map(([t, , txt, sub]) => `<button type="button" class="btn ${t === 'contratante' ? 'ghost' : ''} full perfil-btn" data-ativar="${t}"><b>${txt}</b><span>${sub}</span></button>`).join('')}
</section>`;
};

export function ligarPerfis(root, ctx) {
  root.querySelectorAll('[data-ativar]').forEach(b => b.addEventListener('click', () => ui.busy(b, async () => {
    await rpc('definir_tipo', { p_tipo: b.dataset.ativar });
    await ctx.refresh(); window.scrollTo(0, 0);
  })));
}

export function ligarConta(root, go) {
  const d = root.querySelector('[data-conta]'); if (!d) return;
  const f = d.querySelector('[data-senha]');
  f.onsubmit = e => {
    e.preventDefault();
    const err = f.querySelector('[data-err]'), s1 = f.s1.value, s2 = f.s2.value;
    if (s1.length < 8) { err.textContent = 'A senha precisa ter pelo menos 8 caracteres.'; return; }
    if (s1 !== s2) { err.textContent = 'As duas senhas não são iguais.'; return; }
    err.textContent = '';
    ui.busy(f.querySelector('button'), async () => {
      const { error } = await sb.auth.updateUser({ password: s1 });
      if (error) { err.textContent = ui.traduzErro(error); return; }
      f.reset(); ui.toast('Senha trocada.');
    });
  };
  d.querySelector('[data-excluir]').onclick = () => {
    const box = ui.openModal(`<h3>Excluir sua conta?</h3>
      <p>Tudo será apagado: cadastro, vagas, candidaturas, anúncio e avaliações. Pagamentos já feitos ficam guardados só para a contabilidade. <b>Não dá para desfazer.</b></p>
      <label class="lbl">Para confirmar, digite <b>EXCLUIR</b><input data-conf autocomplete="off"></label>
      <p class="err" data-e></p>
      <div class="mact"><button class="btn ghost" data-close>Voltar</button><button class="btn danger" data-ok>Excluir conta</button></div>`);
    box.querySelector('[data-ok]').onclick = e => ui.busy(e.currentTarget, async () => {
      try {
        await rpc('excluir_minha_conta', { p_confirmacao: box.querySelector('[data-conf]').value });
        ui.closeModal();
        await sb.auth.signOut().catch(() => {});
        ui.toast('Sua conta foi excluída.');
        location.href = '/';
      } catch (er) { box.querySelector('[data-e]').textContent = er.message; }
    });
  };
}
