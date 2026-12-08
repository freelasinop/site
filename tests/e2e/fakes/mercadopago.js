// Imitação mínima do SDK do Mercado Pago (Card Payment Brick) para os testes: um botão "Pagar com cartão de teste"
// que chama onSubmit com um token falso, como os campos seguros fariam.
window.MercadoPago = function (chave, op) {
  window.__mpChave = chave;
  return {
    bricks() {
      return {
        async create(tipo, id, cfg) {
          const el = document.getElementById(id);
          el.innerHTML = '<div data-fake-brick>Campos do cartão (teste) · R$ ' + cfg.initialization.amount + '</div>' +
            '<button type="button" class="btn full" data-fake-pagar>' + cfg.customization.visual.texts.formSubmit + '</button>' +
            '<button type="button" class="btn ghost full" data-fake-ruim>Cartão inválido</button>';
          window.__mpCfg = cfg;
          el.querySelector('[data-fake-pagar]').onclick = () => cfg.callbacks.onSubmit({ token: 'tok_teste_0123456789abcdef', payer: { email: cfg.initialization.payer.email } }).catch(() => {});
          el.querySelector('[data-fake-ruim]').onclick = () => cfg.callbacks.onSubmit({ token: 'x' }).catch(() => {});
          cfg.callbacks.onReady && cfg.callbacks.onReady();
          return { unmount() { el.innerHTML = ''; } };
        },
      };
    },
  };
};
