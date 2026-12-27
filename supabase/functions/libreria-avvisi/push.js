// Notifiche web cifrate (RFC 8291, aes128gcm) e firmate (VAPID, RFC 8292), solo con WebCrypto.
const enc = new TextEncoder();
export const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64u = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const hkdf = async (salt, ikm, info, len) => new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), len * 8));

export async function nuoveChiavi() {
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return { pubblica: b64u(await crypto.subtle.exportKey('raw', k.publicKey)), privata: JSON.stringify(await crypto.subtle.exportKey('jwk', k.privateKey)) };
}
export async function firma(endpoint, chiavi, sub) {
  const testa = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const corpo = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub })));
  const k = await crypto.subtle.importKey('jwk', JSON.parse(chiavi.privata), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const f = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, enc.encode(testa + '.' + corpo));
  return `vapid t=${testa}.${corpo}.${b64u(f)}, k=${chiavi.pubblica}`;
}
export async function cifra(testo, p256dh, auth) {
  const ua = unb64u(p256dh), salt = crypto.getRandomValues(new Uint8Array(16));
  const io = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const mia = new Uint8Array(await crypto.subtle.exportKey('raw', io.publicKey));
  const segreto = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []) }, io.privateKey, 256));
  const ikm = await hkdf(unb64u(auth), segreto, cat(enc.encode('WebPush: info\0'), ua, mia), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(enc.encode(testo), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, mia.length]), mia, c);
}
// Si spedisce solo ai servizi di notifica veri dei browser.
const SERVIZI = /(^|\.)(fcm\.googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;
export const servizioValido = (endpoint) => { try { const u = new URL(endpoint); return u.protocol === 'https:' && SERVIZI.test(u.hostname); } catch { return false; } };
export async function spedisci(sub, avviso, chiavi, mittente) {
  if (!servizioValido(sub.endpoint)) return 410;
  const r = await fetch(sub.endpoint, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
    headers: { Authorization: await firma(sub.endpoint, chiavi, mittente), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '14400', Urgency: 'normal' },
    body: await cifra(JSON.stringify(avviso), sub.p256dh, sub.auth),
  });
  await r.body?.cancel();
  return r.status;
}
