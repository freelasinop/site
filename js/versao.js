// freelaSinop – controle de versão.
// AO PUBLICAR UMA ATUALIZAÇÃO: aumente o número aqui E em /versao.json (os dois iguais).
// Quem estiver com o app aberto numa versão antiga recebe o aviso "Atualizar".
(function () {
  var VERSAO = '1.7.1';
  window.FS_VERSAO = VERSAO;

  function maior(a, b) { // a > b ?
    var x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
    for (var i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
    return false;
  }
  function mostrar() {
    document.querySelectorAll('[data-versao]').forEach(function (el) { el.textContent = 'versão ' + VERSAO; });
  }
  function aviso(nova) {
    if (document.getElementById('nova-versao')) return;
    var d = document.createElement('div');
    d.id = 'nova-versao'; d.setAttribute('role', 'status');
    d.innerHTML = '<span>Tem uma versão nova do freelaSinop (' + nova + ').</span><button type="button">Atualizar agora</button>';
    d.querySelector('button').onclick = atualizar;
    document.body.appendChild(d);
  }
  function atualizar() {
    var b = document.querySelector('#nova-versao button'); if (b) { b.disabled = true; b.textContent = 'Atualizando…'; }
    var passos = [];
    if ('caches' in window) passos.push(caches.keys().then(function (ks) { return Promise.all(ks.map(function (k) { return caches.delete(k); })); }));
    if (navigator.serviceWorker) passos.push(navigator.serviceWorker.getRegistration().then(function (r) { return r && r.update(); }));
    Promise.all(passos).catch(function () {}).then(function () { location.reload(); });
  }
  var ultima = 0;
  function conferir() {
    if (!navigator.onLine || Date.now() - ultima < 60000) return;
    ultima = Date.now();
    fetch('/versao.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.versao || !maior(j.versao, VERSAO)) return;
      aviso(j.versao);
    }).catch(function () {});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mostrar); else mostrar();
  setTimeout(conferir, 3000);
  setInterval(conferir, 30 * 60 * 1000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') conferir(); });
  window.addEventListener('online', conferir);
})();
