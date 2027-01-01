#!/usr/bin/env node
/* Ein Video in die Download-App aufnehmen, ersetzen oder entfernen.
 *
 *   node tools/video-aufnehmen.mjs <datei.mp4> --id <kennung> --titel "<Titel>"
 *        [--beschreibung "<ein, zwei Sätze>"] [--dateiname <name.mp4>]
 *        [--vorschau <bild.jpg> | --vorschau-bei <sekunden>] [--ersetzen] [--ohne-film] [--anlauf]
 *        [--kapitel <datei.json>] [--ohne-kapitel]
 *   node tools/video-aufnehmen.mjs --entfernen <kennung>
 *   node tools/video-aufnehmen.mjs --film-nachtragen <kennung>
 *   node tools/video-aufnehmen.mjs --kapitel-nachtragen <kennung> <datei.json>
 *   node tools/video-aufnehmen.mjs --umleitung <alte-kennung> <neue-kennung>
 *   node tools/video-aufnehmen.mjs --umleitung-entfernen <alte-kennung>
 *   node tools/video-aufnehmen.mjs --liste
 *
 * Was es tut:
 *   · zerlegt die Datei in Teile zu je 14 000 000 Bytes (videos/<kennung>/teil-NN.bin);
 *     mit --anlauf sind die ersten Teile klein (2 · 4 · 8 MB), damit der Stream nach
 *     wenigen Sekunden startet — der Spieler wartet nur auf den ERSTEN geprüften Teil
 *   · rechnet je Teil UND für die ganze Datei die SHA-256-Prüfsumme
 *   · liest Bild, Länge, Bildrate, Video- und Tonart mit ffprobe (fehlt ffprobe,
 *     steht „nicht gemessen“ da — nie eine geratene Zahl)
 *   · legt ein Vorschaubild ab (eigenes Bild, oder ein Standbild per ffmpeg)
 *   · legt einen Vorschaufilm ab (videos/<kennung>/vorschau.mp4: 960×540, ohne
 *     Ton, höchstens 14 MB) — für „Laden mit Vorschaufilm“. Ohne ffmpeg null,
 *     und der Knopf bleibt auf der Seite verborgen.
 *   · --film-nachtragen setzt die Teile eines vorhandenen Videos wieder
 *     zusammen (Prüfsumme gegen die Liste), legt NUR den Vorschaufilm neu an
 *     und lässt alles andere am Eintrag stehen.
 *   · trägt das Video in videos.json ein, das neueste zuerst
 *   · --kapitel <datei.json> gibt dem Video Kapitel mit: eine JSON-Liste
 *       [ { "id": "ueberblick", "t": 0, "titel": "Überblick" }, { "id": "scannen", "t": 12.5, "titel": "Scannen" } ]
 *     id: die feste Kennung des Kapitels (Regel wie die Video-Kennung, eindeutig je
 *     Video) — sie steht in Sprungadressen, die Apps fest in sich tragen
 *     (abspielen.html?id=<video>&kapitel=<id>), und bleibt bei einem Neuschnitt gleich;
 *     t in Sekunden, streng aufsteigend, innerhalb der gemessenen Länge; der Titel
 *     eine Zeile, höchstens 32 Zeichen; höchstens 40 Kapitel; nur diese drei Felder.
 *     Geprüft wird VOR dem Schreiben. Der Abspieler macht daraus eine Leiste mit
 *     einem Knopf je Kapitel (Klaus 2027-01-01: „wie ein Handbuch als Video“).
 *   · --kapitel-nachtragen setzt die Kapitel eines vorhandenen Videos (die ganze
 *     Liste wird ersetzt; eine leere Liste [] nimmt sie weg). Sonst bleibt der
 *     Eintrag stehen, die Videodateien werden nicht angefasst.
 *   · --ersetzen bei einem Video MIT Kapiteln verlangt --kapitel (die Zeiten
 *     ändern sich mit dem neuen Video) oder ausdrücklich --ohne-kapitel.
 *   · --umleitung trägt „alte Kennung → neue Kennung“ in videos.json ein
 *     (umleitungen). Sie greift auf den Seiten erst, wenn die alte Kennung NICHT
 *     mehr in der Liste steht und das Ziel darin steht: dann führen alte Links
 *     (abspielen.html?id=…, index.html?laden=…#video-…) zur neuen Fassung. Genau
 *     ein Schritt, keine Kette. Das Ziel muss beim Eintragen in der Liste stehen.
 *
 * Grenzen, die es selbst prüft (GitHub Pages):
 *   · eine Seite darf höchstens 1 GB groß sein → über 1 000 000 000 Bytes bricht es ab
 *   · ab 900 000 000 Bytes warnt es
 *   · keine Datei über 50 MB (GitHub warnt ab 50 MB, lehnt ab 100 MB ab)
 *
 * Ein Video, das es schon gibt, wird nur mit --ersetzen überschrieben. Ein
 * entferntes Video verschwindet von der Seite, bleibt aber in der Git-Historie
 * (das Depot wird davon nicht kleiner). */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync,
  readdirSync, rmSync, statSync, writeFileSync
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const TEIL_BYTES = 14000000;
export const SEITE_MAX = 1000000000;
export const SEITE_WARNUNG = 900000000;
export const DATEI_MAX = 50000000;
export const FILM_MAX = 14000000;
export const FILM_BREITE = 960;
export const FILM_HOEHE = 540;
/* Anlauf (Klaus 2026-10-23: „er lädt den ersten Teil, fängt an zu spielen und lädt im Hintergrund den zweiten"):
   der Kern spielt erst, wenn ein Teil ganz geladen und geprüft ist. Kleine erste Teile = schneller Start. */
export const ANLAUF = [2000000, 4000000, 8000000];
export function teilGroessen(groesse, teilBytes, anlauf) {
  const out = []; let pos = 0, n = 0;
  while (pos < groesse) { const soll = anlauf && n < ANLAUF.length ? Math.min(ANLAUF[n], teilBytes) : teilBytes; const l = Math.min(soll, groesse - pos); out.push(l); pos += l; n++; }
  return out;
}
export const KENNUNG = /^[a-z0-9][a-z0-9-]{1,59}$/;

/* Kapitel (Klaus 2027-01-01: „Zum Beispiel Scan, ein Button, dann springt es zu dem Punkt im Video“).
   Dieselben zwei Grenzen und dieselbe Kennungs-Regel stehen in assets/abspielen.js; die Smoke-Probe vergleicht sie.
   Das Werkzeug ist am Eingang strenger als die Seite: es lehnt unbekannte Felder ab (ein
   Tippfehler wie „title“ ginge sonst still verloren). Die Seite überliest sie. */
export const KAPITEL_MAX = 40;
export const KAPITEL_TITEL_MAX = 32;
function uhr(s) { const m = Math.floor(s / 60), r = Math.floor(s % 60); return m + ":" + String(r).padStart(2, "0"); }
/* Gibt { ok: true, kapitel } oder { ok: false, grund }. Schreibt nichts, bricht nichts ab. */
export function kapitelPruefen(roh, dauer) {
  const nein = (grund) => ({ ok: false, grund });
  if (!Array.isArray(roh)) return nein('die Datei muss eine JSON-Liste sein: [ { "id": "scannen", "t": 0, "titel": "Scannen" }, … ]');
  if (!roh.length) return { ok: true, kapitel: [] };
  if (roh.length > KAPITEL_MAX) return nein(`${roh.length} Kapitel — höchstens ${KAPITEL_MAX}`);
  if (typeof dauer !== "number" || !Number.isFinite(dauer) || dauer <= 0) {
    return nein("die Länge des Videos ist nicht gemessen (ffprobe fehlte) — ohne sie lässt sich nicht prüfen, ob die Kapitel im Video liegen");
  }
  const kapitel = [], kennungen = new Set();
  let davor = -1;
  for (let i = 0; i < roh.length; i++) {
    const k = roh[i], nr = "Kapitel " + (i + 1);
    if (!k || typeof k !== "object" || Array.isArray(k)) return nein(`${nr}: erwartet wird { "id": "<kennung>", "t": <Sekunden>, "titel": "<kurz>" }`);
    const fremd = Object.keys(k).filter((n) => n !== "id" && n !== "t" && n !== "titel");
    if (fremd.length) return nein(`${nr}: unbekanntes Feld „${fremd[0]}“ (erlaubt sind nur id, t und titel)`);
    if (typeof k.id !== "string" || !KENNUNG.test(k.id)) return nein(`${nr}: die Kennung (id) fehlt oder ist ungültig — klein, a–z, 0–9, Bindestrich, 2 bis 60 Zeichen, z. B. "scannen"`);
    if (kennungen.has(k.id)) return nein(`${nr}: die Kennung „${k.id}“ kommt zweimal vor — sie muss je Video eindeutig sein`);
    kennungen.add(k.id);
    if (typeof k.t !== "number" || !Number.isFinite(k.t)) return nein(`${nr}: t muss eine Zahl in Sekunden sein`);
    const t = Math.round(k.t * 1000) / 1000;
    if (t < 0) return nein(`${nr}: t ist negativ`);
    if (t <= davor) return nein(`${nr} (${t} s) beginnt nicht nach dem Kapitel davor (${davor} s) — die Zeiten müssen aufsteigen`);
    if (t >= dauer) return nein(`${nr} beginnt bei ${t} s — das Video ist nur ${dauer} s lang`);
    if (typeof k.titel !== "string") return nein(`${nr}: der Titel fehlt`);
    const titel = k.titel.trim();
    if (!titel) return nein(`${nr}: der Titel ist leer`);
    if (/[\u0000-\u001f\u007f]/.test(titel)) return nein(`${nr}: der Titel hat einen Zeilenumbruch oder ein Steuerzeichen — er steht in einer Zeile auf einem Knopf`);
    if (titel.length > KAPITEL_TITEL_MAX) return nein(`${nr}: der Titel hat ${titel.length} Zeichen — höchstens ${KAPITEL_TITEL_MAX} (er steht auf einem Knopf)`);
    kapitel.push({ id: k.id, t, titel });
    davor = t;
  }
  return { ok: true, kapitel };
}
/* Umleitungen alter Video-Kennungen (HS-VIDEO 2027-01-01: „damit alte Links aus Apps und verschickten Seiten nicht
   ins Leere laufen, wenn ich alte Videos lösche“). Eine Stelle: videos.json → umleitungen { alt: neu }.
   Gibt { ok: true } oder { ok: false, grund, code }. Dieselbe Regel wie umleitungZiel() auf den Seiten, nur strenger:
   beim Eintragen muss das Ziel in der Liste stehen, und eine Kette wird abgelehnt (die Seiten folgen ihr nie). */
export function umleitungPruefen(d, alt, neu) {
  const nein = (grund, code = 1) => ({ ok: false, grund, code });
  if (typeof alt !== "string" || !KENNUNG.test(alt)) return nein("ungültige alte Kennung: " + alt, 2);
  if (typeof neu !== "string" || !KENNUNG.test(neu)) return nein("ungültige neue Kennung: " + neu, 2);
  if (alt === neu) return nein("alte und neue Kennung sind gleich", 2);
  const videos = d && Array.isArray(d.videos) ? d.videos : [];
  const u = umleitungenVon(d);
  if (!videos.some((v) => v.id === neu)) return nein(`das Ziel „${neu}“ steht nicht in der Liste — eine Umleitung dorthin liefe ins Leere`);
  if (Object.prototype.hasOwnProperty.call(u, neu)) return nein(`„${neu}“ wird selbst umgeleitet (nach „${u[neu]}“) — keine Kette; trag das Ziel direkt ein`);
  const zeigtAufAlt = Object.keys(u).filter((k) => u[k] === alt);
  if (zeigtAufAlt.length) return nein(`auf „${alt}“ zeigt schon eine Umleitung (von „${zeigtAufAlt[0]}“) — keine Kette; richte sie erst auf das neue Ziel`);
  return { ok: true };
}
/* Nur eigene, gültige Paare — was von Hand verdorben wurde, zählt nicht. */
export function umleitungenVon(d) {
  const roh = d && d.umleitungen, aus = {};
  if (!roh || typeof roh !== "object" || Array.isArray(roh)) return aus;
  for (const k of Object.keys(roh)) if (KENNUNG.test(k) && typeof roh[k] === "string" && KENNUNG.test(roh[k]) && roh[k] !== k) aus[k] = roh[k];
  return aus;
}
/* Greift, ruht oder läuft ins Leere — so wie die Seiten es sehen. */
export function umleitungLage(d, alt) {
  const videos = d && Array.isArray(d.videos) ? d.videos : [], u = umleitungenVon(d);
  if (!Object.prototype.hasOwnProperty.call(u, alt)) return "keine";
  if (videos.some((v) => v.id === alt)) return "ruht";
  return videos.some((v) => v.id === u[alt]) ? "greift" : "leer";
}

export function kapitelZeile(kapitel) { return kapitel.map((k) => uhr(k.t) + " " + k.titel + " [" + k.id + "]").join(" · "); }

const WURZEL = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LISTE = join(WURZEL, "videos.json");

function fehler(text, code = 1) {
  console.error("✗ " + text);
  process.exit(code);
}

function argumente(argv) {
  const a = { frei: [] };
  for (let i = 0; i < argv.length; i++) {
    const s = argv[i];
    if (!s.startsWith("--")) { a.frei.push(s); continue; }
    const name = s.slice(2);
    if (name === "ersetzen" || name === "liste" || name === "ohne-film" || name === "anlauf" || name === "ohne-kapitel") { a[name] = true; continue; }
    const wert = argv[i + 1];
    /* Ein Schalter ohne Wert ist ein Fehler, kein stiller Rückfall auf die Vorgabe. */
    if (wert === undefined || wert.startsWith("--") || wert === "") fehler(`--${name} braucht einen Wert`, 2);
    a[name] = wert; i++;
  }
  return a;
}

export function listeLesen(datei = LISTE) {
  if (!existsSync(datei)) return { fassung: 1, videos: [] };
  const d = JSON.parse(readFileSync(datei, "utf8"));
  if (!d || !Array.isArray(d.videos)) throw new Error("videos.json hat keine Liste „videos“");
  return d;
}

function listeSchreiben(d, datei = LISTE) {
  d.videos.sort((x, y) => String(y.aufgenommen).localeCompare(String(x.aufgenommen)));
  /* Umleitungen: nach der alten Kennung geordnet, damit ein Unterschied in der Liste lesbar bleibt; leer fällt das Feld weg */
  if (d.umleitungen !== undefined) {
    const u = umleitungenVon(d), geordnet = {};
    Object.keys(u).sort().forEach((k) => { geordnet[k] = u[k]; });
    if (Object.keys(geordnet).length) d.umleitungen = geordnet; else delete d.umleitungen;
  }
  writeFileSync(datei, JSON.stringify(d, null, 2) + "\n");
}

/* Alle Bytes, die die Seite ausliefert. Pages veröffentlicht das ganze Depot,
   also zählen tests/ und tools/ mit; nur .git und node_modules (nie committet) nicht. */
export function seitenGroesse(wurzel = WURZEL) {
  let summe = 0;
  const weg = new Set([".git", "node_modules"]);
  (function lauf(ordner) {
    for (const e of readdirSync(ordner, { withFileTypes: true })) {
      if (weg.has(e.name) && ordner === wurzel) continue;
      const p = join(ordner, e.name);
      if (e.isDirectory()) lauf(p);
      else if (e.isFile()) summe += statSync(p).size;
    }
  })(wurzel);
  return summe;
}

function messen(datei) {
  try {
    const roh = execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", datei], { encoding: "utf8" });
    const j = JSON.parse(roh);
    const v = (j.streams || []).find((s) => s.codec_type === "video");
    const t = (j.streams || []).find((s) => s.codec_type === "audio");
    const bruch = (s) => { const [z, n] = String(s || "0/1").split("/").map(Number); return n ? z / n : null; };
    const codec = (c) => ({ h264: "H.264", hevc: "H.265", vp9: "VP9", av1: "AV1", aac: "AAC", opus: "Opus", mp3: "MP3" }[c] || (c ? c.toUpperCase() : null));
    return {
      breite: v ? v.width : null,
      hoehe: v ? v.height : null,
      dauer: j.format && j.format.duration ? Math.round(Number(j.format.duration) * 1000) / 1000 : null,
      fps: v ? Math.round(bruch(v.r_frame_rate) * 100) / 100 : null,
      video: v ? codec(v.codec_name) : null,
      videoBitrate: v && v.bit_rate ? Number(v.bit_rate) : null,
      ton: t ? codec(t.codec_name) : null,
      tonHz: t && t.sample_rate ? Number(t.sample_rate) : null,
      tonKanaele: t ? t.channels : null
    };
  } catch (e) {
    console.warn("⚠ ffprobe fehlt oder kann die Datei nicht lesen — Bilddaten stehen als „nicht gemessen“ da.");
    return { breite: null, hoehe: null, dauer: null, fps: null, video: null, videoBitrate: null, ton: null, tonHz: null, tonKanaele: null };
  }
}

function zerlegen(datei, zielOrdner, laengen) {
  const groesse = statSync(datei).size;
  const ganz = createHash("sha256");
  const teile = [];
  const fd = openSync(datei, "r");
  try {
    let pos = 0, n = 0;
    while (pos < groesse) {
      const laenge = laengen[n];
      const buf = Buffer.alloc(laenge);
      let gelesen = 0;
      while (gelesen < laenge) gelesen += readSync(fd, buf, gelesen, laenge - gelesen, pos + gelesen);
      ganz.update(buf);
      const name = "teil-" + String(n).padStart(2, "0") + ".bin";
      writeFileSync(join(zielOrdner, name), buf);
      teile.push({ groesse: laenge, sha256: createHash("sha256").update(buf).digest("hex") });
      pos += laenge; n++;
    }
  } finally { closeSync(fd); }
  return { groesse, sha256: ganz.digest("hex"), teile };
}

function vorschauAnlegen(datei, zielOrdner, a, dauer) {
  const ziel = join(zielOrdner, "vorschau.jpg");
  if (a.vorschau) {
    if (!existsSync(a.vorschau)) fehler("Vorschaubild nicht gefunden: " + a.vorschau);
    if (statSync(a.vorschau).size > 2000000) fehler("Vorschaubild über 2 MB — bitte kleiner (1280 px breit genügt)");
    copyFileSync(a.vorschau, ziel);
    return true;
  }
  const bei = a["vorschau-bei"] !== undefined ? Number(a["vorschau-bei"]) : (dauer ? Math.min(dauer * 0.4, dauer - 0.1) : 1);
  if (!Number.isFinite(bei) || bei < 0) fehler("--vorschau-bei braucht eine Zahl in Sekunden");
  try {
    execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", String(bei), "-i", datei, "-frames:v", "1",
      "-vf", "scale='min(1280,iw)':-2", "-q:v", "4", ziel], { stdio: ["ignore", "ignore", "pipe"] });
    return existsSync(ziel);
  } catch (e) {
    console.warn("⚠ ffmpeg fehlt — kein Vorschaubild. Mit --vorschau <bild.jpg> eins mitgeben.");
    return false;
  }
}

/* Der Vorschaufilm: dasselbe Video, klein und stumm, für das Fenster der Ladeschau.
   Die Bitrate wird aus der Länge gerechnet, damit er unter FILM_MAX bleibt; ist er
   trotzdem zu groß, wird mit halber Bitrate neu gerechnet. Ohne ffmpeg: null. */
function filmAnlegen(datei, zielOrdner, dauer) {
  const ziel = join(zielOrdner, "vorschau.mp4");
  const sek = dauer && dauer > 0 ? dauer : 60;
  let kbit = Math.min(1600, Math.floor(FILM_MAX * 0.85 * 8 / sek / 1000));
  for (let versuch = 0; versuch < 4; versuch++) {
    try {
      execFileSync("ffmpeg", ["-v", "error", "-y", "-i", datei, "-an", "-map_metadata", "-1",
        "-vf", `scale=${FILM_BREITE}:${FILM_HOEHE}:force_original_aspect_ratio=decrease,pad=${FILM_BREITE}:${FILM_HOEHE}:(ow-iw)/2:(oh-ih)/2,setsar=1`,
        "-c:v", "libx264", "-preset", "slow", "-profile:v", "main", "-pix_fmt", "yuv420p",
        "-b:v", kbit + "k", "-maxrate", Math.floor(kbit * 1.5) + "k", "-bufsize", kbit * 2 + "k",
        "-movflags", "+faststart", ziel], { stdio: ["ignore", "ignore", "pipe"] });
    } catch (e) {
      if (existsSync(ziel)) rmSync(ziel);
      console.warn("⚠ ffmpeg fehlt oder scheiterte — kein Vorschaufilm. Der Knopf „Laden mit Vorschaufilm“ bleibt verborgen.");
      return null;
    }
    const groesse = statSync(ziel).size;
    if (groesse > 0 && groesse <= FILM_MAX) {
      return { groesse, sha256: createHash("sha256").update(readFileSync(ziel)).digest("hex") };
    }
    kbit = Math.floor(kbit / 2);
  }
  rmSync(ziel);
  console.warn("⚠ der Vorschaufilm blieb über 14 MB — keiner angelegt.");
  return null;
}

function filmEintrag(id, f) {
  return f ? { pfad: `videos/${id}/vorschau.mp4`, groesse: f.groesse, sha256: f.sha256 } : null;
}

/* Für ein Video, das schon da ist: Teile zusammensetzen, Prüfsumme gegen die
   Liste, nur den Vorschaufilm neu anlegen. Der Rest des Eintrags bleibt stehen. */
function filmNachtragen(id, wurzel = WURZEL) {
  if (!KENNUNG.test(id)) fehler("ungültige Kennung: " + id, 2);
  const d = listeLesen(join(wurzel, "videos.json"));
  const v = d.videos.find((x) => x.id === id);
  if (!v) fehler("kein Video mit der Kennung " + id);
  const ordner = join(wurzel, "videos", id);
  const ganz = join(ordner, ".ganz-" + process.pid + ".mp4");
  const h = createHash("sha256");
  try {
    const teile = v.teile.map((t, i) => {
      const b = readFileSync(join(ordner, "teil-" + String(i).padStart(2, "0") + ".bin"));
      if (b.length !== t.groesse || createHash("sha256").update(b).digest("hex") !== t.sha256) fehler(`Teil ${i + 1} stimmt nicht mit der Liste überein`);
      h.update(b);
      return b;
    });
    if (h.digest("hex") !== v.sha256) fehler("das zusammengesetzte Video stimmt nicht mit der Liste überein");
    writeFileSync(ganz, Buffer.concat(teile));
    const f = filmAnlegen(ganz, ordner, v.dauer);
    v.vorschauFilm = filmEintrag(id, f);
    listeSchreiben(d, join(wurzel, "videos.json"));
    console.log(f ? `✓ ${id}: Vorschaufilm ${(f.groesse / 1e6).toFixed(1)} MB` : `⚠ ${id}: kein Vorschaufilm`);
  } finally { if (existsSync(ganz)) rmSync(ganz); }
}

/* Die Kapiteldatei lesen. Prüfen tut kapitelPruefen — hier nur: da und JSON. */
function kapitelLesen(datei) {
  if (!existsSync(datei)) fehler("Kapiteldatei nicht gefunden: " + datei);
  try { return JSON.parse(readFileSync(datei, "utf8")); }
  catch (e) { fehler("die Kapiteldatei ist kein gültiges JSON: " + (e && e.message || e)); }
}

/* Für ein Video, das schon da ist: NUR die Kapitel setzen. Die ganze Liste wird
   ersetzt, eine leere Liste nimmt sie weg. Geprüft wird gegen die gemessene Länge
   aus dem Eintrag; die Videodateien fasst das hier nicht an. */
function kapitelNachtragen(id, datei, wurzel = WURZEL) {
  if (!KENNUNG.test(String(id))) fehler("ungültige Kennung: " + id, 2);
  if (!datei) fehler("Welche Kapiteldatei? node tools/video-aufnehmen.mjs --kapitel-nachtragen <kennung> <datei.json>", 2);
  const d = listeLesen(join(wurzel, "videos.json"));
  const v = d.videos.find((x) => x.id === id);
  if (!v) fehler("kein Video mit der Kennung " + id);
  const p = kapitelPruefen(kapitelLesen(datei), v.dauer);
  if (!p.ok) fehler("Kapitelliste: " + p.grund + " — nichts geschrieben.");
  const hatte = Array.isArray(v.kapitel) ? v.kapitel.length : 0;
  if (p.kapitel.length) v.kapitel = p.kapitel; else delete v.kapitel;
  listeSchreiben(d, join(wurzel, "videos.json"));
  if (p.kapitel.length) console.log(`✓ ${id}: ${p.kapitel.length} Kapitel eingetragen` + (hatte ? ` (vorher ${hatte})` : "") + `\n  ${kapitelZeile(p.kapitel)}`);
  else console.log(`✓ ${id}: leere Liste — ` + (hatte ? `die ${hatte} Kapitel sind weg.` : "es standen keine Kapitel da."));
  console.log("  Jetzt prüfen: node tests/smoke.mjs");
}

const LAGE_TEXT = { greift: "greift", ruht: "ruht (die alte Kennung steht noch in der Liste)", leer: "läuft ins Leere (das Ziel steht nicht in der Liste)" };

function umleitungSetzen(alt, neu, wurzel = WURZEL) {
  if (!neu) fehler("Wohin? node tools/video-aufnehmen.mjs --umleitung <alte-kennung> <neue-kennung>", 2);
  const d = listeLesen(join(wurzel, "videos.json"));
  const p = umleitungPruefen(d, alt, neu);
  if (!p.ok) fehler("Umleitung: " + p.grund + " — nichts geschrieben.", p.code);
  const u = umleitungenVon(d), vorher = u[alt];
  u[alt] = neu;
  d.umleitungen = u;
  listeSchreiben(d, join(wurzel, "videos.json"));
  console.log(`✓ Umleitung: ${alt} → ${neu}` + (vorher && vorher !== neu ? ` (vorher → ${vorher})` : "") + ` — ${LAGE_TEXT[umleitungLage(d, alt)]}`);
  console.log("  Jetzt prüfen: node tests/smoke.mjs");
}

function umleitungEntfernen(alt, wurzel = WURZEL) {
  if (!KENNUNG.test(String(alt))) fehler("ungültige Kennung: " + alt, 2);
  const d = listeLesen(join(wurzel, "videos.json"));
  const u = umleitungenVon(d);
  if (!Object.prototype.hasOwnProperty.call(u, alt)) fehler("keine Umleitung für " + alt);
  const ziel = u[alt];
  delete u[alt];
  d.umleitungen = u;
  listeSchreiben(d, join(wurzel, "videos.json"));
  console.log(`✓ Umleitung entfernt: ${alt} (zeigte auf ${ziel})`);
}

function entfernen(id, wurzel = WURZEL) {
  if (!KENNUNG.test(id)) fehler("ungültige Kennung: " + id, 2);
  const d = listeLesen(join(wurzel, "videos.json"));
  const vorher = d.videos.length;
  d.videos = d.videos.filter((v) => v.id !== id);
  const ordner = join(wurzel, "videos", id);
  if (d.videos.length === vorher && !existsSync(ordner)) fehler("kein Video mit der Kennung " + id);
  if (existsSync(ordner)) rmSync(ordner, { recursive: true });
  listeSchreiben(d, join(wurzel, "videos.json"));
  console.log("✓ entfernt: " + id + " — von der Seite weg, in der Git-Historie bleibt es.");
  /* Was das für alte Links heißt: greift jetzt eine Umleitung, oder laufen welche ins Leere? */
  const u = umleitungenVon(d);
  if (Object.prototype.hasOwnProperty.call(u, id)) {
    const lage = umleitungLage(d, id);
    if (lage === "greift") console.log(`  Alte Links auf ${id} führen jetzt zu ${u[id]} (Umleitung greift).`);
    else console.warn(`⚠ die Umleitung ${id} → ${u[id]} läuft ins Leere: das Ziel steht nicht in der Liste.`);
  } else console.log(`  Für ${id} steht keine Umleitung in der Liste: alte Links darauf zeigen künftig das erste Video mit einem Hinweis.`);
  const aufDies = Object.keys(u).filter((k) => u[k] === id);
  if (aufDies.length) console.warn(`⚠ ${aufDies.length} Umleitung(en) zeigten auf ${id} und laufen jetzt ins Leere: ${aufDies.join(", ")}. Mit --umleitung neu ausrichten.`);
}

function aufnehmen(a) {
  const quelle = a.frei[0];
  if (!quelle) fehler("Welche Datei? node tools/video-aufnehmen.mjs <datei.mp4> --id … --titel …", 2);
  if (!existsSync(quelle)) fehler("Datei nicht gefunden: " + quelle);
  const id = a.id;
  if (!id || !KENNUNG.test(id)) fehler("--id fehlt oder ist ungültig (klein, Ziffern, Bindestriche, z. B. werbevideo-60s)", 2);
  if (!a.titel) fehler("--titel fehlt", 2);
  const teilBytes = a.teil ? Number(a.teil) : TEIL_BYTES;
  if (!Number.isInteger(teilBytes) || teilBytes < 1000 || teilBytes > DATEI_MAX) fehler("--teil muss zwischen 1000 und 50 000 000 Bytes liegen", 2);

  const d = listeLesen();
  const alt = d.videos.find((v) => v.id === id);
  const ordner = join(WURZEL, "videos", id);
  if ((alt || existsSync(ordner)) && !a.ersetzen) fehler(`ein Video „${id}“ gibt es schon — mit --ersetzen überschreiben`);
  if (a.kapitel !== undefined && a["ohne-kapitel"]) fehler("--kapitel und --ohne-kapitel zusammen — eins von beiden", 2);
  /* Ein ersetztes Video hat andere Zeiten: die alten Kapitel passen nicht mehr. Still
     wegfallen sollen sie aber auch nicht — also neu mitgeben oder ausdrücklich verzichten. */
  const alteKapitel = alt && Array.isArray(alt.kapitel) ? alt.kapitel.length : 0;
  if (alteKapitel && a.kapitel === undefined && !a["ohne-kapitel"]) {
    fehler(`„${id}“ hat ${alteKapitel} Kapitel. Mit dem neuen Video ändern sich die Zeiten: mit --kapitel <datei.json> die neue Liste mitgeben oder mit --ohne-kapitel ausdrücklich darauf verzichten.`);
  }

  const neuGroesse = statSync(quelle).size;
  /* VOR dem Schreiben prüfen: ein Abbruch mittendrin ließe halbe Teile liegen */
  const laengen = teilGroessen(neuGroesse, teilBytes, a.anlauf);
  if (laengen.length > 100) fehler("mehr als 100 Teile — die Seite zählt zweistellig (teil-00 … teil-99). Größeres --teil wählen.");
  const altGroesse = existsSync(ordner) ? seitenGroesse(ordner) : 0;
  /* der Vorschaufilm zählt mit, höchstens FILM_MAX */
  const danach = seitenGroesse() - altGroesse + neuGroesse + FILM_MAX;
  if (danach > SEITE_MAX) {
    fehler(`danach wäre die Seite ${(danach / 1e6).toFixed(1)} MB groß — GitHub Pages erlaubt höchstens 1 000 MB. Erst ein Video entfernen (--entfernen).`);
  }

  /* Erst messen, dann schreiben: die Kapitel werden gegen die gemessene Länge geprüft,
     und ein Fehler darin soll keine halben Teile hinterlassen. */
  const m = messen(quelle);
  let kapitel = [];
  if (a.kapitel !== undefined) {
    const p = kapitelPruefen(kapitelLesen(a.kapitel), m.dauer);
    if (!p.ok) fehler("Kapitelliste: " + p.grund + " — nichts geschrieben.");
    kapitel = p.kapitel;
  }

  if (existsSync(ordner)) rmSync(ordner, { recursive: true });
  mkdirSync(ordner, { recursive: true });
  const z = zerlegen(quelle, ordner, laengen);
  const mitVorschau = vorschauAnlegen(quelle, ordner, a, m.dauer);
  /* --ohne-film: eine kleinere Fassung desselben Videos braucht keinen eigenen
     Vorschaufilm — sie stünde sonst mit 11 MB für nichts im Depot. */
  const film = a["ohne-film"] ? null : filmAnlegen(quelle, ordner, m.dauer);

  const eintrag = {
    id,
    titel: a.titel,
    beschreibung: a.beschreibung || "",
    dateiname: a.dateiname || (id + ".mp4"),
    groesse: z.groesse,
    sha256: z.sha256,
    vorschau: mitVorschau ? `videos/${id}/vorschau.jpg` : null,
    vorschauFilm: filmEintrag(id, film),
    ...m,
    aufgenommen: new Date().toISOString(),
    teile: z.teile
  };
  if (kapitel.length) eintrag.kapitel = kapitel;
  d.videos = d.videos.filter((v) => v.id !== id);
  d.videos.push(eintrag);
  listeSchreiben(d);

  console.log(`✓ ${id}: ${z.teile.length} Teile · ${(z.groesse / 1e6).toFixed(1)} MB · sha256 ${z.sha256}`);
  const jetzt = seitenGroesse();
  console.log(`  Seite jetzt ${(jetzt / 1e6).toFixed(1)} MB von 1 000 MB` + (film ? ` · Vorschaufilm ${(film.groesse / 1e6).toFixed(1)} MB` : " · kein Vorschaufilm"));
  const ua = umleitungenVon(d);
  if (Object.prototype.hasOwnProperty.call(ua, id)) console.log(`  Hinweis: für ${id} steht eine Umleitung nach ${ua[id]} in der Liste. Sie ruht, solange dieses Video da ist.`);
  if (kapitel.length) console.log(`  ${kapitel.length} Kapitel: ${kapitelZeile(kapitel)}`);
  else if (alteKapitel) console.log(`  ohne Kapitel (--ohne-kapitel): die ${alteKapitel} alten sind weg.`);
  if (jetzt > SEITE_WARNUNG) console.warn("⚠ die Seite nähert sich der Grenze von 1 GB.");
  console.log("  Jetzt prüfen: node tests/smoke.mjs");
}

const istDirekt = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (istDirekt) {
  const a = argumente(process.argv.slice(2));
  if (a.liste) {
    const dl = listeLesen();
    for (const v of dl.videos) console.log(`${v.id}  ${(v.groesse / 1e6).toFixed(1)} MB  ${v.titel}` + (Array.isArray(v.kapitel) && v.kapitel.length ? `  · ${v.kapitel.length} Kapitel` : ""));
    const ul = umleitungenVon(dl);
    for (const k of Object.keys(ul)) console.log(`Umleitung: ${k} → ${ul[k]} — ${LAGE_TEXT[umleitungLage(dl, k)]}`);
    console.log(`Seite: ${(seitenGroesse() / 1e6).toFixed(1)} MB von 1 000 MB`);
  } else if (a.entfernen) entfernen(a.entfernen);
  else if (a["film-nachtragen"]) filmNachtragen(a["film-nachtragen"]);
  else if (a["kapitel-nachtragen"]) kapitelNachtragen(a["kapitel-nachtragen"], a.frei[0] || a.kapitel);
  else if (a.umleitung) umleitungSetzen(a.umleitung, a.frei[0]);
  else if (a["umleitung-entfernen"]) umleitungEntfernen(a["umleitung-entfernen"]);
  else aufnehmen(a);
}

export { entfernen, filmNachtragen, kapitelNachtragen, umleitungSetzen, umleitungEntfernen, relative, basename };
