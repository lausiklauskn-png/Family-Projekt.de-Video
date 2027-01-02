#!/usr/bin/env node
/* Probe im echten Browser: Laden, Prüfsummen, Fehler und Weiterladen, Abspielen,
 * Kapitel und Sprungadressen, Umleitung alter Kennungen, Fassungen (eine Karte, Wahl der Qualität),
 * Abschnitt-Modus (ein Kapitel für sich, auch eingebettet), Offline, ⟳, Installieren, Bewegung.
 *
 *   node tests/browser.mjs
 *
 * Drei Ausgänge, nicht zwei:
 *   ✓ grün             die Zusicherung hält
 *   ✗ ROT              sie hält nicht — nur das zählt als Befund (Rückgabe 1)
 *   ⊘ nicht lauffähig  Browser oder ffmpeg fehlen — ungeprüft, nicht grün (Rückgabe 2)
 *
 * Zwei Bäume:
 *   1 · der ECHTE Baum: das echte Video, alle Teile, die heruntergeladene Datei
 *       wird gegen die Prüfsumme aus videos.json gerechnet.
 *   2 · eine Wegwerf-Kopie mit Testvideos aus ffmpeg. Dort stellt der Server
 *       Störungen (kaputter Teil, 404, zu kurz, langsam, ganz aus), damit die
 *       Fehlerwege wirklich gefahren werden statt nur gelesen.
 *
 * Gewartet wird auf Bedingungen, nicht auf die Uhr. Wo eine Frist steht, ist sie
 * die Obergrenze eines Wartens auf eine Bedingung. */
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { createReadStream, cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const WURZEL = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const NODE = process.execPath;
let gruen = 0, rot = 0, stumm = 0;
function ok(name, bedingung, mehr) {
  if (bedingung) { gruen++; console.log("  ✓ " + name); }
  else { rot++; console.log("  ✗ ROT: " + name + (mehr !== undefined ? "  → " + mehr : "")); }
}
function nichtLauffaehig(name, grund) { stumm++; console.log("  ⊘ nicht lauffähig: " + name + " — " + grund); }
function kopf(t) { console.log("\n" + t); }
function schluss() {
  console.log(`\n${gruen} grün · ${rot} ROT · ${stumm} nicht lauffähig`);
  process.exitCode = rot ? 1 : stumm ? 2 : 0;
}
const sha = (b) => createHash("sha256").update(b).digest("hex");
function shaDatei(pfad) {
  return new Promise((ja, nein) => {
    const h = createHash("sha256");
    createReadStream(pfad).on("data", (d) => h.update(d)).on("end", () => ja(h.digest("hex"))).on("error", nein);
  });
}

/* ── Playwright finden: erst neben der Probe, dann die global installierte Fassung ── */
function holePlaywright() {
  const wege = [
    () => createRequire(import.meta.url)("playwright-core"),
    () => createRequire(import.meta.url)("playwright"),
    () => createRequire("/opt/node22/lib/node_modules/")("playwright"),
    () => createRequire("/opt/node22/lib/node_modules/")("playwright-core")
  ];
  for (const w of wege) { try { const m = w(); if (m && m.chromium) return m; } catch (_e) {} }
  return null;
}
async function starteBrowser(pw) {
  try { return await pw.chromium.launch(); } catch (e1) {
    const kandidaten = ["/opt/pw-browsers/chromium-1194/chrome-linux/chrome", "/opt/pw-browsers/chromium/chrome-linux/chrome"];
    for (const k of kandidaten) {
      if (!existsSync(k)) continue;
      try { return await pw.chromium.launch({ executablePath: k }); } catch (_e) {}
    }
    throw e1;
  }
}

/* ── ein kleiner Server, der Störungen stellen kann ──
 *   stoerung: Pfad → { art: "kaputt" | "404" | "kurz" | "warte" | "haengt" | "tor", mal: n | Infinity, ms }
 *   haengt:   die erste Hälfte kommt, dann steht die Leitung still (Klaus 2026-10-23)
 *   tor:      die Antwort wartet, bis die Probe das Tor öffnet (offen: ein Versprechen) — so steht
 *             fest, welcher Teil noch fehlt, ohne dass die Probe auf die Uhr sieht
 *   aus:      jede Anfrage wird abgerissen (wie ein Netz, das weg ist) */
const TYPEN = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json", ".png": "image/png",
  ".jpg": "image/jpeg", ".bin": "application/octet-stream", ".mp4": "video/mp4", ".svg": "image/svg+xml"
};
function starteServer(root) {
  const log = [], fertig = [];
  const stoerung = new Map();
  const zustand = { aus: false };
  const server = http.createServer(async (req, res) => {
    if (zustand.aus) { req.socket.destroy(); return; }
    const url = new URL(req.url, "http://probe");
    log.push(url.pathname + url.search);
    let pfad;
    try { pfad = decodeURIComponent(url.pathname); } catch (_e) { res.writeHead(400); res.end(); return; }
    if (pfad.endsWith("/")) pfad += "index.html";
    const datei = resolve(root, "." + pfad);
    if (datei !== root && !datei.startsWith(root + sep)) { res.writeHead(403); res.end(); return; }
    if (!existsSync(datei) || !statSync(datei).isFile()) { res.writeHead(404); res.end("nicht da"); return; }
    let body = readFileSync(datei);
    const s = stoerung.get(url.pathname);
    if (s && s.mal > 0) {
      s.mal--;
      if (s.art === "404") { res.writeHead(404); res.end("gestellt"); return; }
      if (s.art === "kaputt") { body = Buffer.from(body); for (let i = 0; i < Math.min(64, body.length); i++) body[i] ^= 0xff; }
      if (s.art === "kurz") body = body.subarray(0, body.length - 1);
      if (s.art === "warte") await new Promise((r) => setTimeout(r, s.ms || 1500));
      if (s.art === "tor") await s.offen;
      if (s.art === "haengt") {
        res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": body.length });
        res.write(body.subarray(0, Math.floor(body.length / 2)));
        return;   /* nie beendet — wie eine Leitung, die stehen bleibt */
      }
    }
    res.writeHead(200, { "Content-Type": TYPEN[extname(datei)] || "application/octet-stream", "Content-Length": body.length });
    res.end(body);
    fertig.push(url.pathname);
  });
  return new Promise((ja) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      ja({
        url: `http://127.0.0.1:${port}/`, log, stoerung, zustand,
        anzahl: (p) => log.filter((l) => l.split("?")[0] === p).length,
        beantwortet: (p) => fertig.filter((l) => l === p).length,
        close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); })
      });
    });
  });
}

/* ── Hilfen für die Seite ── */
async function oeffne(ctx, url) {
  const p = await ctx.newPage();
  const fehler = [];
  p.on("pageerror", (e) => fehler.push(String(e)));
  await p.goto(url, { waitUntil: "load" });
  await p.waitForFunction(() => window.__videos && (window.__videos.bereit || document.getElementById("liste-meldung").getAttribute("data-art") === "fehler"), null, { timeout: 30000 });
  p.__fehler = fehler;
  return p;
}
const karteSel = (id) => `article.video[data-id="${id}"]`;
async function karteLage(p, id) {
  return p.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const k = window.__videos.karten.find((x) => x.el === el);
    const f = (n) => el.querySelector(`[data-feld="${n}"]`);
    return {
      lage: el.getAttribute("data-lage"),
      stand: f("stand").textContent,
      meldung: f("meldung").textContent,
      meldungArt: f("meldung").getAttribute("data-art"),
      ladenText: el.querySelector('[data-knopf="laden"]').textContent,
      ladenAus: el.querySelector('[data-knopf="laden"]').disabled,
      speichernAus: el.querySelector('[data-knopf="speichern"]').disabled,
      streifen: [...el.querySelectorAll(".streifen .feld")].map((s) => s.getAttribute("data-lage")),
      holZaehler: k ? k.holZaehler.slice() : null,
      hatBlob: k ? !!k.blob : null
    };
  }, karteSel(id));
}
async function warteLage(p, id, lagen, frist) {
  await p.waitForFunction(([sel, l]) => {
    const el = document.querySelector(sel);
    return el && l.includes(el.getAttribute("data-lage"));
  }, [karteSel(id), lagen], { timeout: frist || 60000 });
}
const klick = (p, id, knopf) => p.click(`${karteSel(id)} [data-knopf="${knopf}"]`);

/* Zeilen eines Feldes, so wie man sie sieht: verschiedene Oberkanten der Textkästen */
async function sichtbareZeilen(p) {
  return p.evaluate(() => [...document.querySelectorAll(".klappe dd")].map((dd) => {
    const r = document.createRange(); r.selectNodeContents(dd);
    const tops = [];
    for (const x of r.getClientRects()) {
      if (x.width < 0.5) continue;
      if (!tops.some((t) => Math.abs(t - x.top) < 3)) tops.push(x.top);
    }
    return { feld: dd.getAttribute("data-feld"), text: dd.textContent, zeilen: tops.length, soll: dd.textContent.split("\n").length };
  }));
}
async function querlauf(p) {
  return p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

/* ══════════════════════════════════════════════════════════════════════ */
const pw = holePlaywright();
if (!pw) {
  nichtLauffaehig("Browser-Probe", "playwright ist nicht installiert");
  schluss(); process.exit();
}
let browser;
try { browser = await starteBrowser(pw); } catch (e) {
  nichtLauffaehig("Browser-Probe", "Chromium startet nicht: " + String(e.message || e).split("\n")[0]);
  schluss(); process.exit();
}

const aufraeumen = [];
try {
  /* ════ 1 · der echte Baum ════ */
  kopf("1 · der echte Baum: das echte Video, Teil für Teil");
  const liste = JSON.parse(readFileSync(join(WURZEL, "videos.json"), "utf8"));
  /* Fassungen desselben Videos stehen in EINER Karte, die Hauptfassung ist vorgewählt. Geladen wird deshalb das
     Video, das die erste Karte zeigt: der erste Eintrag oder, ist er eine Fassung, seine Hauptfassung. */
  const erster = liste.videos[0];
  const echt = erster.fassungVon !== undefined ? liste.videos.find((v) => v.id === erster.fassungVon) || erster : erster;
  const kartenSoll = liste.videos.filter((v) => v.fassungVon === undefined).length;
  const srv = await starteServer(WURZEL);
  aufraeumen.push(() => srv.close());
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  aufraeumen.push(() => ctx.close());
  const p = await oeffne(ctx, srv.url);
  const nKarten = await p.$$eval("article.video", (a) => a.length);
  ok(`so viele Karten wie Videos in der Liste — Fassungen desselben Videos stehen in einer (${kartenSoll} Karten aus ${liste.videos.length} Einträgen)`, nKarten === kartenSoll, nKarten);
  /* Fehlt diese Karte, stolperte die Probe früher zwei Zeilen weiter, ohne zu sagen, woran (Gegenprobe: „aus falschem Grund“). */
  const ersteKarte = await p.$$eval("article.video", (a) => a.length ? a[0].getAttribute("data-id") : "");
  ok(`FASSUNG: die erste Karte zeigt die Hauptfassung ihrer Familie (${echt.id}), nicht irgendeine Fassung`, ersteKarte === echt.id, ersteKarte);
  const nTeile = await p.$$eval(`${karteSel(echt.id)} .streifen .feld`, (a) => a.length);
  ok(`der Streifen hat ${echt.teile.length} Felder`, nTeile === echt.teile.length, nTeile);

  await p.$eval(`${karteSel(echt.id)} .vorschau`, (el) => el.scrollIntoView());
  let bildDa = false;
  try {
    await p.waitForFunction((sel) => { const i = document.querySelector(sel + " .vorschau img"); return i && i.complete && i.naturalWidth > 0; }, karteSel(echt.id), { timeout: 15000 });
    bildDa = true;
  } catch (_e) {}
  ok("das Vorschaubild lädt (naturalWidth > 0)", bildDa);

  for (const breite of [1280, 360]) {
    await p.setViewportSize({ width: breite, height: 900 });
    await p.waitForTimeout(50); /* ein Bild zum Umbrechen; gemessen wird danach, nicht geraten */
    const z = await sichtbareZeilen(p);
    const falsch = z.filter((x) => x.zeilen !== x.soll);
    ok(`bei ${breite} px: jedes Feld der Daten hat so viele Zeilen wie Angaben (keine Angabe bricht mittendrin um)`,
      z.length === 5 * kartenSoll && falsch.length === 0, JSON.stringify(falsch.length ? falsch : z));
    const q = await querlauf(p);
    ok(`bei ${breite} px: kein waagerechtes Rollen`, q <= 0, q + " px");
  }
  await p.setViewportSize({ width: 1280, height: 900 });

  await klick(p, echt.id, "laden");
  await warteLage(p, echt.id, ["fertig", "fehler"], 180000);
  const l1 = await karteLage(p, echt.id);
  ok("echtes Video: alle Teile geprüft (fertig)", l1.lage === "fertig", JSON.stringify({ lage: l1.lage, meldung: l1.meldung }));
  ok("echtes Video: jedes Feld des Streifens ist „ok“", l1.streifen.length === echt.teile.length && l1.streifen.every((s) => s === "ok"), JSON.stringify(l1.streifen));
  ok(`echtes Video: Stand nennt ${echt.teile.length} von ${echt.teile.length}`, l1.stand.startsWith(`${echt.teile.length} von ${echt.teile.length} Teilen geprüft`), l1.stand);
  ok("echtes Video: Meldung ist eine gute", l1.meldungArt === "gut", l1.meldungArt);
  const mehrfach = echt.teile.map((_, i) => srv.anzahl(`/videos/${echt.id}/teil-${String(i).padStart(2, "0")}.bin`)).filter((n) => n !== 1);
  ok("echtes Video: jeder Teil wurde genau einmal vom Server geholt", mehrfach.length === 0, JSON.stringify(mehrfach));

  const [dl] = await Promise.all([p.waitForEvent("download", { timeout: 60000 }), klick(p, echt.id, "speichern")]);
  ok("Download heißt wie in der Liste", dl.suggestedFilename() === echt.dateiname, dl.suggestedFilename());
  const dlPfad = await dl.path();
  const dlGroesse = statSync(dlPfad).size;
  ok(`Download ist ${echt.groesse} Bytes groß`, dlGroesse === echt.groesse, dlGroesse);
  const dlSha = await shaDatei(dlPfad);
  ok("Download hat die SHA-256 der ganzen Datei aus der Liste", dlSha === echt.sha256, dlSha);
  const letzt = await p.evaluate(() => window.__videos.letzterDownload);
  ok("die Seite vermerkt, was sie gespeichert hat", letzt && letzt.id === echt.id && letzt.name === echt.dateiname && letzt.groesse === echt.groesse, JSON.stringify(letzt));
  /* Klaus 2026-10-02: „dreimal gespeichert, weil es nicht angezeigt wurde" — ein zweiter Tipp gleich danach lädt nicht noch einmal */
  let zweiter = 0; const zaehle = () => { zweiter++; }; p.on("download", zaehle);
  await klick(p, echt.id, "speichern"); await p.waitForTimeout(1500); p.off("download", zaehle);
  const dop = { n: await p.evaluate(() => window.__videos.doppelGesperrt || 0), m: (await karteLage(p, echt.id)).meldung };
  ok("zweiter Tipp auf Speichern gleich danach: kein zweiter Download, aber eine Meldung", zweiter === 0 && dop.n === 1 && /Schon gespeichert/.test(dop.m), `Downloads ${zweiter} · gesperrt ${dop.n} · ${dop.m.slice(0, 60)}`);
  /* Kapitel im echten Baum — NACH dem Laden oben, sonst zählte der Server die Teile doppelt. Jedes Video mit
     Kapiteln zeigt seine Leiste; spielt der Browser H.264, wird die Sprungadresse am echten MP4 gemessen. */
  const mitKapiteln = liste.videos.filter((v) => Array.isArray(v.kapitel) && v.kapitel.length);
  if (mitKapiteln.length) {
    const kannH264 = await p.evaluate(() => !!document.createElement("video").canPlayType('video/mp4; codecs="avc1.42E01E"'));
    for (const v of mitKapiteln.slice(0, 2)) {
      const nr = Math.floor(v.kapitel.length / 2), k = v.kapitel[nr];
      const e = await ctx.newPage();
      await e.goto(srv.url + "abspielen.html?id=" + v.id + "&kapitel=" + k.id, { waitUntil: "load" });
      await e.waitForFunction(() => document.querySelectorAll("#ab-kapitel-leiste .kapitel-knopf").length > 0, null, { timeout: 30000 }).catch(() => {});
      const titel = await e.$$eval("#ab-kapitel-leiste .kapitel-titel", (a) => a.map((x) => x.textContent));
      ok(`${v.id}: die Abspielseite zeigt die ${v.kapitel.length} Kapitel aus der Liste`, titel.join("|") === v.kapitel.map((x) => x.titel).join("|"), JSON.stringify(titel));
      if (kannH264) {
        await e.waitForFunction(() => { const x = window.__abspielen && window.__abspielen.vid; return x && !x.seeking && /^Bereit bei „/.test(document.getElementById("ab-meldung").textContent); }, null, { timeout: 60000 }).catch(() => {});
        const st = await e.evaluate(() => { const x = window.__abspielen.vid; return { t: x.currentTime, paused: x.paused, d: x.duration, meldung: document.getElementById("ab-meldung").textContent,
          jetzt: [...document.querySelectorAll("#ab-kapitel-leiste .kapitel-knopf")].findIndex((b) => b.getAttribute("aria-current") === "true") }; });
        ok(`${v.id}: Sprungadresse am echten MP4 — „${k.titel}“ (${k.t} s) ist vorgewählt, kein Selbststart`, Math.abs(st.t - k.t) < 0.01 && st.paused && st.jetzt === nr, JSON.stringify(st));
        ok(`${v.id}: die Länge des echten MP4 im Spieler deckt sich mit der gemessenen aus der Liste (±0,5 s)`, Math.abs(st.d - v.dauer) <= 0.5, st.d + " gegen " + v.dauer);
      }
      await e.close();
    }
    if (!kannH264) console.log("  · dieser Browser spielt kein H.264 — die Sprungadresse am echten MP4 ist hier NICHT gemessen");
  } else console.log("  · kein Video der Liste trägt Kapitel — im echten Baum ist dazu nichts gemessen");
  /* Fassungen im echten Baum: jede Familie der Liste steht in einer Karte mit ihrer Wahl; im Abspieler wechselt die
     Qualität an derselben Stelle. Wie oben NACH dem Laden, und am echten MP4 nur, wenn der Browser H.264 spielt. */
  const mbDe = (b) => (b / 1e6).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " MB";
  const familien = liste.videos.filter((v) => v.fassungVon === undefined && liste.videos.some((x) => x.fassungVon === v.id))
    .map((h) => [h, ...liste.videos.filter((x) => x.fassungVon === h.id)].sort((a, b) => parseInt(b.stufe, 10) - parseInt(a.stufe, 10)));
  if (familien.length) {
    const wahlAuf = await p.evaluate(() => [...document.querySelectorAll("article.video")].map((a) => ({ id: a.getAttribute("data-id"),
      wahl: [...a.querySelectorAll(".fassung-wahl .fassung-knopf")].map((b) => [b.querySelector(".fassung-stufe").textContent, b.querySelector(".fassung-groesse").textContent, b.getAttribute("aria-pressed")].join(" | ")) })));
    const falscheWahl = familien.filter((f) => { const haupt = f.find((v) => v.fassungVon === undefined), k = wahlAuf.find((x) => x.id === haupt.id);
      return !k || k.wahl.join(" ; ") !== f.map((v) => [v.stufe, mbDe(v.groesse), String(v === haupt)].join(" | ")).join(" ; "); }).map((f) => f.find((v) => v.fassungVon === undefined).id);
    ok(`FASSUNG: jede der ${familien.length} Familien der Liste steht in EINER Karte — die Wahl nennt jede Stufe mit ihrer Dateigröße, die Hauptfassung ist gedrückt`, falscheWahl.length === 0, JSON.stringify(falscheWahl));
    const einzeln = wahlAuf.filter((x) => !familien.some((f) => f.some((v) => v.id === x.id)) && x.wahl.length);
    ok("FASSUNG: ein Video ohne Fassungen trägt keine Wahl", einzeln.length === 0, JSON.stringify(einzeln));
    const fam = familien[0], haupt = fam.find((v) => v.fassungVon === undefined), andere = fam.find((v) => v !== haupt);
    const kannH264 = await p.evaluate(() => !!document.createElement("video").canPlayType('video/mp4; codecs="avc1.42E01E"'));
    if (kannH264) {
      const STELLE = Math.min(20, Math.floor(haupt.dauer / 2));
      const e = await ctx.newPage();
      await e.goto(srv.url + "abspielen.html?id=" + haupt.id + "&t=" + STELLE, { waitUntil: "load" });
      const steht = (seite, soll) => seite.waitForFunction((t) => { const x = window.__abspielen && window.__abspielen.vid; return x && isFinite(x.duration) && x.duration > 0 && !x.seeking && x.readyState >= 2 && Math.abs(x.currentTime - t) < 0.05; }, soll, { timeout: 90000 }).then(() => true, () => false);
      const vorher = await steht(e, STELLE);
      const breiteVor = await e.evaluate(() => window.__abspielen.vid.videoWidth);
      /* Steht die Wahl gar nicht da, ist das der Befund — kein Stolpern über einen Knopf, den es nicht gibt. */
      const knopfDa = await e.evaluate((stufe) => { const b = [...document.querySelectorAll("#ab-fassung-wahl .fassung-knopf")].find((x) => x.querySelector(".fassung-stufe").textContent === stufe); if (!b) return false; b.click(); return true; }, andere.stufe);
      ok(`FASSUNG: am echten MP4 — ${haupt.id}: im Abspieler steht die Wahl mit dem Knopf ${andere.stufe}`, knopfDa);
      await e.waitForFunction((id) => (window.__abspielen.vid.currentSrc || "").indexOf("/videos/" + id + "/") >= 0, andere.id, { timeout: 30000 }).catch(() => {});
      const nachher = await steht(e, STELLE);
      const st = await e.evaluate(() => { const x = window.__abspielen.vid; return { t: x.currentTime, paused: x.paused, breite: x.videoWidth, such: location.search, laden: document.getElementById("ab-laden").getAttribute("href"),
        ladenText: document.getElementById("ab-laden").textContent, gedrueckt: [...document.querySelectorAll('#ab-fassung-wahl .fassung-knopf[aria-pressed="true"] .fassung-stufe')].map((x) => x.textContent).join(",") }; });
      ok(`FASSUNG: am echten MP4 — ${haupt.id}: Wechsel von ${haupt.stufe} auf ${andere.stufe} bleibt an derselben Stelle (${STELLE} s), ohne Selbststart`,
        vorher && nachher && st.paused && st.breite === andere.breite && breiteVor === haupt.breite && st.gedrueckt === andere.stufe, JSON.stringify({ vorher, nachher, breiteVor, st }));
      ok("FASSUNG: am echten MP4 — Adresse und „Herunterladen“ nennen danach die gewählte Fassung",
        new URLSearchParams(st.such).get("id") === andere.id && st.laden === `index.html?laden=${andere.id}#video-${andere.id}` && st.ladenText.includes(andere.stufe + " · " + mbDe(andere.groesse)), JSON.stringify(st));
      await e.close();
    } else console.log("  · dieser Browser spielt kein H.264 — der Wechsel der Fassung am echten MP4 ist hier NICHT gemessen");
  } else console.log("  · die Liste trägt keine Fassungen — im echten Baum ist dazu nichts gemessen");
  /* Abschnitt-Modus am echten Film: beim Halt gehört das Bild noch zum eigenen Kapitel. HS-VIDEO 2 fand an der echten
     Seite, dass bei 0,9 s Vorhalt schon die Karte des nächsten Kapitels hereinwischte (Notizblock, „rechner“). Verglichen
     werden drei Bilder (64 × 36, Helligkeit): das Bild beim Halt, eines eine Sekunde davor, eines aus dem nächsten Kapitel. */
  {
    const mitKap = liste.videos.filter((v) => Array.isArray(v.kapitel) && v.kapitel.length >= 3 && typeof v.dauer === "number").sort((x, y) => x.groesse - y.groesse);
    const film = liste.videos.find((v) => v.id === "notizblock-erklaervideo-480p" && Array.isArray(v.kapitel)) || mitKap[0];
    const h = await ctx.newPage();
    const spielt = await h.evaluate(() => !!document.createElement("video").canPlayType('video/mp4; codecs="avc1.42E01E"'));
    if (!film || !spielt) console.log("  · Abschnitt-Modus am echten Film: nicht gemessen (" + (!film ? "kein Video mit Kapiteln in der Liste" : "dieser Browser spielt kein H.264") + ")");
    else {
      const nr = Math.max(1, film.kapitel.findIndex((k) => k.id === "rechner")), kap = film.kapitel[Math.min(nr, film.kapitel.length - 2)];
      await h.goto(srv.url + "abspielen.html?id=" + film.id + "&kapitel=" + kap.id + "&abschnitt=1", { waitUntil: "load" });
      const bereitH = await h.waitForFunction(() => { const x = window.__abspielen && window.__abspielen.vid; return x && isFinite(x.duration) && !x.seeking && x.readyState >= 2 && document.documentElement.hasAttribute("data-abschnitt"); }, null, { timeout: 90000 }).then(() => true, () => false);
      const bildH = () => h.evaluate(() => { const v = window.__abspielen.vid, c = document.createElement("canvas"); c.width = 64; c.height = 36; const g = c.getContext("2d"); g.drawImage(v, 0, 0, 64, 36);
        const d = g.getImageData(0, 0, 64, 36).data, a = []; for (let i = 0; i < d.length; i += 4) a.push(Math.round((d[i] + d[i + 1] + d[i + 2]) / 3)); return a; });
      const anH = async (t) => { await h.evaluate((s) => { window.__abspielen.vid.currentTime = s; }, t); await h.waitForFunction((s) => { const x = window.__abspielen.vid; return !x.seeking && x.readyState >= 2 && Math.abs(x.currentTime - s) < 0.05; }, t, { timeout: 60000 }).catch(() => {}); return bildH(); };
      const unter = (a, c) => a.reduce((sum, x, i) => sum + Math.abs(x - c[i]), 0) / a.length;
      let mess = null;
      if (bereitH) {
        const bis = await h.evaluate(() => Number(document.getElementById("ab-zeit").max));
        await h.evaluate((s) => window.__abspielen.springe(s), bis - 1.5);
        await h.click("#ab-spielen");
        const endeH = await h.waitForFunction(() => document.getElementById("ab-abschnitt").hasAttribute("data-ende"), null, { timeout: 60000 }).then(() => true, () => false);
        const halt = await bildH(), tHalt = await h.evaluate(() => window.__abspielen.vid.currentTime);
        await h.click("#ab-ganz"); await h.evaluate(() => window.__abspielen.vid.pause());
        const naechstes = film.kapitel[film.kapitel.indexOf(kap) + 1].t;
        const davor = await anH(bis - 1), danach = await anH(naechstes + 1);
        mess = { endeH, soll: bis, steht: tHalt, vorDemNaechsten: +(naechstes - tHalt).toFixed(2), zumBildDavor: +unter(halt, davor).toFixed(2), zumNaechstenKapitel: +unter(halt, danach).toFixed(2) };
      }
      ok(`ABSCHNITT: am echten Film (${film.id}, Kapitel „${kap.titel}“) gehört das Bild beim Halt noch zum eigenen Kapitel — die Karte des nächsten wischt nicht herein`,
        !!mess && mess.endeH && mess.zumNaechstenKapitel > 8 && mess.zumBildDavor < mess.zumNaechstenKapitel / 4, JSON.stringify(mess));
    }
    await h.close();
  }

  ok("keine Skriptfehler im echten Baum", p.__fehler.length === 0, p.__fehler.join(" | "));
  await ctx.close(); aufraeumen.pop();
  await srv.close(); aufraeumen.pop();

  /* ════ 2 · die Wegwerf-Kopie ════ */
  kopf("2 · eine Wegwerf-Kopie mit Testvideos und gestellten Störungen");
  const hatFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;
  if (!hatFfmpeg) {
    nichtLauffaehig("Fehlerwege, Offline, ⟳, Installieren, Bewegung", "ffmpeg/ffprobe fehlen — ohne Testvideo misst dieser Teil nichts");
  } else {
    const tmp = mkdtempSync(join(tmpdir(), "fp-videos-browser-"));
    aufraeumen.push(() => rmSync(tmp, { recursive: true, force: true }));
    const kopie = join(tmp, "depot");
    for (const n of ["index.html", "abspielen.html", "sw.js", "manifest.webmanifest", ".nojekyll", "assets", "icons", "tools"]) {
      if (existsSync(join(WURZEL, n))) cpSync(join(WURZEL, n), join(kopie, n), { recursive: true });
    }
    writeFileSync(join(kopie, "videos.json"), JSON.stringify({ fassung: 1, videos: [] }, null, 2) + "\n");
    const film = join(tmp, "film.mp4");
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=25", "-f", "lavfi",
      "-i", "sine=frequency=440:sample_rate=44100", "-t", "2", "-c:v", "libx264", "-b:v", "2M", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", film]);
    const filmSha = sha(readFileSync(film));
    const tool = join(kopie, "tools/video-aufnehmen.mjs");
    const lauf = (args, env) => spawnSync(NODE, [tool, ...args], { encoding: "utf8", env: env || process.env, cwd: tmp });
    for (const id of ["probe-c", "probe-b", "probe-a"]) {
      const r = lauf([film, "--id", id, "--titel", "Probe " + id.slice(-1).toUpperCase(), "--teil", "20000"]);
      ok(`Werkzeug nimmt ${id} auf`, r.status === 0, r.stderr);
    }
    const XSS = '<img src=x onerror="window.__xss=1"> Ohne Messung';
    const rOhne = lauf([film, "--id", "probe-ohne", "--titel", XSS, "--teil", "20000"], { ...process.env, PATH: dirname(NODE) });
    ok("Werkzeug nimmt probe-ohne ohne ffprobe auf", rOhne.status === 0, rOhne.stderr);
    const lj = JSON.parse(readFileSync(join(kopie, "videos.json"), "utf8"));
    lj.videos.push({ id: "kaputt-eintrag", titel: "Unvollständig", teile: [], groesse: 0, sha256: "x", dateiname: "x.mp4" });
    writeFileSync(join(kopie, "videos.json"), JSON.stringify(lj, null, 2) + "\n");
    const va = lj.videos.find((v) => v.id === "probe-a");
    // Der Test-Browser spielt KEIN H.264 (gemessen: canPlayType("avc1") = "") — der echte Vorschaufilm
    // landete hier immer in „fehler“, und der Film-Weg war ungemessen. Für probe-a liegt deshalb ein
    // VP9-Stellvertreter an derselben Adresse; Größe und SHA-256 in der Liste werden nachgezogen.
    {
      const webm = join(tmp, "film.webm");
      execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25", "-t", "2", "-c:v", "libvpx-vp9", "-b:v", "300k", "-an", webm]);
      const ziel = join(kopie, "videos/probe-a/vorschau.mp4");
      cpSync(webm, ziel);
      const buf = readFileSync(ziel);
      if (va.vorschauFilm) { va.vorschauFilm.groesse = buf.length; va.vorschauFilm.sha256 = sha(buf); }
    }
    const N = va.teile.length;
    ok(`Testvideo zerfällt in mehr als 4 Teile (${N})`, N > 4);
    const teil = (id, i) => `/videos/${id}/teil-${String(i).padStart(2, "0")}.bin`;

    const s2 = await starteServer(kopie);
    aufraeumen.push(() => s2.close());
    const c2 = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    aufraeumen.push(() => c2.close());
    const q = await oeffne(c2, s2.url);
    let mitWorker = false;
    try { await q.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 }); mitWorker = true; } catch (_e) {}
    ok("der Service-Worker übernimmt die Seite, bevor geladen wird (sonst misst „nie im Vorrat“ nichts)", mitWorker);

    kopf("2a · Liste: unvollständiger Eintrag, fremder Titel");
    ok("4 Karten — der unvollständige Eintrag fehlt", (await q.$$eval("article.video", (a) => a.length)) === 4);
    const lm = await q.evaluate(() => ({ t: document.getElementById("liste-meldung").textContent, a: document.getElementById("liste-meldung").getAttribute("data-art") }));
    ok("die Liste sagt, dass ein Eintrag nicht gezeigt wird", lm.a === "warn" && /1 Eintrag\/Einträge in der Liste sind unvollständig/.test(lm.t), JSON.stringify(lm));
    const h2 = await q.$eval(`${karteSel("probe-ohne")} h2`, (el) => ({ text: el.textContent, img: el.querySelectorAll("img").length }));
    ok("ein Titel mit Markup steht als Text da", h2.text.includes("<img") && h2.img === 0, JSON.stringify(h2));
    ok("… und sein Skript lief nicht", (await q.evaluate(() => window.__xss)) === undefined);

    kopf("2b · Probe A: ein Teil kommt immer kaputt an — dann weiterladen");
    s2.stoerung.set(teil("probe-a", 2), { art: "kaputt", mal: Infinity });
    await klick(q, "probe-a", "laden");
    await warteLage(q, "probe-a", ["fehler", "fertig"]);
    let a1 = await karteLage(q, "probe-a");
    ok("A: Lage „fehler“", a1.lage === "fehler", a1.lage);
    ok("A: Meldung nennt „Prüfsumme stimmt nicht“", a1.meldungArt === "fehler" && /Teil 3 kam nicht richtig an \(Prüfsumme stimmt nicht\)/.test(a1.meldung), a1.meldung);
    ok("A: Knopf heißt „Weiter laden“ und ist an", a1.ladenText === "Weiter laden" && !a1.ladenAus, JSON.stringify([a1.ladenText, a1.ladenAus]));
    ok("A: Teil 3 wurde dreimal versucht", a1.holZaehler[2] === 3, JSON.stringify(a1.holZaehler));
    ok("A: der Server sah Teil 1 und 2 je einmal, Teil 3 dreimal, Teil 4 nie",
      s2.anzahl(teil("probe-a", 0)) === 1 && s2.anzahl(teil("probe-a", 1)) === 1 && s2.anzahl(teil("probe-a", 2)) === 3 && s2.anzahl(teil("probe-a", 3)) === 0,
      [0, 1, 2, 3].map((i) => s2.anzahl(teil("probe-a", i))).join(","));
    ok("A: Streifen zeigt ok, ok, fehler", a1.streifen[0] === "ok" && a1.streifen[1] === "ok" && a1.streifen[2] === "fehler" && a1.streifen[3] === null, JSON.stringify(a1.streifen));
    ok(`A: Stand „2 von ${N} Teilen geprüft“`, a1.stand === `2 von ${N} Teilen geprüft`, a1.stand);
    ok("A: Speichern bleibt aus", a1.speichernAus);

    s2.stoerung.delete(teil("probe-a", 2));
    await klick(q, "probe-a", "laden");
    await warteLage(q, "probe-a", ["fertig", "fehler"]);
    a1 = await karteLage(q, "probe-a");
    ok("A: nach „Weiter laden“ fertig", a1.lage === "fertig", JSON.stringify({ lage: a1.lage, meldung: a1.meldung }));
    ok("A: Teil 1 und 2 wurden NICHT noch einmal geholt", s2.anzahl(teil("probe-a", 0)) === 1 && s2.anzahl(teil("probe-a", 1)) === 1,
      [0, 1].map((i) => s2.anzahl(teil("probe-a", i))).join(","));
    ok("A: Teil 3 im vierten Versuch", a1.holZaehler[2] === 4 && s2.anzahl(teil("probe-a", 2)) === 4, JSON.stringify(a1.holZaehler));
    /* Nur speichern, wenn wirklich fertig: sonst wartete die Probe 30 s auf einen
       Download, der nie kommt, und stolperte — alles dahinter (Vorrat, offline,
       ⟳) bliebe ungemessen (Gegenprobe VORRAT, 2026-10-02). */
    if (a1.lage === "fertig") {
      const [dA] = await Promise.all([q.waitForEvent("download", { timeout: 30000 }), klick(q, "probe-a", "speichern")]);
      ok("A: die gespeicherte Datei ist das Testvideo, Byte für Byte", (await shaDatei(await dA.path())) === filmSha);
      ok("A: Dateiname aus der Liste", dA.suggestedFilename() === va.dateiname, dA.suggestedFilename());
    } else {
      ok("A: die gespeicherte Datei ist das Testvideo, Byte für Byte", false, "nicht gespeichert — Lage " + a1.lage);
      ok("A: Dateiname aus der Liste", false, "nicht gespeichert — Lage " + a1.lage);
    }

    kopf("2c · Probe B: ein Teil einmal kaputt, einer langsam — die anderen warten");
    s2.stoerung.set(teil("probe-b", 1), { art: "kaputt", mal: 1 });
    s2.stoerung.set(teil("probe-b", 3), { art: "warte", mal: 1, ms: 1500 });
    s2.stoerung.set(teil("probe-b", 2), { art: "haengt", mal: 1 });
    await q.evaluate(() => window.__videos.stilleMs(3000));
    await klick(q, "probe-b", "laden");
    /* Wartet die Seite auf den hängenden Teil für immer, kommt Teil 4 nie dran: dann eine rote
       Zeile mit Namen und Stopp, statt am Zeitablauf zu stolpern (Gegenprobe HAENGT:). */
    let kamDran = true;
    await q.waitForFunction((sel) => {
      const f = document.querySelectorAll(sel + " .streifen .feld");
      return f[3] && f[3].getAttribute("data-lage") === "laedt";
    }, karteSel("probe-b"), { timeout: 20000 }).catch(() => { kamDran = false; });
    if (!kamDran) {
      ok("HAENGT: ein Teil, bei dem die Leitung stehen bleibt, wird neu geholt (statt ewig zu warten)", false, "nach 20 s noch bei Teil 3");
      await klick(q, "probe-b", "stopp").catch(() => {});
    }
    const waehrend = await q.evaluate(() => [...document.querySelectorAll("article.video")].map((el) => ({ id: el.getAttribute("data-id"), aus: el.querySelector('[data-knopf="laden"]').disabled })));
    ok("B lädt: alle anderen Laden-Knöpfe sind aus", waehrend.filter((x) => x.id !== "probe-b").every((x) => x.aus), JSON.stringify(waehrend));
    const aFrei = await karteLage(q, "probe-a");
    ok("B lädt: A ist freigegeben (kein Blob, Speichern aus, Warnung)",
      aFrei.lage === null && !aFrei.hatBlob && aFrei.speichernAus && aFrei.meldungArt === "warn" && /^Freigegeben/.test(aFrei.meldung) && aFrei.ladenText === "Schlicht laden",
      JSON.stringify(aFrei));
    ok("B lädt: A's Streifen ist wieder leer", aFrei.streifen.every((s) => s === null), JSON.stringify(aFrei.streifen));
    await warteLage(q, "probe-b", ["fertig", "fehler", "angehalten"]);
    const b1 = await karteLage(q, "probe-b");
    ok("B: fertig, obwohl Teil 2 einmal kaputt kam", b1.lage === "fertig", JSON.stringify({ lage: b1.lage, meldung: b1.meldung }));
    ok("B: Teil 2 im zweiten Versuch", b1.holZaehler[1] === 2, JSON.stringify(b1.holZaehler));
    if (kamDran) ok("HAENGT: ein Teil, bei dem die Leitung stehen bleibt, wird neu geholt (statt ewig zu warten)",
      b1.lage === "fertig" && b1.holZaehler[2] === 2 && s2.anzahl(teil("probe-b", 2)) === 2,
      JSON.stringify({ lage: b1.lage, zaehler: b1.holZaehler, server: s2.anzahl(teil("probe-b", 2)) }));
    const danach = await q.evaluate(() => [...document.querySelectorAll("article.video")].map((el) => ({ id: el.getAttribute("data-id"), aus: el.querySelector('[data-knopf="laden"]').disabled })));
    ok("B fertig: die anderen Laden-Knöpfe sind wieder an", danach.filter((x) => x.id !== "probe-b").every((x) => !x.aus), JSON.stringify(danach));

    kopf("2d · Probe C: der erste Teil fehlt auf dem Server");
    s2.stoerung.set(teil("probe-c", 0), { art: "404", mal: Infinity });
    await klick(q, "probe-c", "laden");
    await warteLage(q, "probe-c", ["fehler", "fertig"]);
    const c1 = await karteLage(q, "probe-c");
    ok("C: Meldung nennt „Antwort 404“", c1.lage === "fehler" && /\(Antwort 404\)/.test(c1.meldung), c1.meldung);
    ok("C: dreimal versucht", c1.holZaehler[0] === 3, JSON.stringify(c1.holZaehler));
    ok(`C: Stand „0 von ${N} Teilen geprüft“`, c1.stand === `0 von ${N} Teilen geprüft`, c1.stand);
    s2.stoerung.delete(teil("probe-c", 0));

    kopf("2e · probe-ohne: gemessen wurde nichts, und ein Teil ist zu kurz");
    s2.stoerung.set(teil("probe-ohne", 0), { art: "kurz", mal: Infinity });
    const leer = await q.$eval(karteSel("probe-ohne"), (el) => {
      const f = (n) => el.querySelector(`[data-feld="${n}"]`);
      return {
        felder: ["bild", "laenge", "video", "ton"].map((n) => ({ n, t: f(n).textContent, leer: f(n).hasAttribute("data-leer") })),
        datei: f("datei").textContent,
        vorschau: f("vorschau").textContent, bilder: f("vorschau").querySelectorAll("img").length
      };
    });
    ok("ohne Messung: Bild, Länge, Video, Ton sagen „nicht gemessen“", leer.felder.every((x) => x.t === "nicht gemessen" && x.leer), JSON.stringify(leer.felder));
    ok("ohne Messung: die Größe steht trotzdem da (sie ist gezählt, nicht gemessen)", /MB$/.test(leer.datei), leer.datei);
    ok("ohne Messung: „kein Vorschaubild“, und kein <img>", leer.vorschau === "kein Vorschaubild" && leer.bilder === 0, JSON.stringify(leer));
    await klick(q, "probe-ohne", "laden");
    await warteLage(q, "probe-ohne", ["fehler", "fertig"]);
    const o1 = await karteLage(q, "probe-ohne");
    ok("zu kurzer Teil: Meldung nennt „falsche Größe“", o1.lage === "fehler" && /\(falsche Größe: \d+ statt \d+ Bytes\)/.test(o1.meldung), o1.meldung);
    s2.stoerung.delete(teil("probe-ohne", 0));
    ok("keine Skriptfehler in der Wegwerf-Kopie", q.__fehler.length === 0, q.__fehler.join(" | "));

    kopf("2e2 · vier Lade-Wege: schlicht, Hintergrundbilder, Werbeschau, Vorschaufilm — derselbe Inhalt");
    {
      const w = await oeffne(c2, s2.url);
      const knopfLage = await w.$eval(karteSel("probe-b"), (el) => ["laden", "laden-bilder", "laden-schau", "laden-film"].map((n) => {
        const b = el.querySelector(`[data-knopf="${n}"]`);
        return b ? { n, da: !b.hidden && b.getClientRects().length > 0, aus: b.disabled, text: b.textContent } : { n, da: false };
      }));
      ok("vier Lade-Knöpfe stehen an einer Karte mit Vorschaufilm", knopfLage.every((k) => k.da && !k.aus), JSON.stringify(knopfLage));
      const ohneFilm = await w.$eval(karteSel("probe-ohne"), (el) => { const b = el.querySelector('[data-knopf="laden-film"]'); return b ? { hidden: b.hidden, sicht: b.getClientRects().length } : null; });
      ok("ohne Vorschaufilm in der Liste bleibt „Laden mit Vorschaufilm“ verborgen", !!ohneFilm && ohneFilm.hidden && ohneFilm.sicht === 0, JSON.stringify(ohneFilm));
      for (const [id, knopf, art] of [["probe-b", "laden-bilder", "bilder"], ["probe-c", "laden-schau", "werbung"]]) {
        s2.stoerung.set(teil(id, 1), { art: "warte", mal: 1, ms: 1500 });
        await klick(w, id, knopf);
        let artWaehrend = null;
        try {
          await w.waitForFunction((sel) => { const v = document.querySelector(sel + ' [data-feld="vorschau"]'); return v && v.getAttribute("data-ls-art"); }, karteSel(id), { timeout: 15000 });
          artWaehrend = await w.$eval(`${karteSel(id)} [data-feld="vorschau"]`, (v) => v.getAttribute("data-ls-art"));
        } catch (_e) {}
        ok(`${knopf}: während des Ladens läuft die Schau „${art}“`, artWaehrend === art, String(artWaehrend));
        if (art === "bilder") {
          const sicht = await w.$eval(`${karteSel(id)} [data-feld="vorschau"]`, (v) => {
            const img = v.querySelector(":scope > img"); const m = document.getElementById("ls-musik");
            return { img: img ? getComputedStyle(img).opacity : null, musik: !!m && (m.classList.contains("weg") || m.getClientRects().length === 0) };
          });
          ok("Hintergrundbilder: das Vorschaubild bleibt sichtbar, keine Musik", sicht.img === "1" && sicht.musik, JSON.stringify(sicht));
          // Klaus 2026-10-02 „milchig“: im HELLEN Gerätethema griffen die dunklen
          // Schau-Farben nicht (stil.css ist dort spezifischer) — helle Karten und
          // dunkle Schrift lagen über dem Bild. Diese Seite läuft im hellen Thema.
          const farben = await w.evaluate((sel) => {
            const hell = (c) => { const m = c.match(/[\d.]+/g).map(Number); return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255; };
            const h1 = getComputedStyle(document.querySelector("h1")).color;
            const karte = getComputedStyle(document.querySelector(sel)).backgroundColor;
            return { thema: matchMedia("(prefers-color-scheme: light)").matches ? "hell" : "dunkel", h1: hell(h1), karte: hell(karte), h1c: h1, kartec: karte };
          }, karteSel(id));
          ok("Hintergrundbilder im hellen Gerätethema: Überschrift hell, Karte dunkel", farben.thema === "hell" && farben.h1 > 0.7 && farben.karte < 0.2, JSON.stringify(farben));
        }
        await warteLage(w, id, ["fertig", "fehler"], 60000);
        const l = await karteLage(w, id);
        ok(`${knopf}: fertig, alle Teile geprüft`, l.lage === "fertig", JSON.stringify({ lage: l.lage, meldung: l.meldung }));
        const nachher = await w.$eval(`${karteSel(id)} [data-feld="vorschau"]`, (v) => v.getAttribute("data-ls-art"));
        ok(`${knopf}: die Schau endet mit dem Laden`, nachher === null, String(nachher));
        const [d] = await Promise.all([w.waitForEvent("download", { timeout: 30000 }), klick(w, id, "speichern")]);
        const dSha = await shaDatei(await d.path());
        ok(`${knopf}: der Download ist Byte für Byte dasselbe Video`, dSha === filmSha, dSha);
        s2.stoerung.delete(teil(id, 1));
      }
      // Film-Weg (Klaus 2026-10-02): erst der Vorschaufilm, dann die Apps in Schleife;
      // das Finale erst, wenn ALLE Teile geprüft sind — nie mitten im Laden.
      {
        const id = "probe-a", NN = N, halt = 3;
        s2.stoerung.set(teil(id, halt), { art: "warte", mal: 1, ms: 4000 });
        await w.evaluate(() => {
          window.__filmLog = [];
          window.__filmUhr = setInterval(() => {
            const z = window.Ladeschau && window.Ladeschau._zustand();
            if (z && z.art === "film") window.__filmLog.push({ n: z.n, finale: z.finale, film: z.film, szene: z.szene, icons: z.vorab.icons, iconsBereit: z.vorab.iconsBereit });
          }, 40);
        });
        await klick(w, id, "laden-film");
        let artW = null;
        try {
          await w.waitForFunction((sel) => { const v = document.querySelector(sel + ' [data-feld="vorschau"]'); return v && v.getAttribute("data-ls-art"); }, karteSel(id), { timeout: 15000 });
          artW = await w.$eval(`${karteSel(id)} [data-feld="vorschau"]`, (v) => v.getAttribute("data-ls-art"));
        } catch (_e) {}
        ok("laden-film: während des Ladens läuft die Schau „film“", artW === "film", String(artW));
        let beimHalt = null;
        try {
          await w.waitForFunction((h) => { const z = window.Ladeschau && window.Ladeschau._zustand(); return z && z.n === h; }, halt, { timeout: 20000 });
          beimHalt = await w.evaluate(() => window.Ladeschau._zustand());
        } catch (_e) {}
        ok(`laden-film: bei Teil ${halt}/${NN} noch kein Finale`, !!beimHalt && beimHalt.finale === false, JSON.stringify(beimHalt));
        const ersterFilm = await w.evaluate(() => (window.__filmLog[0] || {}).film);
        ok("laden-film: der Vorschaufilm wurde übergeben (nicht „fehler“ von Anfang an)", ersterFilm === "laedt" || ersterFilm === "laeuft" || ersterFilm === "fertig", String(ersterFilm));
        ok("laden-film: die App-Bilder werden vorab geladen", !!beimHalt && beimHalt.vorab.icons > 0, JSON.stringify(beimHalt && beimHalt.vorab));
        let mitFinale = null;
        try {
          await w.waitForFunction(() => { const z = window.Ladeschau && window.Ladeschau._zustand(); return z && z.finale; }, null, { timeout: 60000 });
          mitFinale = await w.evaluate(() => window.Ladeschau._zustand());
        } catch (_e) {}
        ok(`laden-film: bei Teil ${NN}/${NN} kommt das Finale`, !!mitFinale && mitFinale.n === NN, JSON.stringify(mitFinale));
        const log = await w.evaluate(() => { clearInterval(window.__filmUhr); return window.__filmLog; });
        const zuFrueh = log.filter((x) => x.finale && x.n < NN);
        ok("laden-film: das Finale stand nie vor dem letzten Teil da", log.length > 5 && zuFrueh.length === 0, JSON.stringify({ proben: log.length, zuFrueh: zuFrueh.slice(0, 3) }));
        const lagen = log.map((x) => x.film);
        ok("laden-film: der Vorschaufilm läuft wirklich (Lage „laeuft“ gesehen)", lagen.includes("laeuft"), JSON.stringify([...new Set(lagen)]));
        ok("laden-film: … und endet („fertig“), statt in „fehler“ zu fallen", lagen.includes("fertig") && !lagen.includes("fehler"), JSON.stringify([...new Set(lagen)]));
        const nachFilm = (() => { const i = log.findIndex((x) => x.film === "fertig"); return i < 0 ? null : log.slice(i).some((x) => x.szene >= 0 && !x.finale); })();
        ok("laden-film: nach dem Film kommen die App-Szenen", nachFilm === true, String(nachFilm));
        await warteLage(w, id, ["fertig", "fehler"], 60000);
        const l = await karteLage(w, id);
        ok("laden-film: fertig, alle Teile geprüft", l.lage === "fertig", JSON.stringify({ lage: l.lage, meldung: l.meldung }));
        try { await w.waitForFunction((sel) => !document.querySelector(sel + ' [data-feld="vorschau"]').hasAttribute("data-ls-art"), karteSel(id), { timeout: 10000 }); } catch (_e) {}
        const nachF = await w.$eval(`${karteSel(id)} [data-feld="vorschau"]`, (v) => v.getAttribute("data-ls-art"));
        ok("laden-film: nach dem Finale schließt die Schau", nachF === null, String(nachF));
        const [d] = await Promise.all([w.waitForEvent("download", { timeout: 30000 }), klick(w, id, "speichern")]);
        const dSha = await shaDatei(await d.path());
        ok("laden-film: der Download ist Byte für Byte dasselbe Video", dSha === filmSha, dSha);
        s2.stoerung.delete(teil(id, halt));
      }
      // Scanner (Klaus 2026-10-02): „nur einmal pro Bild … entweder von oben nach unten oder
      // von rechts nach links … nicht pro Bild zwei, dreimal“. Gemessen an einer Schau, deren Uhr
      // die Probe Schritt für Schritt vorstellt — ohne Film, damit gleich die App-Szenen kommen.
      {
        const lauf = await w.evaluate(async (sel) => {
          const fenster = document.querySelector(sel + ' [data-feld="vorschau"]');
          const L = window.Ladeschau; if (!L || !fenster) return { fehlt: true };
          const bild = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          L.start(fenster, "film", null);
          for (let i = 0; i < 100; i++) { const z = L._zustand(); if (z && z.vorab.iconsBereit === z.vorab.icons) break; await new Promise((r) => setTimeout(r, 50)); }
          const szenen = [];
          for (let t = 0; t <= 60; t += 0.5) { L._zeit(t); await bild(); const z = L._zustand(); szenen.push({ bild: z.bilderGezeigt - 1, szene: z.szene, aufdeck: z.aufdeck }); }
          const z = L._zustand(); L.ende(true);
          return { scans: z.scans, szenen };
        }, karteSel("probe-ohne"));
        ok("Scanner: die Schau ließ sich direkt starten", !lauf.fehlt, JSON.stringify(lauf).slice(0, 200));
        const scans = lauf.scans || [], szenen = lauf.szenen || [];
        const jeBild = {}; scans.forEach((x) => { jeBild[x.bild] = (jeBild[x.bild] || 0) + 1; });
        const doppelt = Object.keys(jeBild).filter((b) => jeBild[b] > 1);
        // Vorbedingung: es gab Bilder mit MEHREREN App-Szenen, sonst misst die Zeile darunter nichts
        const szenenJeBild = {}; let vorher = null;
        szenen.forEach((x) => { const k = x.bild + "/" + x.szene; if (x.szene >= 0 && k !== vorher) szenenJeBild[x.bild] = (szenenJeBild[x.bild] || 0) + 1; vorher = k; });
        const mehrfach = Object.keys(szenenJeBild).filter((b) => szenenJeBild[b] > 1).length;
        ok("Scanner: es gab Bilder mit mehreren App-Szenen (sonst misst die Probe nichts)", mehrfach >= 2, JSON.stringify(szenenJeBild));
        ok("Scanner: höchstens EIN Scannerbalken je Hintergrundbild", scans.length > 0 && doppelt.length === 0, JSON.stringify(jeBild));
        ok("Scanner: nur von oben nach unten oder von rechts nach links", scans.length > 0 && scans.every((x) => x.art === "runter" || x.art === "links"), JSON.stringify([...new Set(scans.map((x) => x.art))]));
        ok("Scanner: die Richtung wechselt von Bild zu Bild", scans.length >= 3 && scans.slice(1).every((x, i) => x.art !== scans[i].art), JSON.stringify(scans.slice(0, 6)));
        ok("Scanner: die übrigen Szenen auf demselben Bild werden nur überblendet", szenen.some((x) => x.aufdeck === "blende"), JSON.stringify([...new Set(szenen.map((x) => x.aufdeck))]));
      }
      ok("keine Skriptfehler bei den Lade-Wegen", w.__fehler.length === 0, w.__fehler.join(" | "));
      await w.close();
    }

    kopf("2i · Stopp und Zurück: anhalten, das Geladene bleibt");
    {
      const w = await oeffne(c2, s2.url);
      s2.stoerung.set(teil("probe-c", 2), { art: "warte", mal: 1, ms: 4000 });
      const vorher0 = s2.anzahl(teil("probe-c", 0)), vorher1 = s2.anzahl(teil("probe-c", 1));
      await klick(w, "probe-c", "laden");
      let sichtbar = null;
      try {
        await w.waitForFunction((sel) => { const s = document.querySelectorAll(sel + " .streifen .feld"); return s[1] && s[1].getAttribute("data-lage") === "ok"; }, karteSel("probe-c"), { timeout: 20000 });
        sichtbar = await w.$eval(karteSel("probe-c"), (el) => ["stopp", "zurueck"].map((n) => { const b = el.querySelector(`[data-knopf="${n}"]`); return !!b && !b.hidden && b.getClientRects().length > 0; }));
      } catch (_e) {}
      ok("während des Ladens stehen Stopp und Zurück da", !!sichtbar && sichtbar[0] && sichtbar[1], JSON.stringify(sichtbar));
      if (sichtbar && sichtbar[0]) await klick(w, "probe-c", "stopp");
      let st = null;
      try { await warteLage(w, "probe-c", ["angehalten"], 15000); st = await karteLage(w, "probe-c"); } catch (_e) {}
      ok("Stopp: Lage „angehalten“", !!st && st.lage === "angehalten", JSON.stringify(st && st.lage));
      ok("Stopp: Meldung nennt, was geprüft im Speicher bleibt", !!st && /^Angehalten: 2 von \d+ Teilen geprüft\. Sie bleiben im Speicher/.test(st.meldung), st && st.meldung);
      ok("Stopp: Knopf heißt „Weiter laden“ und ist an", !!st && st.ladenText === "Weiter laden" && !st.ladenAus, JSON.stringify(st && [st.ladenText, st.ladenAus]));
      const stoppDa = await w.$eval(`${karteSel("probe-c")} [data-knopf="stopp"]`, (b) => !b.hidden);
      ok("Stopp: der Stopp-Knopf geht danach weg", stoppDa === false);
      await klick(w, "probe-c", "laden");
      await warteLage(w, "probe-c", ["fertig", "fehler"], 60000);
      const st2 = await karteLage(w, "probe-c");
      ok("nach „Weiter laden“ fertig", st2.lage === "fertig", JSON.stringify({ lage: st2.lage, meldung: st2.meldung }));
      ok("Teil 1 und 2 wurden NICHT noch einmal geholt", s2.anzahl(teil("probe-c", 0)) === vorher0 + 1 && s2.anzahl(teil("probe-c", 1)) === vorher1 + 1,
        [s2.anzahl(teil("probe-c", 0)) - vorher0, s2.anzahl(teil("probe-c", 1)) - vorher1].join(","));
      s2.stoerung.delete(teil("probe-c", 2));

      s2.stoerung.set(teil("probe-b", 1), { art: "warte", mal: 1, ms: 4000 });
      await klick(w, "probe-b", "laden-schau");
      let schauDa = null;
      try {
        await w.waitForFunction((sel) => { const v = document.querySelector(sel + ' [data-feld="vorschau"]'); return v && v.getAttribute("data-ls-art"); }, karteSel("probe-b"), { timeout: 15000 });
        schauDa = true;
      } catch (_e) {}
      ok("Zurück: vorher läuft die Werbeschau", schauDa === true);
      if (schauDa) await klick(w, "probe-b", "zurueck");
      let zb = null;
      try { await warteLage(w, "probe-b", ["angehalten"], 15000); zb = await karteLage(w, "probe-b"); } catch (_e) {}
      ok("Zurück: Lage „angehalten“", !!zb && zb.lage === "angehalten", JSON.stringify(zb && zb.lage));
      const nachZ = await w.$eval(`${karteSel("probe-b")} [data-feld="vorschau"]`, (v) => v.getAttribute("data-ls-art"));
      ok("Zurück: die Schau ist geschlossen", nachZ === null, String(nachZ));
      const zurueckDa = await w.$eval(`${karteSel("probe-b")} [data-knopf="zurueck"]`, (b) => !b.hidden);
      ok("Zurück: der Zurück-Knopf geht danach weg", zurueckDa === false);

      /* Zweiter Weg: erst Stopp (die Schau bleibt stehen), dann Zurück ohne laufendes Laden. */
      s2.stoerung.set(teil("probe-b", 1), { art: "warte", mal: 1, ms: 4000 });
      await klick(w, "probe-b", "laden-schau");
      let schau2 = null;
      try {
        await w.waitForFunction((sel) => { const v = document.querySelector(sel + ' [data-feld="vorschau"]'); return v && v.getAttribute("data-ls-art"); }, karteSel("probe-b"), { timeout: 15000 });
        schau2 = true;
      } catch (_e) {}
      if (schau2) await klick(w, "probe-b", "stopp");
      let zs = null;
      try { await warteLage(w, "probe-b", ["angehalten"], 15000); zs = await karteLage(w, "probe-b"); } catch (_e) {}
      const nachS = await w.$eval(`${karteSel("probe-b")} [data-feld="vorschau"]`, (v) => v.getAttribute("data-ls-art"));
      ok("Stopp mit Schau: die Schau bleibt angehalten stehen", schau2 === true && !!zs && zs.lage === "angehalten" && nachS !== null, JSON.stringify([schau2, zs && zs.lage, nachS]));
      const zDa = await w.$eval(`${karteSel("probe-b")} [data-knopf="zurueck"]`, (b) => !b.hidden);
      if (zDa) await klick(w, "probe-b", "zurueck");
      const nachSZ = await w.$eval(`${karteSel("probe-b")} [data-feld="vorschau"]`, (v) => v.getAttribute("data-ls-art"));
      ok("Zurück nach Stopp: die stehengebliebene Schau ist geschlossen", zDa && nachSZ === null, JSON.stringify([zDa, nachSZ]));
      s2.stoerung.delete(teil("probe-b", 1));
      ok("keine Skriptfehler bei Stopp und Zurück", w.__fehler.length === 0, w.__fehler.join(" | "));
      await w.close();

      const a = await oeffne(c2, s2.url + "index.html?laden=probe-b#video-probe-b");
      let auto = null;
      try { await warteLage(a, "probe-b", ["fertig", "fehler"], 60000); auto = await karteLage(a, "probe-b"); } catch (_e) {}
      ok("index.html?laden=probe-b lädt von selbst bis „fertig“", !!auto && auto.lage === "fertig", JSON.stringify(auto && { lage: auto.lage, meldung: auto.meldung }));
      await a.close();
    }

    kopf("2i2 · Testvideos mit Kapiteln");
    /* Sie entstehen VOR dem ersten Abspielen: der Abspiel-Kern merkt sich videos.json 60 s lang —
       ein Video, das erst danach dazukommt, kennt er so lange nicht (404). */
    /* Ein längeres VP9-Video (der Testbrowser spielt kein H.264). Das Verzeichnis steht vorn
       (-cues_to_front), damit ein Sprung nur den Teil braucht, in dem die Stelle liegt — wie beim
       echten MP4 mit +faststart. */
    const kfilm = join(tmp, "kapitel.webm");
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25", "-t", "60",
      "-c:v", "libvpx-vp9", "-b:v", "300k", "-deadline", "realtime", "-cpu-used", "8", "-g", "25", "-an", "-cues_to_front", "1", kfilm]);
    const KAP = [
      { id: "anfang", t: 3, titel: "Anfang" }, { id: "scannen", t: 10, titel: "Scannen" },
      { id: "markup", t: 18, titel: '<img src=x onerror="__kx=1">' }, { id: "texterkennung", t: 26, titel: "Texterkennung" },
      { id: "unterschreiben", t: 34, titel: "Unterschreiben" }, { id: "zusammenfuegen", t: 42, titel: "Zusammenfügen" },
      { id: "beides", t: 50, titel: "Unterschreiben und Zusammenfügen" }, { id: "einstellungen", t: 56, titel: "Einstellungen" }
    ];
    const kapDatei = join(tmp, "kapitel.json");
    writeFileSync(kapDatei, JSON.stringify(KAP));
    /* Drei Kennungen desselben Videos: der Abspiel-Kern hält Teile im Speicher, und zwei der Fälle
       unten brauchen ein Video, von dem er noch nichts hat. */
    for (const id of ["probe-kapitel-c", "probe-kapitel-b", "probe-kapitel"]) {
      const r = lauf([kfilm, "--id", id, "--titel", "Probe Kapitel", "--teil", "100000", "--ohne-film", "--kapitel", kapDatei]);
      ok(`Werkzeug nimmt ${id} mit Kapiteln auf`, r.status === 0, r.stderr);
    }
    const vk = JSON.parse(readFileSync(join(kopie, "videos.json"), "utf8")).videos.find((v) => v.id === "probe-kapitel");
    const KN = vk ? vk.teile.length : 0, HALB = Math.floor(KN / 2);
    ok(`probe-kapitel liegt in vielen Teilen (${KN}) und trägt ${KAP.length} Kapitel`, KN >= 16 && !!vk && Array.isArray(vk.kapitel) && vk.kapitel.length === KAP.length,
      JSON.stringify(vk && vk.kapitel && vk.kapitel.length));
    /* Eine Familie: dasselbe Video in drei Stufen (Fassungen), für Abschnitt 2m. Auch sie entsteht vor dem ersten
       Abspielen. Die Hauptfassung (180p) und die größte tragen dieselben Kapitel, die kleinste keine. */
    const fasFilm = { "probe-fassung": kfilm };
    for (const [id, bild, rate] of [["probe-fassung-240p", "426x240", "500k"], ["probe-fassung-144p", "256x144", "150k"]]) {
      fasFilm[id] = join(tmp, id + ".webm");
      execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=" + bild + ":rate=25", "-t", "60",
        "-c:v", "libvpx-vp9", "-b:v", rate, "-deadline", "realtime", "-cpu-used", "8", "-g", "25", "-an", "-cues_to_front", "1", fasFilm[id]]);
    }
    const rf = [
      lauf([fasFilm["probe-fassung"], "--id", "probe-fassung", "--titel", "Probe Fassung mittel (Test, 180p)", "--teil", "100000", "--ohne-film", "--kapitel", kapDatei]),
      lauf([fasFilm["probe-fassung-240p"], "--id", "probe-fassung-240p", "--titel", "Probe Fassung groß · 240p", "--teil", "100000", "--ohne-film", "--kapitel", kapDatei, "--fassung-von", "probe-fassung"]),
      lauf([fasFilm["probe-fassung-144p"], "--id", "probe-fassung-144p", "--titel", "Probe Fassung klein 144p", "--teil", "100000", "--ohne-film", "--fassung-von", "probe-fassung"])
    ];
    ok("Werkzeug nimmt probe-fassung und zwei weitere Fassungen auf (--fassung-von)", rf.every((r) => r.status === 0), rf.map((r) => r.stderr).join(" "));

    kopf("2j · Abspielen über den Service-Worker: Zeit, Pause, Springen, Teil für Teil");
    {
      const lang = join(tmp, "lang.webm");
      execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25", "-t", "25", "-c:v", "libvpx-vp9", "-b:v", "300k", "-an", lang]);
      const langBuf = readFileSync(lang);
      const r = lauf([lang, "--id", "probe-spiel", "--titel", "Probe Spiel", "--teil", "100000"]);
      ok("Werkzeug nimmt probe-spiel auf", r.status === 0, r.stderr);
      const vs = JSON.parse(readFileSync(join(kopie, "videos.json"), "utf8")).videos.find((v) => v.id === "probe-spiel");
      const NS = vs ? vs.teile.length : 0;
      ok(`probe-spiel liegt in mehreren Teilen (${NS})`, NS >= 4);
      const logVor = s2.log.length;
      const p = await c2.newPage();
      const fehler = []; p.on("pageerror", (e) => fehler.push(String(e)));
      await p.goto(s2.url + "abspielen.html?id=probe-spiel", { waitUntil: "load" });
      let meta = null;
      try {
        await p.waitForFunction(() => { const v = window.__abspielen && window.__abspielen.vid; return v && isFinite(v.duration) && v.duration > 0; }, null, { timeout: 30000 });
        meta = await p.evaluate(() => ({ d: window.__abspielen.vid.duration, uhr: document.getElementById("ab-uhr").textContent, titel: document.getElementById("ab-titel").textContent, sichtbar: !document.getElementById("spieler").hidden }));
      } catch (_e) { meta = await p.evaluate(() => ({ meldung: document.getElementById("ab-meldung").textContent })); }
      ok("der Spieler kennt die Länge (≈ 25 s)", !!meta && meta.d > 24 && meta.d < 26, JSON.stringify(meta));
      ok("die Uhr zeigt „0:00 / 0:25“", !!meta && meta.uhr === "0:00 / 0:25", JSON.stringify(meta));
      ok("Titel aus der Liste, Spieler sichtbar", !!meta && meta.titel === "Probe Spiel" && meta.sichtbar, JSON.stringify(meta));
      await p.click("#ab-ton").catch(() => {});
      await p.click("#ab-spielen");
      let laeuft = null;
      try {
        await p.waitForFunction(() => window.__abspielen.vid.currentTime > 1, null, { timeout: 20000 });
        laeuft = await p.evaluate(() => ({ t: window.__abspielen.vid.currentTime, knopf: document.getElementById("ab-spielen").textContent }));
      } catch (_e) {}
      ok("▶: das Video läuft", !!laeuft && laeuft.t > 1, JSON.stringify(laeuft));
      ok("… und der Knopf heißt „⏸ Pause“", !!laeuft && laeuft.knopf === "⏸ Pause", JSON.stringify(laeuft));
      await p.click("#ab-spielen");
      await p.waitForFunction(() => window.__abspielen.vid.paused && document.getElementById("ab-spielen").textContent !== "⏸ Pause", null, { timeout: 5000 }).catch(() => {});
      const pausiert = await p.evaluate(() => ({ p: window.__abspielen.vid.paused, knopf: document.getElementById("ab-spielen").textContent }));
      ok("⏸: angehalten, Knopf „▶ Weiter“", pausiert.p && pausiert.knopf === "▶ Weiter", JSON.stringify(pausiert));
      const t0 = await p.evaluate(() => window.__abspielen.vid.currentTime);
      await p.click("#ab-vor");
      const t1 = await p.evaluate(() => window.__abspielen.vid.currentTime);
      ok("⏩ springt 10 s vor", Math.abs(t1 - t0 - 10) < 0.5, [t0, t1].join(" → "));
      await p.click("#ab-zurueck");
      const t2 = await p.evaluate(() => window.__abspielen.vid.currentTime);
      ok("⏪ springt 10 s zurück", Math.abs(t2 - t0) < 0.5, [t1, t2].join(" → "));
      await p.evaluate(() => window.__abspielen.springe(20));
      let spaet = null;
      try { await p.waitForFunction(() => { const v = window.__abspielen.vid; return !v.seeking && v.readyState >= 2; }, null, { timeout: 20000 }); spaet = true; } catch (_e) {}
      ok("ein Sprung nach hinten (20 s) wird geladen und steht", spaet === true);
      await p.click("#ab-stopp");
      const gestoppt = await p.evaluate(() => ({ p: window.__abspielen.vid.paused, t: window.__abspielen.vid.currentTime }));
      ok("⏹: angehalten und am Anfang", gestoppt.p && gestoppt.t === 0, JSON.stringify(gestoppt));
      const href = await p.$eval("#ab-laden", (a) => a.getAttribute("href"));
      ok("„Herunterladen“ führt zum Zusammensetzen auf der Startseite", href === "index.html?laden=probe-spiel#video-probe-spiel", href);

      const weg = await p.evaluate(async () => {
        const hol = async (bereich, wo) => {
          const r = await fetch(wo || "videos/probe-spiel/abspielen.mp4", bereich ? { headers: { Range: bereich } } : {});
          return { s: r.status, cr: r.headers.get("content-range"), typ: r.headers.get("content-type"), b: Array.from(new Uint8Array(await r.arrayBuffer())) };
        };
        return { a: await hol("bytes=0-99"), b: await hol("bytes=150000-"), c: await hol("bytes=999999999-"), d: await hol("bytes=0-9", "videos/gibt-es-nicht/abspielen.mp4") };
      });
      const gesamt = langBuf.length;
      ok("Range 0–99: 206 mit genau den ersten 100 Bytes der Datei", weg.a.s === 206 && weg.a.cr === `bytes 0-99/${gesamt}` && Buffer.from(weg.a.b).equals(langBuf.subarray(0, 100)), JSON.stringify({ s: weg.a.s, cr: weg.a.cr }));
      const ende = Math.min(gesamt - 1, 199999);
      ok("Range ab 150000: höchstens bis ans Ende des Teils, Bytes stimmen", weg.b.s === 206 && weg.b.cr === `bytes 150000-${ende}/${gesamt}` && Buffer.from(weg.b.b).equals(langBuf.subarray(150000, ende + 1)), JSON.stringify({ s: weg.b.s, cr: weg.b.cr }));
      ok("außerhalb: 416", weg.c.s === 416 && weg.c.cr === `bytes */${gesamt}`, JSON.stringify({ s: weg.c.s, cr: weg.c.cr }));
      ok("unbekanntes Video: 404", weg.d.s === 404, String(weg.d.s));
      const letzter = NS - 1;
      const vorKaputt = s2.anzahl(teil("probe-spiel", letzter));
      s2.stoerung.set(teil("probe-spiel", letzter), { art: "kaputt", mal: Infinity });
      const kaputt = await p.evaluate(async (von) => { const r = await fetch("videos/probe-spiel/abspielen.mp4", { headers: { Range: "bytes=" + von + "-" } }); return { s: r.status, t: await r.text() }; }, letzter * 100000);
      ok("ein kaputter Teil: 502 mit Grund, nichts Falsches ausgeliefert", kaputt.s === 502 && /Prüfsumme stimmt nicht/.test(kaputt.t), JSON.stringify(kaputt));
      ok("… und er wurde dreimal versucht", s2.anzahl(teil("probe-spiel", letzter)) - vorKaputt === 3, String(s2.anzahl(teil("probe-spiel", letzter)) - vorKaputt));
      s2.stoerung.delete(teil("probe-spiel", letzter));
      const neu = s2.log.slice(logVor);
      ok("der Server sah nie eine Abspiel-Adresse (sie entsteht im Worker)", !neu.some((l) => /abspielen\.mp4/.test(l)), JSON.stringify(neu.filter((l) => /abspielen\.mp4/.test(l))));
      ok("der Server sah die Teile einzeln", neu.some((l) => /\/videos\/probe-spiel\/teil-00\.bin/.test(l)));
      /* Ein Teil, den der Abspiel-Kern schon hält, holt die Lade-Seite von dort —
         nicht ein zweites Mal übers Netz (Klaus 2026-10-06: „lädt viel länger"). */
      await p.evaluate(async () => { await (await fetch("videos/probe-spiel/abspielen.mp4", { headers: { Range: "bytes=0-9" } })).arrayBuffer(); });   /* Teil 0 liegt im Kern */
      const vor0 = s2.anzahl(teil("probe-spiel", 0));
      const doppelt = await p.evaluate(async () => { const r = await fetch("videos/probe-spiel/teil-00.bin", { cache: "no-store" }); return { s: r.status, b: Array.from(new Uint8Array(await r.arrayBuffer())) }; });
      ok("TEILVORRAT: ein Teil, den der Kern hält, geht nicht noch einmal übers Netz", doppelt.s === 200 && s2.anzahl(teil("probe-spiel", 0)) === vor0, JSON.stringify({ s: doppelt.s, vorher: vor0, nachher: s2.anzahl(teil("probe-spiel", 0)) }));
      ok("TEILVORRAT: … und es sind genau die Bytes des Teils", Buffer.from(doppelt.b).equals(langBuf.subarray(0, Math.min(100000, langBuf.length))), String(doppelt.b.length));
      const vorL = s2.anzahl(teil("probe-spiel", letzter));
      const fremd = await p.evaluate(async (adr) => (await fetch(adr, { cache: "no-store" })).status, teil("probe-spiel", letzter).slice(1));
      ok("TEILVORRAT: ein Teil, den der Kern nicht hält, kommt wie bisher aus dem Netz", fremd === 200 && s2.anzahl(teil("probe-spiel", letzter)) === vorL + 1, JSON.stringify({ s: fremd, vorher: vorL, nachher: s2.anzahl(teil("probe-spiel", letzter)) }));
      /* Die Punkte: groß genug, um sie zu sehen, und mindestens 0,8 s lang. */
      const pk = await p.evaluate(() => { const w = document.getElementById("ab-warte"); w.hidden = false; const r = w.querySelector(".punkte").getBoundingClientRect(); const i = w.querySelector(".punkte i").getBoundingClientRect(); const n = w.querySelectorAll(".punkte i").length; w.hidden = true; return { w: r.width, h: r.height, i: i.width, n }; });
      ok("PUNKTE: in „lädt kurz vor …“ stehen 8 Punkte im 24-px-Kreis, je ≥ 4 px", pk.n === 8 && pk.w >= 22 && pk.h >= 22 && pk.i >= 4, JSON.stringify(pk));
      const imVorr = await p.evaluate(async () => { const out = []; for (const n of await caches.keys()) for (const r of await (await caches.open(n)).keys()) out.push(r.url); return out.filter((u) => /\/videos\//.test(u)); });
      ok("abgespielte Teile liegen in keinem Vorrat", imVorr.length === 0, JSON.stringify(imVorr));
      ok("keine Skriptfehler im Spieler", fehler.length === 0, fehler.join(" | "));
      await p.close();

      const u = await c2.newPage();
      await u.goto(s2.url + "abspielen.html?id=gibt-es-nicht", { waitUntil: "load" });
      try { await u.waitForFunction(() => /^(warn|fehler)$/.test(document.getElementById("ab-meldung").getAttribute("data-art") || ""), null, { timeout: 15000 }); } catch (_e) {}
      const um = await u.$eval("#ab-meldung", (m) => m.textContent);
      ok("unbekannte Kennung in der Adresse: die Seite sagt es und zeigt das erste Video", /Das gefragte Video gibt es nicht/.test(um), um);
      /* Wer über einen Link aus einer App kommt, muss die Warnung lesen können: sie bleibt, auch wenn das Video bereitsteht.
         Dafür muss das erste Video der Liste abspielbar sein — oben war es der unvollständige Eintrag (das Werkzeug stellt
         ihn beim Sortieren nach vorn); hier rückt er ans Ende. */
      {
        const j = JSON.parse(readFileSync(join(kopie, "videos.json"), "utf8"));
        j.videos.sort((a, b) => (a.id === "kaputt-eintrag") - (b.id === "kaputt-eintrag"));
        writeFileSync(join(kopie, "videos.json"), JSON.stringify(j, null, 2) + "\n");
      }
      await u.goto(s2.url + "abspielen.html?id=gibt-es-nicht", { waitUntil: "load" });
      const bereitDa = await u.waitForFunction(() => { const v = window.__abspielen && window.__abspielen.vid; return v && v.readyState >= 3 && !v.seeking; }, null, { timeout: 20000 }).then(() => true, () => false);
      await u.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const um2 = await u.$eval("#ab-meldung", (m) => ({ t: m.textContent, art: m.getAttribute("data-art") }));
      ok("KAPITEL: die Warnung „Das gefragte Video gibt es nicht“ bleibt stehen, auch wenn das Video bereitsteht", bereitDa && um2.art === "warn" && /Das gefragte Video gibt es nicht/.test(um2.t), JSON.stringify({ bereitDa, um2 }));
      await u.close();
    }

    kopf("2k · Kapitel: Leiste, Marken, Sprung, Sprungadressen, Tastatur");
    {
      /* Tore: ein Teil hinter einem Tor kommt erst, wenn die Probe es öffnet. Ohne Tor lädt der Browser
         das kleine Testvideo in einer Sekunde ganz, und kein Sprung träfe einen ungeladenen Teil. */
      const tor = () => { let auf; const offen = new Promise((r) => { auf = r; }); return { art: "tor", mal: Infinity, offen, auf }; };
      const alleTeile = (id, von, bis, t) => { for (let i = von; i < bis; i++) s2.stoerung.set(teil(id, i), t); };
      const ohneTore = (id) => { for (let i = 0; i < KN; i++) s2.stoerung.delete(teil(id, i)); };
      const summe = (id, von) => { let n = 0; for (let i = von; i < KN; i++) n += s2.anzahl(teil(id, i)); return n; };
      const beantwortet = (id, von) => { let n = 0; for (let i = von; i < KN; i++) n += s2.beantwortet(teil(id, i)); return n; };
      const bis = async (bedingung, frist) => { const ende = Date.now() + (frist || 20000); while (Date.now() < ende) { if (bedingung()) return true; await new Promise((r) => setTimeout(r, 50)); } return false; };
      const t1 = tor(), t2 = tor();
      alleTeile("probe-kapitel", 2, HALB, t1);    /* 18 s liegt hier */
      alleTeile("probe-kapitel", HALB, KN, t2);   /* 50 s liegt hier */

      const lageIn = (seite) => seite.evaluate(() => {
        const v = window.__abspielen.vid, l = [...document.querySelectorAll("#ab-kapitel-leiste .kapitel-knopf")], m = document.getElementById("ab-meldung");
        return { t: v.currentTime, paused: v.paused, seeking: v.seeking, rs: v.readyState,
          jetzt: l.findIndex((b) => b.getAttribute("aria-current") === "true"), wieViele: l.filter((b) => b.hasAttribute("aria-current")).length,
          tab: l.map((b) => b.tabIndex).join(","), fokus: l.indexOf(document.activeElement), fokusId: document.activeElement ? document.activeElement.id : "",
          warte: !document.getElementById("ab-warte").hidden, meldung: m.textContent, art: m.getAttribute("data-art"), such: location.search };
      });
      const tippe = (seite, i) => seite.evaluate((n) => {
        document.querySelectorAll("#ab-kapitel-leiste .kapitel-knopf")[n].click();
        const v = window.__abspielen.vid;
        return { t: v.currentTime, paused: v.paused, warte: !document.getElementById("ab-warte").hidden, such: location.search,
          jetzt: [...document.querySelectorAll("#ab-kapitel-leiste .kapitel-knopf")].findIndex((b) => b.getAttribute("aria-current") === "true") };
      }, i);
      const bilder = (seite) => seite.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const ruhe = (seite) => seite.waitForFunction(() => document.getAnimations().every((a) =>
        a.playState !== "running" || (a.effect && a.effect.getTiming().iterations === Infinity)), null, { timeout: 15000 }).catch(() => {});
      const laengeDa = (seite) => seite.waitForFunction(() => { const v = window.__abspielen && window.__abspielen.vid; return v && isFinite(v.duration) && v.duration > 0; }, null, { timeout: 30000 }).then(() => true, () => false);

      const kp = await c2.newPage();
      const kFehler = []; kp.on("pageerror", (e) => kFehler.push(String(e)));
      await kp.goto(s2.url + "abspielen.html?id=probe-kapitel", { waitUntil: "load" });
      ok("KAPITEL: die Seite kennt die Länge, sobald der erste Teil da ist", await laengeDa(kp));
      await kp.evaluate(() => window.__abspielen.handMs(0));

      const bau = await kp.evaluate(() => {
        const r = document.getElementById("ab-kapitel"), l = document.getElementById("ab-kapitel-leiste"), k = [...l.children];
        return { sichtbar: !r.hidden && r.getClientRects().length > 0, rolle: l.getAttribute("role"), name: (document.getElementById(l.getAttribute("aria-labelledby")) || {}).textContent,
          titel: k.map((b) => b.querySelector(".kapitel-titel").textContent), zeiten: k.map((b) => b.querySelector(".kapitel-zeit").textContent),
          art: k.map((b) => b.tagName + "/" + b.type), bilder: l.querySelectorAll("img").length, kx: window.__kx,
          hoch: k.map((b) => Math.round(b.getBoundingClientRect().height)) };
      });
      ok("KAPITEL: mit Kapiteln steht die Leiste unter dem Zeitbalken, ein Knopf je Kapitel", bau.sichtbar && bau.art.length === KAP.length && bau.art.every((a) => a === "BUTTON/button"), JSON.stringify(bau.art));
      ok("KAPITEL: jeder Knopf trägt den Titel und klein die Zeit aus der Liste", bau.titel.join("|") === KAP.map((k) => k.titel).join("|") && bau.zeiten.join(" ") === "0:03 0:10 0:18 0:26 0:34 0:42 0:50 0:56",
        JSON.stringify([bau.titel, bau.zeiten]));
      ok("KAPITEL: ein Titel mit Markup steht als Text da, sein Skript lief nicht", bau.titel[2] === KAP[2].titel && bau.bilder === 0 && bau.kx === undefined, JSON.stringify([bau.titel[2], bau.bilder, bau.kx]));
      ok("KAPITEL: für Vorleser eine benannte Werkzeugleiste (role=toolbar, Name „Kapitel“)", bau.rolle === "toolbar" && bau.name === "Kapitel", JSON.stringify([bau.rolle, bau.name]));
      ok("KAPITEL: jeder Knopf ist mindestens 44 px hoch (1280 px)", bau.hoch.length === KAP.length && bau.hoch.every((h) => h >= 44), JSON.stringify(bau.hoch));

      const marken = () => kp.evaluate(() => {
        const z = document.getElementById("ab-zeit").getBoundingClientRect(), b = document.getElementById("ab-zeitbalken"), m = document.getElementById("ab-marken");
        return { D: parseFloat(getComputedStyle(b).getPropertyValue("--daumen")), d: window.__abspielen.vid.duration, links: z.left, breite: z.width, mitte: z.top + z.height / 2,
          daten: b.hasAttribute("data-kapitel"), stumm: m.getAttribute("aria-hidden"), da: !m.hidden,
          x: [...m.children].map((i) => { const r = i.getBoundingClientRect(); return r.left + r.width / 2; }), y: [...m.children].map((i) => { const r = i.getBoundingClientRect(); return r.top + r.height / 2; }) };
      });
      const mk = await marken();
      const sollX = KAP.map((k) => mk.links + mk.D / 2 + (mk.breite - mk.D) * k.t / mk.d);
      ok("KAPITEL: auf dem Zeitbalken sitzt je Kapitelgrenze eine Marke (für Vorleser stumm)", mk.da && mk.daten && mk.stumm === "true" && mk.x.length === KAP.length, JSON.stringify({ da: mk.da, n: mk.x.length }));
      ok("KAPITEL: jede Marke sitzt dort, wo die Mitte des Griffs bei dieser Zeit steht (±1,5 px)",
        mk.x.length === KAP.length && mk.x.every((x, i) => Math.abs(x - sollX[i]) <= 1.5 && Math.abs(mk.y[i] - mk.mitte) <= 1.5), JSON.stringify({ ist: mk.x.map((x) => Math.round(x)), soll: sollX.map((x) => Math.round(x)) }));
      const l0 = await lageIn(kp);
      ok("KAPITEL: vor dem ersten Kapitel ist keines hervorgehoben, der Tab-Halt steht auf dem ersten Knopf", l0.jetzt === -1 && l0.wieViele === 0 && l0.tab === "0" + ",-1".repeat(KAP.length - 1), JSON.stringify(l0));

      /* ── Sprung in einen Teil, der noch fehlt — erst mit Stopp, dann bis er läuft ── */
      ok("KAPITEL: Vorbedingung — hinter dem ersten Tor wurde noch kein ferner Teil geholt", summe("probe-kapitel", 4) === 0, String(summe("probe-kapitel", 4)));
      const tipp1 = await tippe(kp, 2);
      ok("KAPITEL: ein Tipp springt an die Zeit des Kapitels", Math.abs(tipp1.t - 18) < 0.01 && tipp1.jetzt === 2, JSON.stringify(tipp1));
      ok("KAPITEL: … und spielt (kein zweiter Tipp nötig)", tipp1.paused === false, JSON.stringify(tipp1));
      ok("KAPITEL: Sprungadresse — ein Tipp schreibt die Adresse mit (?id=…&kapitel=…)", tipp1.such === "?id=probe-kapitel&kapitel=markup", tipp1.such);
      await kp.waitForTimeout(1200);   /* länger als die Mindestzeit der Punkte (0,8 s): stehen sie dann noch, dann wegen des fehlenden Teils */
      const haengt1 = await lageIn(kp);
      ok("KAPITEL: Vorbedingung — der Sprung wartet auf den fehlenden Teil", haengt1.seeking && haengt1.warte, JSON.stringify(haengt1));
      ok("KAPITEL: der Sprung fragt genau jetzt einen Teil hinter dem Tor an (den, in dem die Stelle liegt)", summe("probe-kapitel", 4) > 0 && beantwortet("probe-kapitel", 4) === 0,
        JSON.stringify({ angefragt: summe("probe-kapitel", 4), beantwortet: beantwortet("probe-kapitel", 4) }));
      const stopp1 = await kp.evaluate(() => { document.getElementById("ab-stopp").click(); const v = window.__abspielen.vid; return { paused: v.paused, t: v.currentTime, warte: !document.getElementById("ab-warte").hidden, such: location.search }; });
      ok("KAPITEL: Stopp unterbricht den Sprung — angehalten und am Anfang", stopp1.paused && stopp1.t === 0, JSON.stringify(stopp1));
      ok("KAPITEL: Stopp — die Warte-Punkte gehen sofort weg", stopp1.warte === false, JSON.stringify(stopp1));
      ok("KAPITEL: Sprungadresse — Stopp nimmt das Kapitel wieder aus der Adresse", stopp1.such === "?id=probe-kapitel", stopp1.such);
      await bilder(kp);
      const nachStopp = await lageIn(kp);
      ok("KAPITEL: Stopp, bevor der Teil da war, ist kein Fehler (keine rote Meldung)", nachStopp.art !== "fehler", nachStopp.meldung);
      t1.auf();
      /* Der Server hat den angefragten Teil jetzt ganz hinausgeschickt; danach noch einen Augenblick. */
      const kam = await bis(() => beantwortet("probe-kapitel", 4) > 0);
      await kp.waitForTimeout(600);
      const spaeter = await lageIn(kp);
      ok("KAPITEL: Vorbedingung — nach dem Öffnen des Tors kam der angefragte Teil an", kam, JSON.stringify({ beantwortet: beantwortet("probe-kapitel", 4) }));
      ok("KAPITEL: nach Stopp läuft das Video nicht von selbst los, wenn der Teil ankommt", spaeter.paused && spaeter.t < 0.1 && !spaeter.warte, JSON.stringify(spaeter));

      const fernVor = summe("probe-kapitel", HALB + 2);
      ok("KAPITEL: Vorbedingung — die Teile hinter dem zweiten Tor wurden noch nie geholt", fernVor === 0, String(fernVor));
      const tipp2 = await tippe(kp, 6);
      await kp.waitForTimeout(1200);
      const haengt2 = await lageIn(kp);
      ok("KAPITEL: Sprung in einen ungeladenen Teil — die Warte-Punkte stehen, solange der Teil fehlt",
        Math.abs(tipp2.t - 50) < 0.01 && haengt2.warte && haengt2.seeking && !haengt2.paused, JSON.stringify([tipp2, haengt2]));
      t2.auf();
      const laeuftDann = await kp.waitForFunction(() => { const v = window.__abspielen.vid; return !v.paused && !v.seeking && v.readyState >= 3 && v.currentTime > 50.4 && v.currentTime < 58; }, null, { timeout: 20000 }).then(() => true, () => false);
      ok("KAPITEL: … und dann läuft es ab dieser Stelle, sobald der Teil geprüft da ist", laeuftDann, JSON.stringify(await lageIn(kp)));
      const punkteWeg = await kp.waitForFunction(() => document.getElementById("ab-warte").hidden, null, { timeout: 10000 }).then(() => true, () => false);
      ok("KAPITEL: … und die Warte-Punkte gehen wieder weg", punkteWeg);
      ok("KAPITEL: der fehlende Teil kam erst nach dem Tipp übers Netz", summe("probe-kapitel", HALB + 2) > 0, String(summe("probe-kapitel", HALB + 2)));
      const l2 = await lageIn(kp);
      ok("KAPITEL: das laufende Kapitel ist hervorgehoben (aria-current, genau eines)", l2.jetzt === 6 && l2.wieViele === 1, JSON.stringify(l2));
      ohneTore("probe-kapitel");
      await kp.evaluate(() => window.__abspielen.vid.pause());

      /* ── Hervorhebung folgt der Stelle ── */
      const folgt = await kp.evaluate(() => {
        const A = window.__abspielen, wo = () => [...document.querySelectorAll("#ab-kapitel-leiste .kapitel-knopf")].findIndex((b) => b.getAttribute("aria-current") === "true");
        const aus = {}; for (const t of [27, 25, 1, 59]) { A.springe(t); aus[t] = wo(); } A.springe(27); return aus;
      });
      ok("KAPITEL: die Hervorhebung folgt der Stelle (27 s: viertes · 25 s: drittes · 1 s: keines · 59 s: letztes)",
        folgt[27] === 3 && folgt[25] === 2 && folgt[1] === -1 && folgt[59] === 7, JSON.stringify(folgt));
      await ruhe(kp);
      const sieht = await kp.evaluate(() => {
        const l = [...document.querySelectorAll("#ab-kapitel-leiste .kapitel-knopf")], cs = (b) => getComputedStyle(b);
        return { rand: cs(l[3]).borderTopColor, randSonst: cs(l[4]).borderTopColor, strich: cs(l[3]).boxShadow, strichSonst: cs(l[4]).boxShadow };
      });
      ok("KAPITEL: hervorgehoben heißt sichtbar anders: Randfarbe und ein Strich unten", sieht.rand !== sieht.randSonst && sieht.strich !== "none" && sieht.strichSonst === "none", JSON.stringify(sieht));
      const zieh = await kp.evaluate(() => {
        const z = document.getElementById("ab-zeit"), v = window.__abspielen.vid, wo = () => [...document.querySelectorAll("#ab-kapitel-leiste .kapitel-knopf")].findIndex((b) => b.getAttribute("aria-current") === "true");
        const vor = v.currentTime;
        z.value = "51"; z.dispatchEvent(new Event("input", { bubbles: true }));
        const beim = { jetzt: wo(), t: v.currentTime };
        z.dispatchEvent(new Event("change", { bubbles: true }));
        return { vor, beim, nach: v.currentTime };
      });
      ok("KAPITEL: beim Ziehen am Regler folgt die Hervorhebung dem Griff; gesprungen wird erst beim Loslassen",
        zieh.beim.jetzt === 6 && Math.abs(zieh.beim.t - zieh.vor) < 0.01 && Math.abs(zieh.nach - 51) < 0.01, JSON.stringify(zieh));
      /* Ein echter Mausklick auf den Regler, genau an einer Marke: der Browser setzt den Griff dorthin.
         Landet er am Kapitelanfang, rechnen Marke und Regler gleich. */
      await kp.$eval("#ab-zeit", (z) => z.scrollIntoView({ block: "center" }));
      const mk2 = await marken();
      await kp.mouse.click(mk2.x[3], mk2.mitte);
      await kp.waitForFunction(() => !window.__abspielen.vid.seeking, null, { timeout: 15000 }).catch(() => {});
      const aufMarke = await kp.evaluate(() => window.__abspielen.vid.currentTime);
      ok("KAPITEL: ein Klick auf den Regler genau an einer Marke landet am Kapitelanfang (±0,3 s)", Math.abs(aufMarke - 26) <= 0.3, String(aufMarke));

      /* ── Tastatur: Tab hinein, Pfeile wechseln, Enter springt, Tab hinaus ── */
      await kp.evaluate(() => window.__abspielen.springe(27));
      await kp.focus("#ab-zeit");
      await kp.keyboard.press("Tab");
      const tab1 = await lageIn(kp);
      ok("KAPITEL: Tab führt vom Regler in die Leiste, auf das laufende Kapitel", tab1.fokus === 3, JSON.stringify(tab1));
      await kp.keyboard.press("ArrowRight");
      const pf = await lageIn(kp);
      ok("KAPITEL: Pfeil rechts setzt den Fokus auf das nächste Kapitel, ohne zu springen", pf.fokus === 4 && Math.abs(pf.t - tab1.t) < 0.01 && pf.jetzt === 3, JSON.stringify(pf));
      await kp.keyboard.press("End"); const en = await lageIn(kp);
      await kp.keyboard.press("Home"); const po = await lageIn(kp);
      await kp.keyboard.press("ArrowLeft"); const li = await lageIn(kp);
      ok("KAPITEL: Ende und Pos1 gehen an den Rand der Leiste; Pfeil links am Anfang bleibt stehen", en.fokus === KAP.length - 1 && po.fokus === 0 && li.fokus === 0, JSON.stringify([en.fokus, po.fokus, li.fokus]));
      await kp.keyboard.press("ArrowRight");
      await kp.keyboard.press("Enter");
      const ent = await lageIn(kp);
      ok("KAPITEL: Enter springt zum Kapitel unter dem Fokus und spielt", Math.abs(ent.t - 10) < 1.5 && !ent.paused && ent.jetzt === 1 && ent.fokus === 1, JSON.stringify(ent));
      await kp.keyboard.press("Tab");
      const raus = await lageIn(kp);
      ok("KAPITEL: die Leiste ist EIN Halt in der Tab-Folge — das nächste Tab verlässt sie", raus.fokus === -1 && raus.fokusId === "ab-zurueck", JSON.stringify([raus.fokus, raus.fokusId]));
      await kp.evaluate(() => window.__abspielen.vid.pause());

      /* ── Hell und dunkel: lesbar ── */
      for (const [thema, name] of [["light", "hell"], ["dark", "dunkel"]]) {
        await kp.emulateMedia({ colorScheme: thema });
        await kp.evaluate(() => window.__abspielen.springe(27));
        await ruhe(kp);
        const kt = await kp.evaluate(() => {
          const zahl = (c) => { const m = c.match(/-?\d*\.?\d+(e-?\d+)?/g).map(Number), a = m[3] === undefined ? 1 : m[3]; return /^color\(/.test(c) ? [m[0] * 255, m[1] * 255, m[2] * 255, a] : [m[0], m[1], m[2], a]; };
          const hell = (c) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
          const ueber = (v, h) => [0, 1, 2].map((i) => v[i] * v[3] + h[i] * (1 - v[3]));
          const kontrast = (a, b) => { const x = hell(a), y = hell(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
          const seite = zahl(getComputedStyle(document.body).backgroundColor);
          const l = [...document.querySelectorAll("#ab-kapitel-leiste .kapitel-knopf")];
          const mess = (b) => { const grund = ueber(zahl(getComputedStyle(b).backgroundColor), seite);
            return [kontrast(zahl(getComputedStyle(b).color), grund), kontrast(zahl(getComputedStyle(b.querySelector(".kapitel-zeit")).color), grund)]; };
          return { seite: getComputedStyle(document.body).backgroundColor, sonst: mess(l[4]), jetzt: mess(l[3]) };
        });
        const alle = [...kt.sonst, ...kt.jetzt];
        ok(`KAPITEL: ${name} — Titel und Zeit sind auf jedem Knopf gut lesbar, auch auf dem hervorgehobenen (Kontrast ≥ 4,5)`, alle.every((k) => k >= 4.5), JSON.stringify({ seite: kt.seite, kontraste: alle.map((k) => +k.toFixed(1)) }));
      }
      await kp.emulateMedia({ colorScheme: "light" });

      /* ── Schmal (360 px): Knöpfe groß genug, die Leiste rollt in sich, das laufende Kapitel rollt ins Bild ── */
      await kp.setViewportSize({ width: 360, height: 420 });
      await kp.evaluate(() => { window.scrollTo(0, 0); window.__abspielen.springe(1); document.getElementById("ab-kapitel-leiste").scrollTo({ left: 0, behavior: "instant" }); });
      await bilder(kp);
      const schmal = await kp.evaluate(() => {
        const l = document.getElementById("ab-kapitel-leiste"), k = [...l.children], lr = l.getBoundingClientRect(), letzt = k[k.length - 1].getBoundingClientRect();
        return { hoch: k.map((b) => Math.round(b.getBoundingClientRect().height)), quer: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          gekappt: k.map((b) => b.querySelector(".kapitel-titel")).filter((t) => t.scrollWidth > t.clientWidth).map((t) => t.textContent + " " + t.scrollWidth + ">" + t.clientWidth),
          spieler: Math.round(document.getElementById("spieler").getBoundingClientRect().right), innen: l.scrollWidth - l.clientWidth, letztDraussen: letzt.left > lr.right, mehr: l.getAttribute("data-mehr") };
      });
      ok("KAPITEL: bei 360 px ist jeder Knopf mindestens 44 px hoch", schmal.hoch.every((h) => h >= 44), JSON.stringify(schmal.hoch));
      ok("KAPITEL: bei 360 px wird kein Titel abgeschnitten — auch einer mit vollen 32 Zeichen nicht", KAP[6].titel.length === 32 && schmal.gekappt.length === 0, JSON.stringify(schmal.gekappt));
      ok("KAPITEL: bei 360 px rollt die Leiste in sich, die Seite nicht waagerecht", schmal.quer <= 0 && schmal.spieler <= 360 && schmal.innen > 100, JSON.stringify(schmal));
      ok("KAPITEL: wo noch Kapitel kommen, zeigt die Leiste es am Rand an (rechts)", schmal.mehr === "rechts", String(schmal.mehr));
      ok("KAPITEL: Vorbedingung — das letzte Kapitel steht außerhalb des Sichtfelds der Leiste", schmal.letztDraussen, JSON.stringify(schmal));
      await kp.evaluate(() => window.__abspielen.springe(57));
      const imBild = await kp.waitForFunction(() => {
        const l = document.getElementById("ab-kapitel-leiste"), b = l.querySelector('[aria-current="true"]');
        if (!b) return false;
        const lr = l.getBoundingClientRect(), br = b.getBoundingClientRect();
        return br.left >= lr.left - 1 && br.right <= lr.right + 1;
      }, null, { timeout: 10000 }).then(() => true, () => false);
      ok("KAPITEL: das laufende Kapitel rollt von selbst ins Bild", imBild && (await lageIn(kp)).jetzt === 7, JSON.stringify(await kp.evaluate(() => document.getElementById("ab-kapitel-leiste").scrollLeft)));
      /* Nur die Leiste rollt: die Seite steht so, dass die Leiste oberhalb des Fensters liegt. */
      await kp.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const y0 = await kp.evaluate(() => ({ y: window.scrollY, unten: document.getElementById("ab-kapitel-leiste").getBoundingClientRect().bottom, links: document.getElementById("ab-kapitel-leiste").scrollLeft }));
      ok("KAPITEL: Vorbedingung — die Leiste liegt oberhalb des Fensters und ist nach rechts gerollt", y0.y > 0 && y0.unten < 0 && y0.links > 50, JSON.stringify(y0));
      await kp.evaluate(() => window.__abspielen.springe(4));
      const zurueck = await kp.waitForFunction(() => document.getElementById("ab-kapitel-leiste").scrollLeft < 5, null, { timeout: 10000 }).then(() => true, () => false);
      const y1 = await kp.evaluate(() => window.scrollY);
      ok("KAPITEL: dabei rollt nur die Leiste — die Seite bleibt stehen, wo der Leser ist", zurueck && y1 === y0.y, JSON.stringify({ zurueck, vorher: y0.y, nachher: y1 }));
      /* Wer selbst in der Leiste rollt, dem wird sie nicht weggezogen. */
      await kp.evaluate(() => { window.scrollTo(0, 0); document.getElementById("ab-kapitel-leiste").scrollTo({ left: 0, behavior: "instant" }); });
      await bilder(kp);
      await kp.evaluate(() => { window.__abspielen.handMs(600000); document.getElementById("ab-kapitel-leiste").dispatchEvent(new WheelEvent("wheel", { bubbles: true })); });
      const vorHand = await kp.evaluate(() => document.getElementById("ab-kapitel-leiste").scrollLeft);
      await kp.evaluate(() => window.__abspielen.springe(57));
      await bilder(kp); await kp.waitForTimeout(400);
      const hand = await kp.evaluate(() => ({ links: document.getElementById("ab-kapitel-leiste").scrollLeft, jetzt: [...document.querySelectorAll("#ab-kapitel-leiste .kapitel-knopf")].findIndex((b) => b.getAttribute("aria-current") === "true") }));
      ok("KAPITEL: wer gerade selbst in der Leiste rollt, dem wird sie nicht weggezogen", hand.jetzt === 7 && Math.abs(hand.links - vorHand) < 2, JSON.stringify({ vorHand, hand }));
      await kp.evaluate(() => window.__abspielen.handMs(0));
      ok("keine Skriptfehler bei den Kapiteln", kFehler.length === 0, kFehler.join(" | "));
      await kp.close();

      /* ── Sprungadressen (zugesagte Schnittstelle): vorgewählt, kein Selbststart ── */
      const d = await c2.newPage();
      const dFehler = []; d.on("pageerror", (e) => dFehler.push(String(e)));
      const adresse = async (such) => {
        await d.goto(s2.url + "abspielen.html" + such, { waitUntil: "load" });
        /* „Bereit.“ oder „Bereit bei …“ setzt die Seite erst, wenn das Video steht und kein Sprung mehr läuft
           (die Meldung davor heißt „Bereit. Es lädt beim Abspielen …“ und zählt nicht). */
        await d.waitForFunction(() => { const v = window.__abspielen && window.__abspielen.vid; return v && !v.seeking && /^Bereit(\.| bei „.*“ \(\d+:\d\d\)\.)$/.test(document.getElementById("ab-meldung").textContent); }, null, { timeout: 20000 }).catch(() => {});
        return lageIn(d);
      };
      const a1 = await adresse("?id=probe-kapitel&kapitel=texterkennung");
      ok("KAPITEL: Sprungadresse ?kapitel= — die Stelle ist vorgewählt, der Knopf hervorgehoben", Math.abs(a1.t - 26) < 0.01 && a1.jetzt === 3 && /^Bereit bei „Texterkennung“ \(0:26\)\.$/.test(a1.meldung), JSON.stringify(a1));
      ok("KAPITEL: Sprungadresse — kein Selbststart, ▶ startet", a1.paused === true, JSON.stringify(a1));
      const a2 = await adresse("?id=probe-kapitel&t=35.5");
      ok("KAPITEL: Sprungadresse ?t= — die Sekunde ist vorgewählt", Math.abs(a2.t - 35.5) < 0.01 && a2.paused && a2.jetzt === 4, JSON.stringify(a2));
      const a3 = await adresse("?id=probe-kapitel&kapitel=scannen&t=40");
      ok("KAPITEL: Sprungadresse — stehen Kapitel und t da, gilt das Kapitel", Math.abs(a3.t - 10) < 0.01 && a3.jetzt === 1, JSON.stringify(a3));
      const a4 = await adresse("?id=probe-kapitel&kapitel=gibt-es-nicht&t=12");
      ok("KAPITEL: Sprungadresse — kennt die Seite das Kapitel nicht, gilt t", Math.abs(a4.t - 12) < 0.01 && a4.jetzt === 1, JSON.stringify(a4));
      const a5 = await adresse("?id=probe-kapitel&kapitel=gibt-es-nicht");
      ok("KAPITEL: Sprungadresse — unbekanntes Kapitel: das Video steht am Anfang, ohne Fehlermeldung", a5.t === 0 && a5.paused && a5.art === null && a5.meldung === "Bereit.", JSON.stringify(a5));
      const a6 = await adresse("?id=probe-kapitel&t=999");
      const a7 = await adresse("?id=probe-kapitel&t=12abc");
      ok("KAPITEL: Sprungadresse — eine Stelle hinter dem Ende oder keine Zahl gilt nicht: von vorn", a6.t === 0 && a7.t === 0 && a6.art === null && a7.art === null, JSON.stringify([a6.t, a7.t]));
      const a8 = await adresse("?id=probe-spiel&t=12");
      ok("KAPITEL: Sprungadresse ?t= gilt auch für ein Video ohne Kapitel", Math.abs(a8.t - 12) < 0.01 && a8.paused, JSON.stringify(a8));

      /* ── Ohne Kapitel: wie zuvor ── */
      const ohne = await d.evaluate(() => {
        const r = document.getElementById("ab-kapitel"), m = document.getElementById("ab-marken"), b = document.getElementById("ab-zeitbalken"), z = document.getElementById("ab-zeit");
        return { leiste: r.hidden && r.getClientRects().length === 0, knoepfe: document.getElementById("ab-kapitel-leiste").children.length, marken: m.hidden && m.children.length === 0,
          daten: b.hasAttribute("data-kapitel"), aussehen: getComputedStyle(z).appearance, rahmen: b.getBoundingClientRect().height, regler: z.getBoundingClientRect().height + parseFloat(getComputedStyle(z).marginTop) + parseFloat(getComputedStyle(z).marginBottom) };
      });
      ok("KAPITEL: ohne Kapitel bleibt die Leiste verborgen, und auf dem Zeitbalken sitzen keine Marken", ohne.leiste && ohne.knoepfe === 0 && ohne.marken, JSON.stringify(ohne));
      ok("KAPITEL: ohne Kapitel ist der Regler der des Browsers, der Rahmen um ihn genau so hoch wie er", !ohne.daten && ohne.aussehen === "auto" && Math.abs(ohne.rahmen - ohne.regler) < 0.5, JSON.stringify(ohne));
      /* Eine Liste, die von Hand verdorben ist (Zeiten absteigend): ganz oder gar nicht. */
      {
        const j = JSON.parse(readFileSync(join(kopie, "videos.json"), "utf8"));
        j.videos.find((v) => v.id === "probe-spiel").kapitel = [{ id: "spaet", t: 20, titel: "Später" }, { id: "frueh", t: 5, titel: "Früher" }];
        writeFileSync(join(kopie, "videos.json"), JSON.stringify(j, null, 2) + "\n");
      }
      const a9 = await adresse("?id=probe-spiel");
      const verdorben = await d.evaluate(() => ({ leiste: document.getElementById("ab-kapitel").hidden, knoepfe: document.getElementById("ab-kapitel-leiste").children.length, d: window.__abspielen.vid.duration }));
      ok("KAPITEL: eine verdorbene Liste (Zeiten absteigend) gibt keine Leiste — das Video läuft trotzdem", verdorben.leiste && verdorben.knoepfe === 0 && verdorben.d > 24 && a9.art === null, JSON.stringify([verdorben, a9.meldung]));
      /* Eine ältere abspielen.html, die der Browser noch hält, trifft auf das neue Skript. */
      const neuHtml = readFileSync(join(kopie, "abspielen.html"), "utf8");
      const altHtml = neuHtml.replace(/<section class="kapitel"[\s\S]*?<\/section>\s*/, "").replace(/<div class="zeitbalken"[^>]*>\s*/, "")
        .replace(/<div class="kapitel-marken"[^>]*><\/div>\s*/, "").replace(/(<input type="range" id="ab-zeit"[^>]*>)\s*<\/div>/, "$1");
      ok("KAPITEL: Vorbedingung — die ältere Seite trägt keines der Kapitel-Elemente", !/ab-kapitel|ab-marken|ab-zeitbalken/.test(altHtml) && /id="ab-zeit"/.test(altHtml) && altHtml !== neuHtml);
      writeFileSync(join(kopie, "abspielen-alt.html"), altHtml);
      await d.goto(s2.url + "abspielen-alt.html?id=probe-kapitel&kapitel=scannen", { waitUntil: "load" });
      const altLaeuft = await laengeDa(d);
      await d.click("#ab-spielen").catch(() => {});
      const altSpielt = await d.waitForFunction(() => window.__abspielen.vid.currentTime > 0.3, null, { timeout: 20000 }).then(() => true, () => false);
      ok("KAPITEL: eine ältere Seite ohne Kapitel-Elemente läuft mit dem neuen Skript weiter (Länge bekannt, ▶ spielt)", altLaeuft && altSpielt && dFehler.length === 0, JSON.stringify({ altLaeuft, altSpielt, dFehler }));
      ok("keine Skriptfehler bei den Sprungadressen", dFehler.length === 0, dFehler.join(" | "));
      await d.close();

      /* ── Tipp, bevor der Spieler die Länge kennt: gemerkt und ausgeführt ── */
      {
        const tb = tor(); alleTeile("probe-kapitel-b", 0, KN, tb);
        const b = await c2.newPage();
        const bFehler = []; b.on("pageerror", (e) => bFehler.push(String(e)));
        await b.goto(s2.url + "abspielen.html?id=probe-kapitel-b", { waitUntil: "load" });
        await b.waitForFunction(() => document.querySelectorAll("#ab-kapitel-leiste .kapitel-knopf").length > 0, null, { timeout: 20000 }).catch(() => {});
        const vor = await b.evaluate(() => { const v = window.__abspielen.vid; window.__spielt = []; v.addEventListener("playing", () => window.__spielt.push(v.currentTime)); return v.readyState; });
        ok("KAPITEL: Vorbedingung — der Spieler kennt die Länge noch nicht (kein Teil ist da)", vor === 0, String(vor));
        const tippB = await tippe(b, 3);
        ok("KAPITEL: Tipp vor dem ersten Bild — gemerkt: der Knopf ist hervorgehoben, die Punkte stehen", tippB.jetzt === 3 && tippB.warte && tippB.paused === false, JSON.stringify(tippB));
        tb.auf();
        const dort = await b.waitForFunction(() => { const v = window.__abspielen.vid; return !v.paused && !v.seeking && v.readyState >= 3 && v.currentTime > 26.3 && v.currentTime < 34; }, null, { timeout: 20000 }).then(() => true, () => false);
        const spielt = await b.evaluate(() => window.__spielt);
        ok("KAPITEL: Tipp vor dem ersten Bild — sobald die Länge da ist, läuft es an der Stelle (nicht vom Anfang)", dort && spielt.length > 0 && spielt.every((t) => t >= 25.5), JSON.stringify({ dort, spielt }));
        ohneTore("probe-kapitel-b");
        ok("keine Skriptfehler beim Tipp vor dem ersten Bild", bFehler.length === 0, bFehler.join(" | "));
        await b.close();
      }
      {
        const tc = tor(); alleTeile("probe-kapitel-c", 0, KN, tc);
        const c = await c2.newPage();
        await c.goto(s2.url + "abspielen.html?id=probe-kapitel-c", { waitUntil: "load" });
        await c.waitForFunction(() => document.querySelectorAll("#ab-kapitel-leiste .kapitel-knopf").length > 0, null, { timeout: 20000 }).catch(() => {});
        const vor = await c.evaluate(() => window.__abspielen.vid.readyState);
        await tippe(c, 3);
        const st = await c.evaluate(() => { document.getElementById("ab-stopp").click(); const v = window.__abspielen.vid; return { paused: v.paused, warte: !document.getElementById("ab-warte").hidden }; });
        tc.auf();
        await c.waitForFunction(() => { const v = window.__abspielen.vid; return isFinite(v.duration) && v.duration > 0 && !v.seeking && /^Bereit(\.| bei „.*“ \(\d+:\d\d\)\.)$/.test(document.getElementById("ab-meldung").textContent); }, null, { timeout: 20000 }).catch(() => {});
        await c.waitForTimeout(400);
        const danachC = await lageIn(c);
        ok("KAPITEL: Stopp vor dem ersten Bild vergisst den gemerkten Sprung — das Video bleibt am Anfang stehen",
          vor === 0 && st.paused && !st.warte && danachC.paused && danachC.t < 0.1 && danachC.jetzt === -1 && danachC.art === null, JSON.stringify({ vor, st, danachC }));
        ohneTore("probe-kapitel-c");
        await c.close();
      }
    }

    kopf("2l · Umleitung alter Kennungen: alte Links führen zur neuen Fassung");
    {
      const ERSETZT = "Dieses Video wurde durch eine neue Fassung ersetzt.";
      const ru1 = lauf(["--umleitung", "alt-weg", "probe-kapitel"]), ru2 = lauf(["--umleitung", "probe-b", "probe-kapitel"]);
      ok("Werkzeug trägt zwei Umleitungen ein (eine greift, eine ruht: probe-b steht noch in der Liste)", ru1.status === 0 && /greift/.test(ru1.stdout) && ru2.status === 0 && /ruht/.test(ru2.stdout), ru1.stderr + ru2.stderr);
      /* Von Hand dazu, was das Werkzeug ablehnt: ein Ziel, das fehlt, und eine Kette. */
      {
        const j = JSON.parse(readFileSync(join(kopie, "videos.json"), "utf8"));
        j.umleitungen["ziel-fehlt"] = "gibt-es-nicht"; j.umleitungen["kette-a"] = "kette-b"; j.umleitungen["kette-b"] = "probe-kapitel";
        writeFileSync(join(kopie, "videos.json"), JSON.stringify(j, null, 2) + "\n");
      }
      const u = await c2.newPage();
      const uFehler = []; u.on("pageerror", (e) => uFehler.push(String(e)));
      const zeige = async (such, soll) => {
        await u.goto(s2.url + "abspielen.html" + such, { waitUntil: "load" });
        await u.waitForFunction((t) => { const v = window.__abspielen && window.__abspielen.vid; return v && isFinite(v.duration) && v.duration > 0 && !v.seeking && v.readyState >= 3 && Math.abs(v.currentTime - t) < 0.01; }, soll || 0, { timeout: 30000 }).catch(() => {});
        await u.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); await u.waitForTimeout(300);
        return u.evaluate(() => { const v = window.__abspielen.vid, m = document.getElementById("ab-meldung");
          return { titel: document.getElementById("ab-titel").textContent, meldung: m.textContent, art: m.getAttribute("data-art"), such: location.search, t: v.currentTime, paused: v.paused, d: v.duration,
            knoepfe: document.querySelectorAll("#ab-kapitel-leiste .kapitel-knopf").length, laden: document.getElementById("ab-laden").getAttribute("href"),
            jetzt: [...document.querySelectorAll("#ab-kapitel-leiste .kapitel-knopf")].findIndex((b) => b.getAttribute("aria-current") === "true") }; });
      };
      const e1 = await zeige("?id=alt-weg");
      ok("UMLEITUNG: abspielen.html?id=<alt> zeigt die neue Fassung — Titel, Kapitel, Länge", e1.titel === "Probe Kapitel" && e1.knoepfe === KAP.length && e1.d > 59 && e1.paused, JSON.stringify(e1));
      ok("UMLEITUNG: der Abspieler sagt „Dieses Video wurde durch eine neue Fassung ersetzt.“ — und der Satz bleibt stehen, solange das Video nur bereitsteht", e1.meldung === ERSETZT && e1.art === "gut", JSON.stringify([e1.meldung, e1.art]));
      ok("UMLEITUNG: die Adresse zeigt danach auf die neue Kennung, „Herunterladen“ auch", e1.such === "?id=probe-kapitel" && e1.laden === "index.html?laden=probe-kapitel#video-probe-kapitel", JSON.stringify([e1.such, e1.laden]));
      const e2 = await zeige("?id=alt-weg&kapitel=texterkennung", 26);
      ok("UMLEITUNG: kapitel geht mit, wenn es beim neuen Video gilt — die Stelle ist vorgewählt", Math.abs(e2.t - 26) < 0.01 && e2.jetzt === 3 && e2.paused && e2.meldung === ERSETZT && e2.such === "?id=probe-kapitel&kapitel=texterkennung", JSON.stringify(e2));
      const e3 = await zeige("?id=alt-weg&t=12", 12);
      ok("UMLEITUNG: t geht mit, wenn es beim neuen Video gilt", Math.abs(e3.t - 12) < 0.01 && e3.paused && e3.titel === "Probe Kapitel", JSON.stringify(e3));
      const e4 = await zeige("?id=alt-weg&kapitel=gibt-es-nicht&t=999");
      ok("UMLEITUNG: ein Kapitel oder eine Stelle, die beim neuen Video nicht gilt: von vorn, ohne Fehler", e4.t === 0 && e4.titel === "Probe Kapitel" && e4.meldung === ERSETZT && e4.art === "gut", JSON.stringify(e4));
      const e5 = await zeige("?id=probe-b");
      ok("UMLEITUNG: eine Kennung, die noch in der Liste steht, wird NICHT umgeleitet (die Umleitung ruht)", e5.titel === "Probe B" && e5.meldung !== ERSETZT && e5.such === "?id=probe-b", JSON.stringify(e5));
      const e6 = await zeige("?id=ziel-fehlt");
      ok("UMLEITUNG: steht das Ziel nicht in der Liste, bleibt alles wie ohne Umleitung („Das gefragte Video gibt es nicht“)", /Das gefragte Video gibt es nicht/.test(e6.meldung) && e6.meldung.indexOf(ERSETZT) < 0 && e6.such === "?id=ziel-fehlt", JSON.stringify(e6));
      const e7 = await zeige("?id=kette-a");
      ok("UMLEITUNG: keine Kette — a → b → c führt nicht zu c", e7.titel !== "Probe Kapitel" && /Das gefragte Video gibt es nicht/.test(e7.meldung) && e7.such === "?id=kette-a", JSON.stringify(e7));
      ok("keine Skriptfehler bei den Umleitungen im Abspieler", uFehler.length === 0, uFehler.join(" | "));
      await u.close();

      /* Die Listenseite: ?laden=<alt> und der Anker #video-<alt> */
      const ersetztAuf = (seite) => seite.evaluate(() => [...document.querySelectorAll('article.video [data-feld="ersetzt"]')].map((n) => ({ id: n.closest("article.video").getAttribute("data-id"), text: n.textContent, oben: Math.round(n.closest("article.video").getBoundingClientRect().top) })));
      const l1 = await oeffne(c2, s2.url + "index.html?laden=alt-weg#video-alt-weg");
      let geladen = null;
      try { await warteLage(l1, "probe-kapitel", ["fertig", "fehler"], 60000); geladen = await karteLage(l1, "probe-kapitel"); } catch (_e) {}
      ok("UMLEITUNG: index.html?laden=<alt> lädt die neue Fassung von selbst bis „fertig“", !!geladen && geladen.lage === "fertig", JSON.stringify(geladen && { lage: geladen.lage, meldung: geladen.meldung }));
      const n1 = await ersetztAuf(l1), adr1 = await l1.evaluate(() => location.search + location.hash);
      ok("UMLEITUNG: an der Karte der neuen Fassung steht derselbe Satz", n1.length === 1 && n1[0].id === "probe-kapitel" && n1[0].text === ERSETZT, JSON.stringify(n1));
      ok("UMLEITUNG: die Adresse der Listenseite zeigt danach auf die neue Kennung (laden und Anker)", adr1 === "?laden=probe-kapitel#video-probe-kapitel", adr1);
      ok("keine Skriptfehler bei der Umleitung auf der Listenseite", l1.__fehler.length === 0, l1.__fehler.join(" | "));
      await l1.close();
      const l2 = await oeffne(c2, s2.url + "index.html#video-alt-weg");
      const n2 = await ersetztAuf(l2), lage2 = await karteLage(l2, "probe-kapitel"), adr2 = await l2.evaluate(() => location.search + location.hash);
      ok("UMLEITUNG: nur der Anker #video-<alt> — die Karte der neuen Fassung steht im Fenster, mit dem Satz, ohne dass etwas lädt",
        n2.length === 1 && n2[0].id === "probe-kapitel" && n2[0].oben >= -2 && n2[0].oben < 450 && lage2.lage === null && adr2 === "#video-probe-kapitel", JSON.stringify({ n2, lage: lage2.lage, adr2 }));
      await l2.close();
      const l3 = await oeffne(c2, s2.url + "index.html?laden=ziel-fehlt#video-kette-a");
      await l3.waitForTimeout(400);
      const n3 = await ersetztAuf(l3), laeuft3 = await l3.evaluate(() => [...document.querySelectorAll("article.video")].filter((a) => a.getAttribute("data-lage")).length);
      ok("UMLEITUNG: ein fehlendes Ziel und eine Kette bewirken auf der Listenseite nichts (kein Satz, nichts lädt)", n3.length === 0 && laeuft3 === 0, JSON.stringify({ n3, laeuft3 }));
      await l3.close();
      const l4 = await oeffne(c2, s2.url + "index.html?laden=probe-b#video-probe-b");
      let eigen = null;
      try { await warteLage(l4, "probe-b", ["fertig", "fehler"], 60000); eigen = await karteLage(l4, "probe-b"); } catch (_e) {}
      const n4 = await ersetztAuf(l4);
      ok("UMLEITUNG: eine Kennung, die noch in der Liste steht, lädt auf der Listenseite sich selbst — kein Satz", !!eigen && eigen.lage === "fertig" && n4.length === 0, JSON.stringify({ lage: eigen && eigen.lage, n4 }));
      await l4.close();
    }

    kopf("2m · Fassungen: eine Karte je Video, Wahl der Qualität, Wechsel an derselben Stelle");
    {
      const lst = () => JSON.parse(readFileSync(join(kopie, "videos.json"), "utf8"));
      const F = (id) => lst().videos.find((v) => v.id === id);
      const f180 = F("probe-fassung"), f240 = F("probe-fassung-240p"), f144 = F("probe-fassung-144p");
      ok("FASSUNG: Vorbedingung — das Werkzeug hat die drei Einträge verbunden (stufe aus dem gemessenen Bild, fassungVon an den zwei weiteren)",
        !!f180 && !!f240 && !!f144 && f180.stufe === "180p" && f180.fassungVon === undefined && f240.stufe === "240p" && f240.fassungVon === "probe-fassung" && f144.stufe === "144p" && f144.fassungVon === "probe-fassung",
        JSON.stringify([f180, f240, f144].map((v) => v && [v.id, v.stufe, v.fassungVon])));
      ok("FASSUNG: Vorbedingung — die drei Dateien sind verschieden groß (sonst misst die Dateigröße an den Knöpfen nichts)", new Set([f180.groesse, f240.groesse, f144.groesse]).size === 3, [f180.groesse, f240.groesse, f144.groesse].join(" "));
      const GROESSEN = [f240, f180, f144].map((v) => mbDe(v.groesse)).join(" ");
      const mmssT = (x) => Math.floor(x / 60) + ":" + String(Math.floor(x % 60)).padStart(2, "0");
      const kartenSoll2 = lst().videos.filter((v) => v.fassungVon === undefined && Array.isArray(v.teile) && v.teile.length > 0).length;
      const tor = () => { let auf; const offen = new Promise((r) => { auf = r; }); return { art: "tor", mal: Infinity, offen, auf }; };
      const hinterTor = (v, t) => { for (let i = 0; i < v.teile.length; i++) s2.stoerung.set(teil(v.id, i), t); };
      const ohneTor = (v) => { for (let i = 0; i < v.teile.length; i++) s2.stoerung.delete(teil(v.id, i)); };

      /* ── Listenseite ── */
      const wahlIn = (seite) => seite.evaluate(() => {
        const karten = [...document.querySelectorAll("article.video")].filter((a) => /^probe-fassung/.test(a.getAttribute("data-id")));
        const a = karten[0];
        if (!a) return { karten: 0 };
        const rahmen = a.querySelector('[data-feld="fassungen"]'), wahl = a.querySelector('[data-feld="fassung-wahl"]'), k = [...wahl.children];
        const f = (n) => a.querySelector(`[data-feld="${n}"]`);
        return { karten: karten.length, alle: document.querySelectorAll("article.video").length, id: a.getAttribute("data-id"), anker: a.id,
          sichtbar: !rahmen.hidden && rahmen.getClientRects().length > 0, rolle: wahl.getAttribute("role"), name: wahl.getAttribute("aria-label"),
          stufen: k.map((b) => b.querySelector(".fassung-stufe").textContent).join(" "), groessen: k.map((b) => b.querySelector(".fassung-groesse").textContent).join(" "),
          gedrueckt: k.map((b) => b.getAttribute("aria-pressed")).join(","), art: k.map((b) => b.tagName + "/" + b.type).join(","), aus: k.map((b) => b.disabled).join(","),
          hoch: k.map((b) => Math.round(b.getBoundingClientRect().height)), fokus: k.indexOf(document.activeElement),
          titel: f("titel").textContent, alt: (a.querySelector(".vorschau img") || { alt: null }).alt, bild: f("bild").textContent, datei: f("datei").textContent, teile: a.querySelectorAll(".streifen .feld").length,
          sha: f("sha256").textContent, dateiname: f("dateiname").textContent, meldung: f("meldung").textContent, meldungArt: f("meldung").getAttribute("data-art"),
          lage: a.getAttribute("data-lage"), gewechselt: a.hasAttribute("data-gewechselt"), oben: Math.round(a.getBoundingClientRect().top),
          taucht: a.getAnimations().some((x) => x.animationName === "auftauchen" && x.playState === "running"),
          listeMeldung: document.getElementById("liste-meldung").textContent };
      });
      const waehle = (seite, stufe) => seite.evaluate((st) => {
        [...document.querySelectorAll('article.video[data-id^="probe-fassung"] .fassung-knopf')].find((b) => b.querySelector(".fassung-stufe").textContent === st).click();
      }, stufe);
      const fl = await oeffne(c2, s2.url);
      const w0 = await wahlIn(fl);
      ok("FASSUNG: die drei Fassungen stehen in EINER Karte — gezeigt wird die Hauptfassung", w0.karten === 1 && w0.id === "probe-fassung" && w0.teile === f180.teile.length, JSON.stringify(w0));
      ok("FASSUNG: mit der Wahl steht die Auflösung nicht mehr im Titel der Karte — „(Test, 180p)“ wird „(Test)“, das Vorschaubild heißt ebenso", w0.titel === "Probe Fassung mittel (Test)" && w0.alt === "Vorschaubild: Probe Fassung mittel (Test)", JSON.stringify([w0.titel, w0.alt]));
      ok(`FASSUNG: die Liste zählt Karten, nicht Einträge (${kartenSoll2} Videos)`, w0.alle === kartenSoll2 && w0.listeMeldung.startsWith(kartenSoll2 + " Videos zum Herunterladen"), JSON.stringify([w0.alle, w0.listeMeldung]));
      ok("FASSUNG: in der Karte steht die Wahl — ein Knopf je Stufe, die höchste zuerst, darunter die Dateigröße", w0.sichtbar && w0.stufen === "240p 180p 144p" && w0.groessen === GROESSEN && w0.art === "BUTTON/button,BUTTON/button,BUTTON/button", JSON.stringify([w0.sichtbar, w0.stufen, w0.groessen, w0.art]));
      ok("FASSUNG: für Vorleser eine benannte Gruppe („Qualität“), die gewählte Fassung ist gedrückt (aria-pressed)", w0.rolle === "group" && w0.name === "Qualität" && w0.gedrueckt === "false,true,false", JSON.stringify([w0.rolle, w0.name, w0.gedrueckt]));
      ok("FASSUNG: jeder Knopf der Wahl ist mindestens 44 px hoch (1280 px)", w0.hoch.length === 3 && w0.hoch.every((h) => h >= 44), JSON.stringify(w0.hoch));
      const ohneWahl = await fl.evaluate(() => { const a = document.querySelector('article.video[data-id="probe-a"]'), r = a.querySelector('[data-feld="fassungen"]'); return { verborgen: r.hidden && r.getClientRects().length === 0, knoepfe: r.querySelectorAll("button").length }; });
      ok("FASSUNG: ein Video ohne Fassungen trägt keine Wahl — die Karte ist wie zuvor", ohneWahl.verborgen && ohneWahl.knoepfe === 0, JSON.stringify(ohneWahl));

      await waehle(fl, "240p");
      const w1 = await wahlIn(fl);
      ok("FASSUNG: ein Tipp auf 240p — die Karte gehört jetzt dieser Datei: Kennung, Titel, Bild, Größe, Teile, Prüfsumme, Dateiname",
        w1.karten === 1 && w1.id === "probe-fassung-240p" && w1.anker === "video-probe-fassung-240p" && w1.titel === "Probe Fassung groß" && w1.bild === "426 × 240" && w1.datei === mbDe(f240.groesse) &&
        w1.teile === f240.teile.length && w1.sha === f240.sha256 && w1.dateiname === f240.dateiname, JSON.stringify(w1));
      ok("FASSUNG: … gedrückt ist jetzt 240p, und es bleibt bei einer Karte und derselben Zahl in der Liste", w1.gedrueckt === "true,false,false" && w1.alle === kartenSoll2 && w1.listeMeldung === w0.listeMeldung, JSON.stringify([w1.gedrueckt, w1.alle, w1.listeMeldung]));
      ok("FASSUNG: die gewechselte Karte taucht nicht noch einmal auf (keine Einblend-Bewegung)", w1.gewechselt && !w1.taucht, JSON.stringify([w1.gewechselt, w1.taucht]));
      /* Tastatur: die Knöpfe sind gewöhnliche Knöpfe; nach dem Wechsel steht der Fokus auf dem gedrückten. */
      await fl.focus('article.video[data-id="probe-fassung-240p"] .fassung-wahl .fassung-knopf:nth-child(3)');
      await fl.keyboard.press("Enter");
      const w2 = await wahlIn(fl);
      ok("FASSUNG: Tastatur — Enter auf 144p wählt sie, der Fokus steht danach auf dem gedrückten Knopf", w2.id === "probe-fassung-144p" && w2.gedrueckt === "false,false,true" && w2.fokus === 2, JSON.stringify([w2.id, w2.gedrueckt, w2.fokus]));

      /* Hell und dunkel: Stufe und Größe sind auf jedem Knopf lesbar, auch auf dem gedrückten. */
      const kontraste = (seite, wo) => seite.evaluate((sel) => {
        const zahl = (c) => { const m = c.match(/-?\d*\.?\d+(e-?\d+)?/g).map(Number), a = m[3] === undefined ? 1 : m[3]; return /^color\(/.test(c) ? [m[0] * 255, m[1] * 255, m[2] * 255, a] : [m[0], m[1], m[2], a]; };
        const hell = (c) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
        const ueber = (v, h) => [0, 1, 2].map((i) => v[i] * v[3] + h[i] * (1 - v[3]));
        const kontrast = (a, b) => { const x = hell(a), y = hell(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
        const seiteFarbe = zahl(getComputedStyle(document.body).backgroundColor);
        const out = [];
        for (const b of document.querySelectorAll(sel)) {
          /* der Knopf liegt in der Karte (falls es eine gibt), die Karte auf der Seite */
          const karte = b.closest("article.video");
          const unter = karte ? ueber(zahl(getComputedStyle(karte).backgroundColor), seiteFarbe) : seiteFarbe.slice(0, 3);
          const grund = ueber(zahl(getComputedStyle(b).backgroundColor), unter);
          out.push(kontrast(zahl(getComputedStyle(b).color), grund), kontrast(zahl(getComputedStyle(b.querySelector(".fassung-groesse")).color), grund));
        }
        return out;
      }, wo);
      const ruheF = (seite) => seite.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || (a.effect && a.effect.getTiming().iterations === Infinity)), null, { timeout: 15000 }).catch(() => {});
      for (const [thema, name] of [["light", "hell"], ["dark", "dunkel"]]) {
        await fl.emulateMedia({ colorScheme: thema });
        await ruheF(fl);
        const k = await kontraste(fl, 'article.video[data-id="probe-fassung-144p"] .fassung-knopf');
        ok(`FASSUNG: ${name} — Stufe und Größe sind auf jedem Knopf der Karte gut lesbar, auch auf dem gedrückten (Kontrast ≥ 4,5)`, k.length === 6 && k.every((x) => x >= 4.5), JSON.stringify(k.map((x) => +x.toFixed(1))));
      }
      await fl.emulateMedia({ colorScheme: "light" });
      await fl.setViewportSize({ width: 360, height: 900 });
      await fl.waitForTimeout(50);
      const w3 = await wahlIn(fl), q3 = await querlauf(fl);
      ok("FASSUNG: bei 360 px — jeder Knopf der Wahl ist mindestens 44 px hoch, nichts rollt waagerecht", w3.hoch.every((h) => h >= 44) && q3 <= 0, JSON.stringify([w3.hoch, q3]));
      await fl.setViewportSize({ width: 1280, height: 900 });

      /* Laden: die gewählte Fassung — und während des Ladens bleibt die Wahl stehen. */
      const letzter144 = f144.teile.length - 1, t144 = tor();
      s2.stoerung.set(teil("probe-fassung-144p", letzter144), t144);
      await klick(fl, "probe-fassung-144p", "laden");
      await fl.waitForFunction((n) => { const a = document.querySelector('article.video[data-id="probe-fassung-144p"]'); return a && [...a.querySelectorAll(".streifen .feld")].filter((x) => x.getAttribute("data-lage") === "ok").length === n; }, letzter144, { timeout: 60000 }).catch(() => {});
      const w4 = await wahlIn(fl);
      await waehle(fl, "240p");
      const w4b = await wahlIn(fl);
      ok("FASSUNG: während des Ladens sind die Knöpfe der Wahl aus — ein Tipp wechselt nichts", w4.lage === "laedt" && w4.aus === "true,true,true" && w4b.id === "probe-fassung-144p" && w4b.lage === "laedt", JSON.stringify([w4.lage, w4.aus, w4b.id, w4b.lage]));
      const w4c = await fl.evaluate(() => { const b = document.querySelector('article.video[data-id^="probe-fassung"] .fassung-knopf'); b.disabled = false; b.click(); b.disabled = true;
        const a = document.querySelector('article.video[data-id^="probe-fassung"]'); return { id: a.getAttribute("data-id"), lage: a.getAttribute("data-lage") }; });
      ok("FASSUNG: auch ein frei gemachter Knopf wechselt während des Ladens nichts (zweite Sicherung)", w4c.id === "probe-fassung-144p" && w4c.lage === "laedt", JSON.stringify(w4c));
      t144.auf();
      await warteLage(fl, "probe-fassung-144p", ["fertig", "fehler"], 30000).catch(() => {});
      s2.stoerung.delete(teil("probe-fassung-144p", letzter144));
      const w5 = await wahlIn(fl);
      ok("FASSUNG: die gewählte Fassung lädt bis „fertig“, danach ist die Wahl wieder frei", w5.lage === "fertig" && w5.aus === "false,false,false", JSON.stringify([w5.lage, w5.aus, w5.meldung]));
      const [dlF] = await Promise.all([fl.waitForEvent("download", { timeout: 60000 }), klick(fl, "probe-fassung-144p", "speichern")]);
      ok("FASSUNG: gespeichert wird die gewählte Datei — Name und Bytes der 144p-Fassung", dlF.suggestedFilename() === f144.dateiname && (await shaDatei(await dlF.path())) === f144.sha256 && f144.sha256 === sha(readFileSync(fasFilm["probe-fassung-144p"])), dlF.suggestedFilename());
      await waehle(fl, "180p");
      const w6 = await wahlIn(fl), l6 = await karteLage(fl, "probe-fassung");
      ok("FASSUNG: ein Wechsel mit geladenem Video gibt es frei — und die Karte sagt es", w6.id === "probe-fassung" && w6.meldungArt === "warn" && /Die geladenen Teile der Fassung 144p sind freigegeben/.test(w6.meldung) &&
        !!l6 && l6.hatBlob === false && l6.speichernAus === true && l6.lage === null && l6.streifen.every((x) => x === null), JSON.stringify([w6.meldung, l6]));
      await Promise.all([fl.waitForURL(/abspielen\.html\?id=probe-fassung$/, { timeout: 15000 }).catch(() => {}), klick(fl, "probe-fassung", "abspielen")]);
      ok("FASSUNG: „▶ Abspielen“ führt zur gewählten Fassung", /abspielen\.html\?id=probe-fassung$/.test(fl.url()), fl.url());
      ok("keine Skriptfehler bei den Fassungen auf der Listenseite", fl.__fehler.length === 0, fl.__fehler.join(" | "));
      await fl.close();

      /* Eine angehaltene Ladeschau steht noch in der Karte: ein Wechsel der Fassung schließt sie. */
      {
        const fsch = await oeffne(c2, s2.url);
        const tSchau = tor();
        s2.stoerung.set(teil("probe-fassung", f180.teile.length - 1), tSchau);
        await klick(fsch, "probe-fassung", "laden-bilder");
        const schauAn = await fsch.waitForFunction(() => document.documentElement.classList.contains("ls-an") && (document.querySelector('article.video[data-id="probe-fassung"]') || { getAttribute() {} }).getAttribute("data-lage") === "laedt", null, { timeout: 30000 }).then(() => true, () => false);
        await klick(fsch, "probe-fassung", "stopp");
        await warteLage(fsch, "probe-fassung", ["angehalten"], 15000).catch(() => {});
        const vorSchau = await fsch.evaluate(() => ({ schau: document.documentElement.classList.contains("ls-an"), zurueck: !document.querySelector('article.video[data-id="probe-fassung"] [data-knopf="zurueck"]').hidden }));
        ok("FASSUNG: Vorbedingung — nach Stopp steht die angehaltene Schau noch in der Karte", schauAn && vorSchau.schau && vorSchau.zurueck, JSON.stringify({ schauAn, vorSchau }));
        await waehle(fsch, "240p");
        const nachSchau = await fsch.evaluate(() => { const a = document.querySelector('article.video[data-id^="probe-fassung"]');
          return { schau: document.documentElement.classList.contains("ls-an"), id: a.getAttribute("data-id"), lage: a.getAttribute("data-lage"), zurueck: !a.querySelector('[data-knopf="zurueck"]').hidden, meldung: a.querySelector('[data-feld="meldung"]').textContent }; });
        ok("FASSUNG: ein Wechsel schließt eine angehaltene Schau — die neue Karte steht da wie frisch, und sie sagt, dass die Teile freigegeben sind",
          !nachSchau.schau && nachSchau.id === "probe-fassung-240p" && nachSchau.lage === null && !nachSchau.zurueck && /Die geladenen Teile der Fassung 180p sind freigegeben/.test(nachSchau.meldung), JSON.stringify(nachSchau));
        tSchau.auf(); s2.stoerung.delete(teil("probe-fassung", f180.teile.length - 1));
        ok("keine Skriptfehler beim Wechsel mit angehaltener Schau", fsch.__fehler.length === 0, fsch.__fehler.join(" | "));
        await fsch.close();
      }

      /* Adressen: ?laden=<fassung> und der Anker #video-<fassung> wählen die Fassung in ihrer Karte. */
      const la = await oeffne(c2, s2.url + "index.html?laden=probe-fassung-240p#video-probe-fassung-240p");
      await warteLage(la, "probe-fassung-240p", ["fertig", "fehler"], 30000).catch(() => {});
      const w7 = await wahlIn(la);
      ok("FASSUNG: index.html?laden=<fassung> wählt sie in ihrer Karte und lädt sie von selbst bis „fertig“", w7.karten === 1 && w7.id === "probe-fassung-240p" && w7.lage === "fertig" && w7.gedrueckt === "true,false,false", JSON.stringify([w7.karten, w7.id, w7.lage, w7.gedrueckt, w7.meldung]));
      const [dlA] = await Promise.all([la.waitForEvent("download", { timeout: 60000 }), klick(la, "probe-fassung-240p", "speichern")]);
      ok("FASSUNG: … und gespeichert werden die Bytes der 240p-Fassung", (await shaDatei(await dlA.path())) === f240.sha256 && f240.sha256 === sha(readFileSync(fasFilm["probe-fassung-240p"])));
      await la.close();
      const lb = await oeffne(c2, s2.url + "index.html#video-probe-fassung-144p");
      const w8 = await wahlIn(lb);
      ok("FASSUNG: nur der Anker #video-<fassung> — die Fassung ist gewählt, die Karte steht im Fenster, nichts lädt", w8.karten === 1 && w8.id === "probe-fassung-144p" && w8.gedrueckt === "false,false,true" && w8.lage === null && w8.oben >= -20 && w8.oben < 450, JSON.stringify([w8.id, w8.gedrueckt, w8.lage, w8.oben]));
      await lb.close();
      /* Umleitung auf eine Fassung: die alte Kennung führt in die Karte, zur gewählten Stufe. */
      const ruF = lauf(["--umleitung", "alt-fassung", "probe-fassung-240p"]);
      const lc = await oeffne(c2, s2.url + "index.html?laden=alt-fassung#video-alt-fassung");
      await warteLage(lc, "probe-fassung-240p", ["fertig", "fehler"], 30000).catch(() => {});
      const w9 = await wahlIn(lc), n9 = await lc.evaluate(() => [...document.querySelectorAll('article.video [data-feld="ersetzt"]')].map((n) => n.closest("article.video").getAttribute("data-id") + ": " + n.textContent)), adr9 = await lc.evaluate(() => location.search + location.hash);
      ok("FASSUNG: eine Umleitung auf eine Fassung führt in die Karte — die Stufe ist gewählt, der Satz steht da, sie lädt",
        ruF.status === 0 && w9.karten === 1 && w9.id === "probe-fassung-240p" && w9.lage === "fertig" && n9.join() === "probe-fassung-240p: Dieses Video wurde durch eine neue Fassung ersetzt." && adr9 === "?laden=probe-fassung-240p#video-probe-fassung-240p",
        JSON.stringify([ruF.status, ruF.stderr, w9.id, w9.lage, n9, adr9]));
      await lc.close();

      /* ── Abspieler ── */
      const wahlAb = (seite) => seite.evaluate(() => {
        const r = document.getElementById("ab-fassungen"), w = document.getElementById("ab-fassung-wahl"), k = w ? [...w.children] : [], v = window.__abspielen.vid;
        const m = document.getElementById("ab-meldung"), l = document.getElementById("ab-laden"), z = document.getElementById("ab-zeit"), kn = [...document.querySelectorAll("#ab-kapitel-leiste .kapitel-knopf")];
        return { sichtbar: !!r && !r.hidden && r.getClientRects().length > 0, rolle: w && w.getAttribute("role"), name: w && (document.getElementById(w.getAttribute("aria-labelledby")) || {}).textContent,
          stufen: k.map((b) => b.querySelector(".fassung-stufe").textContent).join(" "), groessen: k.map((b) => b.querySelector(".fassung-groesse").textContent).join(" "),
          gedrueckt: k.map((b) => b.getAttribute("aria-pressed")).join(","), art: k.map((b) => b.tagName + "/" + b.type).join(","), hoch: k.map((b) => Math.round(b.getBoundingClientRect().height)),
          t: v.currentTime, paused: v.paused, d: v.duration, rs: v.readyState, seeking: v.seeking, breite: v.videoWidth, quelle: (v.currentSrc || "").replace(/^.*\/videos\//, ""),
          such: location.search, titel: document.getElementById("ab-titel").textContent, fenster: document.title, laden: l.getAttribute("href"), ladenText: l.textContent,
          meldung: m.textContent, meldungArt: m.getAttribute("data-art"), warte: !document.getElementById("ab-warte").hidden,
          regler: Number(z.value), reglerMax: Number(z.max), uhr: document.getElementById("ab-uhr").textContent, knopf: document.getElementById("ab-spielen").textContent,
          kapitel: kn.length, kapitelDa: !document.getElementById("ab-kapitel").hidden, jetzt: kn.findIndex((b) => b.getAttribute("aria-current") === "true"),
          marke: kn.length ? kn[0].__marke === 1 : false, eigenerRegler: document.getElementById("ab-zeitbalken").hasAttribute("data-kapitel"), fokusId: document.activeElement ? document.activeElement.id || document.activeElement.className : "" };
      });
      const waehleAb = (seite, stufe) => seite.evaluate((st) => { [...document.querySelectorAll("#ab-fassung-wahl .fassung-knopf")].find((b) => b.querySelector(".fassung-stufe").textContent === st).click(); }, stufe);
      const stehtBei = (seite, soll, id) => seite.waitForFunction(([t, kennung]) => { const v = window.__abspielen && window.__abspielen.vid;
        return v && (v.currentSrc || "").indexOf("/videos/" + kennung + "/") >= 0 && isFinite(v.duration) && v.duration > 0 && !v.seeking && v.readyState >= 2 && Math.abs(v.currentTime - t) < 0.05; }, [soll, id], { timeout: 30000 }).then(() => true, () => false);
      const fp = await c2.newPage();
      const fFehler = []; fp.on("pageerror", (e) => fFehler.push(String(e)));
      await fp.goto(s2.url + "abspielen.html?id=probe-fassung", { waitUntil: "load" });
      const da0 = await stehtBei(fp, 0, "probe-fassung");
      const b0 = await wahlAb(fp);
      ok("FASSUNG: im Abspieler steht die Wahl — 240p · 180p · 144p mit Dateigröße, gedrückt ist die Fassung aus der Adresse", da0 && b0.sichtbar && b0.stufen === "240p 180p 144p" && b0.groessen === GROESSEN && b0.gedrueckt === "false,true,false" && b0.art === "BUTTON/button,BUTTON/button,BUTTON/button", JSON.stringify(b0));
      ok("FASSUNG: mit der Wahl steht die Auflösung nicht mehr im Titel des Abspielers, auch nicht im Titel des Fensters", b0.titel === "Probe Fassung mittel (Test)" && b0.fenster === "Probe Fassung mittel (Test) · family-projekt.de", JSON.stringify([b0.titel, b0.fenster]));
      ok("FASSUNG: im Abspieler — eine benannte Gruppe („Qualität“), jeder Knopf mindestens 44 px hoch", b0.rolle === "group" && b0.name === "Qualität" && b0.hoch.every((h) => h >= 44), JSON.stringify([b0.rolle, b0.name, b0.hoch]));
      ok("FASSUNG: „Herunterladen“ nennt die gewählte Fassung mit Stufe und Größe und führt zu ihr", b0.ladenText === "⬇ Herunterladen: 180p · " + mbDe(f180.groesse) + " (ganze Datei, geprüft)" && b0.laden === "index.html?laden=probe-fassung#video-probe-fassung", JSON.stringify([b0.ladenText, b0.laden]));
      await fp.focus("#ab-voll");
      const tabFolge = [];
      for (let i = 0; i < 4; i++) { await fp.keyboard.press("Tab"); tabFolge.push(await fp.evaluate(() => { const a = document.activeElement; return a.id || (a.querySelector(".fassung-stufe") || {}).textContent || a.tagName; })); }
      ok("FASSUNG: Tastatur — nach „Vollbild“ kommen die drei Knöpfe der Wahl, dann „Herunterladen“", tabFolge.join(" ") === "240p 180p 144p ab-laden", tabFolge.join(" "));

      /* Wechsel im Stehen: die Stelle bleibt, kein Selbststart. Die neue Fassung liegt hinter einem Tor — so ist
         der Augenblick messbar, in dem der Spieler ihre Länge noch nicht kennt. */
      await fp.evaluate(() => window.__abspielen.springe(20));
      await stehtBei(fp, 20, "probe-fassung");
      await fp.evaluate(() => { document.querySelector("#ab-kapitel-leiste .kapitel-knopf").__marke = 1; });
      const t240 = tor(); hinterTor(f240, t240);
      await waehleAb(fp, "240p");
      const b1 = await wahlAb(fp);
      ok("FASSUNG: Wechsel im Stehen — sofort gilt die neue Fassung: Quelle, gedrückter Knopf, Titel, Adresse, „Herunterladen“",
        b1.quelle === "probe-fassung-240p/abspielen.mp4" && b1.gedrueckt === "true,false,false" && b1.titel === "Probe Fassung groß" && b1.fenster === "Probe Fassung groß · family-projekt.de" && new URLSearchParams(b1.such).get("id") === "probe-fassung-240p" &&
        b1.laden === "index.html?laden=probe-fassung-240p#video-probe-fassung-240p" && b1.ladenText === "⬇ Herunterladen: 240p · " + mbDe(f240.groesse) + " (ganze Datei, geprüft)", JSON.stringify(b1));
      ok("FASSUNG: Wechsel im Stehen — bis die neue Fassung da ist, springt der Regler nicht auf null: er steht an der Stelle (0:20, mit der Länge aus der Liste)",
        b1.rs === 0 && Math.abs(b1.regler - 20) < 0.11 && Math.abs(b1.reglerMax - f240.dauer) < 0.11 && b1.uhr === "0:20 / " + mmssT(f240.dauer) && b1.paused && b1.knopf === "▶ Weiter", JSON.stringify([b1.rs, b1.regler, b1.reglerMax, b1.uhr, b1.paused, b1.knopf]));
      ok("FASSUNG: dieselben Kapitel — die Leiste bleibt stehen, wie sie ist (dieselben Knöpfe), das Kapitel der Stelle bleibt hervorgehoben", b1.kapitel === KAP.length && b1.marke && b1.jetzt === 2 && b1.kapitelDa, JSON.stringify([b1.kapitel, b1.marke, b1.jetzt]));
      ok("FASSUNG: die Meldung nennt die Qualität und die Stelle", b1.meldung === "Qualität 240p (" + mbDe(f240.groesse) + ") — weiter bei 0:20." && b1.meldungArt === "gut", JSON.stringify([b1.meldung, b1.meldungArt]));
      t240.auf();
      const da1 = await stehtBei(fp, 20, "probe-fassung-240p");
      ohneTor(f240);
      await fp.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); await fp.waitForTimeout(300);
      const b2 = await wahlAb(fp);
      ok("FASSUNG: Wechsel im Stehen — die neue Fassung steht an derselben Stelle (20 s), kein Selbststart; es ist wirklich die andere Datei (426 px breit)",
        da1 && Math.abs(b2.t - 20) < 0.05 && b2.paused && b2.breite === 426 && b2.jetzt === 2, JSON.stringify([da1, b2.t, b2.paused, b2.breite, b2.jetzt]));
      ok("FASSUNG: … und die Meldung zur Qualität bleibt stehen, solange das Video nur bereitsteht", b2.meldung === b1.meldung && b2.meldungArt === "gut", JSON.stringify([b2.meldung, b2.meldungArt]));

      /* Wechsel im Lauf: es läuft an der Stelle weiter — nicht vom Anfang. Die kleinste Fassung trägt keine Kapitel. */
      await fp.click("#ab-ton").catch(() => {});
      await fp.click("#ab-spielen");
      await fp.waitForFunction(() => { const v = window.__abspielen.vid; return !v.paused && v.currentTime > 21; }, null, { timeout: 20000 }).catch(() => {});
      const t144b = tor(); hinterTor(f144, t144b);
      const stelle = await fp.evaluate(() => { const v = window.__abspielen.vid; window.__spielt = []; v.addEventListener("playing", () => window.__spielt.push([(v.currentSrc || "").replace(/^.*\/videos\//, ""), v.currentTime])); return v.currentTime; });
      await waehleAb(fp, "144p");
      const b3 = await wahlAb(fp);
      ok("FASSUNG: Wechsel im Lauf — bis der Teil der neuen Fassung geprüft da ist, stehen die Punkte; angehalten ist nichts", stelle > 21 && b3.quelle === "probe-fassung-144p/abspielen.mp4" && b3.warte && b3.paused === false && b3.rs === 0, JSON.stringify([stelle, b3.quelle, b3.warte, b3.paused, b3.rs]));
      t144b.auf();
      const laeuftDort = await fp.waitForFunction((ab) => { const v = window.__abspielen.vid; return !v.paused && !v.seeking && v.readyState >= 3 && v.currentTime > ab + 0.3; }, stelle, { timeout: 30000 }).then(() => true, () => false);
      ohneTor(f144);
      const b4 = await wahlAb(fp), spielt = await fp.evaluate(() => window.__spielt);
      ok("FASSUNG: Wechsel im Lauf — die neue Fassung läuft an derselben Stelle weiter, nicht vom Anfang",
        laeuftDort && b4.breite === 256 && spielt.length > 0 && spielt.every((x) => x[0] === "probe-fassung-144p/abspielen.mp4" && x[1] >= stelle - 0.5), JSON.stringify({ laeuftDort, stelle, breite: b4.breite, spielt }));
      ok("FASSUNG: eine Fassung ohne Kapitel — die Leiste geht, der Regler ist wieder der des Browsers", !b4.kapitelDa && b4.kapitel === 0 && !b4.eigenerRegler && b4.gedrueckt === "false,false,true", JSON.stringify([b4.kapitelDa, b4.kapitel, b4.eigenerRegler, b4.gedrueckt]));
      await waehleAb(fp, "180p");
      const zurueck = await fp.waitForFunction((ab) => { const v = window.__abspielen.vid; return (v.currentSrc || "").indexOf("/videos/probe-fassung/") >= 0 && !v.paused && !v.seeking && v.readyState >= 3 && v.currentTime > ab; }, stelle, { timeout: 30000 }).then(() => true, () => false);
      const b5 = await wahlAb(fp);
      ok("FASSUNG: zurück zu einer Fassung mit Kapiteln — die Leiste steht wieder da, das laufende Kapitel ist hervorgehoben", zurueck && b5.kapitelDa && b5.kapitel === KAP.length && b5.eigenerRegler && b5.jetzt >= 2 && b5.gedrueckt === "false,true,false", JSON.stringify([zurueck, b5.kapitelDa, b5.kapitel, b5.eigenerRegler, b5.jetzt, b5.gedrueckt]));
      /* Die Pfeiltasten der Leiste wechseln nach dem Neubau genau EIN Kapitel weiter (die Zuhörer hängen nur einmal). */
      await fp.evaluate(() => window.__abspielen.vid.pause());
      await fp.focus("#ab-kapitel-leiste .kapitel-knopf:nth-child(2)");
      await fp.keyboard.press("ArrowRight");
      const pfeil = await fp.evaluate(() => [...document.querySelectorAll("#ab-kapitel-leiste .kapitel-knopf")].indexOf(document.activeElement));
      ok("FASSUNG: nach dem Neubau der Leiste wechselt der Pfeil genau ein Kapitel weiter", pfeil === 2, String(pfeil));
      await fp.click("#ab-stopp");
      const b6 = await wahlAb(fp);
      ok("FASSUNG: Stopp nach einem Wechsel — angehalten und am Anfang, die gewählte Fassung bleibt", b6.paused && b6.t === 0 && b6.gedrueckt === "false,true,false" && new URLSearchParams(b6.such).get("id") === "probe-fassung", JSON.stringify([b6.paused, b6.t, b6.gedrueckt, b6.such]));
      /* Am Ende angekommen: ein Wechsel beginnt von vorn. */
      await fp.evaluate(() => { const v = window.__abspielen.vid; v.currentTime = v.duration - 0.4; return v.play().catch(() => {}); });
      const zuEnde = await fp.waitForFunction(() => window.__abspielen.vid.ended, null, { timeout: 20000 }).then(() => true, () => false);
      await waehleAb(fp, "240p");
      const da7 = await stehtBei(fp, 0, "probe-fassung-240p");
      const b7 = await wahlAb(fp);
      ok("FASSUNG: am Ende angekommen beginnt ein Wechsel von vorn, ohne Selbststart", zuEnde && da7 && b7.paused && b7.t === 0 && b7.meldung === "Qualität 240p (" + mbDe(f240.groesse) + ").", JSON.stringify([zuEnde, da7, b7.paused, b7.t, b7.meldung]));

      /* Hell und dunkel, schmal */
      for (const [thema, name] of [["light", "hell"], ["dark", "dunkel"]]) {
        await fp.emulateMedia({ colorScheme: thema });
        await ruheF(fp);
        const k = await kontraste(fp, "#ab-fassung-wahl .fassung-knopf");
        ok(`FASSUNG: ${name} — Stufe und Größe sind im Abspieler auf jedem Knopf gut lesbar, auch auf dem gedrückten (Kontrast ≥ 4,5)`, k.length === 6 && k.every((x) => x >= 4.5), JSON.stringify(k.map((x) => +x.toFixed(1))));
      }
      await fp.emulateMedia({ colorScheme: "light" });
      await fp.setViewportSize({ width: 360, height: 800 });
      await fp.waitForTimeout(50);
      const b8 = await wahlAb(fp), q8 = await querlauf(fp);
      ok("FASSUNG: bei 360 px — im Abspieler ist jeder Knopf der Wahl mindestens 44 px hoch, nichts rollt waagerecht", b8.hoch.every((h) => h >= 44) && q8 <= 0, JSON.stringify([b8.hoch, q8]));
      ok("keine Skriptfehler bei den Fassungen im Abspieler", fFehler.length === 0, fFehler.join(" | "));
      await fp.close();

      /* Eine gemerkte Stelle, die noch aussteht: Stopp vergisst sie auch nach einem Wechsel. Beide Tipps in EINEM Zug —
         dazwischen kann kein Teil ankommen. */
      const fs = await c2.newPage();
      await fs.goto(s2.url + "abspielen.html?id=probe-fassung&t=30", { waitUntil: "load" });
      await stehtBei(fs, 30, "probe-fassung");
      await fs.evaluate(() => { [...document.querySelectorAll("#ab-fassung-wahl .fassung-knopf")].find((b) => b.querySelector(".fassung-stufe").textContent === "144p").click(); document.getElementById("ab-stopp").click(); });
      const da9 = await stehtBei(fs, 0, "probe-fassung-144p");
      await fs.waitForTimeout(300);
      const b9 = await wahlAb(fs);
      ok("FASSUNG: Stopp gleich nach einem Wechsel vergisst die gemerkte Stelle — die neue Fassung bleibt am Anfang stehen", da9 && b9.paused && b9.t < 0.1 && b9.quelle === "probe-fassung-144p/abspielen.mp4", JSON.stringify([da9, b9.paused, b9.t, b9.quelle]));
      /* Sprungadresse mit einer Fassung: Kennung und Kapitel gelten wie bei jedem Video. */
      await fs.goto(s2.url + "abspielen.html?id=probe-fassung-240p&kapitel=texterkennung", { waitUntil: "load" });
      const da10 = await stehtBei(fs, 26, "probe-fassung-240p");
      const b10 = await wahlAb(fs);
      ok("FASSUNG: Sprungadresse auf eine Fassung — ?id=<fassung>&kapitel= zeigt sie, gedrückt und an der Stelle", da10 && b10.gedrueckt === "true,false,false" && b10.jetzt === 3 && b10.paused && b10.titel === "Probe Fassung groß", JSON.stringify([da10, b10.gedrueckt, b10.jetzt, b10.paused, b10.titel]));
      /* Ohne Fassungen: wie zuvor. */
      await fs.goto(s2.url + "abspielen.html?id=probe-b", { waitUntil: "load" });
      await fs.waitForFunction(() => !document.getElementById("spieler").hidden, null, { timeout: 20000 }).catch(() => {});
      const b11 = await wahlAb(fs);
      ok("FASSUNG: ein Video ohne Fassungen — keine Wahl, „Herunterladen“ heißt wie zuvor", !b11.sichtbar && b11.stufen === "" && b11.ladenText === "⬇ Herunterladen (ganze Datei, geprüft)", JSON.stringify([b11.sichtbar, b11.stufen, b11.ladenText]));
      /* Eine ältere abspielen.html ohne die Wahl trifft auf das neue Skript. */
      const neuHtmlF = readFileSync(join(kopie, "abspielen.html"), "utf8");
      const altHtmlF = neuHtmlF.replace(/<section class="fassungen"[\s\S]*?<\/section>\s*/, "");
      ok("FASSUNG: Vorbedingung — die ältere Seite trägt die Wahl nicht", !/ab-fassung/.test(altHtmlF) && altHtmlF !== neuHtmlF);
      writeFileSync(join(kopie, "abspielen-alt2.html"), altHtmlF);
      const sFehler = []; fs.on("pageerror", (e) => sFehler.push(String(e)));
      await fs.goto(s2.url + "abspielen-alt2.html?id=probe-fassung&t=12", { waitUntil: "load" });
      const da12 = await stehtBei(fs, 12, "probe-fassung");
      await fs.click("#ab-spielen").catch(() => {});
      const spielt12 = await fs.waitForFunction(() => window.__abspielen.vid.currentTime > 12.3, null, { timeout: 20000 }).then(() => true, () => false);
      ok("FASSUNG: eine ältere Seite ohne die Wahl läuft mit dem neuen Skript weiter (Stelle vorgewählt, ▶ spielt, kein Skriptfehler)", da12 && spielt12 && sFehler.length === 0, JSON.stringify({ da12, spielt12, sFehler }));

      /* Eine Liste, die von Hand verdorben ist (zwei Fassungen mit derselben Stufe): ganz oder gar nicht — jeder Eintrag steht für sich. */
      const heil = readFileSync(join(kopie, "videos.json"), "utf8");
      { const j = JSON.parse(heil); j.videos.find((v) => v.id === "probe-fassung-144p").stufe = "240p"; writeFileSync(join(kopie, "videos.json"), JSON.stringify(j, null, 2) + "\n"); }
      const lv = await oeffne(c2, s2.url);
      const v1 = await lv.evaluate(() => ({ karten: [...document.querySelectorAll("article.video")].filter((a) => /^probe-fassung/.test(a.getAttribute("data-id"))).map((a) => a.getAttribute("data-id") + ":" + a.querySelectorAll(".fassung-knopf").length).sort().join(" "),
        alle: document.querySelectorAll("article.video").length,
        titel: [...document.querySelectorAll("article.video")].filter((a) => /^probe-fassung/.test(a.getAttribute("data-id"))).map((a) => a.querySelector('[data-feld="titel"]').textContent).sort().join(" | ") }));
      ok("FASSUNG: eine verdorbene Familie (zwei gleiche Stufen) — auf der Listenseite steht jeder Eintrag für sich, ohne Wahl", v1.karten === "probe-fassung-144p:0 probe-fassung-240p:0 probe-fassung:0" && v1.alle === kartenSoll2 + 2, JSON.stringify(v1));
      await lv.close();
      await fs.goto(s2.url + "abspielen.html?id=probe-fassung-240p", { waitUntil: "load" });
      const da13 = await stehtBei(fs, 0, "probe-fassung-240p");
      const b13 = await wahlAb(fs);
      ok("FASSUNG: eine verdorbene Familie — im Abspieler keine Wahl, das Video läuft trotzdem", da13 && !b13.sichtbar && b13.stufen === "" && b13.d > 59, JSON.stringify([da13, b13.sichtbar, b13.stufen, b13.d]));
      ok("FASSUNG: ohne Wahl steht der Titel, wie er in der Liste steht — mit der Auflösung (Karte und Abspieler)", v1.titel === "Probe Fassung groß · 240p | Probe Fassung klein 144p | Probe Fassung mittel (Test, 180p)" && b13.titel === "Probe Fassung groß · 240p", JSON.stringify([v1.titel, b13.titel]));
      /* Ein unvollständiger Eintrag (die Größe fehlt): die Listenseite zeigt ihn gar nicht, im Abspieler steht er nicht in der Wahl. */
      { const j = JSON.parse(heil); delete j.videos.find((v) => v.id === "probe-fassung-144p").groesse; writeFileSync(join(kopie, "videos.json"), JSON.stringify(j, null, 2) + "\n"); }
      await fs.goto(s2.url + "abspielen.html?id=probe-fassung", { waitUntil: "load" });
      const da14 = await stehtBei(fs, 0, "probe-fassung");
      const b14 = await wahlAb(fs);
      ok("FASSUNG: ein unvollständiger Eintrag (ohne Größe) steht im Abspieler nicht in der Wahl — die übrigen zwei Fassungen schon", da14 && b14.sichtbar && b14.stufen === "240p 180p" && b14.gedrueckt === "false,true", JSON.stringify([da14, b14.sichtbar, b14.stufen, b14.groessen, b14.gedrueckt]));
      writeFileSync(join(kopie, "videos.json"), heil);
      await fs.close();
    }

    kopf("2n · Abschnitt-Modus: ein Kapitel für sich (…&kapitel=<kennung>&abschnitt=1)");
    {
      /* Das Kapitel „scannen“ reicht von 10 s bis 1,4 s vor das nächste (18 s): 16,6 s. So weit vorher hält der
         Abspieler (ABSCHNITT_VORHALT), weil der Übergang zum nächsten Bild in den Filmen bis 1,3 s vor dem
         eingetragenen Beginn anfängt. Bleiben 0,1 s Spiel für den Halt selbst — mehr lässt die Probe nicht zu. */
      const BIS = 16.6, SPIEL = 0.1;
      const abLage = (seite) => seite.evaluate(() => {
        const v = window.__abspielen.vid, z = document.getElementById("ab-zeit"), l = document.getElementById("ab-abschnitt"), m = document.getElementById("ab-meldung"),
          h1 = document.getElementById("ab-titel"), film = document.getElementById("ab-film"), kn = [...document.querySelectorAll("#ab-kapitel-leiste .kapitel-knopf")];
        const da = (e) => !!e && !e.hidden && e.getClientRects().length > 0;
        return { modus: document.documentElement.hasAttribute("data-abschnitt"), t: v.currentTime, paused: v.paused, ended: v.ended, vol: v.volume, d: v.duration, quelle: v.currentSrc || "",
          min: Number(z.min), max: Number(z.max), wert: Number(z.value), uhr: document.getElementById("ab-uhr").textContent,
          h1: h1.textContent, h1Kinder: h1.children.length, film: da(film) ? film.textContent : null, fenster: document.title,
          leiste: da(l), ende: !!l && l.hasAttribute("data-ende"),
          knoepfe: l ? [...l.querySelectorAll("button")].filter(da).map((b) => b.id.replace("ab-", "") + (b.hasAttribute("data-haupt") ? "*" : "")).join(" ") : "",
          weiterTitel: (document.getElementById("ab-weiter-titel") || {}).textContent || "", bilder: document.querySelectorAll("#ab-abschnitt img, #ab-titel img, #ab-film img").length,
          knopf: document.getElementById("ab-spielen").textContent, meldung: m.textContent, art: m.getAttribute("data-art") || "",
          such: location.search, jetzt: kn.findIndex((b) => b.getAttribute("aria-current") === "true"),
          marken: da(document.getElementById("ab-marken")), stopp: da(document.getElementById("ab-stopp")), zurueck: da(document.getElementById("ab-zurueck")),
          reihe: [...document.getElementById("spieler").children].map((e) => e.id || e.className).join(" > "),
          fokus: document.activeElement ? document.activeElement.id : "", preload: v.preload, kx: window.__kx };
      });
      /* Die Stelle steht: Länge bekannt, kein Sprung unterwegs, Bild da (rs 2) — oder nur die Länge (rs 1). */
      const bereitBei = (seite, soll, rs) => seite.waitForFunction(([t, r]) => { const v = window.__abspielen && window.__abspielen.vid;
        return v && isFinite(v.duration) && v.duration > 0 && !v.seeking && v.readyState >= r && Math.abs(v.currentTime - t) < 0.05; }, [soll, rs || 2], { timeout: 30000 }).then(() => true, () => false);
      const laeuftIn = (seite, von, bis) => seite.waitForFunction(([a, b]) => { const v = window.__abspielen.vid; return !v.paused && !v.seeking && v.currentTime >= a && v.currentTime < b; }, [von, bis], { timeout: 20000 }).then(() => true, () => false);
      const amEnde = (seite) => seite.waitForFunction(() => { const l = document.getElementById("ab-abschnitt"); return !!l && l.hasAttribute("data-ende") && window.__abspielen.vid.paused; }, null, { timeout: 15000 }).then(() => true, () => false);
      /* Bild für Bild mitgeschrieben, solange es läuft: die höchste und die tiefste Stelle, die leiseste Lautstärke. */
      const schreiber = (seite) => seite.evaluate(() => { const v = window.__abspielen.vid; window.__ab = { max: 0, min: Infinity, vol: 1 };
        const f = () => { const a = window.__ab; if (!a) return; if (!v.paused && !v.seeking) { a.max = Math.max(a.max, v.currentTime); a.min = Math.min(a.min, v.currentTime); a.vol = Math.min(a.vol, v.volume); } requestAnimationFrame(f); };
        requestAnimationFrame(f); });
      const gemessen = (seite) => seite.evaluate(() => { const a = window.__ab; window.__ab = null; return a; });
      const meldet = (seite, muster) => seite.waitForFunction((m) => new RegExp(m).test(document.getElementById("ab-meldung").textContent), muster, { timeout: 15000 }).then(() => true, () => false);

      const ap = await c2.newPage();
      const aFehler = []; ap.on("pageerror", (e) => aFehler.push(String(e)));
      await ap.goto(s2.url + "abspielen.html?id=probe-kapitel&kapitel=scannen&abschnitt=1", { waitUntil: "load" });
      const da1 = await bereitBei(ap, 10);
      await ap.evaluate(() => window.__abspielen.handMs(0));
      await meldet(ap, "Kapitel");
      const a1 = await abLage(ap);
      ok("ABSCHNITT: die Adresse …&kapitel=scannen&abschnitt=1 zeigt das Kapitel vorgewählt an seinem Anfang — kein Selbststart, auch kein versuchter (den verweigert der Browser mit einer Fehlermeldung)",
        da1 && a1.modus && a1.paused && Math.abs(a1.t - 10) < 0.05 && a1.art !== "fehler", JSON.stringify({ da1, modus: a1.modus, paused: a1.paused, t: a1.t, art: a1.art, meldung: a1.meldung }));
      ok("ABSCHNITT: oben steht der Titel des Kapitels, klein darüber der Titel des Videos; der Fenstertitel nennt beide", a1.h1 === "Scannen" && a1.film === "Probe Kapitel" && a1.fenster === "Scannen · Probe Kapitel · family-projekt.de", JSON.stringify([a1.h1, a1.film, a1.fenster]));
      ok("ABSCHNITT: der Regler reicht nur über das Kapitel (10 s bis 1,4 s vor dem nächsten), die Uhr zählt im Kapitel, die Marken treten zurück",
        a1.min === 10 && Math.abs(a1.max - BIS) < 0.001 && a1.wert === 10 && a1.uhr === "0:00 / 0:06" && !a1.marken, JSON.stringify([a1.min, a1.max, a1.wert, a1.uhr, a1.marken]));
      ok("ABSCHNITT: drei Knöpfe — Nochmal, Weiter, Ganzes Video; Stopp und ±10 s treten zurück", a1.leiste && a1.knoepfe === "nochmal weiter* ganz" && !a1.stopp && !a1.zurueck && !a1.ende, JSON.stringify([a1.leiste, a1.knoepfe, a1.stopp, a1.zurueck, a1.ende]));
      ok("ABSCHNITT: auf „Weiter“ steht der Name des nächsten Kapitels — als Text, sein Skript lief nicht", a1.weiterTitel === KAP[2].titel && a1.bilder === 0 && a1.kx === undefined, JSON.stringify([a1.weiterTitel, a1.bilder, a1.kx]));
      ok("ABSCHNITT: die Meldung nennt das Kapitel, die Adresse bleibt, wie sie kam", a1.meldung === "Bereit: Kapitel „Scannen“." && a1.such === "?id=probe-kapitel&kapitel=scannen&abschnitt=1", JSON.stringify([a1.meldung, a1.such]));
      const bau = await ap.evaluate(() => { const l = document.getElementById("ab-abschnitt"), o = (id) => Math.round(document.getElementById(id).getBoundingClientRect().top);
        return { rolle: l.getAttribute("role"), name: l.getAttribute("aria-label"), art: [...l.querySelectorAll("button")].map((b) => b.tagName + "/" + b.type).join(" "),
          /* offsetHeight: die Höhe im Layout. Beim Einblenden ist .spieler kurz auf 99 % verkleinert, das Rechteck wäre dann zu niedrig. */
          hoch: [...l.querySelectorAll("button")].map((b) => b.offsetHeight), oben: [o("ab-video"), o("ab-zeit"), o("ab-spielen"), o("ab-abschnitt"), o("ab-kapitel")] }; });
      ok("ABSCHNITT: die drei Knöpfe sind eine benannte Gruppe („Dieses Kapitel“), echte Knöpfe, mindestens 44 px hoch",
        bau.rolle === "group" && bau.name === "Dieses Kapitel" && bau.art === "BUTTON/button BUTTON/button BUTTON/button" && bau.hoch.every((h) => h >= 44), JSON.stringify(bau));
      ok("ABSCHNITT: Reihenfolge im Bild wie in der Seite — Video, Regler, Bedienung, die drei Knöpfe, darunter die Leiste aller Kapitel",
        bau.oben.every((y, i) => i === 0 || y > bau.oben[i - 1]) && /knoepfe > ab-abschnitt > ab-kapitel/.test(a1.reihe), JSON.stringify([bau.oben, a1.reihe]));

      /* ── bis zum Ende des Kapitels ── */
      await ap.evaluate((s) => window.__abspielen.springe(s), BIS - 1.6);
      await bereitBei(ap, BIS - 1.6);
      await schreiber(ap);
      await ap.click("#ab-spielen");
      const e1 = await amEnde(ap), m1 = await gemessen(ap), a2 = await abLage(ap);
      ok("ABSCHNITT: ▶ spielt das Kapitel und hält an seinem Ende — 1,4 s vor dem nächsten, dessen Bild blitzt nicht auf",
        e1 && a2.paused && !a2.ended && a2.t >= BIS - 0.05 && Math.max(a2.t, m1.max) <= BIS + SPIEL && m1.min >= 10 - 0.05, JSON.stringify({ e1, steht: a2.t, hoechste: m1.max, tiefste: m1.min }));
      ok("ABSCHNITT: die letzten Zehntelsekunden klingt der Ton aus; nach dem Halt steht die Lautstärke wieder voll da", m1.vol < 0.6 && a2.vol === 1, JSON.stringify({ leiseste: m1.vol, danach: a2.vol }));
      ok("ABSCHNITT: am Ende heißt der große Knopf „↺ Nochmal“, die drei Knöpfe sind hervorgehoben, die Meldung sagt es",
        a2.knopf === "↺ Nochmal" && a2.ende && a2.knoepfe === "nochmal weiter* ganz" && a2.meldung === "Ende des Kapitels „Scannen“." && a2.uhr === "0:06 / 0:06" && Math.abs(a2.wert - BIS) < 0.11, JSON.stringify([a2.knopf, a2.ende, a2.knoepfe, a2.meldung, a2.uhr, a2.wert]));
      await ap.click("#ab-spielen");
      const n1 = await laeuftIn(ap, 10, 12), a3 = await abLage(ap);
      ok("ABSCHNITT: ▶ am Ende spielt dasselbe Kapitel noch einmal von seinem Anfang", n1 && a3.modus && !a3.ende && a3.knopf === "⏸ Pause", JSON.stringify({ n1, t: a3.t, ende: a3.ende, knopf: a3.knopf }));
      await ap.evaluate((s) => window.__abspielen.springe(s), BIS - 0.8);
      const e2 = await amEnde(ap);
      await ap.click("#ab-nochmal");
      const n2 = await laeuftIn(ap, 10, 12);
      ok("ABSCHNITT: „Nochmal“ tut dasselbe", e2 && n2, JSON.stringify({ e2, n2 }));
      await ap.evaluate((s) => window.__abspielen.springe(s), BIS - 0.8);
      const e3 = await amEnde(ap);
      await ap.click("#ab-weiter");
      const w1 = await laeuftIn(ap, 18, 20), a4 = await abLage(ap);
      ok("ABSCHNITT: „Weiter“ zeigt das nächste Kapitel wieder als Abschnitt und spielt es von seinem Anfang",
        e3 && w1 && a4.modus && a4.min === 18 && Math.abs(a4.max - 24.6) < 0.001 && a4.such === "?id=probe-kapitel&kapitel=markup&abschnitt=1" && a4.jetzt === 2 && a4.weiterTitel === "Texterkennung",
        JSON.stringify({ e3, w1, modus: a4.modus, min: a4.min, max: a4.max, such: a4.such, jetzt: a4.jetzt, weiter: a4.weiterTitel }));
      ok("ABSCHNITT: ein Kapiteltitel mit Markup steht als Text in der Überschrift, sein Skript lief nicht", a4.h1 === KAP[2].titel && a4.h1Kinder === 0 && a4.bilder === 0 && a4.kx === undefined, JSON.stringify([a4.h1, a4.h1Kinder, a4.bilder, a4.kx]));

      /* ── ein anderes Kapitel antippen, den Regler ziehen, die Stelle von außen verschieben ── */
      await ap.evaluate(() => document.querySelectorAll("#ab-kapitel-leiste .kapitel-knopf")[5].click());
      const k1 = await laeuftIn(ap, 42, 44), a5 = await abLage(ap);
      ok("ABSCHNITT: ein Tipp auf ein anderes Kapitel zeigt DIESES als Abschnitt — der Modus bleibt",
        k1 && a5.modus && a5.min === 42 && Math.abs(a5.max - 48.6) < 0.001 && a5.h1 === "Zusammenfügen" && a5.such === "?id=probe-kapitel&kapitel=zusammenfuegen&abschnitt=1", JSON.stringify({ k1, modus: a5.modus, min: a5.min, max: a5.max, h1: a5.h1, such: a5.such }));
      const kl = await ap.evaluate(() => { const a = window.__abspielen, v = a.vid; a.springe(5); const vorn = v.currentTime; a.springe(999); const hinten = v.currentTime; a.springe(44); return { vorn, hinten }; });
      ok("ABSCHNITT: jeder Sprung bleibt im Kapitel (vor den Anfang → Anfang, hinter das Ende → Ende)", kl.vorn === 42 && Math.abs(kl.hinten - 48.6) < 0.001, JSON.stringify(kl));
      await ap.evaluate(() => window.__abspielen.vid.pause());
      await ap.focus("#ab-zeit");
      await ap.keyboard.press("End");
      const zEnde = await amEnde(ap), a6 = await abLage(ap);
      await ap.keyboard.press("Home");
      const zAnfang = await bereitBei(ap, 42), a7 = await abLage(ap);
      ok("ABSCHNITT: der Regler lässt sich nicht aus dem Kapitel ziehen — „Ende“ und „Pos1“ am Regler führen an das Ende und an den Anfang des Kapitels",
        zEnde && Math.abs(a6.t - 48.6) < 0.06 && a6.knopf === "↺ Nochmal" && zAnfang && a7.t === 42 && !a7.ende && a7.knopf === "▶ Abspielen", JSON.stringify({ zEnde, ende: a6.t, knopf: a6.knopf, zAnfang, anfang: a7.t, endeDanach: a7.ende, knopfDanach: a7.knopf }));
      await ap.click("#ab-spielen");
      await laeuftIn(ap, 42, 46);
      await ap.evaluate(() => { const v = window.__abspielen.vid; window.__sk = []; v.addEventListener("seeking", () => window.__sk.push(Math.round(v.currentTime * 10) / 10)); v.currentTime = 2; });
      const f1 = await ap.waitForFunction(() => window.__sk.length >= 2 && !window.__abspielen.vid.seeking, null, { timeout: 20000 }).then(() => true, () => false);
      const sk1 = await ap.evaluate(() => window.__sk.slice());
      ok("ABSCHNITT: verschiebt etwas anderes die Stelle vor das Kapitel, geht es an seinen Anfang zurück", f1 && sk1[0] === 2 && sk1[1] === 42, JSON.stringify({ f1, spruenge: sk1 }));
      await laeuftIn(ap, 42, 46);
      await ap.evaluate(() => { window.__abspielen.vid.currentTime = 55; });
      const f2 = await amEnde(ap), a8 = await abLage(ap);
      ok("ABSCHNITT: … und hinter das Kapitel: es hält, und die Stelle steht an seinem Ende", f2 && a8.paused && Math.abs(a8.t - 48.6) < 0.06 && a8.vol === 1, JSON.stringify({ f2, t: a8.t, paused: a8.paused, vol: a8.vol }));

      /* ── „Ganzes Video“ ── */
      await ap.click("#ab-ganz");
      const g1 = await ap.waitForFunction(() => { const v = window.__abspielen.vid; return !v.paused && v.currentTime > 50.4; }, null, { timeout: 20000 }).then(() => true, () => false);
      const a9 = await abLage(ap);
      ok("ABSCHNITT: „Ganzes Video“ schaltet den Modus aus und spielt ab hier weiter — über das Ende des Kapitels hinaus, ins nächste", g1 && !a9.modus && !a9.leiste && !a9.paused, JSON.stringify({ g1, modus: a9.modus, leiste: a9.leiste, t: a9.t }));
      ok("ABSCHNITT: danach ist die Seite die gewohnte — Titel des Videos, Regler über die ganze Länge mit Marken, Stopp und ±10 s, die Kapitel wieder über der Bedienung, die Adresse ohne abschnitt",
        a9.h1 === "Probe Kapitel" && a9.film === null && a9.fenster === "Probe Kapitel · family-projekt.de" && a9.min === 0 && a9.max > 59 && a9.marken && a9.stopp && a9.zurueck &&
        /ab-kapitel > knoepfe > ab-abschnitt/.test(a9.reihe) && a9.such === "?id=probe-kapitel&kapitel=zusammenfuegen" && a9.fokus === "ab-spielen", JSON.stringify([a9.h1, a9.film, a9.fenster, a9.min, a9.max, a9.marken, a9.stopp, a9.reihe, a9.such, a9.fokus]));
      await ap.evaluate(() => document.querySelectorAll("#ab-kapitel-leiste .kapitel-knopf")[1].click());
      const g2 = await laeuftIn(ap, 10, 12);
      await ap.evaluate((s) => window.__abspielen.springe(s), BIS - 0.6);
      const g3 = await ap.waitForFunction(() => { const v = window.__abspielen.vid; return !v.paused && v.currentTime > 18.3; }, null, { timeout: 20000 }).then(() => true, () => false);
      const a10 = await abLage(ap);
      ok("ABSCHNITT: ist der Modus aus, springt ein Tipp auf ein Kapitel wie immer — und es hält am Kapitelende NICHT", g2 && g3 && !a10.modus && a10.such === "?id=probe-kapitel&kapitel=scannen", JSON.stringify({ g2, g3, modus: a10.modus, such: a10.such, t: a10.t }));

      /* ── das letzte Kapitel: das Ende ist das Ende des Films ── */
      await ap.goto(s2.url + "abspielen.html?id=probe-kapitel&kapitel=beides&abschnitt=1", { waitUntil: "load" });
      await bereitBei(ap, 50);
      await ap.focus("#ab-weiter");
      await ap.keyboard.press("Enter");
      const w2 = await laeuftIn(ap, 56, 58.5), b0 = await abLage(ap);
      ok("ABSCHNITT: führt „Weiter“ ins letzte Kapitel, geht der Fokus auf „Nochmal“ — der Knopf „Weiter“ ist dann weg", w2 && b0.modus && b0.knoepfe === "nochmal* ganz" && b0.fokus === "ab-nochmal" && b0.such === "?id=probe-kapitel&kapitel=einstellungen&abschnitt=1",
        JSON.stringify({ w2, modus: b0.modus, knoepfe: b0.knoepfe, fokus: b0.fokus, such: b0.such }));
      await ap.goto(s2.url + "abspielen.html?id=probe-kapitel&kapitel=einstellungen&abschnitt=1", { waitUntil: "load" });
      const da2 = await bereitBei(ap, 56), b1 = await abLage(ap);
      ok("ABSCHNITT: das letzte Kapitel reicht bis zum Ende des Films; „Weiter“ fehlt, „Nochmal“ ist der nächste Schritt", da2 && b1.modus && b1.min === 56 && Math.abs(b1.max - b1.d) < 0.001 && b1.knoepfe === "nochmal* ganz", JSON.stringify({ da2, min: b1.min, max: b1.max, d: b1.d, knoepfe: b1.knoepfe }));
      await ap.evaluate(() => window.__abspielen.springe(58.8));
      await ap.click("#ab-spielen");
      const e4 = await ap.waitForFunction(() => window.__abspielen.vid.ended && document.getElementById("ab-abschnitt").hasAttribute("data-ende"), null, { timeout: 30000 }).then(() => true, () => false);
      await meldet(ap, "Ende des Kapitels");
      const b2 = await abLage(ap);
      ok("ABSCHNITT: am Ende des Films steht das letzte Kapitel an seinem Ende (↺ Nochmal, die Meldung sagt es)", e4 && b2.knopf === "↺ Nochmal" && b2.meldung === "Ende des Kapitels „Einstellungen“.", JSON.stringify({ e4, knopf: b2.knopf, meldung: b2.meldung }));
      await ap.click("#ab-spielen");
      const n3 = await laeuftIn(ap, 56, 58.5);
      ok("ABSCHNITT: … und ▶ spielt das letzte Kapitel noch einmal von seinem Anfang, nicht den Film von vorn", n3, String(n3));
      await ap.evaluate(() => window.__abspielen.springe(59.4));
      const e5 = await ap.waitForFunction(() => window.__abspielen.vid.ended, null, { timeout: 30000 }).then(() => true, () => false);
      await ap.click("#ab-ganz");
      const g4 = await laeuftIn(ap, 0, 4), b3 = await abLage(ap);
      ok("ABSCHNITT: „Ganzes Video“ am Ende des Films beginnt das Video von vorn", e5 && g4 && !b3.modus, JSON.stringify({ e5, g4, modus: b3.modus, t: b3.t }));

      /* ── die andere Richtung: wann der Modus NICHT gilt ── */
      for (const [name, such, soll] of [
        ["ein Kapitel, das es nicht gibt", "?id=probe-kapitel&kapitel=gibt-es-nicht&abschnitt=1", 0],
        ["abschnitt=1 ohne Kapitel", "?id=probe-kapitel&abschnitt=1", 0],
        ["abschnitt=ja statt abschnitt=1", "?id=probe-kapitel&kapitel=scannen&abschnitt=ja", 10]
      ]) {
        await ap.goto(s2.url + "abspielen.html" + such, { waitUntil: "load" });
        const da = await bereitBei(ap, soll, 1);
        await ap.waitForFunction(() => !/abschnitt/.test(location.search), null, { timeout: 10000 }).catch(() => {});
        const x = await abLage(ap);
        ok(`ABSCHNITT: ${name} — das ganze Video wie immer, ohne Fehlermeldung; die Adresse nennt den Modus nicht mehr`,
          da && !x.modus && !x.leiste && x.film === null && x.h1 === "Probe Kapitel" && x.min === 0 && x.paused && x.art !== "fehler" && x.art !== "warn" && !/abschnitt/.test(x.such) && aFehler.length === 0,
          JSON.stringify({ da, modus: x.modus, leiste: x.leiste, h1: x.h1, min: x.min, t: x.t, art: x.art, meldung: x.meldung, such: x.such, aFehler }));
      }
      await ap.goto(s2.url + "abspielen.html?id=probe-kapitel&kapitel=scannen", { waitUntil: "load" });
      const da3 = await bereitBei(ap, 10);
      await meldet(ap, "Bereit bei");
      const o1 = await abLage(ap);
      ok("ABSCHNITT: ohne abschnitt=1 bleibt die Sprungadresse, was sie war — vorgewählt am Kapitel, das ganze Video, keine drei Knöpfe",
        da3 && !o1.modus && !o1.leiste && o1.film === null && o1.h1 === "Probe Kapitel" && o1.min === 0 && o1.marken && o1.stopp && o1.such === "?id=probe-kapitel&kapitel=scannen" && o1.meldung === "Bereit bei „Scannen“ (0:10).",
        JSON.stringify({ da3, modus: o1.modus, leiste: o1.leiste, h1: o1.h1, min: o1.min, marken: o1.marken, such: o1.such, meldung: o1.meldung }));

      /* ── nur laden, was das Kapitel braucht: vor dem Tipp holt der Browser nicht von sich aus auf Vorrat ── */
      const weit = (seite) => seite.evaluate(() => { const v = window.__abspielen.vid, b = v.buffered; let w = 0; for (let i = 0; i < b.length; i++) w = Math.max(w, b.end(i)); return { preload: v.preload, weit: w }; });
      const ohneWeit = await ap.waitForFunction(() => { const b = window.__abspielen.vid.buffered; return b.length > 0 && b.end(b.length - 1) > 50; }, null, { timeout: 30000 }).then(() => true, () => false);
      const ow = await weit(ap);
      ok("ABSCHNITT: Vorbedingung — ohne den Modus lädt der Browser das kleine Testvideo von sich aus weit vor (über 50 s)", ohneWeit && ow.preload !== "metadata", JSON.stringify(ow));
      await ap.goto(s2.url + "abspielen.html?id=probe-kapitel-b&kapitel=scannen&abschnitt=1", { waitUntil: "load" });
      const da4 = await bereitBei(ap, 10);
      await ap.waitForTimeout(2500);
      const mw = await weit(ap);
      ok("ABSCHNITT: im Modus lädt vor dem Tipp nur, was das Kapitel braucht (preload=metadata) — der ferne Teil des Videos bleibt ungeladen", da4 && mw.preload === "metadata" && mw.weit > 10 && mw.weit < 40, JSON.stringify(mw));

      /* ── schmal (360 × 640), mit einem langen Titel des Videos: nichts läuft quer, das Video steht ohne Rollen da ── */
      const heilA = readFileSync(join(kopie, "videos.json"), "utf8");
      { const j = JSON.parse(heilA); j.videos.find((v) => v.id === "probe-kapitel-b").titel = "Ein sehr langer Titel des Videos, der in keine Zeile eines schmalen Fensters passt (Probe)"; writeFileSync(join(kopie, "videos.json"), JSON.stringify(j, null, 2) + "\n"); }
      await ap.setViewportSize({ width: 360, height: 640 });
      await ap.goto(s2.url + "abspielen.html?id=probe-kapitel-b&kapitel=scannen&abschnitt=1", { waitUntil: "load" });
      const da5 = await bereitBei(ap, 10);
      await ap.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || (a.effect && a.effect.getTiming().iterations === Infinity)), null, { timeout: 15000 }).catch(() => {});
      const schmal = () => ap.evaluate(() => { const r = (e) => e.getBoundingClientRect(), v = r(document.getElementById("ab-video")), l = document.getElementById("ab-abschnitt"), f = document.getElementById("ab-film");
        const drei = [...l.querySelectorAll("button")].filter((b) => !b.hidden), bed = ["ab-spielen", "ab-ton", "ab-voll"].map((id) => document.getElementById(id));
        return { quer: document.documentElement.scrollWidth - document.documentElement.clientWidth, rollt: window.scrollY, fenster: innerHeight, videoOben: Math.round(v.top), videoUnten: Math.round(v.bottom),
          dreiUnten: Math.round(r(l).bottom), dreiOben: drei.map((b) => Math.round(r(b).top)), dreiHoch: drei.map((b) => Math.round(r(b).height)), dreiBreit: drei.map((b) => Math.round(r(b).width)),
          passt: drei.concat(bed).map((b) => b.scrollWidth <= b.clientWidth + 1), filmZeilen: Math.round(r(f).height / parseFloat(getComputedStyle(f).lineHeight)), filmGekuerzt: f.scrollWidth > f.clientWidth, filmBreit: Math.round(r(f).width) }; });
      const s1 = await schmal();
      ok("ABSCHNITT: 360 px — nichts läuft quer über, auch mit einem langen Titel des Videos (er steht in EINER Zeile und ist gekürzt)", da5 && s1.quer <= 0 && s1.filmZeilen === 1 && s1.filmGekuerzt && s1.filmBreit <= 360, JSON.stringify(s1));
      ok("ABSCHNITT: 360 × 640 — das Video und die drei Knöpfe stehen ohne Rollen im Fenster", s1.rollt === 0 && s1.videoOben >= 0 && s1.videoUnten <= s1.fenster && s1.dreiUnten <= s1.fenster, JSON.stringify(s1));
      ok("ABSCHNITT: 360 px — die drei Knöpfe stehen in einer Zeile, jeder mindestens 44 px hoch und 88 px breit, kein Text ist abgeschnitten",
        s1.dreiOben.length === 3 && s1.dreiOben.every((y) => Math.abs(y - s1.dreiOben[0]) <= 1) && s1.dreiHoch.every((h) => h >= 44) && s1.dreiBreit.every((w) => w >= 88) && s1.passt.every(Boolean), JSON.stringify(s1));
      /* hell und dunkel: die Schrift auf den drei Knöpfen ist lesbar — auch am Ende, wenn sie hervorgehoben sind */
      await ap.evaluate((s) => window.__abspielen.springe(s), BIS - 0.7);
      await ap.click("#ab-spielen");
      const e6 = await amEnde(ap);
      for (const [thema, name] of [["light", "hell"], ["dark", "dunkel"]]) {
        await ap.emulateMedia({ colorScheme: thema });
        await ap.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || (a.effect && a.effect.getTiming().iterations === Infinity)), null, { timeout: 15000 }).catch(() => {});
        const kt = await ap.evaluate(() => {
          const zahl = (c) => { const m = c.match(/-?\d*\.?\d+(e-?\d+)?/g).map(Number), a = m[3] === undefined ? 1 : m[3]; return /^color\(/.test(c) ? [m[0] * 255, m[1] * 255, m[2] * 255, a] : [m[0], m[1], m[2], a]; };
          const hell = (c) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
          const ueber = (v, h) => [0, 1, 2].map((i) => v[i] * v[3] + h[i] * (1 - v[3]));
          const kontrast = (a, b) => { const x = hell(a), y = hell(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
          const seite = zahl(getComputedStyle(document.body).backgroundColor), out = [];
          for (const b of document.querySelectorAll("#ab-abschnitt .abschnitt-knopf")) {
            if (b.hidden) continue;
            const grund = ueber(zahl(getComputedStyle(b).backgroundColor), seite);
            out.push(kontrast(zahl(getComputedStyle(b).color), grund));
            const klein = b.querySelector(".abschnitt-naechstes");
            if (klein && klein.textContent) out.push(kontrast(zahl(getComputedStyle(klein).color), grund));
          }
          return out;
        });
        ok(`ABSCHNITT: ${name} — die Schrift auf den drei Knöpfen ist gut lesbar, auch hervorgehoben am Ende des Kapitels (Kontrast ≥ 4,5)`, e6 && kt.length === 4 && kt.every((k) => k >= 4.5), JSON.stringify(kt.map((k) => Math.round(k * 10) / 10)));
      }
      await ap.emulateMedia({ colorScheme: "light" });
      const s2e = await schmal();
      ok("ABSCHNITT: 360 × 640 — auch am Ende des Kapitels stehen Video und die drei Knöpfe ohne Rollen da, nichts läuft quer", s2e.quer <= 0 && s2e.videoOben >= 0 && s2e.dreiUnten <= s2e.fenster && s2e.passt.every(Boolean), JSON.stringify(s2e));
      writeFileSync(join(kopie, "videos.json"), heilA);
      await ap.setViewportSize({ width: 1280, height: 900 });

      /* ── Wechsel der Qualität: Kapitel und Modus bleiben ── */
      const waehle = (seite, stufe) => seite.evaluate((st) => { [...document.querySelectorAll("#ab-fassung-wahl .fassung-knopf")].find((b) => b.querySelector(".fassung-stufe").textContent === st).click(); }, stufe);
      const stehtIn = (seite, soll, id) => seite.waitForFunction(([t, kennung]) => { const v = window.__abspielen && window.__abspielen.vid;
        return v && (v.currentSrc || "").indexOf("/videos/" + kennung + "/") >= 0 && isFinite(v.duration) && v.duration > 0 && !v.seeking && v.readyState >= 2 && Math.abs(v.currentTime - t) < 0.05; }, [soll, id], { timeout: 30000 }).then(() => true, () => false);
      await ap.goto(s2.url + "abspielen.html?id=probe-fassung&kapitel=scannen&abschnitt=1", { waitUntil: "load" });
      await stehtIn(ap, 10, "probe-fassung");
      await ap.evaluate(() => window.__abspielen.springe(13));
      await stehtIn(ap, 13, "probe-fassung");
      await waehle(ap, "240p");
      const q1da = await stehtIn(ap, 13, "probe-fassung-240p"), q1 = await abLage(ap);
      ok("ABSCHNITT: ein Wechsel der Qualität behält Kapitel und Modus — dieselbe Stelle im Kapitel, die Adresse nennt die neue Fassung mit kapitel und abschnitt",
        q1da && q1.modus && q1.paused && q1.min === 10 && Math.abs(q1.max - BIS) < 0.001 && q1.h1 === "Scannen" && q1.film === "Probe Fassung groß" && q1.such === "?id=probe-fassung-240p&kapitel=scannen&abschnitt=1" && q1.knoepfe === "nochmal weiter* ganz",
        JSON.stringify({ q1da, modus: q1.modus, t: q1.t, min: q1.min, max: q1.max, h1: q1.h1, film: q1.film, such: q1.such, knoepfe: q1.knoepfe }));
      await ap.evaluate((s) => window.__abspielen.springe(s), BIS - 2.4);
      await ap.click("#ab-spielen");
      await laeuftIn(ap, BIS - 2.4, BIS);
      await schreiber(ap);
      await waehle(ap, "180p");
      const e7 = await amEnde(ap), m7 = await gemessen(ap), q2 = await abLage(ap);
      ok("ABSCHNITT: wechselt die Qualität, während das Kapitel läuft, läuft es dort weiter und hält an seinem Ende",
        e7 && q2.modus && /\/videos\/probe-fassung\//.test(q2.quelle) && q2.t >= BIS - 0.05 && Math.max(q2.t, m7.max) <= BIS + 0.25 /* nach dem Wechsel läuft die neue Datei erst an: gemessen bis 0,15 s über dem Soll */, JSON.stringify({ e7, modus: q2.modus, quelle: q2.quelle.replace(/^.*\/videos\//, ""), steht: q2.t, hoechste: m7.max }));
      await waehle(ap, "144p");
      const q3da = await stehtIn(ap, BIS, "probe-fassung-144p"), q3 = await abLage(ap);
      ok("ABSCHNITT: kennt die neue Fassung das Kapitel nicht (144p trägt keine Kapitel), ist der Modus aus — dieselbe Stelle, die Adresse ohne abschnitt",
        q3da && !q3.modus && !q3.leiste && q3.h1 === "Probe Fassung klein" && q3.min === 0 && !/abschnitt/.test(q3.such), JSON.stringify({ q3da, modus: q3.modus, leiste: q3.leiste, h1: q3.h1, min: q3.min, t: q3.t, such: q3.such }));

      /* ── eine Umleitung trägt den Modus mit; eine ältere Seite kennt ihn nicht ── */
      { const j = JSON.parse(heilA); j.umleitungen = Object.assign({}, j.umleitungen, { "alt-abschnitt": "probe-kapitel" }); writeFileSync(join(kopie, "videos.json"), JSON.stringify(j, null, 2) + "\n"); }
      await ap.goto(s2.url + "abspielen.html?id=alt-abschnitt&kapitel=scannen&abschnitt=1", { waitUntil: "load" });
      const da6 = await bereitBei(ap, 10), u1 = await abLage(ap);
      ok("ABSCHNITT: eine alte Kennung mit Umleitung zeigt das Kapitel der neuen Fassung als Abschnitt; der Hinweis auf die neue Fassung bleibt stehen",
        da6 && u1.modus && u1.h1 === "Scannen" && u1.such === "?id=probe-kapitel&kapitel=scannen&abschnitt=1" && u1.meldung === "Dieses Video wurde durch eine neue Fassung ersetzt.", JSON.stringify({ da6, modus: u1.modus, h1: u1.h1, such: u1.such, meldung: u1.meldung }));
      writeFileSync(join(kopie, "videos.json"), heilA);
      const neuHtmlA = readFileSync(join(kopie, "abspielen.html"), "utf8");
      const altHtmlA = neuHtmlA.replace(/<div class="abschnitt-leiste"[\s\S]*?<\/div>\s*/, "").replace(/<p class="abschnitt-film"[^>]*><\/p>\s*/, "");
      ok("ABSCHNITT: Vorbedingung — die ältere Seite trägt weder die drei Knöpfe noch die Zeile für den Titel des Videos", !/ab-abschnitt|ab-nochmal|ab-weiter|ab-ganz|ab-film/.test(altHtmlA) && /id="ab-kapitel"/.test(altHtmlA) && altHtmlA !== neuHtmlA);
      writeFileSync(join(kopie, "abspielen-alt3.html"), altHtmlA);
      await ap.goto(s2.url + "abspielen-alt3.html?id=probe-kapitel&kapitel=scannen&abschnitt=1", { waitUntil: "load" });
      const da7 = await bereitBei(ap, 10, 1);
      await ap.click("#ab-spielen").catch(() => {});
      const alt1 = await laeuftIn(ap, 10, 14), alt2 = await abLage(ap);
      ok("ABSCHNITT: eine ältere Seite ohne die drei Knöpfe läuft mit dem neuen Skript weiter — das Kapitel ist vorgewählt, ▶ spielt das ganze Video, kein Skriptfehler",
        da7 && alt1 && !alt2.modus && alt2.h1 === "Probe Kapitel" && alt2.min === 0 && !/abschnitt/.test(alt2.such) && aFehler.length === 0, JSON.stringify({ da7, alt1, modus: alt2.modus, h1: alt2.h1, min: alt2.min, such: alt2.such, aFehler }));
      await ap.close();

      /* ── eingebettet in eine Seite fremder Herkunft (eine App bettet den Abspieler als Rahmen ein) ── */
      const fremd = s2.url.replace("127.0.0.1", "localhost");
      writeFileSync(join(kopie, "gast.html"), '<!doctype html><html lang="de"><meta charset="utf-8"><title>Gast</title><body style="margin:0">' +
        '<iframe id="rahmen" title="Video" width="360" height="640" style="border:0" allow="fullscreen" src="' + fremd + 'abspielen.html?id=probe-kapitel&amp;kapitel=scannen&amp;abschnitt=1"></iframe></body></html>\n');
      const gp = await c2.newPage();
      const gFehler = []; gp.on("pageerror", (e) => gFehler.push(String(e)));
      await gp.goto(s2.url + "gast.html", { waitUntil: "load" });
      const rahmen = gp.frames().find((f) => f !== gp.mainFrame());
      const rDa = !!rahmen && await bereitBei(rahmen, 10);
      const r0 = rDa ? await rahmen.evaluate(() => ({ herkunft: location.origin, oben: (() => { try { return window.top.location.origin; } catch (_e) { return "gesperrt"; } })(), sw: !!navigator.serviceWorker.controller,
        modus: document.documentElement.hasAttribute("data-abschnitt"), breit: innerWidth, quer: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        videoUnten: Math.round(document.getElementById("ab-video").getBoundingClientRect().bottom), dreiUnten: Math.round(document.getElementById("ab-abschnitt").getBoundingClientRect().bottom), hoch: innerHeight })) : null;
      ok("EINBETTEN: in einem Rahmen fremder Herkunft steuert der Service-Worker die Seite, und das Kapitel steht als Abschnitt bereit",
        rDa && /^http:\/\/localhost:/.test(r0.herkunft) && r0.oben === "gesperrt" && r0.sw && r0.modus, JSON.stringify({ rDa, r0 }));
      ok("EINBETTEN: im Rahmen mit 360 × 640 läuft nichts quer über, Video und die drei Knöpfe stehen ohne Rollen da", !!r0 && r0.breit === 360 && r0.quer <= 0 && r0.videoUnten <= r0.hoch && r0.dreiUnten <= r0.hoch, JSON.stringify(r0));
      if (rDa) { await rahmen.evaluate((s) => window.__abspielen.springe(s), BIS - 0.8); await rahmen.click("#ab-spielen").catch(() => {}); }
      const rEnde = rDa && await amEnde(rahmen), r1 = rDa ? await rahmen.evaluate(() => ({ t: window.__abspielen.vid.currentTime, knopf: document.getElementById("ab-spielen").textContent })) : null;
      ok("EINBETTEN: im Rahmen spielt ▶ das Kapitel und hält an seinem Ende", rEnde && r1.t >= BIS - 0.05 && r1.t <= BIS + SPIEL && r1.knopf === "↺ Nochmal" && gFehler.length === 0, JSON.stringify({ rEnde, r1, gFehler }));
      await gp.close();
    }

    kopf("2o · Schlanke Ansicht für einen Rahmen (…&rahmen=1), Selbststart auf Verlangen (…&start=1), Meldungen an die Gastseite");
    {
      const bereitR = (seite, soll) => seite.waitForFunction((t) => { const v = window.__abspielen && window.__abspielen.vid;
        return v && isFinite(v.duration) && v.duration > 0 && !v.seeking && v.readyState >= 1 && Math.abs(v.currentTime - t) < 0.05; }, soll, { timeout: 30000 }).then(() => true, () => false);
      const bild = (seite) => seite.evaluate(() => { const da = (e) => !!e && !e.hidden && e.getClientRects().length > 0, q = (s) => document.querySelector(s), v = q("#ab-video").getBoundingClientRect();
        return { marke: document.documentElement.hasAttribute("data-rahmen"), kopf: da(q(".kopf")), titel: da(q("#ab-titel")), text: da(q("#ab-beschreibung")), fuss: da(q(".kleingedruckt")), laden: da(q("#ab-laden")),
          oben: Math.round(v.top), links: Math.round(v.left), breit: Math.round(v.width), fenster: innerWidth, quer: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          spielen: da(q("#ab-spielen")), regler: da(q("#ab-zeit")), paused: window.__abspielen.vid.paused, art: q("#ab-meldung").getAttribute("data-art") || "", meldung: q("#ab-meldung").textContent }; });
      const rp = await c2.newPage();
      const rFehler = []; rp.on("pageerror", (e) => rFehler.push(String(e)));
      await rp.setViewportSize({ width: 320, height: 480 });
      await rp.goto(s2.url + "abspielen.html?id=probe-kapitel&rahmen=1&start=1", { waitUntil: "load" });
      const rda = await bereitR(rp, 0), rb = await bild(rp);
      ok("RAHMEN: mit rahmen=1 steht nur der Abspieler da — kein Kopf, kein Titel, keine Beschreibung, kein Fußtext, kein „Herunterladen“", rda && rb.marke && !rb.kopf && !rb.titel && !rb.text && !rb.fuss && !rb.laden && rb.spielen && rb.regler, JSON.stringify(rb));
      ok("RAHMEN: das Video steht ganz oben und füllt die Breite; bei 320 px läuft nichts quer über", rb.oben === 0 && rb.links === 0 && rb.breit === rb.fenster && rb.quer <= 0, JSON.stringify(rb));
      ok("RAHMEN: start=1 gilt nur in einem Rahmen — als eigene Seite geöffnet, startet nichts von selbst und es steht keine Fehlermeldung da", rb.paused && rb.art !== "fehler", JSON.stringify([rb.paused, rb.art, rb.meldung]));
      await rp.goto(s2.url + "abspielen.html?id=probe-kapitel&rahmen=ja", { waitUntil: "load" });
      await bereitR(rp, 0);
      const ro = await bild(rp);
      ok("RAHMEN: ohne rahmen=1 (genau dieser Wert) bleibt die Seite, wie sie war — Kopf, Titel, Beschreibung, Fußtext, „Herunterladen“", !ro.marke && ro.kopf && ro.titel && ro.text && ro.fuss && ro.laden && ro.oben > 60, JSON.stringify(ro));
      await rp.close();

      /* In einer Gastseite fremder Herkunft: 400 × 320, das Kapitel als Abschnitt. Die Gastseite schreibt mit, was der Rahmen meldet. */
      const fremdR = s2.url.replace("127.0.0.1", "localhost");
      const gast = (datei, such, erlaubt) => writeFileSync(join(kopie, datei), '<!doctype html><html lang="de"><meta charset="utf-8"><title>Gast</title><body style="margin:0">' +
        '<script>window.__post = []; addEventListener("message", (e) => { if (e.data && e.data.quelle === "fp-video") window.__post.push(e.data.art + "@" + e.origin); window.__daten = (window.__daten || []).concat([Object.keys(e.data).sort().join(",") + "|" + e.data.video + "|" + e.data.kapitel]); });</script>' +
        '<iframe id="rahmen" title="Video" width="400" height="320" style="border:0" allow="fullscreen' + (erlaubt ? "; autoplay" : "") + '" src="' + fremdR + "abspielen.html?" + such.replace(/&/g, "&amp;") + '"></iframe></body></html>\n');
      gast("gast-rahmen.html", "id=probe-kapitel&kapitel=scannen&abschnitt=1&rahmen=1", false);
      const gr = await c2.newPage();
      const grFehler = []; gr.on("pageerror", (e) => grFehler.push(String(e)));
      await gr.goto(s2.url + "gast-rahmen.html", { waitUntil: "load" });
      const fr = gr.frames().find((f) => f !== gr.mainFrame());
      const frDa = !!fr && await bereitR(fr, 10);
      const post1 = await gr.evaluate(() => window.__post.slice());
      const fb = frDa ? await bild(fr) : null;
      const herkunft = fremdR.replace(/\/$/, "");
      ok("RAHMEN: im Rahmen meldet die Seite der Gastseite „bereit“ — { quelle: \"fp-video\", art: \"bereit\" }, genau einmal", frDa && post1.join(" ") === "bereit@" + herkunft, JSON.stringify(post1));
      ok("RAHMEN: im Rahmen 400 × 320 steht das Video ganz oben, Regler und ▶ ohne Rollen darunter; ohne start=1 kein Selbststart", !!fb && fb.oben === 0 && fb.breit === 400 && fb.quer <= 0 && fb.paused &&
        await fr.evaluate(() => document.getElementById("ab-spielen").getBoundingClientRect().bottom <= innerHeight), JSON.stringify(fb));
      /* Klaus 2027-01-01 zum kleinen Fenster: „Die Knöpfe sind riesig … in der Höhe zu fett.“ Gemessen wird die Zeile bei drei Breiten. */
      const zeileMass = (seite) => seite.evaluate(() => { const m = (s) => { const e = document.querySelector(s), r = e.getBoundingClientRect(), st = getComputedStyle(e); return { l: r.left, r: r.right, o: r.top, u: r.bottom, h: r.height, schatten: st.boxShadow, grund: st.backgroundImage, text: e.textContent, name: e.title }; };
        const z = ["#ab-spielen", "#ab-uhr", "#ab-zeit", "#ab-ton", "#ab-voll"].map(m), mitten = z.map((x) => (x.o + x.u) / 2), k = [z[0], z[3], z[4]], ab = [...document.querySelectorAll(".abschnitt-knopf")].filter((e) => e.getClientRects().length);
        return { eineZeile: Math.max(...mitten) - Math.min(...mitten) <= 2, folge: z.every((x, i) => !i || x.l >= z[i - 1].r - 0.5), hoch: k.map((x) => Math.round(x.h)), flach: k.every((x) => x.schatten === "none" && x.grund === "none"), namen: k.every((x) => x.name && x.text.trim()),
          regler: Math.round(z[2].r - z[2].l), griff: getComputedStyle(document.getElementById("ab-zeitbalken")).getPropertyValue("--daumen").trim(), bild: Math.round(document.querySelector(".spieler-bild").getBoundingClientRect().height), zeile: document.querySelector(".rahmen-zeile").getBoundingClientRect().height, unten: Math.round(document.querySelector(".rahmen-zeile").getBoundingClientRect().bottom), fenster: innerHeight, rollt: document.documentElement.scrollHeight > innerHeight,
          passt: ab.every((e) => e.scrollWidth <= e.clientWidth + 1) && z[4].r <= innerWidth && document.documentElement.scrollWidth <= innerWidth,
          tipp: (() => { const r = z[0]; const e = document.elementFromPoint(r.r + 5, (r.o + r.u) / 2); return !!e && e.id === "ab-spielen"; })() }; });
      const gut = (m) => m.eineZeile && m.folge && m.hoch.every((h) => h === 28) && m.flach && m.namen && m.regler >= 50 && m.griff === "14px" && m.zeile === 40 && m.unten === m.fenster && m.bild === m.fenster - 40 && !m.rollt && m.passt && m.tipp;
      const masse = {};
      for (const [b, h] of [[280, 198], [348, 272], [400, 265], [400, 320], [720, 445]]) { await gr.evaluate(([b, h]) => { const f = document.getElementById("rahmen"); f.width = b; f.height = h; }, [b, h]); await fr.waitForFunction(([b, h]) => innerWidth === b && innerHeight === h, [b, h]); await fr.evaluate(() => new Promise((g) => requestAnimationFrame(() => requestAnimationFrame(g)))); await gr.waitForTimeout(150); masse[b + "x" + h] = await zeileMass(fr); }
      await gr.evaluate(() => { const f = document.getElementById("rahmen"); f.width = 400; f.height = 320; });
      ok("RAHMEN: ▶, Uhr, Regler, Ton und Vollbild stehen in EINER schmalen Zeile — flache Knöpfe, 28 px hoch, mit Namen; das Bild füllt den Rest des Rahmens, nichts rollt (280 bis 720 px)", Object.values(masse).every(gut), JSON.stringify(masse));
      /* Klaus 2027-01-02: im kleinen Fenster der Apps die ganze Videoansicht. Baustein ab Fassung 3: Breite × 9/16 + 100 px, ohne abschnitt. Ganz zu sehen sind dann Bild, Zeile und die Reihe der Kapitel. */
      gast("gast-kapitel.html", "id=probe-kapitel&kapitel=scannen&rahmen=1", false);
      const gk = await c2.newPage(); await gk.goto(s2.url + "gast-kapitel.html", { waitUntil: "load" }); const fk = gk.frames().find((f) => f !== gk.mainFrame()), reihen = {}; await bereitR(fk, 10);
      for (const b of [260, 348, 400, 720, 1000]) { const h = Math.ceil(b * 9 / 16) + 100; await gk.evaluate(([b, h]) => { const f = document.getElementById("rahmen"); f.width = b; f.height = h; }, [b, h]); await fk.waitForFunction(([b, h]) => innerWidth === b && innerHeight === h, [b, h]); await fk.evaluate(() => new Promise((g) => requestAnimationFrame(() => requestAnimationFrame(g)))); await gk.waitForTimeout(150);
        reihen[b] = await fk.evaluate(() => { const k = [...document.querySelectorAll("#ab-kapitel-leiste button")], r = k.map((e) => e.getBoundingClientRect()); return { zahl: k.length, unten: Math.round(Math.max(...r.map((x) => x.bottom)) - innerHeight), bild: Math.round(document.querySelector(".spieler-bild").getBoundingClientRect().height - innerWidth * 9 / 16), quer: document.documentElement.scrollWidth - innerWidth }; }); }
      ok("RAHMEN: ist unter Bild und Zeile Platz für 60 px, steht dort die Reihe aller Kapitel ohne Rollen (260 bis 1000 px breit)", Object.values(reihen).every((x) => x.zahl > 1 && x.unten <= 0 && Math.abs(x.bild) <= 1 && x.quer <= 0), JSON.stringify(reihen));
      await gk.close();
      if (frDa) { await fr.evaluate(() => window.__abspielen.springe(16.6 - 0.8)); await fr.click("#ab-spielen").catch(() => {}); }
      const endeDa = await gr.waitForFunction(() => window.__post.some((x) => x.indexOf("ende@") === 0), null, { timeout: 20000 }).then(() => true, () => false);
      const post2 = await gr.evaluate(() => window.__post.slice()), daten = await gr.evaluate(() => (window.__daten || []).slice());
      ok("RAHMEN: jede Meldung trägt nur Art, Quelle und die zwei Kennungen (Video, Kapitel) — sonst nichts", daten.length === 2 && daten.every((d) => d === "art,kapitel,quelle,video|probe-kapitel|scannen"), JSON.stringify(daten));
      ok("RAHMEN: am Ende des Kapitels meldet die Seite „ende“", endeDa && post2.join(" ") === "bereit@" + herkunft + " ende@" + herkunft && grFehler.length === 0, JSON.stringify({ post2, grFehler }));
      await gr.close();

      /* start=1 im Rahmen: der Versuch. Der Test-Browser verweigert ihn ohne Tipp — dann bleibt es still beim Knopf. */
      gast("gast-start.html", "id=probe-kapitel&rahmen=1&start=1", false);
      const gs = await c2.newPage();
      await gs.goto(s2.url + "gast-start.html", { waitUntil: "load" });
      const fs2 = gs.frames().find((f) => f !== gs.mainFrame());
      const fsDa = !!fs2 && await bereitR(fs2, 0).catch(() => false);
      await gs.waitForTimeout(800);
      const st = fs2 ? await fs2.evaluate(() => { const v = window.__abspielen.vid, m = document.getElementById("ab-meldung"); return { paused: v.paused, t: v.currentTime, art: m.getAttribute("data-art") || "", meldung: m.textContent, warte: !document.getElementById("ab-warte").hidden, knopf: document.getElementById("ab-spielen").textContent }; }) : null;
      ok("RAHMEN: start=1 im Rahmen — läuft es, ist es gut; verweigert der Browser den Selbststart, bleibt es ohne Fehlermeldung beim Knopf „▶ Abspielen“",
        !!st && st.art !== "fehler" && (st.paused ? st.knopf === "▶ Abspielen" && !st.warte : st.t >= 0), JSON.stringify({ fsDa, st }));
      console.log("  · start=1 im Rahmen, in diesem Browser: " + (st ? (st.paused ? "verweigert (das Video steht)" : "läuft (bei " + st.t.toFixed(1) + " s)") : "nicht gemessen"));
      await gs.close();
    }

    kopf("2f · der Vorrat des Service-Workers");
    const swQuelle = readFileSync(join(kopie, "sw.js"), "utf8");
    const version = (swQuelle.match(/CACHE_VERSION\s*=\s*"([^"]+)"/) || [])[1];
    const schale = JSON.parse((swQuelle.match(/SCHALE\s*=\s*(\[[\s\S]*?\]);/) || [])[1] || "[]");
    ok("CACHE_VERSION und SCHALE aus sw.js gelesen", !!version && schale.length > 3, version);
    const imVorrat = await q.evaluate(async (v) => (await (await caches.open(v)).keys()).map((r) => r.url), version);
    const fehlt = schale.filter((s) => !imVorrat.includes(new URL(s, s2.url).href));
    ok("jede Datei der Schale liegt im Vorrat", fehlt.length === 0, JSON.stringify(fehlt));
    const zuviel = imVorrat.filter((u) => /\/videos\/|videos\.json/.test(u));
    ok("kein Teil und keine Liste im Vorrat — auch nach vier Ladeläufen", zuviel.length === 0, JSON.stringify(zuviel));
    const fremdeVorraete = await q.evaluate(async () => (await caches.keys()));
    ok("nur der eigene Vorrat ist angelegt", fremdeVorraete.every((n) => n === version), JSON.stringify(fremdeVorraete));

    kopf("2g · offline: die Seite öffnet sich, die Liste sagt, dass sie nicht kam");
    s2.zustand.aus = true;
    let offenOffline = false;
    try { await q.reload({ waitUntil: "load", timeout: 15000 }); offenOffline = true; } catch (e) { offenOffline = String(e.message).split("\n")[0]; }
    ok("offline: die Seite lädt aus dem Vorrat", offenOffline === true, offenOffline);
    if (offenOffline === true) {
      try { await q.waitForFunction(() => document.getElementById("liste-meldung").getAttribute("data-art") === "fehler", null, { timeout: 15000 }); } catch (_e) {}
      const off = await q.evaluate(() => ({
        h1: document.querySelector("h1") && document.querySelector("h1").textContent,
        art: document.getElementById("liste-meldung").getAttribute("data-art"),
        t: document.getElementById("liste-meldung").textContent,
        stil: getComputedStyle(document.body).backgroundColor
      }));
      ok("offline: Überschrift steht da, Stil ist geladen", /Große Videos/.test(off.h1 || "") && off.stil !== "rgba(0, 0, 0, 0)", JSON.stringify(off));
      ok("offline: die Liste sagt „kam nicht an“", off.art === "fehler" && /kam nicht an/.test(off.t), JSON.stringify(off));
    }
    s2.zustand.aus = false;

    kopf("2h · ⟳ leert nur den eigenen Vorrat und lädt mit neuer Adresse");
    await q.goto(s2.url, { waitUntil: "load" });
    await q.waitForFunction(() => window.__videos && window.__videos.bereit, null, { timeout: 30000 });
    await q.evaluate(async () => { await caches.open("fp-videos-alt"); await caches.open("fremd-app-v1"); });
    const vorher = s2.log.length;
    await Promise.all([q.waitForURL((u) => true, { waitUntil: "load", timeout: 30000 }).catch(() => {}), q.waitForEvent("framenavigated", { timeout: 30000 }), q.click("#neuladen")]);
    await q.waitForFunction(() => window.__videos && window.__videos.bereit, null, { timeout: 30000 });
    const nach = await q.evaluate(async () => ({ namen: await caches.keys(), such: location.search }));
    ok("⟳: der alte eigene Vorrat ist weg", !nach.namen.includes("fp-videos-alt"), JSON.stringify(nach.namen));
    ok("⟳: der Vorrat einer fremden App bleibt", nach.namen.includes("fremd-app-v1"), JSON.stringify(nach.namen));
    ok("⟳: geladen wurde mit ?frisch=…", s2.log.slice(vorher).some((l) => /[?&]frisch=\d+/.test(l)), JSON.stringify(s2.log.slice(vorher, vorher + 5)));
    ok("⟳: und die Adresse ist danach wieder sauber", nach.such === "", nach.such);
    await c2.close(); aufraeumen.splice(aufraeumen.indexOf(c2), 1);

    /* ════ 3 · Installieren ════ */
    kopf("3 · Installieren: drei Lagen");
    const c3 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    aufraeumen.push(() => c3.close());
    const r3 = await oeffne(c3, s2.url);
    const i0 = await r3.$eval("#installieren", (b) => ({ lage: b.getAttribute("data-lage"), hidden: b.hidden }));
    ok("ohne Angebot des Browsers: „nicht-angeboten“, sichtbar", i0.lage === "nicht-angeboten" && !i0.hidden, JSON.stringify(i0));
    await r3.click("#installieren");
    const m0 = await r3.$eval("#install-meldung-text", (t) => t.textContent);
    ok("ein Tipp sagt, wie es von Hand geht", m0.startsWith("Der Browser bietet die Installation gerade nicht an."), m0.slice(0, 60));
    await r3.click("#install-meldung button");
    ok("✕ schließt den Hinweis", await r3.$eval("#install-meldung", (m) => m.hidden));

    for (const [wahl, erwartet] of [["accepted", "Installiert."], ["dismissed", "Nicht installiert — abgebrochen."]]) {
      const ev = await r3.evaluate((w) => {
        window.__prompt = 0;
        const e = new Event("beforeinstallprompt", { cancelable: true });
        e.prompt = () => { window.__prompt++; };
        e.userChoice = Promise.resolve({ outcome: w });
        window.dispatchEvent(e);
        const b = document.getElementById("installieren");
        return { abgefangen: e.defaultPrevented, lage: b.getAttribute("data-lage"), title: b.title };
      }, wahl);
      ok(`Angebot (${wahl}): abgefangen, „angeboten“, Titel „Als App installieren“`, ev.abgefangen && ev.lage === "angeboten" && ev.title === "Als App installieren", JSON.stringify(ev));
      await r3.click("#installieren");
      await r3.waitForFunction((e) => { const t = document.getElementById("install-meldung-text"); return t && t.textContent.startsWith(e) && !document.getElementById("install-meldung").hidden; }, erwartet, { timeout: 5000 }).catch(() => {});
      const nachher = await r3.evaluate(() => ({ prompt: window.__prompt, t: document.getElementById("install-meldung-text").textContent, lage: document.getElementById("installieren").getAttribute("data-lage") }));
      ok(`Angebot (${wahl}): prompt() lief, Meldung „${erwartet}“, danach wieder „nicht-angeboten“`,
        nachher.prompt === 1 && nachher.t.startsWith(erwartet) && nachher.lage === "nicht-angeboten", JSON.stringify(nachher));
    }
    ok("keine Skriptfehler beim Installieren", r3.__fehler.length === 0, r3.__fehler.join(" | "));
    await c3.close(); aufraeumen.pop();

    const c4 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    aufraeumen.push(() => c4.close());
    await c4.addInitScript(() => {
      const alt = window.matchMedia.bind(window);
      window.matchMedia = (q) => (/display-mode:\s*standalone/.test(q)
        ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }
        : alt(q));
    });
    const r4 = await oeffne(c4, s2.url);
    const i4 = await r4.$eval("#installieren", (b) => ({ lage: b.getAttribute("data-lage"), hidden: b.hidden, sichtbar: b.getClientRects().length > 0 }));
    ok("als App geöffnet: Knopf verborgen, Lage „app“", i4.lage === "app" && i4.hidden && !i4.sichtbar, JSON.stringify(i4));
    await c4.close(); aufraeumen.pop();

    /* ════ 4 · Bewegung ════ */
    kopf("4 · Bewegung: Atmen, Auftauchen, Neigen — und Ruhe, wenn gewünscht");
    const c5 = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "dark" });
    aufraeumen.push(() => c5.close());
    const r5 = await oeffne(c5, s2.url);
    const anim = await r5.evaluate(() => ({
      marke: getComputedStyle(document.querySelector(".marke-link img")).animationName,
      karte: getComputedStyle(document.querySelector("article.video")).animationName,
      bg: getComputedStyle(document.documentElement).getPropertyValue("--bg").trim()
    }));
    ok("die Marke atmet", anim.marke === "atmen", anim.marke);
    ok("die Karten tauchen auf", anim.karte === "auftauchen", anim.karte);
    ok("dunkel: --bg ist #0a1016", anim.bg === "#0a1016", anim.bg);

    const lsel = `${karteSel("probe-a")} [data-knopf="laden"]`;
    await r5.$eval(lsel, (b) => b.scrollIntoView({ block: "center" }));
    /* Erst messen, wenn die Karten fertig aufgetaucht sind: während „auftauchen“
       steht der Knopf noch bis zu 16 px tiefer, und ein Punkt aus dieser Lage
       liegt später neben ihm (so war die erste Fassung dieser Probe rot). */
    await r5.waitForFunction(() => document.getAnimations().every((a) =>
      a.playState !== "running" || (a.effect && a.effect.getTiming().iterations === Infinity)), null, { timeout: 15000 });
    const box = await r5.$eval(lsel, (b) => { const r = b.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
    await r5.mouse.move(2, 2);
    await r5.mouse.move(box.x + box.w * 0.2, box.y + box.h * 0.2, { steps: 4 });
    const n1 = await r5.$eval(lsel, (b) => ({ rx: parseFloat(b.style.getPropertyValue("--rx")), ry: parseFloat(b.style.getPropertyValue("--ry")), tf: getComputedStyle(b).transform }));
    ok("Zeiger oben links: der Knopf kippt nach oben (rx > 0) und nach links (ry < 0)", n1.rx > 0 && n1.ry < 0, JSON.stringify(n1));
    ok("… und das Bild folgt der Neigung (transform ist nicht „none“)", n1.tf && n1.tf !== "none", n1.tf);
    await r5.mouse.move(box.x + box.w * 0.8, box.y + box.h * 0.8, { steps: 4 });
    const n2 = await r5.$eval(lsel, (b) => ({ rx: parseFloat(b.style.getPropertyValue("--rx")), ry: parseFloat(b.style.getPropertyValue("--ry")) }));
    ok("Zeiger unten rechts: umgekehrt (rx < 0, ry > 0)", n2.rx < 0 && n2.ry > 0, JSON.stringify(n2));
    /* Die Kante: geneigt rückt die abgewandte Seite einige Pixel nach innen.
       Der Zeiger steht dann über dem Rand dahinter — er gehört trotzdem weiter
       zum Knopf, sonst springt die Neigung bei jeder Bewegung an und aus. */
    /* Nach jeder Bewegung wird gewartet, bis die Neigung ausgelaufen ist
       (transform .14s): erst dann liegt die Kante wirklich innen. Ohne das
       Warten hing das Ergebnis an der Last der Maschine — in einer Kopie
       stand der Knopf mitten im Übergang noch unter dem Zeiger, und die
       Vorbedingung fiel statt des Wächters (Gegenprobe KANTE, 2026-10-02). */
    const ruhe = () => r5.waitForFunction((sel) => document.querySelector(sel).getAnimations()
      .every((a) => a.playState !== "running"), lsel, { timeout: 5000 });
    const kante = [];
    let unterKante = "";
    for (const [i, dx] of [0, -0.6, 0.4, -0.3].entries()) {
      await r5.mouse.move(box.x + box.w * 0.99 + dx, box.y + box.h * 0.5, { steps: 2 });
      await ruhe();
      kante.push(await r5.$eval(lsel, (b) => parseFloat(b.style.getPropertyValue("--ry")) || 0));
      if (i === 0) unterKante = await r5.evaluate((pt) => { const e = document.elementFromPoint(pt.x, pt.y); return e ? e.tagName : ""; },
        { x: box.x + box.w * 0.99, y: box.y + box.h * 0.5 });
    }
    ok("Vorbedingung: am rechten Rand liegt der geneigte Knopf wirklich NICHT mehr unter dem Zeiger", unterKante !== "BUTTON", unterKante);
    ok("am rechten Rand bleibt die Neigung bei jeder kleinen Bewegung stehen (kein Flackern)", kante.every((v) => v > 8), JSON.stringify(kante));
    await r5.mouse.move(box.x + box.w + 3, box.y + box.h * 0.5, { steps: 2 });
    const nAus = await r5.$eval(lsel, (b) => b.style.getPropertyValue("--ry"));
    ok("drei Pixel neben der flachen Lage: der Knopf liegt wieder flach", nAus === "", nAus);
    await r5.mouse.move(box.x + box.w * 0.5, box.y + box.h * 0.2, { steps: 2 });
    /* Gemessen wird beim ERSTEN scroll-Ereignis, nicht nach einer Frist: nach
       dem Rollen schickt der Browser von sich aus eine Zeigerbewegung, und die
       legt den Knopf ebenfalls flach — wer später misst, misst die, nicht den
       Riegel. Unser Zuhörer hängt nach dem der Seite, er sieht ihr Ergebnis.
       (Die erste Fassung wartete 150 ms und war in einer Kopie einmal rot.) */
    const vorRoll = await r5.evaluate((sel) => {
      const b = document.querySelector(sel);
      window.__rollMess = null;
      addEventListener("scroll", () => { if (window.__rollMess === null) window.__rollMess = { rx: b.style.getPropertyValue("--rx") }; },
        { capture: true, passive: true });
      return b.style.getPropertyValue("--rx");
    }, lsel);
    ok("Vorbedingung: vor dem Rollen ist der Knopf geneigt", vorRoll !== "", vorRoll);
    await r5.mouse.wheel(0, 120);
    const roll = await r5.waitForFunction(() => window.__rollMess, null, { timeout: 5000 }).then((h) => h.jsonValue()).catch(() => null);
    ok("Vorbedingung: die Seite ist wirklich gerollt", roll !== null);
    ok("die Seite rollt unter dem Zeiger weg: der Knopf liegt wieder flach", roll !== null && roll.rx === "", JSON.stringify(roll));
    await r5.$eval(lsel, (b) => b.scrollIntoView({ block: "center" }));
    await r5.mouse.move(box.x + box.w * 0.2, box.y + box.h * 0.2, { steps: 2 });
    await r5.mouse.move(2, 2, { steps: 4 });
    const n3 = await r5.$eval(lsel, (b) => b.style.getPropertyValue("--rx"));
    ok("Zeiger weg: der Knopf liegt wieder flach", n3 === "", n3);
    const ssel = `${karteSel("probe-a")} [data-knopf="speichern"]`;
    const sbox = await r5.$eval(ssel, (b) => { const r = b.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, aus: b.disabled }; });
    await r5.mouse.move(sbox.x + sbox.w * 0.2, sbox.y + sbox.h * 0.2, { steps: 4 });
    const n4 = await r5.$eval(ssel, (b) => b.style.getPropertyValue("--rx"));
    ok("ein ausgeschalteter Knopf kippt nicht", sbox.aus && n4 === "", JSON.stringify({ aus: sbox.aus, rx: n4 }));
    await c5.close(); aufraeumen.pop();

    const c6 = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce", colorScheme: "light" });
    aufraeumen.push(() => c6.close());
    const r6 = await oeffne(c6, s2.url);
    const ruhig = await r6.evaluate(() => ({
      marke: getComputedStyle(document.querySelector(".marke-link img")).animationName,
      karte: getComputedStyle(document.querySelector("article.video")).animationName,
      bg: getComputedStyle(document.documentElement).getPropertyValue("--bg").trim()
    }));
    ok("weniger Bewegung: nichts atmet, nichts taucht auf", ruhig.marke === "none" && ruhig.karte === "none", JSON.stringify(ruhig));
    ok("hell: --bg ist #eef3f4", ruhig.bg === "#eef3f4", ruhig.bg);
    await r6.$eval(lsel, (b) => b.scrollIntoView({ block: "center" }));
    const box6 = await r6.$eval(lsel, (b) => { const r = b.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
    await r6.mouse.move(2, 2);
    await r6.mouse.move(box6.x + box6.w * 0.2, box6.y + box6.h * 0.2, { steps: 4 });
    const n6 = await r6.$eval(lsel, (b) => ({ rx: b.style.getPropertyValue("--rx"), tf: getComputedStyle(b).transform }));
    ok("weniger Bewegung: der Knopf kippt nicht", n6.rx === "" && (n6.tf === "none" || /^matrix\(1, 0, 0, 1, 0, 0\)$/.test(n6.tf)), JSON.stringify(n6));
    /* Kapitel: bei „weniger Bewegung“ gleitet die Leiste nicht, sie steht sofort an der neuen Stelle. */
    {
      const k6 = await c6.newPage();
      await k6.goto(s2.url + "abspielen.html?id=probe-kapitel", { waitUntil: "load" });
      await k6.waitForFunction(() => { const v = window.__abspielen && window.__abspielen.vid; return v && isFinite(v.duration) && v.duration > 0; }, null, { timeout: 30000 }).catch(() => {});
      const sprung = await k6.evaluate(() => {
        const l = document.getElementById("ab-kapitel-leiste");
        const vor = l.scrollLeft, mehr = l.scrollWidth - l.clientWidth;
        window.__abspielen.springe(57);
        return { vor, nach: l.scrollLeft, mehr };   /* im selben Augenblick gelesen: ein Gleiten hätte sich noch nicht bewegt */
      });
      ok("KAPITEL: weniger Bewegung — die Leiste gleitet nicht, sie steht sofort beim laufenden Kapitel", sprung.mehr > 100 && sprung.nach > sprung.vor + 50, JSON.stringify(sprung));
      await k6.close();
    }
    await c6.close(); aufraeumen.pop();

    await s2.close(); aufraeumen.splice(aufraeumen.indexOf(s2), 1);
  }
} catch (e) {
  rot++;
  console.log("  ✗ ROT: die Probe ist unterwegs gestolpert  → " + String(e && e.stack || e).split("\n").slice(0, 4).join(" | "));
} finally {
  for (const f of aufraeumen.reverse()) { try { await f(); } catch (_e) {} }
  try { await browser.close(); } catch (_e) {}
}
schluss();
