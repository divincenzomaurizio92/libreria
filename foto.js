/* ============ IMMAGINI DEI LIBRI (v106) ============
   Illustrazioni e pagine, momenti di lettura. Nel libro resta solo l'elenco:
   b.immagini = [{ id, tipo: 'pagina' | 'momento', testo, pagina, who, at }].
   Le foto stanno nello spazio privato «libreria-foto» (<libreria>/<libro>/<id>.jpg e <id>_m.jpg, la miniatura) e una copia
   resta su questo telefono (IndexedDB, chiavi foto:<id>). Senza rete la foto aspetta in coda e parte da sola. */
const FOTO_BUCKET = 'libreria-foto', FOTO_MAX = 10, FOTO_WARN = 1000;
const FOTO_TIPI = { pagina: 'Illustrazioni e pagine', momento: 'Momenti di lettura' };
const FOTO_ONE = { pagina: 'Illustrazione o pagina', momento: 'Momento di lettura' };
const CAM_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
const PIC_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M4 16l4.500-4.500 3.500 3.500 3-3 5 5"/><circle cx="9" cy="9" r="1.300"/></svg>';
const imagesOf = (b) => (Array.isArray(b.immagini) ? b.immagini : []);
const imagesCount = () => state.books.reduce((t, b) => t + imagesOf(b).length, 0);
const fotoUrls = new Map(); // indirizzi temporanei delle foto già lette
const fotoMeta = (p) => [p.pagina ? 'p. ' + p.pagina : '', p.who || '', quoteDay(p.at)].filter(Boolean).join(' · ');

/* ---------- Coda: carica ciò che manca, elimina dallo spazio ciò che non serve più ---------- */
let fotoQ = null, fotoBusy = false;
async function fotoQueue() { if (!fotoQ) { await stateReady; fotoQ = (idb && await idbGet('fotoCoda')) || []; } return fotoQ; }
const fotoSaveQ = () => idbPut('fotoCoda', fotoQ);
const fotoUsed = (id) => state.books.some((b) => imagesOf(b).some((p) => p.id === id));
async function fotoSync() {
  if (fotoBusy || !cloudReady() || !navigator.onLine) return;
  fotoBusy = true;
  try {
    for (const j of [...await fotoQueue()]) {
      const dir = cloud.lib + '/' + j.book + '/' + j.id;
      if (j.op === 'su') {
        if (fotoUsed(j.id)) {
          let ok = true;
          for (const m of ['_m', '']) {
            const buf = await idbGet('foto:' + j.id + m);
            if (!buf) continue;
            const { error } = await sb.storage.from(FOTO_BUCKET).upload(dir + m + '.jpg', new Blob([buf], { type: 'image/jpeg' }), { contentType: 'image/jpeg', cacheControl: '31536000' });
            // «Esiste già» vuol dire che un tentativo di prima era arrivato: va bene così.
            if (error && !/exist|duplicate/i.test(error.message || '') && String(error.statusCode) !== '409') ok = false;
          }
          if (!ok) continue; // si riprova al prossimo giro
        }
      } else {
        if (Date.now() < j.dopo) continue;   // un giorno di tempo: «Annulla», o l'altro telefono che la usa ancora
        if (!fotoUsed(j.id)) {
          const { error } = await sb.storage.from(FOTO_BUCKET).remove([dir + '.jpg', dir + '_m.jpg']);
          if (error) continue;
          await fotoForget(j.id);
        }
      }
      fotoQ = fotoQ.filter((x) => x !== j);
      await fotoSaveQ();
    }
  } catch (e) { console.warn('[Libreria] immagini', e); }
  finally { fotoBusy = false; }
}
async function fotoForget(id) {
  for (const m of ['', '_m']) { fotoUrls.delete(id + m); await idbDel('foto:' + id + m); }
}
function idbDel(key) {
  return new Promise((resolve) => { try { const tx = idb.transaction(IDB_STORE, 'readwrite'); tx.objectStore(IDB_STORE).delete(key); tx.oncomplete = () => resolve(true); tx.onerror = tx.onabort = () => resolve(false); } catch (e) { resolve(false); } });
}
// Quando un'immagine (o un libro intero) viene eliminata: il file si toglie dopo un giorno, se nessuno la usa più.
async function fotoDrop(bookId, list) {
  if (!list.length) return;
  await fotoQueue();
  for (const p of list) if (!fotoQ.some((j) => j.id === p.id && j.op === 'via')) fotoQ.push({ op: 'via', id: p.id, book: bookId, dopo: Date.now() + 864e5 });
  await fotoSaveQ();
}

/* ---------- Leggere una foto: prima dal telefono, poi dallo spazio privato ---------- */
async function fotoUrl(bookId, id, small) {
  const k = id + (small ? '_m' : '');
  if (fotoUrls.has(k)) return fotoUrls.get(k);
  await stateReady;
  let buf = idb ? await idbGet('foto:' + k) : null;
  if (!buf && cloudReady() && navigator.onLine) {
    try {
      const { data, error } = await sb.storage.from(FOTO_BUCKET).download(cloud.lib + '/' + bookId + '/' + k + '.jpg');
      if (!error && data) { buf = await data.arrayBuffer(); if (idb) idbPut('foto:' + k, buf); }
    } catch (e) { /* niente rete */ }
  }
  if (!buf) return '';
  const url = URL.createObjectURL(new Blob([buf], { type: 'image/jpeg' }));
  fotoUrls.set(k, url);
  return url;
}
function fotoFill(root) {
  for (const el of root.querySelectorAll('img[data-foto]:not([src])')) {
    fotoUrl(el.dataset.book, el.dataset.foto, true).then((u) => { if (u) el.src = u; else el.closest('.foto-cell').classList.add('wait'); });
  }
}

/* ---------- Nella scheda del libro e in «Mentre leggi» ---------- */
const fotoGrid = (b, L) => `<div class="foto-grid">${L.map((p) => `<button type="button" class="foto-cell" data-foto-open="${esc(p.id)}" data-book="${esc(b.id)}" aria-label="${esc((p.testo || FOTO_ONE[p.tipo] || 'Immagine') + (p.pagina ? ', pagina ' + p.pagina : ''))}"><img alt="" data-foto="${esc(p.id)}" data-book="${esc(b.id)}"><span>In arrivo…</span></button>`).join('')}</div>`;
const fotoButtons = () => `<div class="row foto-add"><label class="btn ghost quote-photo-btn">${CAM_ICON}Scatta<input type="file" data-foto-file accept="image/*" capture="environment" hidden></label><label class="btn ghost quote-photo-btn">${PIC_ICON}Dalla galleria<input type="file" data-foto-file accept="image/*" hidden></label></div>`;
function imagesHtml(b) {
  if (!canRead(b)) return '';
  const L = [...imagesOf(b)].sort((x, y) => (y.at || 0) - (x.at || 0)), kinds = Object.keys(FOTO_TIPI).filter((k) => L.some((p) => p.tipo === k));
  return `<p class="view-label">Immagini${L.length ? ' · ' + L.length + ' di ' + FOTO_MAX : ''}</p>
    ${kinds.map((k) => (kinds.length > 1 ? `<p class="foto-kind">${FOTO_TIPI[k]}</p>` : '') + fotoGrid(b, L.filter((p) => p.tipo === k))).join('')}
    ${L.length < FOTO_MAX ? fotoButtons() : '<p class="hint">Dieci immagini sono il massimo per un libro: per aggiungerne una, eliminane un\'altra.</p>'}`;
}
function fotoRefresh(b) {
  renderList();
  if (!$('view').hidden && viewId === b.id) renderView(b);
  if (!$('diary').hidden && diaryId === b.id) renderDiary();
}

/* ---------- Aggiungere o modificare ---------- */
let fa = null; // { book, canvas, url, tipo, edit }
const loadCanvas = async (file) => {
  const url = URL.createObjectURL(file);
  try { const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('foto')); i.src = url; }); return imageToCanvas(img, 1600); }
  finally { URL.revokeObjectURL(url); }
};
// Si ricomprime sempre: pesa meno e spariscono posizione e altri dati nascosti della foto.
async function canvasJpeg(c, max, limit) {
  let q = 0.8;
  for (let side = max; ; side = Math.round(side * 0.8)) {
    const k = imageToCanvas(c, side), blob = await new Promise((r) => k.toBlob(r, 'image/jpeg', q));
    if (!blob) throw new Error('foto');
    if (blob.size <= limit || side < 500) return blob.arrayBuffer();
    q = 0.72;
  }
}
async function openFotoAdd(b, file) {
  if (imagesOf(b).length >= FOTO_MAX) return toast('Questo libro ha già ' + FOTO_MAX + ' immagini: eliminane una per aggiungerne un\'altra.');
  if (!idb) return toast('Questo browser non può tenere le immagini.');
  try {
    const canvas = await loadCanvas(file);
    // In «Mentre leggi» di solito è una pagina; in orizzontale più spesso è un momento: è solo un punto di partenza.
    fa = { book: b.id, canvas, tipo: canvas.width > canvas.height * 1.1 ? 'momento' : 'pagina', edit: '' };
    $('foto-img').src = canvas.toDataURL('image/jpeg', 0.8);
    $('foto-text').value = ''; $('foto-page').value = '';
    renderFotoAdd(); show('foto-new');
  } catch (e) { toast('Foto non leggibile: riprova con un\'altra.'); }
}
async function openFotoEdit(b, p) {
  fa = { book: b.id, tipo: p.tipo, edit: p.id };
  $('foto-img').src = await fotoUrl(b.id, p.id) || await fotoUrl(b.id, p.id, true);
  $('foto-text').value = p.testo || ''; $('foto-page').value = p.pagina || '';
  renderFotoAdd(); show('foto-new');
}
function renderFotoAdd() {
  $('foto-title').textContent = fa.edit ? 'Modifica immagine' : 'Nuova immagine';
  $('foto-tipo').innerHTML = Object.keys(FOTO_ONE).map((k) => `<button type="button" class="${fa.tipo === k ? 'on' : ''}" data-tipo="${k}" aria-pressed="${fa.tipo === k}">${FOTO_ONE[k]}</button>`).join('');
  $('foto-page').hidden = fa.tipo !== 'pagina';
  $('foto-save').disabled = false;
}
async function saveFoto() {
  const b = fa && state.books.find((x) => x.id === fa.book);
  if (!b || $('foto-save').disabled) return;
  $('foto-save').disabled = true;
  const data = { tipo: fa.tipo, testo: $('foto-text').value.trim(), pagina: fa.tipo === 'pagina' ? $('foto-page').value.trim() : '' };
  if (fa.edit) b.immagini = imagesOf(b).map((p) => (p.id === fa.edit ? { ...p, ...data } : p));
  else {
    const id = newId();
    let ok = false;
    try { ok = await idbPut('foto:' + id, await canvasJpeg(fa.canvas, 1600, 950000)) && await idbPut('foto:' + id + '_m', await canvasJpeg(fa.canvas, 420, 90000)); } catch (e) { ok = false; }
    if (!ok) { $('foto-save').disabled = false; return toast('Immagine NON salvata: forse manca spazio sul telefono. Riprova.'); }
    await fotoQueue();
    fotoQ.push({ op: 'su', id, book: b.id });
    if (!await fotoSaveQ()) { fotoQ.pop(); $('foto-save').disabled = false; return toast('Immagine NON salvata: riprova.'); }
    b.immagini = [...imagesOf(b), { id, ...data, who: meNow(), at: Date.now() }];
  }
  b.updatedAt = Date.now();
  if (!await saveStateAsync()) { $('foto-save').disabled = false; return toast('NON salvato: riprova.'); }
  hide('foto-new');
  const lastFoto = fa.edit ? '' : b.immagini[b.immagini.length - 1].id; // appena salvata: si può mandare subito
  const n = imagesCount();
  toast(fa.edit ? 'Salvato' : n >= FOTO_WARN ? 'Immagine salvata. Siete a ' + n + ' immagini: conviene eliminarne qualcuna.' : !cloudReady() ? 'Salvata su questo telefono: per vederla sull\'altro entra nella libreria online.' : navigator.onLine ? 'Immagine salvata' : 'Immagine salvata: parte appena torna la rete.', ...(lastFoto ? ['Condividi', () => shareFoto(b.id, lastFoto)] : []));
  fa = null;
  fotoRefresh(b);
  if (!$('foto-view').hidden) renderFotoView();
  fotoSync();
}

/* ---------- A tutto schermo ---------- */
let fv = { book: '', id: '' };
const fvList = () => { const b = state.books.find((x) => x.id === fv.book); return b ? Object.keys(FOTO_TIPI).flatMap((k) => imagesOf(b).filter((p) => p.tipo === k).sort((x, y) => (y.at || 0) - (x.at || 0))) : []; };
function openFotoView(book, id) { fv = { book, id }; show('foto-view'); renderFotoView(); }
async function renderFotoView() {
  const L = fvList(), i = L.findIndex((p) => p.id === fv.id), p = L[i];
  if (!p) return hide('foto-view');
  $('foto-count').textContent = L.length > 1 ? (i + 1) + ' di ' + L.length : '';
  $('foto-cap').innerHTML = `${p.testo ? `<p>${esc(p.testo)}</p>` : ''}<span>${esc([FOTO_ONE[p.tipo], fotoMeta(p)].filter(Boolean).join(' · '))}</span>`;
  $('foto-prev').disabled = i === 0; $('foto-next').disabled = i === L.length - 1;
  const img = $('foto-big'), id = p.id;
  img.alt = p.testo || FOTO_ONE[p.tipo];
  img.src = await fotoUrl(fv.book, id, true) || 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
  const u = await fotoUrl(fv.book, id);
  if (fv.id !== id) return;
  if (u) img.src = u;
  $('foto-miss').hidden = Boolean(u);
}
const fotoStep = (d) => { const L = fvList(), i = L.findIndex((p) => p.id === fv.id) + d; if (L[i]) { fv.id = L[i].id; renderFotoView(); } };
function deleteFoto() {
  const b = state.books.find((x) => x.id === fv.book), p = b && imagesOf(b).find((x) => x.id === fv.id);
  if (!p) return;
  const at = imagesOf(b).indexOf(p);
  b.immagini = imagesOf(b).filter((x) => x !== p); b.updatedAt = Date.now();
  saveState(); fotoDrop(b.id, [p]); hide('foto-view'); fotoRefresh(b);
  toast('Immagine eliminata.', 'Annulla', () => { const L = [...imagesOf(b)]; L.splice(at, 0, p); b.immagini = L; b.updatedAt = Date.now(); saveState(); fotoRefresh(b); });
}

/* ---------- Condividere un'immagine (v112) ----------
   Si apre il menu del telefono (WhatsApp, Instagram…) con la foto, la didascalia, il titolo e l'autore. Parte solo la foto scelta. */
async function shareFoto(bookId, id) {
  const b = state.books.find((x) => x.id === bookId), p = b && imagesOf(b).find((x) => x.id === id);
  if (!p) return;
  const u = await fotoUrl(bookId, id);
  if (!u) return toast('La foto completa non è ancora su questo telefono: riprova con la rete.');
  const name = String(b.title || 'libro').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 50) || 'libro';
  const file = new File([await (await fetch(u)).blob()], name + '.jpg', { type: 'image/jpeg' });
  const text = [p.testo, '«' + b.title + '»' + (b.authors ? ' di ' + b.authors : '')].filter(Boolean).join('\n');
  try {
    if (navigator.canShare && navigator.canShare({ files: [file], text })) { await navigator.share({ files: [file], text }); return; }
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const l = document.createElement('a'); l.href = u; l.download = file.name; l.click();
  toast('Foto scaricata: ora puoi condividerla da dove vuoi.');
}

/* ---------- Scaricare tutte le immagini (un solo file .zip, senza librerie) ---------- */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function zipBlob(files) {
  const enc = new TextEncoder(), parts = [], dir = []; let off = 0;
  const head = (sig, n) => { const v = new DataView(new ArrayBuffer(n)); v.setUint32(0, sig, true); return v; };
  for (const f of files) {
    const name = enc.encode(f.name), d = new Uint8Array(f.buf); let c = 0xFFFFFFFF;
    for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8);
    c = (c ^ 0xFFFFFFFF) >>> 0;
    const day = new Date(f.at || Date.now()), dd = ((day.getFullYear() - 1980) << 9) | ((day.getMonth() + 1) << 5) | day.getDate();
    const common = (v, o) => { v.setUint16(o, 20, true); v.setUint16(o + 2, 0x0800, true); v.setUint16(o + 8, dd, true); v.setUint32(o + 10, c, true); v.setUint32(o + 14, d.length, true); v.setUint32(o + 18, d.length, true); v.setUint16(o + 22, name.length, true); };
    const l = head(0x04034b50, 30); common(l, 4); parts.push(l.buffer, name, d);
    const e = head(0x02014b50, 46); e.setUint16(4, 20, true); common(e, 6); e.setUint32(42, off, true); dir.push(e.buffer, name);
    off += 30 + name.length + d.length;
  }
  const size = dir.reduce((t, x) => t + x.byteLength, 0), z = head(0x06054b50, 22);
  z.setUint16(8, files.length, true); z.setUint16(10, files.length, true); z.setUint32(12, size, true); z.setUint32(16, off, true);
  return new Blob([...parts, ...dir, z.buffer], { type: 'application/zip' });
}
async function downloadFoto() {
  const btn = $('foto-zip'), all = state.books.flatMap((b) => imagesOf(b).map((p, i) => ({ b, p, i })));
  if (!all.length) return toast('Non c\'è ancora nessuna immagine.');
  btn.disabled = true;
  const files = []; let miss = 0;
  for (const [n, { b, p, i }] of all.entries()) {
    btn.textContent = 'Preparo ' + (n + 1) + ' di ' + all.length + '…';
    const u = await fotoUrl(b.id, p.id);
    if (!u) { miss++; continue; }
    const t = String(b.title || 'Senza titolo').replace(/[^\p{L}\p{N} _-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    files.push({ name: t + ' ' + b.id.slice(-4) + '/' + String(i + 1).padStart(2, '0') + (p.pagina ? ' pagina ' + String(p.pagina).replace(/[^\w]+/g, '') : '') + '.jpg', buf: await (await fetch(u)).arrayBuffer(), at: p.at });
  }
  btn.disabled = false; btn.textContent = 'Scarica le immagini';
  if (files.length) download('libreria-immagini-' + today() + '.zip', zipBlob(files), 'application/zip');
  toast(miss ? files.length + ' immagini scaricate, ' + miss + ' non raggiungibili: riprova con la rete.' : files.length === 1 ? 'Scaricata 1 immagine.' : 'Scaricate ' + files.length + ' immagini.');
}

function initFoto() {
  const pick = (e) => {
    if (!e.target.matches('[data-foto-file]')) return;
    const f = e.target.files && e.target.files[0], b = state.books.find((x) => x.id === (e.currentTarget.id === 'diary' ? diaryId : viewId));
    e.target.value = '';
    if (f && b) openFotoAdd(b, f);
  };
  const open = (e) => { const c = e.target.closest('[data-foto-open]'); if (c) openFotoView(c.dataset.book, c.dataset.fotoOpen); };
  for (const id of ['view-body', 'diary']) { $(id).addEventListener('change', pick); $(id).addEventListener('click', open); }
  $('foto-tipo').addEventListener('click', (e) => { const t = e.target.closest('[data-tipo]'); if (t) { fa.tipo = t.dataset.tipo; renderFotoAdd(); } });
  $('foto-cancel').addEventListener('click', () => { fa = null; hide('foto-new'); });
  $('foto-save').addEventListener('click', saveFoto);
  $('foto-close').addEventListener('click', () => hide('foto-view'));
  $('foto-prev').addEventListener('click', () => fotoStep(-1));
  $('foto-next').addEventListener('click', () => fotoStep(1));
  $('foto-del').addEventListener('click', deleteFoto);
  $('foto-share').addEventListener('click', () => shareFoto(fv.book, fv.id));
  $('foto-edit').addEventListener('click', () => { const b = state.books.find((x) => x.id === fv.book), p = b && imagesOf(b).find((x) => x.id === fv.id); if (p) openFotoEdit(b, p); });
  $('foto-zip').addEventListener('click', downloadFoto);
  let x0 = null;
  $('foto-stage').addEventListener('touchstart', (e) => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  $('foto-stage').addEventListener('touchend', (e) => { if (x0 === null) return; const d = e.changedTouches[0].clientX - x0; x0 = null; if (Math.abs(d) > 50) fotoStep(d < 0 ? 1 : -1); }, { passive: true });
  window.addEventListener('online', () => setTimeout(fotoSync, 1500));
}
initFoto();
