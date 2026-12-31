/* ============ CERCA TRA TUTTI I LIBRI (v114) ============
   La barra della Home cerca nei cataloghi (Google Books; Open Library se Google non risponde o trova poco), non nella libreria.
   Ogni risultato si mette nei desideri con il cuore, oppure si tocca per trama e prezzi.
   Per cercare tra i propri libri c'è la lente nella pagina Libreria. */
const find = { q: '', items: [], page: 0, more: false, busy: false, failed: false, seq: 0, timer: 0, cache: new Map() };
const HEART_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7.500-4.700-7.500-10.200A4.300 4.300 0 0 1 12 7.200a4.300 4.300 0 0 1 7.500 2.600C19.500 15.300 12 20 12 20z"/></svg>';

const findSurname = (s) => norm(firstAuthor(s || '')).split(' ').pop() || '';
/* (v115) È già vostro? Conta l'ISBN (di una qualunque delle edizioni trovate) oppure titolo e autore, anche se è un'altra edizione
   o se il sottotitolo sta scritto in un altro campo. Se si ha solo il titolo corto e il catalogo ne mostra uno più lungo
   («Dune» e «Dune: Messia») non si può essere sicuri: si dice «Forse». */
const findPlain = (t) => workTitle(String(t || '').replace(/[.,:;(\-–—\s]+(?:un\s+)?(?:romanzo|volume (?:primo|secondo|terzo|quarto|unico)|(?:vol(?:ume)?|libro)\.?\s*\d{1,3})\)?\s*$/i, ''));
const findFull = (b) => (b.subtitle && !norm(b.title).includes(norm(b.subtitle)) ? findPlain(b.title + '. ' + b.subtitle) : findPlain(b.title));
const findHead = (b) => findPlain(String(b.title || '').split(/\s*[.:(–—]\s+|\s+-\s+|\s*\(/)[0]);
const findPlace = (b) => (b.biblioteca ? 'bib' : isOwned(b) ? 'lib' : 'wish');
const FIND_LABEL = { lib: 'In libreria', wish: 'Nei desideri', bib: 'Dalla biblioteca' };
function findOwn(it) {
  const isbns = it.isbns || [it.isbn], a = findSurname(it.authors), t = findPlain(it.title), f = findFull(it), h = findHead(it);
  const best = (L) => ['lib', 'wish', 'bib'].map((p) => L.find((b) => findPlace(b) === p)).find(Boolean) || null;
  const byIsbn = best(state.books.filter((b) => b.isbn && isbns.includes(b.isbn)));
  if (byIsbn) return { book: byIsbn };
  if (!t) return null;
  const sameAuthor = (b) => !a || !b.authors || norm(b.authors).split(' ').includes(a) || norm(it.authors).split(' ').includes(findSurname(b.authors));
  const near = state.books.filter((b) => b.title && sameAuthor(b) && !volClash(b, { ...it, series: it.series || '' }));
  const sure = best(near.filter((b) => { const bt = findPlain(b.title); return bt === t || findFull(b) === f; }));
  if (sure) return { book: sure };
  const maybe = a ? best(near.filter((b) => b.authors && (findPlain(b.title) === h || findHead(b) === t))) : null;
  return maybe ? { book: maybe, maybe: true } : null;
}
function findScore(it, words, q) {
  const t = norm(it.title), a = norm(it.authors), all = ' ' + t + ' ' + norm(it.subtitle) + ' ' + a + ' ' + it.isbn;
  const hit = words.filter((w) => all.includes(' ' + w)).length / words.length;
  return hit * 100 + (t === q ? 40 : t.startsWith(q) ? 20 : 0) + (a && words.every((w) => a.includes(w)) ? 25 : 0)
    + (it.lang === 'it' ? 15 : 0) + (it.cover ? 12 : 0) + (it.isbn ? 5 : 0) + (it.authors ? 8 : -20);
}
async function findGoogle(q, page, it) {
  const d = await getJson(googleUrl('printType=books&maxResults=20&startIndex=' + page * 20 + (it ? '&langRestrict=it' : '') + '&q=' + encodeURIComponent(q)));
  return (d.items || []).map(fromGoogleItem).filter((b) => b.title).map((b) => ({ ...b, publisher: cleanPublisher(b.publisher) }));
}
async function findOpen(q, page) {
  const d = await getJson('https://openlibrary.org/search.json?lang=it&limit=20&offset=' + page * 20 + '&fields=title,author_name,cover_i,first_publish_year,editions,editions.title,editions.isbn,editions.language,editions.cover_i&q=' + encodeURIComponent(q));
  return (d.docs || []).filter((x) => x.title).map((x) => {
    const e = ((x.editions || {}).docs || [])[0] || {}, l = (e.language || [])[0] || '', c = e.cover_i || x.cover_i;
    return { title: e.title || x.title, subtitle: '', authors: (x.author_name || []).slice(0, 3).join(', '), publisher: '', year: String(x.first_publish_year || ''), pages: '',
      isbn: (e.isbn || []).map(toIsbn13).find(Boolean) || '', cover: c ? 'https://covers.openlibrary.org/b/id/' + c + '-M.jpg' : '', subjects: [], description: '', lang: l === 'ita' ? 'it' : l.slice(0, 2), stars: 0, seriesNum: '' };
  });
}
// Una pagina di risultati: prima l'italiano; se è poco, le altre lingue e l'altro catalogo.
async function findPage(q, page) {
  const key = norm(q) + '|' + page;
  if (find.cache.has(key)) return find.cache.get(key);
  let L = [], ok = false, more = false;
  try { const a = await findGoogle(q, page, true); ok = true; more = a.length >= 18; L = a; } catch (e) { /* si prova con gli altri */ }
  if (L.length < 8) {
    const r = await Promise.allSettled([ok ? findGoogle(q, page, false) : Promise.reject(new Error('google')), findOpen(q, page)]);
    for (const x of r) if (x.status === 'fulfilled') { ok = true; more = more || x.value.length >= 18; L = L.concat(x.value); }
  }
  if (!ok) throw new Error('cataloghi');
  const res = { L, more };
  find.cache.set(key, res);
  if (find.cache.size > 60) find.cache.delete(find.cache.keys().next().value);
  return res;
}
const findKey = (it) => { const v = volumeOf(it); return v.base + '|' + v.num + '|' + findSurname(it.authors); };
// Lo stesso libro esce in molte edizioni: se ne mostra una, la più completa.
function findMerge(list, q) {
  const nq = norm(q), words = nq.split(' ').filter(Boolean);
  if (!words.length) return list;
  const by = new Map();
  for (const it of list) { const s = findScore(it, words, nq), k = findKey(it), o = by.get(k); const ids = [...new Set([...(o ? o.it.isbns : []), it.isbn].filter(Boolean))];
    if (!o || s > o.s) by.set(k, { it: { ...it, isbns: ids }, s }); else o.it.isbns = ids; }
  return [...by.values()].sort((a, b) => b.s - a.s).map((x) => x.it);
}
async function runFind(more) {
  const q = $('find-q').value.trim();
  clearTimeout(find.timer);
  const seq = ++find.seq;
  if (q.length < 3) { Object.assign(find, { q: '', items: [], more: false, busy: false, failed: false }); return renderFind(); }
  const page = more ? find.page + 1 : 0;
  Object.assign(find, { busy: true, failed: false });
  if (!more && find.q !== q) find.q = q;
  renderFind();
  try {
    const isbn = toIsbn13(q);
    let L, next = false;
    if (isbn) {
      const r = await lookupIsbn(isbn);
      if (r.failed) throw new Error('cataloghi');
      L = r.data && r.data.title ? [r.data] : [];
    } else { const r = await findPage(q, page); L = r.L; next = r.more; }
    if (seq !== find.seq) return; // nel frattempo è stato scritto altro
    const fresh = L.map((x) => ({ ...x, plot: x.description || '', plotTried: Boolean(x.description) }));
    if (more) { // i nuovi vanno in fondo: quelli già a schermo non si spostano
      const seen = new Set(find.items.map(findKey));
      find.items = find.items.concat(findMerge(fresh, q).filter((x) => !seen.has(findKey(x))));
    } else find.items = isbn ? fresh : findMerge(fresh, q);
    Object.assign(find, { page, more: next, busy: false });
  } catch (e) {
    if (seq !== find.seq) return;
    Object.assign(find, { busy: false, failed: true });
    if (!more) find.items = [];
  }
  renderFind();
}
function findRow(it, i) {
  const got = findOwn(it), place = got && findPlace(got.book), sure = got && !got.maybe, meta = [it.publisher, it.year, it.lang && it.lang.slice(0, 2) !== 'it' ? 'in ' + (LANG_NAMES[it.lang.slice(0, 2)] || it.lang) : ''].filter(Boolean).join(' · ');
  const color = SPINE_COLORS[hashOf(it.title || '') % SPINE_COLORS.length];
  const icon = place === 'wish' ? HEART_SVG : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.500l4.500 4.500L19 7.500"/></svg>';
  return `<div class="find-row"><button type="button" class="book" data-find="${i}">
      <span class="find-cover" style="background:${color};color:${inkOn(color)}"><b aria-hidden="true">${esc((it.title || '?').charAt(0))}</b>${it.cover ? `<img src="${esc(httpsUrl(it.cover))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</span>
      <span class="book-info"><span class="book-title">${esc(it.title)}</span>${it.authors ? `<span class="book-author">${esc(it.authors)}</span>` : ''}${meta ? `<span class="book-meta">${esc(meta)}</span>` : ''}${got ? `<span class="book-tags"><span class="find-tag ${sure ? place : 'maybe'}">${icon}${sure ? FIND_LABEL[place] : 'Forse ' + FIND_LABEL[place].toLowerCase()}</span></span>` : ''}</span>
    </button>${sure ? '' : `<button type="button" class="find-heart" data-find-wish="${i}" aria-label="Aggiungi ${esc(it.title)} ai desideri">${HEART_SVG}</button>`}</div>`;
}
function renderFind() {
  const typed = $('find-q').value.trim();
  $('find-clear').hidden = !$('find-q').value;
  $('find-status').textContent = find.busy && !find.items.length ? 'Cerco tra tutti i libri…'
    : find.failed ? (navigator.onLine ? 'I cataloghi non rispondono: riprova tra poco.' : 'Per cercare tra tutti i libri serve la rete.')
    : typed.length < 3 ? 'Scrivi un titolo, un autore o un ISBN: cerco tra tutti i libri, non solo tra i vostri.'
    : find.busy ? 'Cerco…' : find.items.length ? 'Tocca il cuore per i desideri, o il libro per trama e prezzi.' : 'Nessun libro trovato: prova con altre parole.';
  $('find-results').innerHTML = find.items.map(findRow).join('');
  $('find-more').hidden = !find.items.length || !find.more || find.busy;
  $('find-mine').hidden = typed.length < 3;
}
function openFind(q = '') {
  $('find-q').value = q;
  find.items = []; find.q = '';
  show('find');
  if (q) runFind(); else { renderFind(); $('find-q').focus(); }
}
$('find-close').addEventListener('click', () => { find.seq++; hide('find'); });
$('find-clear').addEventListener('click', () => { $('find-q').value = ''; runFind(); $('find-q').focus(); });
$('find-form').addEventListener('submit', (e) => { e.preventDefault(); $('find-q').blur(); runFind(); });
$('find-q').addEventListener('input', () => {
  clearTimeout(find.timer);
  $('find-clear').hidden = !$('find-q').value;
  if ($('find-q').value.trim().length < 3) return runFind();
  find.timer = setTimeout(runFind, 600);
});
$('find-more').addEventListener('click', () => runFind(true));
$('find-mine').addEventListener('click', () => {
  const q = $('find-q').value.trim();
  hide('find'); $('search').value = q; homeAction('search');
});
$('find-results').addEventListener('click', (e) => {
  const w = e.target.closest('[data-find-wish]'), r = e.target.closest('[data-find]');
  const it = find.items[Number(w ? w.dataset.findWish : r ? r.dataset.find : -1)];
  if (!it) return;
  if (w) return addSuggToWish(it);
  const own = findOwn(it);
  if (own && !own.maybe) openView(own.book); else showSugg(it);
});
