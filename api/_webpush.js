// Web Push sem bibliotecas externas: criptografia aes128gcm (RFC 8291) + assinatura VAPID (RFC 8292).
import crypto from 'node:crypto';

export const b64u = buf => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const deB64u = s => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

// Novo par de chaves VAPID (P-256): publicKey = ponto não comprimido (65 bytes), privateKey = escalar (32 bytes).
export function gerarVapid() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(ecdh.getPrivateKey()) };
}

function chavePrivada({ publicKey, privateKey }) {
  const pub = deB64u(publicKey);
  return crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: privateKey, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) } });
}

// JWT ES256 para o cabeçalho Authorization: vapid t=..., k=...
export function vapidAuth(endpoint, vapid, contato = 'mailto:contato@freelasinop.com.br') {
  const aud = new URL(endpoint).origin;
  const cab = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const corpo = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: contato }));
  const assin = crypto.sign('sha256', Buffer.from(cab + '.' + corpo), { key: chavePrivada(vapid), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${cab}.${corpo}.${b64u(assin)}, k=${vapid.publicKey}`;
}

const hkdf = (salt, ikm, info, len) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, len));

// Criptografa a mensagem para a inscrição do aparelho ({ keys: { p256dh, auth } }).
export function criptografar(texto, p256dh, authSecret, { salt = crypto.randomBytes(16), servidor } = {}) {
  const uaPub = deB64u(p256dh), auth = deB64u(authSecret);
  const ecdh = servidor || crypto.createECDH('prime256v1');
  if (!servidor) ecdh.generateKeys();
  const asPub = ecdh.getPublicKey();
  const segredo = ecdh.computeSecret(uaPub);
  const ikm = hkdf(auth, segredo, Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub]), 32);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const cif = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const dados = Buffer.concat([cif.update(Buffer.concat([Buffer.from(texto), Buffer.from([2])])), cif.final(), cif.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, dados]);
}

// Envia. Devolve o status HTTP do serviço de push (201 = ok; 404/410 = inscrição vencida).
export async function enviarPush(insc, mensagem, vapid) {
  const corpo = criptografar(JSON.stringify(mensagem), insc.p256dh, insc.auth);
  const r = await fetch(insc.endpoint, {
    method: 'POST',
    headers: { 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high',
      Authorization: vapidAuth(insc.endpoint, vapid) },
    body: corpo,
  });
  return r.status;
}
