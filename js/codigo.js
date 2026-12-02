// Código de presença: 6 dígitos que mudam a cada 5 minutos, calculados no aparelho (funciona sem internet).
// Mesmo cálculo do banco (public._codigo_presenca): HMAC-SHA256(chave = segredo da vaga, mensagem = janela) e
// os 4 primeiros bytes viram um número de 0 a 999999.
export const JANELA_S = 300;

export const janelaAtual = (ms = Date.now()) => Math.floor(ms / 1000 / JANELA_S);

export async function codigoPresenca(segredo, janela = janelaAtual()) {
  const enc = new TextEncoder();
  const chave = await crypto.subtle.importKey('raw', enc.encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', chave, enc.encode(String(janela))));
  const n = ((mac[0] << 24) >>> 0) + (mac[1] << 16) + (mac[2] << 8) + mac[3];
  return String(n % 1000000).padStart(6, '0');
}

// Segundos até o código mudar.
export const segundosParaTrocar = (ms = Date.now()) => JANELA_S - Math.floor(ms / 1000) % JANELA_S;

// Guarda os segredos das vagas no aparelho do contratante para mostrar o código mesmo sem internet.
const CHAVE = 'fs-codigos';
export function guardarSegredos(vagas) {
  try {
    const m = {};
    for (const v of vagas || []) if (v.codigo_segredo && v.status === 'aberta')
      m[v.id] = { s: v.codigo_segredo, f: v.funcao, d: v.dias, h: String(v.hora_inicio || '').slice(0, 5) };
    localStorage.setItem(CHAVE, JSON.stringify(m));
  } catch (e) { /* sem espaço ou modo privado: só não funciona offline */ }
}
export function segredosGuardados() {
  try { return JSON.parse(localStorage.getItem(CHAVE) || '{}'); } catch (e) { return {}; }
}
