// Cadastro guiado: 2 perguntas grandes decidem o lugar certo (usado na página inicial e no app).
// onEscolha(perfil): 'contratante' | 'trabalhador' | 'profissional' | 'ambos' | 'servico' (buscar na vitrine, sem cadastro)

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ICONE = {
  alguem: '<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true"><circle cx="20" cy="17" r="8" fill="none" stroke="currentColor" stroke-width="3"/><path d="M6 40c1.5-8 7-12 14-12s12.5 4 14 12" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><circle cx="36" cy="30" r="7" fill="none" stroke="currentColor" stroke-width="3"/><path d="M41 35l5 5" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>',
  trabalhar: '<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true"><rect x="6" y="16" width="36" height="24" rx="4" fill="none" stroke="currentColor" stroke-width="3"/><path d="M17 16v-4a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v4M6 27h36" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/></svg>',
  diaria: '<svg viewBox="0 0 48 48" width="40" height="40" aria-hidden="true"><rect x="7" y="10" width="34" height="31" rx="4" fill="none" stroke="currentColor" stroke-width="3"/><path d="M7 19h34M16 6v8M32 6v8" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M17 30l5 5 9-10" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  servico: '<svg viewBox="0 0 48 48" width="40" height="40" aria-hidden="true"><path d="M30 8a10 10 0 0 0-9 14L8 35a4 4 0 0 0 6 6l13-13a10 10 0 0 0 14-9l-6 6-6-1-1-6 6-6a10 10 0 0 0-4-4z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/></svg>',
  empresa: '<svg viewBox="0 0 48 48" width="40" height="40" aria-hidden="true"><path d="M8 41V15l12-7v33M20 41V20l20 6v15M4 41h40M13 19v2M13 26v2M13 33v2M27 30h5M27 35h5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>'
};

export function montarEscolha(el, { onEscolha, titulo = 'O que você quer?', inicio = null }) {
  const p1 = () => {
    el.innerHTML = `<p class="esc-t" tabindex="-1">${esc(titulo)}</p>
    <div class="esc-grid">
      <button type="button" class="esc-b" data-p1="alguem">${ICONE.alguem}<b>Preciso de alguém</b><span>Para uma diária ou um serviço</span></button>
      <button type="button" class="esc-b" data-p1="trabalhar">${ICONE.trabalhar}<b>Quero trabalhar</b><span>Por diária ou com meu próprio negócio</span></button>
    </div>`;
    el.querySelector('[data-p1=alguem]').onclick = alguem;
    el.querySelector('[data-p1=trabalhar]').onclick = trabalhar;
  };
  const voltar = '<button type="button" class="esc-voltar" data-voltar>‹ Voltar</button>';
  const alguem = () => {
    el.innerHTML = `${voltar}<p class="esc-t" tabindex="-1">Para quê?</p>
    <div class="esc-grid">
      <button type="button" class="esc-b" data-ir="contratante">${ICONE.diaria}<b>Para uma diária</b><span>Ajudante, diarista, reforço para hoje</span></button>
      <button type="button" class="esc-b" data-ir="servico">${ICONE.servico}<b>Para um serviço</b><span>Eletricista, encanador, jardineiro</span></button>
    </div>`;
    ligar();
  };
  const trabalhar = () => {
    el.innerHTML = `${voltar}<p class="esc-t" tabindex="-1">Como você trabalha?</p>
    <p class="esc-sub">Pode marcar os dois.</p>
    <div class="esc-grid">
      <label class="esc-b esc-ck">${ICONE.diaria}<input type="checkbox" value="diaria"><b>Aceito diária</b><span>Pego trabalho por dia</span></label>
      <label class="esc-b esc-ck">${ICONE.empresa}<input type="checkbox" value="empresa"><b>Tenho meu próprio negócio</b><span>${esc(apoioNegocio())}</span></label>
    </div>
    <button type="button" class="esc-cont" data-cont disabled>Continuar</button>`;
    const cks = [...el.querySelectorAll('.esc-ck input')], cont = el.querySelector('[data-cont]');
    cks.forEach(c => c.addEventListener('change', () => { c.closest('.esc-ck').classList.toggle('on', c.checked); cont.disabled = !cks.some(x => x.checked); }));
    cont.onclick = () => {
      const d = cks[0].checked, e = cks[1].checked;
      onEscolha(d && e ? 'ambos' : d ? 'trabalhador' : 'profissional');
    };
    ligar();
  };
  const ligar = () => {
    el.querySelector('[data-voltar]').onclick = p1;
    el.querySelectorAll('[data-ir]').forEach(b => { b.onclick = () => onEscolha(b.dataset.ir); });
    el.querySelector('.esc-t')?.focus();
  };
  if (inicio === 'alguem') alguem(); else if (inicio === 'trabalhar') trabalhar(); else p1();
}

// Página inicial: os 2 botões abrem a página de cadastro já na 2ª pergunta
export function montarInicio(el) {
  el.innerHTML = `<p class="esc-t">O que você quer?</p>
    <div class="esc-grid">
      <a class="esc-b" data-p1="alguem" href="/app.html#criar?q=alguem">${ICONE.alguem}<b>Preciso de alguém</b><span>Para uma diária ou um serviço</span></a>
      <a class="esc-b" data-p1="trabalhar" href="/app.html#criar?q=trabalhar">${ICONE.trabalhar}<b>Quero trabalhar</b><span>Por diária ou com meu próprio negócio</span></a>
    </div>`;
}

// Faixa "Você está no lugar certo" + título de cada cadastro
// lançamento da vitrine: só quem se cadastra até 10/01/2027 ganha 3 meses grátis
// (data de Sinop, UTC-4; a partir de 11/01/2027 os textos trocam sozinhos para "R$ 5 por mês")
export const promoVitrine = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10) <= '2027-01-10';
export const precoVitrine = () => promoVitrine() ? 'Cadastre-se até 10 de janeiro e ganhe 3 meses grátis; depois, R$ 5 por mês.' : 'R$ 5 por mês.';
export const apoioNegocio = () => 'Atendo meus clientes direto · ' + (promoVitrine() ? 'Cadastre-se até 10/01 e ganhe 3 meses grátis' : 'R$ 5 por mês');
export const CADASTRO = {
  trabalhador: { titulo: 'Cadastro de trabalhador', faixa: 'Você está no lugar certo: trabalhador de diária. Cadastro grátis sempre.' },
  profissional: { titulo: 'Cadastro de profissional com negócio próprio', get faixa() { return 'Você está no lugar certo: profissional com negócio próprio, na vitrine. ' + precoVitrine(); } },
  ambos: { titulo: 'Cadastro de trabalhador e profissional', get faixa() { return 'Você está no lugar certo: diária e negócio próprio, num cadastro só. Diária grátis sempre; na vitrine: ' + precoVitrine().replace(/^C/, 'c'); } },
  contratante: { titulo: 'Cadastro de empresa', faixa: 'Você está no lugar certo: empresa que contrata diária.' }
};

export function faixaCadastro(perfil, hrefTrocar) {
  const c = CADASTRO[perfil]; if (!c) return '';
  return `<div class="faixa-ok" role="note"><b>✓</b><span>${esc(c.faixa)}</span></div>
  <a class="trocar" href="${esc(hrefTrocar)}" data-trocar>Cliquei errado, quero trocar</a>`;
}

// "quero ambos" sobrevive ao login (marca o cadastro de diária para criar também o anúncio da vitrine)
export const ambos = {
  get: () => { try { return localStorage.getItem('fs-ambos') === '1'; } catch (e) { return false; } },
  set: v => { try { v ? localStorage.setItem('fs-ambos', '1') : localStorage.removeItem('fs-ambos'); } catch (e) { /* */ } }
};
