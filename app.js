/* Libreria di casa — logica dell'app.
   Sezioni del file, nell'ordine:
   1. Dati salvati (per ora sul telefono, in localStorage)
   2. ISBN: controlli e conversioni
   3. Cataloghi online: Google Books e Open Library
   4. Suggerimento del genere
   5. Elenco dei libri
   6. Scheda libro (sempre modificabile)
   7. Scanner del codice a barre
   8. Aggiunta a mano
   9. Impostazioni, backup, esportazione
   10. Avvio
*/
'use strict';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ================= 1. DATI SALVATI ================= */

/* Numero di versione: va aumentato a ogni modifica, qui e nei ?v= di index.html,
   così il telefono scarica i file nuovi invece di usare quelli in memoria. */
const APP_VERSION = 117; // va tenuto uguale al numero in version.json

const STORAGE_KEY = 'libreria.v1';
const DEFAULT_GENRES = [
  'Narrativa', 'Giallo', 'Thriller', 'Romanzo storico', 'Romance', 'Fantasy', 'Fantascienza', 'Horror',
  'Classici', 'Bambini e ragazzi', 'Fumetti', 'Poesia', 'Biografie', 'Saggistica', 'Storia', 'Scienza',
  'Psicologia', 'Crescita personale', 'Medicina e salute', 'Filosofia', 'Religione e spiritualità',
  'Economia', 'Arte', 'Cucina', 'Viaggi',
];

/* Liste desideri: un libro ha il campo "list" vuoto se è in libreria,
   oppure il nome della lista desideri in cui si trova. */
const DEFAULT_WISHLISTS = ['Lista Elena', 'Lista Maurizio', 'Regali', 'Tommaso'];

const DEFAULT_OWNERS = ['Elena', 'Maurizio', 'Tommaso'];

/* places = mobili e librerie di casa. Ogni libro ha "shelf" (il mobile) e "shelfRow" (il ripiano, facoltativo). */
let state = { books: [], genres: [...DEFAULT_GENRES], wishlists: [...DEFAULT_WISHLISTS], owners: [...DEFAULT_OWNERS], places: [] };

/* ================= ARCHIVIO (v93) =================
   I dati stanno in IndexedDB, molto più capiente dello spazio usato prima (localStorage, ~5 MB su iPhone):
   le copertine fotografate occupano posto. Alla prima apertura i dati vecchi si copiano qui; la copia vecchia
   resta intatta per 30 giorni come riserva, poi si cancella. Se un salvataggio non riesce compare un avviso
   fisso finché il salvataggio successivo non va a buon fine: niente «Salvato» falsi. */
const IDB_NAME = 'libreria', IDB_STORE = 'kv';
let idb = null, persistOk = true, persistBusy = null, persistAgain = false;
let stateReadyResolve;
const stateReady = new Promise((r) => { stateReadyResolve = r; });
function idbOpen() {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch (e) { resolve(null); }
  });
}
function idbGet(key) {
  return new Promise((resolve) => {
    try { const r = idb.transaction(IDB_STORE).objectStore(IDB_STORE).get(key); r.onsuccess = () => resolve(r.result); r.onerror = () => resolve(undefined); } catch (e) { resolve(undefined); }
  });
}
function idbPut(key, value) {
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch (e) { resolve(false); }
  });
}
function setPersistWarning(bad) {
  persistOk = !bad;
  const el = $('save-warning');
  if (el) el.hidden = !bad;
}
/* Scrive lo stato com'è adesso. Le scritture si mettono in fila: l'ultima vince sempre. */
function persistState() {
  if (persistBusy) { persistAgain = true; return persistBusy; }
  persistBusy = (async () => {
    let ok;
    do {
      persistAgain = false;
      const json = JSON.stringify(state);
      if (idb) ok = await idbPut('state', json);
      else { try { localStorage.setItem(STORAGE_KEY, json); ok = true; } catch (e) { ok = false; } }
    } while (persistAgain && ok);
    persistBusy = null;
    if (!ok) { setPersistWarning(true); toast('Non riesco a salvare sul telefono: le ultime modifiche non sono salvate. Scarica un backup dalle impostazioni.'); }
    else if (!persistOk) { setPersistWarning(false); toast('Salvataggio tornato a posto.'); }
    return ok;
  })();
  return persistBusy;
}
async function loadStateAsync() {
  idb = await idbOpen();
  let raw = idb ? await idbGet('state') : null;
  if (!raw) {
    // Prima apertura con l'archivio nuovo: si parte dai dati di sempre e si copiano in IndexedDB.
    try { raw = localStorage.getItem(STORAGE_KEY); } catch (e) { raw = null; }
    if (raw && idb) {
      const ok = await idbPut('state', raw);
      const back = ok ? await idbGet('state') : null;
      if (back === raw) { try { localStorage.setItem('libreria.idbSince', String(Date.now())); } catch (e) { /* niente */ } }
      else idb = null; // la copia non è riuscita: si resta sul vecchio archivio
    }
  } else {
    // La copia vecchia si tiene 30 giorni come riserva, poi si libera lo spazio.
    const since = Number(localStorage.getItem('libreria.idbSince') || 0);
    if (since && Date.now() - since > 30 * 864e5) { try { localStorage.removeItem(STORAGE_KEY); localStorage.removeItem('libreria.idbSince'); } catch (e) { /* niente */ } }
  }
  loadState(raw);
  freezeAllVotes();
  stateReadyResolve();
}

function loadState(rawIn) {
  try {
    const raw = rawIn !== undefined ? rawIn : localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const data = JSON.parse(raw);
      // (v93) Gli obiettivi di lettura si rileggono anche senza internet.
      if (data.goals && typeof data.goals === 'object') state.goals = data.goals;
      state.books = Array.isArray(data.books) ? data.books : [];
      state.genres = Array.isArray(data.genres) && data.genres.length ? data.genres : [...DEFAULT_GENRES];
      state.wishlists = Array.isArray(data.wishlists) ? data.wishlists : [...DEFAULT_WISHLISTS];
      state.owners = Array.isArray(data.owners) ? data.owners : [...DEFAULT_OWNERS];
      state.places = Array.isArray(data.places) ? data.places : [];
      // Le posizioni scritte a mano nelle versioni precedenti diventano mobili.
      for (const b of state.books) if (b.shelf && !state.places.includes(b.shelf)) state.places.push(b.shelf);
      // Una volta sola: gli editori salvati dalle prime versioni perdono "Editore", "Edizioni" e simili.
      if (!localStorage.getItem('libreria.pubClean')) {
        let changed = false;
        for (const b of state.books) {
          const clean = cleanPublisher(b.publisher);
          if (b.publisher && clean !== b.publisher) { b.publisher = clean; changed = true; }
        }
        if (changed) persistState();
        localStorage.setItem('libreria.pubClean', '1');
      }
    }
  } catch (e) {
    console.warn('Lettura dei dati non riuscita', e);
  }
}

/* Salva e poi sincronizza. Restituisce se l'ultimo salvataggio era riuscito; chi deve essere sicuro
   (recensione, ripristino) aspetta saveStateAsync(). */
function saveState() {
  persistState();
  if (typeof scheduleSync === 'function') scheduleSync(); // e poco dopo parte verso la libreria online
  return persistOk;
}
function saveStateAsync() {
  const p = persistState();
  if (typeof scheduleSync === 'function') scheduleSync();
  return p;
}

/* Chiave di Google Books: sta solo su questo telefono, mai nel codice pubblico né nel backup. */
const GKEY = 'libreria.googleKey';
function googleKey() { try { return localStorage.getItem(GKEY) || ''; } catch (e) { return ''; } }
function googleUrl(query) {
  const key = googleKey();
  return 'https://www.googleapis.com/books/v1/volumes?country=IT&' + query + (key ? '&key=' + encodeURIComponent(key) : '');
}

/* Proprietari di un libro: elenco di nomi. I libri salvati prima della versione 9 avevano un solo nome. */
/* Supporto: un libro della libreria può essere cartaceo, su Kindle o tutti e due. Senza indicazione è cartaceo.
   Gli audiolibri (audio: true) stanno in una sezione a parte: non sono in libreria né tra i desideri. */
const MEDIA = { paper: 'Cartaceo', kindle: 'Kindle', audio: 'Audible' };
/* Lo stesso titolo può esistere in più forme insieme. Un libro in libreria senza indicazione è cartaceo.
   Un libro in lista desideri è il cartaceo che si vorrebbe: può comunque essere già su Kindle o ascoltato su Audible. */
const mediaOf = (b) => {
  const m = Array.isArray(b.media) ? Object.keys(MEDIA).filter((k) => b.media.includes(k)) : [];
  return b.list ? m.filter((k) => k !== 'paper') : m.length ? m : ['paper'];
};
const hasPaper = (b) => mediaOf(b).includes('paper');
const isOwned = (b) => !b.biblioteca && (!b.list || mediaOf(b).length > 0); // lo si ha in almeno una forma
/* (v97) Biblioteca: libri presi in prestito. Non sono vostri, ma si leggono, si votano e servono per i post. */
const isLib = (b) => Boolean(b.biblioteca);
const canRead = (b) => isOwned(b) || isLib(b);
// (v98) Campi di un libro appena preso in prestito, e frase per quando lo si ritrova scansionandolo di nuovo.
const libNew = () => ({ biblioteca: true, media: [], presoIl: today(), scadenza: addDays(today(), LIB_DAYS), restituitoIl: '' });
const dupText = (b, when = '') => (isLib(b)
  ? (b.restituitoIl ? 'L\'avevate già preso in biblioteca (restituito il ' + shortDate(b.restituitoIl) + '). Se l\'avete ripreso, apri la scheda e tocca «Ripreso in prestito»: voto, letture e citazioni restano.' : 'È già tra i libri della biblioteca che avete a casa.')
  : b.list ? 'Questo libro è già nella lista desideri «' + b.list + '».' : 'Questo libro è già in libreria' + when + '.');
// (v110) Un libro già passato dalla biblioteca: è diventato vostro o l'avete ripreso? Gli altri come sempre.
const openDup = (b, when, fresh) => { if (isLib(b)) askOwn(b, fresh); else openBook(b, { banner: dupText(b, when) }); };
const LIB_DAYS = 30;
const addDays = (iso, n) => { const d = new Date((iso || today()) + 'T12:00:00'); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const daysTo = (iso) => Math.round((new Date(iso + 'T12:00:00') - new Date(today() + 'T12:00:00')) / 864e5);
const shortDate = (iso) => { const d = new Date(iso + 'T12:00:00'); return isNaN(d) ? iso : d.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' }); };
// Scadenza di un libro della biblioteca ancora a casa: testo e colore (arancione da 5 giorni prima, rosso se scaduto).
function libDue(b) {
  if (!isLib(b) || b.restituitoIl || !b.scadenza) return null;
  const n = daysTo(b.scadenza);
  return { n, cls: n < 0 ? 'late' : n <= 5 ? 'soon' : '', label: n < 0 ? 'Scaduto da ' + (-n === 1 ? '1 giorno' : -n + ' giorni') : n === 0 ? 'Scade oggi' : n === 1 ? 'Scade domani' : 'Scade il ' + shortDate(b.scadenza) };
}
const MEDIA_ICON = {
  kindle: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="3" width="12" height="18" rx="2"/><path d="M9.5 7.5h5M9.5 11h5M9.5 14.5h3"/></svg>',
  audio: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/></svg>',
};
/* Il simbolo compare solo quando di quel titolo non c'è la copia di carta. */
const mediaBadges = (b) => (hasPaper(b) ? '' : mediaOf(b).map((k) => `<span class="media-badge" title="${MEDIA[k]}" role="img" aria-label="${MEDIA[k]}">${MEDIA_ICON[k]}</span>`).join(''));
/* Stima dello spazio sulla mensola: circa 1 mm ogni 15 pagine più la copertina; senza pagine, un libro medio. */
const spineMm = (b) => (Number(b.pages) > 0 ? Number(b.pages) / 15 + (b.format === 'Copertina rigida' ? 8 : 4) : 22);
const ownersOf = (b) => (Array.isArray(b.owners) ? b.owners : b.owner ? [b.owner] : []);

/* Lettura: nessuna pagina da aggiornare, solo tre stati. Vuoto = non indicato. */
const STATUS = { toread: 'Da leggere', reading: 'In corso', read: 'Letto' };
let stickyStatus = ''; // lo stato scelto resta proposto mentre si scansionano più libri di fila

/* "Letto nel" è un testo libero e facoltativo (un anno, una data): catalogando una libreria intera
   si segnano come letti libri finiti anni fa, e la data di oggi sarebbe falsa.
   Si compila da sola solo quando un libro passa da "In corso" a "Letto": quello è finito davvero adesso. */
const todayIt = () => new Date().toLocaleDateString('it-IT');
const showRead = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? itDate(v) : v);

/* Storico delle letture: per ogni libro, chi l'ha letto e quando. Si compila da solo:
   «In corso» = inizio oggi, «Letto» = fine oggi. Chi legge è la persona di «Chi usa questo telefono»
   (o l'unica persona del libro). Una rilettura apre una voce nuova. Le date si possono correggere nella scheda.
   b.reads = [{ id, who, start: 'AAAA-MM-GG' | '', end: 'AAAA-MM-GG' | '' }] */
function readerFor(b) {
  const me = typeof pref === 'function' ? pref('libreria.me', '') : '';
  if (me && state.owners.includes(me)) return me;
  const o = ownersOf(b);
  return o.length === 1 ? o[0] : '';
}
function setStatus(b, status, opts = {}) {
  const before = b.status || '';
  b.status = status || '';
  if (b.status === 'read') { if (!b.readAt && before === 'reading') b.readAt = todayIt(); } else b.readAt = '';
  if (b.status === 'reading' && !b.startedAt) b.startedAt = today();
  if (b.status !== 'reading') b.startedAt = b.status === 'read' ? b.startedAt : '';
  if (opts.bulk || before === b.status) return; // in blocco (vecchi libri) niente date inventate
  const who = readerFor(b);
  b.reads = Array.isArray(b.reads) ? b.reads : [];
  const open = b.reads.filter((r) => !r.end && (!who || !r.who || r.who === who)).pop();
  if (b.status === 'reading') {
    if (!open) b.reads.push({ id: newId(), who, start: today(), end: '' });
  } else if (b.status === 'read') {
    if (open) { open.end = today(); if (!open.who) open.who = who; }
    else b.reads.push({ id: newId(), who, start: before === 'reading' && b.startedAt ? b.startedAt : '', end: today() });
    b.readAt = b.readAt || todayIt();
  } else if (open) {
    // Tolto «In corso» senza finirlo: la lettura aperta si toglie (era per sbaglio o è stato lasciato).
    b.reads = b.reads.filter((r) => r !== open);
  }
}
const readsOf = (b) => (Array.isArray(b.reads) ? b.reads : []);
/* ---------- Voti personali (v105) ----------
   Ognuno dà il suo voto: b.voti = { nome: { v: stelle 0–5, at: quando } }. Il voto di chi usa il telefono è quello che si vede
   su copertine, elenchi, «Da valutare» e anno; nella scheda si vedono tutti. La data serve quando si vota da due telefoni:
   per ogni persona vince il voto più recente e nessuno copre quello dell'altro.
   I voti di prima (b.rating, uno per libro) passano a chi l'ha letto, o all'unica persona del libro; se non si capisce
   restano senza nome e la scheda chiede di chi sono. b.rating resta solo come copia per le versioni vecchie. */
function legacyVoter(b) {
  const who = [...new Set(readsOf(b).filter((r) => r.end && r.who).map((r) => r.who))];
  if (who.length) return who.length === 1 ? who[0] : '';
  const o = ownersOf(b);
  return o.length === 1 ? o[0] : '';
}
const hasVoti = (b) => Boolean(b.voti && typeof b.voti === 'object' && !Array.isArray(b.voti));
function freezeVotes(b) {
  if (!hasVoti(b) && Number(b.rating) > 0) b.voti = { [legacyVoter(b)]: { v: Number(b.rating), at: 1 } };
}
const freezeAllVotes = () => state.books.forEach(freezeVotes);
function votesOf(b) {
  const o = {};
  if (hasVoti(b)) { for (const [w, x] of Object.entries(b.voti)) if (x && Number(x.v) > 0) o[w] = Number(x.v); }
  else if (Number(b.rating) > 0) o[legacyVoter(b)] = Number(b.rating);
  return o;
}
const voteOf = (b, who) => votesOf(b)[who] || 0;
// Il voto di una persona; senza persona, la media dei voti che ci sono.
function rateFor(b, who) {
  if (who) return voteOf(b, who);
  const v = Object.values(votesOf(b));
  return v.length ? Math.round((v.reduce((t, x) => t + x, 0) / v.length) * 20) / 20 : 0;
}
const myRate = (b) => rateFor(b, meNow());
// Quando si parla a nome di chi usa il telefono (condivisione, post): il suo voto, o l'unico che c'è se il telefono non è di nessuno.
const ownVote = (b) => { const v = Object.values(votesOf(b)); return meNow() ? voteOf(b, meNow()) : v.length === 1 ? v[0] : 0; };
function setVote(b, who, v) {
  freezeVotes(b);
  b.voti = { ...(hasVoti(b) ? b.voti : {}), [who]: { v: Number(v) || 0, at: Date.now() } };
  b.rating = Number(v) || Object.values(votesOf(b))[0] || 0;
}
function mergeVotes(x, y) {
  const o = {};
  for (const s of [x, y]) if (s && typeof s === 'object') for (const [w, r] of Object.entries(s)) if (r && (!o[w] || (r.at || 0) > (o[w].at || 0))) o[w] = { v: Number(r.v) || 0, at: r.at || 0 };
  return Object.fromEntries(Object.keys(o).sort().map((w) => [w, o[w]])); // sempre nello stesso ordine: il confronto tra telefoni è affidabile
}
const votiOf = (b) => (hasVoti(b) ? b.voti : Number(b.rating) > 0 ? { [legacyVoter(b)]: { v: Number(b.rating), at: 1 } } : {});
/* Chi può votare: chi usa il telefono e chi ha già letto, votato o salvato una frase. Un bimbo che ha solo dei libri suoi non compare. */
let ratersMemo = { at: 0, list: [] };
function raters() {
  if (Date.now() - ratersMemo.at < 500 && ratersMemo.me === meNow()) return ratersMemo.list;
  const s = new Set([meNow()]);
  for (const b of state.books) {
    for (const r of readsOf(b)) s.add(r.who);
    for (const q of Array.isArray(b.quotes) ? b.quotes : []) s.add(q.who);
    if (hasVoti(b)) for (const w of Object.keys(b.voti)) s.add(w);
  }
  const L = state.owners.filter((o) => s.has(o));
  ratersMemo = { at: Date.now(), me: meNow(), list: L.length ? L : [...state.owners] };
  return ratersMemo.list;
}
const defaultVoter = (b) => meNow() || (raters().includes(readerFor(b)) ? readerFor(b) : '') || raters()[0] || '';
// I nomi da toccare per scegliere di chi è il voto che si sta dando, con accanto i voti già dati.
function voterChips(votes, voter) {
  const L = [...new Set([...raters(), ...Object.keys(votes).filter(Boolean)])];
  if (L.length < 2) return '';
  return `<div class="chips voters" role="group" aria-label="Di chi è il voto">${L.map((o) => `<button type="button" class="chip${o === voter ? ' on' : ''}" data-voter="${esc(o)}" aria-pressed="${o === voter}">${esc(o)}${votes[o] ? ` <b class="vote-num" style="background:${ratingColor(votes[o])}">${fmtRating(votes[o])}</b>` : ''}</button>`).join('')}</div>`;
}
// Nella scheda: le stelle se c'è solo il mio voto, altrimenti una riga con tutti.
function votesHtml(b) {
  const v = votesOf(b), me = meNow(), names = Object.keys(v);
  if (!names.length) return '';
  if (names.length === 1 && (names[0] === me || !names[0])) return `<span class="hero-stars">${starsShow(v[names[0]])}</span>`;
  names.sort((x, y) => (state.owners.indexOf(x) + 1 || 99) - (state.owners.indexOf(y) + 1 || 99));
  return `<span class="hero-votes">${names.map((n) => `<span class="vote-pill">${esc(n || 'Senza nome')} <b class="vote-num" style="background:${ratingColor(v[n])}" aria-label="${fmtRating(v[n])} ${ofScale()}">${fmtRating(v[n])}</b></span>`).join('')}</span>`;
}
/* (v93) «Ho finito» dalla Home: chiude la lettura di questa persona. Se qualcun altro lo sta ancora leggendo,
   il libro resta «In corso». */
function finishReading(b, who) {
  b.reads = readsOf(b);
  // (v113) Se la stessa lettura risulta aperta due volte (due tocchi, due telefoni) si chiude una volta sola, dalla data più vecchia:
  // prima ne restava una aperta, e in Home il libro sembrava non finito.
  const mine = b.reads.filter((r) => !r.end && (r.who === who || !r.who)).sort((x, y) => String(x.start || '9').localeCompare(String(y.start || '9')));
  if (mine.length) { mine[0].end = today(); mine[0].who = mine[0].who || who; b.reads = b.reads.filter((r) => !mine.includes(r, 1)); }
  else b.reads.push({ id: newId(), who, start: b.startedAt || '', end: today() });
  if (b.reads.some((r) => !r.end)) { b.status = 'reading'; return; }
  b.status = 'read';
  b.readAt = b.readAt || todayIt();
}
const fmtDay = (d) => (d ? new Date(d + 'T12:00:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const daysBetween = (a, z) => (a && z ? Math.max(1, Math.round((new Date(z) - new Date(a)) / 864e5) + 1) : 0);

const euro = (n) => Number(n).toFixed(2).replace('.', ',') + ' €';

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/* ================= 2. ISBN ================= */

const cleanIsbn = (s) => String(s || '').toUpperCase().replace(/[^0-9X]/g, '');

function isValidEan13(code) {
  if (!/^\d{13}$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(code[i]) * (i % 2 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === Number(code[12]);
}

function isValidIsbn10(code) {
  if (!/^\d{9}[\dX]$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += (code[i] === 'X' ? 10 : Number(code[i])) * (10 - i);
  return sum % 11 === 0;
}

function isbn10to13(code) {
  const base = '978' + code.slice(0, 9);
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(base[i]) * (i % 2 ? 3 : 1);
  return base + ((10 - (sum % 10)) % 10);
}

/* Restituisce l'ISBN a 13 cifre, oppure '' se il testo non è un ISBN valido. */
function toIsbn13(text) {
  const c = cleanIsbn(text);
  if (c.length === 13 && isValidEan13(c) && /^97[89]/.test(c)) return c;
  if (c.length === 10 && isValidIsbn10(c)) return isbn10to13(c);
  return '';
}

/* ================= 3. CATALOGHI ONLINE ================= */

async function getJson(url, ms = 9000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

const yearOf = (s) => (String(s || '').match(/\d{4}/) || [''])[0];
const httpsUrl = (u) => (u ? u.replace(/^http:/, 'https:').replace('&edge=curl', '') : '');

function fromGoogleItem(item) {
  const v = (item && item.volumeInfo) || {};
  const ids = v.industryIdentifiers || [];
  const id13 = ids.find((x) => x.type === 'ISBN_13');
  const id10 = ids.find((x) => x.type === 'ISBN_10');
  const img = v.imageLinks || {};
  return {
    isbn: id13 ? id13.identifier : id10 ? toIsbn13(id10.identifier) : '',
    title: v.title || '',
    subtitle: v.subtitle || '',
    authors: (v.authors || []).join(', '),
    publisher: v.publisher || '',
    year: yearOf(v.publishedDate),
    pages: v.pageCount ? String(v.pageCount) : '',
    cover: httpsUrl(img.medium || img.small || img.thumbnail || img.smallThumbnail),
    subjects: v.categories || [],
    description: String(v.description || '').replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]+>/g, '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim(),
    lang: v.language || '',
    seriesNum: String((v.seriesInfo && v.seriesInfo.bookDisplayNumber) || ''),
    stars: Number(v.averageRating) || 0, // voto medio dei lettori su Google Books, quando c'è
  };
}

async function lookupGoogle(isbn) {
  const data = await getJson(googleUrl('q=isbn:' + isbn));
  if (!data.items || !data.items.length) return null;
  let item = data.items[0];
  const v = item.volumeInfo || {};
  // La scheda completa del volume ha più spesso editore e pagine, e categorie molto più precise
  // (es. "Biography & Autobiography / Personal Memoirs" invece di "Fiction"): si chiede sempre.
  if (item.id) {
    try {
      const key = googleKey();
      const full = await getJson('https://www.googleapis.com/books/v1/volumes/' + encodeURIComponent(item.id) + '?country=IT' + (key ? '&key=' + encodeURIComponent(key) : ''));
      if (full && full.volumeInfo) {
        const f = full.volumeInfo;
        item = { ...item, volumeInfo: { ...v, ...f, categories: [...(v.categories || []), ...(f.categories || [])] } };
      }
    } catch (e) { /* restano i dati dell'elenco */ }
  }
  return fromGoogleItem(item);
}

async function lookupOpenLibrary(isbn) {
  const data = await getJson('https://openlibrary.org/api/books?format=json&jscmd=data&bibkeys=ISBN:' + isbn);
  const b = data['ISBN:' + isbn];
  if (!b) return null;
  return {
    isbn,
    title: b.title || '',
    subtitle: b.subtitle || '',
    authors: (b.authors || []).map((a) => a.name).join(', '),
    publisher: (b.publishers || []).map((p) => p.name).join(', '),
    year: yearOf(b.publish_date),
    pages: b.number_of_pages ? String(b.number_of_pages) : '',
    cover: (b.cover && (b.cover.medium || b.cover.large)) || '',
    subjects: (b.subjects || []).map((s) => s.name || s),
  };
}

/* Editori italiani riconoscibili dalle prime cifre dell'ISBN (dopo 978-88).
   Si usa solo se i cataloghi non indicano l'editore. */
const IT_PUBLISHERS = [
  // [prime cifre, editore, nomi e collane che i cataloghi usano per lo stesso editore]
  ['04', 'Mondadori', /mondadori|oscar/i], ['06', 'Einaudi', /einaudi/i], ['07', 'Feltrinelli', /feltrinelli/i],
  ['08', 'Zanichelli', /zanichelli/i], ['09', 'Giunti', /giunti/i], ['11', 'Garzanti', /garzanti/i],
  ['15', 'Il Mulino', /mulino/i], ['17', 'Rizzoli', /rizzoli|bur\b|biblioteca universale/i],
  ['200', 'Sperling & Kupfer', /sperling/i], ['304', 'Longanesi', /longanesi/i], ['389', 'Sellerio', /sellerio/i],
  ['420', 'Laterza', /laterza/i], ['452', 'Bompiani', /bompiani/i], ['459', 'Adelphi', /adelphi/i],
  ['541', 'Newton Compton', /newton/i], ['566', 'Piemme', /piemme/i],
];
function publisherEntry(isbn) {
  if (!/^97888/.test(isbn)) return null;
  const rest = isbn.slice(5);
  return IT_PUBLISHERS.find(([prefix]) => rest.startsWith(prefix)) || null;
}
/* L'editore indicato dall'ISBN è affidabile: le prime cifre sono assegnate all'editore.
   Se il catalogo ne indica uno diverso (capita: schede di audiolibri o dati sbagliati),
   vince quello dell'ISBN. Se il catalogo indica una collana dello stesso editore, resta quella. */
function fixPublisher(isbn, fromCatalog) {
  const entry = publisherEntry(isbn);
  if (!entry) return fromCatalog || '';
  if (fromCatalog && entry[2].test(fromCatalog)) return fromCatalog;
  return entry[1];
}

/* Uniforma il nome dell'editore: "Giunti Editore" -> "Giunti", "Editori Laterza" -> "Laterza". */
function cleanPublisher(name) {
  const cleaned = String(name || '')
    .replace(/\b(casa editrice|editore|editori|edizioni|editrice)\b/gi, ' ')
    .replace(/\b(s\.?p\.?a\.?|s\.?r\.?l\.?)(?=\s|$)/gi, ' ')
    .replace(/\s+/g, ' ').replace(/^[\s,.-]+|[\s,.-]+$/g, '');
  return cleaned || String(name || '').trim();
}

/* Guide di viaggio: non hanno un autore persona, quindi si propone il nome della collana. */
const GUIDE_BRANDS = ['Lonely Planet', 'Touring Club Italiano', 'Touring', 'Routard', 'Michelin', 'Rough Guides', 'Marco Polo', 'National Geographic', 'Baedeker', 'Dumont'];
function guideAuthor(book) {
  const text = (book.publisher + ' | ' + book.title).toLowerCase();
  const brand = GUIDE_BRANDS.find((g) => text.includes(g.toLowerCase()));
  if (brand) return brand;
  // In Italia le Lonely Planet escono con l'editore EDT.
  if (/^edt\b/i.test(book.publisher) && /travel|viagg/i.test((book.subjects || []).join(' '))) return 'Lonely Planet';
  return '';
}

/* Interroga i due cataloghi insieme e unisce i risultati:
   per ogni campo vale il primo catalogo che lo ha. */
async function lookupIsbn(isbn) {
  const results = await Promise.allSettled([lookupGoogle(isbn), lookupOpenLibrary(isbn)]);
  const found = results.filter((r) => r.status === 'fulfilled' && r.value).map((r) => r.value);
  const failed = results.every((r) => r.status === 'rejected');
  const googleDown = results[0].status === 'rejected';
  if (!found.length) return { data: null, failed, googleDown };
  const merged = { isbn, title: '', subtitle: '', authors: '', publisher: '', year: '', pages: '', cover: '', subjects: [], description: '', seriesNum: '', lang: '' };
  for (const f of found) {
    for (const k of ['title', 'subtitle', 'authors', 'publisher', 'year', 'pages', 'cover', 'seriesNum', 'lang']) if (!merged[k] && f[k]) merged[k] = f[k];
    merged.subjects.push(...(f.subjects || []));
    if (!merged.description && f.description) merged.description = f.description;
  }
  merged.publisher = cleanPublisher(fixPublisher(isbn, merged.publisher));
  // Numero del volume scritto nel titolo ("Vol. 2", "Libro 3"), se il catalogo non lo indica.
  if (!merged.seriesNum) {
    const m = (merged.title + ' ' + merged.subtitle).match(/\b(?:vol(?:ume)?\.?|libro|parte)\s*(\d{1,3})\b/i);
    if (m) merged.seriesNum = m[1];
  }
  if (!merged.authors) merged.authors = guideAuthor(merged);
  return { data: merged, failed: false };
}

async function searchByText(text) {
  const data = await getJson(googleUrl('maxResults=12&q=' + encodeURIComponent(text)));
  return (data.items || []).map(fromGoogleItem).filter((b) => b.title).map((b) => ({ ...b, publisher: cleanPublisher(b.publisher) }));
}

/* Copertina di riserva da Open Library: si prova solo se manca. */
function probeCover(isbn) {
  return new Promise((resolve) => {
    if (!isbn) return resolve('');
    const url = 'https://covers.openlibrary.org/b/isbn/' + isbn + '-M.jpg?default=false';
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth > 10 ? url : '');
    img.onerror = () => resolve('');
    img.src = url;
  });
}

/* Copertina per un libro proposto (dal Bibliotecario o da una classifica): si provano tre strade, dalla più precisa.
   1) ISBN su Open Library; 2) titolo e autore su Google Books; 3) titolo e autore su Open Library.
   Torna { cover, isbn } (l'ISBN se trovato strada facendo). */
async function findCover(title, author, isbn) {
  // Amazon scrive titoli lunghi («Titolo. Sottotitolo: edizione speciale»): per cercare basta la parte principale.
  title = String(title || '').split(/\s*[:(–—]\s*|\s+-\s+/)[0].trim() || title;
  const t = norm(title || '');
  const sameTitle = (x) => { const n = norm(x || ''); return n && t && (n.startsWith(t) || t.startsWith(n)); };
  if (isbn) { const c = await probeCover(isbn); if (c) return { cover: c, isbn }; }
  try {
    const q = 'intitle:' + JSON.stringify(title) + (author ? ' inauthor:' + JSON.stringify(firstAuthor(author)) : '');
    const data = await getJson(googleUrl('maxResults=10&q=' + encodeURIComponent(q)));
    const hits = (data.items || []).map(fromGoogleItem).filter((b) => sameTitle(b.title));
    const stars = (hits.find((b) => b.stars) || {}).stars || 0;
    const withCover = hits.find((b) => b.cover);
    if (withCover) return { cover: httpsUrl(withCover.cover), isbn: isbn || withCover.isbn || '', stars };
    for (const h of hits.slice(0, 3)) if (h.isbn) { const c = await probeCover(h.isbn); if (c) return { cover: c, isbn: isbn || h.isbn }; }
  } catch (e) { /* si prova con Open Library */ }
  try {
    const data = await getJson('https://openlibrary.org/search.json?limit=5&fields=title,cover_i,isbn&title=' + encodeURIComponent(title) + (author ? '&author=' + encodeURIComponent(firstAuthor(author)) : ''));
    const d = (data.docs || []).find((x) => x.cover_i && sameTitle(x.title));
    if (d) return { cover: 'https://covers.openlibrary.org/b/id/' + d.cover_i + '-M.jpg', isbn: isbn || ((d.isbn || []).map(toIsbn13).find(Boolean) || '') };
  } catch (e) { /* niente */ }
  return { cover: '', isbn: isbn || '' };
}

function storeLinks(book) {
  const q = encodeURIComponent(book.isbn || [book.title, book.authors].filter(Boolean).join(' '));
  if (!q) return [];
  return [
    ['Amazon', 'https://www.amazon.it/s?i=stripbooks&k=' + q],
    ['IBS', 'https://www.ibs.it/search/?ts=as&query=' + q],
    ['Feltrinelli', 'https://www.lafeltrinelli.it/search/?ts=as&query=' + q],
    ['Mondadori', 'https://www.mondadoristore.it/search?query=' + q],
  ];
}

/* ================= 4. SUGGERIMENTO DEL GENERE ================= */

/* Dalle categorie dei cataloghi (quasi sempre in inglese) ai generi della lista.
   L'ordine conta: prima i generi più specifici. */
const GENRE_RULES = [
  [/thriller|suspense/, 'Thriller'],
  [/mystery|detective|crime|giall|polizies/, 'Giallo'],
  [/historical fiction|romanzo storico/, 'Romanzo storico'],
  [/science fiction|fantascienza/, 'Fantascienza'],
  [/fantasy/, 'Fantasy'],
  [/horror/, 'Horror'],
  [/romance|love stor/, 'Romance'],
  [/juvenile|children|young adult|ragazzi|bambini|infanzia/, 'Bambini e ragazzi'],
  [/comics|graphic novel|manga|fumett/, 'Fumetti'],
  [/poetry|poesia/, 'Poesia'],
  [/biograph|memoir|biograf/, 'Biografie'],
  [/cooking|cookbook|cucina|ricette/, 'Cucina'],
  [/travel|viagg/, 'Viaggi'],
  [/psycholog|psicolog/, 'Psicologia'],
  [/self-help|personal growth|crescita personale/, 'Crescita personale'],
  [/medical|medicine|health|nursing|medicina|salute/, 'Medicina e salute'],
  [/business|econom|finance|finanza/, 'Economia'],
  [/philosoph|filosof/, 'Filosofia'],
  [/religion|spiritual|religione/, 'Religione e spiritualità'],
  [/\bhistory\b|\bstoria\b/, 'Storia'],
  [/\bscience\b|mathematic|nature|scienz/, 'Scienza'],
  [/\bart\b|photograph|architecture|music|\barte\b/, 'Arte'],
  [/classics|classici/, 'Classici'],
  [/social science|political|essays|saggi/, 'Saggistica'],
  [/fiction|narrativa|romanzo|literary/, 'Narrativa'],
];

/* Parole della trama che indicano un genere in modo esplicito.
   Si usano solo se le categorie del catalogo non dicono nulla di più preciso di "Narrativa". */
const PLOT_RULES = [
  [/\bthriller\b/, 'Thriller'],
  [/\bgiallo\b|\bnoir\b|\bpoliziesco\b/, 'Giallo'],
  [/\bmemoir\b|autobiograf|\bbiografia\b/, 'Biografie'],
  [/romanzo storico/, 'Romanzo storico'],
  [/\bfantasy\b/, 'Fantasy'],
  [/fantascienza|distopi/, 'Fantascienza'],
  [/\bhorror\b/, 'Horror'],
  [/graphic novel|\bfumetto\b/, 'Fumetti'],
  [/\bsaggio\b/, 'Saggistica'],
];

function suggestGenres(subjects, authors, description) {
  // 1. Le scelte già fatte per lo stesso autore valgono più dei cataloghi.
  const first = firstAuthor(authors).toLowerCase();
  if (first) {
    const same = state.books.filter((b) => firstAuthor(b.authors).toLowerCase() === first && b.genres && b.genres.length);
    if (same.length) {
      same.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      return { genres: same[0].genres.filter((g) => state.genres.includes(g)), source: 'author' };
    }
  }
  // 2. Altrimenti si traducono le categorie dei cataloghi.
  // Ogni categoria si valuta da sola. In una categoria di narrativa ("Fiction / Thrillers / Psychological")
  // contano solo i generi narrativi: "Psychological" lì non significa Psicologia.
  const FICTION = ['Thriller', 'Giallo', 'Romanzo storico', 'Fantascienza', 'Fantasy', 'Horror', 'Romance', 'Bambini e ragazzi', 'Fumetti', 'Classici', 'Narrativa'];
  let hits = [];
  for (const subject of subjects || []) {
    const text = String(subject).toLowerCase();
    const isFiction = /^(juvenile |young adult )?fiction\b/.test(text);
    for (const [re, genre] of GENRE_RULES) {
      if (!re.test(text) || !state.genres.includes(genre) || hits.includes(genre)) continue;
      if (isFiction && !FICTION.includes(genre)) continue;
      hits.push(genre);
    }
  }
  if (hits.length > 1) hits = hits.filter((g) => g !== 'Narrativa');
  if (!hits.length || (hits.length === 1 && hits[0] === 'Narrativa')) {
    const plot = String(description || '').toLowerCase();
    const fromPlot = PLOT_RULES.filter(([re, genre]) => re.test(plot) && state.genres.includes(genre)).map((r) => r[1]);
    if (fromPlot.length) hits = fromPlot;
  }
  return { genres: hits.slice(0, 2), source: hits.length ? 'catalog' : '' };
}

const firstAuthor = (authors) => String(authors || '').split(',')[0].trim();

/* ================= ASPETTO: tema, viste, colori ================= */

function pref(key, fallback) { try { return localStorage.getItem(key) || fallback; } catch (e) { return fallback; } }
function setPref(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* si resta sul valore in memoria */ } }

let viewKind = pref('libreria.view', 'grid');      // 'grid' copertine, 'list' lista, 'shelf' scaffale
let flatView = pref('libreria.flatView', 'grid');   // la vista a cui si torna uscendo dallo scaffale
let shelfSort = pref('libreria.shelfSort', 'room'); // 'genre', 'room', 'owner'
let gridZoom = Number(pref('libreria.zoom', '2')) || 2; // 1 copertine grandi, 2 medie, 3 piccole
// (v102) Una volta sola si parte da quattro copertine per fila; poi resta la misura scelta con due dita.
if (!pref('libreria.zoom102', '')) { gridZoom = 2; setPref('libreria.zoom', '2'); setPref('libreria.zoom102', '1'); }
let lastAddedId = '';

const VIEWS = {
  grid: ['Copertine', '<rect x="4" y="4" width="6" height="7"/><rect x="14" y="4" width="6" height="7"/><rect x="4" y="14" width="6" height="7"/><rect x="14" y="14" width="6" height="7"/>', 'Le copertine una accanto all\'altra'],
  list: ['Lista', '<path d="M4 6h16M4 12h16M4 18h16"/>', 'Un libro per riga, con tutti i dettagli'],
  shelf: ['Scaffale', '<path d="M5 4v14M9 6v12M13 4v14M17 8v10M3 20h18"/>', 'I dorsi sulle mensole, come in casa'],
};

function setZoom(z) {
  gridZoom = Math.max(1, Math.min(3, z));
  setPref('libreria.zoom', String(gridZoom));
  for (const b of document.querySelectorAll('[data-zoom]')) b.classList.toggle('on', Number(b.dataset.zoom) === gridZoom);
  renderList();
}

function applyTheme(theme) {
  const t = theme === 'day' ? 'day' : 'night';
  document.documentElement.dataset.theme = t;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = t === 'day' ? '#EADBAA' : '#1F1712';
  for (const b of document.querySelectorAll('[data-theme-set]')) b.classList.toggle('on', b.dataset.themeSet === t);
}

/* Colore di un libro: quello letto dalla copertina, altrimenti uno fisso scelto in base al titolo. */
const SPINE_COLORS = ['#7A2E2B', '#1F3A4D', '#5E7A64', '#B5533C', '#D9A441', '#C9B79C', '#3F4A6B', '#6B3F5B', '#2F5D50', '#8A6A48', '#A8763E', '#4A4038'];
function hashOf(text) { let h = 0; for (const c of String(text)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; }
function bookColor(b) { return b.color || SPINE_COLORS[hashOf(b.title || b.isbn || '') % SPINE_COLORS.length]; }
/* (v102) Un colore fisso per ogni genere: è il dorso delle copertine nella Libreria, con la legenda in alto.
   I generi creati da voi prendono un colore dal nome, sempre lo stesso; senza genere il dorso è grigio. */
const GENRE_COLORS = {
  'Narrativa': '#D98A4E', 'Giallo': '#F2CB3D', 'Thriller': '#D8433B', 'Romanzo storico': '#A67C45', 'Romance': '#EE7FA6', 'Fantasy': '#9A6BE0',
  'Fantascienza': '#35B8D6', 'Horror': '#8E1F3C', 'Classici': '#E6D3A3', 'Bambini e ragazzi': '#62C15C', 'Fumetti': '#FF7A2F', 'Poesia': '#C9A3E8',
  'Biografie': '#4F86E0', 'Saggistica': '#2FA38F', 'Storia': '#8C5A3A', 'Scienza': '#57D0C0', 'Psicologia': '#B65FB4', 'Crescita personale': '#A9CF4A',
  'Medicina e salute': '#7FC8F0', 'Filosofia': '#6A74B8', 'Religione e spiritualità': '#D9C9F2', 'Economia': '#3E7F4F', 'Arte': '#E05FC0', 'Cucina': '#F0A07A', 'Viaggi': '#2C6FB0',
};
const NO_GENRE = '#7D746A';
const GENRE_EXTRA = ['#C56B6B', '#7FB069', '#5DA9B5', '#B58BC9', '#C7A252', '#6F8FC2'];
const genreColor = (g) => (!g ? NO_GENRE : GENRE_COLORS[g] || GENRE_EXTRA[hashOf(g) % GENRE_EXTRA.length]);
function inkOn(hex) {
  const n = parseInt(hex.slice(1), 16);
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 150 ? '#1E1A14' : '#FFF8EC';
}

/* Legge il colore dominante di una copertina. Con le immagini di altri siti il browser
   può vietarlo: in quel caso restituisce '' e si usa il colore scelto dal titolo. */
function extractColor(src) {
  return new Promise((resolve) => {
    const img = new Image();
    if (!src.startsWith('data:')) img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 24; c.height = 36;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, 24, 36);
        const d = ctx.getImageData(0, 0, 24, 36).data;
        let R = 0, G = 0, B = 0, W = 0;
        for (let i = 0; i < d.length; i += 4) {
          // I pixel più colorati pesano di più di bianchi, grigi e neri.
          const w = (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2])) / 255 + 0.08;
          R += d[i] * w; G += d[i + 1] * w; B += d[i + 2] * w; W += w;
        }
        resolve('#' + [R, G, B].map((v) => Math.round(v / W).toString(16).padStart(2, '0')).join(''));
      } catch (e) { resolve(''); }
    };
    img.onerror = () => resolve('');
    img.src = src;
  });
}
const coverKey = (b) => (b.cover ? b.cover.length + ':' + b.cover.slice(-24) : '');

/* Calcola una volta sola il colore dei libri che non l'hanno ancora. */
async function refreshColors() {
  let changed = false;
  for (const b of state.books) {
    const key = coverKey(b);
    if ((b.colorFor || '') === key) continue;
    b.color = key ? await extractColor(b.cover) : '';
    b.colorFor = key;
    changed = true;
  }
  if (changed) { saveState(); renderList(); }
}

function tintBook(color) {
  for (const id of ['book', 'view']) {
    $(id).style.setProperty('--book', color);
    $(id).style.setProperty('--book-ink', inkOn(color));
  }
}

/* ================= 5. ELENCO DEI LIBRI ================= */

let filterGenre = ''; // uno o più filtri uniti da "|", al massimo uno per tipo: "owner:Elena|genre:Giallo"
const filterParts = () => (filterGenre ? filterGenre.split('|') : []);
const filterKind = (v) => (v === 'loan' ? 'loan' : v.slice(0, v.indexOf(':')));
function toggleFilter(v) {
  const parts = filterParts();
  filterGenre = (parts.includes(v) ? parts.filter((p) => p !== v) : [...parts.filter((p) => filterKind(p) !== filterKind(v)), v]).join('|');
}
let viewMode = 'home'; // 'home' = pagina iniziale, 'library' = libri posseduti, 'wish' = liste desideri, 'audio', 'discover' = Scopri
let filterList = '';
let claims = {}; // libri dei desideri prenotati da chi ha il link della lista: id libro → { name, id }
// Il nome di chi regala resta nascosto (sorpresa!) finché non si tocca «Mostra»: vale fino alla chiusura dell'app.
let claimsShown = false;
const claimRevealed = new Set();
const claimName = (id) => (claimsShown || claimRevealed.has(id) ? claims[id].name : '');

/* Copertina piccola. Senza immagine (o se non si carica) compare un segnaposto colorato con titolo e autore. */
const phInner = (b) => `<span class="ph-title">${esc(b.title || 'Senza titolo')}</span><span class="ph-rule"></span><span class="ph-author">${esc(firstAuthor(b.authors))}</span>`;
function coverHtml(book, big) {
  if (!book.cover) return phCoverHtml(book, big);
  const initial = esc((book.title || '?').trim().charAt(0).toUpperCase() || '?');
  return `<div class="cover${big ? ' big' : ''}"><img src="${esc(book.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-initial="${initial}" data-ph="${esc(phInner(book))}" data-color="${esc(bookColor(book))}"></div>`;
}
function phCoverHtml(book, big) {
  const c = bookColor(book);
  return `<div class="cover ph-cover${big ? ' big' : ''}" style="background:${c};color:${inkOn(c)}">${phInner(book)}</div>`;
}

function isIncomplete(b) {
  return !b.authors || !b.publisher || !b.pages || !b.year || !(b.genres && b.genres.length);
}

function bookRowHtml(b, attr) {
  const series = b.series ? b.series + (b.seriesNum ? ' n. ' + b.seriesNum : '') : '';
  const meta = [b.publisher, b.year, b.pages ? b.pages + ' pag.' : '', series, myRate(b) ? starsStr(myRate(b)) : '', b.list && Number(b.price) > 0 ? euro(b.price) : ''].filter(Boolean).join(' · ');
  const tags = (b.status === 'reading' ? '<span class="tag reading">In corso</span>' : b.status === 'toread' ? '<span class="tag">Da leggere</span>' : '')
    + (b.loanTo ? `<span class="tag loan">Prestato a ${esc(b.loanTo)}</span>` : '')
    + (libDue(b) ? `<span class="tag due ${libDue(b).cls}">${esc(libDue(b).label)}</span>` : isLib(b) ? `<span class="tag">${b.restituitoIl ? 'Restituito il ' + esc(shortDate(b.restituitoIl)) : 'Biblioteca'}</span>` : '')
    + (b.list ? `<span class="tag wish">${esc(b.list)}</span>` : '')
    + (b.list && claims[b.id] ? `<span class="tag claim">🎁 ${claimName(b.id) ? 'Lo prende ' + esc(claimName(b.id)) : 'Già preso'}</span>` : '')
    + ownersOf(b).map((o) => `<span class="tag">${esc(o)}</span>`).join('')
    + (b.genres || []).map((g) => `<span class="tag">${esc(g)}</span>`).join('');
  return `<button class="book" ${attr}>
    ${coverHtml(b)}
    <span class="book-info">
      <span class="book-title">${esc(b.title || 'Senza titolo')}</span>
      ${b.authors ? `<span class="book-author">${esc(b.authors)}</span>` : ''}
      ${meta ? `<span class="book-meta">${esc(meta)}</span>` : ''}
      ${tags ? `<span class="book-tags">${tags}</span>` : ''}
      ${b.id && isOwned(b) && isIncomplete(b) ? '<span class="missing-dot">Dati da completare</span>' : ''}
    </span>
  </button>`;
}

function withGaps(books) {
  const nums = books.map(seriesNumOf).filter(Boolean);
  if (nums.length < 2) return books;
  const max = Math.max(...nums), have = new Set(nums), out = [];
  let i = 0;
  const sorted = [...books];
  for (let n = 1; n <= max; n++) {
    while (i < sorted.length && (seriesNumOf(sorted[i]) || 999) <= n) out.push(sorted[i++]);
    if (!have.has(n)) out.push({ ghost: true, num: n });
  }
  return out.concat(sorted.slice(i));
}

function gridCellHtml(b) {
  if (b.ghost) return `<div class="cell ghost-cell" aria-label="Manca il numero ${b.num}"><span class="cell-cover"><span class="ghost-num">${b.num}</span><span class="ghost-txt">Manca</span></span></div>`;
  if (b.more) return `<button class="cell more-cell" data-more="${esc(b.more)}"><span class="cell-cover"><span class="ghost-num">+${b.count}</span><span class="ghost-txt">Vedi tutti</span></span></button>`;
  const color = bookColor(b);
  const initial = esc((b.title || '?').trim().charAt(0).toUpperCase() || '?');
  const inner = b.cover
    ? `<img src="${esc(b.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-initial="${initial}">`
    : `<span class="ph-title">${esc(b.title || 'Senza titolo')}</span><span class="ph-rule"></span><span class="ph-author">${esc(firstAuthor(b.authors))}</span>`;
  return `<button class="cell${b.id === lastAddedId ? ' new' : ''}${selecting && selected.has(b.id) ? ' sel' : ''}" data-id="${esc(b.id)}">
    <span class="cell-cover" style="background:${color};color:${inkOn(color)};--g:${genreColor((b.genres || [])[0])}">${inner}${b.status === 'reading' ? '<span class="badge now-badge">In corso</span>' : ''}${b.loanTo ? '<span class="badge loan-badge">In prestito</span>' : ''}${libDue(b) ? `<span class="badge due-badge ${libDue(b).cls}">${libDue(b).n < 0 ? 'Scaduto' : esc(libDue(b).label)}</span>` : ''}${b.list && claims[b.id] ? `<span class="badge claim-badge">🎁 ${esc(claimName(b.id) || 'Preso')}</span>` : ''}${myRate(b) > 0 ? ratingBadge(myRate(b)) : ''}${mediaBadges(b) ? `<span class="media-badges">${mediaBadges(b)}</span>` : ''}</span>
    <span class="cell-title">${esc(b.title || 'Senza titolo')}</span>
    ${b.list && Number(b.price) > 0 ? `<span class="cell-price">${euro(b.price)}</span>` : ''}
  </button>`;
}

function spineHtml(b) {
  const color = bookColor(b);
  const width = Math.max(26, Math.min(64, 18 + Math.round((Number(b.pages) || 200) / 9)));
  const height = 172 + (hashOf(b.title || '') % 44);
  return `<button class="spine" data-id="${esc(b.id)}" aria-label="${esc(b.title || 'Senza titolo')}" style="width:${width}px;height:${height}px;background:${color};color:${inkOn(color)}"><span>${esc(b.title || 'Senza titolo')}</span></button>`;
}

/* Scaffale: una mensola per genere, per stanza o per persona. Nei desideri, una per lista. */
function groupBooks(books, by) {
  const empty = by === 'owner' ? 'Di casa' : 'Senza genere';
  const groups = new Map();
  for (const b of books) {
    const keys = by === 'owner' ? (ownersOf(b).length ? ownersOf(b) : [empty]) : [(b.genres || [])[0] || empty];
    for (const k of keys) groups.set(k, [...(groups.get(k) || []), b]);
  }
  // Dal gruppo con più titoli a quello con meno; i gruppi vuoti non esistono proprio.
  return [...groups].sort((a, b) => (a[0] === empty) - (b[0] === empty) || b[1].length - a[1].length || a[0].localeCompare(b[0], 'it'));
}

/* Le mensole dello Scaffale: per stanza, genere o persona. Le usa anche «Tutti i libri» in home. */
function shelfGroups(books, mode, wish) {
  const empty = wish ? '' : mode === 'room' ? 'Senza posto' : mode === 'owner' ? 'Di casa' : 'Senza genere';
  const keysOf = (b) => {
    if (wish) return [b.list];
    if (mode === 'room') return [b.shelf ? b.shelf + (b.shelfRow ? ' · ripiano ' + b.shelfRow : '') : empty];
    if (mode === 'owner') return ownersOf(b).length ? ownersOf(b) : [empty];
    return [(b.genres || [])[0] || empty];
  };
  const groups = new Map();
  for (const b of books) for (const k of keysOf(b)) groups.set(k, [...(groups.get(k) || []), b]);
  // Prima le mensole con più libri. I ripiani dello stesso mobile restano vicini, in ordine;
  // la mensola dei libri senza genere, posto o proprietario va sempre in fondo.
  const base = (label) => label.split(' · ripiano ')[0];
  const total = {};
  for (const [label, items] of groups) total[base(label)] = (total[base(label)] || 0) + items.length;
  const labels = [...groups.keys()].sort((a, b) => (a === empty) - (b === empty)
    || total[base(b)] - total[base(a)]
    || base(a).localeCompare(base(b), 'it')
    || a.localeCompare(b, 'it', { numeric: true }));
  return labels.map((label) => [label, groups.get(label), label === empty]);
}

function shelvesHtml(books, wish, forced) {
  const groups = new Map(shelfGroups(books, forced || shelfSort, wish).map(([l, items]) => [l, items]));
  const labels = [...groups.keys()];
  return labels.map((label) => `<section>
    <h3 class="shelf-label">${esc(label)} · ${groups.get(label).length}</h3>
    <div class="shelf-unit">
      <div class="shelf-row">${groups.get(label).map(spineHtml).join('')}</div>
      <div class="plank"></div>
    </div>
  </section>`).join('');
}

let filterGroups = [];

function renderFilterSheet() {
  const q = $('filter-q').value.trim().toLowerCase();
  const html = filterGroups.map(([title, items]) => {
    const shown = items.filter(([, label]) => !q || label.toLowerCase().includes(q));
    if (!shown.length) return '';
    return `<p class="view-label">${title}</p><div class="chips">${shown.map(([v, label, n]) =>
      `<button class="chip${filterParts().includes(v) ? ' on' : ''}" data-filter="${esc(v)}" aria-pressed="${filterParts().includes(v)}">${esc(label)} <small>${n}</small></button>`).join('')}</div>`;
  }).join('');
  $('filter-body').innerHTML = html || '<p class="hint">Nessuna voce con questo nome.</p>';
  $('filter-clear').hidden = !filterGenre;
  const n = state.books.filter((b) => inPool(b) && matchesFilter(b)).length;
  $('filter-done').textContent = filterGenre ? (n === 1 ? 'Vedi 1 libro' : 'Vedi ' + n + ' libri') : 'Vedi tutti i libri';
}

/* Suggerimento di disposizione: solo gruppi che stanno bene insieme, in ordine di precedenza.
   Regole scelte dalla famiglia: i libri di Tommaso in un posto loro; i ricettari in cucina;
   i "da leggere" a portata di mano; serie numerate e guide di viaggio sempre unite;
   per tutto il resto vince il genere e, dentro il genere, le collane stanno vicine. */
function arrangeGroups() {
  const rest = new Set(state.books.filter((b) => hasPaper(b) && !isLib(b)));
  const groups = [];
  const text = (v) => String(v || '');
  const cmp = (...keys) => (a, b) => { for (const k of keys) { const r = text(a[k]).localeCompare(text(b[k]), 'it', { numeric: true, sensitivity: 'base' }); if (r) return r; } return 0; };
  const take = (title, hint, test, sort) => {
    const items = [...rest].filter(test);
    if (!items.length) return;
    items.forEach((b) => rest.delete(b));
    groups.push({ title, hint: typeof hint === 'function' ? hint(items) : hint, items: items.sort(sort) });
  };
  take('Libri di Tommaso', 'Un posto tutto loro, in basso, alla sua altezza.', (b) => ownersOf(b).length === 1 && ownersOf(b)[0] === 'Tommaso', cmp('title'));
  take('Ricettari', 'Restano in cucina.', (b) => (b.genres || []).includes('Cucina'), cmp('authors', 'title'));
  take('Da leggere', 'A portata di mano, dove li vedete ogni giorno.', (b) => b.status === 'toread', cmp('authors', 'title'));
  for (const name of [...new Set([...rest].map((b) => b.series).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'it'))) {
    take('Serie: ' + name, 'In fila per numero. Lasciate un po\' di spazio accanto per i prossimi volumi.', (b) => b.series === name, cmp('seriesNum', 'title'));
  }
  // Il tema taglia i generi: tutto il Giappone insieme, che sia narrativa, giallo o saggio.
  for (const name of [...new Set([...rest].map((b) => b.theme).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'it'))) {
    take('Tema: ' + name, 'Tutti insieme, anche se di generi diversi. Dentro il tema, per genere e autore.', (b) => b.theme === name, (a, b) => text((a.genres || [])[0]).localeCompare(text((b.genres || [])[0]), 'it') || cmp('authors', 'title')(a, b));
  }
  take('Guide di viaggio', 'Tutte in fila: i dorsi uguali fanno arredamento.',
    (b) => (b.genres || []).includes('Viaggi') || GUIDE_BRANDS.some((g) => text(b.authors).toLowerCase().includes(g.toLowerCase())), cmp('authors', 'title'));
  // Dentro un genere si ordina per editore, così le collane (Adelphi, Einaudi…) finiscono vicine.
  const collane = (items) => {
    const count = {};
    for (const b of items) if (b.publisher) count[b.publisher] = (count[b.publisher] || 0) + 1;
    const near = Object.entries(count).filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).map(([p, n]) => n + ' ' + p);
    return near.length ? 'Vicini tra loro: ' + near.join(', ') + '.' : 'Ordinati per editore e autore.';
  };
  for (const g of state.genres) take(g, collane, (b) => (b.genres || [])[0] === g, cmp('publisher', 'authors', 'title'));
  take('Senza genere', 'Assegnate un genere per sistemarli meglio.', () => true, cmp('publisher', 'authors', 'title'));
  return groups;
}

function renderArrange() {
  const groups = arrangeGroups();
  const paper = state.books.filter((b) => hasPaper(b) && !isLib(b));
  const metres = paper.reduce((sum, b) => sum + spineMm(b), 0) / 1000;
  const guessed = paper.filter((b) => !(Number(b.pages) > 0)).length;
  $('arrange-metres').textContent = paper.length
    ? 'I ' + paper.length + ' libri di carta occupano circa ' + (metres < 1 ? Math.round(metres * 100) + ' centimetri' : metres.toFixed(1).replace('.', ',') + ' metri') + ' di mensola (stima dalle pagine'
      + (guessed ? '; per ' + guessed + ' senza pagine ho contato un libro medio' : '') + ').'
    : '';
  $('arrange-body').innerHTML = groups.map((g) => `<section class="arr">
    <h3>${esc(g.title)}<small>${g.items.length === 1 ? '1 libro' : g.items.length + ' libri'}</small></h3>
    <p class="hint">${esc(g.hint)}</p>
    <div class="shelf-unit"><div class="shelf-row">${g.items.map(spineHtml).join('')}</div><div class="plank"></div></div>
    <details><summary>Elenco in ordine</summary><ol>${g.items.map((b) => `<li>${esc(b.title || 'Senza titolo')}${b.seriesNum ? ' (n. ' + esc(b.seriesNum) + ')' : ''}${b.authors ? ' · ' + esc(firstAuthor(b.authors)) : ''}</li>`).join('')}</ol></details>
  </section>`).join('') || '<p class="hint">Aggiungete qualche libro per vedere i suggerimenti.</p>';
}

/* Pagine speciali raggiunte da un tocco: tutti i libri di un autore, i volumi di una serie, i libri da sistemare. */
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const authorsOf = (b) => String(b.authors || '').split(/\s*,\s*/).filter(Boolean);
const seriesNumOf = (b) => Number(b.seriesNum) || Number((String(b.subtitle || '').match(/\b(?:vol(?:ume)?|n|numero|tomo|libro)\.?\s*(\d+)/i) || [])[1]) || 0;
/* (v94) Filtri per i post di Elena. */
// (v105) A ciascuno solo i libri che ha letto e non ha ancora votato; se non si sa chi l'ha letto, finché nessuno lo vota.
function toRate(b) {
  if (!canRead(b) || !(b.status === 'read' || readsOf(b).some((r) => r.end))) return false;
  const me = meNow();
  if (!me) return b.status === 'read' && !Object.keys(votesOf(b)).length;
  if (voteOf(b, me) || voteOf(b, '')) return false; // già votato, o voto da assegnare dalla scheda
  return isReadBy(b, me) || (b.status === 'read' && !readsOf(b).some((r) => r.end && r.who) && !ownersOf(b).some((o) => raters().includes(o)) && !Object.keys(votesOf(b)).length);
}
const POSTF = {
  rate: ['Da valutare', toRate],
  ready: ['Pronti per il post', (b) => Boolean(b.prontoPost) && !b.pubblicato],
  done: ['Pubblicati su Instagram', (b) => Boolean(b.pubblicato)],
};
// Con un filtro «Per i post» acceso si vedono anche i libri della biblioteca: per i post valgono come gli altri.
const postFilterOn = () => filterParts().some((p) => p.startsWith('post:'));
const inPool = (b) => (postFilterOn() ? canRead(b) : isOwned(b));
const TODO = {
  owner: ['Senza persona', (b) => !ownersOf(b).length],
  genre: ['Senza genere', (b) => !(b.genres || []).length],
  rating: ['Letti senza voto', (b) => toRate(b)],
  place: ['Senza mobile', (b) => hasPaper(b) && !b.shelf],
  series: ['Serie da completare', (b) => seriesSuggestions().has(b.id)],
  dup: ['Possibili doppioni', (b) => duplicateIds().has(b.id)],
};
/* Libri con lo stesso titolo (accenti a parte) e un numero di volume, ma senza serie impostata: si propone la serie. */
function seriesSuggestions() {
  const groups = new Map();
  for (const b of state.books.filter(isOwned)) {
    const k = norm(b.title);
    if (!k) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(b);
  }
  const out = new Map();
  for (const items of groups.values()) {
    if (items.length < 2 || !items.some((b) => !b.series || !b.seriesNum)) continue;
    const name = items.find((b) => b.series)?.series || items[0].title;
    for (const b of items) if (!b.series || !b.seriesNum) out.set(b.id, { series: name, num: seriesNumOf(b) });
  }
  return out;
}
/* Stesso ISBN, oppure stesso titolo, sottotitolo e autore: probabilmente lo stesso libro inserito due volte. */
function duplicateIds() {
  const seen = new Map(), dup = new Set();
  for (const b of state.books.filter(isOwned)) {
    if (b.forse && state.books.some((x) => x.id === b.forse)) { dup.add(b.id); dup.add(b.forse); } // da decidere: altra edizione o lo stesso?
    for (const k of [b.isbn ? 'i' + b.isbn : '', 't' + norm(b.title) + '|' + norm(b.subtitle) + '|' + norm(b.authors)]) {
      if (!k || k === 't||') continue;
      const L = seen.get(k) || [];
      // (v107) Le edizioni collegate e quelle con ISBN diverso non sono doppioni.
      for (const o of L) if (edKey(o) !== edKey(b) && !volClash(o, b) && !(o.isbn && b.isbn && o.isbn !== b.isbn)) { dup.add(b.id); dup.add(o.id); }
      seen.set(k, [...L, b]);
    }
  }
  return dup;
}
const specialLabel = (f) => (f.startsWith('author:') ? 'Libri di ' + f.slice(7) : f.startsWith('series:') ? 'Serie: ' + f.slice(7) : f.startsWith('todo:') ? (TODO[f.slice(5)] || ['Da sistemare'])[0] : f);

function matchesOne(b, f) {
  if (f === 'loan') return Boolean(b.loanTo);
  if (f.startsWith('post:')) return POSTF[f.slice(5)] ? POSTF[f.slice(5)][1](b) : false;
  if (f.startsWith('author:')) return authorsOf(b).includes(f.slice(7));
  if (f.startsWith('series:')) return (b.series || '') === f.slice(7);
  if (f.startsWith('todo:')) return TODO[f.slice(5)] ? TODO[f.slice(5)][1](b) : false;
  if (f.startsWith('media:')) return mediaOf(b).includes(f.slice(6));
  if (f.startsWith('theme:')) return (b.theme || '') === f.slice(6);
  if (f.startsWith('owner:')) return ownersOf(b).includes(f.slice(6));
  if (f.startsWith('status:')) return (b.status || '') === f.slice(7);
  if (f.startsWith('place:')) return b.shelf === f.slice(6);
  return (b.genres || []).includes(f.slice(6));
}
function matchesFilter(b) { return filterParts().every((f) => matchesOne(b, f)); }

/* Quante copertine stanno in una riga, con la grandezza scelta: serve a mettere ogni riga sulla sua mensola. */
/* Selezione di più libri: si accende con «Seleziona», si toccano le copertine, poi «Modifica». */
let selecting = false;
let selected = new Set();
function setSelecting(on) {
  selecting = on;
  selected = new Set();
  document.body.classList.toggle('selecting', on);
  renderSelectBar();
  renderList();
}
function renderSelectBar() {
  $('select-bar').hidden = !selecting;
  $('select-count').textContent = selected.size === 1 ? '1 selezionato' : selected.size + ' selezionati';
  $('select-edit').disabled = !selected.size;
  $('btn-select').classList.toggle('on', selecting);
}
const selectedBooks = () => state.books.filter((b) => selected.has(b.id));
function renderBulk() {
  const books = selectedBooks();
  const all = (test) => books.length > 0 && books.every(test);
  $('bulk-title').textContent = books.length === 1 ? 'Modifica 1 libro' : 'Modifica ' + books.length + ' libri';
  $('bulk-owners').innerHTML = state.owners.map((o) => `<button type="button" class="chip${all((b) => ownersOf(b).includes(o)) ? ' on' : ''}" data-owner="${esc(o)}">${esc(o)}</button>`).join('');
  $('bulk-places').innerHTML = state.places.length ? state.places.map((p) => `<button type="button" class="chip${all((b) => b.shelf === p) ? ' on' : ''}" data-place="${esc(p)}">${esc(p)}</button>`).join('') : '<p class="hint">Nessun mobile: si creano dalle Impostazioni.</p>';
  $('bulk-status').innerHTML = Object.keys(STATUS).map((k) => `<button type="button" data-status="${k}" class="${all((b) => b.status === k) ? 'on' : ''}">${STATUS[k]}</button>`).join('');
  $('bulk-genres').innerHTML = state.genres.map((g) => `<button type="button" class="chip${all((b) => (b.genres || []).includes(g)) ? ' on' : ''}" data-genre="${esc(g)}">${esc(g)}</button>`).join('');
  $('theme-options-bulk').innerHTML = [...new Set(state.books.map((b) => b.theme).filter(Boolean))].map((t) => `<option value="${esc(t)}">`).join('');
  $('series-options-bulk').innerHTML = [...new Set(state.books.map((b) => b.series).filter(Boolean))].map((t) => `<option value="${esc(t)}">`).join('');
}
function bulkApply(change) {
  for (const b of selectedBooks()) { change(b); b.updatedAt = Date.now(); }
  saveState();
  renderBulk();
  renderList();
}

function gridCols() {
  const list = $('list');
  const cs = getComputedStyle(list);
  const w = list.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 12 - (azOn ? AZ_ROOM : 0);
  const land = matchMedia('(orientation: landscape) and (max-height: 520px)').matches;
  const min = [land ? 96 : 98, land ? 74 : 65, 56][gridZoom - 1];
  const gap = [14, 12, 10][gridZoom - 1];
  return Math.max(2, Math.floor((w + gap) / (min + gap)));
}

function shelfRowsHtml(books) {
  const cols = gridCols();
  let html = '';
  for (let i = 0; i < books.length; i += cols) {
    html += `<div class="shelf-line"><div class="shelf-books" style="grid-template-columns:repeat(${cols},minmax(0,1fr))">${books.slice(i, i + cols).map(gridCellHtml).join('')}</div><div class="plank"></div></div>`;
  }
  return html;
}

/* In cima alla libreria, senza filtri: file da scorrere di lato con i libri del momento. */
/* Le sezioni in cima alla libreria, uguali nelle copertine e nella lista:
   Sul comodino (i libri in corso, sempre presente) e Da leggere (solo se ce ne sono). */
function homeSections(owned) {
  const byAdded = (a, b) => (b.addedAt || 0) - (a.addedAt || 0);
  // Con un filtro attivo le sezioni vuote spariscono; senza filtri «Sul comodino» resta sempre, come invito.
  return [
    ['Sul comodino', owned.filter((b) => b.status === 'reading').sort(byAdded), filterGenre ? '' : 'Nessun libro in corso. Apri un libro e tocca «In corso»: lo troverai qui.'],
    ['Da leggere', owned.filter((b) => b.status === 'toread').sort(byAdded), ''],
  ].filter(([, items, empty]) => items.length || empty);
}
/* «Tutti i libri» diviso come lo Scaffale (stanza, genere o persona), con la scelta a destra del titolo.
   Se il filtro attivo è già su quel criterio (es. una persona e «Persona»), si divide per il criterio successivo. */
let homeOrder = null;
let homeSplit = pref('libreria.homeSplit', ''); // '' = tutti insieme, come prima; altrimenti 'room', 'genre' o 'owner'
/* (v102) Indice delle lettere a destra: porta all'autore (o al titolo) che inizia così, dentro il gruppo che si sta guardando.
   Se i libri sono in ordine di arrivo, il primo tocco li mette per autore. */
const AZ_ROOM = 20, AZ_MIN = 30;
let azOn = false;
function surnameOf(b) {
  const w = firstAuthor(b.authors).split(/\s+/).filter(Boolean);
  if (w.length < 2) return w[0] || '';
  let i = w.length - 1;
  while (i > 1 && /^(de|di|da|del|della|dello|dei|degli|la|le|lo|van|von|der|den|ter|mc|mac|st\.?|san)$/i.test(w[i - 1])) i--;
  return w.slice(i).join(' ');
}
const letterOf = (b) => { const c = norm($('sort').value === 'title' ? b.title : surnameOf(b)).charAt(0).toUpperCase(); return /[A-Z]/.test(c) ? c : '#'; };
function azHtml(books) {
  const have = new Set(books.map(letterOf));
  return `<nav class="az" aria-label="Vai alla lettera">${[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ#'].filter((l) => have.has(l)).map((l) => `<button type="button" data-az="${l}" aria-label="Lettera ${l === '#' ? 'altro' : l}">${l}</button>`).join('')}</nav>`;
}
const topGap = () => { const p = document.querySelector('.all-wrap .group-label'); return (p ? p.offsetHeight + (parseFloat(getComputedStyle(p).top) || 0) : 0) + 14; };
function azJump(l) {
  const secs = () => [...document.querySelectorAll('.all-wrap .home-group')];
  const line = topGap() + 30;
  const at = secs().filter((x) => x.getBoundingClientRect().top <= line).pop();
  const name = at ? at.dataset.g : null;
  if (!['author', 'title'].includes($('sort').value)) { $('sort').value = 'author'; renderList(); toast('Libri messi in ordine di autore', 'Ultimi aggiunti', () => { $('sort').value = 'recent'; renderList(); }); }
  const box = secs().find((x) => x.dataset.g === name) || secs()[0] || document.querySelector('.all-wrap');
  if (!box) return;
  const rank = (x) => (x === '#' ? 99 : x.charCodeAt(0));
  const byId = new Map(state.books.map((b) => [b.id, b]));
  const cells = [...box.querySelectorAll('[data-id]')].map((c) => [c, byId.get(c.dataset.id)]).filter(([, b]) => b);
  // La lettera che manca in questo gruppo porta alla prima che viene dopo.
  const hit = cells.find(([, b]) => letterOf(b) === l) || cells.find(([, b]) => rank(letterOf(b)) > rank(l)) || cells[cells.length - 1];
  if (hit) window.scrollTo({ top: Math.max(0, hit[0].getBoundingClientRect().top + window.scrollY - topGap()), behavior: 'instant' });
}
function genreLegendHtml(books) {
  const n = new Map();
  for (const b of books) { const g = (b.genres || [])[0] || ''; n.set(g, (n.get(g) || 0) + 1); }
  if (n.size < 2) return '';
  const list = [...n].sort((a, b) => (a[0] === '') - (b[0] === '') || b[1] - a[1]);
  return `<div class="g-legend" aria-label="Colori dei generi">${list.map(([g, c]) => `<button type="button" data-legend="${esc(g)}"><i style="background:${genreColor(g)}"></i>${esc(g || 'Senza genere')}<small>${c}</small></button>`).join('')}</div>`;
}
function homeGroupsHtml(books, asGrid) {
  azOn = asGrid && books.length >= AZ_MIN;
  const kinds = filterParts().map(filterKind);
  const mode = homeSplit ? [homeSplit, 'room', 'genre', 'owner'].find((m) => !kinds.includes(m === 'room' ? 'place' : m)) || 'genre' : '';
  const groups = mode ? shelfGroups(books, mode, false) : [];
  const only = !mode || (groups.length === 1 && groups[0][2]); // tutti insieme, o tutti senza posto/genere/persona
  const seen = new Set();
  homeOrder = mode ? groups.flatMap(([, items]) => items).filter((b) => !seen.has(b.id) && seen.add(b.id)) : null;
  const sw = ['room', 'genre', 'owner'].map((m) => `<button data-hsort="${m}" class="${m === mode ? 'on' : ''}" aria-pressed="${m === mode}">${{ room: 'Stanza', genre: 'Genere', owner: 'Persona' }[m]}</button>`).join('');
  // «Tutti i libri» si tocca per tornare a vederli tutti insieme; le tre scelte a destra li dividono.
  const head = `<div class="all-head"><h3 class="rail-label all-label"><button class="all-btn${mode ? '' : ' on'}" data-hsort="" aria-pressed="${!mode}">${filterGenre ? 'Tutti' : 'Tutti i libri'}<small>${books.length}</small></button></h3><div class="hsort" role="group" aria-label="Dividi per">${sw}</div></div>${asGrid ? `<div class="sort-row"><label>Ordine <select data-sort-pick aria-label="Ordina i libri">${[...$('sort').options].map((o) => `<option value="${o.value}"${o.value === $('sort').value ? ' selected' : ''}>${esc(o.textContent)}</option>`).join('')}</select></label></div>${genreLegendHtml(books)}` : ''}`;
  const wrap = (html) => (asGrid ? `<div class="all-wrap${azOn ? ' has-az' : ''}">${html}</div>${azOn ? azHtml(books) : ''}` : html);
  const body = (items) => (asGrid ? shelfRowsHtml(items) : items.map((b) => bookRowHtml(b, `data-id="${esc(b.id)}"`)).join(''));
  if (only) return head + (asGrid ? wrap(body(books)) : `<section class="home-group">${body(books)}</section>`);
  return head + wrap(groups.map(([label, items]) => `<section class="home-group" data-g="${esc(label)}"><p class="group-label">${mode === 'genre' ? `<i style="background:${genreColor(state.genres.includes(label) ? label : '')}"></i>` : ''}${esc(label)}<small>${items.length}</small></p>${body(items)}</section>`).join(''));
}
const ALL_LABEL = '';
const DICE = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3.5"/><circle cx="9" cy="9" r="1.3"/><circle cx="15" cy="15" r="1.3"/><circle cx="15" cy="9" r="1.3"/><circle cx="9" cy="15" r="1.3"/></svg>';
const railHead = (title, items) => `<div class="rail-head"><h3 class="rail-label">${title}${items.length ? `<small>${items.length}</small>` : ''}</h3>${title === 'Da leggere' && items.length > 1 ? `<button class="chip pick-btn" data-pick>${DICE}Cosa leggo stasera?</button>` : ''}</div>`;
const RAIL_MAX = 8;
function railsHtml(owned) {
  return homeSections(owned).map(([title, items, empty]) => `<section class="rail-sec">
    ${railHead(title, items)}
    ${items.length ? `<div class="rail" style="--rail-w:${[0, 98, 74, 58][gridZoom]}px">${(items.length > RAIL_MAX ? [...items.slice(0, RAIL_MAX), { more: title === 'Da leggere' ? 'status:toread' : 'status:reading', count: items.length - RAIL_MAX }] : items).map(gridCellHtml).join('')}</div>` : `<p class="rail-empty">${empty}</p>`}
    <div class="plank"></div>
  </section>`).join('') + ALL_LABEL;
}
function listSectionsHtml(owned) {
  return homeSections(owned).map(([title, items, empty]) => `<section class="list-sec">
    ${railHead(title, items)}
    ${items.length ? items.slice(0, 5).map((b) => bookRowHtml(b, `data-id="${esc(b.id)}"`)).join('') + (items.length > 5 ? `<button class="link-btn more-row" data-more="${title === 'Da leggere' ? 'status:toread' : 'status:reading'}">Vedi tutti i ${items.length} →</button>` : '') : `<p class="rail-empty">${empty}</p>`}
  </section>`).join('') + ALL_LABEL;
}

/* «Da scoprire», in cima ai Desideri: i più venduti e i libri simili ai vostri.
   Li preparerà ogni settimana la parte online (Claude con la ricerca web) e li salverà qui:
   { updatedAt, bestsellers: [{ title, authors, isbn, cover, reason }], similar: [...] }.
   Finché non ci sono, la sezione mostra cosa arriverà. */
const DISCOVER_KEY = 'libreria.discover';
let discoverItems = [];
function loadDiscover() {
  try { const d = JSON.parse(localStorage.getItem(DISCOVER_KEY) || 'null'); return d && typeof d === 'object' ? d : null; } catch (e) { return null; }
}
/* Una volta a settimana (per tutta la famiglia, la prima apertura dopo 7 giorni su qualsiasi telefono) il Bibliotecario
   prepara le proposte; il risultato passa agli altri telefoni con la libreria online. */
let discoverBusy = false;
async function maybeRefreshDiscover(force) {
  if (discoverBusy || typeof askClaude !== 'function' || !cloudReady() || !navigator.onLine) return;
  const d = loadDiscover();
  if (!force && d && Date.now() - (d.updatedAt || 0) < 7 * 864e5) return;
  // Dopo un errore si riprova al massimo una volta ogni 6 ore.
  const tried = Number(localStorage.getItem('libreria.discover.tried') || 0);
  if (!force && Date.now() - tried < 6 * 3600e3) return;
  localStorage.setItem('libreria.discover.tried', String(Date.now()));
  discoverBusy = true;
  if (['wish', 'home', 'discover'].includes(viewMode)) renderList();
  const owned = state.books;
  const topVote = (b) => Math.max(0, ...Object.values(votesOf(b))); // consigli per tutta la famiglia: conta il voto più alto
  const loved = owned.filter((b) => topVote(b) >= 4).sort((a, b) => topVote(b) - topVote(a) || (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 30);
  const count = (arr) => { const c = {}; arr.forEach((x) => { if (x) c[x] = (c[x] || 0) + 1; }); return Object.entries(c).sort((a, b) => b[1] - a[1]).map((x) => x[0]); };
  const r = await askClaude({
    azione: 'scopri',
    preferiti: loved.map((b) => ({ titolo: b.title, autore: firstAuthor(b.authors), voto: topVote(b) })),
    generi: count(owned.flatMap((b) => b.genres || [])).slice(0, 10),
    temi: count(owned.map((b) => b.theme)).slice(0, 10),
    avete: owned.map((b) => b.title).filter(Boolean),
  });
  if (!r || !r.ok) { discoverBusy = false; if (['wish', 'home', 'discover'].includes(viewMode)) renderList(); return; }
  // Le copertine già trovate le volte prima si tengono (stesso titolo): non spariscono a ogni aggiornamento.
  const known = {};
  for (const it of [...((d && d.bestsellers) || []), ...((d && d.amazon) || []), ...((d && d.similar) || [])]) if (it.cover) known[normTitle(it.title)] = it;
  // Copertine date dalle classifiche stesse: Feltrinelli (sempre) e Amazon (quando il Bibliotecario le vede).
  const amazonImg = (u) => (/^https:\/\/(m\.media-amazon\.com|images-[a-z]+\.ssl-images-amazon\.com|www\.lafeltrinelli\.it\/images)\//.test(String(u || '')) ? u : '');
  // Frasi sempre uguali: «3° in classifica» per i più venduti, «Simile a «…»» per i simili.
  const conv = (x, reason) => {
    const old = known[normTitle(x.titolo)];
    return { title: x.titolo, authors: x.autore || '', isbn: x.isbn || (old && old.isbn) || '', publisher: x.editore || '', cover: amazonImg(x.copertina) || (old && old.cover) || '', reason, stars: Number(x.voto) || (old && old.stars) || 0 };
  };
  const best = (r.bestseller || []).slice().sort((a, b) => (a.posizione || 99) - (b.posizione || 99));
  const out = { updatedAt: Date.now(), source: [r.fonte, r.settimana].filter(Boolean).join(' · '),
    bestsellers: best.map((x, i) => ({ ...conv(x, (x.posizione || i + 1) + '° in classifica'), rank: x.posizione || i + 1 })),
    amazon: [], // una classifica sola (Feltrinelli); per ogni libro, nella scheda, i link a tutti i negozi
    similar: (r.simili || []).map((x) => conv(x, x.simile_a ? 'Simile a «' + x.simile_a + '»' : '')) };
  // Se una classifica questa volta non si trova (o arriva a metà), resta quella di prima invece di sparire.
  if (d && out.bestsellers.length < 5 && (d.bestsellers || []).length >= out.bestsellers.length) { out.bestsellers = d.bestsellers; out.source = d.source || ''; }
  const save = () => { try { localStorage.setItem(DISCOVER_KEY, JSON.stringify(out)); } catch (e) { /* niente */ } };
  // Copertine (e ISBN mancanti) dai cataloghi prima di mostrare le proposte nuove: niente copertine che vanno e vengono.
  await Promise.all([...out.bestsellers, ...out.amazon, ...out.similar].map(async (it) => {
    if (it.cover) return;
    try { const f = await findCover(it.title, it.authors, it.isbn); it.cover = f.cover; it.isbn = f.isbn; if (!it.stars && f.stars) it.stars = f.stars; } catch (e) { /* resta il segnaposto */ }
  }));
  out.updatedAt = Date.now();
  discoverBusy = false;
  save();
  if (['wish', 'home', 'discover'].includes(viewMode)) renderList();
  if (typeof scheduleSync === 'function') scheduleSync(500);
}
const normTitle = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9à-ù]+/g, ' ').trim();
function haveIt(item) {
  return state.books.find((b) => (item.isbn && b.isbn === item.isbn) || (normTitle(b.title) && normTitle(b.title) === normTitle(item.title)));
}
/* ---------- Pagina autore: gli altri suoi libri, dai cataloghi ----------
   Si cercano su Google Books (edizioni italiane prima) e si tolgono quelli che avete già. */
const authorMore = {}; // nome → { loading } oppure { items, lang }
const LANG_NAMES = { it: 'italiano', en: 'inglese', fr: 'francese', de: 'tedesco', es: 'spagnolo', ja: 'giapponese', pt: 'portoghese' };
/* Numero di volume e nome della saga dal titolo: «Pokémon. La grande avventura 5», «… Vol. 11», «#3», «tome 3». */
function volumeOf(b) {
  const full = [b.title, b.subtitle].filter(Boolean).join(' ');
  const m = full.match(/(?:\bvol(?:ume)?\.?|\bn\.|\bnr\.?|#|\btom[eo]\b|\blibro\b|\bnumero\b|\bpart[ei]?\b)\s*(\d{1,3})\b/i) || String(b.title || '').match(/\s(\d{1,3})\s*$/);
  const num = Number(b.seriesNum) || (m ? Number(m[1]) : 0);
  let base = String(b.title || '');
  if (m && b.title && b.title.includes(m[0].trim())) base = base.replace(m[0].trim(), '');
  base = norm(base.replace(/[([].*?[)\]]/g, ' ')).replace(/[^a-z0-9]+/g, ' ').trim();
  return { num, base };
}
/* ---------- Claude nella pagina autore ----------
   Su richiesta (costa qualche centesimo): Claude cerca sul web i libri dell'autore nella vostra lingua che vi mancano,
   con i volumi mancanti delle saghe. La risposta resta sul telefono per 30 giorni. */
const claudeAuthor = {}; // nome → { loading } | { error } | { at, riassunto, libri }
function claudeAuthorKey(name) { return 'libreria.claude.autore.' + norm(name); }
function claudeAuthorState(name) {
  if (!claudeAuthor[name]) {
    try { const c = JSON.parse(localStorage.getItem(claudeAuthorKey(name)) || 'null'); if (c && Date.now() - c.at < 30 * 864e5) claudeAuthor[name] = c; } catch (e) { /* niente */ }
  }
  return claudeAuthor[name] || null;
}
async function askClaudeAuthor(name) {
  if (typeof askClaude !== 'function' || !cloudReady()) return toast('Per chiedere al Bibliotecario serve la libreria online: Impostazioni → La vostra libreria online.');
  const mine = state.books.filter((b) => authorsOf(b).some((a) => norm(a) === norm(name)));
  const langs = {}; mine.forEach((b) => { if (b.lang) langs[b.lang.slice(0, 2)] = (langs[b.lang.slice(0, 2)] || 0) + 1; });
  const lingua = (Object.entries(langs).sort((a, b) => b[1] - a[1])[0] || ['it'])[0];
  claudeAuthor[name] = { loading: true };
  renderList();
  const r = await askClaude({ azione: 'autore', nome: name, lingua, vostri: mine.map((b) => ({ titolo: [b.title, b.subtitle].filter(Boolean).join(' – '), numero: seriesNumOf(b) || volumeOf(b).num || null })) });
  if (!r || !r.ok) { claudeAuthor[name] = { error: (r && r.error) || 'non risponde' }; }
  else {
    claudeAuthor[name] = { at: Date.now(), libri: r.libri || [], costo: r.costo || 0 };
    try { localStorage.setItem(claudeAuthorKey(name), JSON.stringify(claudeAuthor[name])); } catch (e) { /* niente */ }
    // Copertine di riserva per i libri con ISBN.
    const st = claudeAuthor[name];
    Promise.all(st.libri.slice(0, 20).map(async (x) => { const f = await findCover(x.titolo, name, x.isbn); x.cover = f.cover; if (!x.isbn) x.isbn = f.isbn; })).then(() => {
      try { localStorage.setItem(claudeAuthorKey(name), JSON.stringify(st)); } catch (e) { /* niente */ }
      if (filterParts().includes('author:' + name)) renderList();
    });
  }
  if (filterParts().includes('author:' + name)) renderList();
}
/* Il «Bibliotecario» è Claude: cerca per voi negli scaffali del web i libri dell'autore che vi mancano. */
let claudeSort = 'new'; // 'new' = dal più recente, 'old' = dal più vecchio
// Un libro proposto dal Bibliotecario nella forma comune delle proposte (la cache sul telefono tiene anche copertina e trama).
function claudeItem(x, name) {
  if (!x._it) {
    const num = x.numero && !String(x.titolo).includes(String(x.numero)) ? x.numero : 0;
    x._it = { title: x.titolo + (num ? ' n. ' + num : ''), authors: name, isbn: x.isbn || '', publisher: x.editore || '', year: x.anno || '', price: x.prezzo || '',
      cover: x.cover || '', reason: x.nota || '', series: x.saga || '', seriesNum: x.numero || '' };
  }
  if (x.cover && !x._it.cover) x._it.cover = x.cover;
  return x._it;
}
function claudeAuthorHtml(name) {
  const st = claudeAuthorState(name);
  const btn = (label) => `<button class="chip claude-ask" data-claude-author="${esc(name)}">✨ ${label}</button>`;
  // In cima, i suoi libri che avete già: titolo tra virgolette e anno.
  const mine = state.books.filter((b) => !b.list && authorsOf(b).some((a) => norm(a) === norm(name)));
  const haveBox = mine.length ? `<div class="claude-have"><strong>Avete già</strong><ul>${mine.slice()
    .sort((a, b) => (Number(a.year) || 9999) - (Number(b.year) || 9999))
    .map((b) => `<li>«${esc(b.title)}»${seriesNumOf(b) ? ' n. ' + seriesNumOf(b) : ''}${b.year ? ' (' + esc(b.year) + ')' : ''}</li>`).join('')}</ul></div>` : '';
  if (!st) return `<section class="claude-box">${haveBox}<p class="hint">Il Bibliotecario può cercare per voi i libri di ${esc(name)} che vi mancano, con i volumi delle saghe.</p>${btn('Chiedi al Bibliotecario')}</section>`;
  if (st.loading) return `<section class="claude-box">${haveBox}<p class="hint claude-wait">✨ Il Bibliotecario sta cercando tra gli scaffali…</p></section>`;
  if (st.error) return `<section class="claude-box">${haveBox}<p class="hint">Il Bibliotecario non ha trovato risposta: ${esc(st.error)}.</p>${btn('Riprova')}</section>`;
  const have = (x) => state.books.some((b) => (x.isbn && b.isbn === x.isbn) || (norm(b.title) === norm(x.titolo) && (!x.numero || (seriesNumOf(b) || volumeOf(b).num) === x.numero)));
  const year = (x) => Number(x.anno) || 0;
  const libri = st.libri.filter((x) => !have(x)).sort((a, b) => (claudeSort === 'new' ? year(b) - year(a) : (year(a) || 9999) - (year(b) || 9999)) || (a.numero || 0) - (b.numero || 0));
  const days = Math.floor((Date.now() - st.at) / 864e5);
  return `<section class="claude-box">${haveBox}
    <div class="claude-head"><h3 class="shelf-label">✨ Il Bibliotecario propone · ${libri.length}</h3>
      ${libri.length > 1 ? `<div class="seg claude-sort"><button data-claude-sort="new" class="${claudeSort === 'new' ? 'on' : ''}">Più recenti</button><button data-claude-sort="old" class="${claudeSort === 'old' ? 'on' : ''}">Più vecchi</button></div>` : ''}</div>
    ${libri.length ? suggShelves(libri.map((x) => claudeItem(x, name)), (it) => [it.seriesNum ? 'n. ' + it.seriesNum : '', it.year].filter(Boolean).join(' · ')) : '<p class="hint">Il Bibliotecario non ha trovato altri suoi libri che vi mancano.</p>'}
    <p class="hint claude-foot">Ricerca di ${days ? days === 1 ? 'ieri' : days + ' giorni fa' : 'oggi'}. Il Bibliotecario può sbagliare: controlla prima di comprare. ${btn('Cerca di nuovo')}</p>
  </section>`;
}

/* Scelta della lista desideri: se ce n'è più di una, si chiede quale. */
function chooseWishlist(title, done, question) {
  if (!state.wishlists.length) state.wishlists.push('Da comprare');
  if (state.wishlists.length === 1) return done(state.wishlists[0]);
  const wrap = document.createElement('div');
  wrap.className = 'pick-list';
  wrap.innerHTML = `<div class="pick-list-card" role="dialog" aria-label="In quale lista?"><p>${question ? esc(question) : `In quale lista metto «${esc(title)}»?`}</p>
    ${state.wishlists.map((l, i) => `<button class="btn ghost wide" data-i="${i}">${esc(l)}</button>`).join('')}
    <button class="btn wide pick-list-no">Annulla</button></div>`;
  const close = () => wrap.remove();
  wrap.addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (b) { close(); done(state.wishlists[Number(b.dataset.i)]); return; }
    if (e.target === wrap || e.target.closest('.pick-list-no')) close();
  });
  document.body.appendChild(wrap);
}

function addClaudeToWish(key) {
  const i = key.lastIndexOf('|'), name = key.slice(0, i);
  const x = ((claudeAuthorState(name) || {}).libri || [])[Number(key.slice(i + 1))];
  if (!x) return;
  chooseWishlist(x.titolo, (list) => addClaudeBook(x, name, list));
}
function addClaudeBook(x, name, list) {
  const b = { id: newId(), addedAt: Date.now(), updatedAt: Date.now(), isbn: x.isbn || '', title: x.titolo, subtitle: x.numero && !String(x.titolo).includes(String(x.numero)) ? 'Volume ' + x.numero : '', authors: name, publisher: x.editore || '',
    year: x.anno || '', pages: '', cover: x.cover || '', genres: [], owners: [], list, status: '', media: [], price: x.prezzo ? String(x.prezzo) : '',
    series: x.saga || '', seriesNum: x.numero ? String(x.numero) : '' };
  state.books.push(b);
  saveState();
  renderList();
  toast('«' + x.titolo + '» aggiunto ai desideri: ' + list);
  // Copertina e trama dai cataloghi, in silenzio.
  if (navigator.onLine) batchLookup({ isbn: b.isbn, q: b.isbn ? '' : [b.title, name].join(' '), state: 'wait', id: b.id }).then(() => renderList()).catch(() => {});
}

function authorMoreHtml(name) {
  const head = `<h3 class="shelf-label">Altri libri di ${esc(name)}</h3>`;
  const st = authorMore[name];
  if (!st || st.loading) {
    if (!st) { authorMore[name] = { loading: true }; loadAuthorMore(name); }
    return `<section class="author-more">${head}<p class="hint">Cerco nei cataloghi…</p></section>`;
  }
  // Già vostri: stesso ISBN, oppure stessa saga e stesso numero, oppure stesso titolo.
  const mine = state.books.filter((b) => authorsOf(b).some((a) => norm(a) === norm(name)));
  const mineKeys = new Set(mine.map((b) => { const v = volumeOf(b); return v.base + '|' + (seriesNumOf(b) || v.num); }));
  const owned = (x) => state.books.some((b) => x.isbn && b.isbn === x.isbn) || mineKeys.has(x.vol.base + '|' + x.vol.num);
  const items = st.items.filter((x) => !owned(x));
  if (!items.length) return st.failed ? `<section class="author-more">${head}<p class="hint">Non riesco a raggiungere i cataloghi: riprova più tardi.</p></section>` : '';
  // Sui cataloghi la trama c'è già: la scheda la mostra subito.
  const asItem = (x) => { x.plot = x.plot || x.description || ''; x.plotTried = true; if (!x._num && x.vol.num && !String(x.title).includes(String(x.vol.num))) { x.title = x.title + ' n. ' + x.vol.num; } x._num = true; return x; };
  const shelf = (L) => suggShelves(L.map(asItem), (it) => it.year);
  const same = items.filter((x) => x.sameLang), other = items.filter((x) => !x.sameLang);
  const langName = LANG_NAMES[st.lang] || 'la vostra lingua';
  const cl = claudeAuthorState(name);
  if (cl && cl.libri) return `<details class="author-more more-other"><summary>Dai cataloghi (Google Books) · ${items.length}</summary>${shelf(same.concat(other))}</details>`;
  return `<section class="author-more">${head.replace('</h3>', ' · ' + items.length + '</h3>')}
    <p class="hint">Dai cataloghi, quelli che non avete: prima in ${langName}, in ordine di uscita e di volume.</p>
    ${same.length ? shelf(same) : `<p class="hint">Nessun altro suo libro in ${langName} nei cataloghi.</p>`}
    ${other.length ? `<details class="more-other"><summary>In altre lingue · ${other.length}</summary>${shelf(other)}</details>` : ''}
  </section>`;
}
async function loadAuthorMore(name) {
  const st = authorMore[name];
  // La lingua è quella dei suoi libri che avete già (di solito l'italiano).
  const langs = {};
  for (const b of state.books) if (authorsOf(b).some((a) => norm(a) === norm(name)) && b.lang) langs[b.lang] = (langs[b.lang] || 0) + 1;
  const lang = (Object.entries(langs).sort((a, b) => b[1] - a[1])[0] || ['it'])[0].slice(0, 2);
  st.lang = lang;
  try {
    const q = encodeURIComponent('inauthor:"' + name + '"');
    const [pref1, pref2, any] = await Promise.all([
      getJson(googleUrl('maxResults=40&printType=books&langRestrict=' + lang + '&q=' + q)),
      getJson(googleUrl('maxResults=40&startIndex=40&printType=books&langRestrict=' + lang + '&q=' + q)).catch(() => ({})),
      getJson(googleUrl('maxResults=40&printType=books&q=' + q)).catch(() => ({})),
    ]);
    const seen = new Set();
    const all = [...(pref1.items || []), ...(pref2.items || []), ...(any.items || [])].map(fromGoogleItem)
      .filter((b) => b.title && authorsOf(b).some((a) => norm(a) === norm(name)))
      .map((b) => ({ ...b, publisher: cleanPublisher(b.publisher), cover: (b.cover || '').replace(/^http:/, 'https:'), vol: volumeOf(b) }))
      // Una sola edizione per titolo e lingua (lo stesso libro esce spesso più volte).
      .filter((b) => { const k = b.vol.base + '|' + b.vol.num + '|' + (b.lang || '').slice(0, 2); if (seen.has(k) || (b.isbn && seen.has(b.isbn))) return false; seen.add(k); if (b.isbn) seen.add(b.isbn); return true; });
    for (const b of all) b.sameLang = (b.lang || lang).slice(0, 2) === lang;
    // Le saghe stanno insieme, in ordine di volume, al posto della loro prima uscita; il resto in ordine di uscita.
    const first = {};
    for (const b of all) if (b.vol.num) first[b.vol.base] = Math.min(first[b.vol.base] || 9999, Number(b.year) || 9999);
    const when = (b) => (b.vol.num ? first[b.vol.base] : Number(b.year) || 9999);
    st.items = all.sort((a, b) => when(a) - when(b) || (a.vol.num && b.vol.num && a.vol.base === b.vol.base ? a.vol.num - b.vol.num : a.vol.base.localeCompare(b.vol.base)) || (Number(a.year) || 9999) - (Number(b.year) || 9999));
  } catch (e) { st.items = []; st.failed = true; }
  st.loading = false;
  if (filterParts().includes('author:' + name)) renderList();
  const missing = st.items.filter((x) => !x.cover && x.isbn).slice(0, 20);
  if (missing.length) {
    await Promise.all(missing.map(async (x) => { x.cover = await probeCover(x.isbn); }));
    if (missing.some((x) => x.cover) && filterParts().includes('author:' + name)) renderList();
  }
}
function addAuthorMoreToWish(key) {
  const i = key.lastIndexOf('|');
  const x = (authorMore[key.slice(0, i)] || {}).items?.[Number(key.slice(i + 1))];
  if (!x) return;
  chooseWishlist(x.title, (list) => {
  state.books.push({ id: newId(), addedAt: Date.now(), updatedAt: Date.now(), isbn: x.isbn || '', title: x.title, subtitle: x.subtitle || '', authors: x.authors || '', publisher: x.publisher || '',
    year: x.year || '', pages: x.pages || '', cover: x.cover || '', plot: x.description || '', plotTried: true, lang: x.lang || '',
    genres: suggestGenres(x.subjects, x.authors, x.description).genres.filter((g) => state.genres.includes(g)), owners: [], list, status: '', media: [] });
  saveState();
  renderList();
  toast('«' + x.title + '» aggiunto ai desideri: ' + list);
  });
}

/* ================= PROPOSTE: mensole e scheda =================
   Tutti i libri suggeriti (classifiche, simili, pagina autore, cataloghi) stanno su mensole come la libreria.
   Toccandone uno si apre una scheda con le informazioni, «＋ Aggiungi ai desideri» e dove comprarlo. */
let suggItems = []; // si riempie a ogni disegno della lista
function suggCell(it, opts = {}) {
  const i = suggItems.push(it) - 1;
  const own = haveIt(it);
  const color = SPINE_COLORS[hashOf(it.title || '') % SPINE_COLORS.length];
  const inner = it.cover
    ? `<img src="${esc(httpsUrl(it.cover))}" alt="" loading="lazy" referrerpolicy="no-referrer" data-initial="${esc((it.title || '?').charAt(0))}" data-ph="${esc(phInner(it))}" data-color="${esc(color)}">`
    : phInner(it);
  return `<button class="cell disc" data-sugg="${i}">
    <span class="cell-cover${it.cover ? '' : ' ph-cover'}" style="background:${color};color:${inkOn(color)}">${inner}${opts.rank ? `<span class="rank-badge">${opts.rank}</span>` : ''}${Number(it.stars) ? ratingBadge(Math.round(it.stars * 10) / 10, 'Voto medio dei lettori') : ''}${own ? `<span class="badge own-badge">${own.list ? 'Nei desideri' : 'Ce l\'avete'}</span>` : ''}</span>
    ${opts.caption ? `<span class="disc-reason">${esc(opts.caption)}</span>` : ''}
  </button>`;
}
function suggShelves(items, capOf, rankOf) {
  const cols = gridCols();
  let rows = '';
  for (let k = 0; k < items.length; k += cols) {
    rows += `<div class="shelf-line"><div class="shelf-books" style="grid-template-columns:repeat(${cols},minmax(0,1fr))">${items.slice(k, k + cols)
      .map((it, j) => suggCell(it, { caption: capOf ? capOf(it) : '', rank: rankOf ? rankOf(it, k + j) : 0 })).join('')}</div><div class="plank"></div></div>`;
  }
  return `<div class="chart-shelves">${rows}</div>`;
}

let suggOpen = null;
function openSugg(i) {
  const it = suggItems[i];
  if (!it) return;
  const own = haveIt(it);
  if (own) return openView(own);
  showSugg(it);
}
function showSugg(it) {
  suggOpen = it;
  renderSugg();
  show('sugg');
  ensureCoverPrice(it);
  if (!it.plotTried) loadSuggInfo(it);
}
async function loadSuggInfo(it) {
  it.plotTried = true;
  try {
    let f = null;
    if (it.isbn) f = (await lookupIsbn(it.isbn)).data;
    if (!f || !f.description) {
      const t = norm(it.title.replace(/\s+n\.\s*\d+$/, ''));
      const hit = (await searchByText([it.title, firstAuthor(it.authors)].join(' '))).find((x) => norm(x.title).startsWith(t) || t.startsWith(norm(x.title)));
      if (hit) f = { ...hit, ...(f || {}), description: (f && f.description) || hit.description };
    }
    if (f) for (const [k, v] of [['plot', f.description], ['pages', f.pages], ['year', f.year], ['publisher', f.publisher], ['cover', f.cover && httpsUrl(f.cover)], ['isbn', f.isbn], ['subjects', f.subjects]]) if (!it[k] && v) it[k] = v;
  } catch (e) { /* senza trama */ }
  if (suggOpen === it && !$('sugg').hidden) renderSugg();
}
function renderSugg() {
  const it = suggOpen;
  const color = SPINE_COLORS[hashOf(it.title || '') % SPINE_COLORS.length];
  const cover = it.cover ? `<img src="${esc(httpsUrl(it.cover))}" alt="" referrerpolicy="no-referrer">` : phInner(it);
  const meta = [it.publisher, it.year, it.pages ? it.pages + ' pagine' : '', Number(it.price) ? euro(it.price) : ''].filter(Boolean).join(' · ');
  const author = firstAuthor(it.authors);
  $('sugg-card').innerHTML = `
    <div class="sugg-top">
      <div class="sugg-cover${it.cover ? '' : ' ph-cover'}" style="background:${color};color:${inkOn(color)}">${cover}</div>
      <div class="sugg-info">
        <h3>${esc(it.title)}</h3>
        ${author ? `<button class="link-btn sugg-author" data-sugg-author="${esc(author)}">${esc(it.authors)} ›</button>` : ''}
        ${meta ? `<p class="sugg-meta">${esc(meta)}</p>` : ''}
        ${it.reason ? `<p class="sugg-reason">✨ ${esc(it.reason)}</p>` : ''}
        ${Number(it.stars) ? `<p class="sugg-meta">Voto medio dei lettori: ★ ${fmtRating(Math.round(it.stars * 10) / 10)} ${ofScale()}</p>` : ''}
      </div>
    </div>
    <p class="sugg-plot">${it.plot ? (it.plot.length > 280 && !it.plotOpen
      ? esc(it.plot.slice(0, 280).replace(/\s+\S*$/, '')) + '… <button class="link-btn" data-sugg-more>Leggi tutto</button>'
      : esc(it.plot)) : it.plotTried ? '' : '<span class="claude-wait">Cerco la trama…</span>'}</p>
    <button class="btn primary wide" data-sugg-wish>＋ Aggiungi ai desideri</button>
    <div class="sugg-prices">${pricesHtml(it, 'Dove comprarlo')}</div>
    <button class="btn ghost wide" data-sugg-close>Chiudi</button>`;
}
function addSuggToWish(it) {
  chooseWishlist(it.title, (list) => {
    const b = { id: newId(), addedAt: Date.now(), updatedAt: Date.now(), isbn: it.isbn || '', title: it.title, subtitle: it.subtitle || '', authors: it.authors || '', publisher: it.publisher || '',
      year: it.year || '', pages: it.pages || '', cover: it.cover || '', plot: it.plot || '', plotTried: Boolean(it.plot), lang: it.lang || '',
      genres: it.subjects ? suggestGenres(it.subjects, it.authors, it.plot).genres.filter((g) => state.genres.includes(g)) : [],
      owners: [], list, status: '', media: [], price: (Number(it.coverPrice) || Number(it.price)) ? String(Number(it.coverPrice) || Number(it.price)) : '', coverPrice: Number(it.coverPrice) || Number(it.price) || 0, prices: priceCache[priceKey(it)] || undefined, series: it.series || '', seriesNum: it.seriesNum ? String(it.seriesNum) : '' };
    state.books.push(b);
    saveState();
    hide('sugg');
    renderList();
    toast('«' + it.title + '» aggiunto ai desideri: ' + list);
    if (navigator.onLine && (!b.cover || !b.plot)) batchLookup({ isbn: b.isbn, q: b.isbn ? '' : [b.title, firstAuthor(b.authors)].join(' '), state: 'wait', id: b.id }).then(() => renderList()).catch(() => {});
  });
}

function discoverHtml() {
  const d = loadDiscover();
  const chart = (title, src, items) => (items && items.length
    ? `<p class="disc-sub">${title}</p>${src ? `<p class="disc-src">${esc(src)}</p>` : ''}${suggShelves(items.slice(0, 10), null, (it, k) => it.rank || k + 1)}` : '');
  const body = d ? chart('Classifica dei più venduti', d.source, d.bestsellers)
    + (d.similar && d.similar.length ? `<p class="disc-sub">Simili ai vostri preferiti</p>${suggShelves(d.similar.slice(0, 12), (it) => it.title)}` : '') : '';
  const canAsk = typeof cloudReady === 'function' && cloudReady();
  return `<section class="rail-sec discover">
    <div class="disc-head"><h3 class="rail-label">Da scoprire</h3>${d && canAsk ? `<button class="chip disc-refresh" data-disc-now ${discoverBusy ? 'disabled' : ''}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"/></svg>Aggiorna</button>` : ''}</div>
    ${discoverBusy ? '<p class="hint claude-wait disc-wait">✨ Il Bibliotecario sta scegliendo i libri della settimana…</p>' : ''}
    ${body || (discoverBusy ? '' : `<div class="disc-empty">
      <div class="disc-ghosts" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
      <p><strong>Ogni settimana, da solo</strong>I libri più venduti in Italia e quelli simili ai vostri preferiti, scelti dal Bibliotecario a partire dai libri che avete votato bene e dai vostri temi.
      ${typeof cloudReady === 'function' && cloudReady() ? '<button class="chip claude-ask" data-disc-now>✨ Prepara adesso</button>' : 'Serve la libreria online (Impostazioni).'}</p>
    </div>`)}
  </section>`;
}
function openDiscover(i) {
  const it = discoverItems[i];
  if (!it) return;
  const own = haveIt(it);
  if (own) return openView(own);
  if (it.isbn && toIsbn13(it.isbn)) return handleIsbn(toIsbn13(it.isbn));
  openBook({ title: it.title || '', authors: it.authors || '', cover: it.cover ? httpsUrl(it.cover) : '', genres: [] }, { banner: it.reason ? 'Suggerito dal Bibliotecario: ' + it.reason : '' });
}

/* «Cosa leggo stasera?»: pesca a caso tra i Da leggere (rispettando il filtro attivo), anche per lunghezza. */
let pickLen = '', pickId = '';
function pickPool() {
  return state.books.filter((b) => canRead(b) && !b.restituitoIl && b.status === 'toread' && matchesFilter(b) && (!pickLen
    || (pickLen === 'short' ? (Number(b.pages) || 300) < 250 : pickLen === 'long' ? (Number(b.pages) || 0) >= 400 : true)));
}
/* La trama aiuta a scegliere: corta, con «Leggi tutto». Se manca, si cerca nei cataloghi e si salva nel libro. */
let pickPlotOpen = false;
function renderPickPlot(b) {
  const el = $('pick-plot');
  if (!b) { el.innerHTML = ''; return; }
  if (b.plot) {
    el.innerHTML = b.plot.length > 280 && !pickPlotOpen
      ? esc(b.plot.slice(0, 280).replace(/\s+\S*$/, '')) + '… <button class="link-btn" data-pick-more>Leggi tutto</button>'
      : esc(b.plot);
    return;
  }
  if (b.plotTried || !navigator.onLine) { el.innerHTML = '<span class="hint">Trama non disponibile.</span>'; return; }
  el.innerHTML = '<span class="hint claude-wait">Cerco la trama…</span>';
  b.plotTried = true;
  (async () => {
    try {
      let f = b.isbn ? (await lookupIsbn(b.isbn)).data : null;
      if (!f || !f.description) {
        const t = norm(b.title);
        const hit = (await searchByText([b.title, firstAuthor(b.authors)].join(' '))).find((x) => norm(x.title).startsWith(t) || t.startsWith(norm(x.title)));
        if (hit && hit.description) f = hit;
      }
      if (f && f.description) { b.plot = f.description; b.updatedAt = Date.now(); }
    } catch (e) { /* niente */ }
    saveState();
    if (pickId === b.id && !$('pick').hidden) renderPickPlot(b);
  })();
}
function openPick(again) {
  pickPlotOpen = false;
  const pool = pickPool().filter((b) => b.id !== pickId || pickPool().length === 1);
  const b = pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
  pickId = b ? b.id : '';
  $('pick-lens').innerHTML = [['', 'Qualsiasi'], ['short', 'Breve'], ['long', 'Lungo']].map(([k, l]) => `<button data-len="${k}" class="${pickLen === k ? 'on' : ''}">${l}</button>`).join('');
  $('pick-book').innerHTML = b
    ? `${coverHtml(b, true)}<div><h2>${esc(b.title)}</h2><p class="hint">${esc(b.authors || '')}${b.pages ? ' · ' + esc(b.pages) + ' pagine' : ''}</p></div>`
    : '<p class="hint">Nessun libro da leggere con questa scelta.</p>';
  renderPickPlot(b);
  $('pick-start').disabled = !b;
  $('pick-open').disabled = !b;
  $('pick-card').style.setProperty('--book', b ? bookColor(b) : 'var(--surface)');
  if (!again) show('pick');
  if (again && b) { const c = $('pick-book'); c.classList.remove('spin'); void c.offsetWidth; c.classList.add('spin'); }
}

/* ---------- Anno in libri e obiettivo ----------
   «Letto nel» può essere un anno (2019) o una data (12/03/2026): se ne prende l'anno, e il mese quando c'è.
   Un libro conta per le persone di «Di chi è»; senza persone conta solo in «Tutti». */
let yearWho = null, yearSel = new Date().getFullYear();
// Con lo storico: la lettura finita di quella persona (la più recente). Senza storico: «Letto nel» e «Di chi è».
const doneAll = (b, who) => readsOf(b).filter((r) => r.end && (!who || r.who === who || (!r.who && ownersOf(b).includes(who))));
const yearsOf = (b, who) => { const ys = doneAll(b, who).map((r) => Number(r.end.slice(0, 4))).filter(Boolean); return ys.length ? [...new Set(ys)] : (readYear(b, who) ? [readYear(b, who)] : []); };
const doneInYear = (b, who, y) => doneAll(b, who).filter((r) => Number(r.end.slice(0, 4)) === y).pop() || null;
const doneBy = (b, who) => readsOf(b).filter((r) => r.end && (!who || r.who === who || (!r.who && ownersOf(b).includes(who)))).pop() || null;
const isReadBy = (b, who) => (readsOf(b).some((r) => r.end) ? Boolean(doneBy(b, who)) : b.status === 'read' && (!who || ownersOf(b).includes(who)));
const readYear = (b, who) => { const e = doneBy(b, who); if (e) return Number(e.end.slice(0, 4)); const m = String(b.readAt || '').match(/(?:^|\D)((?:19|20)\d{2})(?:\D|$)/); return m ? Number(m[1]) : 0; };
const readMonth = (b, who) => {
  const e = doneBy(b, who); if (e) return Number(e.end.slice(5, 7));
  const v = String(b.readAt || '');
  let m = v.match(/^(\d{4})-(\d{2})-\d{2}$/); if (m) return Number(m[2]);
  m = v.match(/^\d{1,2}[/.-](\d{1,2})[/.-]\d{4}$/); return m ? Number(m[1]) : 0;
};
const goalKey = (who, year) => (who || 'Tutti') + '|' + year;
const goalOf = (who, year) => Number(((state.goals || {})[goalKey(who, year)] || {}).n) || 0;

function renderYear() {
  if (yearWho === null) { const me = pref('libreria.me', ''); yearWho = state.owners.includes(me) ? me : ''; }
  if (yearWho && !state.owners.includes(yearWho)) yearWho = '';
  const now = new Date(), thisYear = now.getFullYear();
  const W = yearWho;
  const mine = state.books.filter((b) => !b.list && isReadBy(b, W));
  // (v93) Contano tutte le letture: un libro riletto compare in ogni anno in cui è stato finito.
  const years = [...new Set([thisYear, ...mine.flatMap((b) => yearsOf(b, W))])].sort((a, b) => b - a);
  if (!years.includes(yearSel)) yearSel = thisYear;
  const read = mine.filter((b) => yearsOf(b, W).includes(yearSel)).sort((a, b) => (readMonth(b, W) - readMonth(a, W)) || (b.updatedAt || 0) - (a.updatedAt || 0));
  const undated = mine.filter((b) => !yearsOf(b, W).length).length;
  // Storico dell'anno: le letture con le date (inizio–fine), le più recenti in cima.
  const history = read.map((b) => ({ b, e: doneInYear(b, W, yearSel) })).filter((x) => x.e).sort((a, z) => z.e.end.localeCompare(a.e.end));
  const timed = history.filter((x) => x.e.start);
  const avgDays = timed.length ? Math.round(timed.reduce((t, x) => t + daysBetween(x.e.start, x.e.end), 0) / timed.length) : 0;
  const reading = state.books.filter((b) => !b.list && readsOf(b).some((r) => !r.end && r.start && (!W || r.who === W)));
  const goal = goalOf(yearWho, yearSel);
  const n = read.length;
  const pages = read.reduce((t, b) => t + (Number(b.pages) || 0), 0);
  const rated = read.filter((b) => rateFor(b, W));
  const avg = rated.length ? rated.reduce((t, b) => t + rateFor(b, W), 0) / rated.length : 0;
  const top = (list) => { const c = {}; list.forEach((x) => { if (x) c[x] = (c[x] || 0) + 1; }); return Object.entries(c).sort((a, b) => b[1] - a[1])[0] || null; };
  const genre = top(read.flatMap((b) => b.genres || []));
  const author = top(read.map((b) => (authorsOf(b)[0] || '')));
  const longest = read.filter((b) => Number(b.pages)).sort((a, b) => b.pages - a.pages)[0];
  const heard = read.filter((b) => mediaOf(b).includes('audio') && !hasPaper(b)).length;
  const best = rated.filter((b) => rateFor(b, W) >= 4).sort((a, b) => rateFor(b, W) - rateFor(a, W)).slice(0, 3);
  const months = Array.from({ length: 12 }, (_, i) => read.filter((b) => readMonth(b, W) === i + 1).length);
  const maxM = Math.max(1, ...months);

  // Obiettivo: quanti ne mancano e, per l'anno in corso, se si è in linea con il calendario.
  let goalHtml;
  if (goal) {
    const pct = Math.min(100, Math.round((n / goal) * 100));
    let pace = '';
    if (yearSel === thisYear && n < goal) {
      const day = (now - new Date(thisYear, 0, 1)) / 86400000 + 1;
      const expected = Math.floor((goal * day) / 365);
      pace = n >= expected ? (yearWho ? ' · sei in linea' : ' · siete in linea') : ' · a quest\'ora dell\'anno sarebbero ' + expected + ' per stare in linea';
    }
    goalHtml = `<div class="goal"><div class="goal-top"><strong>${n} su ${goal}</strong><span>${n >= goal ? 'Obiettivo raggiunto! 🎉' : 'ne mancano ' + (goal - n) + pace}</span></div>
      <div class="goal-bar"><i style="width:${pct}%"></i></div></div>`;
  } else {
    goalHtml = `<p class="hint">Nessun obiettivo per il ${yearSel}${yearWho ? ' per ' + esc(yearWho) : ''}: quanti libri ${yearWho ? 'vuoi' : 'volete'} leggere?</p>`;
  }
  const cell = (label, value) => (value ? `<div class="ystat"><span>${label}</span><strong>${value}</strong></div>` : '');
  $('year-body').innerHTML = `
    <div class="seg year-who">${[['', 'Tutti'], ...state.owners.map((o) => [o, o])].map(([v, l]) => `<button data-who="${esc(v)}" class="${yearWho === v ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>
    <div class="chips year-years">${years.map((y) => `<button class="chip${y === yearSel ? ' on' : ''}" data-year="${y}">${y}</button>`).join('')}</div>
    <div class="year-hero"><span class="year-n">${n}</span><span>${n === 1 ? 'libro letto' : 'libri letti'} nel ${yearSel}${yearWho ? ' da ' + esc(yearWho) : ''}</span></div>
    ${goalHtml}
    <div class="goal-set"><input id="goal-n" type="number" inputmode="numeric" min="0" max="999" placeholder="Quanti?" value="${goal || ''}" aria-label="Obiettivo di libri per il ${yearSel}"><button class="btn ghost" id="goal-save">${goal ? 'Cambia obiettivo' : 'Imposta obiettivo'}</button></div>
    ${n ? `<div class="ystats">
      ${cell('Pagine lette', pages ? pages.toLocaleString('it-IT') : '')}
      ${cell('Voto medio', avg ? '★ ' + fmtRating(avg) + ' ' + ofScale() : '')}
      ${cell('Genere preferito', genre ? esc(genre[0]) : '')}
      ${author && author[1] > 1 ? `<button class="ystat ystat-link" data-author="${esc(author[0])}"><span>Autore più letto</span><strong>${esc(author[0])} (${author[1]}) ›</strong></button>` : ''}
      ${cell('Il più lungo', longest ? esc(longest.title) + ' · ' + longest.pages + ' pag.' : '')}
      ${cell('Ascoltati su Audible', heard || '')}
      ${cell('Giorni per libro', avgDays ? 'in media ' + avgDays : '')}
    </div>` : ''}
    ${reading.length ? `<h3>Sta${W ? '' : 'te'} leggendo</h3><div class="hist">${reading.map((b) => { const r = readsOf(b).filter((x) => !x.end && x.start && (!W || x.who === W)).pop();
      return `<button class="hist-row" data-id="${esc(b.id)}"><strong>«${esc(b.title)}»</strong><span>${W ? '' : esc(r.who || '') + (r.who ? ' · ' : '')}dal ${fmtDay(r.start)} · da ${daysBetween(r.start, today())} giorni</span></button>`; }).join('')}</div>` : ''}
    ${history.length ? `<h3>Storico del ${yearSel}</h3><div class="hist">${history.map(({ b, e }) => `<button class="hist-row" data-id="${esc(b.id)}"><strong>«${esc(b.title)}»</strong>
      <span>${W ? '' : esc(e.who || '') + (e.who ? ' · ' : '')}${e.start ? 'dal ' + fmtDay(e.start) + ' al ' + fmtDay(e.end) + ' · ' + daysBetween(e.start, e.end) + (daysBetween(e.start, e.end) === 1 ? ' giorno' : ' giorni') : 'finito il ' + fmtDay(e.end)}</span></button>`).join('')}</div>` : ''}
    ${months.some(Boolean) ? `<h3>Mese per mese</h3><div class="months">${months.map((m, i) => `<div class="month"><i style="height:${Math.round((m / maxM) * 100)}%"></i><b>${m || ''}</b><span>${'GFMAMGLASOND'[i]}</span></div>`).join('')}</div>` : ''}
    ${best.length ? `<h3>I più amati</h3><div class="year-covers">${best.map((b) => `<button class="year-cover" data-id="${esc(b.id)}">${coverHtml(b, true)}<span>${starsStr(rateFor(b, W))}</span></button>`).join('')}</div>` : ''}
    ${n ? `<h3>Tutti i letti del ${yearSel}</h3><div class="year-covers">${read.map((b) => `<button class="year-cover" data-id="${esc(b.id)}">${coverHtml(b, true)}</button>`).join('')}</div>`
      : `<div class="empty"><strong>Ancora nessun libro letto nel ${yearSel}</strong>Quando segnate un libro come «Letto», qui compare con la sua copertina.</div>`}
    ${undated ? `<p class="hint">${undated === 1 ? '1 libro letto non ha' : undated + ' libri letti non hanno'} l'anno in «Letto nel», quindi non ${undated === 1 ? 'compare' : 'compaiono'} qui. <button class="link-btn" data-undated>Mostrali</button></p>` : ''}
    <p class="hint">Da oggi le date si segnano da sole: «In corso» è l'inizio, «Letto» la fine, per chi usa il telefono. Per i libri letti prima contano «Letto nel» e «Di chi è».</p>`;
}

/* ================= PAGINA INIZIALE (v75) =================
   Saluto, ricerca, il libro che si sta leggendo, «Cosa leggo stasera?», le mensole e gli ultimi arrivati.
   In basso la barra: Libreria (questa pagina), Desideri, scanner, Scopri, Il mio anno. */
function renderNav() {
  const on = viewMode === 'wish' ? 'wish' : viewMode === 'discover' ? 'discover' : viewMode === 'home' || viewMode === 'quotes' ? 'home' : 'library';
  for (const b of document.querySelectorAll('.navbar [data-nav]')) {
    const yes = b.dataset.nav === on;
    b.classList.toggle('on', yes);
    if (yes) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  document.body.dataset.page = viewMode;
  if (typeof scheduleBackSync === 'function') scheduleBackSync(); // il gesto indietro deve sapere che si è cambiata pagina
  const h1 = document.querySelector('.top h1');
  if (h1) h1.textContent = viewMode === 'wish' ? 'Desideri' : viewMode === 'lib' ? 'Biblioteca' : 'Libreria';
}
function sinceText(d) {
  if (!d) return '';
  const n = Math.round((new Date(today() + 'T12:00:00') - new Date(d + 'T12:00:00')) / 864e5);
  return n <= 0 ? 'Iniziato oggi' : n === 1 ? 'Iniziato ieri' : 'Iniziato ' + n + ' giorni fa';
}
function readingNow() {
  const me = pref('libreria.me', '');
  const mine = (b) => readsOf(b).some((r) => !r.end && r.who === me) || ownersOf(b).includes(me);
  const all = state.books.filter((b) => canRead(b) && b.status === 'reading');
  return me && state.owners.includes(me) ? [...all.filter(mine), ...all.filter((b) => !mine(b))] : all;
}
function renderHome() {
  const owned = state.books.filter(isOwned);
  const day = new Date().toLocaleDateString('it-IT', { weekday: 'long' });
  const h = new Date().getHours();
  const part = h >= 5 && h < 13 ? 'mattina' : h >= 13 && h < 18 ? 'pomeriggio' : 'sera';
  const me = pref('libreria.me', '');
  const who = me && state.owners.includes(me) ? me : '';
  const reading = readingNow();
  const cur = reading[0];
  const open = cur && readsOf(cur).filter((r) => !r.end).pop();
  // (v93) Chi lo sta leggendo: «Ho finito» chiude solo la propria lettura; se è di un altro si dice di chi è.
  const openWho = cur ? [...new Set(readsOf(cur).filter((r) => !r.end && r.who).map((r) => r.who))] : [];
  const mineOpen = who && openWho.includes(who);
  const othersOnly = openWho.length && !mineOpen;
  const started = (open && open.start) || (cur && cur.startedAt) || '';
  const recent = [...owned].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0)).slice(0, 10);
  const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  $('list').innerHTML = `<header class="home-head">
      <div class="home-hello">
        <p class="count">${esc(day.charAt(0).toUpperCase() + day.slice(1))} ${part} · ${owned.length === 1 ? '1 libro' : owned.length + ' libri'}</p>
        <h1>${esc(greeting())}</h1>
      </div>
      <button class="icon-btn" data-home="manual" aria-label="Aggiungi un libro scrivendo titolo o ISBN">${svg('<path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 3L8 18.5 4 20zM14.5 6l3 3"/>')}</button>
      <button class="icon-btn" data-home="settings" aria-label="Impostazioni e backup">${svg('<path d="M4 7h10M18 7h2M4 17h2M10 17h10M14 4.5v5M6 14.5v5"/>')}</button>
      ${state.owners.length ? `<button class="home-me" data-home="me" aria-label="${who ? 'Chi usa il telefono: ' + esc(who) + '. Tocca per cambiare' : 'Scegli chi usa il telefono'}">${who ? esc(who.charAt(0).toUpperCase()) : '?'}</button>` : ''}
    </header>
    <button class="home-search" data-home="search">${svg('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>')}<span>Cerca un libro o un autore…</span></button>
    ${quoteOpenHtml()}
    ${homeDiscoverHtml()}
    ${cur ? `<section class="home-reading" aria-label="Stai leggendo">
        <button class="home-reading-cover" data-id="${esc(cur.id)}" aria-label="Apri ${esc(cur.title)}">${coverHtml(cur, true)}</button>
        <div class="home-reading-info">
          <p class="home-kicker">${who && reading.length && (readsOf(cur).some((r) => !r.end && r.who === who) || ownersOf(cur).includes(who)) ? 'Stai leggendo' : 'In lettura'}</p>
          <button class="home-reading-title" data-id="${esc(cur.id)}">${esc(cur.title)}</button>
          <p class="hint">${esc(cur.authors || '')}${started ? (cur.authors ? ' · ' : '') + sinceText(started) : ''}</p>
          ${othersOnly ? `<p class="hint home-other">Lo sta leggendo ${esc(openWho.join(' e '))}</p><button class="btn ghost" data-id="${esc(cur.id)}">Apri</button>`
            : `<div class="home-reading-btns"><button class="btn primary" data-home-diary="${esc(cur.id)}">${PEN_ICON}Appunto</button><button class="btn ghost" data-home-done="${esc(cur.id)}">Ho finito!</button></div>`}
        </div>
      </section>`
    : `<section class="home-reading empty-reading"><div class="home-reading-info">
        <p class="home-kicker">In lettura</p>
        <p class="home-reading-title">Nessun libro in corso</p>
        <p class="hint">Quando ne iniziate uno, segnatelo «In corso»: qui comparirà con la data di inizio.</p>
      </div></section>`}
    ${yearRowHtml(who)}
    <div class="home-tiles">
      <button class="home-tile" data-pick>${svg('<path d="M20 14A8 8 0 1 1 10 4a6 6 0 0 0 10 10z"/>')}<b>Cosa leggo stasera?</b><span>Te ne propongo uno</span></button>
      <button class="home-tile" data-home="shelf">${svg('<path d="M5 4v14M9 6v12M13 4v14M17 8v10M3 20h18"/>')}<b>Le mensole</b><span>Tutti i libri a scaffale</span></button>
    </div>
    ${libDueHome()}
    ${state.books.some(toRate) ? `<button class="home-rate" data-rate-queue>${svg('<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>')}<span><b>${state.books.filter(toRate).length === 1 ? '1 libro letto da valutare' : state.books.filter(toRate).length + ' libri letti da valutare'}</b><small>Un voto dopo l'altro</small></span><i>›</i></button>` : ''}
    ${recent.length ? `<section class="home-recent" aria-label="Aggiunti di recente">
      <div class="home-sec-head"><h2>Aggiunti di recente</h2><button class="link-btn" data-home="all">Vedi tutti (${owned.length})</button></div>
      <div class="home-covers">${recent.map((b) => `<button class="home-cover" data-id="${esc(b.id)}" aria-label="${esc(b.title)}">${coverHtml(b, true)}</button>`).join('')}</div>
    </section>` : `<div class="empty"><strong>La libreria è vuota</strong>Tocca il pulsante tondo in basso, al centro, e inquadra il codice a barre sul retro del libro.</div>`}`;
}
/* «Il mio anno» nella pagina iniziale: i libri letti quest'anno e, se c'è, la barra verso l'obiettivo. */
function yearRowHtml(who) {
  const y = new Date().getFullYear();
  const n = state.books.filter((b) => !b.list && isReadBy(b, who) && readYear(b, who) === y).length;
  const goal = goalOf(who, y);
  const pct = goal ? Math.min(100, Math.round((n / goal) * 100)) : 0;
  const txt = goal ? n + ' letti su ' + goal + ' · ' + pct + '%' : (n === 1 ? '1 libro letto' : n + ' libri letti') + ' · imposta l\'obiettivo';
  return `<button class="home-year" data-home="year" aria-label="Il mio anno: ${esc(txt)}. Apri la pagina">
    <span class="home-year-top"><b>Il mio anno${who ? '' : ' in libri'}</b><span>${esc(txt)} ›</span></span>
    <span class="home-year-bar" aria-hidden="true"><span style="width:${goal ? pct : 0}%"></span></span>
  </button>`;
}
function homeAction(what) {
  if (what === 'year') return $('btn-year').click();
  if (what === 'discover') return $('nav-discover').click();
  if (what === 'quotes') { viewMode = 'quotes'; quotesQ = ''; renderList(); window.scrollTo(0, 0); return; }
  if (what === 'manual') return openManual();
  if (what === 'settings') return $('btn-settings').click();
  if (what === 'me') {
    const list = state.owners;
    if (!list.length) return;
    const me = pref('libreria.me', '');
    const next = list[(list.indexOf(me) + 1) % list.length];
    setPref('libreria.me', next);
    renderList();
    return toast('Ora il telefono è di ' + next + ': le letture si segnano a suo nome.');
  }
  viewMode = 'library'; filterGenre = ''; filterList = ''; backTo = null;
  if (what === 'shelf') { if (viewKind !== 'shelf') { flatView = viewKind; setPref('libreria.flatView', flatView); } viewKind = 'shelf'; }
  else if (viewKind === 'shelf') viewKind = flatView === 'list' ? 'list' : 'grid';
  setPref('libreria.view', viewKind);
  if (what === 'search') { $('tools').hidden = false; }
  renderList();
  window.scrollTo(0, 0);
  document.querySelector('.top').classList.remove('away');
  if (what === 'search') $('search').focus();
}

function greeting() {
  const h = new Date().getHours();
  const word = h >= 5 && h < 13 ? 'Buongiorno' : h >= 13 && h < 18 ? 'Buon pomeriggio' : 'Buonasera';
  const me = pref('libreria.me', '');
  return word + (me && state.owners.includes(me) ? ' ' + me : '');
}

function renderList() {
  suggItems = [];
  renderNav();
  if (!$('find').hidden) renderFind(); // (v114) «Nei desideri» compare subito accanto al risultato
  if (viewMode === 'home' || viewMode === 'discover' || viewMode === 'quotes') {
    if (selecting) setSelecting(false);
    visibleIds = [];
    $('list').className = 'list page-' + viewMode;
    if (viewMode === 'home') renderHome(); else if (viewMode === 'quotes') renderQuotesPage(); else $('list').innerHTML = `<header class="page-head"><h1>Scopri</h1><p class="count">I più venduti e i libri simili ai vostri preferiti</p></header>` + discoverHtml();
    return;
  }
  const q = $('search').value.trim().toLowerCase();
  const sort = $('sort').value;
  const wish = viewMode === 'wish';
  const lib = viewMode === 'lib';
  const audio = lib; // la Biblioteca, come prima Audible, non ha filtri né sezioni della libreria
  const grouped = !wish && !audio && Boolean(groupBy) && filterGenre === groupFor;
  let owned = state.books.filter(isOwned);
  const wished = state.books.filter((b) => b.list);
  const libBooks = state.books.filter(isLib);
  const base = wish ? wished : lib ? libBooks : postFilterOn() ? state.books.filter(inPool) : owned;
  let books = base.filter((b) => {
    if (wish && filterList && b.list !== filterList) return false;
    if (!wish && !audio && !matchesFilter(b)) return false;
    if (!q) return true;
    return [b.title, b.authors, b.publisher, b.isbn, b.barcode, b.notes].some((x) => String(x || '').toLowerCase().includes(q));
  });
  const byText = (k) => (a, b) => String(a[k] || '').localeCompare(String(b[k] || ''), 'it', { sensitivity: 'base' });
  if (sort === 'title') books.sort(byText('title'));
  else if (sort === 'author') { const k = new Map(books.map((b) => [b, surnameOf(b)])); books.sort((a, b) => (!k.get(a)) - (!k.get(b)) || k.get(a).localeCompare(k.get(b), 'it', { sensitivity: 'base' }) || byText('authors')(a, b) || byText('title')(a, b)); }
  else books.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  const seriesPage = !wish && !audio && filterParts().find((p) => p.startsWith('series:'));
  const authorPage = !wish && !audio && filterParts().find((p) => p.startsWith('author:'));
  if (seriesPage) books.sort((a, b) => (seriesNumOf(a) || 999) - (seriesNumOf(b) || 999));
  else if (authorPage) {
    // Anche i vostri: le saghe insieme e in ordine di volume, il resto in ordine di uscita.
    const key = (b) => { const v = volumeOf(b); return { num: seriesNumOf(b) || v.num, base: b.series ? norm(b.series) : v.base }; };
    const first = {};
    for (const b of books) { const k = key(b); if (k.num) first[k.base] = Math.min(first[k.base] || 9999, Number(b.year) || 9999); }
    const when = (b) => { const k = key(b); return k.num ? first[k.base] : Number(b.year) || 9999; };
    books.sort((a, b) => { const ka = key(a), kb = key(b); return when(a) - when(b) || (ka.num && kb.num && ka.base === kb.base ? ka.num - kb.num : ka.base.localeCompare(kb.base)) || (Number(a.year) || 9999) - (Number(b.year) || 9999); });
  }

  $('tab-library').textContent = 'Libreria (' + owned.length + ')';
  $('tab-wish').textContent = 'Desideri (' + wished.length + ')';
  $('tab-lib').textContent = 'Biblioteca (' + libBooks.filter((b) => !b.restituitoIl).length + ')';
  for (const [id, on] of [['tab-library', !wish && !lib], ['tab-wish', wish], ['tab-lib', lib]]) {
    $(id).classList.toggle('on', on);
    $(id).setAttribute('aria-selected', on);
  }

  const total = base.length;
  const one = wish ? '1 desiderio' : '1 libro';
  const many = wish ? ' desideri' : ' libri';
  $('count').textContent = total === 0 ? (wish ? 'Nessun desiderio' : lib ? 'Nessun libro della biblioteca' : 'Nessun libro')
    : (total === 1 ? one : total + many) + (books.length !== total ? ' · ' + books.length + ' mostrati' : '');
  // Il numero dei libri è già nella scheda «Libreria (25)»: senza filtri in alto resta solo il saluto.
  if (!wish && !audio && total && books.length === total) $('count').textContent = greeting();
  // Nei desideri: quanto costa comprare tutti i libri mostrati.
  if (wish && books.length) {
    const priced = books.filter((b) => Number(b.price) > 0);
    if (priced.length) {
      $('count').textContent += ' · ' + euro(priced.reduce((sum, b) => sum + Number(b.price), 0))
        + (priced.length < books.length ? ' (' + (books.length - priced.length) + ' senza prezzo)' : '');
    }
  }

  // Filtri: in libreria i generi usati, nei desideri le liste.
  const chip = (value, label, on) => `<button class="chip${on ? ' on' : ''}" data-genre="${esc(value)}">${esc(label)}</button>`;
  $('wish-lists').hidden = !wish || !state.wishlists.length;
  if (!wish) $('wish-lists').innerHTML = '';
  if (wish) {
    if (filterList && !state.wishlists.includes(filterList)) filterList = '';
    // Le liste stanno in una riga tutta loro, a capo se serve: nomi sempre interi, mai coperti dai pulsanti.
    // In alto, accanto ai pulsanti, «Condividi» (e «Mostra chi regala»); sotto, le liste in una riga tutta loro,
    // a capo se serve: nomi sempre interi, mai coperti dai pulsanti.
    $('filters').innerHTML = state.wishlists.length
      ? `<button class="chip share-chip" data-share><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7 8l5-5 5 5M5 14v5h14v-5"/></svg>Condividi</button>`
        + (wished.some((b) => claims[b.id] && (!filterList || b.list === filterList))
          ? `<button class="chip${claimsShown ? ' on' : ''}" data-claims aria-pressed="${claimsShown}">🎁 ${claimsShown ? 'Nascondi' : 'Chi regala'}</button>` : '')
      : '';
    $('wish-lists').innerHTML = state.wishlists.length
      ? `<div class="wish-chips">${state.wishlists.map((l) => chip(l, l + ' (' + wished.filter((b) => b.list === l).length + ')', filterList === l)).join('')}</div>`
      : '';
  } else if (audio) {
    $('filters').innerHTML = '';
  } else {
    const used = state.genres.filter((g) => owned.some((b) => (b.genres || []).includes(g)));
    const kindle = owned.some((b) => !hasPaper(b) || mediaOf(b).length > 1);
    const themes = [...new Set(owned.map((b) => b.theme).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'it'));
    // Un filtro alla volta: prestiti, proprietario oppure genere.
    const loans = owned.filter((b) => b.loanTo).length;
    const people = state.owners.filter((o) => owned.some((b) => ownersOf(b).includes(o)));
    // Ogni numero tiene conto dei filtri già scelti negli altri gruppi: con «Elena» acceso, i generi contano solo i suoi libri.
    const parts = filterParts();
    const count = (test, kind) => (kind === 'post' || postFilterOn() ? state.books.filter(canRead) : owned).filter((b) => parts.every((p) => filterKind(p) === kind || matchesOne(b, p)) && test(b)).length;
    const rooms = state.places.filter((p) => owned.some((b) => b.shelf === p));
    // Le scelte stanno in un pannello a parte, divise per gruppo e con ricerca: reggono anche decine di generi.
    filterGroups = [
      ['Lettura', Object.keys(STATUS).map((k) => ['status:' + k, k === 'read' ? 'Letti' : STATUS[k], count((b) => b.status === k, 'status')])],
      ['Per i post', Object.keys(POSTF).map((k) => ['post:' + k, POSTF[k][0], count(POSTF[k][1], 'post')])],
      ['Prestiti', loans ? [['loan', 'In prestito', count((b) => Boolean(b.loanTo), 'loan')]] : []],
      ['Di chi è', people.map((o) => ['owner:' + o, o, count((b) => ownersOf(b).includes(o), 'owner')])],
      ['Dove sta', rooms.map((p) => ['place:' + p, p, count((b) => b.shelf === p, 'place')])],
      ['Versione', kindle ? Object.keys(MEDIA).map((k) => ['media:' + k, MEDIA[k], count((b) => mediaOf(b).includes(k), 'media')]) : []],
      ['Tema', themes.map((t) => ['theme:' + t, t, count((b) => b.theme === t, 'theme')])],
      ['Genere', used.map((g) => ['genre:' + g, g, count((b) => (b.genres || []).includes(g), 'genre')])],
    ].map(([title, items]) => [title, items.filter(([v, , n]) => n || parts.includes(v))]).filter(([, items]) => items.length);
    // Autore, serie e «da sistemare» non stanno tra le scelte del pannello, ma restano accesi finché non si tolgono.
    const special = parts.filter((p) => /^(author|series|todo):/.test(p)).map((p) => [p, specialLabel(p), count(() => true, filterKind(p))]);
    if (special.length) filterGroups.unshift(['Pagina', special]);
    const all = filterGroups.flatMap(([, items]) => items);
    const chosen = all.filter(([v]) => parts.includes(v));
    if (chosen.length !== parts.length) filterGenre = chosen.map(([v]) => v).join('|');
    const active = chosen.length ? [filterGenre, chosen.map(([, label]) => label).join(' · ')] : null;
    $('filters').innerHTML = all.length
      // Con un filtro attivo, il pulsante Filtra prende il suo nome: un solo elemento, con la ✕ per toglierlo.
      ? (active
        ? `<span class="chip-pair"><button class="chip on" data-open-filters aria-label="Filtro attivo: ${esc(active[1])}. Tocca per cambiarlo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg><span class="lbl">${esc(active[1])}</span></button><button class="chip on" data-genre="" aria-label="Togli il filtro ${esc(active[1])}">✕</button></span>`
        : `<button class="chip" data-open-filters><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>Filtra</button>`)
      : '';
  }

  if (!total) {
    $('list').innerHTML = lib
      ? `<div class="empty"><strong>Nessun libro della biblioteca</strong>Da qui, scansiona il libro preso in prestito: finisce in Biblioteca con la scadenza a ${LIB_DAYS} giorni.</div>`
      : wish
      ? `<div class="empty"><strong>Nessun desiderio</strong>Scansiona un libro in negozio, oppure aggiungilo con la penna: finirà nella lista che scegli.</div>`
      : `<div class="empty"><strong>La libreria è vuota</strong>
      Tocca il pulsante con il codice a barre, in basso a destra, e inquadra il retro del libro.</div>`;
  } else if (!books.length) {
    $('list').innerHTML = '<div class="empty"><strong>Nessun libro trovato</strong>Prova a cambiare ricerca o filtro.</div>';
  } else {
    if (lib) {
      // Due mensole: quelli ancora a casa (per scadenza) e quelli già restituiti (i più recenti prima).
      const home = books.filter((b) => !b.restituitoIl).sort((a, b) => String(a.scadenza || '9').localeCompare(String(b.scadenza || '9')));
      const back = books.filter((b) => b.restituitoIl).sort((a, b) => String(b.restituitoIl).localeCompare(String(a.restituitoIl)));
      books = [...home, ...back];
      const groups = [['In prestito ora', home], ['Restituiti', back]].filter(([, items]) => items.length);
      const kind = viewKind === 'list' ? 'list' : 'grid';
      $('list').innerHTML = groups.map(([label, items]) => `<section class="group">
        <h3 class="shelf-label">${esc(label)} · ${items.length}</h3>
        <div class="${kind === 'grid' ? 'grid-in' : 'rows-in'}">${items.map((b) => (kind === 'grid' ? gridCellHtml(b) : bookRowHtml(b, `data-id="${esc(b.id)}"`))).join('')}</div>
      </section>`).join('');
    } else if (grouped && viewKind !== 'shelf') {
      const groups = groupBooks(books, groupBy);
      books = groups.flatMap(([, items]) => items);
      $('list').innerHTML = groups.map(([label, items]) => `<section class="group">
        <h3 class="shelf-label">${esc(label)} · ${items.length}</h3>
        <div class="${viewKind === 'grid' ? 'grid-in' : 'rows-in'}">${items.map((b) => (viewKind === 'grid' ? gridCellHtml(b) : bookRowHtml(b, `data-id="${esc(b.id)}"`))).join('')}</div>
      </section>`).join('');
    } else {
      const home = !wish && !audio && viewKind === 'grid';
      // Copertine e lista hanno le stesse sezioni, nello stesso ordine.
      // Stesse sezioni anche filtrando per persona, genere, tema…: non se il filtro è già sullo stato di lettura.
      const sections = !wish && !audio && viewKind !== 'shelf' && !q && sort === 'recent' && !grouped && !seriesPage && !authorPage
        && !filterParts().some((p) => /^(status|todo):/.test(p)) && (filterGenre ? homeSections(books).length > 0 : owned.length >= 6);
      owned = filterGenre ? books : owned;
      // «Tutti i libri» si divide come lo Scaffale quando si guarda la libreria nell'ordine normale.
      const split = !wish && !audio && viewKind !== 'shelf' && !q && !grouped && !seriesPage && !authorPage;
      // Nella pagina di una serie i volumi mancanti compaiono come posti vuoti: «Manca il n. 3».
      const shown = seriesPage ? withGaps(books) : books;
      homeOrder = null;
      azOn = false;
      $('list').innerHTML = home ? (sections ? railsHtml(owned) : '') + (split ? homeGroupsHtml(books, true) : shelfRowsHtml(shown))
        : viewKind === 'grid' ? books.map(gridCellHtml).join('')
        : viewKind === 'shelf' ? shelvesHtml(wish ? books : books.filter(hasPaper), wish, grouped ? (groupBy === 'owner' ? 'owner' : 'genre') : '')
        : (sections ? listSectionsHtml(owned) : '') + (split ? homeGroupsHtml(books, false) : shown.map((b) => (b.ghost ? `<div class="book ghost-row"><span class="cover">${b.num}</span><span class="book-info"><span class="book-title">Manca il n. ${b.num}</span><span class="book-author">Non è tra i vostri libri</span></span></div>` : bookRowHtml(b, `data-id="${esc(b.id)}"`))).join(''));
      if (homeOrder) books = homeOrder;
    }
  }
  if (authorPage && total) $('list').insertAdjacentHTML('beforeend', claudeAuthorHtml(authorPage.slice(7)) + authorMoreHtml(authorPage.slice(7)));
  // Nei desideri, senza ricerca né lista scelta, in cima c'è «Da scoprire».
  // I vostri desideri in cima, sempre sott'occhio; «Da scoprire» sotto.
  visibleIds = books.map((b) => b.id);
  $('btn-back').hidden = !backTo;
  const showing = total && books.length;
  const homeShelves = showing && !wish && !audio && viewKind === 'grid' && !grouped;
  $('list').className = 'list' + (lib && showing ? ' grouped z' + gridZoom : homeShelves ? ' home z' + gridZoom : showing && viewKind === 'shelf' ? ' shelves' : showing && grouped ? ' grouped z' + gridZoom : showing && viewKind === 'grid' ? ' grid z' + gridZoom : '');
  // Il pulsante dice a parole la vista attuale; toccandolo si apre l'elenco delle tre viste.
  // Solo i simboli: copertine e lista, un tocco per passare dall'una all'altra.
  $('view-cycle').innerHTML = ['grid', 'list'].map((k) => `<button data-view="${k}" class="${k === viewKind ? 'on' : ''}" aria-pressed="${k === viewKind}" aria-label="${VIEWS[k][0]}"><svg viewBox="0 0 24 24" aria-hidden="true">${VIEWS[k][1]}</svg></button>`).join('');
  $('view-cycle').hidden = viewKind === 'shelf';
  $('btn-shelf').classList.toggle('on', viewKind === 'shelf');
  $('btn-shelf').setAttribute('aria-pressed', viewKind === 'shelf');
  $('btn-shelf').setAttribute('aria-label', viewKind === 'shelf' ? 'Chiudi lo scaffale' : 'Scaffale');
  $('view-menu').innerHTML = ['grid', 'list'].map((k) => `<button data-view="${k}" class="${k === viewKind ? 'on' : ''}">
      <svg viewBox="0 0 24 24" aria-hidden="true">${VIEWS[k][1]}</svg>
      <span><b>${VIEWS[k][0]}</b><small>${VIEWS[k][2]}</small></span>
    </button>`).join('');
  $('shelf-sort').hidden = viewKind !== 'shelf' || wish || audio || grouped;
  $('btn-arrange').hidden = viewKind !== 'shelf' || wish || audio || !owned.length;
  for (const b of document.querySelectorAll('#shelf-sort [data-sort]')) b.classList.toggle('on', b.dataset.sort === shelfSort);
}

/* Se una copertina non si carica, al suo posto compare l'iniziale del titolo. */
document.addEventListener('error', (e) => {
  const el = e.target;
  if (!el || el.tagName !== 'IMG' || !el.dataset.initial || !el.parentNode) return;
  const box = el.parentNode;
  if (el.dataset.ph && box.classList.contains('cover')) {
    box.classList.add('ph-cover');
    box.style.background = el.dataset.color; box.style.color = inkOn(el.dataset.color);
    box.innerHTML = el.dataset.ph;
  } else box.textContent = el.dataset.initial;
}, true);

/* ================= ANTEPRIMA RAPIDA ================= */

let peekId = '';

function openPeek(id, anchor) {
  if (selecting) return;
  const b = state.books.find((x) => x.id === id);
  if (!b) return;
  peekId = id;
  const color = bookColor(b);
  const peek = $('peek');
  peek.style.setProperty('--book', color);
  peek.style.setProperty('--book-ink', inkOn(color));
  const place = b.shelf ? b.shelf + (b.shelfRow ? ', ripiano ' + b.shelfRow : '') : '';
  const facts = [
    ['Genere', (b.genres || []).join(', ')], ['Dove sta', place], ['Di chi è', ownersOf(b).join(', ')],
    ['Lettura', STATUS[b.status] || ''], ['Lista', b.list || ''], ['Prezzo', b.list && Number(b.price) > 0 ? euro(b.price) : ''], ['In prestito a', b.loanTo || ''],
  ].filter(([, v]) => v);
  $('peek-card').innerHTML = `
    <div class="peek-main">
      ${coverHtml(b)}
      <div class="peek-text">
        <strong>${esc(b.title || 'Senza titolo')}</strong>
        ${b.authors ? `<span>${esc(b.authors)}</span>` : ''}
        ${votesHtml(b)}
      </div>
    </div>
    ${facts.length ? `<dl class="peek-facts">${facts.map(([k, v]) => `<div><b>${k}:</b> ${esc(v)}</div>`).join('')}</dl>` : ''}
    <button class="btn primary wide" id="peek-open">Apri la scheda</button>`;
  peek.classList.toggle('float', Boolean(anchor));
  peek.hidden = false;
  if (anchor) {
    // Sul PC il riquadro si mette accanto alla copertina, senza coprirla.
    const r = anchor.getBoundingClientRect();
    const card = $('peek-card').getBoundingClientRect();
    const left = r.right + 12 + card.width < window.innerWidth ? r.right + 12 : Math.max(8, r.left - card.width - 12);
    peek.style.left = left + 'px';
    peek.style.top = Math.max(8, Math.min(r.top, window.innerHeight - card.height - 8)) + 'px';
  } else {
    peek.style.left = '';
    peek.style.top = '';
  }
}

function closePeek() { $('peek').hidden = true; peekId = ''; }

/* ================= SCHEDA DA LEGGERE ================= */

let viewId = '';
/* Arrivando da un'etichetta della scheda, l'elenco si divide in gruppi:
   i libri di una persona per genere, i libri di un genere per persona. */
let groupBy = '';   // 'genre' oppure 'owner'
let groupFor = '';  // il filtro a cui il raggruppamento è legato: se il filtro cambia, i gruppi spariscono
let backTo = null; // da dove si è partiti toccando un'etichetta: serve al tasto Indietro
let visibleIds = []; // i libri mostrati nell'elenco, nel loro ordine: serve per passare al successivo
const itDate = (d) => { const t = new Date(d); return isNaN(t) ? d : t.toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' }); };

const LANGS = { it: 'Italiano', en: 'Inglese', fr: 'Francese', es: 'Spagnolo', de: 'Tedesco', pt: 'Portoghese', ja: 'Giapponese' };

/* I libri salvati prima della versione 23 non hanno la trama: la si cerca una volta sola, aprendo la scheda. */
async function fetchPlot(book) {
  if (book.plot || book.plotTried || !book.isbn) return;
  book.plotTried = true;
  try {
    const data = await lookupGoogle(book.isbn);
    if (data && data.description) book.plot = data.description;
    if (data && data.lang && !book.lang) book.lang = data.lang;
  } catch (e) { book.plotTried = false; /* senza rete si riprova la prossima volta */ }
  saveState();
  if (book.plot && viewId === book.id && !$('view').hidden) renderView(book);
}

/* ================= PREZZI (v80) =================
   Il prezzo di copertina lo cerca il Bibliotecario da solo, una volta per libro.
   «Confronta prezzi» mostra il prezzo di oggi su Amazon, IBS, Feltrinelli e Mondadori, con il più basso in evidenza;
   il risultato resta valido per qualche giorno, poi si può aggiornare. */
const PRICE_DAYS = 3;
const priceKey = (x) => x.isbn || norm((x.title || '') + ' ' + firstAuthor(x.authors));
let priceCache = (() => { try { return JSON.parse(localStorage.getItem('libreria.prices') || '{}'); } catch (e) { return {}; } })();
const priceBusy = new Set();
const isStored = (x) => state.books.includes(x);
const pricesOf = (x) => (isStored(x) ? x.prices : priceCache[priceKey(x)]) || null;
// Nei desideri il «Prezzo» della scheda è già quello di copertina (serve per i totali delle liste).
const coverPriceOf = (x) => Number(x.coverPrice) || (x.list ? Number(x.price) : 0) || Number((pricesOf(x) || {}).copertina) || 0;
function setCoverPrice(x, v) { if (!v) return; if (!Number(x.coverPrice)) x.coverPrice = v; if (x.list && !(Number(x.price) > 0)) x.price = String(v); }
/* (v99) Prezzo di copertina che risulta dalla ricerca nei negozi: quello dell'editore se c'è, altrimenti
   il più alto fra i negozi (un negozio può scontare, non vendere sopra il prezzo di copertina). */
function foundCover(p) {
  if (!p) return 0;
  const shops = (p.negozi || []).map((n) => Number(n.prezzo)).filter((v) => v > 0);
  const top = shops.length ? Math.max(...shops) : 0, c = Number(p.copertina) || 0;
  return c ? (c >= top ? c : top) : top;
}
/* C'è un'incongruenza? Con il prezzo dell'editore basta una differenza di 10 centesimi; se c'è solo quello
   dei negozi conta soltanto se è più alto del nostro (più basso è un normale sconto). */
function priceMismatch(x) {
  const p = pricesOf(x), mine = coverPriceOf(x), v = foundCover(p);
  if (!p || !mine || !v || Math.abs(v - mine) < 0.1 || Number(x.priceKept) === v) return null;
  if (!Number(p.copertina) && v < mine) return null;
  return { mine, found: v, sure: Number(p.copertina) === v, ebook: (p.negozi || []).some((n) => /ebook/i.test(String(n.url || ''))) };
}
function applyFoundPrice(x) {
  const m = priceMismatch(x);
  if (!m) return;
  const prev = { price: x.price, coverPrice: x.coverPrice };
  const commit = () => { if (isStored(x)) { x.updatedAt = Date.now(); saveState(); renderList(); } rerenderPrices(x); };
  x.coverPrice = m.found;
  if (x.list) x.price = String(m.found); // nei desideri è il prezzo che conta nei totali; nei vostri «Prezzo pagato» non si tocca
  commit();
  toast('Prezzo aggiornato: ' + euro(m.mine) + ' → ' + euro(m.found), 'Annulla', () => { Object.assign(x, prev); commit(); });
}
function keepMyPrice(x) {
  const m = priceMismatch(x);
  if (!m) return;
  x.priceKept = m.found; // non lo richiede più, finché la ricerca non trova un prezzo diverso
  if (isStored(x)) { x.updatedAt = Date.now(); saveState(); }
  rerenderPrices(x);
}
function priceFixHtml(x) {
  const m = priceMismatch(x);
  if (!m) return '';
  return `<div class="price-fix" role="status"><p><b>Il prezzo non torna</b>Nell'app è ${euro(m.mine)}, ${m.sure ? 'il prezzo di copertina trovato è' : 'nei negozi si trova a'} ${euro(m.found)}.</p>
    ${m.ebook ? '<p class="hint">L\'ISBN di questa scheda sembra quello dell\'ebook: se volete il libro di carta, correggetelo con «Modifica».</p>' : ''}
    <button type="button" class="btn primary wide" data-price-fix>Aggiorna a ${euro(m.found)}</button>
    <button type="button" class="link-btn" data-price-keep>Lascia ${euro(m.mine)}</button></div>`;
}
function savePriceCache() {
  const keep = Object.entries(priceCache).filter(([, v]) => Date.now() - (v.at || 0) < 30 * 864e5).slice(-150);
  priceCache = Object.fromEntries(keep);
  try { localStorage.setItem('libreria.prices', JSON.stringify(priceCache)); } catch (e) { /* pieno: pazienza */ }
}
function rerenderPrices(x) {
  if (!$('view').hidden && viewId && x.id === viewId) renderView(x);
  if (typeof suggOpen !== 'undefined' && suggOpen === x && !$('sugg').hidden) renderSugg();
}
async function comparePrices(x) {
  const k = priceKey(x);
  if (priceBusy.has(k) || !canCoverAI()) { if (!canCoverAI()) toast('Per confrontare i prezzi serve la libreria online.'); return; }
  priceBusy.add(k); rerenderPrices(x);
  try {
    const r = await askClaude({ azione: 'prezzi', titolo: x.title, autore: firstAuthor(x.authors), editore: x.publisher || '', isbn: x.isbn || '' });
    if (!r || !r.ok) throw new Error((r && r.error) || 'nessuna risposta');
    const p = { at: Date.now(), copertina: r.copertina || null, negozi: r.negozi || [] };
    setCoverPrice(x, r.copertina);
    if (isStored(x)) { x.prices = p; x.updatedAt = Date.now(); saveState(); } else { priceCache[k] = p; savePriceCache(); }
    if (!p.negozi.some((n) => n.prezzo)) toast('Non ho trovato prezzi per questo libro nei negozi.');
  } catch (e) { toast('Il Bibliotecario non ha risposto: riprova tra poco.'); }
  priceBusy.delete(k); rerenderPrices(x);
}
/* Prezzo di copertina: una ricerca leggera, una volta sola per libro. */
async function ensureCoverPrice(x) {
  if (!x || !x.title || coverPriceOf(x) || x.coverPriceTried || !canCoverAI()) return;
  x.coverPriceTried = true;
  try {
    const r = await askClaude({ azione: 'prezzi', titolo: x.title, autore: firstAuthor(x.authors), editore: x.publisher || '', isbn: x.isbn || '', solo_copertina: true });
    if (r && r.ok && r.copertina) setCoverPrice(x, r.copertina);
  } catch (e) { x.coverPriceTried = false; return; }
  if (isStored(x)) { x.updatedAt = Date.now(); saveState(); }
  rerenderPrices(x);
}
/* In sottofondo, piano piano: i libri dei desideri senza prezzo di copertina (servono per i regali). */
let coverPriceQueueOn = false;
async function coverPriceQueue() {
  if (coverPriceQueueOn || !canCoverAI()) return;
  coverPriceQueueOn = true;
  try {
    for (let n = 0; n < 15; n++) {
      const b = state.books.find((x) => x.list && x.title && !coverPriceOf(x) && !x.coverPriceTried);
      if (!b) break;
      await ensureCoverPrice(b);
      await new Promise((r) => setTimeout(r, 4000));
    }
  } finally { coverPriceQueueOn = false; }
}
function pricesHtml(x, label) {
  const links = storeLinks(x);
  if (!links.length) return '';
  const p = pricesOf(x), busy = priceBusy.has(priceKey(x));
  const cp = coverPriceOf(x);
  const head = `<p class="view-label">${label}</p>${cp ? `<p class="price-cover">Prezzo di copertina <b>${euro(cp)}</b></p>` : ''}`;
  if (busy) return head + `<p class="hint claude-wait">✨ Il Bibliotecario confronta i prezzi nei negozi…</p>`;
  if (!p || !(p.negozi || []).length) {
    return head + `<div class="stores">${links.map(([name, url]) => `<a href="${esc(url)}" target="_blank" rel="noopener">${name}</a>`).join(' ')}</div>
      <button type="button" class="btn ghost wide price-btn" data-prices>Confronta prezzi</button>`;
  }
  const vals = p.negozi.map((n) => Number(n.prezzo)).filter((v) => v > 0);
  const best = vals.length ? Math.min(...vals) : 0;
  const fresh = Date.now() - p.at < PRICE_DAYS * 864e5;
  const day = new Date(p.at).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
  return head + `<div class="price-list">${links.map(([name, url]) => {
      const n = p.negozi.find((y) => y.negozio === name) || {};
      const v = Number(n.prezzo), isBest = v > 0 && v === best && vals.length > 1;
      const off = v > 0 && cp && v < cp ? Math.round((1 - v / cp) * 100) : 0;
      return `<a class="price-row${isBest ? ' best' : ''}" href="${esc(n.url || url)}" target="_blank" rel="noopener">
        <span class="price-store">${name}${isBest ? '<span class="price-tag">il più basso</span>' : ''}</span>
        <span class="price-val">${v > 0 ? euro(v) : '<span class="hint">non trovato</span>'}${off ? `<small>−${off}%</small>` : ''}</span></a>`;
    }).join('')}</div>${priceFixHtml(x)}
    <p class="hint price-when">Prezzi del ${day}${fresh ? '' : ', possono essere cambiati'} · <button type="button" class="link-btn" data-prices>Cerca di nuovo</button></p>`;
}

function openView(book) {
  readsEditing = false;
  fetchPlot(book);
  ensureCoverPrice(book);
  renderView(book);
  show('view');
  $('view-body').scrollTop = 0;
}

/* Le letture del libro nella scheda: chi, dal, al. Si correggono qui (le date le mette l'app da sola). */
let readsEditing = false;
function readsHtml(b) {
  if (b.list) return '';
  const L = readsOf(b);
  if (!L.length && !readsEditing) return b.status === 'read' || b.status === 'reading' ? `<button class="link-btn reads-add" data-act="reads-edit">＋ Aggiungi le date di lettura</button>` : '';
  const line = (r) => `${r.who ? esc(r.who) + ' · ' : ''}${r.start ? 'dal ' + fmtDay(r.start) : 'inizio non segnato'}${r.end ? ' al ' + fmtDay(r.end) + (r.start ? ' · ' + daysBetween(r.start, r.end) + (daysBetween(r.start, r.end) === 1 ? ' giorno' : ' giorni') : '') : ' · in corso'}`;
  if (!readsEditing) return `<p class="view-label">Letture <button class="link-btn" data-act="reads-edit">Correggi</button></p>
    <ul class="reads">${L.map((r) => `<li>${line(r)}</li>`).join('')}</ul>`;
  const who = (r) => `<select data-r="${esc(r.id)}" data-f="who"><option value="">Chi?</option>${state.owners.map((o) => `<option${o === r.who ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  return `<p class="view-label">Letture <button class="link-btn" data-act="reads-done">Fatto</button></p>
    <div class="reads-edit">${L.map((r) => `<div class="reads-row">${who(r)}
      <label>Dal <input type="date" data-r="${esc(r.id)}" data-f="start" value="${esc(r.start || '')}"></label>
      <label>Al <input type="date" data-r="${esc(r.id)}" data-f="end" value="${esc(r.end || '')}"></label>
      <button class="link-btn danger" data-act="reads-del" data-r="${esc(r.id)}">Togli</button></div>`).join('')}
      <button class="link-btn" data-act="reads-new">＋ Aggiungi una lettura</button></div>`;
}

const PEN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 3L8 18.5 4 20z"/></svg>';
function renderView(b) {
  viewId = b.id;
  tintBook(bookColor(b));
  // Ogni etichetta porta all'elenco filtrato per quella voce. Nei desideri è attiva solo la lista.
  const own = isOwned(b);
  const tags = [...(b.list ? [[b.list, 'list:' + b.list]] : []),
    ...(b.genres || []).map((g) => [g, own ? 'genre:' + g : '']),
    ...ownersOf(b).map((o) => [o, own ? 'owner:' + o : '']),
    ...(mediaOf(b).length > 1 || !hasPaper(b) ? mediaOf(b).map((m) => [MEDIA[m], own ? 'media:' + m : '']) : []),
    ...(b.theme ? [['Tema: ' + b.theme, own ? 'theme:' + b.theme : '']] : []),
    ...(b.series ? [['Serie: ' + b.series + (seriesNumOf(b) ? ' · n. ' + seriesNumOf(b) : ''), own ? 'series:' + b.series : '']] : []),
    ...(b.shelf ? [[b.shelf + (b.shelfRow ? ', ripiano ' + b.shelfRow : ''), own ? 'place:' + b.shelf : '']] : [])];
  const facts = [
    ['Letto nel', b.status === 'read' && b.readAt ? showRead(b.readAt) : ''],
    ['In lettura da', b.status === 'reading' && b.startedAt ? new Date(b.startedAt).toLocaleDateString('it-IT', { month: 'long', year: 'numeric' }) : ''],
    ['Casa editrice', b.publisher], ['Anno di questa edizione', b.year], ['Pagine', b.pages],
    ['Serie', b.series ? b.series + (b.seriesNum ? ', n. ' + b.seriesNum : '') : ''],
    ['Edizione', b.edizione], ['Formato', b.format],
    ['Regalato il', b.regalatoIl ? itDate(b.regalatoIl) : ''], ['Comprato il', b.boughtAt ? itDate(b.boughtAt) : ''], [b.list ? 'Prezzo di copertina' : 'Prezzo pagato', Number(b.price) > 0 ? euro(b.price) : ''],
    ['Lingua', LANGS[b.lang] || ''],
    ['ISBN', b.isbn],
  ].filter(([, v]) => v);
  const links = storeLinks(b);
  $('view-body').innerHTML = `
    <div class="hero">
      <div class="hero-main">
        ${coverHtml(b, true)}
        <div class="hero-text">
          <h2>${esc(b.title || 'Senza titolo')}</h2>
          ${b.subtitle ? `<span class="hero-sub">${esc(b.subtitle)}</span>` : ''}
          ${b.authors ? `<span class="hero-author">${authorsOf(b).map((a) => (own ? `<button class="author-link" data-goto="author:${esc(a)}">${esc(a)}</button>` : esc(a))).join(', ')}</span>` : ''}
          ${votesHtml(b)}
        </div>
      </div>
      ${tags.length ? `<div class="hero-tags">${tags.map(([label, go]) => go ? `<button class="tag" data-goto="${esc(go)}">${esc(label)}</button>` : `<span class="tag still">${esc(label)}</span>`).join('')}</div>` : ''}
    </div>
    ${!canRead(b) ? '' : `<div class="seg view-status" role="group" aria-label="Lettura">${Object.keys(STATUS).map((k) => `<button data-status="${k}" class="${b.status === k ? 'on' : ''}" aria-pressed="${b.status === k}">${STATUS[k]}</button>`).join('')}</div>`}
    ${voteOf(b, '') && raters().length ? `<div class="vote-ask"><p>Di chi è il voto ${fmtRating(voteOf(b, ''))}?</p><div class="chips">${raters().map((o) => `<button type="button" class="chip" data-vote-is="${esc(o)}">${esc(o)}</button>`).join('')}</div></div>` : ''}
    ${canRead(b) && meNow() && !voteOf(b, meNow()) && !voteOf(b, '') && (b.status === 'read' || Object.keys(votesOf(b)).length) ? '<button class="btn ghost wide vote-mine" data-act="vote">Dai il tuo voto</button>' : ''}
    ${canRead(b) && b.status === 'reading' ? `<button class="btn primary wide diary-open" data-act="diary">${PEN_ICON}Mentre leggi: frasi e pensieri</button>` : ''}
    ${isLib(b) ? `<p class="banner lib-banner ${libDue(b) ? libDue(b).cls : ''}" style="margin-top:16px">Dalla biblioteca${b.presoIl ? ', preso il ' + esc(itDate(b.presoIl)) : ''}. ${b.restituitoIl ? 'Restituito il ' + esc(itDate(b.restituitoIl)) + '.' : libDue(b) ? esc(libDue(b).label) + (libDue(b).n >= 2 ? '' : '') + '.' : ''}</p>` : ''}
    ${b.daBiblio && !isLib(b) ? `<p class="hint was-lib">${esc(libLine(b))}</p>` : ''}
    ${b.loanTo ? `<p class="banner" style="margin-top:16px">In prestito a ${esc(b.loanTo)}${b.loanDate ? ' dal ' + esc(itDate(b.loanDate)) : ''}.</p>` : ''}
    ${b.plot ? `<p class="view-label">Trama</p><p class="plot${b.plot.length > 320 ? ' clamp' : ''}" id="view-plot">${esc(b.plot)}</p>${b.plot.length > 320 ? '<button class="link-btn" data-act="plot">Leggi tutto</button>' : ''}` : ''}
    ${facts.length ? `<dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
    ${b.notes ? `<p class="view-label">Commento e note</p><p class="view-comment">${esc(b.notes)}</p>` : ''}
    ${editionsHtml(b)}
    ${readsHtml(b)}
    ${thoughtsHtml(b)}
    ${quotesHtml(b)}
    ${typeof imagesHtml === 'function' ? imagesHtml(b) : ''}
    ${links.length ? pricesHtml(b, isOwned(b) ? 'Prezzi nei negozi' : 'Dove comprarlo') : ''}
    ${b.list && claims[b.id] ? `<p class="view-claim">🎁 ${claimName(b.id) ? `Lo prende <strong>${esc(claimName(b.id))}</strong>` : 'Qualcuno ha già preso questo libro'}, dal link della lista.
      ${claimName(b.id) ? '' : '<button class="link-btn" data-act="reveal">Mostra chi</button>'}<button class="link-btn" data-act="unclaim">Rendilo di nuovo libero</button></p>` : ''}
    <div class="view-actions">
      ${b.loanTo ? '<button class="btn primary wide" data-act="returned">È tornato a casa</button>' : ''}
      ${isLib(b) && !b.restituitoIl ? `<button class="btn primary wide" data-act="lib-back">Restituito</button><button class="btn ghost wide" data-act="lib-renew">Rinnovato: altri ${LIB_DAYS} giorni</button>` : ''}
      ${isLib(b) && b.restituitoIl ? '<button class="btn ghost wide" data-act="lib-again">Ripreso in prestito</button>' : ''}
      ${isLib(b) ? '<button class="btn ghost wide" data-act="lib-own">Ora è vostro: comprato o regalato</button>' : ''}
      ${b.list ? '<button class="btn primary wide" data-act="bought">Comprato: sposta in libreria</button>' : ''}
      ${b.status === 'read' && !b.readAt ? '<button class="btn ghost wide" data-act="readdate">Aggiungi quando l\'hai letto</button>' : ''}
      ${b.list && !(Number(b.price) > 0) ? '<button class="btn ghost wide" data-act="price">Aggiungi il prezzo di copertina</button>' : ''}
      <button class="btn ghost wide" data-act="post-copy">Copia per il post</button>
      <div class="post-copy-box" id="post-copy-box" hidden>
        <p class="hint">Gli appunti non sono disponibili: tieni premuto nel riquadro, scegli «Seleziona tutto» e copia.</p>
        <textarea id="post-copy-text" rows="8" readonly aria-label="Testo per lo Studio caroselli"></textarea>
      </div>
    </div>`;
  if (typeof fotoFill === 'function') fotoFill($('view-body'));
}

/* «Copia per il post» (v89, formato v2 dalla v90): i dati del libro in JSON per lo Studio caroselli (post Instagram).
   Solo lettura dei dati già presenti; niente trama (è dell'editore); la copertina solo se è un indirizzo https;
   niente proprietari, prestiti, prezzi, ISBN o codici a barre. */
function postJson(b) {
  const r = ownVote(b);
  const done = readsOf(b).filter((x) => x.end).sort((x, y) => String(y.end).localeCompare(String(x.end)))[0];
  const data = {
    formato: 'libreria-post',
    v: 2,
    titolo: b.title || '',
    autore: b.authors || '',
    anno: String(b.year || ''),
    genere: (b.genres || []).join(', '),
    tema: b.theme || '',
    // Sempre su 10, a un decimale e con la virgola, qualunque scala usi chi ha il telefono (3,2 stelle → «6,4»).
    voto10: r > 0 ? (Math.round(r * 20) / 10).toFixed(1).replace('.', ',') : '',
    giudizio: b.notes || '',
    parere: b.parere || '',
    consiglio: b.consiglio || '',
    motivoVoto: b.motivoVoto || '',
    parolaVoto: String(b.parolaVoto || '').slice(0, 24),
    personaggi: b.personaggi || '',
    pagine: String(b.pages || ''),
    editore: b.publisher || '',
    // Solo un indirizzo https; una copertina salvata nell'app (data:) resta fuori.
    // (le vecchie copertine in http si passano in https, come fa l'app quando le mostra)
    copertina: /^https?:\/\//i.test(String(b.cover || '')) ? String(b.cover).replace(/^http:/i, 'https:') : '',
    letto: { da: done ? done.start || '' : '', a: done ? done.end || '' : '', chi: done ? done.who || '' : '' },
    citazioni: quotesOf(b).map((q) => ({ testo: q.text || '', pagina: String(q.page || ''), chi: q.who || '' })),
  };
  return JSON.stringify(data, null, 2);
}
async function copyForPost(b) {
  const text = postJson(b);
  try {
    if (!navigator.clipboard || !window.isSecureContext) throw new Error('appunti non disponibili');
    await navigator.clipboard.writeText(text);
    $('post-copy-box').hidden = true;
    toast('Copiato. Incollalo nello Studio caroselli.');
  } catch (e) {
    // Senza appunti: il testo in un riquadro, già selezionato, da copiare a mano.
    $('post-copy-text').value = text;
    $('post-copy-box').hidden = false;
    $('post-copy-text').focus();
    $('post-copy-text').select();
  }
}

/* Citazioni (v78): la frase, la pagina, chi l'ha salvata e quando, e un pensiero facoltativo.
   Si aggiungono scrivendo o fotografando la pagina (il Bibliotecario legge il testo e si toccano le righe da tenere). */
let quoteOpen = false, quoteEditId = '';
const quotesOf = (b) => (Array.isArray(b.quotes) ? b.quotes : []);
const meNow = () => { const me = pref('libreria.me', ''); return state.owners.includes(me) ? me : ''; };
const quoteDay = (at) => (at ? new Date(at).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' }) : '');
const quoteMeta = (q) => [q.page ? 'p. ' + q.page : '', q.who || '', quoteDay(q.at)].filter(Boolean).join(' · ');
function quotesHtml(b) {
  const qs = [...quotesOf(b)].sort((x, y) => (y.at || 0) - (x.at || 0));
  const edit = quoteEditId && qs.find((q) => q.id === quoteEditId);
  const form = `<div class="quote-form">
      <textarea id="quote-text" rows="3" placeholder="La frase che vuoi ricordare">${edit ? esc(edit.text) : ''}</textarea>
      <textarea id="quote-note" rows="2" placeholder="Il mio pensiero (facoltativo): perché ti ha colpito">${edit ? esc(edit.note || '') : ''}</textarea>
      <div class="row"><input id="quote-page" type="text" inputmode="numeric" placeholder="Pagina" aria-label="Pagina" value="${edit ? esc(edit.page || '') : ''}"><button class="btn ghost" data-act="quote-cancel">Annulla</button><button class="btn primary" data-act="quote-save">Salva</button></div>
    </div>`;
  return `<p class="view-label">Citazioni${qs.length ? ' · ' + qs.length : ''}</p>
    ${quoteOpen && !edit ? form : `<div class="quote-add">
      <label class="btn primary quote-photo-btn"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>Fotografa<input type="file" id="quote-photo" accept="image/*" capture="environment" hidden></label>
      <button class="btn ghost" data-act="quote-add"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 3L8 18.5 4 20z"/></svg>Scrivi</button>
    </div>`}
    ${qs.map((q) => (edit && q.id === edit.id ? form : `<blockquote class="quote"><p>«${esc(q.text.replace(/^[«"“]+|[»"”]+$/g, ''))}»</p>
      ${q.note ? `<div class="quote-note">${esc(q.note)}</div>` : ''}
      <footer><span>${esc(quoteMeta(q))}</span><span class="quote-btns"><button class="link-btn" data-act="quote-card" data-quote="${esc(q.id)}">Condividi</button><button class="link-btn" data-act="quote-edit" data-quote="${esc(q.id)}">Modifica</button><button class="link-btn" data-act="quote-del" data-quote="${esc(q.id)}" aria-label="Elimina la citazione">Elimina</button></span></footer></blockquote>`)).join('')}`;
}
function addQuote(b, text, page, note) {
  b.quotes = [...quotesOf(b), { id: newId(), text, page: String(page || '').trim(), note: String(note || '').trim(), who: meNow(), at: Date.now() }];
  b.updatedAt = Date.now();
  saveState();
}

/* ---------- «Mentre leggi» (v103) ----------
   Un foglio solo per chi ha il libro in mano: si scrive (o si detta, o si fotografa la pagina) e poi si tocca che cos'è:
   una frase, un pensiero, un personaggio. Il tocco salva. Tutto finisce nella scheda del libro:
   frasi → citazioni; personaggi → «Personaggi»; pensieri → b.pensieri = [{ id, text, page, who, at }],
   che a fine libro si ritrovano accanto a «Cosa mi è rimasto». */
let diaryId = '';
const thoughtsOf = (b) => (Array.isArray(b.pensieri) ? b.pensieri : []);
const peopleOf = (b) => String(b.personaggi || '').split(',').map((x) => x.trim()).filter(Boolean);
function openDiary(b) {
  if (!b) { const L = readingNow(); b = L[0]; }
  if (!b) return toast('Nessun libro in corso: segnane uno «In corso» e qui raccogli frasi e pensieri.');
  diaryId = b.id;
  $('diary-text').value = '';
  $('diary-page').value = '';
  renderDiary();
  show('diary');
  $('diary-body').scrollTop = 0;
}
function renderDiary() {
  const b = state.books.find((x) => x.id === diaryId);
  if (!b) return hide('diary');
  const others = readingNow().filter((x) => x.id !== b.id).slice(0, 5);
  $('diary-book').innerHTML = `${coverHtml(b, true)}<div><b>${esc(b.title || 'Senza titolo')}</b><span>${esc(firstAuthor(b.authors) || '')}</span></div>
    ${others.length ? `<div class="diary-others">${others.map((x) => `<button type="button" data-diary-book="${esc(x.id)}" aria-label="Passa a ${esc(x.title)}">${coverHtml(x, true)}</button>`).join('')}</div>` : ''}`;
  diaryImages(b);
  const day = today(), isToday = (at) => at && new Date(at).toDateString() === new Date(day + 'T12:00:00').toDateString();
  const rows = [...quotesOf(b).map((q) => ({ k: 'quote', id: q.id, at: q.at || 0, t: '«' + q.text.replace(/^[«"“]+|[»"”]+$/g, '') + '»', page: q.page, who: q.who })),
    ...thoughtsOf(b).map((p) => ({ k: 'think', id: p.id, at: p.at || 0, t: p.text, page: p.page, who: p.who }))].sort((x, y) => y.at - x.at);
  const ppl = peopleOf(b);
  $('diary-list').innerHTML = `${ppl.length ? `<p class="view-label">Personaggi · ${ppl.length}</p><div class="chips">${ppl.map((p, i) => `<button type="button" class="chip" data-diary-del="who" data-k="${i}" aria-label="Togli ${esc(p)}">${esc(p)} <small>✕</small></button>`).join('')}</div>` : ''}
    ${rows.length ? `<p class="view-label">Raccolto finora · ${rows.length}</p>${rows.map((r) => `<div class="diary-row ${r.k}"><p>${esc(r.t)}</p><span>${esc([r.k === 'quote' ? 'Frase' : 'Pensiero', r.page ? 'p. ' + r.page : '', r.who || '', isToday(r.at) ? 'oggi' : quoteDay(r.at)].filter(Boolean).join(' · '))}</span><button type="button" class="link-btn" data-diary-del="${r.k}" data-k="${esc(r.id)}" aria-label="Elimina">Elimina</button></div>`).join('')}`
    : ppl.length ? '' : '<p class="hint diary-empty">Qui trovi tutto quello che raccogli durante la lettura. A libro finito ti serve per la recensione e per il post.</p>'}`;
}
function diaryImages(b) {
  if (typeof imagesOf !== 'function') return;
  const L = [...imagesOf(b)].sort((x, y) => (y.at || 0) - (x.at || 0));
  $('diary-pics').innerHTML = L.length < FOTO_MAX ? fotoButtons() : '';
  $('diary-pics-list').innerHTML = L.length ? `<p class="view-label">Immagini · ${L.length} di ${FOTO_MAX}</p>` + fotoGrid(b, L) : '';
  fotoFill($('diary-pics-list'));
}
function diaryAdd(kind) {
  const b = state.books.find((x) => x.id === diaryId), text = $('diary-text').value.trim(), page = $('diary-page').value.trim();
  if (!b) return;
  if (!text) { $('diary-text').focus(); return toast(kind === 'who' ? 'Scrivi il nome del personaggio.' : 'Scrivi o detta qualcosa, poi tocca che cos\'è.'); }
  if (kind === 'quote') addQuote(b, text, page, '');
  else if (kind === 'think') b.pensieri = [...thoughtsOf(b), { id: newId(), text, page, who: meNow(), at: Date.now() }];
  else {
    const L = peopleOf(b);
    const fresh = text.split(/[,\n;]+/).map((x) => x.trim()).filter((x) => x && !L.some((y) => norm(y) === norm(x)));
    if (!fresh.length) return toast('C\'è già tra i personaggi.');
    b.personaggi = [...L, ...fresh].join(', ');
  }
  b.updatedAt = Date.now();
  // Il testo si toglie solo se il telefono l'ha davvero salvato.
  saveStateAsync().then((ok) => {
    if (!ok) return toast('NON salvato: il testo è ancora qui. Riprova.');
    if ($('diary-text').value.trim() === text) $('diary-text').value = '';
    renderDiary(); renderList();
    if (!$('view').hidden && viewId === b.id) renderView(b);
    toast(kind === 'quote' ? 'Frase salvata' : kind === 'think' ? 'Pensiero salvato' : 'Personaggio aggiunto');
  });
}
function thoughtsHtml(b) {
  const L = [...thoughtsOf(b)].sort((x, y) => (y.at || 0) - (x.at || 0));
  if (!L.length) return '';
  return `<p class="view-label">Pensieri durante la lettura · ${L.length}</p><ul class="reads thoughts">${L.map((p) => `<li>${esc(p.text)}<small>${esc(quoteMeta(p))}</small></li>`).join('')}</ul>`;
}
/* Si arriva qui anche da un collegamento: #leggi=<id del libro>, #biblioteca, #libro=<id>, #frase. */
function followLink() {
  const m = location.hash.match(/^#(leggi|libro|biblioteca|frase)(?:=(.+))?$/);
  if (!m) return;
  try { history.replaceState(history.state, '', location.pathname + location.search); } catch (e) { /* niente */ }
  const b = m[2] && state.books.find((x) => x.id === decodeURIComponent(m[2]));
  if (!$('book').hidden) return; // si sta compilando una scheda: non si copre
  if (m[1] === 'leggi') { goHome(); openDiary(b && canRead(b) ? b : null); }
  else if (m[1] === 'libro') { goHome(); if (b) openView(b); }
  else if (m[1] === 'biblioteca') { backTo = null; viewMode = 'lib'; if (viewKind === 'shelf') viewKind = 'grid'; renderList(); window.scrollTo(0, 0); }
  else goHome();
}

/* ---------- Cartolina della citazione (v81) ----------
   Un'immagine da 1080 pixel per le storie (9:16) o i post (4:5) di Instagram, o per WhatsApp.
   Cinque stili; si disegna su un canvas e si condivide con il menù del telefono. */
const QCARD_STYLES = [['sera', 'Sera'], ['libro', 'Colore'], ['carta', 'Carta'], ['evid', 'Pagina'], ['pop', 'Pop'], ['locandina', 'Locandina']];
let qcard = { bookId: '', quoteId: '', style: 'sera', format: 'story', img: null, url: '' };
function qcWrap(ctx, text, maxW) {
  const words = text.split(/\s+/).filter(Boolean), lines = [];
  let line = '';
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}
/* La frase va su più righe: si rimpicciolisce finché non sta nello spazio. */
function qcFit(ctx, text, font, size, lh, maxW, maxH, min = 18) {
  let sz = size, lines;
  for (;;) {
    ctx.font = font(sz);
    lines = qcWrap(ctx, text, maxW);
    if (lines.length * sz * lh <= maxH || sz <= min) break;
    sz -= 1;
  }
  return { lines, size: sz, h: lines.length * sz * lh };
}
function qcRound(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); }
function qcCover(ctx, b, img, x, y, w, h, fs) {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 6;
  qcRound(ctx, x, y, w, h, 4); ctx.fillStyle = bookColor(b); ctx.fill();
  ctx.restore();
  if (img) { ctx.save(); qcRound(ctx, x, y, w, h, 4); ctx.clip(); ctx.drawImage(img, x, y, w, h); ctx.restore(); return; }
  // Senza copertina: un segnaposto con titolo e autore.
  ctx.save(); ctx.fillStyle = inkOn(bookColor(b)); ctx.textBaseline = 'top';
  const t = qcFit(ctx, b.title || '', (z) => `italic 600 ${z}px Fraunces`, fs, 1.1, w - 14, h * 0.6, 7);
  let yy = y + h - 10 - t.h - fs;
  for (const l of t.lines) { ctx.fillText(l, x + 7, yy); yy += t.size * 1.1; }
  ctx.font = `600 ${Math.max(7, fs - 5)}px Figtree`; ctx.fillText(firstAuthor(b.authors).toUpperCase(), x + 7, yy + 4);
  ctx.restore();
}
/* Il simbolo dell'app, piccolo e sempre nello stesso angolo (in basso a destra), in ogni stile. */
let qcIcon = null;
function qcLoadIcon() {
  if (qcIcon) return Promise.resolve(qcIcon);
  return new Promise((resolve) => { const i = new Image(); i.onload = () => { qcIcon = i; resolve(i); }; i.onerror = () => resolve(null); i.src = 'icons/icon-192.png'; });
}
function qcMark(ctx, W, H, ink) {
  const s = 24, m = 44, x = W - m - s, y = H - m - s;
  ctx.save();
  ctx.globalAlpha = 0.85;
  ctx.font = '600 13px Figtree'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillStyle = ink;
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0.5px';
  ctx.fillText('Libreria', x - 8, y + s / 2 + 1);
  if (qcIcon) { qcRound(ctx, x, y, s, s, 6); ctx.clip(); ctx.drawImage(qcIcon, x, y, s, s); }
  ctx.restore();
}
function qcDraw(ctx, W, H, q, b, img, style) {
  qcDrawStyle(ctx, W, H, q, b, img, style);
  const light = { carta: 1, pop: 1 }[style];
  qcMark(ctx, W, H, light ? 'rgba(31,23,18,.85)' : (style === 'libro' ? inkOn(bookColor(b)) : '#F1E4CF'));
}
function qcDrawStyle(ctx, W, H, q, b, img, style) {
  const story = H > W * 1.5, text = q.text.replace(/^[«"“]+|[»"”]+$/g, '').trim();
  const author = firstAuthor(b.authors) || '', title = b.title || '';
  ctx.textBaseline = 'top'; ctx.textAlign = 'left';
  if (style === 'sera') {
    const pad = story ? 64 : 52;
    ctx.fillStyle = '#1F1712'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#E2A44B'; ctx.fillRect(pad, pad, W - 2 * pad, 3);
    const cw = story ? 70 : 58, ch = story ? 105 : 87, mark = story ? 70 : 56, gap = story ? 36 : 24;
    const f = qcFit(ctx, text, (z) => `italic 500 ${z}px Fraunces`, story ? 46 : 38, 1.25, W - 2 * pad, H - 2 * pad - mark - ch - 2 * gap - 60);
    let y = (H - (mark + gap + f.h + gap + ch)) / 2;
    ctx.fillStyle = '#E2A44B'; ctx.font = `500 ${story ? 150 : 120}px Fraunces`; ctx.fillText('“', pad - 4, y - (story ? 18 : 14));
    y += mark + gap;
    ctx.fillStyle = '#F1E4CF'; ctx.font = `italic 500 ${f.size}px Fraunces`;
    for (const l of f.lines) { ctx.fillText(l, pad, y); y += f.size * 1.25; }
    y += gap;
    qcCover(ctx, b, img, pad, y, cw, ch, story ? 12 : 10);
    ctx.fillStyle = '#F1E4CF'; ctx.font = `600 ${story ? 22 : 19}px Figtree`;
    const tl = qcWrap(ctx, title, W - 2 * pad - cw - 18).slice(0, 2);
    let ty = y + ch / 2 - (tl.length * (story ? 26 : 23) + (story ? 22 : 19)) / 2;
    for (const l of tl) { ctx.fillText(l, pad + cw + 18, ty); ty += story ? 26 : 23; }
    ctx.fillStyle = '#C9B79D'; ctx.font = `500 ${story ? 18 : 16}px Figtree`; ctx.fillText(author, pad + cw + 18, ty + 4);
    return;
  }
  if (style === 'libro') {
    const pad = story ? 60 : 48, bg = bookColor(b), ink = inkOn(bg);
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.fillRect(0, 0, W, H);
    const cw = story ? 170 : 104, ch = story ? 255 : 156, gap = story ? 40 : 22;
    ctx.font = `italic 500 10px Fraunces`;
    const f = qcFit(ctx, '«' + text + '»', (z) => `italic 500 ${z}px Fraunces`, story ? 42 : 32, 1.28, W - 2 * pad, H - 2 * pad - ch - 2 * gap - 90);
    const foot = story ? 80 : 66;
    let y = (H - (ch + gap + f.h + gap + foot)) / 2;
    qcCover(ctx, b, img, (W - cw) / 2, y, cw, ch, story ? 26 : 16);
    y += ch + gap;
    ctx.fillStyle = ink; ctx.textAlign = 'center'; ctx.font = `italic 500 ${f.size}px Fraunces`;
    for (const l of f.lines) { ctx.fillText(l, W / 2, y); y += f.size * 1.28; }
    y += gap;
    ctx.globalAlpha = 0.7; ctx.fillRect(W / 2 - 22, y, 44, 2); ctx.globalAlpha = 1;
    y += 14;
    ctx.font = `700 ${story ? 18 : 15}px Figtree`; if ('letterSpacing' in ctx) ctx.letterSpacing = '1.5px';
    ctx.fillText(author.toUpperCase(), W / 2, y); if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    ctx.globalAlpha = 0.85; ctx.font = `italic 400 ${story ? 20 : 17}px Fraunces`; ctx.fillText(title, W / 2, y + (story ? 28 : 24)); ctx.globalAlpha = 1;
    return;
  }
  if (style === 'carta') {
    const pad = story ? 72 : 56;
    ctx.fillStyle = '#F3EBDD'; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#C8B89C'; ctx.lineWidth = 1.5; ctx.strokeRect(pad / 2, pad / 2, W - pad, H - pad);
    const gap = story ? 34 : 22;
    const f = qcFit(ctx, text, (z) => `400 ${z}px Fraunces`, story ? 44 : 34, 1.3, W - 2 * pad, H - 2 * pad - 200);
    const foot = story ? 60 : 52;
    let y = (H - (f.h + gap + 22 + gap + foot)) / 2;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#2A2016'; ctx.font = `400 ${f.size}px Fraunces`;
    for (const l of f.lines) { ctx.fillText(l, W / 2, y); y += f.size * 1.3; }
    y += gap;
    ctx.fillStyle = '#C8B89C'; ctx.fillRect(W / 2 - 64, y + 11, 40, 1); ctx.fillRect(W / 2 + 24, y + 11, 40, 1);
    ctx.fillStyle = '#8A6A3E'; ctx.font = `400 20px Fraunces`; ctx.fillText('✦', W / 2, y);
    y += 22 + gap;
    ctx.fillStyle = '#2A2016'; ctx.font = `600 ${story ? 19 : 16}px Figtree`; if ('letterSpacing' in ctx) ctx.letterSpacing = '2.5px';
    ctx.fillText(author.toUpperCase(), W / 2, y); if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    ctx.fillStyle = '#5C4A35'; ctx.font = `italic 400 ${story ? 21 : 18}px Fraunces`; ctx.fillText(title, W / 2, y + (story ? 30 : 26));
    return;
  }
  if (style === 'evid') {
    const pad = story ? 56 : 44, m = pad - 20, footH = story ? 44 : 38;
    ctx.fillStyle = '#2B211A'; ctx.fillRect(0, 0, W, H);
    const px = m, py = m, pw = W - 2 * m, ph = H - 2 * m - footH;
    ctx.save();
    ctx.translate(W / 2, py + ph / 2); ctx.rotate(-1.2 * Math.PI / 180); ctx.translate(-W / 2, -(py + ph / 2));
    ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 40; ctx.shadowOffsetY = 14;
    qcRound(ctx, px, py, pw, ph, 6); ctx.fillStyle = '#F2E8D6'; ctx.fill();
    ctx.shadowColor = 'transparent';
    const inner = pw - 2 * (pad - 6), barH = story ? 7 : 6, barG = story ? 21 : 16;
    const f = qcFit(ctx, text, (z) => `500 ${z}px Fraunces`, story ? 38 : 29, 1.45, inner - 8, ph - 2 * pad - 8 * (barH + barG));
    const nb = story ? 6 : 3, na = story ? 5 : 3;
    const total = nb * (barH + barG) + 6 + f.h + 6 + na * (barH + barG);
    let y = py + (ph - total) / 2;
    // Le righe intorno: sottili e chiare, come testo sfocato che si intravede.
    const bars = (n, widths) => { for (let i = 0; i < n; i++) { ctx.fillStyle = 'rgba(120,98,70,.16)'; qcRound(ctx, px + pad - 6, y, inner * widths[i % widths.length], barH, 3); ctx.fill(); y += barH + barG; } };
    bars(nb, [0.96, 0.92, 0.98, 0.88, 0.95, 0.7]);
    y += 6;
    ctx.font = `500 ${f.size}px Fraunces`;
    for (const l of f.lines) {
      const w = ctx.measureText(l).width;
      ctx.fillStyle = 'rgba(242,183,70,.85)'; ctx.fillRect(px + pad - 10, y + f.size * 0.12, w + 8, f.size * 1.2);
      ctx.fillStyle = '#2A2016'; ctx.fillText(l, px + pad - 6, y + f.size * 0.2);
      y += f.size * 1.45;
    }
    y += 6;
    bars(na, [0.94, 0.97, 0.9, 0.93, 0.6]);
    ctx.restore();
    const fy = H - m - footH + (story ? 16 : 12);
    ctx.fillStyle = '#F1E4CF'; ctx.font = `600 ${story ? 19 : 16}px Figtree`;
    const tt = title.length > 34 ? title.slice(0, 33) + '…' : title;
    ctx.fillText(tt, m + 6, fy);
    const tw = ctx.measureText(tt).width;
    ctx.fillStyle = '#C9B79D'; ctx.font = `500 ${story ? 19 : 16}px Figtree`; ctx.fillText(' · ' + author, m + 6 + tw, fy);
    return;
  }
  if (style === 'locandina') {
    // La copertina a tutta larghezza in alto, che sfuma nel buio dove sta la frase (come la locandina di un film).
    const pad = story ? 56 : 44, topH = Math.round(H * (story ? 0.56 : 0.5));
    ctx.fillStyle = '#120D0A'; ctx.fillRect(0, 0, W, H);
    if (img) {
      const k = Math.max(W / img.width, topH / img.height), iw = img.width * k, ih = img.height * k;
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, topH); ctx.clip();
      ctx.drawImage(img, (W - iw) / 2, Math.min(0, (topH - ih) * 0.3), iw, ih);
      ctx.restore();
    } else {
      const bg = bookColor(b);
      ctx.fillStyle = bg; ctx.fillRect(0, 0, W, topH);
      ctx.fillStyle = inkOn(bg); ctx.globalAlpha = 0.9;
      const t = qcFit(ctx, title, (z) => `italic 600 ${z}px Fraunces`, story ? 54 : 44, 1.1, W - 2 * pad, topH * 0.5);
      let ty = pad + 10;
      ctx.font = `italic 600 ${t.size}px Fraunces`;
      for (const l of t.lines) { ctx.fillText(l, pad, ty); ty += t.size * 1.1; }
      ctx.globalAlpha = 1;
    }
    const g = ctx.createLinearGradient(0, topH * 0.35, 0, topH + 2);
    g.addColorStop(0, 'rgba(18,13,10,0)'); g.addColorStop(1, 'rgba(18,13,10,1)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, topH + 2);
    const foot = story ? 70 : 58;
    const f = qcFit(ctx, text, (z) => `italic 500 ${z}px Fraunces`, story ? 40 : 30, 1.25, W - 2 * pad, H - topH * 0.82 - pad - foot - 20);
    let y = H - pad - foot - f.h - (story ? 20 : 12);
    ctx.fillStyle = '#FFF6EA'; ctx.font = `italic 500 ${f.size}px Fraunces`;
    for (const l of f.lines) { ctx.fillText(l, pad, y); y += f.size * 1.25; }
    const fy = H - pad - foot + (story ? 26 : 20);
    ctx.fillStyle = '#E2A44B'; ctx.fillRect(pad, fy - 14, 36, 3);
    ctx.font = `700 ${story ? 17 : 14}px Figtree`; if ('letterSpacing' in ctx) ctx.letterSpacing = '2px';
    ctx.fillText(author.toUpperCase(), pad, fy); if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    ctx.fillStyle = '#CDBBA3'; ctx.font = `italic 400 ${story ? 19 : 16}px Fraunces`; ctx.fillText(title, pad, fy + (story ? 26 : 22));
    return;
  }
  // Pop
  const pad = story ? 60 : 48;
  ctx.fillStyle = '#E2A44B'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#1F1712';
  const r = story ? 27 : 21;
  ctx.beginPath(); ctx.arc(W - pad - r, pad + r, r, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#E2A44B'; ctx.textAlign = 'center'; ctx.font = `600 ${story ? 44 : 34}px Fraunces`; ctx.fillText('“', W - pad - r, pad + r - (story ? 12 : 9));
  ctx.textAlign = 'left';
  const foot = story ? 90 : 76;
  const f = qcFit(ctx, text, (z) => `800 ${z}px Figtree`, story ? 58 : 42, 1.05, W - 2 * pad, H - 2 * pad - 2 * r - foot - 60);
  let y = pad + 2 * r + (H - 2 * pad - 2 * r - foot - f.h) / 2;
  ctx.fillStyle = '#1F1712'; ctx.font = `800 ${f.size}px Figtree`;
  for (const l of f.lines) { ctx.fillText(l, pad, y); y += f.size * 1.05; }
  const by = H - pad - foot + 10;
  ctx.fillRect(pad, by, W - 2 * pad, 3);
  ctx.font = `700 ${story ? 22 : 18}px Figtree`; ctx.fillText(author, pad, by + 18);
  ctx.font = `italic 500 ${story ? 20 : 17}px Fraunces`; ctx.fillText(title, pad, by + (story ? 48 : 42));
}
/* (v96) La copertina nell'immagine da condividere. Molti siti (Google Libri, per esempio) la mostrano
   nell'app ma non permettono di ridisegnarla in un'immagine nuova: in quel caso si chiede la stessa
   copertina a wsrv.nl, un servizio pubblico e gratuito che la ripassa con il permesso giusto.
   Gli si manda solo l'indirizzo della copertina, nient'altro. */
function qcLoadImg(src, cors) {
  return new Promise((resolve) => {
    const img = new Image();
    if (cors) img.crossOrigin = 'anonymous';
    const t = setTimeout(() => resolve(null), 8000);
    img.onload = () => { clearTimeout(t); resolve(img.naturalWidth ? img : null); };
    img.onerror = () => { clearTimeout(t); resolve(null); };
    img.src = src;
  });
}
function qcClean(img) {
  // Vero solo se l'immagine si può davvero ridisegnare e salvare.
  try { const c = document.createElement('canvas'); c.width = c.height = 2; const x = c.getContext('2d'); x.drawImage(img, 0, 0, 2, 2); c.toDataURL(); return true; } catch (e) { return false; }
}
async function qcLoadCover(b) {
  if (!b.cover) return null;
  if (/^data:/.test(b.cover)) return qcLoadImg(b.cover, false);
  const url = httpsUrl(b.cover);
  let img = await qcLoadImg(url, true);
  if (img && qcClean(img)) return img;
  img = await qcLoadImg('https://wsrv.nl/?url=' + encodeURIComponent(url.replace(/^https?:\/\//, '')) + '&w=800&output=jpg', true);
  return img && qcClean(img) ? img : null;
}
async function qcRender(scale = 2) {
  const b = state.books.find((x) => x.id === qcard.bookId);
  const q = b && quotesOf(b).find((x) => x.id === qcard.quoteId);
  if (!q) return null;
  const W = 540, H = qcard.format === 'story' ? 960 : 675;
  try { await Promise.all(['italic 500 40px Fraunces', '400 40px Fraunces', '500 40px Fraunces', '600 40px Figtree', '800 40px Figtree', 'italic 400 20px Fraunces'].map((f) => document.fonts.load(f))); } catch (e) { /* caratteri di riserva */ }
  // Se una copertina (o il simbolo) arriva da un sito che non ne permette il riuso, il disegno non si può salvare:
  // si rifà su un foglio nuovo senza quella immagine.
  const draw = (img) => {
    const c = document.createElement('canvas');
    c.width = W * scale; c.height = H * scale;
    const ctx = c.getContext('2d');
    ctx.scale(scale, scale);
    qcDraw(ctx, W, H, q, b, img, qcard.style);
    try { c.toDataURL('image/jpeg', 0.1); return c; } catch (e) { return null; }
  };
  let c = draw(qcard.img);
  if (!c && qcard.img) { qcard.img = null; c = draw(null); }
  if (!c) { qcIcon = null; c = draw(null); }
  return c;
}
async function renderQcard() {
  $('qcard-styles').innerHTML = QCARD_STYLES.map(([k, l]) => `<button type="button" class="chip${qcard.style === k ? ' on' : ''}" data-qstyle="${k}" aria-pressed="${qcard.style === k}">${l}</button>`).join('');
  for (const bt of document.querySelectorAll('[data-qformat]')) { const on = bt.dataset.qformat === qcard.format; bt.classList.toggle('on', on); bt.setAttribute('aria-pressed', on); }
  const c = await qcRender(1);
  if (c) $('qcard-img').src = c.toDataURL('image/jpeg', 0.9);
  $('qcard-img').className = qcard.format;
}
async function openQcard(b, quoteId) {
  await qcLoadIcon();
  qcard = { ...qcard, bookId: b.id, quoteId, img: await qcLoadCover(b) };
  show('qcard');
  renderQcard();
}
async function qcBlob() {
  const c = await qcRender(2);
  return new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', 0.92));
}
const qcFileName = () => { const b = state.books.find((x) => x.id === qcard.bookId); return 'citazione-' + (norm(b ? b.title : 'libro').replace(/\s+/g, '-').slice(0, 40) || 'libro') + '.jpg'; };
async function qcShare() {
  const blob = await qcBlob();
  if (!blob) return toast('Non riesco a creare l\'immagine.');
  const file = new File([blob], qcFileName(), { type: 'image/jpeg' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (e) { /* annullato */ }
    return;
  }
  qcSaveBlob(blob);
  toast('Il telefono non permette la condivisione diretta: ho salvato l\'immagine.');
}
function qcSaveBlob(blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = qcFileName();
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* ---------- Condividi un libro (v95) ----------
   Dalla scheda di qualunque libro, posseduto o nei desideri: un'immagine con copertina e dati
   e, insieme, la scheda in testo. Le note personali, i prestiti e i prezzi pagati restano fuori. */
function bookShareKicker(b) {
  if (b.list) return 'Nella mia lista dei desideri';
  return { read: 'L\'ho letto', reading: 'Lo sto leggendo', toread: 'Da leggere' }[b.status] || 'Nella mia libreria';
}
function bookShareMeta(b) {
  return [b.publisher, b.year, b.pages ? b.pages + ' pagine' : ''].filter(Boolean).join(' · ');
}
function bookShareText(b) {
  const r = ownVote(b);
  const plot = String(b.plot || '').replace(/\s+/g, ' ').trim();
  return [
    '📖 «' + (b.title || 'Senza titolo') + '»' + (b.subtitle ? ' – ' + b.subtitle : ''),
    b.authors ? 'di ' + b.authors : '',
    bookShareMeta(b),
    (b.genres || []).length ? 'Genere: ' + b.genres.join(', ') : '',
    b.series ? 'Serie: ' + b.series + (b.seriesNum ? ' n. ' + b.seriesNum : '') : '',
    !b.list && r ? 'Il mio voto: ' + fmtRating(r) + ' ' + ofScale() : '',
    b.isbn ? 'ISBN ' + b.isbn : '',
    plot ? '\nTrama: ' + (plot.length > 400 ? plot.slice(0, 400).replace(/\s+\S*$/, '') + '…' : plot) : '',
  ].filter(Boolean).join('\n');
}
function bookCardDraw(ctx, W, H, b, img) {
  const col = bookColor(b);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, col); g.addColorStop(0.55, '#2A1F18'); g.addColorStop(1, '#1F1712');
  ctx.fillStyle = '#1F1712'; ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 0.55; ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
  ctx.textBaseline = 'top'; ctx.textAlign = 'center';
  const r = ownVote(b), meta = bookShareMeta(b);
  const t = qcFit(ctx, b.title || 'Senza titolo', (z) => `600 ${z}px Fraunces`, 30, 1.12, W - 90, 72, 18);
  const ch = 360, ratio = img && img.naturalWidth ? img.naturalWidth / img.naturalHeight : 0.66;
  const cw = Math.min(300, ch * ratio);
  // Tutto il blocco (scritta, copertina, dati) al centro del foglio, un po' più in alto del centro esatto.
  const blockH = 30 + ch + 30 + Math.min(2, t.lines.length) * t.size * 1.12 + 8 + (b.authors ? 24 : 0) + (meta ? 24 : 0) + (!b.list && r ? 34 : 0);
  const top = Math.max(36, (H - 40 - blockH) / 2);
  ctx.fillStyle = '#E2A44B'; ctx.font = '700 13px Figtree';
  if ('letterSpacing' in ctx) ctx.letterSpacing = '2.5px';
  ctx.fillText(bookShareKicker(b).toUpperCase(), W / 2, top);
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  ctx.textAlign = 'left';
  qcCover(ctx, b, img, (W - cw) / 2, top + 30, cw, ch, 24);
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  let y = top + 30 + ch + 30;
  ctx.fillStyle = '#FFF6EA'; ctx.font = `600 ${t.size}px Fraunces`;
  for (const l of t.lines.slice(0, 2)) { ctx.fillText(l, W / 2, y); y += t.size * 1.12; }
  y += 8;
  if (b.authors) {
    ctx.fillStyle = '#E8D9C2'; ctx.font = '700 14px Figtree';
    if ('letterSpacing' in ctx) ctx.letterSpacing = '1.5px';
    ctx.fillText(firstAuthor(b.authors).toUpperCase(), W / 2, y); y += 24;
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  }
  if (meta) { ctx.fillStyle = '#B9A68C'; ctx.font = '500 14px Figtree'; ctx.fillText(meta, W / 2, y); y += 24; }
  if (!b.list && r) {
    y += 6;
    ctx.font = '22px Figtree'; ctx.textAlign = 'left';
    const stars = '★★★★★', sw = ctx.measureText(stars).width, num = fmtRating(r);
    ctx.font = '700 18px Figtree'; const nw = ctx.measureText(num).width;
    const x0 = (W - sw - 10 - nw) / 2;
    ctx.font = '22px Figtree'; ctx.fillStyle = 'rgba(255,246,234,.22)'; ctx.fillText(stars, x0, y);
    ctx.save(); ctx.beginPath(); ctx.rect(x0, y - 4, sw * Math.min(1, r / 5), 32); ctx.clip();
    ctx.fillStyle = '#E2A44B'; ctx.fillText(stars, x0, y); ctx.restore();
    ctx.fillStyle = '#FFF6EA'; ctx.font = '700 18px Figtree'; ctx.fillText(num, x0 + sw + 10, y + 2);
    ctx.textAlign = 'center';
  }
  qcMark(ctx, W, H, '#F1E4CF');
}
async function bookCardBlob(b) {
  await qcLoadIcon();
  try { await Promise.all(['600 30px Fraunces', '700 14px Figtree', '500 14px Figtree', 'italic 600 20px Fraunces'].map((f) => document.fonts.load(f))); } catch (e) { /* caratteri di riserva */ }
  const img = await qcLoadCover(b);
  const W = 540, H = 675, scale = 2;
  const draw = (im) => {
    const c = document.createElement('canvas');
    c.width = W * scale; c.height = H * scale;
    const ctx = c.getContext('2d'); ctx.scale(scale, scale);
    bookCardDraw(ctx, W, H, b, im);
    try { c.toDataURL('image/jpeg', 0.1); return c; } catch (e) { return null; }
  };
  let c = draw(img);
  if (!c) { qcIcon = null; c = draw(img); }
  if (!c && img) c = draw(null);
  return c ? new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', 0.92)) : null;
}
async function shareBook(b) {
  const text = bookShareText(b);
  const name = (norm(b.title || 'libro').replace(/\s+/g, '-').slice(0, 40) || 'libro') + '.jpg';
  let blob = null;
  try { blob = await bookCardBlob(b); } catch (e) { blob = null; }
  const file = blob ? new File([blob], name, { type: 'image/jpeg' }) : null;
  try {
    if (file && navigator.canShare && navigator.canShare({ files: [file], text })) { await navigator.share({ files: [file], text, title: b.title || '' }); return; }
    if (navigator.share) { await navigator.share({ text, title: b.title || '' }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  // Senza il menù di condivisione: si copia la scheda e si salva l'immagine.
  try { await navigator.clipboard.writeText(text); } catch (e) { /* niente appunti */ }
  if (blob) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
  toast('Il telefono non permette la condivisione diretta: ho copiato la scheda' + (blob ? ' e salvato l\'immagine.' : '.'));
}

/* ---------- Foto della pagina: righe da toccare ---------- */
let qp = { bookId: '', lines: [], sel: new Set(), busy: false, err: '' };
function shrinkPhoto(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const max = 1600, k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.82).split(',')[1]);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('foto non leggibile')); };
    img.src = url;
  });
}
function renderQuotePhoto() {
  const b = state.books.find((x) => x.id === qp.bookId);
  $('qphoto-sub').textContent = b ? [b.title, firstAuthor(b.authors)].filter(Boolean).join(' · ') : '';
  $('qphoto-page-box').innerHTML = qp.busy ? '<p class="hint claude-wait">✨ Il Bibliotecario sta leggendo la pagina…</p>'
    : qp.err ? `<div class="empty"><strong>Non sono riuscito a leggerla</strong>${esc(qp.err)}</div>`
    : `<div class="qphoto-paper">${qp.lines.map((t, i) => `<button type="button" class="qline${qp.sel.has(i) ? ' on' : ''}" data-qline="${i}" aria-pressed="${qp.sel.has(i)}">${esc(t)}</button>`).join('')}</div>`;
  const n = qp.sel.size;
  $('qphoto-save').disabled = qp.busy || !n;
  $('qphoto-save').textContent = n ? 'Salva ' + (n === 1 ? '1 riga' : n + ' righe') : 'Scegli le righe';
  $('qphoto-bar').hidden = qp.busy || Boolean(qp.err);
}
function qpText() { return [...qp.sel].sort((a, b) => a - b).map((i) => qp.lines[i]).join(' ').replace(/\s+/g, ' ').trim(); }
async function startQuotePhoto(b, file) {
  qp = { bookId: b.id, lines: [], sel: new Set(), busy: true, err: '' };
  $('qphoto-text').value = ''; $('qphoto-pagenum').value = '';
  renderQuotePhoto(); show('qphoto');
  try {
    const immagine = await shrinkPhoto(file);
    const r = typeof askClaude === 'function' ? await askClaude({ azione: 'pagina', immagine }) : { ok: false, error: 'serve la libreria online (Impostazioni)' };
    qp.busy = false;
    if (!r || !r.ok) qp.err = (r && r.error) || 'nessuna risposta';
    else { qp.lines = r.righe || []; if (r.pagina) $('qphoto-pagenum').value = r.pagina; }
  } catch (e) { qp.busy = false; qp.err = e.message || 'foto non leggibile'; }
  renderQuotePhoto();
}

/* ---------- La pagina con tutte le citazioni ---------- */
let quotesWho = '', quotesQ = '';
function allQuotes() {
  return state.books.flatMap((b) => quotesOf(b).map((q) => ({ q, b }))).sort((x, y) => (y.q.at || 0) - (x.q.at || 0));
}
function renderQuotesPage() {
  const all = allQuotes();
  const books = new Set(all.map((x) => x.b.id)).size;
  const people = state.owners.filter((o) => all.some((x) => x.q.who === o));
  if (quotesWho && !people.includes(quotesWho)) quotesWho = '';
  $('list').innerHTML = `<header class="page-head quotes-head">
      <button class="icon-btn" data-home-go aria-label="Torna alla Home"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
      <div><h1>Citazioni</h1><p class="count">${all.length === 1 ? '1 frase' : all.length + ' frasi'}${books ? ' da ' + (books === 1 ? '1 libro' : books + ' libri') : ''}</p></div>
    </header>
    ${all.length ? `<label class="home-search quotes-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/></svg>
      <input id="quotes-q" type="search" placeholder="Cerca una parola: mare, vita, coraggio…" aria-label="Cerca nelle citazioni" value="${esc(quotesQ)}" autocomplete="off"></label>
    ${people.length ? `<div class="filters quotes-who"><button class="chip${quotesWho ? '' : ' on'}" data-qwho="">Tutte · ${all.length}</button>${people.map((o) => `<button class="chip${quotesWho === o ? ' on' : ''}" data-qwho="${esc(o)}">${esc(o)} · ${all.filter((x) => x.q.who === o).length}</button>`).join('')}</div>` : ''}
    <div id="quotes-list"></div>`
    : `<div class="empty"><strong>Ancora nessuna citazione</strong>Apri un libro e tocca «Fotografa» o «Scrivi» in fondo alla scheda: la frase finirà qui, con la pagina e il nome di chi l'ha salvata.</div>`}`;
  renderQuotesList();
}
function renderQuotesList() {
  const box = $('quotes-list');
  if (!box) return;
  const words = norm(quotesQ).split(/\s+/).filter(Boolean);
  const items = allQuotes().filter(({ q, b }) => (!quotesWho || q.who === quotesWho)
    && words.every((w) => norm(q.text + ' ' + (q.note || '') + ' ' + b.title + ' ' + (b.authors || '')).includes(w)));
  box.innerHTML = items.length ? items.map(({ q, b }) => `<div class="quote-row">
      <button class="quote-row-open" data-id="${esc(b.id)}">
      ${coverHtml(b)}
      <span class="quote-row-text"><span class="quote-row-q">«${esc(q.text.replace(/^[«"“]+|[»"”]+$/g, ''))}»</span>
      <span class="quote-row-meta"><b>${esc(b.title)}</b>${b.authors ? ' · ' + esc(firstAuthor(b.authors)) : ''}${quoteMeta(q) ? ' · ' + esc(quoteMeta(q)) : ''}</span></span>
      </button>
      <button type="button" class="quote-row-share" data-qshare="${esc(b.id)}" data-quote="${esc(q.id)}" aria-label="Condividi la citazione come cartolina"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg><span>Condividi</span></button>
    </div>`).join('') : '<div class="empty"><strong>Nessuna frase trovata</strong>Prova un\'altra parola.</div>';
}
/* Frase del giorno: ogni giorno una diversa, uguale per tutto il giorno. */
function quoteOfDay() {
  const all = allQuotes();
  if (!all.length) return null;
  const day = Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5);
  return { pick: all[day % all.length], n: all.length };
}
/* v88: la Home si apre con la frase del giorno, grande e senza riquadro, come la prima pagina di un libro. */
function quoteOpenHtml() {
  const d = quoteOfDay();
  if (!d) return '';
  const { q, b } = d.pick;
  // Frasi lunghe: carattere più piccolo; oltre 260 lettere si vedono le prime righe e il resto si apre toccando.
  const qtxt = q.text.replace(/^[«"“]+|[»"”]+$/g, '').trim(), qlen = qtxt.length;
  return `<section class="home-open" aria-label="Frase del giorno">
    <p class="home-kicker">Frase del giorno</p>
    <button class="home-open-q${qlen > 260 ? ' long cut' : qlen > 140 ? ' long' : ''}" data-id="${esc(b.id)}">«${esc(qtxt)}»</button>
    <div class="home-open-foot">
      <span class="home-open-src">— <b>${esc(b.title)}</b>${b.authors ? ', ' + esc(firstAuthor(b.authors)) : ''}</span>
      <button class="link-btn" data-home="quotes">Tutte (${d.n})</button>
      <button type="button" class="home-open-share" data-qshare="${esc(b.id)}" data-quote="${esc(q.id)}" aria-label="Condividi la frase come cartolina"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg></button>
    </div>
  </section>`;
}
/* Un assaggio di Scopri: le prime copertine della classifica, con «Vedi tutto». */
function homeDiscoverHtml() {
  const d = loadDiscover();
  const items = d ? (d.bestsellers || []).slice(0, 10) : [];
  // Una sola mensola che scorre col dito: le copertine si caricano solo quando entrano nello schermo (loading="lazy").
  return `<section class="home-disc" aria-label="Da scoprire">
    <div class="home-sec-head"><h2>Da scoprire</h2><button class="link-btn" data-home="discover">Vedi tutto ›</button></div>
    ${items.length ? `<div class="home-disc-row">${items.map((it, k) => suggCell(it, { rank: it.rank || k + 1 })).join('')}</div><div class="plank home-disc-plank"></div>`
      : '<p class="hint">Ogni settimana i più venduti e i libri simili ai vostri preferiti: tocca «Vedi tutto».</p>'}
  </section>`;
}
function quoteDayHtml() {
  const d = quoteOfDay();
  if (!d) return '';
  const { q, b } = d.pick;
  return `<section class="home-quote" aria-label="Frase del giorno">
    <div class="home-quote-head"><span class="home-kicker">Frase del giorno</span><button class="link-btn" data-home="quotes">Tutte (${d.n}) ›</button></div>
    <button class="home-quote-body" data-id="${esc(b.id)}">
      <span class="home-quote-text">«${esc(q.text.replace(/^[«"“]+|[»"”]+$/g, ''))}»</span>
      <span class="home-quote-book">${coverHtml(b)}<span><b>${esc(b.title)}</b><span>${esc([firstAuthor(b.authors), q.who ? 'salvata da ' + q.who : ''].filter(Boolean).join(' · '))}</span></span></span>
    </button>
    <button type="button" class="btn ghost home-quote-share" data-qshare="${esc(b.id)}" data-quote="${esc(q.id)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>Condividi</button>
  </section>`;
}

/* ================= 6. SCHEDA LIBRO ================= */

let current = null; // { book, isNew, selected:Set }

const FIELDS = ['title', 'subtitle', 'authors', 'publisher', 'pages', 'year', 'isbn', 'notes', 'plot', 'readAt', 'shelfRow', 'series', 'seriesNum', 'theme', 'edizione', 'format', 'boughtAt', 'price', 'loanTo', 'loanDate', 'parere', 'consiglio', 'motivoVoto', 'parolaVoto', 'personaggi', 'pubblicatoIl'];

function openBook(book, opts = {}) {
  const isNew = !book.id;
  if (isNew && edOf) {
    const o = state.books.find((x) => x.id === edOf);
    edOf = null;
    if (o) { book = { ...book, opera: edKey(o), genres: (book.genres || []).length ? book.genres : [...(o.genres || [])] }; opts = { ...opts, banner: opts.banner || 'Un\'altra edizione di «' + o.title + '».' }; }
  }
  // Un libro nuovo va dove si sta guardando: in libreria, oppure nella lista desideri aperta.
  const defaultList = viewMode === 'wish' ? (filterList || state.wishlists[0] || '') : '';
  current = { book: { ...book }, isNew, selected: new Set(book.genres || []), list: isNew ? (book.list ?? defaultList) : (book.list || ''), media: new Set(mediaOf(book)) };
  // (v97) Scansionando dalla scheda Biblioteca il libro nuovo è della biblioteca.
  current.lib = isNew ? (book.biblioteca ?? (viewMode === 'lib' && !current.list)) : Boolean(book.biblioteca);
  if (current.lib) current.list = '';
  if (current.list) current.media.delete('paper');
  $('book-heading').textContent = isNew ? 'Nuovo libro' : 'Modifica';
  $('book-close').innerHTML = isNew ? 'Annulla' : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>Indietro';
  for (const k of FIELDS) $('f-' + k).value = book[k] || '';
  $('f-prontoPost').checked = Boolean(book.prontoPost);
  $('f-pubblicato').checked = Boolean(book.pubblicato);
  $('f-pubblicatoIl-row').hidden = !book.pubblicato;
  current.pastRead = false;
  current.owners = new Set(ownersOf(book));
  current.readAt0 = book.readAt || '';
  current.votes = votesOf(book);
  current.votes0 = { ...current.votes };
  current.voter = defaultVoter(book);
  current.rating = current.votes[current.voter] || 0;
  $('f-owner-new').value = '';
  $('f-loan-back').hidden = isNew || !book.loanTo;
  // Suggerimenti: posizioni e serie già usate.
  const options = (key) => [...new Set(state.books.map((b) => b[key]).filter(Boolean))].sort().map((v) => `<option value="${esc(v)}">`).join('');
  current.status = isNew ? (book.status || stickyStatus) : (book.status || '');
  renderFormStatus();
  current.place = book.shelf || '';
  $('f-place-new').value = '';
  renderFormPlaces();
  $('series-options').innerHTML = options('series');
  $('theme-options').innerHTML = options('theme');
  renderFormOwners();
  renderFormRating();
  $('f-genre-new').value = '';
  $('f-genre-note').textContent = opts.genreNote || '';
  const banner = $('book-banner');
  banner.hidden = !opts.banner;
  banner.textContent = opts.banner || '';
  $('book-cover-ai').hidden = !(opts.offerPhoto && canCoverAI());
  $('book-delete').hidden = isNew;
  $('book-save-next').hidden = !isNew;
  $('book-bought').hidden = isNew || !current.list;
  $('f-list-new').value = '';
  // (v91) Scheda più pulita: sottotitolo e commento si aprono solo se servono; generi chiusi; nuovo mobile con «+ Nuovo».
  $('f-subtitle-field').hidden = !book.subtitle;
  $('f-subtitle-add').hidden = Boolean(book.subtitle);
  $('f-notes-box').hidden = !book.notes;
  $('f-notes-toggle').setAttribute('aria-expanded', String(Boolean(book.notes)));
  $('f-notes-toggle').classList.toggle('on', Boolean(book.notes));
  current.genresOpen = !(book.genres || []).length;
  $('f-place-row').hidden = true;
  $('f-owner-row').hidden = true;
  // (v92) Acquisto e prestito: aperto solo se c'è già qualcosa (o il libro è in prestito).
  $('f-buyloan').open = Boolean(book.boughtAt || Number(book.price) > 0 || book.loanTo);
  $('f-buyloan-note').textContent = book.loanTo ? '· prestato a ' + book.loanTo : '';
  $('f-edition').open = Boolean(isNew && book.opera);
  // Un libro che è già in libreria non va nei desideri: la scelta «Dove lo metto» non serve.
  document.querySelector('.field[data-key="list"]').hidden = !isNew && !book.list && !book.biblioteca;
  $('f-presoIl').value = book.presoIl || (current.lib ? today() : '');
  $('f-scadenza').value = book.scadenza || (current.lib ? addDays(book.presoIl || today(), LIB_DAYS) : '');
  $('f-restituitoIl').value = book.restituitoIl || '';
  const th = thoughtsOf(book);
  $('f-thoughts').hidden = !th.length;
  $('f-thoughts').innerHTML = th.length ? `<p class="hint">I tuoi pensieri mentre leggevi</p><ul>${th.map((p) => `<li>${esc(p.text)}</li>`).join('')}</ul><button type="button" class="btn ghost" data-use-thoughts>Mettili in «Cosa mi è rimasto»</button>` : '';
  renderFormLists();
  renderFormCover();
  renderFormGenres();
  renderStores();
  markMissing();
  show('book');
  $('book-form').scrollTop = 0;
  current.sig0 = formSig();
}
/* (v93) Firma di quello che c'è nella scheda: se cambia, chiudendo si chiede se salvare. */
const formVotes = () => { const v = { ...current.votes, [current.voter]: current.rating || 0 }; return Object.keys(v).sort().filter((w) => v[w]).map((w) => [w, v[w]]); };
function formSig() {
  if (!current) return '';
  return JSON.stringify([FIELDS.map((k) => ($('f-' + k) ? $('f-' + k).value : '')), [...current.selected].sort(), [...(current.owners || [])].sort(),
    current.place || '', current.status || '', formVotes(), [...(current.media || [])].sort(), current.list || '', current.book.cover || '', $('f-prontoPost').checked, $('f-pubblicato').checked, Boolean(current.pastRead), Boolean(current.lib), $('f-presoIl').value, $('f-scadenza').value, $('f-restituitoIl').value]);
}
function closeBookForm() {
  if (!$('book').hidden && current && current.sig0 && formSig() !== current.sig0) {
    if (confirm('Hai modifiche non salvate.\n\nOK = salva le modifiche\nAnnulla = esci senza salvare')) { if (!saveBook()) return; }
  }
  hide('book');
}

function renderFormCover() {
  // (v79) l'id va sempre sul primo elemento: anche il segnaposto senza copertina deve restare aggiornabile.
  const fcv = $('f-cover-view');
  if (fcv) fcv.outerHTML = coverHtml({ title: $('f-title').value, authors: $('f-authors').value, cover: current.book.cover }, true).replace('<div ', '<div id="f-cover-view" ');
  $('f-cover-remove').hidden = !current.book.cover;
  $('f-cover-rotate').hidden = !canRotate(current.book.cover);
  // La scheda prende il colore della copertina.
  const b = current.book;
  const fallback = bookColor({ title: $('f-title').value, isbn: b.isbn });
  tintBook(b.cover && b.color && b.colorFor === coverKey(b) ? b.color : fallback);
  if (b.cover && b.colorFor !== coverKey(b)) {
    const cover = b.cover;
    extractColor(cover).then((color) => {
      if (!current || current.book !== b || b.cover !== cover) return;
      b.color = color;
      b.colorFor = coverKey(b);
      if (color) tintBook(color);
    });
  }
  if (!b.cover) { b.color = ''; b.colorFor = ''; }
}

/* (v97) Nella Home, solo se qualcosa va riportato in biblioteca entro 5 giorni (o è già scaduto). */
function libDueHome() {
  const due = state.books.map((b) => [b, libDue(b)]).filter(([, d]) => d && d.n <= 5).sort((a, b) => a[1].n - b[1].n);
  if (!due.length) return '';
  const late = due.some(([, d]) => d.n < 0);
  const first = due[0][1];
  const title = due.length === 1 ? '«' + (due[0][0].title || 'Un libro') + '» da riportare in biblioteca' : due.length + ' libri da riportare in biblioteca';
  return `<button class="home-rate lib-due${late ? ' late' : ''}" data-go-lib><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h16M6 20V9M10 20V9M14 20V9M18 20V9M3 9l9-5 9 5z"/></svg><span><b>${esc(title)}</b><small>${esc(first.label)}</small></span><i>›</i></button>`;
}

/* (v94) «Da valutare»: i libri letti senza voto, uno dopo l'altro. Si trascina sulle stelle,
   si lascia e si passa da soli al successivo. */
let rq = { ids: [], i: 0, v: 0, timer: 0 };
function openRateQueue() {
  const when = (b) => (readsOf(b).filter((r) => r.end).map((r) => r.end).sort().pop() || '') + String(b.updatedAt || 0).padStart(15, '0');
  rq = { ids: state.books.filter(toRate).sort((a, b) => when(b).localeCompare(when(a))).map((b) => b.id), i: 0, v: 0, timer: 0, done: 0 };
  if (!rq.ids.length) { toast('Tutti i libri letti hanno già un voto.'); return; }
  renderRateQueue();
  show('ratequeue');
}
function renderRateQueue() {
  clearTimeout(rq.timer);
  const b = state.books.find((x) => x.id === rq.ids[rq.i]);
  if (!b) {
    $('rq-body').innerHTML = `<div class="rq-end"><b>Fatto!</b><p class="hint">${rq.done === 1 ? 'Hai dato 1 voto.' : 'Hai dato ' + rq.done + ' voti.'}</p></div>`;
    $('rq-count').textContent = '';
    $('rq-nav').hidden = true;
    return;
  }
  $('rq-nav').hidden = false;
  if (rq.shown !== b.id) { rq.shown = b.id; rq.who = defaultVoter(b); }
  rq.v = voteOf(b, rq.who);
  $('rq-count').textContent = (rq.i + 1) + ' di ' + rq.ids.length;
  $('rq-body').innerHTML = `<div class="rq-book"><span class="rq-cover">${coverHtml(b, true)}</span>
    <b class="rq-title">${esc(b.title || 'Senza titolo')}</b><span class="hint">${esc([firstAuthor(b.authors), b.readAt ? 'letto nel ' + b.readAt : ''].filter(Boolean).join(' · '))}</span></div>
    <div id="rq-voters">${voterChips(votesOf(b), rq.who)}</div>
    <div class="stars" id="rq-stars" role="group" aria-label="Voto"></div>`;
  paintRate($('rq-stars'), rq.v);
  $('rq-back').disabled = rq.i === 0;
}
function rateQueueSave(v) {
  const b = state.books.find((x) => x.id === rq.ids[rq.i]);
  if (!b) return;
  if (v && !voteOf(b, rq.who)) rq.done++;
  setVote(b, rq.who, v); b.updatedAt = Date.now();
  saveState();
}

function renderFormStatus() {
  for (const b of document.querySelectorAll('#f-status [data-status]')) {
    b.classList.toggle('on', b.dataset.status === current.status);
    b.setAttribute('aria-pressed', b.dataset.status === current.status);
  }
  // Lo stato di lettura vale per i libri posseduti, non per i desideri.
  $('f-status-field').hidden = !current.lib && Boolean(current.list) && !current.media.size;
  $('f-readAt-field').hidden = current.status !== 'read';
  // (v92) «La mia lettura per il post» solo per i libri letti.
  $('f-post-read').hidden = current.status !== 'read';
  // (v94) Diventa «Letto» adesso: la data di fine è oggi, già scritta e modificabile.
  if (current.status === 'read' && !current.pastRead && !$('f-readAt').value && current.book.status !== 'read') $('f-readAt').value = todayIt();
  $('f-past').hidden = current.status === 'read' || current.book.status === 'read';
}

function renderFormPlaces() {
  $('f-places').innerHTML = state.places.map((p) => `<button type="button" class="chip${current.place === p ? ' on' : ''}" data-place="${esc(p)}" aria-pressed="${current.place === p}">${esc(p)}</button>`).join('')
    + '<button type="button" class="chip more-chip" data-place-new>+ Nuovo</button>';
}

function addPlace(name) {
  name = name.trim().replace(/\s+/g, ' ');
  if (!name) return '';
  const existing = state.places.find((p) => p.toLowerCase() === name.toLowerCase());
  if (existing) return existing;
  state.places.push(name);
  saveState();
  return name;
}

function renderFormOwners() {
  $('f-owners').innerHTML = state.owners
    .map((o) => `<button type="button" class="chip${current.owners.has(o) ? ' on' : ''}" data-owner="${esc(o)}" aria-pressed="${current.owners.has(o)}">${esc(o)}</button>`)
    .join('') + '<button type="button" class="chip more-chip" data-owner-new>+ Nuova</button>';
}

/* ---------- Voto fluido (v77) ----------
   Il voto si salva come prima, in stelle da 0 a 5, ma a decimi di punto su 10 (3,7 stelle = 7,4 su 10).
   Si dà con un cursore; il colore scorre senza scatti: rosso, arancione, giallo, verde, blu.
   Ognuno sceglie dalle Impostazioni se vederlo «su 10» o «su 5» (vale per questo telefono). */
const RATE_STOPS = [[226, 87, 76], [238, 138, 60], [233, 197, 72], [107, 191, 89], [76, 155, 232]];
const RATE_WORDS = ['Pessimo', 'Brutto', 'Deludente', 'Mediocre', 'Sufficiente', 'Discreto', 'Buono', 'Molto bello', 'Bellissimo', 'Capolavoro'];
const rateScale = () => (pref('libreria.scale', '10') === '5' ? 5 : 10);
function ratingColor(r) {
  const t = Math.max(0, Math.min(1, ((Number(r) || 0) * 2 - 1) / 9)) * 4;
  const i = Math.min(3, Math.floor(t)), f = t - i, a = RATE_STOPS[i], z = RATE_STOPS[i + 1];
  return 'rgb(' + [0, 1, 2].map((k) => Math.round(a[k] + (z[k] - a[k]) * f)).join(',') + ')';
}
const ratingWord = (r) => RATE_WORDS[Math.min(9, Math.max(0, Math.round((Number(r) || 0) * 2) - 1))];
const fmtRating = (r) => {
  const n = Math.round((Number(r) || 0) * (rateScale() === 10 ? 20 : 10)) / 10;
  return (Number.isInteger(n) ? String(n) : n.toFixed(1)).replace('.', ',');
};
const ofScale = () => 'su ' + rateScale();
const starsStr = (r) => '★ ' + fmtRating(r) + (rateScale() === 5 ? '' : '/10');
const starsShow = (r) => `<span class="stars-show" style="--r:${Number(r) || 0};--s-on:${ratingColor(r)}" role="img" aria-label="Voto ${fmtRating(r)} ${ofScale()}">★★★★★</span>`;
const ratingBadge = (r, label) => `<span class="rating-badge" role="img" aria-label="${label || 'Voto'} ${fmtRating(r)} ${ofScale()}" style="background:${ratingColor(r)}"><b>★</b>${fmtRating(r)}</span>`;
function starsButtons(v) {
  return `<div class="rate${v ? '' : ' empty'}">
    <div class="rate-top"><b class="rate-num"></b><span class="rate-of"></span><span class="rate-word"></span>
      <button type="button" class="link-btn rate-clear">Togli</button></div>
    <span class="rate-stars" aria-hidden="true">★★★★★</span>
    <input type="range" class="rate-range" min="1" max="10" step="0.1" aria-label="Voto da 1 a 10">
    <div class="rate-ends" aria-hidden="true"><span>Non mi è piaciuto</span><span>Capolavoro</span></div>
  </div>`;
}
/* Aggiorna il voto senza ridisegnare il cursore: così il dito non perde la presa mentre lo trascina. */
function paintRate(el, v) {
  if (!el.querySelector('.rate')) el.innerHTML = starsButtons(v);
  const box = el.querySelector('.rate'), c = v ? ratingColor(v) : '';
  box.classList.toggle('empty', !v);
  box.style.setProperty('--rc', c || 'var(--muted)');
  box.querySelector('.rate-num').textContent = v ? fmtRating(v) : '–';
  box.querySelector('.rate-of').textContent = v ? ofScale() : '';
  box.querySelector('.rate-word').textContent = v ? ratingWord(v) : 'Trascina per dare il voto';
  box.querySelector('.rate-clear').hidden = !v;
  box.querySelector('.rate-stars').style.setProperty('--r', v || 0);
  const range = box.querySelector('.rate-range');
  if (document.activeElement !== range || !v) range.value = v ? Math.round(v * 20) / 10 : 5.5;
  range.setAttribute('aria-valuetext', v ? fmtRating(v) + ' ' + ofScale() + ', ' + ratingWord(v) : 'Nessun voto');
}
function bindStars(el, get, set) {
  el.addEventListener('input', (e) => {
    if (!e.target.classList.contains('rate-range')) return;
    set(Math.round(Number(e.target.value) * 10) / 20);
  });
  el.addEventListener('change', (e) => { if (e.target.classList.contains('rate-range') && navigator.vibrate) navigator.vibrate(8); });
  el.addEventListener('click', (e) => { if (e.target.closest('.rate-clear')) set(0); });
}

function renderFormRating() {
  $('f-voters').innerHTML = voterChips({ ...current.votes, [current.voter]: current.rating }, current.voter);
  paintRate($('f-rating'), current.rating);
}

function renderFormLists() {
  // «In libreria» con l'icona dei libri; le liste desideri con un cuore, separate da una piccola scritta.
  const ICON_BOOKS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h3v16H5zM10 4h3v16h-3zM15.2 5.2l2.9-.8 3.6 14.7-2.9.8z"/></svg>';
  const ICON_HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>';
  const chip = (value, label, icon) => { const on = current.list === value && !current.lib; return `<button type="button" class="chip place-chip${on ? ' on' : ''}" data-list="${esc(value)}" aria-pressed="${on}">${icon}${esc(label)}</button>`; };
  const ICON_LIB = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h16M6 20V9M10 20V9M14 20V9M18 20V9M3 9l9-5 9 5z"/></svg>';
  const libChip = `<button type="button" class="chip place-chip${current.lib ? ' on' : ''}" data-lib aria-pressed="${current.lib}">${ICON_LIB}In biblioteca</button>`;
  $('f-lists').innerHTML = chip('', 'In libreria', ICON_BOOKS) + libChip
    + (state.wishlists.length ? '<span class="chips-sep">Desideri</span>' + state.wishlists.map((l) => chip(l, l, ICON_HEART)).join('') : '');
  // In lista desideri il cartaceo è quello che si vorrebbe: restano da indicare Kindle e Audible, se ci sono già.
  $('f-media-label').innerHTML = current.list ? 'Versione che avete già <small>(il cartaceo è il desiderio)</small>' : 'Versione';
  $('f-media').innerHTML = Object.keys(MEDIA).filter((k) => !(current.list && k === 'paper')).map((k) => `<button type="button" class="chip${current.media.has(k) ? ' on' : ''}" data-media="${k}" aria-pressed="${current.media.has(k)}">${MEDIA[k]}</button>`).join('');
  $('book').classList.toggle('is-digital', !current.lib && !current.list && !current.media.has('paper'));
  $('book').classList.toggle('is-lib', Boolean(current.lib));
  $('f-lib').hidden = !current.lib;
  $('f-copy-title').textContent = current.lib ? 'La vostra lettura' : 'La vostra copia';
  renderFormStatus();
}

function addWishlist(name) {
  name = name.trim().replace(/\s+/g, ' ');
  if (!name) return '';
  const existing = state.wishlists.find((l) => l.toLowerCase() === name.toLowerCase());
  if (existing) return existing;
  state.wishlists.push(name);
  saveState();
  return name;
}

function renderFormGenres() {
  // Chiuso: solo i generi scelti e «…» per aprire l'elenco completo.
  const open = current.genresOpen;
  const list = open ? state.genres : state.genres.filter((g) => current.selected.has(g));
  $('f-genres').innerHTML = list
    .map((g) => `<button type="button" class="chip${current.selected.has(g) ? ' on' : ''}" data-genre="${esc(g)}" aria-pressed="${current.selected.has(g)}">${esc(g)}</button>`)
    .join('') + `<button type="button" class="chip more-chip" data-genre-more aria-expanded="${open}" aria-label="${open ? 'Chiudi l\'elenco dei generi' : 'Mostra tutti i generi'}">${open ? 'Chiudi' : '…'}</button>`;
  $('f-genre-addrow').hidden = !open;
}

function renderStores() {
  const links = storeLinks({ isbn: toIsbn13($('f-isbn').value), title: $('f-title').value, authors: $('f-authors').value });
  $('f-stores').innerHTML = links.length
    ? 'Cerca su ' + links.map(([name, url]) => `<a href="${esc(url)}" target="_blank" rel="noopener">${name}</a>`).join(' ')
    : '';
}

function markMissing() {
  for (const k of ['title', 'authors', 'publisher', 'pages', 'year']) {
    document.querySelector(`.field[data-key="${k}"]`).classList.toggle('missing', !$('f-' + k).value.trim());
  }
  // (v92) Dettagli dell'edizione chiusi: un avviso solo se manca qualcosa.
  const miss = [['publisher', 'casa editrice'], ['pages', 'pagine'], ['year', 'anno']].filter(([k]) => !$('f-' + k).value.trim()).map(([, l]) => l);
  $('f-edition-note').textContent = miss.length ? '· manca: ' + miss.join(', ') : '';
  $('f-edition').classList.toggle('missing', miss.length > 0);
  document.querySelector('.field[data-key="genres"]').classList.toggle('missing', current.selected.size === 0);
}

function readForm() {
  const b = current.book, price0 = Number(b.price) || 0;
  for (const k of FIELDS) b[k] = $('f-' + k).value.trim();
  if (current.list && !current.lib && Number(b.price) > 0 && Number(b.price) !== price0) b.coverPrice = Number(b.price);
  // (v93) «Finito nel» corretto a mano: si sposta anche la data nello storico, così «Il mio anno» la segue.
  if (b.readAt && b.readAt !== current.readAt0) {
    const v = b.readAt;
    let iso = '', m;
    if ((m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) iso = m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
    else if ((m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/))) iso = v;
    const y = (v.match(/(?:^|\D)((?:19|20)\d{2})(?:\D|$)/) || [])[1];
    const d = doneBy(b, readerFor(b)) || readsOf(b).filter((r) => r.end).pop();
    if (d && (iso || y)) d.end = iso || (y + (d.end ? d.end.slice(4) : '-12-31'));
  }
  b.isbn = toIsbn13(b.isbn) || cleanIsbn(b.isbn);
  b.genres = state.genres.filter((g) => current.selected.has(g));
  b.list = current.lib ? '' : (current.list || '');
  if (current.lib) {
    b.biblioteca = true; b.media = []; b.owners = []; b.shelf = ''; b.loanTo = ''; b.loanDate = ''; b.price = ''; b.boughtAt = '';
    b.presoIl = $('f-presoIl').value || today();
    b.scadenza = $('f-scadenza').value || addDays(b.presoIl, LIB_DAYS);
    b.restituitoIl = $('f-restituitoIl').value || '';
  } else if (b.biblioteca) { b.biblioteca = false; }
  b.media = Object.keys(MEDIA).filter((k) => current.media.has(k) && !(b.list && k === 'paper'));
  if (!b.list && !b.biblioteca && !b.media.length) b.media = ['paper'];
  if (!b.list && !b.biblioteca && !b.media.includes('paper')) { current.place = ''; b.format = ''; b.loanTo = ''; }
  if (current.pastRead && canRead(b) && current.status === 'read') {
    // (v94) «Letto in passato»: nessuna data inventata, al massimo l'anno scritto da chi lo segna.
    const who = readerFor(b);
    b.reads = readsOf(b).filter((r) => r.end || (who && r.who && r.who !== who));
    b.status = 'read';
    b.startedAt = '';
  } else setStatus(b, canRead(b) ? current.status : '');
  if (b.status === 'read' && $('f-readAt').value) b.readAt = $('f-readAt').value;
  b.prontoPost = $('f-prontoPost').checked;
  b.pubblicato = $('f-pubblicato').checked;
  if (!b.pubblicato) b.pubblicatoIl = '';
  else if (!b.pubblicatoIl) b.pubblicatoIl = today();
  b.shelf = current.place || '';
  if (!b.shelf) b.shelfRow = '';
  b.owners = state.owners.filter((o) => current.owners.has(o));
  delete b.owner;
  current.votes[current.voter] = current.rating || 0;
  for (const w of new Set([...Object.keys(current.votes), ...Object.keys(current.votes0)])) if ((current.votes[w] || 0) !== (current.votes0[w] || 0)) setVote(b, w, current.votes[w] || 0);
  if (b.loanTo && !b.loanDate) b.loanDate = today();
  if (!b.loanTo) b.loanDate = '';
  // (v98) Un libro della biblioteca non ha versione, proprietario, mobile, acquisto né prestito.
  if (b.biblioteca) Object.assign(b, { media: [], owners: [], shelf: '', shelfRow: '', loanTo: '', loanDate: '', price: '', boughtAt: '' });
  return b;
}

/* Appena un libro diventa «Letto» si chiede com'era: stelle da 1 a 5 e due righe di commento.
   Si può sempre rimandare: voto e commento restano modificabili dalla scheda. */
let reviewLater = null; // cosa fare se si sceglie «Più tardi»
let reviewId = '', reviewStars = 0, reviewVoter = '', reviewVotes = {};
function renderReviewStars() {
  $('review-voters').innerHTML = voterChips({ ...reviewVotes, [reviewVoter]: reviewStars }, reviewVoter);
  paintRate($('review-stars'), reviewStars);
}
function openReview(b, later) {
  reviewId = b.id; reviewLater = later || null;
  reviewVotes = votesOf(b);
  reviewVoter = defaultVoter(b);
  reviewStars = reviewVotes[reviewVoter] || 0;
  $('review-title').textContent = 'Com\'era «' + (b.title || 'questo libro') + '»?';
  $('review-text').value = b.notes || '';
  $('review-when').value = b.readAt || '';
  $('review-when').parentNode.hidden = b.status !== 'read'; // lo sta ancora leggendo qualcun altro: la data del libro non c'è
  $('review-card').style.setProperty('--book', bookColor(b));
  renderReviewStars();
  show('review');
}
function saveReview() {
  const b = state.books.find((x) => x.id === reviewId);
  if (b) {
    reviewVotes[reviewVoter] = reviewStars;
    for (const [w, v] of Object.entries(reviewVotes)) if ((v || 0) !== voteOf(b, w)) setVote(b, w, v);
    b.notes = $('review-text').value.trim();
    if (b.status === 'read') b.readAt = $('review-when').value.trim(); // serve all'anno in libri e all'obiettivo
    b.updatedAt = Date.now();
    renderList();
    if (!$('view').hidden && viewId === b.id) renderView(b);
    // (v93) «Salvata» solo se il telefono l'ha davvero salvata; altrimenti la finestra resta aperta con il testo.
    saveStateAsync().then((ok) => {
      if (ok) { toast(reviewStars || b.notes ? 'Recensione salvata' : 'Salvato'); hide('review'); }
      else toast('Recensione NON salvata: il testo è ancora qui. Copialo o riprova.');
    });
    return;
  }
  hide('review');
}

function saveBook(noReview) {
  const wasRead = current.book.status === 'read';
  const b = readForm();
  if (!b.title) {
    toast('Scrivi almeno il titolo.');
    $('f-title').focus();
    return false;
  }
  b.updatedAt = Date.now();
  if (!current.isNew) delete b.forse; // aprendo e salvando la scheda si è deciso di tenerlo
  if (current.isNew) {
    b.id = newId();
    b.addedAt = Date.now();
    state.books.push(b);
  } else {
    const i = state.books.findIndex((x) => x.id === b.id);
    if (i >= 0) state.books[i] = b;
  }
  if (!saveState()) return false;
  if (current.isNew) { lastAddedId = b.id; setTimeout(() => { lastAddedId = ''; }, 1500); }
  renderList();
  refreshColors();
  if (!$('view').hidden) renderView(b);
  if (!$('batch').hidden) renderBatch();
  toast(b.list ? 'Salvato in «' + b.list + '»' : current.isNew ? (b.biblioteca ? 'Aggiunto in Biblioteca, da restituire entro il ' + shortDate(b.scadenza) : 'Aggiunto in libreria') : 'Salvato', null, null, b.cover);
  // Segnato «Letto» dal modulo senza dare un voto: si chiede subito la recensione.
  if (!noReview && b.status === 'read' && !wasRead && !voteOf(b, defaultVoter(b))) openReview(b);
  return true;
}

function addGenre(name) {
  name = name.trim().replace(/\s+/g, ' ');
  if (!name) return '';
  const existing = state.genres.find((g) => g.toLowerCase() === name.toLowerCase());
  if (existing) return existing;
  state.genres.push(name);
  saveState();
  return name;
}

/* Riduce una foto a una miniatura leggera, da salvare insieme al libro. */
function fileToThumb(file, maxSide = 420) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.72));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Immagine non leggibile')); };
    img.src = url;
  });
}

/* ================= FOTO DELLA COPERTINA (v79) =================
   Per i libri senza codice a barre (vecchi Oscar, volumi da edicola) e per cambiare la copertina:
   il Bibliotecario legge titolo, autore ed editore, cerca l'edizione e indica i quattro angoli del libro;
   l'app taglia e raddrizza la foto, che diventa la copertina. */
const canCoverAI = () => typeof askClaude === 'function' && typeof cloud !== 'undefined' && cloud && cloud.lib && navigator.onLine !== false;
function imageToCanvas(src, max = 1600) {
  const w = src.videoWidth || src.naturalWidth || src.width, h = src.videoHeight || src.naturalHeight || src.height;
  const k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return c;
}
function fileToCanvas(file, max = 1600) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { const c = imageToCanvas(img, max); URL.revokeObjectURL(url); resolve(c); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Immagine non leggibile')); };
    img.src = url;
  });
}
/* Raddrizza il quadrilatero (angoli in alto a sinistra, alto a destra, basso a destra, basso a sinistra) in un rettangolo. */
function warpQuad(src, pts, maxSide = 480) {
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const [p0, p1, p2, p3] = pts;
  let W = (d(p0, p1) + d(p3, p2)) / 2, H = (d(p0, p3) + d(p1, p2)) / 2;
  if (W < 40 || H < 40) return null;
  const k = Math.min(1, maxSide / Math.max(W, H));
  W = Math.round(W * k); H = Math.round(H * k);
  // Dal quadrato unitario al quadrilatero (Heckbert): per ogni pixel d'arrivo si trova il punto nella foto.
  const [x0, y0] = p0, [x1, y1] = p1, [x2, y2] = p2, [x3, y3] = p3;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  let g = 0, hh = 0;
  const den = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) { if (Math.abs(den) < 1e-9) return null; g = (dx3 * dy2 - dx2 * dy3) / den; hh = (dx1 * dy3 - dx3 * dy1) / den; }
  const a = x1 - x0 + g * x1, b = x3 - x0 + hh * x3, c = x0, dd = y1 - y0 + g * y1, e = y3 - y0 + hh * y3, f = y0;
  const sw = src.width, sh = src.height;
  const sdata = src.getContext('2d').getImageData(0, 0, sw, sh).data;
  const out = document.createElement('canvas');
  out.width = W; out.height = H;
  const octx = out.getContext('2d');
  const odata = octx.createImageData(W, H);
  const o = odata.data;
  for (let j = 0; j < H; j++) {
    const v = (j + 0.5) / H;
    for (let i = 0; i < W; i++) {
      const u = (i + 0.5) / W;
      const z = g * u + hh * v + 1;
      let x = (a * u + b * v + c) / z, y = (dd * u + e * v + f) / z;
      x = Math.max(0, Math.min(sw - 1.001, x - 0.5)); y = Math.max(0, Math.min(sh - 1.001, y - 0.5));
      const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi;
      const i00 = (yi * sw + xi) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
      const k2 = (j * W + i) * 4;
      for (let ch = 0; ch < 3; ch++) {
        o[k2 + ch] = (sdata[i00 + ch] * (1 - fx) + sdata[i10 + ch] * fx) * (1 - fy) + (sdata[i01 + ch] * (1 - fx) + sdata[i11 + ch] * fx) * fy;
      }
      o[k2 + 3] = 255;
    }
  }
  octx.putImageData(odata, 0, 0);
  return out;
}
const canvasThumb = (c, max = 480) => imageToCanvas(c, max).toDataURL('image/jpeg', 0.76);
/* (v101) Gira di un quarto, in senso orario, una copertina fotografata. Quelle dei cataloghi sono già dritte. */
const TURN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4v5h-5M19.5 9A8 8 0 1 0 20 13.5"/></svg>';
const canRotate = (cover) => /^data:image\//.test(cover || '');
function rotateCover(cover) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalHeight; c.height = img.naturalWidth;
      const x = c.getContext('2d');
      x.translate(c.width, 0); x.rotate(Math.PI / 2); x.drawImage(img, 0, 0);
      resolve(c.toDataURL('image/jpeg', 0.88));
    };
    img.onerror = () => reject(new Error('Immagine non leggibile'));
    img.src = cover;
  });
}
/* Manda la foto al Bibliotecario. cerca=false: solo ritaglio e lettura, senza cercare l'edizione sul web. */
async function coverAI(canvas, cerca = true) {
  const immagine = canvas.toDataURL('image/jpeg', 0.82).split(',')[1];
  const r = await askClaude({ azione: 'copertina', immagine, larghezza: canvas.width, altezza: canvas.height, cerca });
  if (!r || !r.ok) throw new Error((r && r.error) || 'nessuna risposta');
  let cropped = null;
  if (Array.isArray(r.angoli)) { try { cropped = warpQuad(canvas, r.angoli); } catch (e) { cropped = null; } }
  return { libro: r.libro || {}, cover: canvasThumb(cropped || canvas) };
}
/* Dalla risposta del Bibliotecario ai campi della scheda dell'app. */
function bookFromCover(l) {
  return {
    title: l.titolo || '', subtitle: l.sottotitolo || '', authors: l.autori || '', publisher: l.editore || '',
    year: l.anno || '', pages: l.pagine ? String(l.pagine) : '', isbn: l.isbn || '', lang: l.lingua || '',
    series: l.collana || '', seriesNum: l.numero ? String(l.numero) : '',
  };
}
/* ---------- Edizioni diverse dello stesso libro (v107) ----------
   Per chi colleziona: stesso titolo e autore non vuol dire stesso libro. Le edizioni si collegano con b.opera (l'identificativo
   della prima); quelle con lo stesso titolo e autore si riconoscono da sole. I volumi di una serie non sono edizioni. */
let edOf = null; // si sta aggiungendo un'altra edizione di questo libro
const edKey = (b) => b.opera || b.id;
const workTitle = (t) => norm(String(t || '').replace(/[.,:;(\-–—\s]+(?:nuova\s+)?(?:ediz(?:ione)?\b|testo\s.*a fronte|con cd|con audio|versione integrale|integrale\b|illustrata?\b).*$/i, ''));
const lastName = (s) => norm(firstAuthor(s)).split(' ').pop() || '';
const volClash = (x, y) => { const p = seriesNumOf(x), q = seriesNumOf(y); return p !== q && Boolean(p || q); };
function sameWork(x, y) {
  if (edKey(x) === edKey(y)) return true;
  const t = workTitle(x.title);
  return Boolean(t) && t === workTitle(y.title) && Boolean(lastName(x.authors)) && lastName(x.authors) === lastName(y.authors) && !volClash(x, y) && !(norm(x.subtitle) && norm(y.subtitle) && norm(x.subtitle) !== norm(y.subtitle) && x.series);
}
const editionsOf = (b) => state.books.filter((x) => x.id !== b.id && sameWork(b, x));
const edLabel = (b) => [b.edizione, b.publisher, b.year, b.lang && b.lang !== 'it' ? LANGS[b.lang] : ''].filter(Boolean).join(', ') || 'Edizione senza dati';
const edWhose = (b) => (b.list ? 'Tra i desideri' : isLib(b) ? 'Della biblioteca' : 'Il vostro');
function linkEditions(x, y) {
  const from = edKey(y), to = edKey(x);
  if (from === to) return;
  for (const b of state.books) if (edKey(b) === from) { b.opera = to; b.updatedAt = Date.now(); }
}
function editionsHtml(b) {
  const L = editionsOf(b);
  return (L.length ? `<p class="view-label">Le altre edizioni · ${L.length}</p><div class="ed-rail">${L.map((x) => `<button type="button" class="ed-item" data-ed="${esc(x.id)}">${coverHtml(x, true)}<b>${esc(x.title)}</b><span>${esc(edLabel(x))}${x.list ? ' · desiderio' : isLib(x) ? ' · biblioteca' : ''}</span></button>`).join('')}</div>` : '')
    + `<div class="ed-acts"><button type="button" class="link-btn" data-act="ed-add">+ Aggiungi un'altra edizione</button><button type="button" class="link-btn" data-act="ed-link">Collega un libro che avete</button></div>`;
}
function addEdition(b) {
  hide('view');
  openScanner('add').then(() => { if (!$('scanner').hidden) setScanStatus('Inquadra il codice o la copertina dell\'altra edizione di «' + b.title + '»'); });
  edOf = b.id;
}
/* Finestra: ne avete già uno. fresh = { title, authors, publisher, year, cover, isbn } di quello nuovo. */
let edAsk = null;
function askEdition(same, fresh, onNew) {
  edAsk = { same, onNew };
  const twin = fresh.isbn && fresh.isbn === same.isbn, when = same.addedAt ? ', aggiunto il ' + new Date(same.addedAt).toLocaleDateString('it-IT') : '';
  $('ed-title').textContent = 'Ne avete già uno';
  $('ed-body').innerHTML = `<div class="ed-pair"><div>${coverHtml(same, true)}<b>${edWhose(same)}</b><span>${esc(edLabel(same))}</span></div><div>${fresh.cover ? coverHtml({ ...fresh, id: '' }, true) : '<span class="cover big ed-q">?</span>'}<b>Questo</b><span>${esc(twin ? 'Stesso ISBN' : edLabel(fresh))}</span></div></div>
    <p class="hint">«${esc(same.title)}»${esc(when)}. ${twin ? 'Il codice è lo stesso: può essere una seconda copia o una ristampa.' : 'Se la copertina o l\'editore sono diversi, è un\'altra edizione.'}</p>`;
  $('ed-open').textContent = 'Apri il vostro';
  $('ed-new').className = 'btn primary wide';
  $('ed-new').textContent = twin ? 'Aggiungi un\'altra copia' : 'È un\'altra edizione: aggiungila';
  $('ed-list').innerHTML = '';
  $('ed-new').hidden = $('ed-open').hidden = false;
  show('ed-dialog');
}
/* ---------- Dalla biblioteca a casa nostra (v110) ----------
   Un libro già passato dalla biblioteca e poi comprato o ricevuto in regalo resta la stessa scheda, così non si perdono voto,
   letture, citazioni, appunti e immagini. b.daBiblio = { presoIl, restituitoIl } ricorda da dove era passato.
   fresh = i dati della copia nuova, se è un'altra edizione: editore, anno, pagine, ISBN e copertina diventano i suoi. */
const restore = (b, prev) => { for (const k of Object.keys(b)) delete b[k]; Object.assign(b, prev, { updatedAt: Date.now() }); };
const otherEdition = (b, f) => Boolean(f && ((f.isbn && b.isbn && f.isbn !== b.isbn) || (f.publisher && b.publisher && !norm(f.publisher).includes(norm(b.publisher)) && !norm(b.publisher).includes(norm(f.publisher)))));
function ownLib(b, gift, fresh) {
  b.daBiblio = { presoIl: b.presoIl || '', restituitoIl: b.restituitoIl || '' };
  Object.assign(b, { biblioteca: false, media: ['paper'], presoIl: '', scadenza: '', restituitoIl: '' });
  if (gift) { b.regalatoIl = today(); b.boughtAt = ''; } else if (!b.boughtAt) b.boughtAt = today();
  if (otherEdition(b, fresh)) for (const k of ['isbn', 'publisher', 'year', 'pages']) b[k] = fresh[k] || '';
  else if (fresh && fresh.isbn && !b.isbn) b.isbn = fresh.isbn;
  if (fresh && fresh.cover) b.cover = fresh.cover;
  b.updatedAt = Date.now();
}
function borrowAgain(b) { b.restituitoIl = ''; b.presoIl = today(); b.scadenza = addDays(today(), LIB_DAYS); b.updatedAt = Date.now(); }
const hadLib = (b) => (b.restituitoIl ? 'preso in biblioteca' + (b.presoIl ? ' ' + whenLib(b.presoIl) : '') + ' e restituito il ' + shortDate(b.restituitoIl) : 'in prestito dalla biblioteca' + (b.scadenza ? ' fino al ' + shortDate(b.scadenza) : ''));
function whenLib(iso) { const m = new Date(iso + 'T12:00:00').toLocaleDateString('it-IT', { month: 'long', year: 'numeric' }); return (/^[ao]/.test(m) && !/^o/.test(m) ? 'ad ' : 'a ') + m; }
const keptText = (b) => { const n = (typeof imagesOf === 'function' ? imagesOf(b).length : 0), L = [Object.keys(votesOf(b)).length ? 'voto' : '', readsOf(b).length ? 'letture' : '', (b.quotes || []).length ? 'citazioni' : '', (b.pensieri || []).length ? 'pensieri' : '', n ? 'immagini' : ''].filter(Boolean); return L.length ? 'Restano ' + (L.length > 1 ? L.slice(0, -1).join(', ') + ' e ' + L[L.length - 1] : L[0]) + '.' : ''; };
const libLine = (b) => { const d = b.daBiblio; return d ? (b.status === 'read' ? 'Letto prima dalla biblioteca' : 'Preso prima in biblioteca') + (d.presoIl ? ', ' + whenLib(d.presoIl) : '') + '.' : ''; };
const ownButtons = (id, again) => `<div class="own-acts"><button type="button" class="btn primary" data-own="buy" data-own-id="${esc(id)}">Comprato</button><button type="button" class="btn primary" data-own="gift" data-own-id="${esc(id)}">Regalato</button>${again ? `<button type="button" class="btn ghost wide" data-own="again" data-own-id="${esc(id)}">Ripreso in prestito</button>` : ''}</div>`;
function ownPair(b, fresh) {
  const diff = otherEdition(b, fresh);
  return (diff ? `<div class="ed-pair"><div>${coverHtml(b, true)}<b>Della biblioteca</b><span>${esc(edLabel(b))}</span></div><div>${coverHtml({ ...fresh, id: '', title: fresh.title || b.title }, true)}<b>Questo</b><span>${esc(edLabel(fresh))}</span></div></div>` : `<div class="own-one">${coverHtml(b, true)}</div>`)
    + `<p class="twin-t">${esc(b.title)}</p><p class="hint own-hint">${b.restituitoIl ? 'L\'avevate' : 'L\'avete'} ${esc(hadLib(b))}. ${esc(keptText(b))}${diff ? ' È un\'altra edizione: se è vostro, editore, anno e copertina diventano quelli della vostra copia.' : ''}</p>`;
}
function askOwn(b, fresh, apart) {
  edAsk = { own: b, fresh, onNew: apart };
  $('ed-title').textContent = b.restituitoIl ? 'Questo lo conoscete già. Ora è vostro?' : 'È quello della biblioteca. Ora è vostro?';
  $('ed-body').innerHTML = ownPair(b, fresh) + ownButtons(b.id, b.restituitoIl);
  $('ed-new').textContent = 'È un altro libro: aggiungilo a parte';
  $('ed-new').hidden = !apart;
  $('ed-new').className = 'btn ghost wide';
  $('ed-open').textContent = 'Apri la scheda';
  $('ed-open').hidden = false;
  $('ed-list').innerHTML = '';
  show('ed-dialog');
}
function chooseOwn(how) {
  const b = edAsk && edAsk.own, fresh = edAsk && edAsk.fresh;
  if (!b) return;
  const prev = { ...b };
  if (how === 'again') borrowAgain(b); else ownLib(b, how === 'gift', fresh);
  saveState(); hide('ed-dialog'); renderList();
  if (how === 'again') openView(b);
  else { hide('view'); openBook(b, { banner: 'Ora è vostro: voto, letture e appunti ci sono ancora. Scegliete di chi è e dove sta.' }); }
  toast(how === 'again' ? 'Di nuovo in prestito fino al ' + shortDate(b.scadenza) : 'Spostato in libreria', 'Annulla', () => { restore(b, prev); saveState(); hide('book'); renderList(); openView(b); });
}
// In raffica la domanda arriva nel riepilogo; finché non si risponde il libro resta com'è.
function chooseBatchOwn(id, how) {
  const it = batch.items.find((x) => x.own && x.id === id), b = state.books.find((x) => x.id === id);
  if (!it || !b) return;
  it.own = false;
  batch.items = batch.items.filter((x) => !(x.own && x.id === id)); // preso due volte: codice e copertina
  if (how === 'buy' || how === 'gift') {
    ownLib(b, how === 'gift', it.fresh);
    if (it.later) { for (const change of it.later) change(b); it.later = null; }
  } else { if (how === 'again') borrowAgain(b); it.id = ''; it.state = 'dup'; }
  saveState(); renderBatch(); renderList();
  if (!batch.items.some((x) => x.own)) askBatchOwners();
}
const libMatch = (d) => { const s = findSameBook(d); return s && isLib(s) ? s : null; };
function askLink(b) {
  edAsk = { link: b };
  $('ed-title').textContent = 'Quale libro è un\'altra edizione?';
  $('ed-body').innerHTML = `<p class="hint">Per esempio la versione in un'altra lingua. I due libri restano separati, ma si trovano a vicenda.</p><input type="search" id="ed-q" placeholder="Cerca titolo o autore" aria-label="Cerca tra i vostri libri" autocomplete="off">`;
  $('ed-new').hidden = $('ed-open').hidden = true;
  renderLinkList();
  show('ed-dialog');
}
function renderLinkList() {
  const b = edAsk.link, q = norm($('ed-q').value), raw = $('ed-q').value.trim().toLowerCase();
  const L = state.books.filter((x) => x.id !== b.id && x.title && !sameWork(b, x) && (raw ? (q && norm(x.title + ' ' + x.authors).includes(q)) || (x.title + ' ' + x.authors).toLowerCase().includes(raw) : lastName(x.authors) && lastName(x.authors) === lastName(b.authors) || (x.lang && x.lang !== (b.lang || 'it')))).slice(0, 12);
  $('ed-list').innerHTML = L.map((x) => bookRowHtml(x, `data-link="${esc(x.id)}"`)).join('') || (raw ? '<p class="hint">Nessun libro trovato.</p>' : '');
}
/* Il libro c'è già? Per ISBN oppure per titolo e autore. */
function findSameBook(d) {
  if (d.isbn) { const x = state.books.find((b) => b.isbn === d.isbn); if (x) return x; }
  const t = norm(d.title), a = norm(firstAuthor(d.authors));
  if (!t) return null;
  return state.books.find((b) => norm(b.title) === t && (!a || !b.authors || norm(firstAuthor(b.authors)) === a) && !volClash(b, { ...d, series: d.series || '' })) || null;
}
/* Con l'ISBN trovato si completano dai cataloghi trama, genere e quello che manca (la copertina resta la foto). */
/* (v109) La copertina si legge senza ricerca sul web (2 secondi invece di 5-9, e costa meno); il resto viene da Google Books, gratis.
   ISBN, anno e pagine si prendono solo se l'editore è lo stesso: se no sarebbero di un'altra edizione. */
async function enrichByTitle(d) {
  if (d.isbn || !d.title) return d;
  try {
    const main = d.title.split(/\s*[:(–—]\s*|\s+-\s+/)[0].trim() || d.title, t = norm(main), last = lastName(d.authors);
    const data = await getJson(googleUrl('maxResults=20&q=' + encodeURIComponent('intitle:' + JSON.stringify(main) + (d.authors ? ' inauthor:' + JSON.stringify(firstAuthor(d.authors)) : ''))), 4000);
    const hits = (data.items || []).map(fromGoogleItem).filter((x) => { const n = norm(x.title); return n && t && (n.startsWith(t) || t.startsWith(n)) && (!last || norm(x.authors).includes(last)) && !(d.seriesNum && x.seriesNum && Number(d.seriesNum) !== Number(x.seriesNum)); });
    const pub = (x) => norm(cleanPublisher(x || '')), p = pub(d.publisher);
    const same = p ? hits.filter((x) => { const q = pub(x.publisher); return q && (q.includes(p) || p.includes(q)); }) : [];
    const ed = same.length && (d.year ? same.find((x) => String(x.year) === String(d.year)) : same.find((x) => x.isbn && x.pages) || same[0]);
    if (ed) for (const k of ['isbn', 'year', 'pages', 'subtitle']) if (!d[k] && ed[k]) d[k] = ed[k];
    const it = hits.find((x) => x.description && x.lang === (d.lang || 'it')) || {};
    if (!d.plot && it.description) { d.plot = it.description; d.plotTried = true; }
    if (!d.authors && hits[0]) d.authors = hits[0].authors || '';
    d._subjects = hits.flatMap((x) => x.subjects || []).slice(0, 12);
  } catch (e) { /* restano i dati letti dalla copertina */ }
  return d;
}
async function enrichFromCatalogs(d) {
  if (!d.isbn) return enrichByTitle(d);
  try {
    const { data } = await lookupIsbn(d.isbn);
    if (!data) return d;
    for (const k of ['title', 'subtitle', 'authors', 'publisher', 'year', 'pages', 'lang', 'seriesNum']) if (!d[k] && data[k]) d[k] = data[k];
    if (!d.plot && data.description) d.plot = data.description;
    d.plotTried = true;
    d._subjects = data.subjects;
  } catch (e) { /* restano i dati letti dalla copertina */ }
  return d;
}
/* Nello scanner: il fotogramma della fotocamera, oppure una foto scelta se la fotocamera non c'è. */
function grabFrame() {
  const v = $('video');
  if (!scan.stream || !v.videoWidth) return null;
  return imageToCanvas(v, 1600);
}
/* ---------- Foto della copertina (v108) ----------
   Primo tocco: il riquadro diventa verticale. Secondo tocco: si prende il fotogramma più
   nitido, ritagliato sul riquadro. Se è mosso non si manda al Bibliotecario, così non si spende per una foto inutile. */
function setCover(on) {
  scan.cover = on;
  scan.force = false;
  $('scanner').classList.toggle('verticale', on);
  $('scan-cover-label').textContent = on ? 'Scatta' : 'Foto copertina';
  $('scan-back').hidden = !on;
  $('scan-type').hidden = $('scan-print').hidden = on;
  scan.lastHit = Date.now(); scan.coach = false;
  layoutFrame();
  watchCover();
}
function layoutFrame() {
  $('scanner').style.setProperty('--below', ($('scanner').querySelector('.scan-bottom').offsetHeight + 8) + 'px');
}
// Il riquadro sullo schermo, tradotto in punti del video (che riempie lo schermo tagliando i bordi), con un po' di margine.
function frameRect(v) {
  const r = document.querySelector('.scan-frame span').getBoundingClientRect(), b = v.getBoundingClientRect();
  const k = Math.max(b.width / v.videoWidth, b.height / v.videoHeight);
  const ox = (b.width - v.videoWidth * k) / 2, oy = (b.height - v.videoHeight * k) / 2, m = r.width * 0.09;
  const x0 = Math.max(0, (r.left - m - b.left - ox) / k), y0 = Math.max(0, (r.top - m - b.top - oy) / k);
  const x1 = Math.min(v.videoWidth, (r.right + m - b.left - ox) / k), y1 = Math.min(v.videoHeight, (r.bottom + m - b.top - oy) / k);
  return [x0, y0, x1 - x0, y1 - y0].map(Math.round);
}
/* Nitidezza: quanto si perde sfocando ancora un po' l'immagine. Una foto già mossa non perde quasi nulla (valore basso). */
function sharpness(cv) {
  const w = Math.round(cv.width / 2), hh = Math.round(cv.height / 2);
  const t = scan.probe || (scan.probe = document.createElement('canvas')); t.width = w; t.height = hh;
  const x = t.getContext('2d', { willReadFrequently: true }); x.drawImage(cv, 0, 0, w, hh);
  const d = x.getImageData(0, 0, w, hh).data, g = new Float32Array(w * hh);
  for (let i = 0; i < g.length; i++) g[i] = d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11;
  // Bordi orizzontali e verticali separati: il mosso di solito rovina una direzione sola, e conta la peggiore.
  let all = 0, lost = 0;
  // Media 3×3: toglie la grana e lascia i bordi.
  const raw = g.slice();
  for (let y = 1; y < hh - 1; y++) for (let q = 1, p = y * w + 1; q < w - 1; q++, p++) {
    g[p] = (raw[p - w - 1] + raw[p - w] + raw[p - w + 1] + raw[p - 1] + raw[p] + raw[p + 1] + raw[p + w - 1] + raw[p + w] + raw[p + w + 1]) / 9;
  }
  // Quanto è sgranata: la differenza tipica tra punti vicini. Al buio la soglia sale, se no la grana sembra dettaglio.
  const diffs = [];
  for (let i = w + 1; i < g.length; i += 53) diffs.push(Math.abs(g[i] - g[i - 1]));
  diffs.sort((p, q) => p - q);
  const floor = Math.max(12, (diffs[diffs.length >> 1] || 0) * 5);
  const line = (at, step, n) => {
    for (let i = 4; i < n - 4; i++) {
      const p = at + i * step, e = Math.abs(g[p] - g[p - step]);
      if (e < floor) continue; // grana e fondi uniformi non contano
      const soft = Math.abs(g[p + 3 * step] - g[p - 4 * step]) / 7; // la stessa differenza dopo una media di 7 punti
      all += e; lost += Math.max(0, e - soft);
    }
  };
  for (let y = 0; y < hh; y += 2) line(y * w, 1, w);
  const across = all ? lost / all : 0;
  all = lost = 0;
  for (let q = 0; q < w; q += 2) line(q, w, hh);
  return Math.min(across, all ? lost / all : 0);
}
const SHARP_OK = 0.3, BLUR_MIN = 0.25;
/* (v109) Lo scatto è istantaneo: con il riquadro verticale aperto si guardano già i fotogrammi in arrivo e se ne tengono pochi.
   Al tocco si prende il più nitido dell'ultimo mezzo secondo; si aspetta ancora un attimo solo se sono tutti mossi. */
function watchCover() {
  clearInterval(scan.watchT);
  scan.ring = [];
  if (scan.cover) scan.watchT = setInterval(() => { if (!scan.cover || !scan.stream) return clearInterval(scan.watchT); if (!scan.paused && !scan.shooting) keepFrame(); }, 170);
}
function keepFrame() {
  const v = $('video');
  if (v.readyState < 2 || !v.videoWidth) return null;
  const [x, y, w, hh] = frameRect(v), k = Math.min(1, 1600 / Math.max(w, hh));
  // Tre tele che girano: niente memoria nuova a ogni fotogramma.
  const cv = scan.ring.length >= 3 ? scan.ring.shift().cv : document.createElement('canvas');
  cv.width = Math.round(w * k); cv.height = Math.round(hh * k);
  cv.getContext('2d').drawImage(v, x, y, w, hh, 0, 0, cv.width, cv.height);
  const f = { cv, s: sharpness(cv), at: Date.now() };
  scan.ring.push(f);
  return f;
}
async function shootCover() {
  if (scan.shooting) return null;
  scan.shooting = true;
  try {
    const t0 = Date.now(), best = () => scan.ring.filter((f) => t0 - f.at < 550).sort((p, q) => q.s - p.s)[0];
    keepFrame();
    let f = best();
    while ((!f || f.s < SHARP_OK) && Date.now() - t0 < 500 && scan.stream) { await new Promise((r) => setTimeout(r, 60)); keepFrame(); f = best(); }
    if (!f || !scan.stream) return null;
    if (f.s < BLUR_MIN && !scan.force) {
      scan.force = true; // al secondo tentativo passa comunque: certe copertine sono sfumate di loro
      flashFrame('dup');
      setScanStatus('Mossa, non l\'ho mandata: tieni fermo e tocca di nuovo «Scatta»');
      return null;
    }
    scan.force = false;
    scan.ring = []; // questa tela ora è della foto: le prossime saranno nuove
    return f.cv;
  } finally { scan.shooting = false; }
}
async function coverTap() {
  if (scan.paused && scan.mode !== 'check') return;
  if (!scan.stream || !$('video').videoWidth) return $('scan-cover-file').click();
  if (!scan.cover) { setCover(true); setScanStatus('Riempi il riquadro con la copertina, poi tocca «Scatta»'); layoutFrame(); return; }
  const cv = await shootCover();
  if (cv) coverFromScanner(cv);
}
/* In raffica l'ultima foto resta in miniatura con «Rifai»: la lettura intanto è già partita. */
function releaseShot() { $('scan-shot').hidden = true; batch.held = null; }
function redoShot() {
  const it = batch.held;
  releaseShot();
  if (!it) return;
  if (it.isbn && it.code) batch.needCover = it; // un codice sconosciuto ai cataloghi: si rifà solo la foto
  else {
    it.drop = true;
    batch.items = batch.items.filter((x) => x !== it);
    if (it.id && !it.own) { state.books = state.books.filter((b) => b.id !== it.id); saveState(); renderList(); } // un libro della biblioteca già inserito non si tocca
  }
  setCover(true); renderBatchBar();
  setScanStatus('Rifacciamola: riempi il riquadro e tocca «Scatta»');
}

async function coverFromScanner(canvas) {
  if (!canCoverAI()) return setScanStatus('Per riconoscere la copertina serve la libreria online (Impostazioni).');
  if (navigator.vibrate) navigator.vibrate(40);
  flashFrame('hit');
  if (scan.mode === 'batch') {
    let item = batch.needCover;
    const again = Boolean(item);
    batch.needCover = null;
    if (item) { item.code = true; item.photo = canvas; item.state = 'wait'; }
    else { item = { isbn: '', state: 'wait', id: '', photo: canvas, lib: viewMode === 'lib' }; batch.items.push(item); }
    batch.held = item;
    $('scan-shot-img').src = canvasThumb(canvas);
    $('scan-shot').hidden = false;
    if (again) setCover(false); // era la foto di un libro con il codice: si torna ai codici
    setScanStatus('Presa! Avanti il prossimo');
    renderBatchBar();
    runBatch();
    return;
  }
  scan.paused = true;
  setScanStatus('✨ Il Bibliotecario legge la copertina…');
  try {
    const { libro, cover } = await coverAI(canvas, false);
    const d = bookFromCover(libro);
    const same = findSameBook(d);
    if (scan.mode === 'check') {
      scan.coverDraft = { ...d, cover };
      if (same && same.isbn) return showCheckResult(same.isbn);
      if (same && isLib(same)) { showCheckResult('', '__none__', same); return; }
      if (same) { showCheckResult('', '__none__'); scan.found = same; $('scan-answer').textContent = same.list ? 'È tra i desideri' : 'Sì, ce l\'avete già'; $('scan-detail').textContent = '«' + same.title + '»' + (same.list ? ' è nella lista ' + same.list + '.' : ' è in libreria' + (same.shelf ? ': ' + same.shelf : '') + '.'); $('scan-open').hidden = false; $('scan-wish').hidden = true; return; }
      showCheckResult(d.isbn || '', d.isbn ? '' : '__none__');
      $('scan-detail').textContent = '«' + d.title + '»' + (d.authors ? ' di ' + firstAuthor(d.authors) : '') + ' non è tra i vostri libri.';
      return;
    }
    stopCamera(); hide('scanner');
    const go = async () => {
    await enrichFromCatalogs(d);
    const s2 = suggestGenres(d._subjects, d.authors, d.plot);
    delete d._subjects;
    openBook({ ...d, cover, genres: s2.genres }, { banner: (edOf ? 'Un\'altra edizione, riconosciuta' : 'Riconosciuto') + ' dalla foto della copertina: controlla i dati prima di salvare.' });
    };
    if (edOf || !same) return go();
    if (isLib(same)) return askOwn(same, { ...d, cover }, () => { edOf = same.id; go(); });
    if (same.list) return openDup(same);
    // L'ISBN trovato partendo dalla copertina può essere quello dell'edizione più comune: se è un'altra edizione non si tiene.
    return askEdition(same, { ...d, cover, isbn: d.isbn === same.isbn ? '' : d.isbn }, () => { edOf = same.id; if (d.isbn === same.isbn) d.isbn = ''; go(); });
  } catch (e) {
    scan.paused = false;
    setScanStatus('Non sono riuscito a leggerla (' + (e.message || 'errore') + '). Riprova con più luce.');
  }
}

/* Completa SOLO i campi vuoti: quello che è stato scritto a mano non viene toccato. */
async function refillFromCatalogs() {
  const isbn = toIsbn13($('f-isbn').value);
  if (!isbn) return toast('Per cercare nei cataloghi serve un ISBN valido.');
  toast('Cerco nei cataloghi…');
  const { data, failed } = await lookupIsbn(isbn);
  if (!data) return toast(failed ? 'Cataloghi non raggiungibili: controlla la connessione.' : 'Nessun dato trovato per questo ISBN.');
  let filled = 0;
  for (const k of ['title', 'subtitle', 'authors', 'publisher', 'pages', 'year']) {
    if (!$('f-' + k).value.trim() && data[k]) { $('f-' + k).value = data[k]; filled++; }
  }
  if (!$('f-plot').value.trim() && data.description) { $('f-plot').value = data.description; filled++; }
  if (!current.book.cover) {
    const cover = data.cover || (await probeCover(isbn));
    if (cover) { current.book.cover = cover; renderFormCover(); filled++; }
  }
  if (current.selected.size === 0) {
    const s = suggestGenres(data.subjects, $('f-authors').value, data.description);
    if (s.genres.length) { s.genres.forEach((g) => current.selected.add(g)); renderFormGenres(); filled++; }
  }
  markMissing();
  toast(filled ? 'Campi completati: ' + filled : 'I cataloghi non hanno altri dati.');
}

/* Da un ISBN alla scheda precompilata. È il cuore dell'app. */
async function handleIsbn(isbn, again) {
  const dup = state.books.find((b) => b.isbn === isbn);
  if (dup && !again && !isLib(dup) && !dup.list) return askEdition(dup, { isbn, title: dup.title, cover: dup.cover }, () => { edOf = dup.id; handleIsbn(isbn, true); });
  if (dup && !again) {
    const when = dup.addedAt ? ' il ' + new Date(dup.addedAt).toLocaleDateString('it-IT') : '';
    openDup(dup, when ? ' (aggiunto' + when + ')' : '');
    return;
  }
  const { data, failed, googleDown } = await lookupIsbn(isbn);
  if (!data) {
    openBook({ isbn, genres: [] }, {
      banner: googleDown && !googleKey()
        ? 'Google Books, il catalogo principale, non è ancora attivo: inserisci la chiave nelle Impostazioni. Intanto puoi compilare la scheda a mano.'
        : googleDown
        ? 'Google Books non ha risposto (chiave non valida o limite giornaliero raggiunto). Puoi compilare la scheda a mano e completarla più tardi.'
        : failed
        ? 'Cataloghi non raggiungibili. Puoi compilare la scheda a mano e completarla più tardi.'
        : 'Libro non trovato nei cataloghi. Fotografa la copertina: il Bibliotecario lo riconosce e compila la scheda. L\'ISBN è già inserito.',
      offerPhoto: true,
    });
    return;
  }
  if (!data.cover) data.cover = await probeCover(isbn);
  const lent = again || edOf ? null : libMatch(data);
  if (lent) return askOwn(lent, { ...data, isbn }, () => { edOf = lent.id; handleIsbn(isbn, true); });
  const s = suggestGenres(data.subjects, data.authors, data.description);
  const note = s.source === 'author' ? 'suggerito dai tuoi libri di ' + firstAuthor(data.authors)
    : s.source === 'catalog' ? 'suggerito dal catalogo, correggilo se serve' : 'scegline uno o più';
  openBook({ ...data, subjects: undefined, description: undefined, plot: data.description || '', plotTried: true, genres: s.genres }, { genreNote: '(' + note + ')' });
}

/* ================= 7. SCANNER ================= */

let scan = { stream: null, timer: null, busy: false, native: null, zxing: null, canvas: null, mode: 'add', paused: false, found: null, isbn: '' };

function zxingReader() {
  if (!scan.zxing && window.ZXing) {
    const hints = new Map();
    hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, [ZXing.BarcodeFormat.EAN_13]);
    hints.set(ZXing.DecodeHintType.TRY_HARDER, true);
    scan.zxing = new ZXing.MultiFormatReader();
    scan.zxing.setHints(hints);
  }
  return scan.zxing;
}

/* Legge un codice EAN-13 da un canvas. Restituisce le cifre oppure ''. */
function decodeCanvas(canvas) {
  const reader = zxingReader();
  if (!reader) return '';
  try {
    const source = new ZXing.HTMLCanvasElementLuminanceSource(canvas);
    const bitmap = new ZXing.BinaryBitmap(new ZXing.HybridBinarizer(source));
    return reader.decodeWithState(bitmap).getText();
  } catch (e) {
    return '';
  } finally {
    reader.reset();
  }
}

async function nativeDetector() {
  if (scan.native !== null) return scan.native;
  scan.native = false;
  try {
    if ('BarcodeDetector' in window) {
      const formats = await window.BarcodeDetector.getSupportedFormats();
      if (formats.includes('ean_13')) scan.native = new window.BarcodeDetector({ formats: ['ean_13'] });
    }
  } catch (e) { /* si usa la libreria ZXing */ }
  return scan.native;
}

/* (v107) Lettore forte per iPhone (e di riserva per tutti): zxing-cpp in WebAssembly, si carica solo aprendo lo scanner.
   A ogni fotogramma un passaggio diverso, perché ognuno legge codici che gli altri non vedono:
   0 = fotogramma intero (anche storto, scuro o fuori centro); 1 e 3 = centro ingrandito e reso nitido; 2 = centro ingrandito. */
let strong = null;
function strongReader() {
  if (strong) return strong;
  strong = new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = 'vendor/zxing-wasm.js?v=' + APP_VERSION;
    s.onload = async () => {
      try {
        await ZXingWASM.prepareZXingModule({ overrides: { locateFile: (p) => (p.endsWith('.wasm') ? 'vendor/zxing_reader.wasm' : p) }, fireImmediately: true });
        resolve(ZXingWASM);
      } catch (e) { resolve(null); }
    };
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
  }).then((r) => { if (!r) strong = null; return r; });
  return strong;
}
function sharpen(d, amount, rad) {
  const w = d.width, hh = d.height, n = w * hh, g = new Float32Array(n), px = d.data;
  for (let i = 0; i < n; i++) g[i] = px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11;
  let m = g;
  for (let q = 0; q < 2; q++) {
    const o = new Float32Array(n), k = 2 * rad + 1;
    for (let y = 0; y < hh; y++) {
      const r = y * w; let sum = 0;
      for (let i = -rad; i <= rad; i++) sum += m[r + Math.max(0, i)];
      for (let x = 0; x < w; x++) { o[r + x] = sum / k; sum += m[r + Math.min(w - 1, x + rad + 1)] - m[r + Math.max(0, x - rad)]; }
    }
    m = o;
  }
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) { out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = g[i] + (g[i] - m[i]) * amount; out[i * 4 + 3] = 255; }
  return new ImageData(out, w, hh);
}
async function strongPass(lib, source, w, h, pass) {
  const cv = scan.canvas || (scan.canvas = document.createElement('canvas')), x = cv.getContext('2d', { willReadFrequently: true });
  if (pass === 0) { const k = Math.min(1, 1920 / Math.max(w, h)); cv.width = Math.round(w * k); cv.height = Math.round(h * k); x.drawImage(source, 0, 0, cv.width, cv.height); }
  else {
    // La fascia centrale del riquadro, ingrandita: al massimo 1700 punti di larghezza per restare veloci.
    const sw = w * 0.8, sh = Math.min(h * 0.5, sw * 0.66), k = Math.min(2, 1700 / sw);
    cv.width = Math.round(sw * k); cv.height = Math.round(sh * k); x.imageSmoothingQuality = 'high';
    x.drawImage(source, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, cv.width, cv.height);
  }
  let d = x.getImageData(0, 0, cv.width, cv.height);
  if (pass === 1 || pass === 3) d = sharpen(d, 2.5, 5);
  const r = await lib.readBarcodes(d, { formats: ['EAN13'], tryHarder: true, tryRotate: true, tryInvert: false, tryDownscale: true, maxNumberOfSymbols: 1, binarizer: pass === 3 ? 'FixedThreshold' : 'LocalAverage' });
  return r.length ? r[0].text : '';
}
/* Un codice 978/979 letto dall'immagine com'è vale subito. Quelli letti dall'immagine resa nitida (sure = false) e gli altri codici
   (edicola, codici interni) solo se letti due volte uguali: da sfocati capita di leggere un numero sbagliato. */
function trustCode(text, sure = true) {
  if (!text) return '';
  if (sure && toIsbn13(text)) { scan.doubt = ''; return text; }
  if (scan.doubt === text) return text;
  scan.doubt = text;
  return '';
}
async function readFrame(source, w, h) {
  const detector = await nativeDetector();
  let native = '';
  if (detector) {
    try { const codes = await detector.detect(source); if (codes.length) return codes[0].rawValue; native = 'vuoto'; } catch (e) { scan.native = false; }
  }
  const lib = await Promise.race([strongReader(), new Promise((r) => setTimeout(() => r(undefined), 40))]);
  if (lib) {
    try { scan.pass = ((scan.pass ?? -1) + 1) % 4; const p = scan.pass; return trustCode(await strongPass(lib, source, w, h, p), p === 0 || p === 2); } catch (e) { /* si usa la riserva */ }
  }
  if (native) return '';
  // Riserva: finché il lettore forte non è pronto, la fascia centrale passa a ZXing.
  const c = scan.canvas || (scan.canvas = document.createElement('canvas'));
  const sx = w * 0.06, sw = w * 0.88, sy = h * 0.28, sh = h * 0.44;
  const scale = Math.min(1, 1100 / sw);
  c.width = Math.round(sw * scale);
  c.height = Math.round(sh * scale);
  c.getContext('2d', { willReadFrequently: true }).drawImage(source, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return trustCode(decodeCanvas(c));
}
// Una foto ferma: tutti i passaggi, uno dopo l'altro.
async function readStill(canvas) {
  const detector = await nativeDetector();
  if (detector) { try { const r = await detector.detect(canvas); if (r.length) return r[0].rawValue; } catch (e) { /* lettore forte sotto */ } }
  const lib = await strongReader();
  let sharp = '';
  if (lib) for (const p of [0, 2, 1, 3]) {
    try {
      const t = await strongPass(lib, canvas, canvas.width, canvas.height, p);
      if (toIsbn13(t) && (p === 0 || p === 2 || t === sharp)) return t;
      if (toIsbn13(t)) sharp = t;
    } catch (e) { /* prossimo */ }
  }
  const t = decodeCanvas(canvas);
  return toIsbn13(t) ? t : '';
}
/* (v107) L'ISBN scritto in cifre, per i libri senza codice a barre: dietro, o nelle prime pagine. */
function isbnFromText(lines) {
  const text = lines.join('\n').replace(/[‐‑–—]/g, '-');
  for (const m of text.matchAll(/97[89](?:[ -]?\d){10}/g)) { const i = toIsbn13(m[0]); if (i) return i; }
  // Quello vecchio, di 10 cifre, solo accanto alla scritta ISBN: da solo potrebbe essere un telefono.
  for (const m of text.matchAll(/ISBN[^\d]{0,12}(\d(?:[ -]?\d){8}[ -]?[\dXx])/gi)) { const i = toIsbn13(m[1]); if (i) return i; }
  return '';
}
async function readPrinted(canvas) {
  scan.paused = true;
  setScanStatus('Leggo il codice dalla foto…');
  try {
    let text = await readStill(canvas);
    if (!text) {
      if (!canCoverAI()) throw new Error('il codice a barre non si legge; per leggere le cifre serve la libreria online');
      setScanStatus('✨ Leggo le cifre dell\'ISBN…');
      const r = await askClaude({ azione: 'pagina', immagine: canvas.toDataURL('image/jpeg', 0.85).split(',')[1] });
      if (!r || !r.ok) throw new Error((r && r.error) || 'nessuna risposta');
      text = isbnFromText(r.righe || []);
      if (!text) throw new Error('qui non vedo un ISBN: prova con la foto della copertina');
    }
    scan.paused = false;
    await onCode(text);
  } catch (e) { scan.paused = false; setScanStatus('Non riuscito: ' + (e.message || 'riprova') + '.'); }
}

const scanHint = () => (viewMode === 'lib' ? 'Codice coperto dall\'etichetta? Inquadra la copertina e tocca «Foto copertina»' : 'Inquadra il codice a barre sul retro del libro');
async function openScanner(mode) {
  setScanMode(mode === 'check' || mode === 'batch' ? mode : 'add');
  show('scanner'); hide('toast');
  setScanStatus('Avvio la fotocamera…');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setScanStatus('Fotocamera non disponibile qui. Usa «Leggi l\'ISBN scritto» o «Scrivi l\'ISBN».');
    return;
  }
  try {
    scan.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
  } catch (e) {
    setScanStatus(e && e.name === 'NotAllowedError'
      ? 'Fotocamera non autorizzata. Consenti l\'accesso nelle impostazioni del browser, oppure usa i pulsanti qui sotto.'
      : 'Non riesco ad aprire la fotocamera. Usa i pulsanti qui sotto.');
    return;
  }
  const video = $('video');
  video.srcObject = scan.stream;
  try { await video.play(); } catch (e) { /* parte al primo tocco */ }
  const track = scan.stream.getVideoTracks()[0];
  const caps = track && track.getCapabilities ? track.getCapabilities() : {};
  $('scan-torch').hidden = !caps.torch;
  $('scan-torch').dataset.on = '';
  $('scan-zoom').hidden = !(caps.zoom && caps.zoom.max >= 2);
  $('scan-zoom').dataset.on = '';
  $('scan-zoom').textContent = '2×';
  strongReader();
  scan.lastHit = Date.now(); scan.doubt = '';
  setScanStatus(scanHint());
  scan.timer = setInterval(scanTick, 160);
}

async function toggleZoom() {
  const track = scan.stream && scan.stream.getVideoTracks()[0];
  if (!track) return;
  const on = !$('scan-zoom').dataset.on;
  try { await track.applyConstraints({ advanced: [{ zoom: on ? 2 : 1 }] }); $('scan-zoom').dataset.on = on ? '1' : ''; $('scan-zoom').textContent = on ? '1×' : '2×'; } catch (e) { $('scan-zoom').hidden = true; }
}

async function scanTick() {
  const video = $('video');
  if (scan.busy || scan.paused || scan.shooting || !scan.stream || video.readyState < 2 || !video.videoWidth) return;
  if (scan.cover && (scan.skip = ((scan.skip || 0) + 1) % 4)) return; // con le copertine il codice si cerca più di rado: conta la fluidità
  scan.busy = true;
  try {
    const text = await readFrame(video, video.videoWidth, video.videoHeight);
    if (scan.shooting || (scan.cover && !toIsbn13(text))) return; // con il riquadro verticale valgono solo gli ISBN
    if (text) { if (scan.cover) setCover(false); scan.lastHit = Date.now(); scan.coach = false; await onCode(text); }
    else if (!scan.coach && Date.now() - scan.lastHit > 7000) {
      scan.coach = true;
      setScanStatus('Non lo leggo ancora: allontana il telefono finché è nitido. Se il codice manca o è rovinato, tocca «Leggi l\'ISBN scritto» o «Foto copertina».');
    }
  } finally {
    scan.busy = false;
  }
}

/* Codici che non sono ISBN ma stanno sui libri: 977 dei volumi da edicola, codici interni dei libri vecchi.
   Non si trovano nei cataloghi, ma si tengono nella scheda: così «Ce l'ho già?» li riconosce la volta dopo. */
let pendingBarcode = '';
const otherCode = (text) => { const c = String(text || '').replace(/\D/g, ''); return /^\d{6,14}$/.test(c) ? c : ''; };
const byBarcode = (code) => state.books.find((b) => b.barcode === code);

async function onCode(text) {
  const isbn = toIsbn13(text);
  if (!isbn) {
    const code = otherCode(text);
    if (!code) { setScanStatus('Questo codice non è un ISBN. Cerca il codice che inizia con 978 o 979.'); return; }
    if (scan.mode === 'check') return showCheckResult('', code);
    if (scan.mode === 'batch') return batchCode('', code);
    stopCamera();
    if (navigator.vibrate) navigator.vibrate(60);
    hide('scanner');
    const known = byBarcode(code);
    if (known) return openDup(known);
    return openManualForCode(code);
  }
  scan.coverDraft = null;
  if (scan.mode === 'check') return showCheckResult(isbn);
  if (scan.mode === 'batch') return batchCode(isbn);
  stopCamera();
  if (navigator.vibrate) navigator.vibrate(60);
  setScanStatus('Trovato ' + isbn + '. Cerco il libro…');
  await handleIsbn(isbn);
  hide('scanner');
}

/* Modalità «Ce l'ho già?»: risposta immediata, senza aprire la scheda e senza internet. */
function setScanMode(mode) {
  if (scan.mode === 'batch' && mode !== 'batch') releaseShot();
  scan.mode = mode;
  scan.paused = false;
  setCover(false);
  hide('scan-result');
  $('scan-mode-add').classList.toggle('on', mode === 'add');
  $('scan-mode-check').classList.toggle('on', mode === 'check');
  $('scan-mode-batch').classList.toggle('on', mode === 'batch');
  renderBatchBar();
  if (scan.stream) setScanStatus(mode === 'check' ? 'Inquadra il codice per sapere se il libro è già vostro'
    : mode === 'batch' ? (viewMode === 'lib' ? 'Un libro dopo l\'altro: inquadra il codice o tocca «Foto copertina»' : 'Inquadra un libro dopo l\'altro: li salvo da solo') : scanHint());
}

/* ---------- Scansione a raffica ----------
   Un codice dopo l'altro, senza aprire la scheda: il libro viene cercato e salvato da solo
   mentre si inquadra già il successivo. Alla fine un riepilogo mostra cosa è entrato e cosa
   va completato, e permette di dare a tutti in un colpo la persona, il mobile e lo stato di lettura. */
let batch = { seen: new Set(), items: [], running: false };

function beep() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    batch.audio = batch.audio || new Ctx();
    const o = batch.audio.createOscillator(), g = batch.audio.createGain();
    o.frequency.value = 880; g.gain.value = 0.08;
    o.connect(g); g.connect(batch.audio.destination);
    o.start(); o.stop(batch.audio.currentTime + 0.09);
  } catch (e) { /* senza suono resta il lampo verde */ }
}

function flashFrame(kind) {
  const f = document.querySelector('.scan-frame');
  f.classList.remove('hit', 'dup');
  void f.offsetWidth;
  f.classList.add(kind);
  setTimeout(() => f.classList.remove(kind), 600);
}

function batchCode(isbn, code) {
  const key = isbn || code;
  if (batch.seen.has(key)) return; // il codice resta inquadrato per qualche istante: si conta una volta sola
  batch.seen.add(key);
  batch.needCover = null;
  releaseShot();
  const dup = isbn ? state.books.find((b) => b.isbn === isbn) : byBarcode(code);
  if (dup) {
    if (navigator.vibrate) navigator.vibrate([40, 60, 40]);
    flashFrame('dup');
    if (isLib(dup) && (viewMode !== 'lib' || dup.restituitoIl)) {
      batch.items.push({ isbn, code, state: 'ok', id: dup.id, own: true, fresh: null });
      setScanStatus('«' + dup.title + '» l\'avevate dalla biblioteca: alla fine scegli');
      renderBatchBar();
      return;
    }
    setScanStatus((dup.list ? 'Già tra i desideri: ' : isLib(dup) ? 'Già in Biblioteca: ' : 'Già in libreria: ') + '«' + (dup.title || isbn) + '»');
    return;
  }
  if (navigator.vibrate) navigator.vibrate(60);
  beep();
  flashFrame('hit');
  if (code) {
    // Niente da cercare: il libro entra con il solo codice e va completato a mano nel riepilogo.
    const b = { id: newId(), addedAt: Date.now(), updatedAt: Date.now(), isbn: '', barcode: code, title: '', genres: [], owners: [], list: '', status: '', ...(viewMode === 'lib' ? libNew() : {}) };
    state.books.push(b);
    saveState();
    batch.items.push({ isbn: '', code, state: 'code', id: b.id });
    setScanStatus('Codice da edicola o interno: lo completi alla fine');
    renderBatchBar();
    return;
  }
  batch.items.push({ isbn, state: 'wait', id: '', lib: viewMode === 'lib' });
  setScanStatus('Preso. Avanti il prossimo');
  renderBatchBar();
  runBatch();
}

const want0 = (item) => state.books.find((x) => x.id === item.id);
async function batchLookup(item) {
  let found = null, failed = false;
  if (item.photo) {
    // Copertina fotografata nella raffica: la legge il Bibliotecario, poi i cataloghi completano.
    try {
      const { libro, cover } = await coverAI(item.photo, false);
      item.photo = null;
      if (item.drop) return;
      const d = bookFromCover(libro);
      const fill = item.id && state.books.find((x) => x.id === item.id);
      if (fill) {
        // La foto completa un codice che i cataloghi non conoscono: l'ISBN letto dal codice a barre resta.
        for (const k of ['title', 'subtitle', 'authors', 'publisher', 'year', 'pages', 'lang', 'series', 'seriesNum']) if (!fill[k] && d[k]) fill[k] = d[k];
        fill.cover = cover;
        if (!(fill.genres || []).length) fill.genres = suggestGenres([], d.authors, '').genres.filter((g) => state.genres.includes(g));
        const twin = editionsOf(fill).find((x) => isOwned(x));
        if (twin) { fill.opera = edKey(twin); }
        fill.updatedAt = Date.now(); item.state = 'ok'; saveState();
        return;
      }
      // (v107) Stesso titolo e autore: può essere un'altra edizione. Si aggiunge sempre e nel riepilogo si decide.
      await enrichFromCatalogs(d);
      if (item.drop) return;
      const same = findSameBook(d);
      if (same && isLib(same) && (!item.lib || same.restituitoIl)) { delete d._subjects; Object.assign(item, { own: true, id: same.id, isbn: same.isbn || '', fresh: { ...d, cover }, state: 'ok' }); return; }
      if (same) { item.twin = same.id; d.opera = edKey(same); d.forse = same.id; if (d.isbn === same.isbn) d.isbn = ''; }
      const subj = d._subjects; delete d._subjects;
      const b = { id: newId(), addedAt: Date.now(), updatedAt: Date.now(), owners: [], list: '', status: '', ...(item.lib ? libNew() : {}), ...d, cover,
        genres: suggestGenres(subj, d.authors, d.plot).genres.filter((g) => state.genres.includes(g)) };
      state.books.push(b);
      item.id = b.id; item.isbn = b.isbn || '';
      item.state = 'ok';
    } catch (e) { item.photo = null; item.state = 'failed'; item.err = e.message || ''; }
    saveState();
    return;
  }
  if (!item.isbn && item.q) {
    // Libro importato senza ISBN: si cerca per titolo e autore, e si prende il primo con lo stesso titolo.
    try {
      const want = state.books.find((x) => x.id === item.id);
      const t = norm((want && want.title) || '');
      found = (await searchByText(item.q)).find((x) => t && (norm(x.title).startsWith(t) || t.startsWith(norm(x.title)))) || null;
      if (found && found.isbn && state.books.some((x) => x.isbn === found.isbn && x.id !== item.id)) found.isbn = '';
    } catch (e) { failed = true; }
    const b = want0(item);
    if (b && found) {
      if (!b.isbn && found.isbn) b.isbn = found.isbn;
      if (!found.cover && b.isbn) found.cover = await probeCover(b.isbn);
      for (const k of ['subtitle', 'authors', 'publisher', 'year', 'pages', 'cover', 'lang']) if (!b[k] && found[k]) b[k] = found[k];
      if (!b.plot) b.plot = found.description || '';
      b.plotTried = true;
      if (!(b.genres || []).length) b.genres = suggestGenres(found.subjects, found.authors, found.description).genres.filter((g) => state.genres.includes(g));
      b.updatedAt = Date.now();
    }
    item.state = found ? 'ok' : failed ? 'failed' : 'notfound';
    saveState();
    return;
  }
  try { const r = await lookupIsbn(item.isbn); found = r.data; failed = Boolean(r.failed || (r.googleDown && !r.data)); } catch (e) { failed = true; }
  let b = item.id ? state.books.find((x) => x.id === item.id) : null;
  if (!b) {
    if (state.books.some((x) => x.isbn === item.isbn)) { item.state = 'ok'; return; }
    const lent = found && !found.list ? libMatch(found) : null;
    if (lent && (!item.lib || lent.restituitoIl)) {
      if (!found.cover) found.cover = await probeCover(item.isbn);
      Object.assign(item, { own: true, id: lent.id, fresh: { ...found, isbn: item.isbn }, state: 'ok' });
      return;
    }
    b = { id: newId(), addedAt: Date.now(), isbn: item.isbn, title: '', genres: [], owners: [], list: '', status: '', ...(item.lib ? libNew() : {}) };
    state.books.push(b);
    item.id = b.id;
  }
  if (found) {
    if (!found.cover) found.cover = await probeCover(item.isbn);
    const s = suggestGenres(found.subjects, found.authors, found.description);
    for (const k of ['title', 'subtitle', 'authors', 'publisher', 'year', 'pages', 'cover', 'seriesNum', 'lang']) if (!b[k] && found[k]) b[k] = found[k];
    if (!b.plot) b.plot = found.description || '';
    b.plotTried = true;
    if (!(b.genres || []).length) b.genres = s.genres.filter((g) => state.genres.includes(g));
  }
  b.updatedAt = Date.now();
  item.state = found ? 'ok' : failed ? 'failed' : 'notfound';
  saveState();
}

/* (v109) Fino a tre libri insieme: con le copertine ogni lettura dura qualche secondo, in fila si accumulavano. */
async function runBatch() {
  const b = batch;
  b.workers = b.workers || 0;
  const jobs = [];
  while (b.workers < 3 && b.workers < b.items.filter((x) => x.state === 'wait').length) { b.workers++; jobs.push(batchWorker(b)); }
  await Promise.all(jobs);
}
async function batchWorker(own) {
  try {
    let item;
    while ((item = own.items.find((x) => x.state === 'wait' && !x.busy))) {
      item.busy = true;
      try { await batchLookup(item); } finally { item.busy = false; }
      if (item.drop) continue;
      const b = state.books.find((x) => x.id === item.id);
      if (b && item.later && !item.own) { for (const change of item.later) change(b); item.later = null; b.updatedAt = Date.now(); saveState(); }
      if (scan.mode === 'batch' && !$('scanner').hidden && b) {
        const lastOne = batch.items[batch.items.length - 1] === item;
        batch.needCover = lastOne && item.state === 'notfound' && item.isbn && canCoverAI() ? item : null;
        if (batch.needCover) setCover(true);
        if (!scan.shooting) setScanStatus(item.own ? '«' + b.title + '» l\'avevate dalla biblioteca: alla fine scegli' : item.twin ? '✓ ' + b.title + ': ne avete già uno, alla fine scegli' : item.state === 'ok' ? '✓ ' + (b.title || item.isbn) : batch.needCover ? 'I cataloghi non lo conoscono: gira il libro, riempi il riquadro e tocca «Scatta»' : 'Non trovato: lo completi alla fine');
      }
      else if (scan.mode === 'batch' && !$('scanner').hidden && item.state === 'dup') setScanStatus('Quella copertina è di un libro che avete già');
      else if (scan.mode === 'batch' && !$('scanner').hidden && item.state === 'failed' && !item.isbn) setScanStatus('Copertina non letta: riprova con più luce');
      renderBatchBar();
      if (!$('batch').hidden) renderBatch();
    }
  } finally { own.workers--; }
  if (own.workers) return;
  renderList();
  refreshColors();
}

const batchBooks = () => batch.items.filter((it) => !it.own).map((it) => [it, state.books.find((b) => b.id === it.id)]).filter(([it, b]) => b || it.state === 'wait');

function renderBatchBar() {
  const on = scan.mode === 'batch';
  $('scan-batch-bar').hidden = !on;
  if (!on) return;
  const n = batch.items.filter((x) => x.state !== 'dup').length, wait = batch.items.filter((x) => x.state === 'wait').length;
  $('scan-batch-count').textContent = (n === 1 ? '1 libro' : n + ' libri') + (wait ? ' · ' + wait + (batch.held ? '…' : ' in ricerca') : '');
  $('scan-batch-done').disabled = !n;
  layoutFrame();
}

function renderBatch() {
  const rows = batchBooks();
  const books = rows.map(([, b]) => b).filter(Boolean);
  const wait = rows.filter(([it]) => it.state === 'wait').length;
  const todo = rows.filter(([it, b]) => b && (it.state !== 'ok' || isIncomplete(b)));
  const offline = rows.filter(([it]) => it.state === 'failed').length;
  const owns = batch.items.filter((it) => it.own).map((it) => [it, state.books.find((x) => x.id === it.id)]).filter(([, b]) => b);
  $('batch-own').innerHTML = owns.length ? `<p class="view-label">Dalla biblioteca: ${owns.length === 1 ? 'ora è vostro' : 'ora sono vostri'}?</p>` + owns.map(([it, b]) => `<div class="twin">${ownPair(b, it.fresh)}${ownButtons(b.id, b.restituitoIl)}<button type="button" class="link-btn" data-own="no" data-own-id="${esc(b.id)}">Lascia com'è</button></div>`).join('') : '';
  $('batch-title').textContent = !books.length && owns.length ? 'Raffica' : books.length === 1 ? '1 libro aggiunto' : books.length + ' libri aggiunti';
  $('batch-info').textContent = wait ? 'Sto ancora cercando ' + (wait === 1 ? '1 libro' : wait + ' libri') + '…'
    : todo.length ? (todo.length === 1 ? '1 libro ha' : todo.length + ' libri hanno') + ' dati da completare: sono in cima, toccali per sistemarli.'
    : books.length ? 'Tutti completi. Tocca un libro se vuoi controllarlo.' : owns.length ? 'Nessun libro nuovo.' : 'Nessun libro in questa raffica.';
  $('batch-retry').hidden = !offline || wait > 0;
  const all = (test) => books.length > 0 && books.every(test);
  $('batch-owners-now').textContent = assignCount('owners');
  $('batch-places-now').textContent = assignCount('place');
  $('batch-status').innerHTML = Object.keys(STATUS).filter((k) => k !== 'reading').map((k) => `<button type="button" data-status="${k}" class="${all((b) => b.status === k) ? 'on' : ''}">${STATUS[k]}</button>`).join('');
  $('batch-apply').hidden = !books.length;
  $('batch').classList.toggle('is-lib', books.some(isLib)); // i libri della biblioteca non hanno né proprietario né mobile
  const order = (r) => (r[0].state === 'wait' ? 2 : r[1] && (r[0].state !== 'ok' || isIncomplete(r[1])) ? 0 : 1);
  const twins = rows.filter(([it, b]) => b && it.twin && state.books.some((x) => x.id === it.twin));
  $('batch-twins').innerHTML = twins.length ? `<p class="view-label">Ne avete già uno: è un'altra edizione?</p>` + twins.map(([it, b]) => { const o = state.books.find((x) => x.id === it.twin); return `<div class="twin"><div class="ed-pair"><div>${coverHtml(o, true)}<b>${edWhose(o)}</b><span>${esc(edLabel(o))}</span></div><div>${coverHtml(b, true)}<b>Questo</b><span>${esc(edLabel(b))}</span></div></div><p class="twin-t">${esc(b.title)}</p><div class="row"><button type="button" class="btn primary" data-twin-keep="${esc(b.id)}">Altra edizione</button><button type="button" class="btn ghost" data-twin-drop="${esc(b.id)}">È lo stesso: togli</button></div></div>`; }).join('') : '';
  $('batch-list').innerHTML = [...rows].sort((a, b) => order(a) - order(b)).map(([it, b]) => (b
    ? bookRowHtml(it.state === 'ok' ? b : { ...b, title: b.title || (it.state === 'code' ? 'Codice da edicola o interno: scrivi il titolo' : it.state === 'failed' ? 'Non cercato: mancava la connessione' : 'Non trovato nei cataloghi'), authors: b.authors || (it.code ? 'Codice ' + it.code : 'ISBN ' + it.isbn) }, `data-id="${esc(b.id)}"`)
      + (canRotate(b.cover) ? `<button type="button" class="btn ghost batch-turn" data-turn="${esc(b.id)}" aria-label="Gira la copertina di ${esc(b.title || 'questo libro')}">${TURN_ICON}Gira la copertina</button>` : '')
    : `<div class="book"><div class="cover">…</div><span class="book-info"><span class="book-title">Sto cercando…</span><span class="book-author">ISBN ${esc(it.isbn)}</span></span></div>`)).join('');
  if (asg && !$('assign').hidden && !asg.adding) renderAssign(); // le copertine arrivano mentre si sceglie
}

/* ================= IMPORTA DA ALTRE APP =================
   Goodreads, StoryGraph, Libib, Handy Library, Bookshelf, un foglio Excel o un semplice elenco:
   si riconoscono da sole le colonne (anche in italiano), si saltano i doppioni e poi
   copertine e trame si completano dai cataloghi, come nella scansione a raffica. */
const IMPORT_COLS = [
  ['isbn', /^(isbn ?13|isbn13|ean|ean ?13|isbn|isbn ?10|isbn\/uid|codice|barcode|upc)$/],
  ['title', /^(title|titolo|book title|name|nome)$/],
  ['authors', /^(authors?|autor[ei]|scrittore|creators?|author l-f)$/],
  ['publisher', /^(publisher|editore|casa editrice|publishers)$/],
  ['year', /^(year published|original publication year|anno|anno di pubblicazione|publish date|date published|published|publication year|year)$/],
  ['pages', /^(number of pages|pages|pagine|page count|num pages|numero di pagine)$/],
  ['rating', /^(my rating|rating|voto|star rating|stelle|valutazione)$/],
  ['readAt', /^(date read|last date read|read date|data lettura|letto nel|finito il|date finished|dates read)$/],
  ['status', /^(exclusive shelf|read status|status|lettura|stato|shelf)$/],
  ['notes', /^(my review|review|recensione|notes|note|commento|private notes)$/],
  ['owners', /^(di chi è|proprietario|owner)$/],
  ['list', /^(lista|wishlist)$/],
  ['genres', /^(genre|genres|genere|generi|categoria|categories)$/],
  ['series', /^(serie|series)$/],
  ['seriesNum', /^(numero|series number|volume)$/],
];
let importRows = [], importOpts = { owners: [], toread: 'library', media: 'paper', complete: true };

function splitCsv(text) {
  const first = text.split(/\r?\n/).find((l) => l.trim()) || '';
  const delim = [',', ';', '\t'].map((d) => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"' && cell === '') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => String(x).trim()));
}

/* Da una tabella (prima riga = intestazioni) ai libri. Se le intestazioni non si riconoscono, ritorna null. */
function tableToRecords(rows) {
  if (rows.length < 2) return null;
  const head = rows[0].map((h) => String(h || '').trim().toLowerCase().replace(/\s+/g, ' '));
  const map = {};
  head.forEach((h, i) => { const hit = IMPORT_COLS.find(([k, re]) => re.test(h) && !(k in map)); if (hit) map[hit[0]] = i; });
  // «Author l-f» (Cognome, Nome) solo se manca «Author».
  if (!('title' in map) && !('isbn' in map)) return null;
  return rows.slice(1).map((r) => {
    const o = {};
    for (const [k, i] of Object.entries(map)) o[k] = String(r[i] ?? '').trim();
    return o;
  });
}

function cleanRecord(o) {
  const v = (x) => String(x || '').replace(/^="?|"$/g, '').trim();
  const r = { title: v(o.title).replace(/\s*\(([^()]*),?\s*#\d+(\.\d+)?\)\s*$/, ''), authors: v(o.authors), publisher: v(o.publisher) };
  // Goodreads mette la serie tra parentesi nel titolo: «Shogun (Asian Saga, #1)».
  const sm = v(o.title).match(/\(([^()]*?),?\s*#(\d+)(?:\.\d+)?\)\s*$/);
  r.series = v(o.series) || (sm ? sm[1].trim() : '');
  r.seriesNum = v(o.seriesNum) || (sm ? sm[2] : '');
  r.isbn = toIsbn13(v(o.isbn)) || '';
  if (!r.isbn && /^\d{6,14}$/.test(v(o.isbn))) r.barcode = v(o.isbn);
  const y = v(o.year).match(/(1[5-9]|20)\d{2}/); r.year = y ? y[0] : '';
  r.pages = String(parseInt(v(o.pages), 10) || '').replace(/^0$/, '');
  const rt = Math.round((parseFloat(v(o.rating).replace(',', '.')) || 0) * 2) / 2; r.rating = rt >= 0.5 && rt <= 5 ? rt : 0;
  const st = v(o.status).toLowerCase();
  r.status = /^(read|letto|letti|finished)$/.test(st) ? 'read' : /currently|in corso|reading|leggendo/.test(st) ? 'reading' : /to-read|to read|da leggere|want/.test(st) ? 'toread' : '';
  // Date: 2024/03/12, 2024-03-12, 12/03/2024 → 12/03/2024; un anno resta un anno.
  const d = v(o.readAt).split(/[,;]| - /)[0].trim();
  let m;
  if ((m = d.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/))) r.readAt = m[3].padStart(2, '0') + '/' + m[2].padStart(2, '0') + '/' + m[1];
  else if ((m = d.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/))) r.readAt = m[1].padStart(2, '0') + '/' + m[2].padStart(2, '0') + '/' + m[3];
  else r.readAt = /^(19|20)\d{2}$/.test(d) ? d : '';
  if (r.readAt && !r.status) r.status = 'read';
  if (r.rating && !r.status) r.status = 'read';
  r.notes = v(o.notes).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
  r.owners = v(o.owners).split(/[,;]/).map((x) => x.trim()).filter((x) => state.owners.includes(x));
  r.list = v(o.list);
  r.genres = v(o.genres).split(/[,;|]/).map((x) => x.trim().toLowerCase()).map((g) => state.genres.find((x) => x.toLowerCase() === g)).filter(Boolean);
  return r;
}

/* Testo incollato: una tabella con intestazioni, oppure una riga per libro (ISBN, oppure «Titolo - Autore»). */
function parsePasted(text) {
  const table = tableToRecords(splitCsv(text));
  if (table && table.length) return table.map(cleanRecord);
  return text.split(/\r?\n/).map((l) => l.trim().replace(/^[-•*\d.)\s]+(?=\D)/, '')).filter(Boolean).map((l) => {
    const isbn = toIsbn13(l);
    if (isbn) return cleanRecord({ isbn });
    const codes = l.match(/\b(97[89][\d-]{10,14}|\d{9}[\dXx])\b/);
    const parts = l.replace(codes ? codes[0] : '', '').split(/\s+[-–—]\s+|\t|;/).map((x) => x.trim()).filter(Boolean);
    return cleanRecord({ isbn: codes ? codes[0] : '', title: parts[0] || '', authors: parts.slice(1).join(', ') });
  }).filter((r) => r.title || r.isbn);
}

function loadXlsx() {
  if (window.XLSX) return Promise.resolve();
  return new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = 'vendor/xlsx.full.min.js'; sc.onload = res; sc.onerror = rej; document.head.appendChild(sc); });
}

async function importFile(file) {
  try {
    let recs;
    if (/\.(xlsx|xlsm|xls|ods|numbers)$/i.test(file.name)) {
      toast('Leggo il foglio…');
      await loadXlsx();
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });
      recs = (tableToRecords(rows) || []).map(cleanRecord);
    } else if (/\.json$/i.test(file.name)) {
      const j = JSON.parse(await file.text());
      const arr = Array.isArray(j) ? j : j.books || [];
      if (!Array.isArray(j) && j.books && j.genres) return toast('Questo è un backup della Libreria: usa «Ripristina da un backup».');
      recs = arr.map((o) => cleanRecord({ ...o, authors: o.authors || o.author, isbn: o.isbn13 || o.isbn }));
    } else {
      recs = parsePasted(await file.text());
    }
    openImport(recs);
  } catch (e) {
    console.warn('[Libreria] import', e);
    toast('Non riesco a leggere questo file. Prova a salvarlo come CSV.');
  }
}

function importKey(r) { return r.isbn || (r.barcode ? 'c' + r.barcode : 't' + norm(r.title) + '|' + norm(authorsOf(r)[0] || '')); }
function importDup(r) {
  return state.books.find((b) => (r.isbn && b.isbn === r.isbn) || (r.barcode && b.barcode === r.barcode)
    || (!r.isbn && r.title && norm(b.title) === norm(r.title) && (!r.authors || norm(authorsOf(b)[0] || '') === norm(authorsOf(r)[0] || ''))));
}

function openImport(recs) {
  const seen = new Set();
  importRows = recs.filter((r) => r.title || r.isbn).map((r) => {
    const k = importKey(r); const twice = seen.has(k); seen.add(k);
    return { r, dup: twice || Boolean(importDup(r)) };
  });
  if (!importRows.length) return toast('Non ho trovato libri: servono almeno il titolo o l\'ISBN, uno per riga.');
  const me = pref('libreria.me', '');
  importOpts = { owners: state.owners.includes(me) ? [me] : [], toread: 'library', media: 'paper', complete: true, list: state.wishlists[0] || '' };
  renderImport();
  show('import');
}

function renderImport() {
  const fresh = importRows.filter((x) => !x.dup);
  const dups = importRows.length - fresh.length;
  const toread = fresh.filter((x) => x.r.status === 'toread').length;
  const noIsbn = fresh.filter((x) => !x.r.isbn).length;
  $('import-info').textContent = (fresh.length === 1 ? '1 libro nuovo' : fresh.length + ' libri nuovi')
    + (dups ? ' · ' + dups + ' già presenti, li salto' : '')
    + (noIsbn ? ' · ' + noIsbn + ' senza ISBN: li cerco per titolo' : '');
  $('import-owners').innerHTML = state.owners.map((o) => `<button type="button" class="chip${importOpts.owners.includes(o) ? ' on' : ''}" data-owner="${esc(o)}">${esc(o)}</button>`).join('');
  $('import-media').innerHTML = Object.keys(MEDIA).map((k) => `<button type="button" data-media="${k}" class="${importOpts.media === k ? 'on' : ''}">${MEDIA[k]}</button>`).join('');
  $('import-toread-box').hidden = !toread;
  $('import-toread-n').textContent = toread === 1 ? '1 libro è segnato «da leggere»' : toread + ' libri sono segnati «da leggere»';
  $('import-toread').innerHTML = [['library', 'In libreria'], ['wish', 'Nei desideri']].map(([k, l]) => `<button type="button" data-toread="${k}" class="${importOpts.toread === k ? 'on' : ''}">${l}</button>`).join('');
  $('import-list').hidden = importOpts.toread !== 'wish' || !state.wishlists.length;
  $('import-list').innerHTML = state.wishlists.map((l) => `<option${l === importOpts.list ? ' selected' : ''}>${esc(l)}</option>`).join('');
  $('import-complete').checked = importOpts.complete;
  $('import-go').disabled = !fresh.length;
  $('import-go').textContent = fresh.length === 1 ? 'Importa 1 libro' : 'Importa ' + fresh.length + ' libri';
  $('import-preview').innerHTML = importRows.slice(0, 60).map(({ r, dup }) => `<div class="import-row${dup ? ' dup' : ''}"><strong>${esc(r.title || 'ISBN ' + r.isbn)}</strong><span>${esc([r.authors, r.status ? STATUS[r.status] : '', r.rating ? starsStr(r.rating) : '', dup ? 'già presente' : ''].filter(Boolean).join(' · '))}</span></div>`).join('')
    + (importRows.length > 60 ? `<p class="hint">…e altri ${importRows.length - 60}.</p>` : '');
}

function runImport() {
  const fresh = importRows.filter((x) => !x.dup);
  if (!state.wishlists.length && importOpts.toread === 'wish') state.wishlists.push('Da comprare');
  const list = importOpts.list || state.wishlists[0] || '';
  batch = { seen: new Set(), items: [], running: false, audio: batch.audio };
  for (const { r } of fresh) {
    const wish = r.status === 'toread' && importOpts.toread === 'wish';
    const b = {
      id: newId(), addedAt: Date.now(), updatedAt: Date.now(), isbn: r.isbn, title: r.title, subtitle: '', authors: r.authors, publisher: cleanPublisher(r.publisher || ''),
      year: r.year, pages: r.pages, genres: r.genres, owners: r.owners.length ? r.owners : [...importOpts.owners],
      list: wish ? (state.wishlists.includes(r.list) ? r.list : list) : '', status: wish ? '' : r.status, readAt: wish ? '' : r.readAt, rating: wish ? 0 : r.rating, notes: r.notes,
      media: importOpts.media === 'paper' ? ['paper'] : [importOpts.media], series: r.series, seriesNum: r.seriesNum,
    };
    if (b.rating) b.voti = { [b.owners.length === 1 ? b.owners[0] : meNow()]: { v: b.rating, at: Date.now() } };
    if (r.barcode) b.barcode = r.barcode;
    // Data di fine lettura (Goodreads «Date Read», ecc.) nello storico della persona scelta.
    const dm = !wish && r.status === 'read' && String(r.readAt).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (dm) b.reads = [{ id: newId(), who: b.owners.length === 1 ? b.owners[0] : '', start: '', end: dm[3] + '-' + dm[2] + '-' + dm[1] }];
    if (wish) b.media = importOpts.media === 'paper' ? [] : [importOpts.media];
    state.books.push(b);
    const lookup = importOpts.complete && navigator.onLine && (r.isbn || r.title);
    batch.items.push({ isbn: r.isbn, q: r.isbn ? '' : [r.title, r.authors].filter(Boolean).join(' '), state: lookup ? 'wait' : 'ok', id: b.id });
  }
  saveState();
  hide('import');
  hide('settings');
  renderList();
  renderBatch();
  show('batch');
  runBatch();
  toast(fresh.length === 1 ? '1 libro importato' : fresh.length + ' libri importati');
}

function openBatch() {
  releaseShot();
  stopCamera();
  hide('scanner');
  renderBatch();
  show('batch');
  if (!batch.items.some((x) => x.own)) askBatchOwners(); // prima si decide dei libri della biblioteca
}

/* (v103) Finita la raffica, due domande leggere: di chi sono i libri e dove stanno.
   «Tutti uguali»: un tocco vale per tutti. «Libro per libro»: si sceglie un nome (o un mobile) e si toccano le
   copertine a cui darlo. Si parte sempre dalla scelta dell'ultima volta. Non si chiede per i libri della biblioteca,
   per i desideri né per quelli che hanno già la risposta; quelli ancora in ricerca la ricevono appena trovati. */
const ASSIGN = {
  owners: { title: 'Di chi sono?', one: 'Di chi è?', last: 'libreria.lastOwners', has: (b) => ownersOf(b).length > 0, get: (b) => ownersOf(b), values: () => state.owners },
  place: { title: 'Dove sono?', one: 'Dov\'è?', last: 'libreria.lastPlace', has: (b) => Boolean(b.shelf), get: (b) => (b.shelf ? [b.shelf] : []), values: () => state.places },
};
const eList = (v) => (v.length > 1 ? v.slice(0, -1).join(', ') + ' e ' + v[v.length - 1] : v[0] || '');
let asg = null; // { steps, at, kind, items, val: Map(voce → valori), start: Map, each, brush, adding }
const batchEligible = () => batchBooks().filter(([it, b]) => (b ? !isLib(b) && !b.list : !it.lib));
function askBatchOwners() {
  const steps = [];
  for (const kind of ['owners', 'place']) {
    if (kind === 'owners' && !state.owners.length) continue;
    const items = batchEligible().filter(([it, b]) => !(it.asked && it.asked[kind]) && !(b && ASSIGN[kind].has(b))).map(([it]) => it);
    if (items.length) steps.push({ kind, items });
  }
  if (steps.length) openAssign(steps, true);
}
function openAssign(steps, fresh) {
  asg = { steps, at: 0, fresh };
  assignStep();
  show('assign');
}
function assignStep() {
  const s = asg.steps[asg.at], K = ASSIGN[s.kind];
  const known = new Map(batchBooks().map(([it, b]) => [it, b ? K.get(b) : (it.given && it.given[s.kind]) || []]));
  let last = [];
  try { last = JSON.parse(pref(K.last, '[]')).filter((v) => K.values().includes(v)); } catch (e) { last = []; }
  const first = known.get(s.items[0]) || [];
  const same = s.items.every((it) => String(known.get(it) || []) === String(first));
  const base = asg.fresh ? last : same ? first : [];
  Object.assign(asg, { kind: s.kind, items: s.items, start: new Map(s.items.map((it) => [it, known.get(it) || []])), each: !asg.fresh && !same, adding: false, usedLast: asg.fresh && last.length > 0 });
  asg.val = new Map(s.items.map((it) => [it, asg.fresh ? [...base] : [...(known.get(it) || [])]]));
  asg.brush = [...base];
  renderAssign();
  $('assign-body').parentNode.scrollTop = 0;
}
const ownerInk = (o) => ['#A8392D', '#2C6FB0', '#4F8A45', '#8A5AB8', '#B5701A'][Math.max(0, state.owners.indexOf(o)) % 5];
function renderAssign() {
  if (!asg) return;
  const K = ASSIGN[asg.kind], n = asg.items.length, own = asg.kind === 'owners';
  $('assign-title').textContent = n === 1 ? K.one : K.title;
  $('assign-step').textContent = asg.steps.length > 1 ? (asg.at + 1) + ' di ' + asg.steps.length : '';
  $('assign-skip').textContent = asg.fresh ? 'Salta' : 'Annulla';
  const vals = K.values(), books = new Map(batchBooks());
  const all = own && asg.each && vals.length > 1 ? [...vals] : null;
  const isOn = (v) => asg.brush.includes(v) && !(all && asg.brush.length === all.length);
  const left = asg.items.filter((it) => !asg.val.get(it).length).length;
  const hint = !vals.length ? 'Non c\'è ancora nessun mobile: aggiungi il primo, oppure salta.'
    : asg.each ? (asg.brush.length ? 'Tocca i libri ' + (own ? 'di ' : 'che stanno in: ') + eList(asg.brush) + '. Un secondo tocco lo toglie.' : 'Scegli ' + (own ? 'un nome' : 'un mobile') + ', poi tocca i suoi libri.')
    : asg.usedLast && asg.brush.length ? 'Come l\'ultima volta. Se va bene, vai avanti.' : own ? 'Vale per tutti. Se sono di più persone, toccale tutte.' : 'Vale per tutti.';
  $('assign-body').innerHTML = `${n > 1 ? `<div class="seg assign-mode"><button type="button" data-each="" class="${asg.each ? '' : 'on'}" aria-pressed="${!asg.each}">Tutti uguali</button><button type="button" data-each="1" class="${asg.each ? 'on' : ''}" aria-pressed="${asg.each}">Libro per libro</button></div>` : ''}
    <div class="assign-pick"><div class="chips">${vals.map((v, i) => `<button type="button" class="chip${isOn(v) ? ' on' : ''}" data-val="${i}" aria-pressed="${isOn(v)}">${own ? `<i class="own-dot" style="background:${ownerInk(v)}">${esc(v.charAt(0).toUpperCase())}</i>` : ''}${esc(v)}</button>`).join('')}
      ${all ? `<button type="button" class="chip${asg.brush.length === all.length ? ' on' : ''}" data-val="all">${all.length === 2 ? 'Tutti e due' : 'Di tutti'}</button>` : ''}
      ${own ? '' : '<button type="button" class="chip more-chip" data-new-place>+ Nuovo</button>'}</div>
      ${asg.adding ? '<div class="row"><input id="assign-new" type="text" placeholder="Es. Libreria soggiorno" aria-label="Nuovo mobile"><button type="button" class="btn ghost" data-add-place>Aggiungi</button></div>' : ''}
      <p class="hint">${esc(hint)}</p></div>
    <div class="assign-grid${asg.each ? ' each' : ''}">${asg.items.map((it, i) => {
      const b = books.get(it), v = asg.val.get(it), t = b && b.title ? b.title : 'Libro in ricerca';
      const tag = !v.length ? (asg.each ? '<span class="as-none">?</span>' : '') : own ? v.map((o) => `<i class="own-dot" style="background:${ownerInk(o)}">${esc(o.charAt(0).toUpperCase())}</i>`).join('') : `<span class="as-place">${esc(v[0])}</span>`;
      return `<button type="button" class="as-book${v.length ? ' set' : ''}" data-as="${i}"${asg.each ? '' : ' disabled'} aria-label="${esc(t + ': ' + (eList(v) || 'da scegliere'))}">${b ? coverHtml(b, true) : '<span class="cover big">…</span>'}<span class="as-tag">${tag}</span></button>`;
    }).join('')}</div>`;
  $('assign-ok').textContent = (asg.at < asg.steps.length - 1 ? 'Avanti' : 'Fatto') + (asg.each && left ? (left === 1 ? ' · ne manca 1' : ' · ne mancano ' + left) : '');
  $('assign-ok').disabled = asg.fresh && left === n;
}
function assignNext(save) {
  const { kind, items, val, start } = asg, K = ASSIGN[kind];
  if (save) {
    const groups = new Map();
    for (const it of items) {
      const v = K.values().filter((x) => val.get(it).includes(x)), key = JSON.stringify(v);
      if (key === JSON.stringify(start.get(it))) continue;
      if (!groups.has(key)) groups.set(key, { v, set: new Set() });
      groups.get(key).set.add(it);
      it.given = { ...it.given, [kind]: v };
    }
    for (const { v, set } of groups.values()) {
      batchApply(kind === 'owners' ? (b) => { b.owners = [...v]; delete b.owner; }
        : (b) => { const p = v[0] || ''; if (b.shelf !== p) b.shelfRow = ''; b.shelf = p; }, set);
    }
    // La scelta più usata diventa quella proposta la prossima volta.
    const top = [...groups.values()].filter((g) => g.v.length).sort((x, y) => y.set.size - x.set.size)[0];
    if (top) setPref(K.last, JSON.stringify(top.v));
  }
  for (const it of items) it.asked = { ...it.asked, [kind]: true };
  if (asg.at < asg.steps.length - 1) { asg.at++; assignStep(); return; }
  asg = null;
  hide('assign');
  renderBatch();
}
const assignCount = (kind) => {
  const m = new Map(); let none = 0;
  for (const [it, b] of batchEligible()) {
    const v = b ? ASSIGN[kind].get(b) : (it.given && it.given[kind]) || [];
    if (!v.length) none++; else { const k = eList(v); m.set(k, (m.get(k) || 0) + 1); }
  }
  return [...m].sort((x, y) => y[1] - x[1]).map(([k, n]) => (m.size === 1 && !none ? k : k + ' ' + n)).concat(none && m.size ? ['da scegliere ' + none] : none ? ['Da scegliere'] : []).join(' · ');
};

function closeBatch() {
  hide('batch');
  if (!batch.items.some((x) => x.state === 'wait')) batch = { seen: new Set(), items: [], running: false, audio: batch.audio };
  renderList();
}

function batchApply(change, only) {
  for (const [it, b] of batchBooks()) {
    if (only && !only.has(it)) continue;
    if (b) { change(b); b.updatedAt = Date.now(); } else (it.later = it.later || []).push(change); // ancora in ricerca: si applica appena trovato
  }
  saveState();
  renderBatch();
  renderList();
}

function showCheckResult(isbn, code, given) {
  const book = given || (isbn ? state.books.find((b) => b.isbn === isbn) : byBarcode(code));
  scan.paused = true;
  scan.found = book || null;
  scan.isbn = isbn;
  scan.code = code || '';
  if (navigator.vibrate) navigator.vibrate(book && !book.list ? [60, 60, 60] : 60);
  const digital = book && !book.list && !hasPaper(book);
  $('scan-answer').textContent = !book ? 'No, non ce l\'avete' : book.list ? 'È tra i desideri' : digital ? 'Di carta no' : 'Sì, ce l\'avete già';
  $('scan-detail').textContent = !book ? (isbn ? 'ISBN ' + isbn : 'Codice ' + code + ': non è un ISBN, quindi lo riconosco solo se l\'avete già inserito con questo codice.')
    : '«' + book.title + '»' + (book.list ? ' è nella lista ' + book.list + '.' : digital ? ' lo avete solo su ' + mediaOf(book).map((m) => MEDIA[m]).join(' e ') + '.' : book.loanTo ? ' è in libreria, in prestito a ' + book.loanTo + '.' : ' è in libreria' + (book.shelf ? ': ' + book.shelf : '') + '.');
  if (book && isLib(book)) {
    $('scan-answer').textContent = book.restituitoIl ? 'Non è vostro' : 'È della biblioteca';
    $('scan-detail').textContent = '«' + book.title + '» ' + (book.restituitoIl ? 'l\'avevate preso in biblioteca (restituito il ' + shortDate(book.restituitoIl) + ').' : 'l\'avete a casa in prestito.' + (libDue(book) ? ' ' + libDue(book).label + '.' : ''));
  }
  $('scan-open').hidden = !book;
  $('scan-wish').hidden = Boolean(book);
  show('scan-result');
}

function stopCamera() {
  clearInterval(scan.timer);
  scan.timer = null;
  if (scan.stream) scan.stream.getTracks().forEach((t) => t.stop());
  scan.stream = null;
  $('video').srcObject = null;
}

function closeScanner() {
  // Uscendo da una raffica con dei libri presi si passa dal riepilogo, così non resta nulla in sospeso.
  if (scan.mode === 'batch' && batch.items.length) return openBatch();
  stopCamera(); hide('scan-result'); hide('scanner');
}
const setScanStatus = (t) => { $('scan-status').textContent = t; };

async function toggleTorch() {
  const track = scan.stream && scan.stream.getVideoTracks()[0];
  if (!track) return;
  const on = !$('scan-torch').dataset.on;
  try {
    await track.applyConstraints({ advanced: [{ torch: on }] });
    $('scan-torch').dataset.on = on ? '1' : '';
    $('scan-torch').textContent = on ? 'Spegni luce' : 'Luce';
  } catch (e) { $('scan-torch').hidden = true; }
}

/* Riserva: una foto del codice al posto della scansione dal vivo. */
async function scanFromPhoto(file) {
  setScanStatus('Leggo la foto…');
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = async () => {
    const c = document.createElement('canvas');
    const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    await readPrinted(c);
  };
  img.onerror = () => setScanStatus('Foto non leggibile, riprova.');
  img.src = url;
}

/* ================= 8. AGGIUNTA A MANO ================= */

let manualResults = [];
let manualSeq = 0, manualTimer = null;

/* live = ricerca partita da sola mentre si scrive: non apre schede e non mostra errori di passaggio. */
async function manualSearch(text, live) {
  text = text.trim();
  if (!text) return;
  const seq = ++manualSeq;
  const isbn = toIsbn13(text);
  if (live && (isbn || /^[\d\s-]+$/.test(text))) return; // un ISBN si cerca solo con «Cerca»
  if (isbn) {
    $('manual-status').textContent = 'Cerco ' + isbn + '…';
    await handleIsbn(isbn);
    hide('manual');
    return;
  }
  $('manual-status').textContent = 'Cerco…';
  if (!live) $('manual-results').innerHTML = '';
  try {
    const found = await searchByText(text);
    if (seq !== manualSeq) return; // nel frattempo è stato scritto altro: questi risultati sono vecchi
    manualResults = found;
    $('manual-status').textContent = manualResults.length ? 'Tocca l\'edizione giusta.' : 'Nessun risultato: prova con altre parole.';
    $('manual-results').innerHTML = manualResults.map((b, i) => bookRowHtml(b, `data-result="${i}"`)).join('');
  } catch (e) {
    if (seq === manualSeq) $('manual-status').textContent = 'Catalogo non raggiungibile: controlla la connessione.';
  }
}

function pickManualResult(i) {
  const data = manualResults[i];
  if (!data) return;
  const toLib = viewMode === 'lib';
  // Per un libro da edicola il risultato è un'altra edizione: niente controllo doppioni sul suo ISBN.
  const dup = !pendingBarcode && data.isbn && state.books.find((b) => b.isbn === data.isbn);
  hide('manual');
  if (dup) return handleIsbn(data.isbn);
  const s = suggestGenres(data.subjects, data.authors, data.description);
  const code = pendingBarcode;
  pendingBarcode = '';
  if (code) return openBook({ ...data, isbn: '', barcode: code, subjects: undefined, description: undefined, plot: data.description || '', plotTried: true, genres: s.genres },
    { banner: 'Codice ' + code + ' salvato nella scheda. Titolo, autore e trama vengono da un\'altra edizione: controlla editore, anno e copertina.' });
  openBook({ ...data, list: toLib ? '' : undefined, biblioteca: toLib || undefined, subjects: undefined, description: undefined, plot: data.description || '', plotTried: true, genres: s.genres }, { genreNote: s.genres.length ? '(suggerito, correggilo se serve)' : '(scegline uno o più)' });
}

/* ================= 9. IMPOSTAZIONI, BACKUP, ESPORTAZIONE ================= */

function download(filename, text, type) {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// (v93) Il giorno di qui (ora italiana), non quello di Londra: a mezzanotte e mezza è già oggi.
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

function downloadBackup() {
  download('libreria-backup-' + today() + '.json', JSON.stringify({ app: 'libreria', version: 1, exportedAt: new Date().toISOString(), ...state }, null, 1), 'application/json');
}

function exportCsv() {
  const cols = [['title', 'Titolo'], ['subtitle', 'Sottotitolo'], ['authors', 'Autore'], ['publisher', 'Casa editrice'], ['year', 'Anno'], ['pages', 'Pagine'], ['genres', 'Genere'], ['isbn', 'ISBN'], ['list', 'Lista'], ['status', 'Lettura'], ['readAt', 'Letto nel'], ['owners', 'Di chi è'], ['rating', 'Voto'], ['voti', 'Voti di ognuno'], ['notes', 'Commento'], ['shelf', 'Mobile'], ['shelfRow', 'Ripiano'], ['series', 'Serie'], ['seriesNum', 'Numero'], ['format', 'Formato'], ['media', 'Versione'], ['theme', 'Tema'], ['boughtAt', 'Comprato il'], ['price', 'Prezzo'], ['loanTo', 'Prestato a'], ['loanDate', 'Prestato dal']];
  const cell = (v) => '"' + String(Array.isArray(v) ? v.join(', ') : v ?? '').replace(/"/g, '""') + '"';
  const rows = [cols.map((c) => cell(c[1])).join(';')].concat(state.books.map((b) => cols.map((c) => cell(c[0] === 'list' ? (b.biblioteca ? 'Biblioteca' : b.list || 'Libreria') : c[0] === 'media' ? mediaOf(b).map((m) => MEDIA[m]) : c[0] === 'owners' ? ownersOf(b) : c[0] === 'rating' ? myRate(b) || '' : c[0] === 'voti' ? Object.entries(votesOf(b)).map(([w, v]) => (w ? w + ' ' : '') + fmtRating(v)).join(' · ') : c[0] === 'status' ? (STATUS[b.status] || '') : b[c[0]])).join(';')));
  download('libreria-' + today() + '.csv', '﻿' + rows.join('\r\n'), 'text/csv;charset=utf-8');
}

/* Ripristino (v93): prima un riepilogo, poi si applica. Non cancella mai niente.
   - libro nuovo → si aggiunge, anche senza titolo (schede della raffica con codice da edicola);
   - stesso libro (stesso identificativo) → si completano solo i campi vuoti (note, citazioni, letture, posto…);
   - stesso ISBN ma libro diverso → possibile seconda copia: si chiede prima di aggiungerla;
   - obiettivi di lettura: per ognuno vince il più recente. */
const isEmptyVal = (v) => (v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length) || v === undefined || v === null || v === '' || v === 0 || (Array.isArray(v) && !v.length);
async function restoreBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); if (!Array.isArray(data.books)) throw new Error('formato'); }
  catch (e) { toast('Questo file non è un backup della libreria.'); return; }
  const incoming = data.books.filter((b) => b && typeof b === 'object' && (b.title || b.isbn || b.barcode || b.cover));
  const byId = new Map(state.books.map((b) => [b.id, b]));
  const add = [], fill = [], twins = [];
  let same = 0;
  for (const b of incoming) {
    const local = b.id ? byId.get(b.id) : null;
    if (local) {
      const keys = Object.keys(b).filter((k) => !['id', 'updatedAt', 'addedAt'].includes(k) && isEmptyVal(local[k]) && !isEmptyVal(b[k]));
      if (keys.length) fill.push([local, b, keys]); else same++;
    } else if (b.isbn && state.books.some((x) => x.isbn === b.isbn)) twins.push(b);
    else add.push(b);
  }
  const goals = data.goals && typeof data.goals === 'object' ? data.goals : {};
  const goalNew = Object.entries(goals).filter(([k, g]) => g && (!state.goals || !state.goals[k] || (g.at || 0) > (state.goals[k].at || 0)));
  const lines = ['Nel backup ci sono ' + incoming.length + ' libri.', '',
    '• Nuovi da aggiungere: ' + add.length,
    '• Già presenti e uguali: ' + same,
    '• Già presenti con dati da completare: ' + fill.length + ' (si riempiono solo i campi vuoti)',
    '• Stesso ISBN di un libro che avete: ' + twins.length + ' (possibili seconde copie, te lo chiedo dopo)',
    '• Obiettivi di lettura da recuperare: ' + goalNew.length, '', 'Non verrà cancellato niente. Procedo?'];
  if (!add.length && !fill.length && !twins.length && !goalNew.length) { toast('Il backup non contiene niente di nuovo.'); return; }
  if (!confirm(lines.join('\n'))) return;
  const addTwins = twins.length && confirm(twins.length === 1
    ? '«' + (twins[0].title || twins[0].isbn) + '» ha lo stesso ISBN di un libro che avete già. Lo aggiungo come seconda copia?'
    : twins.length + ' libri hanno lo stesso ISBN di libri che avete già (per esempio «' + (twins[0].title || twins[0].isbn) + '»). Li aggiungo come seconde copie?');
  for (const b of [...add, ...(addTwins ? twins : [])]) state.books.push({ ...b, id: b.id && !byId.has(b.id) ? b.id : newId(), updatedAt: Date.now() });
  freezeAllVotes();
  for (const [local, b, keys] of fill) { for (const k of keys) local[k] = b[k]; local.updatedAt = Date.now(); }
  if (goalNew.length) state.goals = { ...(state.goals || {}), ...Object.fromEntries(goalNew) };
  for (const g of data.genres || []) if (typeof g === 'string' && !state.genres.includes(g)) state.genres.push(g);
  for (const l of data.wishlists || []) if (typeof l === 'string' && !state.wishlists.includes(l)) state.wishlists.push(l);
  for (const x of state.books) if (x.list && !state.wishlists.includes(x.list)) state.wishlists.push(x.list);
  for (const pl of data.places || []) if (typeof pl === 'string' && !state.places.includes(pl)) state.places.push(pl);
  for (const x of state.books) if (x.shelf && !state.places.includes(x.shelf)) state.places.push(x.shelf);
  for (const o of data.owners || []) if (typeof o === 'string' && !state.owners.includes(o)) state.owners.push(o);
  const ok = await saveStateAsync();
  renderList();
  renderSettings();
  const n = add.length + (addTwins ? twins.length : 0);
  toast(ok ? 'Ripristino fatto: ' + n + ' libri aggiunti, ' + fill.length + ' completati' + (goalNew.length ? ', obiettivi recuperati' : '') + '.'
    : 'Ripristino NON salvato sul telefono: scarica prima un backup e libera spazio.');
}

/* Icona sulla schermata Home. Chrome su Android offre l'installazione diretta; su iPhone si passa da Condividi. */
let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; if (!$('settings').hidden) renderInstall(); });
window.addEventListener('appinstalled', () => { installEvent = null; toast('Icona aggiunta alla schermata Home.'); renderInstall(); });
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function renderInstall() {
  const box = $('install-box');
  if (isStandalone()) { box.innerHTML = '<p class="hint">Stai già usando l\'app dalla schermata Home.</p>'; return; }
  box.innerHTML = installEvent
    ? '<button class="btn primary wide" id="install-go">Aggiungi l\'icona alla schermata Home</button>'
    : isIos()
    ? `<ol class="steps"><li>Apri questa pagina in <b>Safari</b>.</li><li>Tocca <b>Condividi</b> (il quadrato con la freccia in su).</li><li>Scegli <b>Aggiungi alla schermata Home</b>, poi <b>Aggiungi</b>.</li></ol>
       <p class="hint">Attenzione: su iPhone l'app aperta dall'icona ha una memoria sua, separata da Safari. Finché non c'è la parte online, inserite i libri sempre dallo stesso posto (meglio dall'icona).</p>`
    : `<ol class="steps"><li>Apri questa pagina in <b>Chrome</b>.</li><li>Tocca i <b>tre puntini</b> in alto a destra.</li><li>Scegli <b>Aggiungi a schermata Home</b> (o <b>Installa app</b>), poi <b>Installa</b>.</li></ol>
       <p class="hint">Su Android l'app dall'icona usa gli stessi dati di Chrome: ritrovi tutti i libri.</p>`;
}

function renderTodo() {
  const owned = state.books.filter(isOwned);
  const rows = Object.entries(TODO).map(([k, [label, test]]) => [k, label, owned.filter(test).length]).filter(([k, , n]) => n && !(k === 'place' && !state.places.length));
  const sugg = seriesSuggestions();
  $('todo-box').innerHTML = rows.length
    ? rows.map(([k, label, n]) => `<button class="todo-row" data-todo="${k}"><span>${label}</span><b>${n}</b></button>`).join('')
      + (sugg.size ? `<button class="btn ghost wide" id="todo-series-fix">Completa le serie in automatico (${sugg.size} ${sugg.size === 1 ? 'libro' : 'libri'})</button>` : '')
    : '<p class="hint">Tutto in ordine: nessun libro da sistemare.</p>';
  $('btn-settings').classList.toggle('has-dot', rows.some(([k]) => k === 'genre' || k === 'dup' || k === 'series'));
}

/* (v93) Quando lo stesso libro è stato cambiato su due telefoni vince la modifica più recente;
   l'altra versione si conserva qui (le ultime 20) e si può rimettere dalle Impostazioni. */
function keepDiscarded(local, remote) {
  state.discarded = [{ at: Date.now(), book: JSON.parse(JSON.stringify(local)) }, ...(state.discarded || [])].slice(0, 20);
  toast('«' + (local.title || 'Un libro') + '» era stato cambiato anche sull\'altro telefono: ho tenuto la modifica più recente. L\'altra è nelle Impostazioni, «Versioni scartate».');
}
function renderDiscarded() {
  const box = $('discarded-box');
  if (!box) return;
  const list = state.discarded || [];
  box.innerHTML = list.length ? `<h3>Versioni scartate</h3>
    <p class="hint">Modifiche fatte su questo telefono mentre lo stesso libro veniva cambiato anche sull'altro. Ha vinto la più recente; se serviva questa, rimettila.</p>
    ${list.map((d, i) => `<div class="discard-row"><span><b>${esc(d.book.title || 'Senza titolo')}</b><small>${new Date(d.at).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</small></span>
      <button class="btn ghost" data-discard-use="${i}">Rimetti</button><button class="link-btn" data-discard-del="${i}">Togli</button></div>`).join('')}` : '';
}

function renderSettings() {
  renderDiscarded();
  if (!$('discarded-box').dataset.bound) {
    $('discarded-box').dataset.bound = '1';
    $('discarded-box').addEventListener('click', (e) => {
      const use = e.target.closest('[data-discard-use]'), del = e.target.closest('[data-discard-del]');
      if (!use && !del) return;
      const i = Number((use || del).dataset[use ? 'discardUse' : 'discardDel']);
      const d = (state.discarded || [])[i];
      if (!d) return;
      if (use) {
        const k = state.books.findIndex((x) => x.id === d.book.id);
        const back = { ...d.book, updatedAt: Date.now() };
        if (k >= 0) state.books[k] = back; else state.books.push(back);
        toast('Rimessa la versione di questo telefono di «' + (d.book.title || 'libro') + '».');
      }
      state.discarded.splice(i, 1);
      saveState(); renderDiscarded(); renderList();
    });
  }
  renderInstall();
  renderTodo();
  if (typeof renderCloud === 'function') renderCloud();
  const n = state.books.length;
  $('settings-info').textContent = (n === 1 ? '1 libro salvato' : n + ' libri salvati')
    + ' su questo telefono. Scarica un backup ogni tanto: è la copia di sicurezza più completa.';
  $('app-version').textContent = 'Versione ' + APP_VERSION;
  $('gkey').value = googleKey();
  $('place-list').innerHTML = state.places.map((p, i) => {
    const used = state.books.filter((b) => b.shelf === p).length;
    return `<div class="genre-item">
      <input type="text" id="place-${i}" value="${esc(p)}" data-place-index="${i}" aria-label="Nome del mobile">
      <button class="btn ghost" data-place-del="${i}" ${used ? 'disabled' : ''} aria-label="Elimina ${esc(p)}">${used ? used + (used === 1 ? ' libro' : ' libri') : 'Elimina'}</button>
    </div>`;
  }).join('');
  const me = pref('libreria.me', '');
  const sc = rateScale();
  $('scale-pick').innerHTML = [[10, 'Su 10'], [5, 'Su 5 stelle']].map(([k, l]) => `<button type="button" class="chip${k === sc ? ' on' : ''}" data-scale="${k}" aria-pressed="${k === sc}">${l}</button>`).join('');
  $('me-pick').innerHTML = state.owners.map((o) => `<button type="button" class="chip${o === me ? ' on' : ''}" data-me="${esc(o)}" aria-pressed="${o === me}">${esc(o)}</button>`).join('');
  $('owner-list').innerHTML = state.owners.map((o, i) => {
    const used = state.books.filter((b) => ownersOf(b).includes(o)).length;
    return `<div class="genre-item">
      <input type="text" id="owner-${i}" value="${esc(o)}" data-owner-index="${i}" aria-label="Nome della persona">
      <button class="btn ghost" data-owner-del="${i}" ${used ? 'disabled' : ''} aria-label="Elimina ${esc(o)}">${used ? used + (used === 1 ? ' libro' : ' libri') : 'Elimina'}</button>
    </div>`;
  }).join('');
  $('wish-list').innerHTML = state.wishlists.map((l, i) => {
    const used = state.books.filter((b) => b.list === l).length;
    return `<div class="genre-item">
      <input type="text" id="wish-${i}" value="${esc(l)}" data-wish-index="${i}" aria-label="Nome della lista">
      <button class="btn ghost" data-wish-del="${i}" ${used ? 'disabled' : ''} aria-label="Elimina ${esc(l)}">${used ? used + (used === 1 ? ' libro' : ' libri') : 'Elimina'}</button>
    </div>`;
  }).join('');
  $('genre-list').innerHTML = state.genres.map((g, i) => {
    const used = state.books.filter((b) => (b.genres || []).includes(g)).length;
    return `<div class="genre-item">
      <input type="text" id="genre-${i}" value="${esc(g)}" data-genre-index="${i}" aria-label="Nome del genere">
      <button class="btn ghost" data-genre-del="${i}" aria-label="Elimina ${esc(g)}">${used ? 'Elimina (' + used + ')' : 'Elimina'}</button>
    </div>`;
  }).join('');
}

function renamePlace(i, name) {
  const old = state.places[i];
  name = name.trim().replace(/\s+/g, ' ');
  if (!name || name === old) return renderSettings();
  const clash = state.places.findIndex((p, j) => j !== i && p.toLowerCase() === name.toLowerCase());
  const target = clash >= 0 ? state.places[clash] : name;
  for (const b of state.books) if (b.shelf === old) b.shelf = target;
  if (clash >= 0) state.places.splice(i, 1); else state.places[i] = name;
  filterGenre = filterParts().map((p) => (p === 'place:' + old ? 'place:' + target : p)).join('|');
  saveState();
  renderSettings();
  renderList();
  toast(clash >= 0 ? '«' + old + '» unito a «' + target + '».' : 'Mobile rinominato.');
}

function renameOwner(i, name) {
  const old = state.owners[i];
  name = name.trim().replace(/\s+/g, ' ');
  if (!name || name === old) return renderSettings();
  const clash = state.owners.findIndex((o, j) => j !== i && o.toLowerCase() === name.toLowerCase());
  const target = clash >= 0 ? state.owners[clash] : name;
  for (const b of state.books) {
    if (ownersOf(b).includes(old)) { b.owners = [...new Set(ownersOf(b).map((o) => (o === old ? target : o)))]; delete b.owner; b.updatedAt = Date.now(); }
    // (v93) Anche letture e citazioni passano al nome nuovo.
    if (hasVoti(b) && b.voti[old]) { const { [old]: was, ...rest } = b.voti; b.voti = mergeVotes(rest, { [target]: was }); b.updatedAt = Date.now(); }
    for (const r of readsOf(b)) if (r.who === old) { r.who = target; b.updatedAt = Date.now(); }
    for (const q of [...(Array.isArray(b.pensieri) ? b.pensieri : []), ...(Array.isArray(b.immagini) ? b.immagini : [])]) if (q.who === old) { q.who = target; b.updatedAt = Date.now(); }
    for (const q of (Array.isArray(b.quotes) ? b.quotes : [])) if (q.who === old) { q.who = target; b.updatedAt = Date.now(); }
  }
  // …e i suoi obiettivi di lettura.
  if (state.goals) for (const k of Object.keys(state.goals)) if (k.startsWith(old + '|')) { const nk = target + k.slice(old.length); if (!state.goals[nk]) state.goals[nk] = { ...state.goals[k], at: Date.now() }; delete state.goals[k]; }
  if (clash >= 0) state.owners.splice(i, 1); else state.owners[i] = name;
  if (pref('libreria.me', '') === old) setPref('libreria.me', target);
  filterGenre = filterParts().map((p) => (p === 'owner:' + old ? 'owner:' + target : p)).join('|');
  saveState();
  renderSettings();
  renderList();
  toast(clash >= 0 ? '«' + old + '» unito a «' + target + '».' : 'Nome cambiato.');
}

function addSettingsOwner() {
  const name = $('owner-new').value.trim().replace(/\s+/g, ' ');
  if (!name) return;
  if (!state.owners.some((o) => o.toLowerCase() === name.toLowerCase())) { state.owners.push(name); saveState(); }
  $('owner-new').value = '';
  renderSettings();
}

/* Le copertine salvate dalle prime versioni sono piccole: si chiede a Google la stessa immagine più grande.
   La copertina resta quella, cambia solo la nitidezza. Se Google non ne ha una più grande, non si tocca nulla. */
async function sharpenCovers() {
  const todo = state.books.filter((b) => /books\.google\.[a-z.]+\/books\/content/.test(b.cover || '') && /[?&]zoom=1\b/.test(b.cover));
  if (!todo.length) return toast('Le copertine sono già alla grandezza migliore.');
  const btn = $('covers-sharpen');
  btn.disabled = true;
  let done = 0, failed = 0;
  const key = googleKey();
  for (const [i, b] of todo.entries()) {
    btn.textContent = 'Copertina ' + (i + 1) + ' di ' + todo.length + '…';
    const id = (b.cover.match(/[?&]id=([^&]+)/) || [])[1];
    if (!id) continue;
    try {
      const full = await getJson('https://www.googleapis.com/books/v1/volumes/' + encodeURIComponent(id) + '?country=IT' + (key ? '&key=' + encodeURIComponent(key) : ''));
      const img = (full && full.volumeInfo && full.volumeInfo.imageLinks) || {};
      const better = httpsUrl(img.medium || img.small || '');
      if (better && better !== b.cover) { b.cover = better; done++; }
    } catch (e) { failed++; }
  }
  btn.disabled = false;
  btn.textContent = 'Rendi più nitide le copertine';
  if (done) { saveState(); renderList(); }
  toast(failed === todo.length ? 'Google non ha risposto: riprova più tardi.'
    : done ? (done === 1 ? '1 copertina migliorata.' : done + ' copertine migliorate.') + (done < todo.length ? ' Per le altre Google non ha un\'immagine più grande.' : '')
    : 'Per queste copertine Google non ha un\'immagine più grande.');
}

function renameWishlist(i, name) {
  const old = state.wishlists[i];
  name = name.trim().replace(/\s+/g, ' ');
  if (!name || name === old) return renderSettings();
  const clash = state.wishlists.findIndex((l, j) => j !== i && l.toLowerCase() === name.toLowerCase());
  const target = clash >= 0 ? state.wishlists[clash] : name;
  for (const b of state.books) if (b.list === old) b.list = target;
  if (clash >= 0) state.wishlists.splice(i, 1); else state.wishlists[i] = name;
  if (filterList === old) filterList = target;
  saveState();
  renderSettings();
  renderList();
  toast(clash >= 0 ? '«' + old + '» unita a «' + target + '».' : 'Lista rinominata.');
}

function deleteWishlist(i) {
  const l = state.wishlists[i];
  if (state.books.some((b) => b.list === l)) return toast('Sposta o elimina prima i libri di questa lista.');
  state.wishlists.splice(i, 1);
  saveState();
  renderSettings();
  renderList();
  toast('Lista «' + l + '» eliminata.', 'Annulla', () => {
    state.wishlists.splice(i, 0, l);
    saveState();
    renderSettings();
    renderList();
  });
}

function renameGenre(i, name) {
  const old = state.genres[i];
  name = name.trim().replace(/\s+/g, ' ');
  if (!name || name === old) return renderSettings();
  const clash = state.genres.findIndex((g, j) => j !== i && g.toLowerCase() === name.toLowerCase());
  // Se il nuovo nome esiste già, i due generi vengono uniti.
  const target = clash >= 0 ? state.genres[clash] : name;
  for (const b of state.books) {
    if ((b.genres || []).includes(old)) b.genres = [...new Set(b.genres.map((g) => (g === old ? target : g)))];
  }
  if (clash >= 0) state.genres.splice(i, 1); else state.genres[i] = name;
  filterGenre = filterParts().map((p) => (p === 'genre:' + old ? 'genre:' + target : p)).join('|');
  saveState();
  renderSettings();
  renderList();
  toast(clash >= 0 ? '«' + old + '» unito a «' + target + '».' : 'Genere rinominato.');
}

function deleteGenre(i) {
  const g = state.genres[i];
  const before = JSON.stringify(state);
  state.genres.splice(i, 1);
  for (const b of state.books) if (b.genres) b.genres = b.genres.filter((x) => x !== g);
  saveState();
  renderSettings();
  renderList();
  toast('Genere «' + g + '» eliminato.', 'Annulla', () => {
    state = JSON.parse(before);
    saveState();
    renderSettings();
    renderList();
  });
}

/* ---------- Schede e avvisi ---------- */

function show(id) { $(id).hidden = false; scheduleBackSync(); }
function hide(id) { $(id).hidden = true; scheduleBackSync(); }

/* ---------- Tasto indietro del telefono ----------
   Il gesto o il tasto indietro chiude prima ciò che è aperto sopra l'elenco (anteprima, scheda,
   modulo, scanner…), poi l'elenco filtrato da un'etichetta, e solo alla fine esce dall'app.
   Si ottiene tenendo nella cronologia del browser una voce "di guardia" finché qualcosa è aperto. */
const LAYERS = ['ed-dialog', 'foto-new', 'foto-view', 'qcard', 'qphoto', 'sugg', 'pick', 'review', 'diary', 'bulk', 'book', 'view', 'import', 'year', 'settings', 'manual', 'find', 'scanner', 'assign', 'batch', 'arrange', 'filter-sheet'];
let backGuard = false;
let backPending = false;
let backQueued = false;

function topLayer() {
  if (!$('peek').hidden && !$('peek').classList.contains('float')) return 'peek';
  const open = LAYERS.find((id) => !$(id).hidden);
  if (open) return open;
  if (backTo) return 'filtered';
  // Una pagina diversa dalla libreria di partenza (Desideri, Audible, un filtro, una ricerca, un autore…):
  // il gesto indietro riporta alla libreria invece di chiudere l'app.
  const q = $('search') && $('search').value.trim();
  return viewMode !== 'home' ? 'home' : null;
}

function goHome() {
  viewMode = 'home'; filterGenre = ''; filterList = ''; groupBy = ''; groupFor = ''; backTo = null;
  $('tools').hidden = true;
  if ($('search').value) $('search').value = '';
  renderList();
  window.scrollTo(0, 0);
}

function closeLayer(layer) {
  if (layer === 'peek') closePeek();
  else if (layer === 'scanner') { edOf = null; closeScanner(); }
  else if (layer === 'manual') { edOf = null; hide('manual'); }
  else if (layer === 'filtered') $('btn-back').click();
  else if (layer === 'home') goHome();
  else if (layer === 'book') closeBookForm();
  else if (layer === 'assign') assignNext(false);
  else if (layer === 'diary') $('diary-close').click();
  else if (layer === 'ratequeue') { clearTimeout(rq.timer); hide('ratequeue'); renderList(); }
  else hide(layer);
}

function syncBackGuard() {
  backQueued = false;
  if (backPending) return; // si aspetta che il browser abbia finito di tornare indietro
  const open = topLayer() !== null;
  try {
    if (open && !backGuard) { history.pushState({ libreria: 1 }, ''); backGuard = true; }
    else if (!open && backGuard) { backGuard = false; backPending = true; history.back(); }
  } catch (e) { /* dove la cronologia non è disponibile, il tasto indietro resta quello del browser */ }
}

function scheduleBackSync() {
  if (backQueued) return;
  backQueued = true;
  setTimeout(syncBackGuard, 0);
}

window.addEventListener('popstate', () => {
  if (backPending) { backPending = false; scheduleBackSync(); return; }
  backGuard = false;
  const layer = topLayer();
  if (layer) closeLayer(layer);
  scheduleBackSync();
});
// Qualunque tocco può aprire o chiudere qualcosa: dopo ognuno si ricontrolla.
document.addEventListener('click', scheduleBackSync);
document.addEventListener('touchend', scheduleBackSync, { passive: true });

let toastTimer = null;
function toast(text, actionLabel, action, cover) {
  const el = $('toast');
  el.innerHTML = (cover ? `<img class="toast-cover" src="${esc(cover)}" alt="" referrerpolicy="no-referrer">` : '') + `<span>${esc(text)}</span>`;
  if (actionLabel) {
    const btn = document.createElement('button');
    btn.textContent = actionLabel;
    btn.onclick = () => { el.hidden = true; action(); };
    el.appendChild(btn);
  }
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, actionLabel ? 7000 : 3200);
}

/* ================= 10. AVVIO ================= */

async function init() {
  await loadStateAsync();
  renderList();

  // Elenco
  $('search').addEventListener('input', renderList);
  $('sort').addEventListener('change', renderList);
  $('list').addEventListener('change', (e) => {
    if (!e.target.matches('[data-sort-pick]')) return;
    const y = window.scrollY;
    $('sort').value = e.target.value; renderList();
    // Con «Autore» e «Titolo» le file in cima spariscono: si torna all'inizio di «Tutti i libri».
    const h = document.querySelector('.all-head');
    if (h) window.scrollTo(0, Math.max(0, h.getBoundingClientRect().top + window.scrollY - 90)); else window.scrollTo(0, y);
  });
  $('list').addEventListener('click', (e) => {
    const g = e.target.closest('[data-legend]');
    if (!g) return;
    e.stopImmediatePropagation();
    filterGenre = [...filterParts(), g.dataset.legend ? 'genre:' + g.dataset.legend : 'todo:genre'].filter((x, i, a) => a.indexOf(x) === i).join('|');
    renderList(); window.scrollTo(0, 0);
  }, true);
  // Indice delle lettere: si tocca, oppure si scorre il dito lungo la colonna.
  let azLast = '';
  const azAt = (e) => { const el = document.elementFromPoint(e.clientX, e.clientY); const b = (el && el.closest('[data-az]')); if (b && b.dataset.az !== azLast) { azLast = b.dataset.az; for (const x of document.querySelectorAll('.az button')) x.classList.toggle('on', x.dataset.az === azLast); azJump(azLast); const now = document.querySelector(`.az [data-az="${azLast}"]`); if (now) now.classList.add('on'); } };
  let azDown = false;
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest || !e.target.closest('.az')) return; azDown = true; azLast = ''; try { e.target.releasePointerCapture(e.pointerId); } catch (x) { /* non serve */ } azAt(e); });
  document.addEventListener('pointermove', (e) => { if (azDown) azAt(e); });
  for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, () => { azDown = false; });
  $('list').addEventListener('click', (e) => { const b = e.target.closest('[data-az]'); if (b && !azLast) azJump(b.dataset.az); }); // tastiera e lettori di schermo
  const azShow = () => { const az = document.querySelector('.az'), w = document.querySelector('.all-wrap'); if (az && w) { const r = w.getBoundingClientRect(); az.classList.toggle('show', r.top < innerHeight * 0.55 && r.bottom > innerHeight * 0.4); } };
  window.addEventListener('scroll', azShow, { passive: true });
  new MutationObserver(azShow).observe($('list'), { childList: true });
  const filtersClick = (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    if (chip.dataset.openFilters !== undefined) {
      $('filter-q').value = '';
      renderFilterSheet();
      show('filter-sheet');
      return;
    }
    if (chip.dataset.share !== undefined) { if (filterList) shareList(filterList); else chooseWishlist('il link', shareList, 'Quale lista vuoi condividere?'); return; }
    if (chip.dataset.claims !== undefined) { claimsShown = !claimsShown; renderList(); return; }
    // Nei desideri si tocca di nuovo la lista accesa per tornare a vederle tutte.
    if (viewMode === 'wish') filterList = filterList === chip.dataset.genre ? '' : chip.dataset.genre; else filterGenre = chip.dataset.genre;
    renderList();
  };
  $('filters').addEventListener('click', filtersClick);
  $('wish-lists').addEventListener('click', filtersClick);
  $('filter-close').addEventListener('click', () => hide('filter-sheet'));
  $('filter-clear').addEventListener('click', () => { filterGenre = ''; renderList(); hide('filter-sheet'); });
  $('filter-q').addEventListener('input', renderFilterSheet);
  $('filter-body').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-filter]');
    if (!chip) return;
    // Il pannello resta aperto: si possono accendere più filtri, uno per gruppo (es. Elena + Giallo).
    toggleFilter(chip.dataset.filter);
    renderList();
    renderFilterSheet();
  });
  $('filter-done').addEventListener('click', () => { hide('filter-sheet'); window.scrollTo(0, 0); });
  $('tab-library').addEventListener('click', () => { backTo = null; viewMode = 'library'; renderList(); });
  $('tab-wish').addEventListener('click', () => { backTo = null; viewMode = 'wish'; renderList(); });
  $('tab-lib').addEventListener('click', () => {
    backTo = null; viewMode = 'lib';
    if (viewKind === 'shelf') viewKind = flatView === 'list' ? 'list' : 'grid'; // i libri della biblioteca non stanno sui vostri scaffali
    renderList();
  });
  $('list').addEventListener('click', (e) => { if (e.target.closest('[data-go-lib]')) { e.stopImmediatePropagation(); backTo = null; viewMode = 'lib'; if (viewKind === 'shelf') viewKind = 'grid'; renderList(); window.scrollTo(0, 0); } }, true);
  const closeViewMenu = () => { $('view-menu').hidden = true; $('view-cycle').setAttribute('aria-expanded', 'false'); };
  $('view-cycle').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-view]');
    if (!btn) return;
    viewKind = btn.dataset.view;
    flatView = viewKind;
    setPref('libreria.flatView', flatView);
    setPref('libreria.view', viewKind);
    closeViewMenu();
    renderList();
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('#view-menu')) closeViewMenu(); });
  window.addEventListener('scroll', closeViewMenu, { passive: true });
  // Home: si torna sempre al punto zero, cioè tutte le copertine della libreria, senza filtri.
  // Citazioni: ricerca, persona, ritorno alla Home; foto della pagina.
  $('list').addEventListener('input', (e) => { if (e.target.id === 'quotes-q') { quotesQ = e.target.value; renderQuotesList(); } });
  $('list').addEventListener('click', (e) => {
    const sh = e.target.closest('[data-qshare]');
    if (sh) { e.stopImmediatePropagation(); const b = state.books.find((x) => x.id === sh.dataset.qshare); if (b) openQcard(b, sh.dataset.quote); return; }
    const w = e.target.closest('[data-qwho]');
    if (w) { e.stopImmediatePropagation(); quotesWho = w.dataset.qwho; renderQuotesPage(); return; }
    if (e.target.closest('[data-home-go]')) { e.stopImmediatePropagation(); goHome(); }
  }, true);
  $('view-body').addEventListener('change', (e) => {
    if (e.target.id !== 'quote-photo' || !e.target.files || !e.target.files[0]) return;
    const b = state.books.find((x) => x.id === viewId);
    const f = e.target.files[0];
    e.target.value = '';
    if (b) startQuotePhoto(b, f);
  });
  $('diary-close').addEventListener('click', () => {
    if ($('diary-text').value.trim() && !confirm('Quello che hai scritto non è ancora salvato: prima tocca Frase, Pensiero o Personaggio. Chiudo lo stesso?')) return;
    hide('diary');
  });
  $('diary-photo').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0], b = state.books.find((x) => x.id === diaryId);
    e.target.value = '';
    if (f && b) startQuotePhoto(b, f);
  });
  $('diary').addEventListener('click', (e) => {
    const k = e.target.closest('[data-diary-add]');
    if (k) return diaryAdd(k.dataset.diaryAdd);
    const o = e.target.closest('[data-diary-book]');
    if (o) { diaryId = o.dataset.diaryBook; return renderDiary(); }
    const d = e.target.closest('[data-diary-del]'), b = state.books.find((x) => x.id === diaryId);
    if (!d || !b) return;
    const was = { quotes: b.quotes, pensieri: b.pensieri, personaggi: b.personaggi };
    if (d.dataset.diaryDel === 'quote') b.quotes = quotesOf(b).filter((q) => q.id !== d.dataset.k);
    else if (d.dataset.diaryDel === 'think') b.pensieri = thoughtsOf(b).filter((q) => q.id !== d.dataset.k);
    else b.personaggi = peopleOf(b).filter((x, i) => i !== Number(d.dataset.k)).join(', ');
    const done = () => { b.updatedAt = Date.now(); saveState(); renderDiary(); renderList(); if (!$('view').hidden && viewId === b.id) renderView(b); };
    done();
    toast('Tolto.', 'Annulla', () => { Object.assign(b, was); done(); });
  });
  $('f-thoughts').addEventListener('click', (e) => {
    if (!e.target.closest('[data-use-thoughts]')) return;
    const t = thoughtsOf(current.book).map((p) => p.text).join('\n'), box = $('f-parere');
    if (!box.value.includes(t)) box.value = (box.value.trim() ? box.value.trim() + '\n' : '') + t;
    box.focus();
  });
  window.addEventListener('hashchange', followLink);
  $('qphoto-close').addEventListener('click', () => hide('qphoto'));
  $('qcard-close').addEventListener('click', () => hide('qcard'));
  $('qcard').addEventListener('click', (e) => {
    const st = e.target.closest('[data-qstyle]'); if (st) { qcard.style = st.dataset.qstyle; setPref('libreria.qstyle', qcard.style); renderQcard(); return; }
    const fm = e.target.closest('[data-qformat]'); if (fm) { qcard.format = fm.dataset.qformat; setPref('libreria.qformat', qcard.format); renderQcard(); }
  });
  qcard.style = pref('libreria.qstyle', 'sera'); qcard.format = pref('libreria.qformat', 'story');
  $('qcard-share').addEventListener('click', qcShare);
  $('qcard-save').addEventListener('click', async () => { const bl = await qcBlob(); if (bl) { qcSaveBlob(bl); toast('Immagine salvata.'); } });
  $('qphoto-page-box').addEventListener('click', (e) => {
    const l = e.target.closest('[data-qline]');
    if (!l) return;
    const i = Number(l.dataset.qline);
    if (qp.sel.has(i)) qp.sel.delete(i); else qp.sel.add(i);
    $('qphoto-text').value = qpText();
    renderQuotePhoto();
  });
  $('qphoto-retry').addEventListener('click', () => { hide('qphoto'); const inp = $('diary').hidden ? $('quote-photo') : $('diary-photo'); if (inp) inp.click(); });
  $('qphoto-save').addEventListener('click', () => {
    const b = state.books.find((x) => x.id === qp.bookId);
    const text = $('qphoto-text').value.trim();
    if (!b || !text) return;
    addQuote(b, text, $('qphoto-pagenum').value, '');
    hide('qphoto');
    if (!$('diary').hidden) renderDiary();
    if (viewId === b.id) renderView(b);
    renderList();
    toast('Citazione salvata.');
  });
  // Casa e «Libreria» nella barra in basso: si torna sempre alla pagina iniziale, senza filtri.
  const toHome = () => {
    for (const id of ['view', 'book', 'settings', 'manual', 'filter-sheet', 'arrange']) hide(id);
    closePeek();
    goHome();
    document.querySelector('.top').classList.remove('away');
  };
  $('btn-home').addEventListener('click', toHome);
  $('nav-home').addEventListener('click', toHome);
  $('nav-library').addEventListener('click', () => { closePeek(); homeAction('all'); });
  $('nav-wish').addEventListener('click', () => {
    closePeek(); backTo = null; viewMode = 'wish'; $('tools').hidden = true; $('search').value = '';
    if (viewKind === 'shelf') viewKind = flatView === 'list' ? 'list' : 'grid';
    renderList(); window.scrollTo(0, 0); document.querySelector('.top').classList.remove('away');
  });
  $('nav-discover').addEventListener('click', () => {
    closePeek(); backTo = null; viewMode = 'discover'; renderList(); window.scrollTo(0, 0);
  });
  $('list').addEventListener('click', (e) => {
    const h = e.target.closest('[data-home]');
    if (h) { e.stopImmediatePropagation(); if (h.dataset.home === 'search') openFind(); else homeAction(h.dataset.home); return; }
    const dy = e.target.closest('[data-home-diary]');
    if (dy) { e.stopImmediatePropagation(); openDiary(state.books.find((x) => x.id === dy.dataset.homeDiary)); return; }
    const d = e.target.closest('[data-home-done]');
    if (d) {
      e.stopImmediatePropagation();
      const b = state.books.find((x) => x.id === d.dataset.homeDone);
      if (!b) return;
      const prev = { status: b.status, readAt: b.readAt, startedAt: b.startedAt, reads: JSON.parse(JSON.stringify(readsOf(b))) };
      finishReading(b, readerFor(b)); b.updatedAt = Date.now(); saveState(); renderList();
      // (v113) La stessa finestra che si apre toccando «Letto» nella scheda. Con «Più tardi» resta la possibilità di annullare.
      openReview(b, () => toast('«' + b.title + '» segnato come letto, con la data di oggi.', 'Annulla', () => { Object.assign(b, prev); b.updatedAt = Date.now(); saveState(); renderList(); }));
    }
  }, true);
  $('btn-arrange').addEventListener('click', () => { renderArrange(); show('arrange'); $('arrange-body').parentNode.scrollTop = 0; });
  $('arrange-close').addEventListener('click', () => hide('arrange'));
  $('arrange-body').addEventListener('click', (e) => {
    const el = e.target.closest('[data-id]');
    const book = el && state.books.find((b) => b.id === el.dataset.id);
    if (book) openView(book);
  });
  // Scaffale: un tocco lo apre, un secondo tocco riporta alla vista di prima (copertine o lista).
  $('btn-shelf').addEventListener('click', () => {
    if (viewKind === 'shelf') viewKind = flatView;
    else { flatView = viewKind; setPref('libreria.flatView', flatView); viewKind = 'shelf'; }
    setPref('libreria.view', viewKind);
    renderList();
    window.scrollTo(0, 0);
  });
  $('btn-search').addEventListener('click', () => {
    const tools = $('tools');
    tools.hidden = !tools.hidden;
    if (!tools.hidden) $('search').focus();
    else if ($('search').value) { $('search').value = ''; renderList(); }
  });
  $('zoom-seg').addEventListener('click', (e) => { const b = e.target.closest('[data-zoom]'); if (b) setZoom(Number(b.dataset.zoom)); });
  for (const b of document.querySelectorAll('[data-zoom]')) b.classList.toggle('on', Number(b.dataset.zoom) === gridZoom);

  // Due dita sulla griglia: avvicinandole le copertine rimpiccioliscono, allontanandole ingrandiscono.
  let pinch = null;
  const spread = (e) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
  $('list').addEventListener('touchstart', (e) => { pinch = e.touches.length === 2 && viewKind === 'grid' ? { start: spread(e), done: false } : null; }, { passive: true });
  $('list').addEventListener('touchmove', (e) => {
    if (!pinch || pinch.done || e.touches.length !== 2) return;
    const ratio = spread(e) / pinch.start;
    if (ratio > 1.25) { pinch.done = true; setZoom(gridZoom - 1); }
    else if (ratio < 0.8) { pinch.done = true; setZoom(gridZoom + 1); }
  }, { passive: true });
  $('list').addEventListener('touchend', () => { pinch = null; }, { passive: true });
  $('list').addEventListener('click', (e) => {
    const d = e.target.closest('[data-disc]'); if (d) { openDiscover(Number(d.dataset.disc)); return; }
    const sg = e.target.closest('[data-sugg]'); if (sg) { e.stopPropagation(); openSugg(Number(sg.dataset.sugg)); return; }
    if (e.target.closest('[data-disc-now]')) maybeRefreshDiscover(true);
  });
  $('list').addEventListener('click', (e) => {
    const m = e.target.closest('[data-more-wish]'); if (m) { e.stopPropagation(); addAuthorMoreToWish(m.dataset.moreWish); return; }
    const c = e.target.closest('[data-claude-author]'); if (c) { e.stopPropagation(); askClaudeAuthor(c.dataset.claudeAuthor); return; }
    const w = e.target.closest('[data-claude-wish]'); if (w) { e.stopPropagation(); addClaudeToWish(w.dataset.claudeWish); return; }
    const so = e.target.closest('[data-claude-sort]'); if (so) { e.stopPropagation(); claudeSort = so.dataset.claudeSort; renderList(); }
  });

  // La testata si ritira scorrendo verso il basso e torna risalendo.
  let lastY = 0;
  window.addEventListener('scroll', () => {
    const y = window.scrollY;
    const top = document.querySelector('.top');
    if (y > lastY + 6 && y > 140) top.classList.add('away');
    else if (y < lastY - 6 || y < 60) top.classList.remove('away');
    lastY = y;
  }, { passive: true });

  // Scheda da leggere: scorrendo con il dito a sinistra o a destra si passa al libro dopo o prima.
  // La scheda segue il dito: si trascina di lato, esce, e quella del libro vicino entra dal lato opposto.
  let drag = null;
  const card = $('view-body');
  const neighbor = (dir) => { const i = visibleIds.indexOf(viewId); return i < 0 ? null : state.books.find((b) => b.id === visibleIds[i + dir]) || null; };
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  $('view').addEventListener('touchstart', (e) => {
    drag = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now(), dx: 0, on: false } : null;
  }, { passive: true });
  $('view').addEventListener('touchmove', (e) => {
    if (!drag) return;
    const dx = e.touches[0].clientX - drag.x;
    const dy = e.touches[0].clientY - drag.y;
    if (!drag.on) {
      if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.5) { drag.on = true; card.style.transition = 'none'; }
      else { if (Math.abs(dy) > 12) drag = null; return; }
    }
    // Se da quel lato non c'è un altro libro, la scheda oppone resistenza.
    drag.dx = neighbor(dx < 0 ? 1 : -1) ? dx : dx * 0.25;
    card.style.transform = 'translateX(' + drag.dx + 'px)';
    card.style.opacity = String(1 - Math.min(0.5, Math.abs(drag.dx) / 600));
  }, { passive: true });
  const endDrag = () => {
    if (!drag || !drag.on) { drag = null; return; }
    const dx = drag.dx;
    const fast = Math.abs(dx) / Math.max(1, Date.now() - drag.t) > 0.5;
    const dir = dx < 0 ? 1 : -1;
    const next = neighbor(dir);
    drag = null;
    card.style.transition = calm ? 'none' : 'transform .18s ease-out, opacity .18s ease-out';
    if (next && (Math.abs(dx) > 90 || (fast && Math.abs(dx) > 30))) {
      card.style.transform = 'translateX(' + (-dir * 100) + '%)';
      card.style.opacity = '0';
      setTimeout(() => {
        openView(next);
        card.style.transition = 'none';
        card.style.transform = 'translateX(' + (dir * 55) + '%)';
        void card.offsetWidth; // fa partire l'animazione di ingresso dalla nuova posizione
        card.style.transition = calm ? 'none' : 'transform .24s cubic-bezier(.2, .8, .2, 1), opacity .24s ease-out';
        card.style.transform = '';
        card.style.opacity = '';
      }, calm ? 0 : 170);
    } else {
      card.style.transform = '';
      card.style.opacity = '';
      if (!next && Math.abs(dx) > 18) toast(dir > 0 ? 'È l\'ultimo libro dell\'elenco.' : 'È il primo libro dell\'elenco.');
    }
  };
  $('view').addEventListener('touchend', endDrag, { passive: true });
  $('view').addEventListener('touchcancel', endDrag, { passive: true });
  $('view-close').addEventListener('click', () => hide('view'));
  $('view-edit').addEventListener('click', () => { const b = state.books.find((x) => x.id === viewId); if (b) openBook(b); });
  $('view-share').addEventListener('click', async () => {
    const b = state.books.find((x) => x.id === viewId);
    if (!b || $('view-share').disabled) return;
    $('view-share').disabled = true;
    try { await shareBook(b); } finally { $('view-share').disabled = false; }
  });
  $('view-body').addEventListener('change', (e) => {
    const f = e.target.dataset && e.target.dataset.f;
    if (!f) return;
    const b = state.books.find((x) => x.id === viewId);
    const r = b && readsOf(b).find((x) => x.id === e.target.dataset.r);
    if (!r) return;
    r[f] = e.target.value;
    if (f === 'end' && r.end && b.status !== 'read') setStatus(b, 'read', { bulk: true });
    if (r.end) b.readAt = new Date(r.end + 'T12:00:00').toLocaleDateString('it-IT');
    b.updatedAt = Date.now();
    saveState();
    renderList();
  });
  $('view-body').addEventListener('click', (e) => {
    const go = e.target.closest('[data-goto]');
    if (go) {
      const target = go.dataset.goto;
      // Si ricorda il libro e l'elenco di partenza, per poterci tornare con Indietro.
      if (!backTo) backTo = { id: viewId, viewMode, filterGenre, filterList };
      hide('view');
      $('search').value = '';
      if (target.startsWith('list:')) { viewMode = 'wish'; filterList = target.slice(5); }
      else { viewMode = 'library'; filterGenre = target; }
      groupBy = target.startsWith('owner:') ? 'genre' : target.startsWith('genre:') ? 'owner' : '';
      quoteOpen = false;
      groupFor = target;
      renderList();
      window.scrollTo(0, 0);
      document.querySelector('.top').classList.remove('away');
      return;
    }
    const st = e.target.closest('[data-status]');
    const sb = st && state.books.find((x) => x.id === viewId);
    if (sb) {
      // Un tocco imposta lo stato; un secondo tocco sullo stesso lo toglie.
      const wasRead = sb.status === 'read';
      setStatus(sb, sb.status === st.dataset.status ? '' : st.dataset.status);
      // Toccando «Letto» nella scheda, di solito lo si è appena finito: si propone la data di oggi (modificabile).
      if (sb.status === 'read' && !wasRead && !sb.readAt) sb.readAt = todayIt();
      sb.updatedAt = Date.now();
      saveState();
      renderList();
      renderView(sb);
      if (sb.status === 'read' && !wasRead) openReview(sb);
      return;
    }
    const btn = e.target.closest('[data-act]');
    const b = btn && state.books.find((x) => x.id === viewId);
    if (!b) return;
    if (btn.dataset.act === 'diary') return openDiary(b);
    if (btn.dataset.act === 'vote') return openReview(b);
    if (btn.dataset.act === 'ed-add') return addEdition(b);
    if (btn.dataset.act === 'ed-link') return askLink(b);
    if (btn.dataset.act.startsWith('quote-')) {
      const act = btn.dataset.act;
      if (act === 'quote-add') { quoteOpen = true; quoteEditId = ''; renderView(b); setTimeout(() => $('quote-text').focus(), 30); return; }
      if (act === 'quote-edit') { quoteOpen = true; quoteEditId = btn.dataset.quote; renderView(b); setTimeout(() => $('quote-text').focus(), 30); return; }
      if (act === 'quote-cancel') { quoteOpen = false; quoteEditId = ''; renderView(b); return; }
      if (act === 'quote-card') { openQcard(b, btn.dataset.quote); return; }
      if (act === 'quote-save') {
        const text = $('quote-text').value.trim();
        if (!text) return toast('Scrivi la frase da ricordare.');
        const old = quoteEditId && quotesOf(b).find((q) => q.id === quoteEditId);
        if (old) { old.text = text; old.page = $('quote-page').value.trim(); old.note = $('quote-note').value.trim(); old.editedAt = Date.now(); b.updatedAt = Date.now(); saveState(); }
        else addQuote(b, text, $('quote-page').value, $('quote-note').value);
        quoteOpen = false; quoteEditId = ''; renderView(b); renderList();
        return;
      }
      if (act === 'quote-del') {
        const before = quotesOf(b);
        b.quotes = before.filter((q) => q.id !== btn.dataset.quote);
        toast('Citazione eliminata.', 'Annulla', () => { b.quotes = before; b.updatedAt = Date.now(); saveState(); renderView(b); renderList(); });
      }
      quoteOpen = false; quoteEditId = '';
      b.updatedAt = Date.now();
      saveState();
      renderView(b);
      renderList();
      return;
    }
    if (btn.dataset.act === 'plot') {
      const clamped = $('view-plot').classList.toggle('clamp');
      btn.textContent = clamped ? 'Leggi tutto' : 'Mostra meno';
      return;
    }
    if (btn.dataset.act === 'readdate') {
      openBook(b);
      $('f-readAt').scrollIntoView({ block: 'center' });
      $('f-readAt').focus();
      return;
    }
    if (btn.dataset.act === 'price') {
      openBook(b);
      $('f-price').scrollIntoView({ block: 'center' });
      $('f-price').focus();
      return;
    }
    if (btn.dataset.act === 'unclaim') { unclaimBook(b.id); return; }
    if (btn.dataset.act === 'post-copy') { copyForPost(b); return; }
    if (btn.dataset.act === 'reads-edit') { readsEditing = true; if (!readsOf(b).length) b.reads = [{ id: newId(), who: readerFor(b), start: '', end: b.status === 'read' ? today() : '' }]; renderView(b); return; }
    if (btn.dataset.act === 'reads-done') { readsEditing = false; b.reads = readsOf(b).filter((r) => r.start || r.end); b.updatedAt = Date.now(); saveState(); renderView(b); return; }
    if (btn.dataset.act === 'reads-new') { b.reads = [...readsOf(b), { id: newId(), who: readerFor(b), start: '', end: '' }]; renderView(b); return; }
    if (btn.dataset.act === 'reads-del') { b.reads = readsOf(b).filter((r) => r.id !== btn.dataset.r); b.updatedAt = Date.now(); saveState(); renderView(b); return; }
    if (btn.dataset.act === 'reveal') { claimRevealed.add(b.id); renderView(b); renderList(); return; }
    if (btn.dataset.act === 'lib-own') { askOwn(b); return; }
    if (btn.dataset.act.startsWith('lib-')) {
      const act = btn.dataset.act;
      const prev = { restituitoIl: b.restituitoIl, scadenza: b.scadenza, presoIl: b.presoIl, biblioteca: b.biblioteca, media: b.media };
      let msg = '';
      if (act === 'lib-back') { b.restituitoIl = today(); msg = 'Restituito: resta tra i «Restituiti»'; }
      if (act === 'lib-renew') { b.scadenza = addDays(b.scadenza && daysTo(b.scadenza) > 0 ? b.scadenza : today(), LIB_DAYS); msg = 'Rinnovato fino al ' + shortDate(b.scadenza); }
      if (act === 'lib-again') { b.restituitoIl = ''; b.presoIl = today(); b.scadenza = addDays(today(), LIB_DAYS); msg = 'Di nuovo in prestito fino al ' + shortDate(b.scadenza); }
      b.updatedAt = Date.now(); saveState(); renderList(); renderView(b);
      toast(msg, 'Annulla', () => { Object.assign(b, prev); b.updatedAt = Date.now(); saveState(); renderList(); renderView(b); });
      return;
    }
    if (btn.dataset.act === 'returned') { b.loanTo = ''; b.loanDate = ''; }
    if (btn.dataset.act === 'bought') { const had = mediaOf(b); b.list = ''; b.media = ['paper', ...had]; if (!b.boughtAt) b.boughtAt = today(); }
    b.updatedAt = Date.now();
    saveState();
    renderList();
    renderView(b);
    toast(btn.dataset.act === 'bought' ? 'Spostato in libreria' : 'Segnato come tornato a casa');
  });

  // Mobili e librerie
  $('f-places').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    if (chip.hasAttribute('data-place-new')) { $('f-place-row').hidden = false; $('f-place-new').focus(); return; }
    current.place = current.place === chip.dataset.place ? '' : chip.dataset.place;
    renderFormPlaces();
  });
  const addFormPlace = () => { const p = addPlace($('f-place-new').value); if (!p) return; current.place = p; $('f-place-new').value = ''; $('f-place-row').hidden = true; renderFormPlaces(); };
  $('f-subtitle-add').addEventListener('click', () => { $('f-subtitle-field').hidden = false; $('f-subtitle-add').hidden = true; $('f-subtitle').focus(); });
  $('f-notes-toggle').addEventListener('click', () => {
    const open = $('f-notes-box').hidden;
    $('f-notes-box').hidden = !open;
    $('f-notes-toggle').setAttribute('aria-expanded', String(open));
    $('f-notes-toggle').classList.toggle('on', open || Boolean($('f-notes').value.trim()));
    if (open) $('f-notes').focus();
  });
  $('f-place-add').addEventListener('click', addFormPlace);
  $('f-place-new').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addFormPlace(); } });
  $('place-list').addEventListener('change', (e) => { if (e.target.dataset.placeIndex !== undefined) renamePlace(Number(e.target.dataset.placeIndex), e.target.value); });
  $('place-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-place-del]');
    if (!btn) return;
    const i = Number(btn.dataset.placeDel);
    if (state.books.some((b) => b.shelf === state.places[i])) return;
    state.places.splice(i, 1);
    saveState();
    renderSettings();
  });
  const addSettingsPlace = () => { if (addPlace($('place-new').value)) { $('place-new').value = ''; renderSettings(); } };
  $('place-add').addEventListener('click', addSettingsPlace);
  $('owner-list').addEventListener('change', (e) => { if (e.target.dataset.ownerIndex !== undefined) renameOwner(Number(e.target.dataset.ownerIndex), e.target.value); });
  $('owner-list').addEventListener('click', (e) => {
    const del = e.target.closest('[data-owner-del]');
    if (!del || del.disabled) return;
    state.owners.splice(Number(del.dataset.ownerDel), 1);
    saveState();
    renderSettings();
    renderList();
  });
  $('owner-add').addEventListener('click', addSettingsOwner);
  $('install-box').addEventListener('click', async (e) => {
    if (!e.target.closest('#install-go') || !installEvent) return;
    installEvent.prompt();
    try { await installEvent.userChoice; } catch (err) { /* scelta annullata */ }
    installEvent = null;
    renderInstall();
  });
  $('scale-pick').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-scale]');
    if (!chip) return;
    setPref('libreria.scale', chip.dataset.scale);
    renderSettings();
    renderList();
  });
  $('me-pick').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-me]');
    if (!chip) return;
    setPref('libreria.me', chip.classList.contains('on') ? '' : chip.dataset.me);
    renderSettings();
    renderList();
  });
  // Ruotando il telefono o cambiando la finestra cambia il numero di copertine per mensola.
  let lastCols = 0, resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { const c = gridCols(); if (c !== lastCols) { lastCols = c; if ($('list').classList.contains('home')) renderList(); } }, 150);
  });
  $('covers-sharpen').addEventListener('click', sharpenCovers);
  $('place-new').addEventListener('keydown', (e) => { if (e.key === 'Enter') addSettingsPlace(); });
  $('list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-hsort]');
    if (!btn) return;
    const m = btn.dataset.hsort;
    homeSplit = m && m !== homeSplit ? m : ''; // un secondo tocco sulla stessa scelta torna a tutti insieme
    setPref('libreria.homeSplit', homeSplit);
    if (homeSplit) { shelfSort = homeSplit; setPref('libreria.shelfSort', shelfSort); }
    renderList();
  });
  $('shelf-sort').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sort]');
    if (!btn) return;
    shelfSort = btn.dataset.sort;
    setPref('libreria.shelfSort', shelfSort);
    renderList();
  });
  applyTheme('night'); // il tema Giorno è stato tolto: resta solo Sera
  refreshColors();
  // In modalità selezione un tocco sceglie o toglie il libro, invece di aprirlo.
  $('list').addEventListener('click', (e) => {
    const more = e.target.closest('[data-more]');
    if (more) { e.stopImmediatePropagation(); filterGenre = more.dataset.more; renderList(); window.scrollTo(0, 0); return; }
    const pick = e.target.closest('[data-pick]');
    if (pick) { e.stopImmediatePropagation(); openPick(); return; }
    if (!selecting) return;
    const el = e.target.closest('[data-id]');
    e.stopImmediatePropagation();
    if (!el) return;
    if (selected.has(el.dataset.id)) selected.delete(el.dataset.id); else selected.add(el.dataset.id);
    document.querySelectorAll(`#list [data-id="${CSS.escape(el.dataset.id)}"]`).forEach((n) => n.classList.toggle('sel', selected.has(el.dataset.id)));
    renderSelectBar();
  }, true);
  $('btn-select').addEventListener('click', () => setSelecting(!selecting));
  $('todo-box').addEventListener('click', (e) => {
    if (e.target.closest('#todo-series-fix')) {
      const sugg = seriesSuggestions();
      for (const b of state.books) {
        const s = sugg.get(b.id);
        if (!s) continue;
        b.series = b.series || s.series;
        if (!b.seriesNum && s.num) b.seriesNum = String(s.num);
        b.updatedAt = Date.now();
      }
      saveState();
      renderTodo();
      renderList();
      return toast('Serie completate: ' + sugg.size + (sugg.size === 1 ? ' libro.' : ' libri.'));
    }
    const row = e.target.closest('[data-todo]');
    if (!row) return;
    hide('settings');
    viewMode = 'library';
    filterGenre = 'todo:' + row.dataset.todo;
    renderList();
    window.scrollTo(0, 0);
  });
  $('pick-again').addEventListener('click', () => openPick(true));
  $('pick-close').addEventListener('click', () => hide('pick'));
  $('pick').addEventListener('click', (e) => { if (e.target === $('pick')) hide('pick'); });
  $('pick-lens').addEventListener('click', (e) => { const c = e.target.closest('[data-len]'); if (!c) return; pickLen = c.dataset.len; openPick(true); });
  $('pick-plot').addEventListener('click', (e) => { if (e.target.closest('[data-pick-more]')) { pickPlotOpen = true; const b = state.books.find((x) => x.id === pickId); if (b) renderPickPlot(b); } });
  $('pick-open').addEventListener('click', () => { const b = state.books.find((x) => x.id === pickId); hide('pick'); if (b) openView(b); });
  $('pick-start').addEventListener('click', () => {
    const b = state.books.find((x) => x.id === pickId);
    if (!b) return;
    setStatus(b, 'reading'); b.updatedAt = Date.now(); saveState(); hide('pick'); renderList();
    toast('«' + b.title + '» è sul comodino. Buona lettura!');
  });
  $('select-cancel').addEventListener('click', () => setSelecting(false));
  $('select-all').addEventListener('click', () => { for (const id of visibleIds) selected.add(id); renderList(); renderSelectBar(); });
  $('select-edit').addEventListener('click', () => { renderBulk(); show('bulk'); });
  $('bulk-close').addEventListener('click', () => { hide('bulk'); setSelecting(false); });
  $('bulk-back').addEventListener('click', () => hide('bulk')); // si torna alla scelta dei libri, ancora selezionati
  $('bulk-owners').addEventListener('click', (e) => {
    const c = e.target.closest('[data-owner]'); if (!c) return;
    const o = c.dataset.owner, off = c.classList.contains('on');
    bulkApply((b) => { const s = new Set(ownersOf(b)); if (off) s.delete(o); else s.add(o); b.owners = state.owners.filter((x) => s.has(x)); delete b.owner; });
  });
  $('bulk-places').addEventListener('click', (e) => {
    const c = e.target.closest('[data-place]'); if (!c) return;
    const p = c.classList.contains('on') ? '' : c.dataset.place;
    bulkApply((b) => { b.shelf = p; if (!p) b.shelfRow = ''; });
  });
  $('bulk-status').addEventListener('click', (e) => {
    const c = e.target.closest('[data-status]'); if (!c) return;
    const s = c.classList.contains('on') ? '' : c.dataset.status;
    bulkApply((b) => setStatus(b, s, { bulk: true }));
  });
  $('bulk-genres').addEventListener('click', (e) => {
    const c = e.target.closest('[data-genre]'); if (!c) return;
    const g = c.dataset.genre, off = c.classList.contains('on');
    bulkApply((b) => { const s = new Set(b.genres || []); if (off) s.delete(g); else s.add(g); b.genres = state.genres.filter((x) => s.has(x)); });
  });
  $('bulk-theme-go').addEventListener('click', () => { const t = $('bulk-theme').value.trim(); bulkApply((b) => { b.theme = t; }); toast(t ? 'Tema «' + t + '» assegnato.' : 'Tema tolto.'); });
  $('bulk-series-go').addEventListener('click', () => {
    const s = $('bulk-series').value.trim();
    bulkApply((b) => { b.series = s; if (s && !b.seriesNum && seriesNumOf(b)) b.seriesNum = String(seriesNumOf(b)); if (!s) b.seriesNum = ''; });
    toast(s ? 'Serie «' + s + '» assegnata: il numero è preso dal sottotitolo dove c\'è.' : 'Serie tolta.');
  });
  $('bulk-delete').addEventListener('click', () => {
    const n = selected.size;
    if (!n || !window.confirm('Eliminare ' + (n === 1 ? '1 libro' : n + ' libri') + '? Non si può annullare.')) return;
    if (typeof fotoDrop === 'function') for (const b of state.books) if (selected.has(b.id)) fotoDrop(b.id, imagesOf(b));
    state.books = state.books.filter((b) => !selected.has(b.id));
    saveState();
    hide('bulk');
    setSelecting(false);
    toast(n === 1 ? '1 libro eliminato.' : n + ' libri eliminati.');
  });

  $('list').addEventListener('click', (e) => {
    if (press.fired) { press.fired = false; return; }
    const row = e.target.closest('[data-id]');
    const book = row && state.books.find((b) => b.id === row.dataset.id);
    closePeek();
    if (book) openView(book);
  });
  $('btn-back').addEventListener('click', () => {
    const from = backTo;
    backTo = null;
    if (!from) return;
    viewMode = from.viewMode; filterGenre = from.filterGenre; filterList = from.filterList;
    renderList();
    if (from.reopen === 'year') { renderYear(); show('year'); return; }
    const book = state.books.find((b) => b.id === from.id);
    if (book) openView(book);
  });

  // Anteprima rapida. Telefono: tenere premuto. PC: fermare il puntatore sulla copertina.
  const press = { timer: null, fired: false, x: 0, y: 0 };
  const cancelPress = () => { clearTimeout(press.timer); press.timer = null; };
  $('list').addEventListener('pointerdown', (e) => {
    const el = e.target.closest('[data-id]');
    if (!el || e.pointerType === 'mouse') return;
    press.fired = false; press.x = e.clientX; press.y = e.clientY;
    cancelPress();
    press.timer = setTimeout(() => {
      press.fired = true;
      if (navigator.vibrate) navigator.vibrate(20);
      openPeek(el.dataset.id);
    }, 480);
  });
  $('list').addEventListener('pointermove', (e) => { if (press.timer && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) cancelPress(); });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) $('list').addEventListener(type, cancelPress);
  $('list').addEventListener('touchstart', (e) => { if (e.touches.length > 1) cancelPress(); }, { passive: true });
  $('list').addEventListener('contextmenu', (e) => { if (e.target.closest('[data-id]')) e.preventDefault(); });
  for (const id of ['list', 'peek']) $(id).addEventListener('selectstart', (e) => e.preventDefault());
  $('peek').addEventListener('contextmenu', (e) => e.preventDefault());
  let hoverTimer = null;
  $('list').addEventListener('mouseover', (e) => {
    const el = e.target.closest('[data-id]');
    clearTimeout(hoverTimer);
    if (!el || !window.matchMedia('(hover: hover)').matches) return;
    hoverTimer = setTimeout(() => openPeek(el.dataset.id, el), 450);
  });
  $('list').addEventListener('mouseout', (e) => {
    if (e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('[data-id]') === e.target.closest('[data-id]')) return;
    clearTimeout(hoverTimer);
    if ($('peek').classList.contains('float')) closePeek();
  });
  $('peek').addEventListener('click', (e) => {
    const id = peekId;
    const open = e.target.closest('#peek-open');
    if (!open && e.target.closest('.peek-card')) return;
    closePeek();
    const book = open && state.books.find((b) => b.id === id);
    if (book) openView(book);
  });
  // Il gesto è nascosto: lo si dice una volta sola.
  if (state.books.length && pref('libreria.hintPeek', '') !== '1' && !window.matchMedia('(hover: hover)').matches) {
    setPref('libreria.hintPeek', '1');
    setTimeout(() => toast('Tieni premuto su una copertina per vedere un\'anteprima.'), 900);
  }

  // Scanner
  $('btn-scan').addEventListener('click', () => { stickyStatus = ''; openScanner(); });
  $('scan-close').addEventListener('click', () => { edOf = null; closeScanner(); });
  $('scan-mode-add').addEventListener('click', () => setScanMode('add'));
  $('scan-mode-check').addEventListener('click', () => setScanMode('check'));
  $('scan-mode-batch').addEventListener('click', () => { setScanMode('batch'); beep(); });
  $('scan-batch-done').addEventListener('click', openBatch);
  $('batch-close').addEventListener('click', closeBatch);
  $('batch-more').addEventListener('click', () => { hide('batch'); openScanner('batch'); });
  $('batch-retry').addEventListener('click', () => {
    for (const it of batch.items) if (it.state === 'failed') it.state = 'wait';
    renderBatch();
    runBatch();
  });
  $('batch-apply').addEventListener('click', (e) => {
    const k = e.target.closest('[data-assign]');
    if (k) openAssign([{ kind: k.dataset.assign, items: batchEligible().map(([it]) => it) }], false);
  });
  $('assign-skip').addEventListener('click', () => assignNext(false));
  $('assign-ok').addEventListener('click', () => assignNext(true));
  const newPlace = () => {
    const p = addPlace($('assign-new').value);
    if (!p) return;
    asg.adding = false; asg.brush = [p]; asg.usedLast = false;
    if (!asg.each) for (const it of asg.items) asg.val.set(it, [p]);
    renderAssign();
  };
  $('assign-body').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'assign-new') { e.preventDefault(); newPlace(); } });
  $('assign-body').addEventListener('click', (e) => {
    const m = e.target.closest('[data-each]');
    if (m) {
      const each = Boolean(m.dataset.each);
      if (each === asg.each) return;
      asg.each = each;
      if (!each) for (const it of asg.items) asg.val.set(it, [...asg.brush]); // di nuovo tutti uguali
      return renderAssign();
    }
    if (e.target.closest('[data-new-place]')) { asg.adding = !asg.adding; renderAssign(); if (asg.adding) $('assign-new').focus(); return; }
    if (e.target.closest('[data-add-place]')) return newPlace();
    const c = e.target.closest('[data-val]');
    if (c) {
      const vals = ASSIGN[asg.kind].values(), v = c.dataset.val === 'all' ? [...vals] : [vals[Number(c.dataset.val)]];
      const on = String(asg.brush) === String(v);
      if (asg.each) asg.brush = v;
      else if (asg.kind === 'owners' && !asg.usedLast) asg.brush = vals.filter((x) => (x === v[0] ? !asg.brush.includes(x) : asg.brush.includes(x)));
      else asg.brush = on ? [] : v;
      asg.usedLast = false;
      if (!asg.each) for (const it of asg.items) asg.val.set(it, [...asg.brush]);
      return renderAssign();
    }
    const t = e.target.closest('[data-as]');
    if (t && asg.each) {
      if (!asg.brush.length) return toast(asg.kind === 'owners' ? 'Prima scegli un nome in alto.' : 'Prima scegli un mobile in alto.');
      const it = asg.items[Number(t.dataset.as)];
      asg.val.set(it, String(asg.val.get(it)) === String(asg.brush) ? [] : [...asg.brush]);
      const box = $('assign-body').parentNode, y = box.scrollTop;
      renderAssign();
      box.scrollTop = y;
    }
  });
  $('batch-status').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-status]');
    if (!btn) return;
    const s = btn.classList.contains('on') ? '' : btn.dataset.status;
    batchApply((b) => setStatus(b, s, { bulk: true }));
  });
  $('batch-own').addEventListener('click', (e) => { const o = e.target.closest('[data-own]'); if (o) chooseBatchOwn(o.dataset.ownId, o.dataset.own); });
  $('ed-body').addEventListener('click', (e) => { const o = e.target.closest('[data-own]'); if (o) chooseOwn(o.dataset.own); });
  $('batch-twins').addEventListener('click', (e) => {
    const k = e.target.closest('[data-twin-keep]'), d = e.target.closest('[data-twin-drop]');
    if (!k && !d) return;
    const id = k ? k.dataset.twinKeep : d.dataset.twinDrop, it = batch.items.find((x) => x.id === id), b = state.books.find((x) => x.id === id);
    if (it) it.twin = '';
    if (b) {
      if (k) { delete b.forse; b.updatedAt = Date.now(); }
      else { state.books = state.books.filter((x) => x !== b); if (it) it.id = ''; }
      saveState();
    }
    renderBatch(); renderList();
    toast(k ? 'Tenuta come altra edizione.' : 'Tolto: resta quello che avevate.');
  });
  $('ed-new').addEventListener('click', () => { const f = edAsk && edAsk.onNew; hide('ed-dialog'); if (f) f(); });
  $('ed-open').addEventListener('click', () => { const b = edAsk && (edAsk.same || edAsk.own); hide('ed-dialog'); if (b) openView(b); });
  $('ed-cancel').addEventListener('click', () => { edOf = null; hide('ed-dialog'); });
  $('ed-dialog').addEventListener('input', (e) => { if (e.target.id === 'ed-q') renderLinkList(); });
  $('ed-list').addEventListener('click', (e) => {
    const r = e.target.closest('[data-link]'), x = r && state.books.find((y) => y.id === r.dataset.link);
    if (!x) return;
    linkEditions(edAsk.link, x); saveState(); hide('ed-dialog'); renderView(edAsk.link); renderList();
    toast('Collegati: ora si trovano a vicenda.');
  });
  $('batch-list').addEventListener('click', async (e) => {
    const turn = e.target.closest('[data-turn]');
    if (turn) {
      const t = state.books.find((x) => x.id === turn.dataset.turn), cover = t && t.cover;
      if (!canRotate(cover) || turn.disabled) return;
      turn.disabled = true;
      try {
        const turned = await rotateCover(cover);
        if (t.cover === cover) { t.cover = turned; t.updatedAt = Date.now(); saveState(); refreshColors(); }
      } catch (err) { toast('Non riesco a girare questa foto.'); }
      renderBatch(); renderList();
      return;
    }
    const row = e.target.closest('[data-id]');
    const b = row && state.books.find((x) => x.id === row.dataset.id);
    if (b && b.barcode && !b.title) return openBook(b, { banner: 'Il codice ' + b.barcode + ' non è un ISBN (volume da edicola o libro vecchio). Scrivi titolo e autore. Se trovi l\'ISBN stampato all\'interno, scrivilo in fondo alla scheda e tocca «Completa i campi vuoti dai cataloghi».' });
    if (b) openBook(b);
  });
  $('scan-again').addEventListener('click', () => setScanMode('check'));
  $('scan-open').addEventListener('click', () => { const b = scan.found; closeScanner(); if (b) openView(b); });
  $('scan-wish').addEventListener('click', async () => {
    const isbn = scan.isbn, code = scan.code, draft = scan.coverDraft;
    scan.coverDraft = null;
    closeScanner();
    viewMode = 'wish';
    renderList();
    if (draft && !isbn) return openBook({ ...draft, genres: [] }, { banner: 'Riconosciuto dalla foto della copertina: scegli la lista e salva.' });
    if (!isbn) return openManualForCode(code);
    toast('Cerco il libro…');
    await handleIsbn(isbn);
  });
  $('scan-torch').addEventListener('click', toggleTorch);
  $('scan-type').addEventListener('click', () => { closeScanner(); openManual(); });
  $('scan-print').addEventListener('click', () => { if (scan.paused) return; const c = grabFrame(); if (c) { if (navigator.vibrate) navigator.vibrate(40); readPrinted(c); } else $('scan-photo').click(); });
  $('scan-zoom').addEventListener('click', toggleZoom);
  $('scan-photo').addEventListener('change', (e) => { if (e.target.files[0]) scanFromPhoto(e.target.files[0]); e.target.value = ''; });
  $('scan-cover').addEventListener('click', coverTap);
  $('scan-back').addEventListener('click', () => { batch.needCover = null; setCover(false); setScanStatus(scanHint()); });
  $('scan-redo').addEventListener('click', redoShot);
  $('scan-cover-file').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try { await coverFromScanner(await fileToCanvas(f)); } catch (err) { setScanStatus('Foto non leggibile, riprova.'); }
  });
  $('book-cover-ai').addEventListener('click', () => $('f-cover-file').click());

  // Aggiunta a mano
  $('btn-manual').addEventListener('click', openManual);
  $('manual-close').addEventListener('click', () => hide('manual'));
  $('manual-form').addEventListener('submit', (e) => { e.preventDefault(); manualSearch($('manual-q').value); });
  $('manual-results').addEventListener('click', (e) => {
    const row = e.target.closest('.book');
    if (row) pickManualResult(Number(row.dataset.result));
  });
  $('manual-empty').addEventListener('click', () => {
    hide('manual');
    if (pendingBarcode) { const code = pendingBarcode; pendingBarcode = ''; return openBook({ title: $('manual-q').value.trim(), genres: [], barcode: code }); }
    openBook(viewMode === 'lib' ? { title: $('manual-q').value.trim(), genres: [], list: '', biblioteca: true } : { title: $('manual-q').value.trim(), genres: [] }); });
  $('manual-q').addEventListener('input', () => {
    clearTimeout(manualTimer);
    const text = $('manual-q').value.trim();
    if (text.length < 3) return;
    manualTimer = setTimeout(() => manualSearch(text, true), 450);
  });

  // Scheda libro
  $('book-form').addEventListener('submit', (e) => e.preventDefault());
  $('book-form').addEventListener('input', (e) => {
    markMissing();
    if (e.target.id === 'f-isbn' || e.target.id === 'f-title' || e.target.id === 'f-authors') renderStores();
  });
  $('book-close').addEventListener('click', closeBookForm);
  $('book-save').addEventListener('click', () => {
    if (saveBook()) hide('book');
  });
  $('book-bought').addEventListener('click', () => {
    current.list = '';
    current.media.add('paper');
    if (!$('f-boughtAt').value) $('f-boughtAt').value = today();
    if (saveBook()) hide('book');
  });
  $('f-owners').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    if (chip.hasAttribute('data-owner-new')) { $('f-owner-row').hidden = false; $('f-owner-new').focus(); return; }
    const o = chip.dataset.owner;
    if (current.owners.has(o)) current.owners.delete(o); else current.owners.add(o);
    renderFormOwners();
  });
  const addFormOwner = () => {
    const name = $('f-owner-new').value.trim().replace(/\s+/g, ' ');
    if (!name) return;
    const existing = state.owners.find((o) => o.toLowerCase() === name.toLowerCase());
    if (!existing) { state.owners.push(name); saveState(); }
    current.owners.add(existing || name);
    $('f-owner-new').value = '';
    $('f-owner-row').hidden = true;
    renderFormOwners();
  };
  $('f-owner-add').addEventListener('click', addFormOwner);
  $('f-owner-new').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addFormOwner(); } });
  $('f-voters').addEventListener('click', (e) => {
    const t = e.target.closest('[data-voter]');
    if (!t) return;
    current.votes[current.voter] = current.rating || 0;
    current.voter = t.dataset.voter;
    current.rating = current.votes[current.voter] || 0;
    renderFormRating();
  });
  $('review-voters').addEventListener('click', (e) => {
    const t = e.target.closest('[data-voter]');
    if (!t) return;
    reviewVotes[reviewVoter] = reviewStars; reviewVoter = t.dataset.voter; reviewStars = reviewVotes[reviewVoter] || 0;
    renderReviewStars();
  });
  $('view-body').addEventListener('click', (e) => { const t = e.target.closest('[data-ed]'), x = t && state.books.find((y) => y.id === t.dataset.ed); if (x) openView(x); });
  $('view-body').addEventListener('click', (e) => {
    const t = e.target.closest('[data-vote-is]'), b = t && state.books.find((x) => x.id === viewId);
    if (!b) return;
    const v = voteOf(b, ''), { '': none, ...rest } = b.voti;
    b.voti = { ...rest, '': { v: 0, at: Date.now() } };
    setVote(b, t.dataset.voteIs, v);
    b.updatedAt = Date.now();
    saveState(); renderView(b); renderList();
    toast('Il voto ora è di ' + t.dataset.voteIs + '.');
  });
  bindStars($('f-rating'), () => current.rating, (v) => { current.rating = v; renderFormRating(); });
  $('f-loan-back').addEventListener('click', () => {
    $('f-loanTo').value = '';
    $('f-loanDate').value = '';
    if (saveBook()) hide('book');
  });
  $('f-media').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-media]');
    if (!chip) return;
    const k = chip.dataset.media;
    // Almeno un supporto resta sempre acceso.
    if (current.media.has(k)) { if (current.media.size > 1 || current.list) current.media.delete(k); } else current.media.add(k);
    renderFormLists();
  });
  $('f-lists').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    if (chip.hasAttribute('data-lib')) {
      current.lib = true; current.list = '';
      if (!$('f-presoIl').value) $('f-presoIl').value = today();
      if (!$('f-scadenza').value) $('f-scadenza').value = addDays($('f-presoIl').value, LIB_DAYS);
      renderFormLists(); return;
    }
    if (current.lib) { current.lib = false; if (!chip.dataset.list) current.media.add('paper'); }
    const was = current.list;
    current.list = chip.dataset.list;
    if (current.list) current.media.delete('paper'); else if (was) current.media.add('paper');
    renderFormLists();
    renderFormStatus();
  });
  const addFormList = () => {
    const l = addWishlist($('f-list-new').value);
    if (!l) return;
    current.list = l;
    $('f-list-new').value = '';
    renderFormLists();
  };
  $('f-list-add').addEventListener('click', addFormList);
  $('f-list-new').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addFormList(); } });
  $('book-save-next').addEventListener('click', () => { const s = current.status; if (saveBook(true)) { stickyStatus = s; hide('book'); openScanner(); } });
  $('ratequeue-close').addEventListener('click', () => { clearTimeout(rq.timer); hide('ratequeue'); renderList(); });
  $('rq-body').addEventListener('input', (e) => {
    if (!e.target.classList.contains('rate-range')) return;
    clearTimeout(rq.timer);
    rq.v = Math.round(Number(e.target.value) * 10) / 20;
    paintRate($('rq-stars'), rq.v);
  });
  $('rq-body').addEventListener('change', (e) => {
    if (!e.target.classList.contains('rate-range') || !rq.v) return;
    if (navigator.vibrate) navigator.vibrate(8);
    rateQueueSave(rq.v);
    rq.timer = setTimeout(() => { rq.i++; renderRateQueue(); }, 700);
  });
  $('rq-body').addEventListener('click', (e) => { const t = e.target.closest('[data-voter]'); if (t) { rq.who = t.dataset.voter; renderRateQueue(); } });
  $('rq-body').addEventListener('click', (e) => { if (e.target.closest('.rate-clear')) { clearTimeout(rq.timer); rq.v = 0; rateQueueSave(0); paintRate($('rq-stars'), 0); } });
  $('rq-skip').addEventListener('click', () => { rq.i++; renderRateQueue(); });
  $('rq-back').addEventListener('click', () => { if (rq.i > 0) { rq.i--; renderRateQueue(); } });
  $('f-pubblicato').addEventListener('change', () => {
    $('f-pubblicatoIl-row').hidden = !$('f-pubblicato').checked;
    if ($('f-pubblicato').checked && !$('f-pubblicatoIl').value) $('f-pubblicatoIl').value = today();
  });
  $('f-past').addEventListener('click', () => {
    const y = prompt('In che anno l\'hai letto? Lascia vuoto se non te lo ricordi.', '');
    if (y === null) return;
    current.pastRead = true;
    current.status = 'read';
    $('f-readAt').value = y.trim();
    renderFormStatus();
  });
  $('list').addEventListener('click', (e) => { if (e.target.closest('[data-rate-queue]')) { e.stopImmediatePropagation(); openRateQueue(); } }, true);
  $('f-status').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-status]');
    if (!btn) return;
    current.status = current.status === btn.dataset.status ? '' : btn.dataset.status;
    current.pastRead = false;
    renderFormStatus();
  });
  bindStars($('review-stars'), () => reviewStars, (v) => { reviewStars = v; renderReviewStars(); });
  $('review-save').addEventListener('click', saveReview);
  $('review-later').addEventListener('click', () => { hide('review'); if (reviewLater) reviewLater(); reviewLater = null; });
  $('review').addEventListener('click', (e) => { if (e.target === $('review')) hide('review'); });
  $('book-refill').addEventListener('click', refillFromCatalogs);
  $('book-delete').addEventListener('click', () => {
    const b = current.book;
    const i = state.books.findIndex((x) => x.id === b.id);
    if (i < 0) return;
    const removed = state.books.splice(i, 1)[0];
    if (typeof fotoDrop === 'function') fotoDrop(removed.id, imagesOf(removed));
    saveState();
    renderList();
    hide('book');
    hide('view');
    toast('«' + (removed.title || 'Libro') + '» eliminato.', 'Annulla', () => {
      state.books.splice(i, 0, removed);
      saveState();
      renderList();
    });
  });
  $('f-genres').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    if (chip.hasAttribute('data-genre-more')) { current.genresOpen = !current.genresOpen; renderFormGenres(); return; }
    const g = chip.dataset.genre;
    if (current.selected.has(g)) current.selected.delete(g); else current.selected.add(g);
    $('f-genre-note').textContent = '';
    renderFormGenres();
    markMissing();
  });
  const addFormGenre = () => {
    const g = addGenre($('f-genre-new').value);
    if (!g) return;
    current.selected.add(g);
    $('f-genre-new').value = '';
    renderFormGenres();
    markMissing();
  };
  $('f-genre-add').addEventListener('click', addFormGenre);
  $('f-genre-new').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addFormGenre(); } });
  $('f-cover-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (!canCoverAI()) {
      try { current.book.cover = await fileToThumb(file); renderFormCover(); } catch (err) { toast('Foto non leggibile, riprova.'); }
      return;
    }
    // Il Bibliotecario ritaglia la copertina e, se la scheda è vuota, la riconosce e compila i campi.
    const empty = !$('f-title').value.trim();
    toast(empty ? '✨ Il Bibliotecario riconosce il libro…' : '✨ Ritaglio la copertina…');
    let canvas;
    try { canvas = await fileToCanvas(file); } catch (err) { return toast('Foto non leggibile, riprova.'); }
    try {
      const { libro, cover } = await coverAI(canvas, false);
      current.book.cover = cover;
      if (empty) {
        const d = await enrichFromCatalogs(bookFromCover(libro));
        for (const k of ['title', 'subtitle', 'authors', 'publisher', 'year', 'pages', 'isbn', 'series', 'seriesNum', 'plot']) {
          if (!d[k] || $('f-' + k).value.trim()) continue;
          if (k === 'isbn' && state.books.some((b) => b.isbn === d.isbn && b.id !== current.book.id)) continue;
          $('f-' + k).value = d[k];
        }
        if (d.lang && !current.book.lang) current.book.lang = d.lang;
        if (!current.selected.size) { const g = suggestGenres(d._subjects, d.authors, d.plot).genres; g.forEach((x) => current.selected.add(x)); renderFormGenres(); }
        markMissing();
        toast('Libro riconosciuto: controlla i dati.');
      } else toast('Copertina ritagliata.');
      renderFormCover();
    } catch (err) {
      try { current.book.cover = await fileToThumb(file); renderFormCover(); } catch (e2) { /* niente */ }
      toast('Il Bibliotecario non ha risposto: ho messo la foto intera.');
    }
  });
  $('f-cover-rotate').addEventListener('click', async () => {
    const cur = current, cover = cur.book.cover, btn = $('f-cover-rotate');
    if (!canRotate(cover) || btn.disabled) return;
    btn.disabled = true;
    try {
      const turned = await rotateCover(cover);
      if (current === cur && cur.book.cover === cover) { cur.book.cover = turned; renderFormCover(); }
    } catch (e) { toast('Non riesco a girare questa foto.'); }
    btn.disabled = false;
  });
  $('f-cover-remove').addEventListener('click', () => { current.book.cover = ''; renderFormCover(); });

  // Impostazioni
  $('btn-settings').addEventListener('click', () => { renderSettings(); show('settings'); });
  $('btn-year').addEventListener('click', () => { yearWho = null; yearSel = new Date().getFullYear(); renderYear(); show('year'); $('year-body').scrollTop = 0; });
  $('year-close').addEventListener('click', () => hide('year'));
  $('year-body').addEventListener('click', (e) => {
    const w = e.target.closest('[data-who]'); if (w) { yearWho = w.dataset.who; renderYear(); return; }
    const y = e.target.closest('[data-year]'); if (y) { yearSel = Number(y.dataset.year); renderYear(); return; }
    const c = e.target.closest('[data-id]'); if (c) { const b = state.books.find((x) => x.id === c.dataset.id); if (b) openView(b); return; }
    const au = e.target.closest('[data-author]');
    if (au) {
      backTo = { viewMode, filterGenre, filterList, reopen: 'year' };
      hide('year'); viewMode = 'library'; $('search').value = '';
      filterGenre = 'author:' + au.dataset.author; groupBy = '';
      renderList(); window.scrollTo(0, 0);
      return;
    }
    if (e.target.closest('[data-undated]')) {
      backTo = { viewMode, filterGenre, filterList, reopen: 'year' };
      hide('year'); viewMode = 'library';
      filterGenre = 'status:read' + (yearWho ? '|owner:' + yearWho : '');
      if (viewKind === 'shelf') viewKind = 'list';
      renderList(); window.scrollTo(0, 0);
      toast('Apri un libro e scrivi l\'anno in «Letto nel».');
      return;
    }
    if (e.target.closest('#goal-save')) {
      const raw = $('goal-n').value.trim();
      if (!raw || !(Number(raw) >= 0)) {
        $('goal-n').classList.remove('need'); void $('goal-n').offsetWidth; $('goal-n').classList.add('need');
        $('goal-n').focus();
        return toast('Scrivi prima quanti libri, poi tocca il pulsante.');
      }
      const v = Math.max(0, Math.min(999, Math.round(Number(raw))));
      state.goals = { ...(state.goals || {}), [goalKey(yearWho, yearSel)]: { n: v, at: Date.now() } };
      saveState(); renderYear();
      toast(v ? 'Obiettivo ' + yearSel + ': ' + v + ' libri.' : 'Obiettivo tolto.');
    }
  });
  $('settings-close').addEventListener('click', () => hide('settings'));
  $('backup-download').addEventListener('click', downloadBackup);
  $('export-csv').addEventListener('click', exportCsv);
  $('import-file').addEventListener('change', (e) => { if (e.target.files[0]) importFile(e.target.files[0]); e.target.value = ''; });
  $('import-paste-go').addEventListener('click', () => { const t = $('import-paste').value.trim(); if (!t) return toast('Incolla prima l\'elenco.'); openImport(parsePasted(t)); });
  $('import-close').addEventListener('click', () => hide('import'));
  $('sugg').addEventListener('click', (e) => { if (e.target.closest('[data-prices]') && suggOpen) { comparePrices(suggOpen); } }, true);
  $('sugg').addEventListener('click', (e) => {
    if (!suggOpen) return;
    if (e.target.closest('[data-price-fix]')) applyFoundPrice(suggOpen);
    else if (e.target.closest('[data-price-keep]')) keepMyPrice(suggOpen);
  }, true);
  $('view-body').addEventListener('click', (e) => {
    const b = state.books.find((x) => x.id === viewId);
    if (!b) return;
    if (e.target.closest('[data-price-fix]')) applyFoundPrice(b);
    else if (e.target.closest('[data-price-keep]')) keepMyPrice(b);
    else if (e.target.closest('[data-prices]')) comparePrices(b);
  });
  $('sugg').addEventListener('click', (e) => {
    if (e.target === $('sugg') || e.target.closest('[data-sugg-close]')) { hide('sugg'); return; }
    if (e.target.closest('[data-sugg-wish]')) { addSuggToWish(suggOpen); return; }
    if (e.target.closest('[data-sugg-more]')) { suggOpen.plotOpen = true; renderSugg(); return; }
    const au = e.target.closest('[data-sugg-author]');
    if (au) {
      hide('sugg');
      if (!$('find').hidden) { openFind(au.dataset.suggAuthor); return; } // dalla ricerca: tutti i libri di quell'autore
      backTo = { viewMode, filterGenre, filterList };
      viewMode = 'library'; filterGenre = 'author:' + au.dataset.suggAuthor; $('search').value = '';
      renderList(); window.scrollTo(0, 0);
    }
  });
  $('import-go').addEventListener('click', () => { $('import-paste').value = ''; runImport(); });
  $('import-complete').addEventListener('change', (e) => { importOpts.complete = e.target.checked; });
  $('import-list').addEventListener('change', (e) => { importOpts.list = e.target.value; });
  $('import').addEventListener('click', (e) => {
    const o = e.target.closest('[data-owner]'); if (o) { const v = o.dataset.owner; importOpts.owners = importOpts.owners.includes(v) ? importOpts.owners.filter((x) => x !== v) : [...importOpts.owners, v]; renderImport(); return; }
    const m = e.target.closest('[data-media]'); if (m) { importOpts.media = m.dataset.media; renderImport(); return; }
    const t = e.target.closest('[data-toread]'); if (t) { importOpts.toread = t.dataset.toread; renderImport(); }
  });
  $('backup-file').addEventListener('change', (e) => { if (e.target.files[0]) restoreBackup(e.target.files[0]); e.target.value = ''; });
  $('gkey-save').addEventListener('click', async () => {
    const key = $('gkey').value.trim();
    try { if (key) localStorage.setItem(GKEY, key); else localStorage.removeItem(GKEY); } catch (e) { return toast('Non riesco a salvare la chiave su questo telefono.'); }
    if (typeof scheduleSync === 'function') scheduleSync(500); // la chiave arriva anche sugli altri telefoni
    if (!key) return toast('Chiave rimossa.');
    toast('Provo la chiave…');
    try {
      const found = await lookupGoogle('9788806219352');
      toast(found ? 'Chiave funzionante: Google Books risponde.' : 'La chiave è accettata, ma il libro di prova non è stato trovato.');
    } catch (e) {
      toast('Google Books rifiuta questa chiave: controlla di averla copiata tutta e le restrizioni.');
    }
  });
  $('wish-list').addEventListener('change', (e) => {
    if (e.target.dataset.wishIndex !== undefined) renameWishlist(Number(e.target.dataset.wishIndex), e.target.value);
  });
  $('wish-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-wish-del]');
    if (btn) deleteWishlist(Number(btn.dataset.wishDel));
  });
  const addSettingsList = () => { if (addWishlist($('wish-new').value)) { $('wish-new').value = ''; renderSettings(); renderList(); } };
  $('wish-add').addEventListener('click', addSettingsList);
  $('wish-new').addEventListener('keydown', (e) => { if (e.key === 'Enter') addSettingsList(); });
  $('genre-list').addEventListener('change', (e) => {
    if (e.target.dataset.genreIndex !== undefined) renameGenre(Number(e.target.dataset.genreIndex), e.target.value);
  });
  $('genre-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-genre-del]');
    if (btn) deleteGenre(Number(btn.dataset.genreDel));
  });
  const addSettingsGenre = () => { if (addGenre($('genre-new').value)) { $('genre-new').value = ''; renderSettings(); } };
  $('genre-add').addEventListener('click', addSettingsGenre);
  $('genre-new').addEventListener('keydown', (e) => { if (e.key === 'Enter') addSettingsGenre(); });

  // Se l'app va in secondo piano, la fotocamera si spegne.
  document.addEventListener('visibilitychange', () => { if (document.hidden && scan.stream) closeScanner(); });
  followLink();
}

function openManualForCode(code) {
  if (canCoverAI()) {
    // Codice da edicola o interno: si parte dalla foto della copertina, con il codice già nella scheda.
    openBook({ barcode: code, genres: [] }, { banner: (viewMode === 'lib' ? 'Questa è l\'etichetta della biblioteca (' + code + '), non il codice del libro' : 'Il codice ' + code + ' non è un ISBN (volume da edicola o libro vecchio)') + '. Fotografa la copertina: il Bibliotecario riconosce il libro e compila la scheda.', offerPhoto: true });
    return;
  }
  openManual();
  pendingBarcode = code;
  $('manual-title').textContent = 'Libro senza ISBN';
  $('manual-status').textContent = 'Il codice ' + code + ' non è un ISBN: di solito è un volume uscito in edicola o un libro vecchio. Scrivi titolo e autore e scegli il risultato più simile. Il codice resta nella scheda, così la prossima volta lo riconosco.';
}

function openManual() {
  pendingBarcode = '';
  $('manual-q').value = '';
  $('manual-results').innerHTML = '';
  $('manual-status').textContent = viewMode === 'lib' ? 'Scrivi il titolo del libro preso in biblioteca: i risultati arrivano mentre scrivi.' : 'Scrivi le prime lettere del titolo o dell\'autore: i risultati arrivano mentre scrivi.';
  $('manual-title').textContent = viewMode === 'lib' ? 'Libro della biblioteca' : 'Aggiungi a mano';
  manualSeq++;
  show('manual');
  $('manual-q').focus();
}

/* Aggiornamento automatico. version.json dice qual è l'ultima versione pubblicata.
   All'apertura (e quando si torna all'app) se ce n'è una più nuova:
   - se non c'è niente di aperto, la pagina si ricarica da sola sulla versione nuova;
   - se si sta compilando una scheda, compare un avviso e si aggiorna quando si vuole.
   I libri stanno nella memoria del telefono: ricaricare non li tocca. */
async function checkUpdate() {
  if (!navigator.onLine) return;
  let latest = 0;
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    latest = Number((await r.json()).version) || 0;
  } catch (e) { return; }
  if (latest <= APP_VERSION) return;
  const go = () => location.replace(location.pathname + '?v=' + latest);
  let tried = '';
  try { tried = sessionStorage.getItem('libreria.updateTried'); sessionStorage.setItem('libreria.updateTried', String(latest)); } catch (e) { /* niente */ }
  if (topLayer() === null && tried !== String(latest)) return go();
  $('update-bar').hidden = false;
  $('update-go').onclick = go;
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });

init();
checkUpdate();
