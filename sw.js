// Service worker: deixa o app abrir sem internet (check-in offline e código de presença).
// Arquivos do site: rede primeiro, cópia guardada se estiver sem internet. Bibliotecas do CDN: cópia guardada
// primeiro, atualizada em segundo plano. Banco (Supabase) e pagamentos nunca passam pelo cache.
const VERSAO = 'fs-v20';
const BASE = ['/app.html', '/css/style.css', '/css/escolha.css', '/fonts/fontes.css', '/fonts/bitter.woff', '/fonts/dmsans.woff', '/js/app.js', '/js/sb.js', '/js/ui.js', '/js/auth.js', '/js/escolha.js', '/js/config.js',
  '/js/versao.js', '/js/notificacoes.js', '/js/conta.js', '/js/trabalhador.js', '/js/contratante.js', '/js/admin.js', '/js/mapa.js', '/js/codigo.js', '/js/offline.js',
  '/img/logo-email.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSAO).then(c => Promise.all(BASE.map(u =>
    fetch(u, { cache: 'no-cache' }).then(limpa).then(r => r && r.ok ? c.put(u, r) : null).catch(() => null)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSAO).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

const CDN = /^https:\/\/(cdn\.jsdelivr\.net|unpkg\.com)\//;

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    if (url.pathname.startsWith('/api/') && url.pathname !== '/api/config') return; // pagamentos: sempre online
    e.respondWith(redePrimeiro(req, url));
    return;
  }
  if (CDN.test(req.url)) e.respondWith(cachePrimeiro(req));
});

// O Vercel (cleanUrls) redireciona /app.html para /app. Uma resposta que veio de redirecionamento não pode
// ser entregue a uma navegação (o Chrome dá erro de rede): guarda e entrega uma cópia "limpa".
async function limpa(r) {
  if (!r || !r.redirected) return r;
  const corpo = await r.blob();
  return new Response(corpo, { status: r.status, statusText: r.statusText, headers: r.headers });
}
const PAGINA = ['/app.html', '/app'];

async function redePrimeiro(req, url) {
  const cache = await caches.open(VERSAO);
  const nav = req.mode === 'navigate';
  try {
    const r = await fetch(req);
    if (r.ok) {
      const copia = await limpa(r.clone());
      // a página do app fica guardada com os dois nomes (com e sem .html)
      if (nav && PAGINA.includes(url.pathname)) await Promise.all(PAGINA.map(p => cache.put(p, copia.clone())));
      else cache.put(nav ? url.pathname : req, copia);
    }
    return r;
  } catch (err) {
    let salvo = await cache.match(nav ? url.pathname : req, { ignoreSearch: true });
    if (!salvo && nav) salvo = await cache.match('/app.html') || await cache.match('/app');
    if (salvo) return limpa(salvo);
    throw err;
  }
}

async function cachePrimeiro(req) {
  const cache = await caches.open(VERSAO);
  const salvo = await cache.match(req);
  const buscar = fetch(req).then(r => { if (r.ok) cache.put(req, r.clone()); return r; }).catch(() => null);
  return salvo || (await buscar) || Response.error();
}

// Notificações no celular (Web Push): mostra o aviso e, ao tocar, abre o app na tela certa.
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (er) { d = { titulo: 'freelaSinop', texto: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.titulo || 'freelaSinop', {
    body: d.texto || '', icon: '/img/icone-192.png', badge: '/img/icone-192.png', tag: d.tag || undefined,
    renotify: !!d.tag, data: { link: d.link || '/app.html' },
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const alvo = new URL((e.notification.data && e.notification.data.link) || '/app.html', self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(lista => {
    for (const c of lista) {
      if (new URL(c.url).pathname.startsWith('/app')) { c.navigate(alvo).catch(() => {}); return c.focus(); }
    }
    return self.clients.openWindow(alvo);
  }));
});
