// Uso sem internet: guarda dados no aparelho e envia o check-in quando a internet voltar.

// ---------- cache simples de dados (perfil, minhas diárias, vagas do contratante) ----------
export function salvarCache(chave, valor) {
  try { localStorage.setItem('fs-cache-' + chave, JSON.stringify({ em: Date.now(), v: valor })); } catch (e) { /* cheio */ }
}
export function lerCache(chave) {
  try { const x = JSON.parse(localStorage.getItem('fs-cache-' + chave) || 'null'); return x ? { em: x.em, v: x.v } : null; }
  catch (e) { return null; }
}
export function limparCaches() {
  try {
    Object.keys(localStorage).filter(k => k.startsWith('fs-cache-') || k === 'fs-codigos' || k === 'fs-usuario').forEach(k => localStorage.removeItem(k));
  } catch (e) { /* nada */ }
}

// Sessão vencida ou ainda não carregada: o check-in guardado espera a pessoa entrar de novo.
export function ehErroDeSessao(e) {
  // "sem permissão" no envio do check-in só acontece sem sessão (o banco recusa o usuário anônimo)
  return /sess[aã]o expirou|fa[cç]a login|jwt|not authenticated|auth session missing|refresh token|n[aã]o tem permiss|permission denied/i.test(String(e && e.message || e || ''));
}

// Erro de rede (sem internet / servidor fora do ar), e não erro de regra do sistema.
export function ehErroDeRede(e) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return /sem conex|failed to fetch|networkerror|load failed|network request failed|demorou para responder/i.test(String(e && e.message || e || ''));
}

// ---------- fila de check-ins feitos sem internet ----------
const FILA = 'fs-fila-checkin';
export function filaCheckins() {
  try { return JSON.parse(localStorage.getItem(FILA) || '[]'); } catch (e) { return []; }
}
function gravarFila(l) {
  localStorage.setItem(FILA, JSON.stringify(l));
  try { window.dispatchEvent(new Event('fs-fila')); } catch (e) { /* fora do navegador */ }
}
// Check-ins ainda a enviar (sem os recusados pelo sistema).
export const filaParaEnviar = () => filaCheckins().filter(x => !x.erro);

export function guardarCheckin(item) {
  const l = filaCheckins().filter(x => x.cand !== item.cand);
  l.push(item);
  try { gravarFila(l); }
  catch (e) {
    // sem espaço: guarda sem a foto (o horário e o GPS são o mais importante)
    item.foto = null; item.semFoto = true;
    gravarFila(l.map(x => x.cand === item.cand ? item : x));
  }
}
export const checkinPendente = cand => filaCheckins().find(x => x.cand === cand) || null;

// Reduz a foto para caber no aparelho (lado maior 1280 px, JPEG). Devolve data URL.
export async function comprimirFoto(file, lado = 1280, qualidade = 0.7) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, lado / Math.max(bmp.width, bmp.height));
  const cv = document.createElement('canvas');
  cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
  cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
  return cv.toDataURL('image/jpeg', qualidade);
}
function dataUrlParaArquivo(url, nome) {
  const [cab, b64] = url.split(',');
  const tipo = (cab.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
  const bin = atob(b64), u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new File([u8], nome, { type: tipo });
}

let sincronizando = false;
// Envia os check-ins guardados do usuário `uid` (cada aparelho pode ter mais de uma conta: o check-in de uma
// nunca é enviado pela outra). Devolve { enviados, erros } (erros = recusados pelo sistema, com a mensagem).
export async function sincronizarCheckins(rpc, upload, uid) {
  if (sincronizando) return { enviados: 0, erros: [] };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { enviados: 0, erros: [] };
  sincronizando = true;
  let enviados = 0; const erros = [];
  try {
    for (const it of filaCheckins()) {
      if (it.erro || (it.uid && uid && it.uid !== uid)) continue;
      try {
        let foto = it.fotoPath || null;
        if (!foto && it.foto) {
          foto = await upload('provas', dataUrlParaArquivo(it.foto, `checkin-${it.quando.replace(/[:.]/g, '-')}.jpg`));
          it.fotoPath = foto; guardarCheckin({ ...it }); // não reenviar a foto se o check-in falhar depois
        }
        await rpc('fazer_checkin', {
          p_cand: it.cand, p_lat: it.lat, p_lng: it.lng, p_foto: foto, p_quando: it.quando,
          p_codigo: it.codigo || null, p_precisao: it.precisao ?? null, p_relogio: new Date().toISOString()
        });
        gravarFila(filaCheckins().filter(x => x.cand !== it.cand));
        enviados++;
      } catch (e) {
        if (ehErroDeRede(e) || ehErroDeSessao(e)) break; // sem internet ou sessão vencida: tenta mais tarde
        if (/já registrado/i.test(e.message)) { gravarFila(filaCheckins().filter(x => x.cand !== it.cand)); continue; }
        gravarFila(filaCheckins().map(x => x.cand === it.cand ? { ...x, erro: e.message } : x));
        erros.push({ cand: it.cand, erro: e.message });
      }
    }
  } finally { sincronizando = false; }
  return { enviados, erros };
}
export function descartarCheckin(cand) { gravarFila(filaCheckins().filter(x => x.cand !== cand)); }
