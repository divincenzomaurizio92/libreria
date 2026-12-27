// Libreria di casa · funzione «libreria-claude» (20/11/2026).
// L'app chiede a Claude cose che i cataloghi non sanno fare bene. Solo per i membri della libreria (Maurizio ed Elena):
// la chiave di Claude resta qui, tra i segreti di Supabase, e non passa mai dai telefoni.
// Chiave: LIBRERIA_ANTHROPIC_KEY se c'è (per tenere i costi separati), altrimenti ANTHROPIC_API_KEY già usata dall'HUB.
//  · {azione: "autore", nome, lingua, vostri: [{titolo, numero}]} → { ok, libri: [{titolo, saga, numero, anno, editore, isbn, prezzo, nota}], costo }
//  · {azione: "scopri", preferiti: [{titolo, autore, voto}], generi: [..], temi: [..], avete: [titoli]}
//  · {azione: "copertina", immagine: base64 JPEG, larghezza, altezza, cerca: true|false}
//      → { ok, libro: {titolo, sottotitolo, autori, editore, collana, numero, anno, isbn, pagine, lingua}, angoli: [[x,y]×4] in pixel o null, costo }   (libri senza codice a barre, e ritaglio della copertina)
//  · {azione: "prezzi", titolo, autore, editore, isbn, solo_copertina: true|false}
//      → { ok, copertina: prezzo di copertina in euro o null, negozi: [{negozio, prezzo, url, sconto}] (vuoto con solo_copertina), costo }
//  · {azione: "pagina", immagine: base64 JPEG} → { ok, pagina: numero o null, righe: [testo di ogni riga], costo }   (citazioni: foto della pagina)
//      → { ok, fonte, settimana, bestseller: [{posizione, titolo, autore, isbn, editore}], amazon: [idem], simili: [{titolo, autore, isbn, editore, simile_a}], costo }   (sezione «Da scoprire», una volta a settimana)
const SB = Deno.env.get("SUPABASE_URL")!;
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const out = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const MODELLO = "claude-sonnet-5-5";
const PREZZO: [number, number] = [2, 10]; // dollari per milione di token (entrata, uscita), come nell'HUB

// Chi chiama: il gateway di Supabase ha già controllato il token (verify_jwt), qui se ne legge l'utente
// e si guarda che sia nella libreria, con il token stesso dell'utente (le regole del database fanno il resto).
async function membro(auth: string): Promise<boolean> {
  const tok = auth.replace(/^Bearer\s+/i, "");
  let uid = "";
  try { const p = tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"); uid = JSON.parse(atob(p + "===".slice((p.length + 3) % 4))).sub || ""; } catch { return false; }
  if (!/^[0-9a-f-]{36}$/.test(uid)) return false;
  const anon = "sb_publishable_y_GGmVv2RD7z83XXgGStDw_0HfaoloX"; // chiave pubblica della libreria (è già nell'app)
  const r = await fetch(`${SB}/rest/v1/libreria_members?select=library_id&user_id=eq.${uid}&limit=1`, { headers: { apikey: anon, Authorization: `Bearer ${tok}` } });
  if (!r.ok) { console.log(JSON.stringify({ membro: "errore", status: r.status, testo: (await r.text()).slice(0, 200) })); return false; }
  const rows = await r.json();
  if (!rows.length) console.log(JSON.stringify({ membro: "non trovato", uid }));
  return rows.length > 0;
}

// Una domanda a Claude con la ricerca sul web; «pause_turn» = Claude non ha finito di cercare, si continua.
async function chiedi(prompt: any, ricerche = 5, pagine = 0): Promise<{ testo: string; costo: number; err?: string }> {
  const key = Deno.env.get("LIBRERIA_ANTHROPIC_KEY") || Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) return { testo: "", costo: 0, err: "manca la chiave" };
  const messages: any[] = [{ role: "user", content: prompt }];
  let tin = 0, tout = 0, cerche = 0, testo = "";
  for (let giro = 0; giro < 4; giro++) {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
      body: JSON.stringify({ model: MODELLO, max_tokens: 5000, output_config: { effort: "low" }, messages, // poco ragionamento: risposta più rapida
        tools: (ricerche || pagine) ? [...(ricerche ? [{ type: "web_search_20250305", name: "web_search", max_uses: ricerche, user_location: { type: "approximate", country: "IT", timezone: "Europe/Rome" } }] : []),
          // Aprire una pagina intera (es. la classifica completa) quando la ricerca ne mostra solo un pezzo.
          ...(pagine ? [{ type: "web_fetch_20250910", name: "web_fetch", max_uses: pagine, max_content_tokens: 12000 }] : [])] : undefined }),
    });
    const j = await r.json();
    tin += Number(j?.usage?.input_tokens || 0); tout += Number(j?.usage?.output_tokens || 0); cerche += Number(j?.usage?.server_tool_use?.web_search_requests || 0);
    if (!r.ok) return { testo: "", costo: 0, err: j?.error?.message || "nessuna risposta" };
    testo = (j.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
    if (j.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: j.content });
  }
  const costo = Math.round(((tin * PREZZO[0] + tout * PREZZO[1]) / 1e6 + cerche * 0.01) * 1000) / 1000;
  console.log(JSON.stringify({ chiedi: { tin, tout, cerche, costo } }));
  return { testo, costo };
}

// Classifica pubblica di Feltrinelli (i più venduti di oggi), letta direttamente dal sito: niente Claude, sempre 10 titoli in ordine.
const dec = (s: string) => s.replace(/&amp;/g, "&").replace(/&#0?39;|&apos;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&egrave;/g, "è").replace(/&agrave;/g, "à").replace(/&ograve;/g, "ò")
  .replace(/&ugrave;/g, "ù").replace(/&igrave;/g, "ì").replace(/&eacute;/g, "é").replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)));
async function feltrinelli(): Promise<any[]> {
  const r = await fetch("https://www.lafeltrinelli.it/classifica/libri/1day/sold?defaultPage=1", { headers: { "User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Mobile Safari/537.36", "Accept-Language": "it-IT,it" } });
  if (!r.ok) throw new Error("Feltrinelli " + r.status);
  const h = await r.text();
  const at = h.indexOf("ranking-");
  if (at < 0) throw new Error("classifica non trovata nella pagina");
  const body = h.slice(Math.max(0, at - 4000));
  const eans: string[] = [], pos: number[] = [];
  for (const m of body.matchAll(/\/e\/(97[89]\d{10})/g)) { if (!eans.includes(m[1])) { eans.push(m[1]); pos.push(m.index!); } if (eans.length >= 10) break; }
  return eans.map((ean, k) => {
    const seg = body.slice(pos[k], pos[k + 1] || pos[k] + 15000);
    const titolo = dec((seg.match(/alt="([^"]{2,200})"/) || [])[1] || "").trim();
    const tok = dec(seg.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]+>/g, "|")).split("|").map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean);
    // Dopo il titolo: «di», poi gli autori (separati da «,») fino a «Recensioni».
    const i = tok.findIndex((x) => x === titolo), au: string[] = [];
    if (i >= 0 && tok[i + 1] === "di") for (let j = i + 2; j < tok.length && !/^Recensioni/i.test(tok[j]) && au.length < 4; j++) if (tok[j] !== ",") au.push(tok[j]);
    const autore = au.join(", ");
    const ed = tok.find((x) => /^[A-Za-zÀ-ÿ&'.\- ]{2,40},?\s*\(?(19|20)\d{2}\)?$/.test(x)) || "";
    return { posizione: k + 1, titolo, autore, editore: ed.replace(/,?\s*\(?(19|20)\d{2}\)?$/, "").trim() || null, isbn: ean,
      copertina: `https://www.lafeltrinelli.it/images/${ean}_0_0_190_0_75.jpg` };
  }).filter((x) => x.titolo);
}

function jsonDa(t: string): any { const m = t.match(/\{[\s\S]*\}/); if (!m) return null; try { return JSON.parse(m[0]); } catch { return null; } }
const s = (v: unknown, n = 160) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

async function autore(b: any) {
  const nome = s(b.nome, 80), lingua = s(b.lingua || "it", 5);
  if (!nome) return { ok: false, error: "manca l'autore" };
  const vostri = (Array.isArray(b.vostri) ? b.vostri : []).slice(0, 80).map((x: any) => `- ${s(x.titolo, 120)}${x.numero ? " (n. " + Number(x.numero) + ")" : ""}`).join("\n");
  const lin = { it: "italiano", en: "inglese", fr: "francese", de: "tedesco", es: "spagnolo" }[lingua] || lingua;
  const prompt = `Sei l'assistente di una libreria di casa italiana. Autore: «${nome}».\n`
    + `Libri di questo autore che la famiglia ha già:\n${vostri || "(nessuno)"}\n\n`
    + `Cerca sul web (siti degli editori, Amazon.it, IBS, Feltrinelli, Wikipedia) i libri di questo autore pubblicati in ${lin}, e indica quelli che la famiglia NON ha ancora.\n`
    + `Regole: solo edizioni di carta in ${lin} realmente pubblicate (ISBN e prezzo del cartaceo, mai dell'ebook); per le saghe a volumi indica nome della saga e numero del volume, e metti i volumi che mancano tra quelli posseduti (es. hanno 1-5: proponi 6, 7, …);\n`
    + `ordina: prima i volumi mancanti delle saghe che hanno già, in ordine di numero; poi le altre saghe e i libri singoli in ordine di uscita. Al massimo 20 libri.\n`
    + `Sii rapido: bastano una o due ricerche mirate (per esempio la bibliografia dell'autore e la pagina della saga), non controllare libro per libro.\n`
    + `Non inventare: se non sei sicuro di ISBN o prezzo, metti null. Non ripetere libri che hanno già (stesso titolo e stesso numero).\n`
    + `Rispondi SOLO con il JSON, senza altro testo: {"libri": [{"titolo": titolo dell'edizione in ${lin}, "saga": nome della saga o null, "numero": numero del volume o null, "anno": anno o null, "editore": editore o null, "isbn": ISBN-13 o null, "prezzo": prezzo di copertina in euro (numero) o null, "nota": nota brevissima o null}]}`;
  const r = await chiedi(prompt, 3);
  if (r.err) return { ok: false, error: r.err };
  const j = jsonDa(r.testo);
  if (!j) return { ok: false, error: "risposta non leggibile", costo: r.costo };
  const libri = (Array.isArray(j.libri) ? j.libri : []).slice(0, 20).filter((x: any) => x && x.titolo).map((x: any) => ({
    titolo: s(x.titolo), saga: x.saga ? s(x.saga, 100) : null, numero: Number(x.numero) || null, anno: /^\d{4}$/.test(String(x.anno)) ? String(x.anno) : null,
    editore: x.editore ? s(x.editore, 60) : null, isbn: /^97[89]\d{10}$/.test(String(x.isbn || "").replace(/-/g, "")) ? String(x.isbn).replace(/-/g, "") : null,
    prezzo: Number(x.prezzo) > 0 && Number(x.prezzo) < 500 ? Number(x.prezzo) : null, nota: x.nota ? s(x.nota, 120) : null,
  }));
  return { ok: true, libri, costo: r.costo };
}

async function scopri(b: any) {
  const pref = (Array.isArray(b.preferiti) ? b.preferiti : []).slice(0, 30).map((x: any) => `- «${s(x.titolo, 100)}» di ${s(x.autore, 60)}${x.voto ? " (" + Number(x.voto) + "★)" : ""}`).join("\n");
  const gen = (Array.isArray(b.generi) ? b.generi : []).slice(0, 12).map((x: any) => s(x, 40)).join(", ");
  const temi = (Array.isArray(b.temi) ? b.temi : []).slice(0, 12).map((x: any) => s(x, 40)).join(", ");
  const avete = (Array.isArray(b.avete) ? b.avete : []).slice(0, 250).map((x: any) => s(x, 60)).join("; ");
  const oggi = new Intl.DateTimeFormat("it-IT", { timeZone: "Europe/Rome", day: "numeric", month: "long", year: "numeric" }).format(new Date());
  // La classifica Feltrinelli si legge direttamente dal sito (esatta e gratis); Claude la cerca solo se il sito non risponde.
  let felt: any[] = [];
  try { felt = await feltrinelli(); } catch (e) { console.log(JSON.stringify({ feltrinelli: String(e).slice(0, 200) })); }
  const conFelt = felt.length >= 5;
  const prompt = `Sei il bibliotecario di una famiglia italiana. Oggi è ${oggi}.\n`
    + (conFelt ? `1) (la classifica delle librerie è già pronta: salta questo punto e lascia "bestseller" vuoto)\n` : ``
      + `1) Cerca «classifica libri più venduti lafeltrinelli» e apri con web_fetch la pagina della classifica sul sito lafeltrinelli.it\n`
    + `   e riporta la sua TOP 10 nell'ordine mostrato, senza mescolare altre classifiche. Se la pagina non si apre, usa la classifica settimanale delle librerie Feltrinelli\n`
    + `   pubblicata da L'Espresso; se manca anche quella, la classifica dei più venduti di Mondadori Store (mondadoristore.it). Scrivi in "fonte" quale hai usato.\n`
    + `   Servono TUTTI E 10 i titoli: se una pagina ne mostra meno, aprila intera con web_fetch.\n`
    )
    + `2) Proponi 10 libri, usciti in italiano, simili a quelli che la famiglia ha amato:\n${pref || "(nessun voto ancora)"}\n`
    + (gen ? `Generi che leggono: ${gen}.\n` : "") + (temi ? `Temi che amano: ${temi}.\n` : "")
    + `Non proporre libri che hanno già: ${avete || "(nessuno)"}.\n`
    + `Sii rapido: i libri simili scegli tu, senza cercarli uno per uno.\n`
    + `Non inventare: solo libri che esistono in italiano; se non sei sicuro dell'ISBN metti null.\n`
    + `Per ogni libro simile indica in "simile_a" il titolo ESATTO di uno dei loro libri amati qui sopra a cui somiglia di più.\n`
    + `Rispondi SOLO con il JSON: {"fonte": "Classifica Feltrinelli" (o quella usata), "settimana": periodo delle vendite se scritto, es. "dal 9 al 15 novembre", altrimenti null, "bestseller": [{"posizione": 1, 2, 3… in ordine di vendita, "titolo", "autore", "editore" o null, "isbn" (ISBN-13) o null, "voto": media delle stelle dei lettori da 1 a 5 (es. 4.6) se la vedi su Amazon o Goodreads, altrimenti null,`
    + ` "copertina": indirizzo dell'immagine di copertina se lo vedi nella pagina aperta (per Amazon quelli che iniziano con https://m.media-amazon.com/images/), altrimenti null}],`
    + ` "simili": [{"titolo", "autore", "editore" o null, "isbn" o null, "simile_a": titolo di un loro libro amato}]}`;
  // Con la classifica già pronta servono al massimo una ricerca e nessuna pagina: molto più rapido.
  const r = await chiedi(prompt, conFelt ? 1 : 3, conFelt ? 0 : 3);
  if (r.err) return { ok: false, error: r.err };
  const j = jsonDa(r.testo);
  if (!j) return { ok: false, error: "risposta non leggibile", costo: r.costo };
  const pulisci = (L: any) => (Array.isArray(L) ? L : []).slice(0, 12).filter((x: any) => x && x.titolo).map((x: any) => ({
    titolo: s(x.titolo), autore: s(x.autore, 100), editore: x.editore ? s(x.editore, 60) : null,
    isbn: /^97[89]\d{10}$/.test(String(x.isbn || "").replace(/-/g, "")) ? String(x.isbn).replace(/-/g, "") : null,
    posizione: Number(x.posizione) > 0 && Number(x.posizione) < 100 ? Number(x.posizione) : null, simile_a: x.simile_a ? s(x.simile_a, 100) : null,
    voto: Number(x.voto) >= 1 && Number(x.voto) <= 5 ? Math.round(Number(x.voto) * 10) / 10 : null,
    copertina: /^https:\/\/(m\.media-amazon\.com|images-[a-z]+\.ssl-images-amazon\.com)\/images\/[^\s"']+$/.test(String(x.copertina || "")) ? String(x.copertina) : null,
  }));
  if (conFelt) return { ok: true, fonte: "Classifica Feltrinelli · i più venduti di oggi", settimana: null, bestseller: felt, amazon: [], simili: pulisci(j.simili), costo: r.costo };
  return { ok: true, fonte: j.fonte ? s(j.fonte, 60) : null, settimana: j.settimana ? s(j.settimana, 60) : null, bestseller: pulisci(j.bestseller), amazon: [], simili: pulisci(j.simili), costo: r.costo };
}

// Citazioni: la foto di una pagina diventa testo, riga per riga, per scegliere la frase da tenere. Niente ricerche sul web.
async function pagina(b: any) {
  const img = String(b.immagine || "");
  if (!/^[A-Za-z0-9+/=]+$/.test(img) || img.length < 1000 || img.length > 7_000_000) return { ok: false, error: "foto non valida" };
  const key = Deno.env.get("LIBRERIA_ANTHROPIC_KEY") || Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) return { ok: false, error: "manca la chiave" };
  const prompt = "Questa è la foto di una pagina di un libro della nostra libreria di casa: vogliamo salvarne una frase tra le citazioni.\n"
    + "Trascrivi il testo stampato del corpo della pagina riga per riga, esattamente come è scritto (stesse parole, punteggiatura e accenti; una parola spezzata col trattino a fine riga riuniscila nella riga dove inizia).\n"
    + "Salta intestazioni, titoli correnti e note a piè di pagina. Se nella foto si vedono due pagine, trascrivi quella più leggibile.\n"
    + 'Rispondi SOLO con il JSON: {"pagina": numero di pagina stampato se si legge, altrimenti null, "righe": ["prima riga", "seconda riga", …]}';
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
    body: JSON.stringify({ model: MODELLO, max_tokens: 4000, output_config: { effort: "low" },
      messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: img } }, { type: "text", text: prompt }] }] }),
  });
  const j = await r.json();
  if (!r.ok) return { ok: false, error: j?.error?.message || "nessuna risposta" };
  const tin = Number(j?.usage?.input_tokens || 0), tout = Number(j?.usage?.output_tokens || 0);
  const costo = Math.round(((tin * PREZZO[0] + tout * PREZZO[1]) / 1e6) * 1000) / 1000;
  console.log(JSON.stringify({ pagina: { tin, tout, costo } }));
  const testo = (j.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
  const d = jsonDa(testo);
  const righe = (d && Array.isArray(d.righe) ? d.righe : []).map((x: any) => String(x || "").replace(/\s+/g, " ").trim().slice(0, 300)).filter(Boolean).slice(0, 80);
  if (!righe.length) return { ok: false, error: "non riesco a leggere il testo: riprova con più luce e la pagina dritta", costo };
  const n = Number(d.pagina);
  return { ok: true, pagina: n > 0 && n < 5000 ? Math.round(n) : null, righe, costo };
}

// Copertina: dalla foto si leggono titolo, autore ed editore, si trovano i quattro angoli per ritagliarla
// e, se serve, si cerca sul web l'edizione (ISBN, anno, pagine). Per i libri senza codice a barre.
// L'app raddrizza la foto partendo dall'angolo in alto a sinistra della copertina: qui gli angoli si rimettono
// nell'ordine della foto e poi si fa partire il giro dal lato dove sta la testa del titolo.
function nelVersoDiLettura(angoli: number[][] | null, verso: string, W: number, H: number): number[][] | null {
  const giri = ["alto", "destra", "basso", "sinistra"].indexOf(verso);
  if (giri < 0 || (!angoli && giri === 0)) return angoli;
  const p = angoli || (W && H ? [[0, 0], [W, 0], [W, H], [0, H]] : null);
  if (!p) return null;
  const cx = p.reduce((t, q) => t + q[0], 0) / 4, cy = p.reduce((t, q) => t + q[1], 0) / 4;
  const ord = [...p].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx)); // senso orario nella foto
  let da = 0;
  for (let i = 1; i < 4; i++) if (ord[i][0] + ord[i][1] < ord[da][0] + ord[da][1]) da = i;
  return [0, 1, 2, 3].map((i) => ord[(da + giri + i) % 4]);
}
async function copertina(b: any) {
  const img = String(b.immagine || "");
  if (!/^[A-Za-z0-9+/=]+$/.test(img) || img.length < 1000 || img.length > 7_000_000) return { ok: false, error: "foto non valida" };
  const W = Math.round(Number(b.larghezza) || 0), H = Math.round(Number(b.altezza) || 0);
  const cerca = b.cerca !== false;
  const testo = `Questa è la foto della copertina di un libro della nostra libreria di casa (foto di ${W}×${H} pixel).\n`
    + `1) Leggi dalla copertina: titolo, sottotitolo, autore o autori, editore, collana e numero nella collana se ci sono.\n`
    + `2) Trova i quattro angoli della SOLA copertina anteriore (senza dorso, tavolo, dita o sfondo), in pixel della foto, nell'ordine in cui si VEDONO nella foto (non contano le scritte): in alto a sinistra, in alto a destra, in basso a destra, in basso a sinistra. Se la copertina riempie tutta la foto, usa gli angoli della foto.\n`
    + `   Il libro può essere fotografato di traverso o capovolto: in "verso" scrivi verso quale lato della FOTO punta la parte alta della copertina, cioè la testa delle lettere del titolo: "alto" (si legge dritto), "destra", "basso" (capovolto) o "sinistra". Guarda bene le lettere del titolo e le figure; un dorso scritto in verticale non conta.\n`
    + (cerca ? `3) Con una ricerca sul web (IBS, Feltrinelli, Mondadori Store, Amazon.it, Libraccio, il sito dell'editore) trova l'edizione italiana DI CARTA che corrisponde a questa copertina: ISBN-13 del libro cartaceo (mai quello dell'ebook o dell'audiolibro), anno di questa edizione, numero di pagine. Se è un vecchio volume senza ISBN (Oscar Mondadori anni '70, volumi da edicola) indica almeno l'anno se lo trovi, e isbn null.\n` : `3) Non cercare sul web.\n`)
    + `Non inventare: quello che non sai mettilo null.\n`
    + `Rispondi SOLO con il JSON: {"titolo", "sottotitolo", "autori" (separati da virgola), "editore" (senza la parola Editore), "collana", "numero", "anno", "isbn", "pagine", "lingua" (it, en…), "angoli": [[x,y],[x,y],[x,y],[x,y]], "verso": "alto"|"destra"|"basso"|"sinistra"}`;
  const content = [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: img } }, { type: "text", text: testo }];
  const r = await chiedi(content, cerca ? 2 : 0, 0);
  if (r.err) return { ok: false, error: r.err };
  const j = jsonDa(r.testo);
  if (!j || !j.titolo) return { ok: false, error: "non riesco a leggere la copertina: riprova con più luce e il libro dritto", costo: r.costo };
  let angoli: number[][] | null = null;
  if (Array.isArray(j.angoli) && j.angoli.length === 4 && j.angoli.every((p: any) => Array.isArray(p) && p.length === 2 && p.every((v: any) => Number.isFinite(Number(v))))) {
    angoli = j.angoli.map((p: any) => [Math.max(0, Math.min(W || 1e5, Math.round(Number(p[0])))), Math.max(0, Math.min(H || 1e5, Math.round(Number(p[1]))))]);
  }
  angoli = nelVersoDiLettura(angoli, String(j.verso || "").toLowerCase().trim(), W, H);
  const isbn = String(j.isbn || "").replace(/[- ]/g, "");
  const libro = {
    titolo: s(j.titolo, 200), sottotitolo: j.sottotitolo ? s(j.sottotitolo, 200) : null, autori: j.autori ? s(j.autori, 200) : null,
    editore: j.editore ? s(j.editore, 80).replace(/\s+Editore$/i, "") : null, collana: j.collana ? s(j.collana, 80) : null,
    numero: Number(j.numero) > 0 && Number(j.numero) < 10000 ? Number(j.numero) : null,
    anno: /^\d{4}$/.test(String(j.anno)) ? String(j.anno) : null, isbn: /^97[89]\d{10}$/.test(isbn) ? isbn : null,
    pagine: Number(j.pagine) > 0 && Number(j.pagine) < 10000 ? Math.round(Number(j.pagine)) : null, lingua: j.lingua ? s(j.lingua, 5) : null,
  };
  return { ok: true, libro, angoli, costo: r.costo };
}

// Prezzi: il prezzo di copertina (una volta per libro) e, su richiesta, quello di oggi nei quattro negozi collegati.
const NEGOZI = ["Amazon", "IBS", "Feltrinelli", "Mondadori"];
async function prezzi(b: any) {
  const titolo = s(b.titolo, 200), autore = s(b.autore, 120), editore = s(b.editore, 80);
  const isbn = /^97[89]\d{10}$/.test(String(b.isbn || "")) ? String(b.isbn) : "";
  if (!titolo && !isbn) return { ok: false, error: "manca il libro" };
  const solo = b.solo_copertina === true;
  const chi = `«${titolo}»${autore ? " di " + autore : ""}${editore ? ", " + editore : ""}${isbn ? ", ISBN " + isbn : ""}`;
  const carta = `Conta SOLO il libro di carta nuovo in commercio in Italia: mai il prezzo dell'ebook, del Kindle, dell'audiolibro o dell'usato. `
    + (isbn ? `Attenzione: l'ISBN indicato può essere quello dell'ebook; in quel caso usa l'edizione cartacea dello stesso editore. ` : "")
    + `Se trovi solo il prezzo dell'ebook metti null.\n`;
  const prompt = solo
    ? `Trova il prezzo di copertina in euro (prezzo pieno dell'editore, senza sconti) dell'edizione italiana di carta del libro ${chi}. Basta una ricerca.\n` + carta
      + `Non inventare: se non lo trovi metti null.\nRispondi SOLO con il JSON: {"copertina": numero o null}`
    : `Libro: ${chi}.\nTrova il prezzo di OGGI di questa edizione, di carta (stesso ISBN se è quello del cartaceo), sui siti italiani di questi negozi: Amazon.it, IBS.it, lafeltrinelli.it, mondadoristore.it. Indica anche il prezzo di copertina (prezzo pieno dell'editore).\n`
      + carta + `Sii rapido: cerca l'ISBN o il titolo e usa i risultati; apri una pagina solo se il prezzo non si vede.\n`
      + `Per ogni negozio metti il prezzo in euro della versione cartacea nuova (non usato, non ebook) e l'indirizzo della pagina del libro; se non lo trovi metti prezzo null. Non inventare.\n`
      + `Rispondi SOLO con il JSON: {"copertina": numero o null, "negozi": [{"negozio": "Amazon"|"IBS"|"Feltrinelli"|"Mondadori", "prezzo": numero o null, "url": indirizzo o null}]}`;
  const r = await chiedi(prompt, solo ? 1 : 4, solo ? 0 : 2);
  if (r.err) return { ok: false, error: r.err };
  const j = jsonDa(r.testo);
  if (!j) return { ok: false, error: "risposta non leggibile", costo: r.costo };
  const euro = (v: any) => { const n = Number(String(v ?? "").replace(",", ".")); return n > 0 && n < 1000 ? Math.round(n * 100) / 100 : null; };
  const copertina = euro(j.copertina);
  const dominio: Record<string, RegExp> = { Amazon: /^https:\/\/(www\.)?amazon\.it\//, IBS: /^https:\/\/(www\.)?ibs\.it\//, Feltrinelli: /^https:\/\/(www\.)?lafeltrinelli\.it\//, Mondadori: /^https:\/\/(www\.)?mondadoristore\.it\// };
  const negozi = solo ? [] : NEGOZI.map((n) => {
    const x = (Array.isArray(j.negozi) ? j.negozi : []).find((y: any) => String(y?.negozio || "").toLowerCase().startsWith(n.toLowerCase().slice(0, 4)));
    const prezzo = euro(x?.prezzo);
    const url = x && dominio[n].test(String(x.url || "")) ? String(x.url).slice(0, 400) : null;
    return { negozio: n, prezzo, url, sconto: prezzo && copertina && prezzo < copertina ? Math.round((1 - prezzo / copertina) * 100) : null };
  });
  return { ok: true, copertina, negozi, costo: r.costo };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return out({ ok: false, error: "solo POST" }, 405);
  try {
    if (!(await membro(req.headers.get("Authorization") || ""))) return out({ ok: false, error: "accesso non valido" }, 401);
    const b = await req.json().catch(() => ({}));
    if (b.azione === "autore") return out(await autore(b));
    if (b.azione === "scopri") return out(await scopri(b));
    if (b.azione === "pagina") return out(await pagina(b));
    if (b.azione === "copertina") return out(await copertina(b));
    if (b.azione === "prezzi") return out(await prezzi(b));
    return out({ ok: false, error: "azione sconosciuta" }, 400);
  } catch (e) { return out({ ok: false, error: String((e as Error).message || e).slice(0, 300) }, 500); }
});
