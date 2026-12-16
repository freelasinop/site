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
// Busca o endereço em etapas: completo, sem número, só a rua e, por fim, só o bairro (ponto aproximado).
// Sempre limitado à região de Sinop. Devolve { lat, lng, aprox } ou null.
const CAIXA_SINOP = '-55.75,-11.65,-55.30,-12.10'; // oeste,norte,leste,sul
async function nominatim(params) {
  const q = new URLSearchParams({ format: 'json', limit: '1', countrycodes: 'br', viewbox: CAIXA_SINOP, bounded: '1', ...params });
  const r = await fetch('https://nominatim.openstreetmap.org/search?' + q, { headers: { 'Accept-Language': 'pt-BR' } });
  if (!r.ok) return null;
  const j = await r.json().catch(() => []);
  return j && j[0] ? { lat: Number(j[0].lat), lng: Number(j[0].lon) } : null;
}
export async function buscarEndereco(endereco, bairro = '') {
  const limpo = s => String(s || '').replace(/\s+/g, ' ').trim();
  const end = limpo(endereco), bai = limpo(bairro);
  const semNum = limpo(end.replace(/,?\s*(n[ºo°.]*\s*)?\d+[a-z]?\b.*$/i, ''));      // "Rua X, 123 - apto 2" -> "Rua X"
  const rua = limpo(semNum.replace(/^(r\.|rua|av\.?|avenida|al\.?|alameda|trav\.?|travessa|estr\.?|estrada)\s+/i, '$1 '));
  const tentativas = [
    end && { q: [end, bai, 'Sinop, MT'].filter(Boolean).join(', ') },
    end && { street: end, city: 'Sinop', state: 'Mato Grosso' },
    semNum && semNum !== end && { street: semNum, city: 'Sinop', state: 'Mato Grosso' },
    rua && { q: [rua, bai, 'Sinop'].filter(Boolean).join(', ') },
    rua && { q: rua + ', Sinop' },
  ].filter(Boolean);
  for (const t of tentativas) { const p = await nominatim(t).catch(() => null); if (p) return { ...p, aprox: false }; }
  if (bai) { const p = await nominatim({ q: bai + ', Sinop, MT' }).catch(() => null); if (p) return { ...p, aprox: true }; }
  return null;
}

// Endereço do ponto (GPS ou alfinete), pelo OpenStreetMap. Devolve { endereco, bairro } ou null.
// O número da casa quase nunca está no mapa: a pessoa confere e completa.
async function reverso(lat, lng, zoom) {
  const q = new URLSearchParams({ format: 'jsonv2', lat: String(lat), lon: String(lng), zoom: String(zoom), addressdetails: '1' });
  const r = await fetch('https://nominatim.openstreetmap.org/reverse?' + q, { headers: { 'Accept-Language': 'pt-BR' } });
  if (!r.ok) return null;
  const j = await r.json().catch(() => null);
  return (j && j.address) || null;
}
const ruaDe = a => (a && (a.road || a.pedestrian || a.residential || a.footway || a.path || a.service || a.track)) || '';

export async function enderecoDoPonto(lat, lng) {
  // 1º o ponto exato; se o mapa não tiver rua ali (comum em loteamento novo), procura a rua mais próxima
  let a = await reverso(lat, lng, 18).catch(() => null);
  if (!ruaDe(a)) {
    for (const z of [17, 16]) {
      const b = await reverso(lat, lng, z).catch(() => null);
      if (ruaDe(b)) { a = { ...(a || {}), ...b, house_number: (a && a.house_number) || undefined }; break; }
      if (!a && b) a = b;
    }
  }
  if (!a) return null;
  const rua = ruaDe(a);
  const endereco = rua ? rua + (a.house_number ? ', ' + a.house_number : '') : '';
  let bairro = a.suburb || a.neighbourhood || a.quarter || a.city_district || a.hamlet || '';
  // Em Sinop o mapa quase nunca tem o bairro: busca pelo CEP do ponto (ViaCEP).
  const cep = String(a.postcode || '').replace(/\D/g, '');
  if (!bairro && cep.length === 8 && !cep.endsWith('000')) {
    try {
      const v = await fetch(`https://viacep.com.br/ws/${cep}/json/`).then(x => x.ok ? x.json() : null);
      if (v && !v.erro && v.bairro) bairro = v.bairro;
    } catch (e) { /* sem bairro: a pessoa preenche */ }
  }
  return endereco || bairro ? { endereco, bairro, numero: !!a.house_number } : null;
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
