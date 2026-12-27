// Quali avvisi mandare adesso a un telefono. Nessun accesso alla rete: si prova da solo.
export const PREDEFINITI = { biblioteca: true, lettura: true, letturaOra: '21:30', frase: false, fraseOra: '08:00', nuovi: true };
const giornoRoma = (ms) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const minutiRoma = (ms) => { const [h, m] = new Date(ms).toLocaleTimeString('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', hour12: false }).split(':').map(Number); return (h % 24) * 60 + m; };
const min = (s, d) => { const m = /^(\d{1,2}):(\d{2})$/.exec(s || ''); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : d; };
const corto = (t, n) => { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
const giorni = (da, a) => Math.round((Date.parse(a + 'T12:00:00Z') - Date.parse(da + 'T12:00:00Z')) / 864e5);
const lista = (x) => (Array.isArray(x) ? x : []);
const INVITI = ['Una frase, un pensiero, un personaggio? Bastano dieci secondi.', 'C\'è una frase di oggi da non perdere?', 'Che cosa ti è rimasto delle pagine di oggi?', 'È entrato in scena un personaggio nuovo?', 'Ti sta piacendo? Scrivi due parole finché ce le hai in mente.'];

/* tel = { user_id, prefs, sent, created_at }; nome = chi usa il telefono; libri = [{ id, data, updated_by }];
   nomi = { user_id: nome }. Ritorna { avvisi, sent } con il promemoria di ciò che è stato mandato. */
export function decidi(ora, tel, nome, libri, nomi) {
  const p = { ...PREDEFINITI, ...(tel.prefs || {}) }, sent = { ...(tel.sent || {}) }, avvisi = [];
  const oggi = giornoRoma(ora), m = minutiRoma(ora), n = Math.floor(Date.parse(oggi + 'T12:00:00Z') / 864e5);
  // Un avviso parte all'ora scelta, o entro due ore se il giro ha saltato; mai due volte nello stesso giorno.
  const tocca = (k, at) => sent[k] !== oggi && m >= at && m < Math.min(at + 120, 1440);
  const B = libri.map((r) => ({ ...r, d: r.data || {} }));

  if (p.biblioteca && tocca('biblioteca', 540)) {
    const L = B.filter(({ d }) => d.biblioteca && !d.restituitoIl && /^\d{4}-\d{2}-\d{2}$/.test(d.scadenza || '')).map((r) => ({ ...r, g: giorni(oggi, r.d.scadenza) })).filter((r) => [5, 1, 0].includes(r.g) || r.g === -1).sort((a, b) => a.g - b.g);
    sent.biblioteca = oggi;
    if (L.length) {
      const q = (g) => (g < 0 ? 'è scaduto ieri' : g === 0 ? 'scade oggi' : g === 1 ? 'scade domani' : 'scade tra ' + g + ' giorni');
      avvisi.push(L.length === 1 ? { tipo: 'biblioteca', titolo: 'Biblioteca: ' + q(L[0].g), testo: '«' + corto(L[0].d.title, 70) + '»: riportalo o rinnovalo.', vai: '#biblioteca' }
        : { tipo: 'biblioteca', titolo: 'Biblioteca: ' + L.length + ' libri da riportare', testo: L.slice(0, 3).map((r) => '«' + corto(r.d.title, 34) + '» ' + q(r.g)).join(' · '), vai: '#biblioteca' });
    }
  }
  if (p.lettura && tocca('lettura', min(p.letturaOra, 1290))) {
    sent.lettura = oggi;
    const mie = B.filter(({ d }) => d.status === 'reading' && !d.list && lista(d.reads).some((r) => !r.end && r.who === nome));
    const inizio = (d) => (lista(d.reads).filter((r) => !r.end && r.who === nome).pop() || {}).start || '';
    mie.sort((a, b) => (b.d.updatedAt || 0) - (a.d.updatedAt || 0) || inizio(b.d).localeCompare(inizio(a.d)));
    // Chi ha già scritto qualcosa oggi non viene disturbato.
    const fatto = B.some(({ d }) => [...lista(d.quotes), ...lista(d.pensieri)].some((q) => q.who === nome && q.at && giornoRoma(q.at) === oggi));
    if (mie.length && !fatto) avvisi.push({ tipo: 'lettura', titolo: 'Stai leggendo «' + corto(mie[0].d.title, 50) + '»', testo: INVITI[n % INVITI.length], vai: '#leggi=' + encodeURIComponent(mie[0].id) });
  }
  if (p.frase && tocca('frase', min(p.fraseOra, 480))) {
    sent.frase = oggi;
    // La stessa scelta che fa la Home dell'app.
    const T = B.flatMap((r) => lista(r.d.quotes).map((q) => ({ q, r }))).sort((a, b) => (b.q.at || 0) - (a.q.at || 0));
    if (T.length) { const { q, r } = T[n % T.length]; avvisi.push({ tipo: 'frase', titolo: corto(r.d.title, 60), testo: '«' + corto(String(q.text || '').replace(/^[«"“]+|[»"”]+$/g, ''), 220) + '»', vai: '#frase' }); }
  }
  if (p.nuovi) {
    const da = Number(sent.nuoviAt) || Date.parse(tel.created_at) || ora;
    const N = B.filter((r) => Number(r.d.addedAt) > da && Number(r.d.addedAt) <= ora && r.updated_by && r.updated_by !== tel.user_id && nomi[r.updated_by] && r.d.title);
    const ultimo = Math.max(0, ...N.map((r) => Number(r.d.addedAt)));
    // Dalle 8 alle 21:45, e solo quando chi inserisce ha smesso da dieci minuti: una raffica è un avviso solo.
    if (N.length && m >= 480 && m < 1305 && ora - ultimo > 6e5) {
      const chi = [...new Set(N.map((r) => nomi[r.updated_by]))].join(' e '), v = chi.includes(' e ') ? ' hanno aggiunto ' : ' ha aggiunto ', d = N[0].d;
      avvisi.push(N.length === 1 ? { tipo: 'nuovi', titolo: chi + v + 'un libro', testo: '«' + corto(d.title, 80) + '»' + (d.authors ? ' di ' + corto(d.authors, 40) : '') + (d.list ? ', nei desideri' : d.biblioteca ? ', dalla biblioteca' : ''), vai: '#libro=' + encodeURIComponent(N[0].id) }
        : { tipo: 'nuovi', titolo: chi + v + N.length + ' libri', testo: N.slice(0, 3).map((r) => '«' + corto(r.d.title, 30) + '»').join(', ') + (N.length > 3 ? ' e altri ' + (N.length - 3) : ''), vai: '' });
      sent.nuoviAt = ultimo;
    } else if (!sent.nuoviAt) sent.nuoviAt = da;
  }
  return { avvisi, sent };
}
