// Botão "Instalar o app": salva o freelaSinop na tela inicial do celular (PWA).
// Android/Chrome: abre o pedido de instalação do próprio navegador. iPhone: mostra como fazer pelo Safari.
// Já aberto como app: os botões somem. Uso: qualquer elemento com [data-instalar] (fica oculto até poder instalar).
(function () {
  const ua = navigator.userAgent || '';
  const ios = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(ua);
  const instalado = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  let pedido = null;

  if ('serviceWorker' in navigator && !navigator.serviceWorker.controller) {
    const reg = () => navigator.serviceWorker.register('/sw.js').catch(() => {});
    if (document.readyState === 'complete') reg(); else window.addEventListener('load', reg);
  }

  function botoes() { return document.querySelectorAll('[data-instalar]'); }
  function mostrar(sim) { botoes().forEach(b => { b.hidden = !sim; b.style.display = sim ? '' : 'none'; }); }

  function ajuda(titulo, passos) {
    let m = document.getElementById('fs-instalar');
    if (m) m.remove();
    m = document.createElement('div');
    m.id = 'fs-instalar';
    m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-label', titulo);
    m.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.55);display:flex;align-items:flex-end;justify-content:center;padding:16px';
    m.innerHTML = '<div style="background:#fff;color:#0b2f37;border-radius:18px;max-width:420px;width:100%;padding:20px;font:16px/1.5 system-ui,sans-serif;box-shadow:0 10px 40px rgba(0,0,0,.3)">' +
      '<h3 style="margin:0 0 10px;font-size:20px">' + titulo + '</h3><ol style="margin:0 0 16px;padding-left:22px;display:grid;gap:8px">' +
      passos.map(p => '<li>' + p + '</li>').join('') + '</ol>' +
      '<button type="button" style="width:100%;min-height:46px;border:0;border-radius:12px;background:#FF7900;color:#003F4B;font:600 16px system-ui,sans-serif;cursor:pointer">Entendi</button></div>';
    const fechar = () => m.remove();
    m.querySelector('button').onclick = fechar;
    m.addEventListener('click', e => { if (e.target === m) fechar(); });
    document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { fechar(); document.removeEventListener('keydown', esc); } });
    document.body.appendChild(m);
    m.querySelector('button').focus();
  }

  async function instalar() {
    if (pedido) {
      pedido.prompt();
      try { const r = await pedido.userChoice; if (r && r.outcome === 'accepted') mostrar(false); } catch (e) {}
      pedido = null;
      return;
    }
    if (ios) return ajuda('Instalar no iPhone', [
      'Abra o site no <b>Safari</b>.',
      'Toque no botão <b>Compartilhar</b> (quadrado com uma seta para cima).',
      'Role e toque em <b>Adicionar à Tela de Início</b>.',
      'Toque em <b>Adicionar</b>. O ícone do freelaSinop aparece junto com os seus apps.']);
    return ajuda('Instalar no celular', [
      'Toque no menu do navegador (<b>⋮</b>, no canto de cima).',
      'Escolha <b>Instalar app</b> ou <b>Adicionar à tela inicial</b>.',
      'Confirme. O ícone do freelaSinop aparece junto com os seus apps.']);
  }

  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); pedido = e; if (!instalado()) mostrar(true); });
  window.addEventListener('appinstalled', () => { pedido = null; mostrar(false); });

  function ligar() {
    botoes().forEach(b => { if (!b.dataset.ligado) { b.dataset.ligado = '1'; b.addEventListener('click', e => { e.preventDefault(); instalar(); }); } });
    mostrar(!instalado() && (ios || android || !!pedido));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ligar); else ligar();
  window.fsInstalar = { ligar, instalar };
})();
