// Página inicial: cadastro guiado (2 perguntas). Sem JavaScript, os 2 botões levam para a mesma pergunta no app.
import { montarEscolha, ambos, promoVitrine } from './escolha.js';
const el = document.querySelector('[data-escolha]');
if (el) montarEscolha(el, {
  onEscolha: p => {
    if (p === 'servico') { location.href = '/profissionais'; return; }
    ambos.set(p === 'ambos');
    location.href = '/app.html#criar?perfil=' + p;
  }
});
// A partir de 11/01/2027 a oferta de lançamento sai sozinha: a vitrine passa a ser R$ 5 por mês desde o início.
if (!promoVitrine()) {
  const OFERTA = 'Cadastre-se até 10 de janeiro e ganhe 3 meses grátis; depois, R$ 5 por mês.';
  document.querySelectorAll('[data-preco-vitrine]').forEach(e => { e.textContent = 'R$ 5 por mês.'; });
  document.querySelectorAll('[data-preco-titulo]').forEach(e => { e.textContent = 'R$ 5 por mês'; });
  const ld = document.querySelector('script[type="application/ld+json"]');
  if (ld) ld.textContent = ld.textContent.split(OFERTA[0].toLowerCase() + OFERTA.slice(1)).join('R$ 5 por mês.').split(OFERTA).join('R$ 5 por mês.');
}
