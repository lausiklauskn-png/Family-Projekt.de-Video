#!/usr/bin/env node
/* Probe ohne Browser: Liste, Teile, Grenzen, Schale — und das Werkzeug in einer Wegwerf-Kopie.
 *
 *   node tests/smoke.mjs
 *
 * Drei Ausgänge, nicht zwei:
 *   ✓ grün        die Zusicherung hält
 *   ✗ ROT         sie hält nicht — nur das zählt als Befund (Rückgabe 1)
 *   ⊘ nicht lauffähig  ein Werkzeug fehlt (ffmpeg) — ungeprüft, nicht grün (Rückgabe 2)
 *
 * Die Prüfung der Liste nimmt die ECHTE Funktion gueltig() aus assets/laden.js,
 * nicht einen Nachbau: zwei Fassungen derselben Regel laufen auseinander. */
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, truncateSync, openSync, closeSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const WURZEL = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const NODE = process.execPath;
let gruen = 0, rot = 0, stumm = 0;
function ok(name, bedingung, mehr) {
  if (bedingung) { gruen++; console.log("  ✓ " + name); }
  else { rot++; console.log("  ✗ ROT: " + name + (mehr !== undefined ? "  → " + mehr : "")); }
}
function nichtLauffaehig(name, grund) { stumm++; console.log("  ⊘ nicht lauffähig: " + name + " — " + grund); }
function kopf(t) { console.log("\n" + t); }
const sha = (b) => createHash("sha256").update(b).digest("hex");
const lesen = (p) => readFileSync(join(WURZEL, p), "utf8");

/* ── die echte gueltig() aus der Seite holen ── */
function seitenFunktion(quelle, name) {
  const start = quelle.indexOf("function " + name + "(");
  if (start < 0) return null;
  let tiefe = 0, i = quelle.indexOf("{", start);
  for (; i < quelle.length; i++) {
    if (quelle[i] === "{") tiefe++;
    else if (quelle[i] === "}" && --tiefe === 0) break;
  }
  return quelle.slice(start, i + 1);
}
const ladenQuelle = lesen("assets/laden.js");
const kennungZeile = (ladenQuelle.match(/var KENNUNG = (\/[^\n]+\/);/) || [])[1];
const gueltigText = seitenFunktion(ladenQuelle, "gueltig");
let gueltig = null;
try {
  gueltig = vm.runInNewContext("var KENNUNG = " + kennungZeile + ";\n" + gueltigText + "\ngueltig;");
} catch (e) { /* unten als ROT gemeldet */ }

kopf("A · die Prüfung der Liste in der Seite");
ok("gueltig() steht in assets/laden.js und lässt sich laden", typeof gueltig === "function");
const werkzeugQuelle = lesen("tools/video-aufnehmen.mjs");
const kennungWerkzeug = (werkzeugQuelle.match(/export const KENNUNG = (\/[^\n]+\/);/) || [])[1];
ok("Seite und Werkzeug prüfen die Kennung mit DERSELBEN Regel", kennungZeile && kennungZeile === kennungWerkzeug, kennungZeile + " ⟷ " + kennungWerkzeug);

const liste = JSON.parse(lesen("videos.json"));
const videos = Array.isArray(liste.videos) ? liste.videos : [];
ok("videos.json trägt eine Liste „videos“", Array.isArray(liste.videos));
ok("mindestens ein Video in der Liste (sonst misst der Rest nichts)", videos.length > 0, videos.length);

if (typeof gueltig === "function" && videos.length) {
  const muster = JSON.parse(JSON.stringify(videos[0]));
  const kaputt = (aendern) => { const v = JSON.parse(JSON.stringify(muster)); aendern(v); return v; };
  ok("das echte Muster ist gültig (sonst misst die Gegenrichtung nichts)", gueltig(muster));
  const faelle = [
    ["Kennung mit Großbuchstaben", (v) => { v.id = "Werbevideo"; }],
    ["Kennung mit Schrägstrich (Pfad!)", (v) => { v.id = "../geheim"; }],
    ["Titel fehlt", (v) => { delete v.titel; }],
    ["Teile fehlen", (v) => { v.teile = []; }],
    ["101 Teile", (v) => { v.teile = Array.from({ length: 101 }, () => ({ groesse: 1, sha256: "a".repeat(64) })); v.groesse = 101; }],
    ["ein Teil mit Größe 0", (v) => { v.teile[0].groesse = 0; }],
    ["ein Teil mit krummer Größe", (v) => { v.teile[0].groesse += 0.5; v.groesse += 0.5; }],
    ["Teil-Prüfsumme kein Hex", (v) => { v.teile[0].sha256 = "z".repeat(64); }],
    ["Summe der Teile ≠ Gesamtgröße", (v) => { v.groesse += 1; }],
    ["Gesamt-Prüfsumme fehlt", (v) => { delete v.sha256; }],
    ["Dateiname ohne .mp4", (v) => { v.dateiname = "video.exe"; }]
  ];
  for (const [name, f] of faelle) ok("abgewiesen: " + name, !gueltig(kaputt(f)));
}

kopf("B · jedes Video der Liste, Teil für Teil auf der Platte");
const ids = new Set();
let davor = null;
for (const v of videos) {
  ok(`${v.id}: gültig nach der Regel der Seite`, typeof gueltig === "function" && gueltig(v));
  ok(`${v.id}: Kennung kommt nur einmal vor`, !ids.has(v.id)); ids.add(v.id);
  if (davor !== null) ok(`${v.id}: die Liste steht neueste zuerst`, String(davor) >= String(v.aufgenommen), davor + " vor " + v.aufgenommen);
  davor = v.aufgenommen;
  const ordner = join(WURZEL, "videos", v.id);
  ok(`${v.id}: Ordner videos/${v.id}/ ist da`, existsSync(ordner));
  if (!existsSync(ordner)) continue;
  const ganz = createHash("sha256");
  let alleTeile = true, falsch = [];
  v.teile.forEach((t, i) => {
    const p = join(ordner, "teil-" + String(i).padStart(2, "0") + ".bin");
    if (!existsSync(p)) { alleTeile = false; falsch.push(i + " fehlt"); return; }
    const b = readFileSync(p);
    ganz.update(b);
    if (b.length !== t.groesse) falsch.push(i + " Größe " + b.length + "≠" + t.groesse);
    else if (sha(b) !== t.sha256) falsch.push(i + " Prüfsumme");
  });
  ok(`${v.id}: alle ${v.teile.length} Teile da, Größe und Prüfsumme stimmen`, alleTeile && !falsch.length, falsch.join(", "));
  ok(`${v.id}: die zusammengesetzten Teile ergeben die Gesamt-Prüfsumme`, alleTeile && ganz.digest("hex") === v.sha256);
  const erwartet = new Set(v.teile.map((_, i) => "teil-" + String(i).padStart(2, "0") + ".bin"));
  if (v.vorschau) erwartet.add("vorschau.jpg");
  if (v.vorschauFilm) erwartet.add("vorschau.mp4");
  const fremd = readdirSync(ordner).filter((n) => !erwartet.has(n));
  ok(`${v.id}: keine überzähligen Dateien im Ordner`, !fremd.length, fremd.join(", "));
  if (v.vorschau) {
    ok(`${v.id}: Vorschaubild liegt im eigenen Ordner`, v.vorschau === `videos/${v.id}/vorschau.jpg`, v.vorschau);
    const p = join(WURZEL, v.vorschau);
    const kopfBytes = existsSync(p) ? readFileSync(p).subarray(0, 3) : Buffer.alloc(0);
    ok(`${v.id}: Vorschaubild ist ein JPEG unter 2 MB`, kopfBytes.equals(Buffer.from([0xff, 0xd8, 0xff])) && statSync(p).size < 2e6);
  }
  if (v.vorschauFilm) {
    const vf = v.vorschauFilm, p = join(WURZEL, vf.pfad || "");
    ok(`${v.id}: Vorschaufilm liegt im eigenen Ordner`, vf.pfad === `videos/${v.id}/vorschau.mp4`, vf.pfad);
    const fb = existsSync(p) ? readFileSync(p) : Buffer.alloc(0);
    ok(`${v.id}: Vorschaufilm höchstens 14 MB, Größe stimmt`, fb.length > 0 && fb.length <= 14e6 && fb.length === vf.groesse, fb.length + " / " + vf.groesse);
    ok(`${v.id}: Vorschaufilm-Prüfsumme stimmt`, fb.length > 0 && sha(fb) === vf.sha256);
    ok(`${v.id}: Vorschaufilm ist ein MP4 (ftyp)`, fb.subarray(4, 8).toString("latin1") === "ftyp");
  }
}
const ordnerOhneEintrag = existsSync(join(WURZEL, "videos")) ? readdirSync(join(WURZEL, "videos")).filter((n) => !ids.has(n)) : [];
ok("kein Ordner unter videos/ ohne Eintrag in der Liste", !ordnerOhneEintrag.length, ordnerOhneEintrag.join(", "));

kopf("C · Grenzen von GitHub Pages");
const werkzeug = await import(join(WURZEL, "tools/video-aufnehmen.mjs"));
const gross = [];
(function lauf(o) {
  for (const e of readdirSync(o, { withFileTypes: true })) {
    if (o === WURZEL && (e.name === ".git" || e.name === "node_modules")) continue;
    const p = join(o, e.name);
    if (e.isDirectory()) lauf(p); else if (statSync(p).size > werkzeug.DATEI_MAX) gross.push(p.slice(WURZEL.length + 1));
  }
})(WURZEL);
ok("keine Datei über 50 MB (GitHub warnt ab 50, lehnt ab 100 ab)", !gross.length, gross.join(", "));
const seite = werkzeug.seitenGroesse();
ok(`die Seite ist höchstens 1 GB groß (${(seite / 1e6).toFixed(1)} MB)`, seite <= werkzeug.SEITE_MAX);
if (seite > werkzeug.SEITE_WARNUNG) console.log("  ⚠ die Seite nähert sich der Grenze von 1 GB.");

kopf("D · die Schale: Versionen, Vorrat, Symbole");
const html = lesen("index.html");
const sw = lesen("sw.js");
const manifest = JSON.parse(lesen("manifest.webmanifest"));
const schale = (sw.match(/const SCHALE = \[([\s\S]*?)\];/) || [])[1];
const schaleListe = schale ? [...schale.matchAll(/"([^"]+)"/g)].map((m) => m[1]) : [];
ok("sw.js trägt eine SCHALE-Liste", schaleListe.length > 3, schaleListe.length);
const imHtml = [...html.matchAll(/(?:href|src)="([^"#]+\?v=\d+)"/g)].map((m) => m[1]);
ok("index.html holt Stil, Skript und Symbole mit ?v=", imHtml.length >= 4, imHtml.join(" "));
const fehltImVorrat = imHtml.filter((u) => !schaleListe.includes(u));
ok("jede ?v=-Adresse der Seite steht wortgleich im Vorrat (sonst holt der Worker eine andere Datei)", !fehltImVorrat.length, fehltImVorrat.join(" "));
const fehltDatei = schaleListe.filter((u) => u !== "./" && !existsSync(join(WURZEL, u.split("?")[0])));
ok("jede Datei aus SCHALE liegt im Depot", !fehltDatei.length, fehltDatei.join(" "));
ok("CACHE_VERSION beginnt mit fp-videos- (⟳ räumt nur diese Vorräte)", /const CACHE_VERSION = "fp-videos-v\d+";/.test(sw));
ok("der Worker legt nichts aus videos/ und videos.json ab", /rest\.startsWith\("videos\/"\) \|\| rest === "videos\.json"\) return;/.test(sw));
ok("kein videos/-Eintrag im Installations-Vorrat", !schaleListe.some((u) => u.startsWith("videos")));
ok("Manifest: als eigene App (display standalone)", manifest.display === "standalone");
ok("Manifest: Start und Bereich sind diese Seite", manifest.start_url === "./" && manifest.scope === "./");
/* Die Kennung, gerechnet wie Chrome (Klaus 2026-10-18, chrome://webapks am Tablet): `id` wird gegen
 * den URSPRUNG der start_url aufgelöst, nicht gegen den App-Ordner. `"./"` wird damit zu
 * https://lausiklauskn-png.github.io/ — für JEDE App dort, und Chrome hielt zehn Apps für eine
 * („bereits installiert", dann „App konnte nicht geöffnet werden"). */
const BASIS = "https://lausiklauskn-png.github.io/Family-Projekt.de-Video/";   // Repo-Name wie im github.io-Pfad
const kennung = (m, mu) => { const s = new URL(m.start_url || ".", mu); return new URL(m.id !== undefined ? m.id : s.href, s.origin).href; };
const bereich = (m, mu) => new URL(m.scope || ".", new URL(m.start_url || ".", mu)).href;
const mu = BASIS + "manifest.webmanifest";
ok("Rechnung wie Chrome: \"./\" wird zur Wurzel des Ursprungs (der Befund)", kennung({ id: "./", start_url: "./" }, mu) === "https://lausiklauskn-png.github.io/");
ok("Rechnung wie Chrome: \"/Family-Projekt.de-Video/\" bleibt im App-Ordner", kennung({ id: "/Family-Projekt.de-Video/", start_url: "./" }, mu) === BASIS);
ok("Rechnung wie Chrome: ohne id gilt die start_url", kennung({ start_url: "./" }, mu) === BASIS);
const appId = kennung(manifest, mu);
ok("Manifest: trägt eine eigene id", typeof manifest.id === "string" && manifest.id.length > 0, manifest.id);
ok("Manifest: die id liegt im Bereich der App, nicht an der Wurzel von github.io", appId.startsWith(bereich(manifest, mu)), appId + " gegen " + bereich(manifest, mu));
const icons = manifest.icons || [];
ok("Manifest: Symbole 192, 512 und maskable", ["192x192", "512x512"].every((s) => icons.some((i) => i.sizes === s)) && icons.some((i) => i.purpose === "maskable"));
const fehltIcon = icons.filter((i) => !existsSync(join(WURZEL, i.src.split("?")[0])));
ok("jedes Symbol aus dem Manifest liegt im Depot", !fehltIcon.length, fehltIcon.map((i) => i.src).join(" "));
const pngGroesse = (p) => { const b = readFileSync(join(WURZEL, p)); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
const falscheMasse = icons.filter((i) => { const [w, h] = pngGroesse(i.src.split("?")[0]); return i.sizes !== w + "x" + h; });
ok("jedes Symbol hat die Größe, die das Manifest nennt", !falscheMasse.length, falscheMasse.map((i) => i.src).join(" "));
ok(".nojekyll liegt da (sonst lässt Pages Ordner mit _ weg)", existsSync(join(WURZEL, ".nojekyll")));
/* gemessen wird der CODE, nicht der Erklär-Kommentar, der das Wort nennt */
const ladenCode = ladenQuelle.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
ok("Texte aus der Liste gehen nie über innerHTML", !/innerHTML|outerHTML|insertAdjacentHTML/.test(ladenCode));

kopf("D2 · drei Lade-Wege und die Ladeschau");
const lsQuelle = existsSync(join(WURZEL, "assets/ladeschau.js")) ? readFileSync(join(WURZEL, "assets/ladeschau.js"), "utf8") : "";
const indexQ = readFileSync(join(WURZEL, "index.html"), "utf8");
ok("vier Lade-Knöpfe in der Vorlage (schlicht, Hintergrundbilder, Werbeschau, Vorschaufilm)", ["laden", "laden-bilder", "laden-schau", "laden-film"].every((n) => indexQ.includes(`data-knopf="${n}"`)));
ok("der Film-Knopf ist in der Vorlage verborgen (erscheint nur mit vorschauFilm)", /data-knopf="laden-film" hidden/.test(indexQ));
ok("laden.js prüft den Vorschaufilm (Pfad, Größe ≤ 14 MB, SHA) bevor der Knopf erscheint", /function filmGueltig/.test(ladenQuelle) && /filmKnopf\.hidden = !mitFilm/.test(ladenQuelle));
{
  const m = ladenQuelle.match(/function filmGueltig\(v\) \{[\s\S]*?\n  \}/);
  let fg = null; try { fg = m && new Function(m[0] + "; return filmGueltig;")(); } catch (_e) {}
  const H = "a".repeat(64), gut = { id: "x-1", vorschauFilm: { pfad: "videos/x-1/vorschau.mp4", groesse: 5, sha256: H } };
  const mit = (f) => ({ id: "x-1", vorschauFilm: Object.assign({}, gut.vorschauFilm, f) });
  ok("filmGueltig nimmt den eigenen Vorschaufilm an", !!fg && fg(gut) === true);
  ok("filmGueltig weist fremde Pfade, zu große Dateien und kaputte Prüfsummen ab", !!fg &&
    [mit({ pfad: "https://fremd.example/x.mp4" }), mit({ pfad: "videos/y-2/vorschau.mp4" }), mit({ pfad: "videos/x-1/../../x.mp4" }),
     mit({ groesse: 14000001 }), mit({ groesse: 0 }), mit({ sha256: "zz" }), { id: "x-1", vorschauFilm: null }].every((v) => fg(v) === false));
}
ok("Ladeschau kennt den Film-Modus und hält das Finale bis zum letzten Teil", /art === "film"/.test(lsQuelle) && /S\.alle = n >= S\.N/.test(lsQuelle));
ok("assets/ladeschau.js liegt da und nimmt den Ordner aus LADESCHAU_BASIS", /var B = window\.LADESCHAU_BASIS \|\| "ls\/";/.test(lsQuelle));
ok("laden.js holt die Schau aus assets/ls/", /LADESCHAU_BASIS = "assets\/ls\/"/.test(ladenQuelle));
const lsDateien = existsSync(join(WURZEL, "assets/ls")) ? readdirSync(join(WURZEL, "assets/ls")) : [];
ok("assets/ls/ trägt Hintergrundbilder und Musik", lsDateien.some((n) => /^bg-.*\.jpg$/.test(n)) && lsDateien.includes("musik.mp3"), lsDateien.length + " Dateien");
ok("keine .wav und keine Datei über 50 MB in assets/ls/", lsDateien.every((n) => !/\.wav$/i.test(n) && statSync(join(WURZEL, "assets/ls", n)).size < 50e6));
ok("Ladeschau und ls/ stehen NICHT im Installations-Vorrat (erst auf Tipp)", !schaleListe.some((u) => /ladeschau|assets\/ls\//.test(u)));
/* Klaus 2026-10-02: „ruckelt an den Rändern" · „Hintergrundbilder … milchig" */
// Gemessen wird jede Regel, nicht eine bestimmte: die erste Fassung suchte nur an
// `.fassung` — eine Klasse, die es auf der Seite gar nicht gibt (Gegenprobe RUCKELN, 2026-10-02).
const weich = (lsQuelle.match(/[^{}]*\{[^}]*backdrop-filter[^}]*\}/g) || []).map((r) => r.slice(0, r.indexOf("{")).trim());
ok("Ladeschau: kein Weichzeichner (backdrop-filter) über der laufenden Schau — nur der kleine Musik-Knopf", weich.every((sel) => sel === "#ls-musik"), JSON.stringify(weich));
ok("Ladeschau: Hintergrund ragt nicht über den Rand (inset:0) und schiebt nicht seitlich", /\.ls-bild\{position:absolute;inset:0;/.test(lsQuelle) && !/lsKen\{[^}]*translate/.test(lsQuelle));
ok("Ladeschau: das Korn steht still", !/\.ls-korn\{[^}]*animation/.test(lsQuelle));
ok("Ladeschau: nur sichtbare Bilder bekommen eine eigene Ebene", /\.ls-bild\{[^}]*visibility:hidden/.test(lsQuelle) && !/\.ls-bild\{[^}]*will-change/.test(lsQuelle));
function jpegBreite(datei) { const b = readFileSync(datei); for (let i = 2; i < b.length - 9; ) { if (b[i] !== 0xff) return 0; const m = b[i + 1], l = b.readUInt16BE(i + 2); if (m >= 0xc0 && m <= 0xc2) return b.readUInt16BE(i + 7); i += 2 + l; } return 0; }
const bgBreiten = (lsQuelle.match(/var BILDER = \[([^\]]*)\]/) || ["", ""])[1].split(",").map((x) => x.trim().replace(/"/g, "")).filter(Boolean).map((n) => [n, existsSync(join(WURZEL, "assets/ls", n + ".jpg")) ? jpegBreite(join(WURZEL, "assets/ls", n + ".jpg")) : 0]);
ok("Ladeschau: jedes Hintergrundbild ist mindestens 1920 px breit (scharf am Tablet)", bgBreiten.length === 8 && bgBreiten.every(([, w]) => w >= 1920), JSON.stringify(bgBreiten));
// Scanner (Klaus 2026-10-02): einer je Bild, nur ↓ oder ←, keine Kreis- oder Schräg-Scanner mehr
ok("Scanner: nur zwei Richtungen (von oben nach unten, von rechts nach links)", /var SCAN_ARTEN = \["runter", "links"\];/.test(lsQuelle));
ok("Scanner: kein Kreis- oder Schräg-Scanner mehr", !/ls-scan\.(ring|schraeg)|"kreis", "schraeg"/.test(lsQuelle));
ok("node --check assets/ladeschau.js", spawnSync(NODE, ["--check", join(WURZEL, "assets/ladeschau.js")]).status === 0);

kopf("D3 · Abspielen: Kern und Seite");
const kernQ = existsSync(join(WURZEL, "assets/abspielen-kern.js")) ? lesen("assets/abspielen-kern.js") : "";
const abQ = existsSync(join(WURZEL, "assets/abspielen.js")) ? lesen("assets/abspielen.js") : "";
const swQ = lesen("sw.js");
ok("der Abspiel-Kern liegt da und steht im Vorrat", kernQ.length > 0 && schaleListe.some((u) => /^assets\/abspielen-kern\.js\?v=\d+$/.test(u)));
ok("sw.js holt den Kern mit derselben ?v= wie der Vorrat", (() => { const m = /importScripts\("(assets\/abspielen-kern\.js\?v=\d+)"\)/.exec(swQ); return !!m && schaleListe.includes(m[1]); })());
ok("sw.js beantwortet die Abspiel-Adresse über den Kern", /self\.FPAbspielKern\.antwort\(req, abs\[1\]/.test(swQ));
ok("der Kern legt nichts in die Cache Storage", kernQ.length > 0 && !/caches\./.test(kernQ));
ok("der Kern antwortet mit no-store", /"Cache-Control": "no-store"/.test(kernQ));
ok("höchstens drei Teile im Arbeitsspeicher", /var TEIL_MAX = 3;/.test(kernQ) && /while \(teile\.size > TEIL_MAX\)/.test(kernQ));
ok("abspielen.js liest Quelle, Weg, Worker und Herunterladen aus Marken", ["videoQuelle", "videoWeg", "videoSw", "videoLaden"].every((n) => abQ.includes("M." + n)));
ok("abspielen.js setzt Texte nie über innerHTML", abQ.length > 0 && !/innerHTML/.test(abQ));
ok("abspielen.html lädt abspielen.js mit derselben ?v= wie der Vorrat", (() => { const h = existsSync(join(WURZEL, "abspielen.html")) ? lesen("abspielen.html") : ""; const m = /src="(assets\/abspielen\.js\?v=\d+)"/.exec(h); return !!m && schaleListe.includes(m[1]); })());
/* Der Spieler für einen fremden Rahmen (family-projekt.de, Startseite). Seine
   Wirkung misst family-project im echten Browser; hier steht, was ohne Browser geht. */
const raQ = existsSync(join(WURZEL, "assets/abspielen-rahmen.js")) ? lesen("assets/abspielen-rahmen.js") : "";
ok("abspielen-rahmen.js: node --check", raQ.length > 0 && spawnSync(NODE, ["--check", join(WURZEL, "assets/abspielen-rahmen.js")]).status === 0);
ok("abspielen-rahmen.js setzt Texte nie über innerHTML", raQ.length > 0 && !/innerHTML/.test(raQ));
ok("abspielen-rahmen.js lädt vor dem Tipp nichts: preload none, die Quelle erst in quelle()",
  /setAttribute\("preload", "none"\)/.test(raQ) && (raQ.match(/vid\.src = /g) || []).length === 1 && /function quelle\(/.test(raQ));
ok("abspielen-rahmen.js: Stopp nimmt die Quelle weg (jedes Laden hört auf)", /vid\.removeAttribute\("src"\);\s*try \{ vid\.load\(\); \}/.test(raQ));
ok("abspielen-rahmen.js liest alles Seitenabhängige aus Marken am Behälter",
  ["data-video-id", "data-video-fassungen", "data-video-weg", "data-video-sw", "data-video-quelle", "data-video-laden", "data-video-merken", "data-video-ausweich"].every((n) => raQ.includes('"' + n + '"')));
/* Klaus 2026-10-06: Rahmen in Videoform, am Ende zurück zum Bild, Punkte beim Laden.
   Gemessen wird es im Browser in family-project (smoke_werbevideo.mjs, B10–B12). */
ok("abspielen-rahmen.js: am Ende geht es zurück in die Grundansicht (ended → stoppe)",
  /addEventListener\("ended", function \(\) \{ if \(zustand !== "ruhe"\) stoppe\(\); \}\)/.test(raQ));
ok("abspielen-rahmen.js: außer Ruhe nimmt der Rahmen die Form des Videos an",
  /\.vr-rahmen:not\(\[data-vr-zustand=ruhe\]\)\{aspect-ratio:var\(--vr-format/.test(raQ) && /--vr-format", \(vid\.videoWidth \/ vid\.videoHeight\)/.test(raQ));
ok("abspielen-rahmen.js: Punkte im Kreis beim Laden, still bei weniger Bewegung",
  /melde\(t\(\)\.vorbereiten, false, true\)/.test(raQ) && /punkte\(warte\)/.test(raQ) && /prefers-reduced-motion:reduce\)\{\.vr-punkte\{animation:none/.test(raQ));
/* Die schlanke Leiste (Klaus 2026-10-06). Gemessen im Browser in family-project (B11). */
ok("abspielen-rahmen.js: die Leiste tritt beim Spielen nach LEISE_MS zurück",
  /var LEISE_MS = 2500, QUAL_MS = 2000;/.test(raQ) && /if \(leiseErlaubt\(\)\) rahmen\.setAttribute\("data-vr-leise", ""\); \}, LEISE_MS\);/.test(raQ));
ok("abspielen-rahmen.js: ein Tipp aufs Video holt die Leiste zurück, statt anzuhalten",
  /if \(rahmen\.hasAttribute\("data-vr-leise"\)\) \{ wach\(\); return; \}/.test(raQ));
ok("abspielen-rahmen.js: die Qualität verschwindet nach QUAL_MS",
  /qualUhr = setTimeout\(function \(\) \{ qual\.hidden = true; \}, QUAL_MS\);/.test(raQ));
ok("abspielen-rahmen.js: sichtbar steht nur weiter bei mm:ss, nicht der Name des Videos",
  /titel\.textContent = stelle > 0 \? T\.weiterBei \+ mmss\(stelle\) : "";/.test(raQ) && !/titel\.textContent = M\.titel/.test(raQ));
/* Die Leiste selbst ist unsichtbar (Klaus 2026-10-06: „der Container selber soll unsichtbar sein"). */
ok("abspielen-rahmen.js: die Leiste trägt keinen Hintergrund und keinen Schatten, nur die Knöpfe",
  /\.vr-leiste\{[^}]*background:transparent;box-shadow:none;/.test(raQ) && !/\.vr-leiste\{[^}]*background:rgba/.test(raQ) && /\.vr-uhr\{[^}]*text-shadow:/.test(raQ));
/* Klaus 2026-10-06: „lädt viel länger als 67 s und ruckelt", „die Punkte sind nicht zu sehen". */
ok("LADENPAUSE: abspielen-rahmen.js: ein Tipp auf Herunterladen hält das laufende Video an",
  /a\.addEventListener\("click", function \(\) \{ if \(zustand !== "ruhe" && !vid\.paused\) \{ vid\.pause\(\); merke\(\);/.test(raQ));
ok("HAENGT: die Seite bricht einen Teil ab, wenn die Leitung stillsteht, und zeigt den Stand im Teil",
  /var STILLE_MS = \d+;/.test(ladenQuelle) && /uhr = setTimeout\(function \(\) \{ still = true; eigen\.abort\(\); \}, STILLE_MS\)/.test(ladenQuelle) && /lesen\(antwort, t\.groesse, function \(da\) \{ wecken\(\); teilStand\(k, i, da\); \}\)/.test(ladenQuelle));
ok("HAENGT: der Kern bricht ebenso ab und lässt die Seite nicht auf einen hängenden Teil warten",
  /var b = await mitWaechter\(adr, t\.groesse, i\);/.test(kernQ) && /still = true; ctrl\.abort\(\);/.test(kernQ) && /Promise\.race\(\[p, spaet\]\)/.test(kernQ));
ok("TEILVORRAT: sw.js gibt einen Teil, den der Kern schon hält, aus dem Kern",
  /self\.FPAbspielKern\.ausVorrat\(req, tl\[1\], Number\(tl\[2\]\)/.test(swQ) && /function ausVorrat\(req, id, i, basis\) \{\s*var s = basis \+ "\|" \+ id \+ "#" \+ i;\s*if \(!teile\.has\(s\)\) return null;/.test(kernQ));
ok("PUNKTE: abspielen-rahmen.js: 24-px-Kreis, Punkte 5 px",
  /\.vr-punkte\{[^}]*width:24px;height:24px;/.test(raQ) && /\.vr-punkte i\{[^}]*width:5px;height:5px;/.test(raQ));
ok("PUNKTE: Rahmen und Abspielseite zeigen die Punkte mindestens 0,8 s",
  /var WARTE_MIN_MS = 800,/.test(raQ) && /const WARTE_MIN_MS = 800;/.test(abQ) && /"waiting", function \(\) \{ zeigeWarte\(true\);/.test(raQ) && /if \(!vid\.seeking\) \{ zeigeWarte\(false\); wach\(\); \}/.test(raQ) &&
  /"waiting", \(\) => \{ zeigeWarte\(true\);/.test(abQ) && /if \(vid\.seeking\) return;\s*zeigeWarte\(false\);/.test(abQ));
ok("node --check assets/abspielen-kern.js und assets/abspielen.js", ["assets/abspielen-kern.js", "assets/abspielen.js"].every((d) => spawnSync(NODE, ["--check", join(WURZEL, d)]).status === 0));

kopf("D4 · Kapitel: eine Regel in Seite und Werkzeug, Leiste, Sprungadressen");
const abHtml = existsSync(join(WURZEL, "abspielen.html")) ? lesen("abspielen.html") : "";
const abCode = abQ.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const grenzenSeite = (abQ.match(/const KAPITEL_MAX = (\d+), KAPITEL_TITEL_MAX = (\d+);/) || []).slice(1).map(Number);
ok("KAPITEL: Seite und Werkzeug haben dieselben Grenzen (höchstens 40 Kapitel, Titel höchstens 32 Zeichen)",
  grenzenSeite.length === 2 && grenzenSeite[0] === werkzeug.KAPITEL_MAX && grenzenSeite[1] === werkzeug.KAPITEL_TITEL_MAX && werkzeug.KAPITEL_MAX === 40 && werkzeug.KAPITEL_TITEL_MAX === 32,
  JSON.stringify(grenzenSeite) + " ⟷ " + werkzeug.KAPITEL_MAX + "," + werkzeug.KAPITEL_TITEL_MAX);
const kennungAb = (abQ.match(/const KENNUNG = (\/[^\n]+\/);/) || [])[1];
ok("KAPITEL: abspielen.js prüft Kennungen (Video und Kapitel) mit derselben Regel wie das Werkzeug", !!kennungAb && kennungAb === kennungWerkzeug, kennungAb + " ⟷ " + kennungWerkzeug);
let kapitelAus = null;
try {
  kapitelAus = vm.runInNewContext("const KENNUNG = " + kennungAb + "; const KAPITEL_MAX = " + grenzenSeite[0] + ", KAPITEL_TITEL_MAX = " + grenzenSeite[1] + ";\n" + seitenFunktion(abQ, "kapitelAus") + "\nkapitelAus;");
} catch (e) { /* unten als ROT gemeldet */ }
const pruefen = werkzeug.kapitelPruefen;
ok("KAPITEL: kapitelAus() steht in assets/abspielen.js, kapitelPruefen() im Werkzeug — beide lassen sich laden", typeof kapitelAus === "function" && typeof pruefen === "function");
if (typeof kapitelAus === "function" && typeof pruefen === "function") {
  /* Dieselben Listen an beide: das Werkzeug (schreibt) und die Seite (zeigt) müssen gleich urteilen. Länge des Videos: 60 s. */
  const DAUER = 60;
  const gut = [{ id: "anfang", t: 0, titel: "Anfang" }, { id: "scannen", t: 12.5, titel: "Scannen" }, { id: "schluss", t: 50, titel: "Schluss" }];
  const seite = (liste, dauer) => kapitelAus({ id: "x-1", dauer: dauer === undefined ? DAUER : dauer, kapitel: liste });
  const gleich = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  ok("KAPITEL: eine gute Liste nehmen Werkzeug und Seite an, unverändert (sonst misst die Gegenrichtung nichts)",
    pruefen(gut, DAUER).ok && gleich(pruefen(gut, DAUER).kapitel, gut) && gleich(Array.from(seite(gut)).map((k) => ({ id: k.id, t: k.t, titel: k.titel })), gut), JSON.stringify([pruefen(gut, DAUER), seite(gut)]));
  const viele = (n) => Array.from({ length: n }, (_, i) => ({ id: "k" + i, t: i, titel: "K " + i }));
  ok("KAPITEL: 40 Kapitel und ein Titel mit genau 32 Zeichen gehen durch",
    pruefen(viele(40), DAUER).ok && seite(viele(40)).length === 40 && pruefen([{ id: "lang", t: 1, titel: "x".repeat(32) }], DAUER).ok && seite([{ id: "lang", t: 1, titel: "x".repeat(32) }]).length === 1);
  const rand = [{ id: "rand", t: 1, titel: "  Scannen  " }];
  ok("KAPITEL: Leerzeichen am Rand des Titels fallen weg (Werkzeug und Seite)", pruefen(rand, DAUER).ok && pruefen(rand, DAUER).kapitel[0].titel === "Scannen" && seite(rand).length === 1 && seite(rand)[0].titel === "Scannen");
  ok("KAPITEL: das Werkzeug rundet die Zeit auf Millisekunden", pruefen([{ id: "krumm", t: 12.34567, titel: "Krumm" }], DAUER).kapitel[0].t === 12.346);
  const faelleK = [
    ["absteigende Zeiten", [gut[1], gut[0]]],
    ["zwei Kapitel zur selben Zeit", [gut[0], { id: "doppelt", t: 0, titel: "Noch eins" }]],
    ["ein Kapitel hinter dem Ende des Videos", [gut[0], { id: "spaet", t: 60, titel: "Zu spät" }]],
    ["negative Zeit", [{ id: "vorher", t: -1, titel: "Vorher" }]],
    ["Zeit als Text statt Zahl", [{ id: "text", t: "1:05", titel: "Text" }]],
    ["Zeit fehlt", [{ id: "ohne-zeit", titel: "Ohne Zeit" }]],
    ["Titel fehlt", [{ id: "ohne-titel", t: 3 }]],
    ["Titel leer", [{ id: "leer", t: 3, titel: "   " }]],
    ["Titel mit 33 Zeichen", [{ id: "lang", t: 3, titel: "x".repeat(33) }]],
    ["Titel mit Zeilenumbruch", [{ id: "umbruch", t: 3, titel: "Zwei\nZeilen" }]],
    ["Kennung fehlt", [{ t: 3, titel: "Ohne Kennung" }]],
    ["Kennung mit Großbuchstaben", [{ id: "Scannen", t: 3, titel: "Scannen" }]],
    ["Kennung mit Schrägstrich", [{ id: "a/b", t: 3, titel: "Pfad" }]],
    ["dieselbe Kennung zweimal", [gut[0], { id: "anfang", t: 9, titel: "Noch einmal" }]],
    ["41 Kapitel", viele(41)],
    ["ein Eintrag ist kein Objekt", [gut[0], "scannen"]],
    ["keine Liste", { id: "anfang", t: 0, titel: "Anfang" }]
  ];
  for (const [name, liste] of faelleK) {
    const w = pruefen(liste, DAUER), sa = seite(liste);
    ok("KAPITEL: abgewiesen von Werkzeug und Seite: " + name, w.ok === false && typeof w.grund === "string" && w.grund.length > 0 && sa.length === 0, JSON.stringify({ werkzeug: w.ok, seite: sa.length }));
  }
  /* Zwei gewollte Unterschiede: das Werkzeug ist am Eingang strenger. */
  const fremd = [{ id: "anfang", t: 0, titel: "Anfang", title: "Tippfehler" }];
  ok("KAPITEL: ein unbekanntes Feld lehnt das Werkzeug ab (Tippfehler), die Seite überliest es (eine Seite aus dem Vorrat verwirft keine neuere Liste)",
    pruefen(fremd, DAUER).ok === false && /unbekanntes Feld/.test(pruefen(fremd, DAUER).grund) && seite(fremd).length === 1);
  ok("KAPITEL: ohne gemessene Länge trägt das Werkzeug keine Kapitel ein (nichts geraten)", pruefen(gut, null).ok === false && /nicht gemessen/.test(pruefen(gut, null).grund));
  ok("KAPITEL: eine leere Liste heißt: keine Kapitel (Werkzeug nimmt sie an, die Seite zeigt keine Leiste)", pruefen([], DAUER).ok && pruefen([], DAUER).kapitel.length === 0 && seite([]).length === 0);
  /* die echte Liste */
  const mitKapiteln = videos.filter((v) => v.kapitel !== undefined);
  for (const v of mitKapiteln) {
    const w = pruefen(v.kapitel, v.dauer);
    ok(`${v.id}: die ${Array.isArray(v.kapitel) ? v.kapitel.length : "?"} Kapitel bestehen die Prüfung des Werkzeugs, so wie sie dastehen`, w.ok && w.kapitel.length > 0 && gleich(w.kapitel, v.kapitel), w.grund);
    ok(`${v.id}: die Kapitel bestehen die Prüfung der Seite`, kapitelAus(v).length === v.kapitel.length);
  }
  console.log(`  · ${mitKapiteln.length} von ${videos.length} Videos der Liste tragen Kapitel`);
}
ok("KAPITEL: abspielen.html trägt die Leiste verborgen (sie erscheint nur mit Kapiteln) — als benannte Werkzeugleiste, die Marken stumm",
  /<section class="kapitel" id="ab-kapitel" aria-labelledby="ab-kapitel-kopf" hidden>/.test(abHtml) && /id="ab-kapitel-leiste" role="toolbar" aria-labelledby="ab-kapitel-kopf"/.test(abHtml) &&
  /id="ab-marken" aria-hidden="true" hidden/.test(abHtml));
ok("KAPITEL: der Titel eines Kapitels geht über textContent auf den Knopf", /t\.textContent = k\.titel;/.test(abQ));
ok("KAPITEL: abspielen.js rollt nur die Leiste, nie die Seite (kein scrollIntoView)", /kapLeiste\.scrollTo\(\{ left: links,/.test(abCode) && !/scrollIntoView/.test(abCode));
/* Die Sprungadressen stecken später fest in ausgelieferten Apps: die Namen stehen hier, die Wirkung misst die Browser-Probe. */
ok("KAPITEL: Sprungadresse — die zugesagten Namen id, kapitel und t stehen so im Skript",
  /new URLSearchParams\(location\.search\)\.get\("id"\)/.test(abCode) && /const k = suche\.get\("kapitel"\), t = suche\.get\("t"\);/.test(abCode) && /u\.searchParams\.set\("kapitel", kapitelKennung\)/.test(abCode));
const imAb = [...abHtml.matchAll(/(?:href|src)="([^"#]+\?v=\d+)"/g)].map((m) => m[1]);
const abFehlt = imAb.filter((u) => !schaleListe.includes(u));
ok("abspielen.html: jede ?v=-Adresse steht wortgleich im Vorrat (Stil, Skript, Symbole)", imAb.length >= 4 && !abFehlt.length, abFehlt.join(" ") || imAb.join(" "));

kopf("D4b · Abschnitt-Modus: ein Kapitel für sich (…&kapitel=<kennung>&abschnitt=1)");
{
  const stilAb = lesen("assets/stil.css");
  ok("ABSCHNITT: abspielen.html trägt die drei Knöpfe verborgen — als benannte Gruppe, hinter der Bedienung",
    /<div class="abschnitt-leiste" id="ab-abschnitt" role="group" aria-label="Dieses Kapitel" hidden>/.test(abHtml) &&
    ["ab-nochmal", "ab-weiter", "ab-ganz"].every((id) => abHtml.includes('<button type="button" class="abschnitt-knopf" id="' + id + '">')) &&
    abHtml.indexOf('id="ab-voll"') > 0 && abHtml.indexOf('id="ab-voll"') < abHtml.indexOf('id="ab-abschnitt"'));
  ok("ABSCHNITT: die Zeile für den Titel des Videos steht verborgen über der Überschrift", /<p class="abschnitt-film" id="ab-film" hidden><\/p>\s*<h1 id="ab-titel">/.test(abHtml));
  ok("ABSCHNITT: der Modus gilt nur mit abschnitt=1 (genau dieser Wert), beim gefragten Video und mit einem Kapitel, das es kennt",
    /if \(such\.get\("abschnitt"\) === "1" && \(!gefragt \|\| v\.id === gefragt \|\| ersetztDurch\)\) \{\s*const nr = kapitel\.findIndex\(\(k\) => k\.id === such\.get\("kapitel"\)\);\s*if \(nr >= 0\) abschnittAn\(nr, false\);/.test(abQ));
  const vorhalt = Number((abQ.match(/const ABSCHNITT_VORHALT = ([0-9.]+)/) || [])[1]);
  ok(`ABSCHNITT: der Halt liegt ${vorhalt} s vor dem nächsten Kapitel — mehr als die 1,3 s, die der Übergang zum nächsten Bild früher beginnt (an den fünf Erklärvideos gemessen), und höchstens 2 s`, vorhalt >= 1.35 && vorhalt <= 2, String(vorhalt));
  ok("ABSCHNITT: Titel von Kapitel und Video gehen über textContent in die Seite",
    /abFilm\.textContent = k \? filmTitel : "";/.test(abQ) && /abWeiterTitel\.textContent = naechstes \? naechstes\.titel : "";/.test(abQ) && /\$\("ab-titel"\)\.textContent = k\.titel;/.test(abQ));
  ok("ABSCHNITT: im Modus lädt der Browser vor dem Tipp nicht auf Vorrat (preload=metadata — nur mit abschnitt=1, vor der Quelle gesetzt)",
    /if \(new URLSearchParams\(location\.search\)\.get\("abschnitt"\) === "1"\) vid\.preload = "metadata";\s*vid\.src = mit\(WEG, v\.id\);/.test(abQ) && (abQ.match(/vid\.preload = /g) || []).length === 1);
  ok("ABSCHNITT: die Spalte der Seite ist im Modus so breit wie das Fenster, nie so breit wie ihre längste Zeile", /html\[data-abschnitt\] \.blatt \{[^}]*grid-template-columns: minmax\(0, 1fr\);/.test(stilAb));
  ok("ABSCHNITT: ohne den Modus greift keine seiner Regeln — jede hängt an html[data-abschnitt] oder an einer eigenen Klasse (abschnitt-…)",
    (stilAb.match(/^[^{}\n]*\{/gm) || []).filter((z) => /abschnitt/.test(z)).every((z) => z.split(",").every((t) => /html\[data-abschnitt\]|\.abschnitt-/.test(t))));
}

kopf("D4d · Schlanke Ansicht für einen Rahmen (…&rahmen=1), Selbststart auf Verlangen (…&start=1), Meldungen an die Gastseite");
{
  const stilR = lesen("assets/stil.css");
  ok("RAHMEN: die Ansicht gilt nur mit rahmen=1 (genau dieser Wert) — die Seite setzt die Marke schon vor dem ersten Bild, das Skript noch einmal",
    /<body>\s*<script>if \(\/\[\?&\]rahmen=1\(&\|\$\)\/\.test\(location\.search\)\) document\.documentElement\.setAttribute\("data-rahmen", ""\);<\/script>/.test(abHtml) &&
    /const RAHMEN = new URLSearchParams\(location\.search\)\.get\("rahmen"\) === "1";/.test(abQ) && /if \(RAHMEN\) document\.documentElement\.setAttribute\("data-rahmen", ""\);/.test(abQ));
  ok("RAHMEN: der Selbststart wird nur versucht, wenn die Seite wirklich in einem Rahmen steht, rahmen=1 trägt und start=1 verlangt — eine Absage bleibt still",
    /if \(RAHMEN && IM_RAHMEN && such\.get\("start"\) === "1"\) \{\s*const p = vid\.play\(\);\s*if \(p && p\.catch\) p\.catch\(\(\) => \{ zeigeWarte\(false, true\); zeichne\(\); \}\);/.test(abQ) &&
    /const IM_RAHMEN = window\.top !== window\.self;/.test(abQ));
  ok("RAHMEN: gemeldet wird nur in einem Rahmen und nur { quelle, art, video, kapitel } — die zwei Kennungen, sonst nichts aus der Seite",
    /if \(!IM_RAHMEN \|\| \(art !== "ende" && gesagt\[art\]\)\) return;/.test(abQ) && /window\.parent\.postMessage\(\{ quelle: "fp-video", art: art, video: videoKennung \|\| null, kapitel: k \? k\.id : null \}, "\*"\);/.test(abQ) && (abQ.match(/postMessage\(/g) || []).length === 1);
  ok("RAHMEN: „fehler“ wird an allen vier Stellen gemeldet, an denen die Seite nicht abspielen kann (kein Service-Worker, Liste fehlt, Helfer nicht bereit, Video-Fehler)", (abQ.match(/sage\("fehler"\);/g) || []).length === 4);
  ok("RAHMEN: jede Regel der Ansicht hängt an html[data-rahmen]", (stilR.match(/^[^{}\n]*\{/gm) || []).filter((z) => /data-rahmen/.test(z)).every((z) => z.split(",").every((t) => /html\[data-rahmen\]/.test(t))) &&
    /html\[data-rahmen\] \.kopf, html\[data-rahmen\] \.einstieg, html\[data-rahmen\] \.kleingedruckt, html\[data-rahmen\] #ab-laden/.test(stilR));
}

kopf("D4c · videos.json ist eine zugesagte Schnittstelle (Apps lesen sie von fremder Herkunft)");
{
  /* Was eine App aus der Liste lesen darf, ohne dass es sich still ändert (CLAUDE.md „Zugesagte Schnittstelle: videos.json“).
     Das Ende eines Kapitels steht NICHT in der Liste: es ist der Beginn des nächsten, beim letzten die Länge des Videos. */
  const K = werkzeug.KENNUNG, S = werkzeug.STUFE, hex = (x) => /^[0-9a-f]{64}$/.test(String(x));
  const zahlOderNull = (x) => x === null || (typeof x === "number" && isFinite(x) && x > 0);
  const zusageFehler = (d) => {
    const aus = [];
    if (!d || typeof d !== "object" || !Array.isArray(d.videos)) return ["videos ist keine Liste"];
    if (d.umleitungen !== undefined && (!d.umleitungen || typeof d.umleitungen !== "object" || Array.isArray(d.umleitungen) ||
      !Object.entries(d.umleitungen).every(([alt, neu]) => K.test(alt) && typeof neu === "string" && K.test(neu)))) aus.push("umleitungen");
    for (const v of d.videos) {
      const f = (was) => aus.push((v && v.id) + ": " + was);
      if (!v || typeof v !== "object") { aus.push("ein Eintrag ist kein Objekt"); continue; }
      if (!K.test(String(v.id))) f("id");
      if (typeof v.titel !== "string" || !v.titel) f("titel");
      if (typeof v.beschreibung !== "string") f("beschreibung");
      if (typeof v.dateiname !== "string" || !/\.mp4$/i.test(v.dateiname)) f("dateiname");
      if (!Number.isInteger(v.groesse) || v.groesse <= 0) f("groesse");
      if (!hex(v.sha256)) f("sha256");
      if (!zahlOderNull(v.dauer)) f("dauer");
      if (!zahlOderNull(v.breite) || !zahlOderNull(v.hoehe)) f("breite/hoehe");
      if (typeof v.aufgenommen !== "string" || isNaN(Date.parse(v.aufgenommen))) f("aufgenommen");
      if (!Array.isArray(v.teile) || !v.teile.length || !v.teile.every((t) => t && Number.isInteger(t.groesse) && t.groesse > 0 && hex(t.sha256))) f("teile");
      else if (v.teile.reduce((sum, t) => sum + t.groesse, 0) !== v.groesse) f("teile (die Summe ist nicht groesse)");
      if (v.kapitel !== undefined) {
        if (!Array.isArray(v.kapitel) || !v.kapitel.length || typeof v.dauer !== "number") f("kapitel");
        else v.kapitel.forEach((k, i) => {
          if (!k || Object.keys(k).sort().join(",") !== "id,t,titel") f("kapitel " + (i + 1) + ": die Felder heißen id, t, titel");
          else if (!K.test(String(k.id)) || typeof k.t !== "number" || !(k.t >= 0) || typeof k.titel !== "string" || !k.titel) f("kapitel " + (i + 1) + ": Form");
          else if ((i > 0 && !(k.t > v.kapitel[i - 1].t)) || !(k.t < v.dauer)) f("kapitel " + (i + 1) + ": t steigt nicht oder liegt hinter der Länge");
        });
      }
      if (v.stufe !== undefined && !S.test(String(v.stufe))) f("stufe");
      if (v.fassungVon !== undefined) { const h = d.videos.find((x) => x && x.id === v.fassungVon); if (!h || h.fassungVon !== undefined || v.stufe === undefined || h.stufe === undefined) f("fassungVon"); }
    }
    return aus;
  };
  /* Das Ende eines Kapitels, wie eine App es rechnet; die Datenmenge ist nur eine Schätzung: groesse × Anteil an der Länge. */
  const abschnitte = (v) => v.kapitel.map((k, i) => { const bis = i + 1 < v.kapitel.length ? v.kapitel[i + 1].t : v.dauer; return { id: k.id, von: k.t, bis, bytes: Math.round(v.groesse * (bis - k.t) / v.dauer) }; });
  const echt = zusageFehler(liste);
  ok(`ZUSAGE: die echte Liste hält die zugesagte Form — ${liste.videos.length} Einträge (id, titel, beschreibung, dateiname, groesse, sha256, dauer, breite, hoehe, aufgenommen, teile; wenn da: kapitel, stufe, fassungVon) und umleitungen`,
    echt.length === 0, echt.slice(0, 6).join(" · "));
  const mitKap = liste.videos.filter((v) => Array.isArray(v.kapitel) && v.kapitel.length && typeof v.dauer === "number");
  const luecken = mitKap.filter((v) => { const a = abschnitte(v); return !a.every((x, i) => x.bis > x.von && x.bytes > 0 && (i === 0 || x.von === a[i - 1].bis)) || a[a.length - 1].bis !== v.dauer; }).map((v) => v.id);
  ok(`ZUSAGE: „Ende eines Kapitels = Beginn des nächsten, beim letzten die Länge (dauer)“ ergibt bei allen ${mitKap.length} Videos mit Kapiteln lückenlose Abschnitte mit einer Länge über null`,
    mitKap.length > 0 && luecken.length === 0, luecken.join(", "));
  /* Die andere Richtung: die Probe selbst erkennt, wenn ein zugesagtes Feld anders heißt oder eine andere Form hat. */
  const klon = () => JSON.parse(JSON.stringify(liste)), mk = () => { const d = klon(); return [d, d.videos.find((v) => Array.isArray(v.kapitel) && v.kapitel.length)]; };
  for (const [name, bau, muster] of [
    ["der Beginn eines Kapitels heißt start statt t", () => { const [d, v] = mk(); v.kapitel[0].start = v.kapitel[0].t; delete v.kapitel[0].t; return d; }, /kapitel 1: die Felder heißen id, t, titel/],
    ["ein Kapitel trägt ein viertes Feld (ende)", () => { const [d, v] = mk(); v.kapitel[0].ende = v.kapitel[1].t; return d; }, /kapitel 1: die Felder heißen id, t, titel/],
    ["t steht als Text da", () => { const [d, v] = mk(); v.kapitel[1].t = String(v.kapitel[1].t); return d; }, /kapitel 2: Form/],
    ["die Länge steht als Text da", () => { const [d, v] = mk(); v.dauer = String(v.dauer); return d; }, /: dauer/],
    ["die Größe fehlt", () => { const d = klon(); delete d.videos[0].groesse; return d; }, /: groesse/],
    ["die Teile ergeben nicht die Größe", () => { const d = klon(); d.videos[0].teile[0].groesse += 1; return d; }, /die Summe ist nicht groesse/],
    ["eine Fassung nennt eine Hauptfassung, die es nicht gibt", () => { const d = klon(); const v = d.videos.find((x) => x.fassungVon !== undefined); if (v) v.fassungVon = "gibt-es-nicht"; return d; }, /: fassungVon/],
    ["die Umleitungen sind eine Liste statt einer Zuordnung", () => { const d = klon(); d.umleitungen = [["alt", "neu"]]; return d; }, /^umleitungen$/]
  ]) {
    const f = zusageFehler(bau());
    ok(`ZUSAGE: die Probe erkennt es, wenn ${name}`, f.length > 0 && f.some((t) => muster.test(t)), f.slice(0, 3).join(" · "));
  }
}

kopf("D5 · Umleitung alter Video-Kennungen: eine Stelle, eine Regel");
const umlLaden = seitenFunktion(ladenQuelle, "umleitungZiel"), umlAb = seitenFunktion(abQ, "umleitungZiel");
ok("UMLEITUNG: Listenseite und Abspieler tragen dieselbe Funktion umleitungZiel — wortgleich", !!umlLaden && umlLaden === umlAb, (umlLaden || "").length + " ⟷ " + (umlAb || "").length);
let umleitungZiel = null;
try { umleitungZiel = vm.runInNewContext("var KENNUNG = " + kennungZeile + ";\n" + umlLaden + "\numleitungZiel;"); } catch (e) { /* unten als ROT gemeldet */ }
ok("UMLEITUNG: umleitungZiel() lässt sich laden, umleitungPruefen() steht im Werkzeug", typeof umleitungZiel === "function" && typeof werkzeug.umleitungPruefen === "function");
if (typeof umleitungZiel === "function" && typeof werkzeug.umleitungPruefen === "function") {
  const da = ["neu-a", "noch-da", "kette-c"];
  const kennt = (id) => da.includes(id);
  const L = (u) => ({ videos: da.map((id) => ({ id })), umleitungen: u });
  ok("UMLEITUNG: eine alte Kennung, die nicht mehr in der Liste steht, führt zu ihrem Ziel (sonst misst die Gegenrichtung nichts)", umleitungZiel(L({ "alt-weg": "neu-a" }), "alt-weg", kennt) === "neu-a");
  const nie = [
    ["die alte Kennung steht noch in der Liste", L({ "noch-da": "neu-a" }), "noch-da"],
    ["das Ziel steht nicht in der Liste", L({ "alt-weg": "gibt-es-nicht" }), "alt-weg"],
    ["eine Kette (a → b → c, b fehlt): kein zweiter Schritt", L({ "kette-a": "kette-b", "kette-b": "kette-c" }), "kette-a"],
    ["für die Kennung steht keine Umleitung da", L({ "alt-weg": "neu-a" }), "ganz-anders"],
    ["alt und neu sind gleich", L({ "alt-weg": "alt-weg" }), "alt-weg"],
    ["das Ziel ist keine gültige Kennung (fremde Adresse)", L({ "alt-weg": "https://fremd.example/x" }), "alt-weg"],
    ["das Ziel ist kein Text", L({ "alt-weg": { id: "neu-a" } }), "alt-weg"],
    ["die gefragte Kennung ist ungültig", L({ "Alt-Weg": "neu-a" }), "Alt-Weg"],
    ["umleitungen ist eine Liste statt einer Zuordnung", L(["neu-a"]), "0"],
    ["umleitungen fehlt", { videos: [] }, "alt-weg"],
    ["ein geerbter Name wie constructor", L({ "alt-weg": "neu-a" }), "constructor"],
    ["nichts gefragt", L({ "alt-weg": "neu-a" }), null]
  ];
  for (const [name, liste, gefragt] of nie) ok("UMLEITUNG: keine Umleitung, wenn " + name, umleitungZiel(liste, gefragt, kennt) === null, String(umleitungZiel(liste, gefragt, kennt)));
  /* das Werkzeug: strenger beim Eintragen */
  const P = werkzeug.umleitungPruefen;
  ok("UMLEITUNG: das Werkzeug nimmt eine Umleitung auf ein Video der Liste an — auch solange die alte Kennung noch da ist (sie ruht dann)",
    P(L({}), "alt-weg", "neu-a").ok === true && P(L({}), "noch-da", "neu-a").ok === true && werkzeug.umleitungLage(L({ "noch-da": "neu-a" }), "noch-da") === "ruht" && werkzeug.umleitungLage(L({ "alt-weg": "neu-a" }), "alt-weg") === "greift");
  const abgelehnt = [
    ["das Ziel steht nicht in der Liste", L({}), "alt-weg", "gibt-es-nicht", 1],
    ["das Ziel wird selbst umgeleitet (Kette)", L({ "noch-da": "neu-a" }), "alt-weg", "noch-da", 1],
    ["auf die alte Kennung zeigt schon eine Umleitung (Kette)", L({ "uralt": "alt-weg" }), "alt-weg", "neu-a", 1],
    ["alt und neu sind gleich", L({}), "neu-a", "neu-a", 2],
    ["die alte Kennung ist ungültig", L({}), "../alt", "neu-a", 2],
    ["die neue Kennung ist ungültig", L({}), "alt-weg", "Neu A", 2]
  ];
  for (const [name, liste, alt, neu, code] of abgelehnt) { const r = P(liste, alt, neu); ok("UMLEITUNG: das Werkzeug lehnt ab, wenn " + name, r.ok === false && r.code === code && r.grund.length > 0, JSON.stringify(r)); }
  /* die echte Liste */
  const echtU = liste.umleitungen;
  const paare = echtU && typeof echtU === "object" && !Array.isArray(echtU) ? Object.keys(echtU) : [];
  ok("UMLEITUNG: was in videos.json als umleitungen steht, ist eine Zuordnung aus gültigen Kennungen (oder das Feld fehlt)",
    echtU === undefined || (paare.length > 0 && JSON.stringify(werkzeug.umleitungenVon(liste)) === JSON.stringify(echtU)), JSON.stringify(echtU));
  for (const alt of paare) {
    const lage = werkzeug.umleitungLage(liste, alt), ziel = echtU[alt];
    ok(`UMLEITUNG: ${alt} → ${ziel}: das Ziel steht in der Liste, keine Kette (${lage})`, ids.has(ziel) && !Object.prototype.hasOwnProperty.call(echtU, ziel) && (lage === "greift" || lage === "ruht"), lage);
    if (lage === "greift") ok(`UMLEITUNG: ${alt} greift — die Seite führt zu ${ziel}`, umleitungZiel(liste, alt, (id) => ids.has(id)) === ziel);
  }
  console.log(`  · ${paare.length} Umleitung(en) in der Liste`);
}
ok("UMLEITUNG: beide Seiten sagen denselben Satz: „Dieses Video wurde durch eine neue Fassung ersetzt.“",
  ladenQuelle.includes('hinweis.textContent = "Dieses Video wurde durch eine neue Fassung ersetzt.";') && abQ.includes('melde("Dieses Video wurde durch eine neue Fassung ersetzt.", "gut");'));

kopf("D6 · Fassungen: eine Regel auf beiden Seiten, das Werkzeug schreibt die Felder");
const fasLaden = seitenFunktion(ladenQuelle, "fassungenVon"), fasAb = seitenFunktion(abQ, "fassungenVon");
ok("FASSUNG: Listenseite und Abspieler tragen dieselbe Funktion fassungenVon — wortgleich", !!fasLaden && fasLaden === fasAb, (fasLaden || "").length + " ⟷ " + (fasAb || "").length);
const fasGrenze = (q) => (q.match(/var FASSUNGEN_MAX = (\d+), STUFE = (\/[^\n]+\/);/) || []).slice(1);
const gL = fasGrenze(ladenQuelle), gA = fasGrenze(abQ);
ok("FASSUNG: beide Seiten und das Werkzeug haben dieselbe Grenze (höchstens 6 Fassungen) und dieselbe Form der Stufe",
  gL.length === 2 && gL.join(" ") === gA.join(" ") && Number(gL[0]) === werkzeug.FASSUNGEN_MAX && gL[1] === String(werkzeug.STUFE) && werkzeug.FASSUNGEN_MAX === 6,
  gL.join(" ") + " ⟷ " + gA.join(" ") + " ⟷ " + werkzeug.FASSUNGEN_MAX + " " + String(werkzeug.STUFE));
let fassungenVon = null;
try { fassungenVon = vm.runInNewContext("var FASSUNGEN_MAX = " + gL[0] + ", STUFE = " + gL[1] + ";\n" + fasLaden + "\nfassungenVon;"); } catch (e) { /* unten als ROT gemeldet */ }
ok("FASSUNG: fassungenVon() lässt sich laden, fassungPruefen() und familienVon() stehen im Werkzeug", typeof fassungenVon === "function" && typeof werkzeug.fassungPruefen === "function" && typeof werkzeug.familienVon === "function");
if (typeof fassungenVon === "function" && typeof werkzeug.fassungPruefen === "function" && typeof werkzeug.familienVon === "function") {
  const V = (id, stufe, von) => { const v = { id }; if (stufe !== undefined) v.stufe = stufe; if (von !== undefined) v.fassungVon = von; return v; };
  const reihe = (a) => Array.from(a).map((v) => v.id).join(" ");
  const gutF = [V("film-480p", "480p", "film"), V("film", "720p"), V("allein"), V("film-1080p", "1080p", "film")];
  ok("FASSUNG: eine Familie — von jeder ihrer Kennungen aus dieselbe Reihe, die höchste Stufe zuerst (sonst misst die Gegenrichtung nichts)",
    ["film", "film-480p", "film-1080p"].every((id) => reihe(fassungenVon(gutF, id)) === "film-1080p film film-480p"), ["film", "film-480p", "film-1080p"].map((id) => reihe(fassungenVon(gutF, id))).join(" | "));
  ok("FASSUNG: die Stufen stehen nach ihrer Zahl geordnet, nicht nach dem Alphabet (2160p · 1080p · 720p · 480p)",
    reihe(fassungenVon([V("a", "720p"), V("a-480p", "480p", "a"), V("a-2160p", "2160p", "a"), V("a-1080p", "1080p", "a")], "a")) === "a-2160p a-1080p a a-480p");
  ok("FASSUNG: sechs Fassungen gehen durch", fassungenVon([V("a", "720p")].concat(["100p", "200p", "300p", "400p", "500p"].map((st) => V("a-" + st, st, "a"))), "a").length === 6);
  const nieF = [
    ["der Eintrag keine Fassungen hat", gutF, "allein"],
    ["die Kennung nicht in der Liste steht", gutF, "gibt-es-nicht"],
    ["die Hauptfassung nicht in der Liste steht", [V("a-480p", "480p", "a"), V("a-1080p", "1080p", "a")], "a-480p"],
    ["die Hauptfassung selbst eine Fassung ist (Kette)", [V("a", "720p", "b"), V("b", "1080p"), V("c", "480p", "a")], "c"],
    ["ein Eintrag auf sich selbst zeigt", [V("a", "720p", "a"), V("b", "480p", "a")], "b"],
    ["einer Fassung die Stufe fehlt", [V("a", "720p"), V("a-480p", undefined, "a")], "a"],
    ["der Hauptfassung die Stufe fehlt", [V("a"), V("a-480p", "480p", "a")], "a-480p"],
    ["eine Stufe keine gültige Form hat (720 ohne p)", [V("a", "720p"), V("a-480p", "480", "a")], "a"],
    ["eine Stufe keine gültige Form hat (HD)", [V("a", "720p"), V("a-hd", "HD", "a")], "a"],
    ["eine Stufe eine Zahl statt Text ist", [V("a", "720p"), V("a-480p", 480, "a")], "a"],
    ["eine Stufe zwei Ziffern hat (72p)", [V("a", "720p"), V("a-72p", "72p", "a")], "a"],
    ["zwei Fassungen dieselbe Stufe tragen", [V("a", "720p"), V("a-b", "480p", "a"), V("a-c", "480p", "a")], "a"],
    ["es sieben Fassungen sind", [V("a", "720p")].concat(["100p", "200p", "300p", "400p", "500p", "600p"].map((st) => V("a-" + st, st, "a"))), "a"],
    ["fassungVon kein Text ist (null)", [V("a", "720p"), V("a-480p", "480p", null)], "a-480p"]
  ];
  for (const [name, l, id] of nieF) ok("FASSUNG: jeder Eintrag steht für sich, wenn " + name, fassungenVon(l, id).length === 0, reihe(fassungenVon(l, id)));
  /* das Werkzeug: die Stufe wird gerechnet, nie genannt */
  const SA = werkzeug.stufeAus;
  ok("FASSUNG: die Stufe ist die kurze Seite des gemessenen Bildes — auch hochkant; ohne Messung keine",
    SA(1920, 1080) === "1080p" && SA(1080, 1920) === "1080p" && SA(854, 480) === "480p" && SA(1280, 720) === "720p" && SA(160, 90) === null && SA(null, 720) === null && SA(1280.5, 720) === null && SA(0, 0) === null,
    [SA(1920, 1080), SA(1080, 1920), SA(854, 480), SA(160, 90), SA(null, 720)].join(" "));
  const E = (id, b, h, dauer, mehr) => Object.assign({ id, breite: b, hoehe: h, dauer }, mehr || {});
  const LF = (dazu) => ({ videos: [E("film", 1280, 720, 60), E("film-480p", 854, 480, 60.4), E("film-1080p", 1920, 1080, 60, { stufe: "1080p", fassungVon: "film" }),
    E("anderer-schnitt", 640, 360, 75), E("ohne-bild", null, null, 60), E("winzig", 160, 90, 60), E("ohne-laenge", 640, 360, null), E("noch-480p", 854, 480, 60), E("frei", 426, 240, 60)].concat(dazu || []) });
  const PF = werkzeug.fassungPruefen;
  const gutP = PF(LF(), "film-480p", "film");
  ok("FASSUNG: das Werkzeug nimmt eine Fassung an und rechnet beide Stufen (480p zu 720p; 0,4 s Unterschied ist derselbe Schnitt)",
    gutP.ok === true && gutP.stufe === "480p" && gutP.hauptStufe === "720p" && gutP.laengeWeichtAb === false, JSON.stringify(gutP));
  const neuP = PF(LF(), "film-360p", "film", { breite: 640, hoehe: 360, dauer: 59.5 });
  ok("FASSUNG: ein Video, das gerade erst aufgenommen wird, prüft das Werkzeug an seiner Messung", neuP.ok === true && neuP.stufe === "360p", JSON.stringify(neuP));
  const voll = LF(["200p", "300p", "400p", "500p"].map((st) => E("film-" + st, 1000, parseInt(st, 10), 60, { stufe: st, fassungVon: "film" })));
  const abgelehntF = [
    ["die Hauptfassung nicht in der Liste steht", LF(), "film-480p", "gibt-es-nicht", 1, /steht nicht in der Liste/],
    ["die Hauptfassung selbst eine Fassung ist (Kette)", LF(), "film-480p", "film-1080p", 1, /keine Kette/],
    ["das Video selbst Hauptfassung ist (Kette)", LF(), "film", "frei", 1, /keine Kette/],
    ["das Video nicht in der Liste steht", LF(), "gibt-es-nicht", "film", 1, /kein Video/],
    ["das Bild nicht gemessen ist", LF(), "ohne-bild", "film", 1, /nicht gemessen/],
    ["die kurze Seite unter 100 Pixeln liegt", LF(), "winzig", "film", 1, /zwischen 100 und 9999/],
    ["die Stufe in der Familie schon vergeben ist", LF([E("film-480p-b", 854, 480, 60, { stufe: "480p", fassungVon: "film" })]), "noch-480p", "film", 1, /jede Stufe nur einmal/],
    ["die Stufe der Hauptfassung gleicht", LF(), "noch-480p", "film-480p", 1, /jede Stufe nur einmal/],
    ["die Länge um mehr als 1 s abweicht (ein anderer Schnitt)", LF(), "anderer-schnitt", "film", 1, /nicht derselbe Schnitt/],
    ["die Länge nicht gemessen ist", LF(), "ohne-laenge", "film", 1, /Länge ist nicht gemessen/],
    ["es die siebte Fassung wäre", voll, "frei", "film", 1, /höchstens 6/],
    ["Video und Hauptfassung dieselbe Kennung haben", LF(), "film", "film", 2, /eigene Fassung/],
    ["die Kennung ungültig ist", LF(), "Film 480", "film", 2, /ungültige Kennung/],
    ["die Kennung der Hauptfassung ungültig ist", LF(), "film-480p", "../film", 2, /ungültige Kennung der Hauptfassung/]
  ];
  for (const [name, l, id, haupt, code, muster] of abgelehntF) { const r = PF(l, id, haupt); ok("FASSUNG: das Werkzeug lehnt ab, wenn " + name, r.ok === false && r.code === code && muster.test(r.grund), JSON.stringify(r)); }
  const mild = PF(LF(), "anderer-schnitt", "film", undefined, false);
  ok("FASSUNG: beim Ersetzen einer Fassung, die schon dazugehört, ist eine andere Länge nur eine Warnung (ein neuer Schnitt kommt Fassung für Fassung)", mild.ok === true && mild.laengeWeichtAb === true, JSON.stringify(mild));
  /* die echte Liste */
  const famEcht = werkzeug.familienVon(liste);
  for (const f of famEcht) {
    ok(`FASSUNG: ${f.hauptId} — ${f.glieder.map((v) => v.stufe).join(" · ")}: die Felder stimmen (Stufe = gemessenes Bild, jede nur einmal, gleiche Länge, keine Kette)`, f.probleme.length === 0, f.probleme.join(" · "));
    ok(`FASSUNG: ${f.hauptId} — die Seiten zeigen genau diese Familie in einer Karte`, f.glieder.every((v) => reihe(fassungenVon(videos, v.id)) === f.glieder.map((x) => x.id).join(" ")), reihe(fassungenVon(videos, f.hauptId)));
  }
  const inFamilie = new Set(famEcht.flatMap((f) => f.glieder.map((v) => v.id)));
  const verwaist = videos.filter((v) => (v.stufe !== undefined || v.fassungVon !== undefined) && !inFamilie.has(v.id)).map((v) => v.id);
  ok("FASSUNG: kein Eintrag der Liste trägt eine Stufe, ohne zu einer Familie zu gehören", verwaist.length === 0, verwaist.join(" "));
  console.log(`  · ${famEcht.length} Familie(n) in der Liste, ${inFamilie.size} von ${videos.length} Einträgen gehören dazu — die Listenseite zeigt ${videos.filter((v) => v.fassungVon === undefined).length} Karten`);
}
/* Der Titel ohne die Stufe (HS-VIDEO 2027-01-01: „die Auflösung weglassen, sobald die Qualitätsknöpfe da sind“) */
const titLaden = seitenFunktion(ladenQuelle, "titelOhneStufe"), titAb = seitenFunktion(abQ, "titelOhneStufe");
ok("TITEL: Listenseite und Abspieler tragen dieselbe Funktion titelOhneStufe — wortgleich", !!titLaden && titLaden === titAb, (titLaden || "").length + " ⟷ " + (titAb || "").length);
let titelOhneStufe = null;
try { titelOhneStufe = vm.runInNewContext("var STUFE = " + gL[1] + ";\n" + titLaden + "\ntitelOhneStufe;"); } catch (e) { /* unten als ROT gemeldet */ }
ok("TITEL: titelOhneStufe() lässt sich laden", typeof titelOhneStufe === "function");
if (typeof titelOhneStufe === "function") {
  const faelleT = [
    ["die Stufe in der Klammer, nach einem Komma", "Private Akte Pro · Erklärvideo (Entwurf 2027, 1080p)", "1080p", "Private Akte Pro · Erklärvideo (Entwurf 2027)"],
    ["die Stufe am Ende, nach einem Punkt in der Mitte", "family-projekt.de · Werbevideo 2027 · Fassung 2 · 480p", "480p", "family-projekt.de · Werbevideo 2027 · Fassung 2"],
    ["die Stufe am Ende, nur nach einem Leerzeichen", "Probe Fassung klein 144p", "144p", "Probe Fassung klein"],
    ["die Stufe allein in einer Klammer", "Film (720p)", "720p", "Film"],
    ["die Stufe vorn, das Trennzeichen danach", "720p · Film", "720p", "Film"],
    ["die Stufe vorn in der Klammer", "Film (720p, Entwurf)", "720p", "Film (Entwurf)"],
    ["die Stufe mitten im Titel", "Film 720p Entwurf", "720p", "Film Entwurf"],
    ["die Stufe zwischen zwei Trennzeichen — eines bleibt", "Film · 720p · Entwurf", "720p", "Film · Entwurf"],
    ["die Stufe nach einem Bindestrich mit Leerzeichen", "Teil 2 - 720p", "720p", "Teil 2"]
  ];
  for (const [name, titel, stufe, soll] of faelleT) ok("TITEL: weg fällt " + name, titelOhneStufe(titel, stufe) === soll, JSON.stringify(titelOhneStufe(titel, stufe)));
  const bleibtT = [
    ["der Titel die Stufe nicht nennt", "family-projekt.de · Werbevideo 2027 · Fassung 2", "1080p"],
    ["die Stufe Teil eines Wortes ist (720p-Qualität)", "Video in 720p-Qualität", "720p"],
    ["die Stufe an einem Wort hängt (Film-720p)", "Film-720p", "720p"],
    ["die Stufe Teil einer längeren Zahl ist (1720p)", "Film 1720p", "720p"],
    ["hinter der Stufe Ziffern folgen (720p60)", "Film 720p60", "720p"],
    ["der Titel nur aus der Stufe besteht", "720p", "720p"],
    ["eine ANDERE Stufe im Titel steht", "Film (Entwurf, 480p)", "720p"],
    ["die Stufe keine gültige Form hat", "Film HD", "HD"]
  ];
  for (const [name, titel, stufe] of bleibtT) ok("TITEL: der Titel bleibt, wenn " + name, titelOhneStufe(titel, stufe) === titel, JSON.stringify(titelOhneStufe(titel, stufe)));
  ok("TITEL: nur das erste Vorkommen fällt weg, und ohne Titel oder Stufe kommt zurück, was hineinging",
    titelOhneStufe("Film 720p 720p", "720p") === "Film 720p" && titelOhneStufe(undefined, "720p") === undefined && titelOhneStufe("Film 720p", undefined) === "Film 720p");
  /* die echte Liste: was die Seiten bei den Familien zeigen */
  /* Ein Hinweis, keine Zusicherung: ein Titel ist Sache dessen, der das Video ablegt — ändern lässt er sich mit --texte. */
  for (const f of werkzeug.familienVon(liste)) {
    const gezeigt = f.glieder.map((v) => titelOhneStufe(v.titel, v.stufe));
    const nennt = f.glieder.filter((v, i) => new RegExp("(^|[^0-9A-Za-z])" + v.stufe + "($|[^0-9A-Za-z])").test(gezeigt[i])).map((v) => v.id);
    console.log(`  · ${f.hauptId}: gezeigt wird „${[...new Set(gezeigt)].join("“ · „")}“` + (nennt.length ? ` — ⚠ nennt die Stufe weiter: ${nennt.join(", ")}` : ""));
  }
}
ok("TITEL: beide Seiten kürzen den Titel nur dort, wo die Wahl steht (karteMitWahl und fassungZeigen)",
  /var kurz = titelOhneStufe\(v\.titel, v\.stufe\), bild = k\.felder\.vorschau\.querySelector\("img"\);\s*k\.felder\.titel\.textContent = kurz;/.test(ladenQuelle) &&
  /const kurz = titelOhneStufe\(v\.titel, v\.stufe\); \$\("ab-titel"\)\.textContent = kurz; document\.title = kurz \+ " · family-projekt\.de";/.test(abQ) &&
  (ladenQuelle.match(/titelOhneStufe\(/g) || []).length === 2 && (abQ.match(/titelOhneStufe\(/g) || []).length === 2);
ok("FASSUNG: die Karten-Vorlage trägt die Wahl verborgen (sie erscheint nur mit Fassungen) — als benannte Gruppe",
  /<div class="fassungen" data-feld="fassungen" hidden>/.test(html) && /<div class="fassung-wahl" role="group" aria-label="Qualität" data-feld="fassung-wahl"><\/div>/.test(html));
ok("FASSUNG: abspielen.html trägt die Wahl verborgen — als benannte Gruppe über „Herunterladen“",
  /<section class="fassungen" id="ab-fassungen" aria-labelledby="ab-fassungen-kopf" hidden>/.test(abHtml) && /id="ab-fassung-wahl" role="group" aria-labelledby="ab-fassungen-kopf"/.test(abHtml) &&
  abHtml.indexOf('id="ab-fassungen"') < abHtml.indexOf('id="ab-laden"'));
ok("FASSUNG: Stufe und Größe gehen auf beiden Seiten über textContent auf den Knopf", /st\.textContent = x\.stufe;/.test(ladenQuelle) && /st\.textContent = x\.stufe;/.test(abQ) && /gr\.textContent = mb\(x\.groesse\);/.test(ladenQuelle) && /gr\.textContent = mb\(x\.groesse\);/.test(abQ));

kopf("D7 · Texte eines Eintrags: die Regel des Werkzeugs (--texte)");
{
  const tp = werkzeug.textePruefen;
  ok("TEXTE: das Werkzeug nennt seine Grenzen (Titel 120, Beschreibung 1000 Zeichen)", typeof tp === "function" && werkzeug.TITEL_MAX === 120 && werkzeug.BESCHREIBUNG_MAX === 1000);
  if (typeof tp === "function") {
    const gut = tp("  Ein Titel  ", "  Ein Satz.  ");
    ok("TEXTE: die Regel lässt gute Texte durch und nimmt die Rand-Leerzeichen weg", gut.ok === true && gut.titel === "Ein Titel" && gut.beschreibung === "Ein Satz.", JSON.stringify(gut));
    const nurT = tp("Titel", undefined), nurB = tp(undefined, "");
    ok("TEXTE: ein Feld, das nicht genannt ist, fehlt im Ergebnis (es bleibt, wie es ist); eine leere Beschreibung ist erlaubt",
      nurT.ok === true && !("beschreibung" in nurT) && nurB.ok === true && !("titel" in nurB) && nurB.beschreibung === "", JSON.stringify([nurT, nurB]));
    ok("TEXTE: genau an der Grenze geht es durch (120 und 1000 Zeichen)", tp("t".repeat(120), "b".repeat(1000)).ok === true);
    for (const [name, t, b, code, muster] of [
      ["nichts genannt", undefined, undefined, 2, /fehlt --titel oder --beschreibung/],
      ["der Titel ist leer", "   ", undefined, 1, /Titel ist leer/],
      ["Zeilenumbruch im Titel", "Eins\nZwei", undefined, 1, /Titel hat einen Zeilenumbruch/],
      ["Steuerzeichen im Titel", "Eins\u0007Zwei", undefined, 1, /Titel hat einen Zeilenumbruch oder ein Steuerzeichen/],
      ["der Titel ist zu lang (121)", "t".repeat(121), undefined, 1, /121 Zeichen — höchstens 120/],
      ["der Titel ist kein Text", 5, undefined, 2, /Titel ist kein Text/],
      ["Zeilenumbruch in der Beschreibung", undefined, "Eins\nZwei", 1, /Beschreibung hat einen Zeilenumbruch/],
      ["die Beschreibung ist zu lang (1001)", undefined, "b".repeat(1001), 1, /1001 Zeichen — höchstens 1000/],
      ["die Beschreibung ist kein Text", undefined, ["x"], 2, /Beschreibung ist kein Text/]
    ]) {
      const r = tp(t, b);
      ok(`TEXTE: die Regel lehnt ab (${name})`, !!r && r.ok === false && r.code === code && muster.test(String(r.grund)), JSON.stringify(r));
    }
  }
}

kopf("E · node --check");
const jsDateien = ["assets/laden.js", "sw.js", ...readdirSync(join(WURZEL, "tools")).filter((n) => /\.m?js$/.test(n)).map((n) => "tools/" + n),
  ...readdirSync(join(WURZEL, "tests")).filter((n) => /\.m?js$/.test(n)).map((n) => "tests/" + n)];
for (const d of jsDateien) {
  const r = spawnSync(NODE, ["--check", join(WURZEL, d)], { encoding: "utf8" });
  ok("node --check " + d, r.status === 0, (r.stderr || "").split("\n")[0]);
}

kopf("F · das Werkzeug, in einer Wegwerf-Kopie");
const hatFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;
if (!hatFfmpeg) {
  nichtLauffaehig("Werkzeug-Proben", "ffmpeg/ffprobe fehlen — ohne ein Testvideo misst dieser Abschnitt nichts");
} else {
  const tmp = mkdtempSync(join(tmpdir(), "fp-videos-probe-"));
  try {
    const kopie = join(tmp, "depot");
    cpSync(join(WURZEL, "tools"), join(kopie, "tools"), { recursive: true });
    writeFileSync(join(kopie, "videos.json"), JSON.stringify({ fassung: 1, videos: [] }, null, 2) + "\n");
    const tool = join(kopie, "tools/video-aufnehmen.mjs");
    const film = join(tmp, "film.mp4");
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=25", "-f", "lavfi",
      "-i", "sine=frequency=440:sample_rate=44100", "-t", "2", "-c:v", "libx264", "-b:v", "2M", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", film]);
    const filmGroesse = statSync(film).size;
    /* ohne genug Bytes gibt es mit --teil 1000 keine 101 Teile — dann misst der Fall dazu nichts */
    ok(`Testvideo groß genug für den Fall „mehr als 100 Teile“ (${filmGroesse} Bytes)`, filmGroesse > 101 * 1000);
    const filmSha = sha(readFileSync(film));
    const lauf = (args, env) => spawnSync(NODE, [tool, ...args], { encoding: "utf8", env: env || process.env, cwd: tmp });
    const listeK = () => JSON.parse(readFileSync(join(kopie, "videos.json"), "utf8"));
    const teileIn = (id) => existsSync(join(kopie, "videos", id)) ? readdirSync(join(kopie, "videos", id)).filter((n) => /^teil-\d\d\.bin$/.test(n)) : [];

    const r1 = lauf([film, "--id", "probe-a", "--titel", "Probe A", "--teil", "20000"]);
    ok("aufnehmen: Rückgabe 0", r1.status === 0, r1.stderr);
    const a = listeK().videos.find((v) => v.id === "probe-a");
    ok("aufnehmen: Eintrag steht in videos.json", !!a);
    if (a) {
      ok("aufnehmen: der Eintrag besteht die Prüfung der Seite", typeof gueltig === "function" && gueltig(a));
      ok(`aufnehmen: in mehrere Teile zerlegt (${a.teile.length})`, a.teile.length === Math.ceil(filmGroesse / 20000) && a.teile.length > 1);
      ok("aufnehmen: Teile auf der Platte = Teile in der Liste", teileIn("probe-a").length === a.teile.length);
      ok("aufnehmen: Gesamtgröße und Prüfsumme = die Quelldatei", a.groesse === filmGroesse && a.sha256 === filmSha);
      ok("aufnehmen: gemessen statt geraten — 320 × 240, 25 fps, H.264, AAC 44,1 kHz",
        a.breite === 320 && a.hoehe === 240 && a.fps === 25 && a.video === "H.264" && a.ton === "AAC" && a.tonHz === 44100 && a.tonKanaele === 1,
        JSON.stringify({ b: a.breite, h: a.hoehe, fps: a.fps, v: a.video, t: a.ton, hz: a.tonHz, k: a.tonKanaele }));
      ok("aufnehmen: Länge gemessen (2 s)", Math.abs(a.dauer - 2) < 0.1, a.dauer);
      ok("aufnehmen: Vorschaubild abgelegt", a.vorschau === "videos/probe-a/vorschau.jpg" && existsSync(join(kopie, a.vorschau)));
      ok("aufnehmen: Dateiname folgt der Kennung, wenn keiner genannt ist", a.dateiname === "probe-a.mp4");
      const vf = a.vorschauFilm, vfp = vf ? join(kopie, vf.pfad) : "";
      ok("aufnehmen: Vorschaufilm abgelegt, Größe und SHA stimmen", !!vf && vf.pfad === "videos/probe-a/vorschau.mp4" && existsSync(vfp) &&
        statSync(vfp).size === vf.groesse && sha(readFileSync(vfp)) === vf.sha256, JSON.stringify(vf));
      if (vf && existsSync(vfp)) {
        const pr = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height", "-of", "json", vfp], { encoding: "utf8" });
        const st = JSON.parse(pr.stdout || "{}").streams || [];
        ok("aufnehmen: Vorschaufilm ohne Ton, höchstens 960 × 540", st.length === 1 && st[0].codec_type === "video" && st[0].width <= 960 && st[0].height <= 540, JSON.stringify(st));
      }
      ok("aufnehmen: sagt am Ende, welche Probe zu fahren ist", /node tests\/smoke\.mjs/.test(r1.stdout));
    }

    const vorher = sha(readFileSync(join(kopie, "videos.json")));
    const r2 = lauf([film, "--id", "probe-a", "--titel", "Noch einmal", "--teil", "20000"]);
    ok("ohne --ersetzen wird nichts überschrieben (Rückgabe 1)", r2.status === 1 && /gibt es schon/.test(r2.stderr), r2.status + " " + r2.stderr);
    ok("… und die Liste ist unverändert", sha(readFileSync(join(kopie, "videos.json"))) === vorher);

    const r3 = lauf([film, "--id", "probe-a", "--titel", "Probe A neu", "--teil", "40000", "--ersetzen"]);
    const a2 = listeK().videos.find((v) => v.id === "probe-a");
    ok("mit --ersetzen: Rückgabe 0, neuer Titel", r3.status === 0 && a2 && a2.titel === "Probe A neu", r3.stderr);
    ok("mit --ersetzen: keine alten Teile bleiben liegen", a2 && teileIn("probe-a").length === a2.teile.length && a2.teile.length === Math.ceil(filmGroesse / 40000));
    ok("mit --ersetzen: die Kennung steht nur einmal in der Liste", listeK().videos.filter((v) => v.id === "probe-a").length === 1);
    ok("mit --ersetzen: Vorschaufilm neu erzeugt und eingetragen", a2 && a2.vorschauFilm && existsSync(join(kopie, a2.vorschauFilm.pfad)) && sha(readFileSync(join(kopie, a2.vorschauFilm.pfad))) === a2.vorschauFilm.sha256);

    const r4 = lauf([film, "--id", "probe-b", "--titel"]);
    ok("ein Schalter ohne Wert ist ein Fehler (Rückgabe 2), kein Rückfall", r4.status === 2 && /--titel braucht einen Wert/.test(r4.stderr), r4.status + " " + r4.stderr);
    const r4b = lauf([film, "--id", "probe-b", "--titel", ""]);
    ok("… auch ein LEERER Wert", r4b.status === 2, r4b.status);
    const r5 = lauf([film, "--id", "Probe B", "--titel", "x"]);
    ok("ungültige Kennung: Rückgabe 2", r5.status === 2, r5.status);
    const r6 = lauf([film, "--id", "probe-b", "--titel", "x", "--teil", "999"]);
    ok("--teil unter 1000: Rückgabe 2", r6.status === 2, r6.status);
    const r7 = lauf([film, "--id", "probe-b", "--titel", "x", "--teil", "1000"]);
    ok("mehr als 100 Teile: abgelehnt, BEVOR etwas geschrieben wird", r7.status === 1 && /100 Teile/.test(r7.stderr) && !existsSync(join(kopie, "videos", "probe-b")), r7.status + " " + r7.stderr);

    /* 1-GB-Grenze: eine dünne Datei zählt mit ihrer Größe, belegt aber keinen Platz */
    const ballast = join(kopie, "ballast.bin");
    closeSync(openSync(ballast, "w")); truncateSync(ballast, werkzeug.SEITE_MAX - 1000);
    const r8 = lauf([film, "--id", "probe-c", "--titel", "x", "--teil", "20000"]);
    ok("über 1 GB: abgelehnt, nichts geschrieben", r8.status === 1 && /1 000 MB/.test(r8.stderr) && !existsSync(join(kopie, "videos", "probe-c")), r8.status + " " + r8.stderr);
    rmSync(ballast);

    /* ohne ffprobe und ffmpeg: Lücken bleiben Lücken */
    const r9 = lauf([film, "--id", "probe-d", "--titel", "Ohne Messung", "--teil", "20000"], { ...process.env, PATH: dirname(NODE) });
    const d = listeK().videos.find((v) => v.id === "probe-d");
    ok("ohne ffprobe: aufgenommen, mit Warnung", r9.status === 0 && /ffprobe fehlt/.test(r9.stderr), r9.status + " " + r9.stderr);
    ok("ohne ffprobe: alle Messwerte null, keiner geraten",
      d && ["breite", "hoehe", "dauer", "fps", "video", "videoBitrate", "ton", "tonHz", "tonKanaele"].every((k) => d[k] === null));
    ok("ohne ffmpeg: kein Vorschaubild, und das steht als null da", d && d.vorschau === null && !existsSync(join(kopie, "videos/probe-d/vorschau.jpg")));
    ok("ohne ffmpeg: kein Vorschaufilm, und das steht als null da", d && d.vorschauFilm === null && !existsSync(join(kopie, "videos/probe-d/vorschau.mp4")));
    ok("ohne Messung trotzdem gültig für die Seite", d && typeof gueltig === "function" && gueltig(d));
    const reihe = listeK().videos.map((v) => v.id);
    ok("das zuletzt aufgenommene steht oben", reihe[0] === "probe-d", reihe.join(","));
    /* --ohne-film: eine kleinere Fassung braucht keinen eigenen Vorschaufilm */
    const r9b = lauf([film, "--id", "probe-e", "--titel", "Ohne Film", "--teil", "20000", "--ohne-film"]);
    const e9 = listeK().videos.find((v) => v.id === "probe-e");
    ok("--ohne-film: aufgenommen, vorschauFilm null und keine Datei", r9b.status === 0 && e9 && e9.vorschauFilm === null && !existsSync(join(kopie, "videos/probe-e/vorschau.mp4")), r9b.status + " " + r9b.stderr);

    /* --anlauf: kleine erste Teile, danach wie bisher (Klaus 2026-10-23) */
    const tg = werkzeug.teilGroessen;
    const g30 = typeof tg === "function" ? tg(30000000, 14000000, true) : null;
    ok("ANLAUF: 30 MB werden 2 · 4 · 8 · 14 · 2 MB", g30 && g30.join(",") === "2000000,4000000,8000000,14000000,2000000", g30 && g30.join(","));
    ok("ANLAUF: ohne Schalter bleibt alles bei 14 MB", typeof tg === "function" && tg(30000000, 14000000, false).join(",") === "14000000,14000000,2000000");
    ok("ANLAUF: eine kleine Datei bleibt ein Teil", typeof tg === "function" && tg(1500000, 14000000, true).join(",") === "1500000");
    const r9c = lauf([film, "--id", "probe-f", "--titel", "Mit Anlauf", "--teil", "20000", "--anlauf", "--ohne-film"]);
    const f9 = listeK().videos.find((v) => v.id === "probe-f");
    ok("ANLAUF: --anlauf nimmt die Teilgrößen aus teilGroessen, Summe stimmt", r9c.status === 0 && f9 && f9.teile.reduce((x, t) => x + t.groesse, 0) === f9.groesse
      && f9.teile.map((t) => t.groesse).join(",") === tg(f9.groesse, 20000, true).join(","), r9c.status + " " + r9c.stderr);
    /* Kapitel (Klaus 2027-01-01): --kapitel beim Aufnehmen, --kapitel-nachtragen; nichts wird geschrieben, wenn die Liste nicht stimmt */
    const kdatei = (name, inhalt) => { const p = join(tmp, name); writeFileSync(p, typeof inhalt === "string" ? inhalt : JSON.stringify(inhalt)); return p; };
    const kSoll = [{ id: "anfang", t: 0, titel: "Anfang" }, { id: "mitte", t: 1, titel: "Mitte" }];
    const kGut = kdatei("k-gut.json", [{ id: "anfang", t: 0, titel: "Anfang" }, { id: "mitte", t: 1, titel: "  Mitte  " }]);
    const kSpaet = kdatei("k-spaet.json", [{ id: "anfang", t: 0, titel: "Anfang" }, { id: "spaet", t: 9, titel: "Zu spät" }]);
    const eintragK = (id) => listeK().videos.find((v) => v.id === id);
    const listeSha = () => sha(readFileSync(join(kopie, "videos.json")));
    const ordnerSha = (id) => readdirSync(join(kopie, "videos", id)).sort().map((n) => n + ":" + sha(readFileSync(join(kopie, "videos", id, n)))).join(" ");
    const rk1 = lauf([film, "--id", "probe-k", "--titel", "Mit Kapiteln", "--teil", "20000", "--ohne-film", "--kapitel", kGut]);
    const k1 = eintragK("probe-k");
    ok("KAPITEL: --kapitel beim Aufnehmen trägt die geprüfte Liste ein", rk1.status === 0 && !!k1 && JSON.stringify(k1.kapitel) === JSON.stringify(kSoll) && /2 Kapitel: 0:00 Anfang \[anfang\] · 0:01 Mitte \[mitte\]/.test(rk1.stdout), rk1.status + " " + rk1.stderr + JSON.stringify(k1 && k1.kapitel));
    ok("KAPITEL: der Eintrag mit Kapiteln besteht beide Prüfungen der Seite (Liste und Kapitel)", !!k1 && typeof gueltig === "function" && gueltig(k1) && typeof kapitelAus === "function" && kapitelAus(k1).length === 2);
    const rk2 = lauf([film, "--id", "probe-k2", "--titel", "x", "--teil", "20000", "--ohne-film", "--kapitel", kSpaet]);
    ok("KAPITEL: ein Kapitel hinter dem Ende: abgelehnt, BEVOR etwas geschrieben wird", rk2.status === 1 && /das Video ist nur/.test(rk2.stderr) && !existsSync(join(kopie, "videos", "probe-k2")) && !eintragK("probe-k2"), rk2.status + " " + rk2.stderr);
    const rk3 = lauf([film, "--id", "probe-k3", "--titel", "x", "--teil", "20000", "--ohne-film", "--kapitel", kGut], { ...process.env, PATH: dirname(NODE) });
    ok("KAPITEL: --kapitel ohne ffprobe (Länge nicht gemessen): abgelehnt, nichts geschrieben", rk3.status === 1 && /nicht gemessen/.test(rk3.stderr) && !existsSync(join(kopie, "videos", "probe-k3")) && !eintragK("probe-k3"), rk3.status + " " + rk3.stderr);
    const vorK = listeSha();
    for (const [name, inhalt, muster] of [
      ["Zeiten absteigend", [kSoll[1], kSoll[0]], /aufsteigen/],
      ["unbekanntes Feld", [{ id: "anfang", t: 0, titel: "Anfang", title: "x" }], /unbekanntes Feld „title“/],
      ["Kennung fehlt", [{ t: 0, titel: "Anfang" }], /Kennung \(id\) fehlt/],
      ["Kennung doppelt", [kSoll[0], { id: "anfang", t: 1, titel: "Mitte" }], /kommt zweimal vor/],
      ["Titel zu lang", [{ id: "lang", t: 0, titel: "x".repeat(33) }], /höchstens 32/],
      ["kein JSON", "{kaputt", /kein gültiges JSON/]
    ]) {
      const r = lauf(["--kapitel-nachtragen", "probe-k", kdatei("k-schlecht.json", inhalt)]);
      ok(`KAPITEL: --kapitel-nachtragen lehnt ab (${name}): Rückgabe 1 mit Grund, die Liste bleibt Byte für Byte`, r.status === 1 && muster.test(r.stderr) && listeSha() === vorK, r.status + " " + r.stderr);
    }
    const rk4 = lauf(["--kapitel-nachtragen", "probe-k", join(tmp, "gibt-es-nicht.json")]);
    ok("KAPITEL: --kapitel-nachtragen mit einer Datei, die es nicht gibt: Rückgabe 1", rk4.status === 1 && /nicht gefunden/.test(rk4.stderr), rk4.status + " " + rk4.stderr);
    const rk5 = lauf(["--kapitel-nachtragen", "probe-k"]);
    ok("KAPITEL: --kapitel-nachtragen ohne Datei: Rückgabe 2", rk5.status === 2 && /Welche Kapiteldatei/.test(rk5.stderr), rk5.status + " " + rk5.stderr);
    const rk6 = lauf(["--kapitel-nachtragen", "gibt-es-nicht", kGut]);
    ok("KAPITEL: --kapitel-nachtragen für eine unbekannte Kennung: Rückgabe 1, die Liste bleibt", rk6.status === 1 && listeSha() === vorK, rk6.status + " " + rk6.stderr);
    const vorE = eintragK("probe-e"), vorOrdnerE = ordnerSha("probe-e"), vorReihe = listeK().videos.map((v) => v.id).join(",");
    const rk7 = lauf(["--kapitel-nachtragen", "probe-e", kGut]);
    const nachE = eintragK("probe-e");
    ok("KAPITEL: --kapitel-nachtragen trägt die Liste in einen vorhandenen Eintrag ein", rk7.status === 0 && !!nachE && JSON.stringify(nachE.kapitel) === JSON.stringify(kSoll), rk7.status + " " + rk7.stderr);
    ok("KAPITEL: … der Rest des Eintrags bleibt stehen, die Reihenfolge der Liste auch", !!nachE && JSON.stringify({ ...nachE, kapitel: undefined }) === JSON.stringify({ ...vorE, kapitel: undefined }) && listeK().videos.map((v) => v.id).join(",") === vorReihe);
    ok("KAPITEL: … und die Videodateien sind unberührt", ordnerSha("probe-e") === vorOrdnerE);
    const rk8 = lauf(["--kapitel-nachtragen", "probe-e", kdatei("k-leer.json", [])]);
    ok("KAPITEL: eine leere Liste nimmt die Kapitel wieder weg — und das Werkzeug sagt es", rk8.status === 0 && !("kapitel" in eintragK("probe-e")) && /die 2 Kapitel sind weg/.test(rk8.stdout), rk8.status + " " + rk8.stdout);
    const rk9 = lauf(["--kapitel-nachtragen", "probe-d", kGut]);
    ok("KAPITEL: ein Video ohne gemessene Länge bekommt keine Kapitel (nichts geraten)", rk9.status === 1 && /nicht gemessen/.test(rk9.stderr) && !("kapitel" in eintragK("probe-d")), rk9.status + " " + rk9.stderr);
    const vorErsetzen = listeSha();
    const rk10 = lauf([film, "--id", "probe-k", "--titel", "Neu", "--teil", "20000", "--ohne-film", "--ersetzen"]);
    ok("KAPITEL: --ersetzen bei einem Video mit Kapiteln verlangt --kapitel oder --ohne-kapitel (nichts geht still verloren)", rk10.status === 1 && /--ohne-kapitel/.test(rk10.stderr) && listeSha() === vorErsetzen, rk10.status + " " + rk10.stderr);
    const rk11 = lauf([film, "--id", "probe-k", "--titel", "Neu", "--teil", "20000", "--ohne-film", "--ersetzen", "--kapitel", kGut, "--ohne-kapitel"]);
    ok("KAPITEL: --kapitel und --ohne-kapitel zusammen: Rückgabe 2", rk11.status === 2 && listeSha() === vorErsetzen, rk11.status + " " + rk11.stderr);
    const rk12 = lauf([film, "--id", "probe-k", "--titel", "Neu", "--teil", "20000", "--ohne-film", "--ersetzen", "--ohne-kapitel"]);
    ok("KAPITEL: mit --ohne-kapitel ersetzt es und sagt, dass die Kapitel weg sind", rk12.status === 0 && !("kapitel" in eintragK("probe-k")) && /die 2 alten sind weg/.test(rk12.stdout), rk12.status + " " + rk12.stdout + rk12.stderr);
    const rk13 = lauf([film, "--id", "probe-k", "--titel", "Neu", "--teil", "20000", "--ohne-film", "--ersetzen", "--kapitel", kGut]);
    ok("KAPITEL: --ersetzen mit --kapitel trägt die neue Liste ein", rk13.status === 0 && JSON.stringify(eintragK("probe-k").kapitel) === JSON.stringify(kSoll), rk13.status + " " + rk13.stderr);
    const rk14 = lauf(["--liste"]);
    ok("KAPITEL: --liste nennt, welches Video wie viele Kapitel trägt", rk14.status === 0 && /probe-k\s.*· 2 Kapitel/.test(rk14.stdout) && !/probe-e\s.*Kapitel/.test(rk14.stdout), rk14.stdout);
    /* Texte eines vorhandenen Eintrags ändern (HS-VIDEO 2 2027-01-01): --texte. probe-k trägt hier zwei Kapitel. */
    const vorT = listeSha(), vorTText = readFileSync(join(kopie, "videos.json"), "utf8"), vorTK = eintragK("probe-k"), vorOrdnerT = ordnerSha("probe-k");
    const reiheVorT = listeK().videos.map((v) => v.id).join(","), andereVorT = JSON.stringify(listeK().videos.filter((v) => v.id !== "probe-k"));
    const rt1 = lauf(["--texte", "probe-k", "--titel", "  Neuer Titel  ", "--beschreibung", "Neue Beschreibung."]);
    const nachTK = eintragK("probe-k") || {};
    ok("TEXTE: --texte ändert Titel und Beschreibung (ohne Rand-Leerzeichen) und nennt vorher und jetzt",
      rt1.status === 0 && nachTK.titel === "Neuer Titel" && nachTK.beschreibung === "Neue Beschreibung." && /Titel vorher: „Neu“/.test(rt1.stdout) && /Titel jetzt: +„Neuer Titel“/.test(rt1.stdout) &&
      /Beschreibung vorher: \(leer\)/.test(rt1.stdout) && /Beschreibung jetzt: +„Neue Beschreibung\.“/.test(rt1.stdout), rt1.status + " " + rt1.stdout + rt1.stderr);
    ok("TEXTE: … alles andere am Eintrag bleibt stehen, Feld für Feld in derselben Reihenfolge (auch die zwei Kapitel)",
      JSON.stringify({ ...nachTK, titel: vorTK.titel, beschreibung: vorTK.beschreibung }) === JSON.stringify(vorTK) && Array.isArray(nachTK.kapitel) && nachTK.kapitel.length === 2, JSON.stringify(nachTK).slice(0, 300));
    ok("TEXTE: … „aufgenommen“ bleibt (es ist dasselbe Video), und damit der Platz in der Liste",
      nachTK.aufgenommen === vorTK.aufgenommen && listeK().videos.map((v) => v.id).join(",") === reiheVorT, nachTK.aufgenommen + " statt " + vorTK.aufgenommen);
    ok("TEXTE: … die Videodateien sind unberührt, die anderen Einträge auch", ordnerSha("probe-k") === vorOrdnerT && JSON.stringify(listeK().videos.filter((v) => v.id !== "probe-k")) === andereVorT);
    ok("TEXTE: … und der Eintrag besteht weiter die Prüfung der Seite", typeof gueltig === "function" && gueltig(nachTK));
    const rt2 = lauf(["--texte", "probe-k", "--titel", "Nur der Titel"]);
    ok("TEXTE: nur --titel lässt die Beschreibung stehen", rt2.status === 0 && eintragK("probe-k").titel === "Nur der Titel" && eintragK("probe-k").beschreibung === "Neue Beschreibung." && !/Beschreibung/.test(rt2.stdout),
      rt2.status + " " + JSON.stringify(eintragK("probe-k").beschreibung) + " " + rt2.stdout + rt2.stderr);
    const rt3 = lauf(["--texte", "probe-k", "--beschreibung", "Nur die Beschreibung."]);
    ok("TEXTE: nur --beschreibung lässt den Titel stehen", rt3.status === 0 && eintragK("probe-k").titel === "Nur der Titel" && eintragK("probe-k").beschreibung === "Nur die Beschreibung." && !/Titel/.test(rt3.stdout),
      rt3.status + " " + JSON.stringify(eintragK("probe-k").titel) + " " + rt3.stdout + rt3.stderr);
    const vorT2 = listeSha();
    const rt4 = lauf(["--texte", "probe-k", "--titel", "Nur der Titel", "--beschreibung", "Nur die Beschreibung."]);
    ok("TEXTE: dieselben Texte noch einmal: nichts geschrieben, und das Werkzeug sagt es", rt4.status === 0 && /stehen schon so da — nichts geschrieben/.test(rt4.stdout) && listeSha() === vorT2, rt4.status + " " + rt4.stdout + rt4.stderr);
    for (const [name, args, code, muster] of [
      ["unbekannte Kennung", ["--texte", "gibt-es-nicht", "--titel", "x"], 1, /kein Video/],
      ["ungültige Kennung", ["--texte", "Probe K", "--titel", "x"], 2, /ungültige Kennung/],
      ["weder Titel noch Beschreibung", ["--texte", "probe-k"], 2, /fehlt --titel oder --beschreibung/],
      ["der Titel ist leer", ["--texte", "probe-k", "--titel", "   "], 1, /Titel ist leer/],
      ["Zeilenumbruch im Titel", ["--texte", "probe-k", "--titel", "Eins\nZwei"], 1, /Titel hat einen Zeilenumbruch/],
      ["der Titel ist zu lang", ["--texte", "probe-k", "--titel", "t".repeat(121)], 1, /höchstens 120/],
      ["Zeilenumbruch in der Beschreibung", ["--texte", "probe-k", "--beschreibung", "Eins\nZwei"], 1, /Beschreibung hat einen Zeilenumbruch/],
      ["die Beschreibung ist zu lang", ["--texte", "probe-k", "--beschreibung", "b".repeat(1001)], 1, /höchstens 1000/],
      ["--beschreibung und --ohne-beschreibung zusammen", ["--texte", "probe-k", "--beschreibung", "x", "--ohne-beschreibung"], 2, /eins von beiden/],
      ["eine Datei dabei", ["--texte", "probe-k", film, "--titel", "x"], 2, /gehört keine Datei/]
    ]) {
      const r = lauf(args);
      ok(`TEXTE: --texte lehnt ab (${name}): Rückgabe ${code}, die Liste bleibt Byte für Byte`, r.status === code && muster.test(r.stderr) && listeSha() === vorT2, r.status + " " + r.stderr);
    }
    const rt5 = lauf(["--texte", "probe-k", "--ohne-beschreibung"]);
    ok("TEXTE: --ohne-beschreibung leert die Beschreibung; das Feld bleibt an seinem Platz", rt5.status === 0 && eintragK("probe-k").beschreibung === "" && Object.keys(eintragK("probe-k")).join(",") === Object.keys(vorTK).join(",") &&
      /Beschreibung jetzt: +\(leer\)/.test(rt5.stdout), rt5.status + " " + rt5.stdout + rt5.stderr);
    const rt6 = lauf(["--texte", "probe-k", "--titel", vorTK.titel]);
    ok("TEXTE: zurückgeändert steht die Liste wieder Byte für Byte da wie vorher", rt6.status === 0 && listeSha() === vorT, rt6.status + " " + rt6.stdout + rt6.stderr);
    {
      /* ein alter Eintrag ohne das Feld „beschreibung“: es kommt hinter den Titel, nicht ans Ende */
      const dAlt = listeK(); delete dAlt.videos.find((v) => v.id === "probe-k").beschreibung;
      writeFileSync(join(kopie, "videos.json"), JSON.stringify(dAlt, null, 2) + "\n");
      const rt7 = lauf(["--texte", "probe-k", "--beschreibung", "Nachgetragen."]);
      const felder = Object.keys(eintragK("probe-k"));
      ok("TEXTE: fehlt einem alten Eintrag das Feld „beschreibung“, steht es danach hinter dem Titel",
        rt7.status === 0 && eintragK("probe-k").beschreibung === "Nachgetragen." && felder[felder.indexOf("titel") + 1] === "beschreibung" && felder.join(",") === Object.keys(vorTK).join(","), rt7.status + " " + felder.join(",") + " " + rt7.stderr);
      writeFileSync(join(kopie, "videos.json"), vorTText);
    }
    /* Umleitung alter Kennungen (HS-VIDEO 2027-01-01) */
    const umlVon = () => listeK().umleitungen;
    const reiheVorU = listeK().videos.map((v) => v.id).join(",");
    const ru1 = lauf(["--umleitung", "alt-weg", "probe-k"]);
    ok("UMLEITUNG: --umleitung trägt alt → neu ein und sagt, dass sie greift", ru1.status === 0 && JSON.stringify(umlVon()) === JSON.stringify({ "alt-weg": "probe-k" }) && /alt-weg → probe-k — greift/.test(ru1.stdout), ru1.status + " " + ru1.stdout + ru1.stderr);
    const ru2 = lauf(["--umleitung", "probe-e", "probe-k"]);
    ok("UMLEITUNG: eine Umleitung für eine Kennung, die noch in der Liste steht, wird eingetragen und ruht", ru2.status === 0 && umlVon()["probe-e"] === "probe-k" && /ruht/.test(ru2.stdout), ru2.status + " " + ru2.stdout + ru2.stderr);
    ok("UMLEITUNG: die Zuordnung steht nach der alten Kennung geordnet in der Liste, die Videos bleiben unberührt", Object.keys(umlVon()).join(",") === "alt-weg,probe-e" && listeK().videos.map((v) => v.id).join(",") === reiheVorU, Object.keys(umlVon()).join(",") + " · " + listeK().videos.map((v) => v.id).join(","));
    const vorU = listeSha();
    for (const [name, args, code, muster] of [
      ["das Ziel steht nicht in der Liste", ["--umleitung", "alt-x", "gibt-es-nicht"], 1, /steht nicht in der Liste/],
      ["Kette: das Ziel wird selbst umgeleitet", ["--umleitung", "alt-x", "probe-e"], 1, /keine Kette/],
      ["Kette: auf die alte Kennung zeigt schon eine Umleitung", ["--umleitung", "probe-k", "probe-d"], 1, /keine Kette/],
      ["ungültige Kennung", ["--umleitung", "Alt X", "probe-k"], 2, /ungültige alte Kennung/],
      ["ohne Ziel", ["--umleitung", "alt-x"], 2, /Wohin\?/]
    ]) {
      const r = lauf(args);
      ok(`UMLEITUNG: --umleitung lehnt ab (${name}): Rückgabe ${code}, die Liste bleibt Byte für Byte`, r.status === code && muster.test(r.stderr) && listeSha() === vorU, r.status + " " + r.stderr);
    }
    const ru3 = lauf(["--liste"]);
    ok("UMLEITUNG: --liste nennt jede Umleitung und ob sie greift oder ruht", /Umleitung: alt-weg → probe-k — greift/.test(ru3.stdout) && /Umleitung: probe-e → probe-k — ruht/.test(ru3.stdout), ru3.stdout);
    const ru4 = lauf(["--entfernen", "probe-e"]);
    ok("UMLEITUNG: wird das alte Video entfernt, sagt das Werkzeug, dass die Umleitung jetzt greift", ru4.status === 0 && /Alte Links auf probe-e führen jetzt zu probe-k/.test(ru4.stdout) && umlVon()["probe-e"] === "probe-k", ru4.status + " " + ru4.stdout + ru4.stderr);
    const ru5 = lauf(["--umleitung-entfernen", "probe-e"]);
    ok("UMLEITUNG: --umleitung-entfernen nimmt eine Umleitung weg", ru5.status === 0 && JSON.stringify(umlVon()) === JSON.stringify({ "alt-weg": "probe-k" }), ru5.status + " " + ru5.stdout + ru5.stderr);
    const ru6 = lauf(["--umleitung-entfernen", "nie-da"]);
    ok("UMLEITUNG: --umleitung-entfernen für eine unbekannte Kennung: Rückgabe 1", ru6.status === 1, String(ru6.status));
    const ru7 = lauf(["--entfernen", "probe-k"]);
    ok("UMLEITUNG: wird das ZIEL entfernt, warnt das Werkzeug, dass die Umleitung ins Leere läuft", ru7.status === 0 && /laufen jetzt ins Leere: alt-weg/.test(ru7.stderr), ru7.status + " " + ru7.stdout + ru7.stderr);
    const ru8 = lauf(["--umleitung-entfernen", "alt-weg"]);
    ok("UMLEITUNG: ist die letzte Umleitung weg, fällt das Feld aus der Liste", ru8.status === 0 && !("umleitungen" in listeK()), ru8.status + " " + JSON.stringify(umlVon()));
    /* Fassungen (HS-VIDEO 2027-01-01): --fassung-von beim Aufnehmen, --fassung-nachtragen, --fassung-loesen */
    const mach = (name, bild, sek) => { const p = join(tmp, name); execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=" + bild + ":rate=25", "-t", String(sek), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-an", p]); return p; };
    const klein = mach("klein.mp4", "256x144", 2), mittel = mach("mittel.mp4", "320x180", 2), langF = mach("lang.mp4", "256x144", 5), winzig = mach("winzig.mp4", "128x72", 2);
    const fas = (id) => { const v = eintragK(id); return v ? [v.stufe, v.fassungVon].join("/") : "fehlt"; };
    const rfh = lauf([film, "--id", "fas-haupt", "--titel", "Haupt", "--teil", "20000", "--ohne-film"]);
    ok("FASSUNG: ein Video ohne --fassung-von trägt keins der zwei Felder", rfh.status === 0 && fas("fas-haupt") === "/" && !("stufe" in eintragK("fas-haupt")) && !("fassungVon" in eintragK("fas-haupt")), rfh.status + " " + rfh.stderr + fas("fas-haupt"));
    const rf1 = lauf([klein, "--id", "fas-klein", "--titel", "Klein", "--teil", "20000", "--ohne-film", "--fassung-von", "fas-haupt"]);
    ok("FASSUNG: --fassung-von trägt die Fassung ein — Stufe aus dem gemessenen Bild (144p), fassungVon; die Hauptfassung bekommt ihre Stufe (240p)",
      rf1.status === 0 && fas("fas-klein") === "144p/fas-haupt" && fas("fas-haupt") === "240p/" && /EINE Karte mit der Wahl: 240p \(fas-haupt, [\d.]+ MB\) · 144p \(fas-klein, [\d.]+ MB\)/.test(rf1.stdout), rf1.status + " " + rf1.stdout + rf1.stderr);
    ok("FASSUNG: was das Werkzeug schreibt, lesen die Seiten als eine Familie", typeof fassungenVon === "function" && Array.from(fassungenVon(listeK().videos, "fas-klein")).map((v) => v.id).join(" ") === "fas-haupt fas-klein" && typeof gueltig === "function" && gueltig(eintragK("fas-klein")));
    const vorF = listeSha();
    for (const [name, args, env, code, muster, id] of [
      ["die Hauptfassung steht nicht in der Liste", [mittel, "--id", "fas-x", "--titel", "x", "--teil", "20000", "--ohne-film", "--fassung-von", "gibt-es-nicht"], null, 1, /steht nicht in der Liste/, "fas-x"],
      ["das Bild ist nicht gemessen (ohne ffprobe)", [mittel, "--id", "fas-x", "--titel", "x", "--teil", "20000", "--ohne-film", "--fassung-von", "fas-haupt"], { ...process.env, PATH: dirname(NODE) }, 1, /nicht gemessen/, "fas-x"],
      ["die Stufe ist schon vergeben", [klein, "--id", "fas-x", "--titel", "x", "--teil", "20000", "--ohne-film", "--fassung-von", "fas-haupt"], null, 1, /jede Stufe nur einmal/, "fas-x"],
      ["die kurze Seite liegt unter 100 Pixeln", [winzig, "--id", "fas-x", "--titel", "x", "--teil", "20000", "--ohne-film", "--fassung-von", "fas-haupt"], null, 1, /zwischen 100 und 9999/, "fas-x"],
      ["die Hauptfassung ist selbst eine Fassung", [mittel, "--id", "fas-x", "--titel", "x", "--teil", "20000", "--ohne-film", "--fassung-von", "fas-klein"], null, 1, /keine Kette/, "fas-x"]
    ]) {
      const r = lauf(args, env || undefined);
      ok(`FASSUNG: --fassung-von lehnt ab (${name}): Rückgabe ${code}, BEVOR etwas geschrieben wird`, r.status === code && muster.test(r.stderr) && listeSha() === vorF && !existsSync(join(kopie, "videos", id)), r.status + " " + r.stderr);
    }
    const mittelLang = mach("mittel-lang.mp4", "320x180", 5);
    const rf2 = lauf([mittelLang, "--id", "fas-x", "--titel", "x", "--teil", "20000", "--ohne-film", "--fassung-von", "fas-haupt"]);
    ok("FASSUNG: --fassung-von lehnt einen anderen Schnitt ab (freie Stufe, aber 5 s statt 2 s): nichts geschrieben", rf2.status === 1 && /nicht derselbe Schnitt/.test(rf2.stderr) && listeSha() === vorF && !existsSync(join(kopie, "videos", "fas-x")), rf2.status + " " + rf2.stderr);
    const rfm = lauf([mittel, "--id", "fas-mittel", "--titel", "Mittel", "--teil", "20000", "--ohne-film"]);
    const vorM = eintragK("fas-mittel"), vorOrdnerM = ordnerSha("fas-mittel"), reiheVorF = listeK().videos.map((v) => v.id).join(",");
    const rf3 = lauf(["--fassung-nachtragen", "fas-mittel", "fas-haupt"]);
    const nachM = eintragK("fas-mittel");
    ok("FASSUNG: --fassung-nachtragen trägt einen vorhandenen Eintrag als Fassung ein (180p von fas-haupt)", rfm.status === 0 && rf3.status === 0 && fas("fas-mittel") === "180p/fas-haupt" && /gehört jetzt zu fas-haupt/.test(rf3.stdout), rf3.status + " " + rf3.stdout + rf3.stderr);
    ok("FASSUNG: … der Rest des Eintrags bleibt stehen, die Reihenfolge der Liste auch, die Videodateien sind unberührt",
      !!nachM && JSON.stringify({ ...nachM, stufe: undefined, fassungVon: undefined }) === JSON.stringify(vorM) && listeK().videos.map((v) => v.id).join(",") === reiheVorF && ordnerSha("fas-mittel") === vorOrdnerM);
    ok("FASSUNG: die zwei Felder stehen am Ende des Eintrags, stufe vor fassungVon", !!nachM && Object.keys(nachM).slice(-2).join(",") === "stufe,fassungVon" && Object.keys(eintragK("fas-haupt")).slice(-1)[0] === "stufe", Object.keys(nachM || {}).slice(-3).join(","));
    const vorN = listeSha();
    const rf4 = lauf(["--fassung-nachtragen", "fas-mittel", "fas-haupt"]);
    ok("FASSUNG: --fassung-nachtragen ein zweites Mal ändert nichts (die Liste bleibt Byte für Byte)", rf4.status === 0 && listeSha() === vorN, rf4.status + " " + rf4.stderr);
    for (const [name, args, code, muster] of [
      ["die Hauptfassung ist selbst eine Fassung", ["--fassung-nachtragen", "probe-f", "fas-klein"], 1, /keine Kette/],
      ["das Video ist selbst Hauptfassung", ["--fassung-nachtragen", "fas-haupt", "probe-f"], 1, /keine Kette/],
      ["das Bild ist nicht gemessen", ["--fassung-nachtragen", "probe-d", "fas-haupt"], 1, /nicht gemessen/],
      ["unbekannte Kennung", ["--fassung-nachtragen", "gibt-es-nicht", "fas-haupt"], 1, /kein Video/],
      ["dieselbe Kennung zweimal", ["--fassung-nachtragen", "fas-haupt", "fas-haupt"], 2, /eigene Fassung/],
      ["ungültige Kennung", ["--fassung-nachtragen", "Fas Mittel", "fas-haupt"], 2, /ungültige Kennung/],
      ["ohne Hauptfassung", ["--fassung-nachtragen", "fas-mittel"], 2, /Fassung wovon\?/]
    ]) {
      const r = lauf(args);
      ok(`FASSUNG: --fassung-nachtragen lehnt ab (${name}): Rückgabe ${code}, die Liste bleibt Byte für Byte`, r.status === code && muster.test(r.stderr) && listeSha() === vorN, r.status + " " + r.stderr);
    }
    const rf5 = lauf(["--liste"]);
    ok("FASSUNG: --liste nennt die Hauptfassung mit ihrer Zahl und jede Fassung mit ihrer Stufe", /fas-haupt\s.*· Hauptfassung 240p \(3 Fassungen\)/.test(rf5.stdout) && /fas-klein\s.*· Fassung 144p von fas-haupt/.test(rf5.stdout) && /fas-mittel\s.*· Fassung 180p von fas-haupt/.test(rf5.stdout) && !/⚠ Fassungen/.test(rf5.stdout), rf5.stdout);
    const rt8 = lauf(["--texte", "fas-mittel", "--titel", "Mittel, neu"]);
    const nachMT = eintragK("fas-mittel") || {};
    ok("TEXTE: an einer Fassung bleiben Stufe und fassungVon stehen (am Ende des Eintrags); das Werkzeug nennt die Fassungen, die ihre eigenen Texte behalten",
      rt8.status === 0 && nachMT.titel === "Mittel, neu" && fas("fas-mittel") === "180p/fas-haupt" && Object.keys(nachMT).slice(-2).join(",") === "stufe,fassungVon" &&
      /Unverändert: fas-haupt, fas-klein\./.test(rt8.stdout) && eintragK("fas-haupt").titel === "Haupt" && eintragK("fas-klein").titel === "Klein", rt8.status + " " + rt8.stdout + rt8.stderr);
    const rt9 = lauf(["--texte", "fas-mittel", "--titel", "Mittel"]);
    ok("TEXTE: … zurückgeändert steht die Liste wieder Byte für Byte da", rt9.status === 0 && listeSha() === vorN, rt9.status + " " + rt9.stdout + rt9.stderr);
    const rf6 = lauf(["--entfernen", "fas-haupt"]);
    ok("FASSUNG: eine Hauptfassung mit Fassungen lässt sich nicht entfernen — nichts entfernt", rf6.status === 1 && /ist die Hauptfassung von 2 weiteren Fassungen/.test(rf6.stderr) && existsSync(join(kopie, "videos/fas-haupt")) && listeSha() === vorN, rf6.status + " " + rf6.stderr);
    const rf7 = lauf([klein, "--id", "fas-klein", "--titel", "Klein neu", "--teil", "20000", "--ohne-film", "--ersetzen"]);
    ok("FASSUNG: --ersetzen einer Fassung: sie bleibt, was sie war (Stufe neu gerechnet, fassungVon steht)", rf7.status === 0 && fas("fas-klein") === "144p/fas-haupt" && eintragK("fas-klein").titel === "Klein neu" && /Fassung 144p von fas-haupt/.test(rf7.stdout), rf7.status + " " + rf7.stdout + rf7.stderr);
    const rf8 = lauf([langF, "--id", "fas-klein", "--titel", "Klein, neuer Schnitt", "--teil", "20000", "--ohne-film", "--ersetzen"]);
    const probF = werkzeug.familienVon(listeK()).find((f) => f.hauptId === "fas-haupt");
    ok("FASSUNG: --ersetzen mit einem neuen Schnitt geht durch und WARNT: die Länge weicht von der Hauptfassung ab", rf8.status === 0 && /andere Länge als die Hauptfassung fas-haupt/.test(rf8.stderr) && fas("fas-klein") === "144p/fas-haupt", rf8.status + " " + rf8.stderr);
    ok("FASSUNG: … und familienVon nennt das Problem, bis alle Fassungen nachgezogen sind (--liste zeigt es)", !!probF && probF.probleme.some((t) => /fas-klein: .*ein anderer Schnitt/.test(t)) && /⚠ Fassungen von fas-haupt: fas-klein/.test(lauf(["--liste"]).stdout), JSON.stringify(probF && probF.probleme));
    lauf([klein, "--id", "fas-klein", "--titel", "Klein", "--teil", "20000", "--ohne-film", "--ersetzen"]);
    const vorH = listeSha(), vorOrdnerH = ordnerSha("fas-haupt");
    const rf9 = lauf([mittel, "--id", "fas-haupt", "--titel", "Haupt neu", "--teil", "20000", "--ohne-film", "--ersetzen"]);
    ok("FASSUNG: --ersetzen der Hauptfassung mit einer Stufe, die eine Fassung schon trägt: abgelehnt, nichts geschrieben", rf9.status === 1 && /trägt schon die Fassung fas-mittel/.test(rf9.stderr) && listeSha() === vorH && ordnerSha("fas-haupt") === vorOrdnerH, rf9.status + " " + rf9.stderr);
    const rf10 = lauf(["--fassung-loesen", "fas-haupt"]);
    ok("FASSUNG: --fassung-loesen an der Hauptfassung: Rückgabe 1, es nennt die Fassungen", rf10.status === 1 && /ist die Hauptfassung/.test(rf10.stderr) && /--fassung-loesen fas-klein/.test(rf10.stderr) && listeSha() === vorH, rf10.status + " " + rf10.stderr);
    const rf11 = lauf(["--fassung-loesen", "fas-mittel"]);
    ok("FASSUNG: --fassung-loesen macht aus der Fassung wieder einen eigenen Eintrag; die Hauptfassung behält ihre Stufe, solange sie eine Fassung hat",
      rf11.status === 0 && fas("fas-mittel") === "/" && !("stufe" in eintragK("fas-mittel")) && fas("fas-haupt") === "240p/" && fas("fas-klein") === "144p/fas-haupt", rf11.status + " " + rf11.stdout + rf11.stderr);
    const rf12 = lauf(["--fassung-loesen", "fas-mittel"]);
    ok("FASSUNG: --fassung-loesen an einem Eintrag, der keine Fassung ist: Rückgabe 1", rf12.status === 1 && /ist keine Fassung/.test(rf12.stderr), rf12.status + " " + rf12.stderr);
    const rf13 = lauf(["--entfernen", "fas-klein"]);
    ok("FASSUNG: wird die letzte Fassung entfernt, steht die Hauptfassung wieder wie ein einzelnes Video da (ohne Stufe) — und das Werkzeug sagt es",
      rf13.status === 0 && !eintragK("fas-klein") && !("stufe" in eintragK("fas-haupt")) && /fas-haupt hat keine weitere Fassung mehr/.test(rf13.stdout), rf13.status + " " + rf13.stdout + rf13.stderr);
    const rf14 = lauf(["--entfernen", "fas-haupt"]);
    ok("FASSUNG: danach lässt sich auch die frühere Hauptfassung entfernen", rf14.status === 0 && !eintragK("fas-haupt"), rf14.status + " " + rf14.stderr);
    const r10 = lauf(["--liste"]);
    ok("--liste nennt alle Videos und die Seitengröße", r10.status === 0 && /probe-a/.test(r10.stdout) && /probe-d/.test(r10.stdout) && /Seite:/.test(r10.stdout));
    const r11 = lauf(["--entfernen", "probe-a"]);
    ok("--entfernen: Ordner und Eintrag weg", r11.status === 0 && !existsSync(join(kopie, "videos/probe-a")) && !listeK().videos.some((v) => v.id === "probe-a"), r11.stderr);
    const r12 = lauf(["--entfernen", "gibt-es-nicht"]);
    ok("--entfernen einer unbekannten Kennung: Rückgabe 1", r12.status === 1, r12.status);
    const r13 = lauf(["--entfernen", "../videos"]);
    ok("--entfernen mit Pfad statt Kennung: Rückgabe 2, nichts gelöscht", r13.status === 2 && existsSync(join(kopie, "videos/probe-d")), r13.status);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

console.log(`\n${gruen} grün · ${rot} ROT · ${stumm} nicht lauffähig`);
process.exitCode = rot ? 1 : stumm ? 2 : 0;
