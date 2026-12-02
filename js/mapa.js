// Mapa (Leaflet + OpenStreetMap) para marcar o local da vaga, e localização do usuário.
const SINOP = [-11.8642, -55.5093];
let carregando = null;

export function carregarLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (carregando) return carregando;
  carregando = new Promise((ok, falha) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css';
    document.head.appendChild(css);
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js';
    s.onload = () => ok(window.L);
    s.onerror = () => { carregando = null; falha(new Error('Não foi possível carregar o mapa. Verifique a internet.')); };
    document.head.appendChild(s);
  });
  return carregando;
}

// Pega a posição do aparelho. Resolve {lat,lng,precisao} ou lança Error com mensagem amigável.
export function minhaPosicao(timeout = 15000) {
  return new Promise((ok, falha) => {
    if (!navigator.geolocation) return falha(new Error('Este aparelho não informa a localização.'));
    navigator.geolocation.getCurrentPosition(
      p => ok({ lat: p.coords.latitude, lng: p.coords.longitude, precisao: Math.round(p.coords.accuracy) }),
      e => falha(new Error(e.code === 1 ? 'Localização bloqueada. Libere a localização deste site no navegador.' : 'Não foi possível pegar a localização.')),
      { enableHighAccuracy: true, timeout, maximumAge: 120000 });
  });
}

// Busca um endereço em Sinop no OpenStreetMap (Nominatim). Resolve {lat,lng} ou null.
export async function buscarEndereco(texto) {
  const q = encodeURIComponent(`${texto}, Sinop, Mato Grosso, Brasil`);
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&q=${q}`, { headers: { 'Accept-Language': 'pt-BR' } });
  if (!r.ok) return null;
  const j = await r.json().catch(() => []);
  return j && j[0] ? { lat: Number(j[0].lat), lng: Number(j[0].lon) } : null;
}

// Mapa com um alfinete arrastável. onChange({lat,lng}) a cada mudança.
export async function seletorDeLocal(el, inicial, onChange) {
  const L = await carregarLeaflet();
  const centro = inicial && inicial.lat != null ? [inicial.lat, inicial.lng] : SINOP;
  const map = L.map(el, { scrollWheelZoom: false }).setView(centro, inicial && inicial.lat != null ? 17 : 13);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  const icone = L.divIcon({ className: 'pin', html: '<span></span>', iconSize: [28, 28], iconAnchor: [14, 28] });
  let pin = null;
  const marcar = (lat, lng, zoom) => {
    if (!pin) { pin = L.marker([lat, lng], { draggable: true, icon: icone }).addTo(map); pin.on('dragend', () => { const p = pin.getLatLng(); onChange({ lat: p.lat, lng: p.lng }); }); }
    else pin.setLatLng([lat, lng]);
    if (zoom) map.setView([lat, lng], zoom);
    onChange({ lat, lng });
  };
  if (inicial && inicial.lat != null) marcar(inicial.lat, inicial.lng);
  map.on('click', e => marcar(e.latlng.lat, e.latlng.lng));
  setTimeout(() => map.invalidateSize(), 50);
  return { marcar, map };
}
