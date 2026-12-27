// Libreria: notifiche ai telefoni della famiglia.
//  chiave → la chiave pubblica per iscriversi · prova → un avviso di prova a chi è entrato · giro → chiamato ogni 15 minuti dal database.
// Le chiavi si creano da sole al primo uso e restano nella tabella riservata libreria_private: mai nel codice.
import { nuoveChiavi, spedisci } from './push.js';
import { decidi } from './regole.js';
const URL_ = Deno.env.get('SUPABASE_URL')!, SRV = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const APP = 'https://divincenzomaurizio92.github.io/libreria/';
const CORS = { 'Access-Control-Allow-Origin': new URL(APP).origin, 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
// Dei libri si leggono solo questi campi: niente trame né copertine, che pesano.
const CAMPI = ['title', 'authors', 'status', 'list', 'reads', 'quotes', 'pensieri', 'biblioteca', 'scadenza', 'restituitoIl', 'addedAt', 'updatedAt'];
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
async function db(path: string, init: RequestInit = {}) {
  const r = await fetch(URL_ + '/rest/v1/' + path, { ...init, headers: { apikey: SRV, Authorization: 'Bearer ' + SRV, 'Content-Type': 'application/json', ...(init.headers || {}) } });
  if (!r.ok) throw new Error('database ' + r.status);
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
async function segreto(k: string) { const r = await db('libreria_private?select=value&key=eq.' + k); return r[0]?.value || ''; }
async function chiavi() {
  let v = await segreto('vapid');
  if (!v) {
    await db('libreria_private', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates' }, body: JSON.stringify({ key: 'vapid', value: JSON.stringify(await nuoveChiavi()) }) });
    v = await segreto('vapid');
  }
  return JSON.parse(v);
}
const uguali = (a: string, b: string) => { if (!a || a.length !== b.length) return false; let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0; };
async function manda(tel: any, avviso: unknown, k: any) {
  try {
    const s = await spedisci(tel, avviso, k, APP);
    if (s === 404 || s === 410) await db('libreria_push?id=eq.' + tel.id, { method: 'DELETE' }); // telefono che non riceve più
    return s;
  } catch (_e) { return 0; }
}
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ ok: false, error: 'metodo' }, 405);
  let body: any = {}; try { body = await req.json(); } catch { /* vuoto */ }
  try {
    if (body.azione === 'chiave') return json({ ok: true, chiave: (await chiavi()).pubblica });
    if (body.azione === 'prova') {
      const u = await fetch(URL_ + '/auth/v1/user', { headers: { apikey: SRV, Authorization: req.headers.get('Authorization') || '' } });
      if (!u.ok) return json({ ok: false, error: 'accesso scaduto, rientra' }, 401);
      const id = (await u.json()).id, k = await chiavi();
      let T = await db('libreria_push?select=*&user_id=eq.' + id);
      if (body.endpoint) T = T.filter((t: any) => t.endpoint === body.endpoint);
      const esiti = await Promise.all(T.map((t: any) => manda(t, { tipo: 'prova', titolo: 'Gli avvisi funzionano', testo: 'Toccami: si apre «Mentre leggi».', vai: '#leggi' }, k)));
      return json({ ok: esiti.some((s) => s >= 200 && s < 300), esiti });
    }
    if (body.azione === 'giro') {
      if (!uguali(req.headers.get('x-cron') || '', await segreto('cron'))) return json({ ok: false }, 403);
      const T = await db('libreria_push?select=*'); if (!T.length) return json({ ok: true, telefoni: 0 });
      const k = await chiavi(), ora = Date.now(); let inviati = 0;
      for (const lib of new Set(T.map((t: any) => t.library_id))) {
        const M = await db('libreria_members?select=user_id,name&library_id=eq.' + lib), nomi = Object.fromEntries(M.map((x: any) => [x.user_id, x.name]));
        const libri: any[] = [];
        for (let i = 0; ; i += 1000) { const r = await db(`libreria_books?select=id,updated_by,${CAMPI.map((c) => c + ':data->' + c).join(',')}&library_id=eq.${lib}&deleted=eq.false&order=id&offset=${i}&limit=1000`); libri.push(...r.map((x: any) => ({ id: x.id, updated_by: x.updated_by, data: x }))); if (r.length < 1000) break; }
        for (const t of T.filter((x: any) => x.library_id === lib && nomi[x.user_id])) {
          const { avvisi, sent } = decidi(ora, t, nomi[t.user_id], libri, nomi);
          // Prima si segna, poi si spedisce: meglio un avviso perso che ripetuto ogni quarto d'ora.
          if (JSON.stringify(sent) !== JSON.stringify(t.sent || {})) await db('libreria_push?id=eq.' + t.id, { method: 'PATCH', body: JSON.stringify({ sent }) });
          for (const a of avvisi) { const s = await manda(t, a, k); if (s >= 200 && s < 300) inviati++; }
        }
      }
      return json({ ok: true, telefoni: T.length, inviati });
    }
    return json({ ok: false, error: 'azione sconosciuta' }, 400);
  } catch (e) { console.error('[libreria-avvisi]', (e as Error).message); return json({ ok: false, error: 'riprova tra poco' }, 500); }
});
