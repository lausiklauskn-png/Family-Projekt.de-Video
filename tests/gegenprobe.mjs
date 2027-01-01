#!/usr/bin/env node
/* Gegenprobe: baut absichtlich Fehler ein. Jeder muss eine Probe rot machen —
 * und zwar mit dem Namen SEINER Zusicherung in der roten Zeile.
 *
 *   node tests/gegenprobe.mjs                 alle Fälle (einige Minuten)
 *   NUR_ANKER=1 node tests/gegenprobe.mjs     nur prüfen, ob jeder Anker genau einmal trifft (Sekunden)
 *   NUR_FALL="KANTE:" node tests/gegenprobe.mjs
 *   NUR_TEIL=2/3 node tests/gegenprobe.mjs    jeder dritte Fall, beginnend beim zweiten — drei solche Läufe
 *                                             nebeneinander (1/3, 2/3, 3/3) fahren alle Fälle in einem Drittel der Zeit
 *
 * Gefahren wird in einer WEGWERF-KOPIE des Depots, nie im echten Baum: ein
 * abgebrochener Lauf ließe sonst eine Sabotage liegen, und die sähe danach aus
 * wie ein Baufehler.
 *
 * Vier Ausgänge je Fall:
 *   gefangen            eine rote Zeile trägt den erwarteten Namen
 *   aus falschem Grund  rot, aber keine rote Zeile trägt ihn (die Sabotage traf etwas anderes)
 *   blind               alles grün — der Wächter sieht den Fehler nicht
 *   toter Anker         die Stelle steht nicht (genau einmal) in der Datei — der Fall misst nichts */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const WURZEL = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const NODE = process.execPath;
const NUR_ANKER = !!process.env.NUR_ANKER;
const NUR_FALL = process.env.NUR_FALL || "";
const NUR_TEIL = /^(\d+)\/(\d+)$/.exec(process.env.NUR_TEIL || "");
if (process.env.NUR_TEIL && (!NUR_TEIL || Number(NUR_TEIL[1]) < 1 || Number(NUR_TEIL[1]) > Number(NUR_TEIL[2]))) { console.log("NUR_TEIL braucht die Form k/n mit 1 ≤ k ≤ n, z. B. 2/3"); process.exit(2); }

/* Jeder Fall: Name, Datei, Ersetzungen [Anker, Ersatz], welche Probe(n), und
 * woran die rote Zeile zu erkennen ist. Zwei Riegel, die einander decken,
 * stehen in EINEM Fall — einer allein misst nichts. Liegen sie in zwei Dateien,
 * nennt `dazu` die weiteren: [{ datei, ersetze }]. */
const FAELLE = [
  { name: "MANIFESTID: die id steht wieder auf \"./\" (Chrome rechnet daraus die Wurzel von github.io)",
    datei: "manifest.webmanifest",
    ersetze: [['"id": "/Family-Projekt.de-Video/",', '"id": "./",']],
    proben: ["smoke"], erwartet: /die id liegt im Bereich der App/ },
  { name: "LADENPAUSE: ein Tipp auf Herunterladen lässt das Video weiterlaufen",
    datei: "assets/abspielen-rahmen.js",
    ersetze: [['a.addEventListener("click", function () { if (zustand !== "ruhe" && !vid.paused) { vid.pause(); merke(); zeichne(); } });', ""]],
    proben: ["smoke"], erwartet: /LADENPAUSE:/ },
  { name: "HAENGT: die Seite wartet wieder ewig auf einen Teil, bei dem die Leitung stillsteht",
    datei: "assets/laden.js",
    ersetze: [["uhr = setTimeout(function () { still = true; eigen.abort(); }, STILLE_MS);", "uhr = null;"]],
    proben: ["browser"], erwartet: /HAENGT: ein Teil, bei dem die Leitung/ },
  { name: "HAENGT2: der Kern wartet wieder ewig auf einen Teil",
    datei: "assets/abspielen-kern.js",
    ersetze: [["still = true; ctrl.abort();", "still = false;"]],
    proben: ["smoke"], erwartet: /HAENGT: der Kern bricht ebenso ab/ },
  { name: "TEILVORRAT: sw.js fragt den Kern nicht mehr, jeder Teil geht ein zweites Mal übers Netz",
    datei: "sw.js",
    ersetze: [["if (a) { e.respondWith(a); return; }", ""]],
    proben: ["browser"], erwartet: /TEILVORRAT: ein Teil, den der Kern h/ },
  { name: "TEILVORRAT2: der Kern gibt auch Teile heraus, die er nicht hält (statt null)",
    datei: "assets/abspielen-kern.js",
    ersetze: [["if (!teile.has(s)) return null;", "if (!teile.has(s)) return fetch(req);"]],
    proben: ["smoke"], erwartet: /TEILVORRAT: sw\.js/ },
  { name: "PUNKTE: der Kreis ist wieder 14 px mit 3-px-Punkten",
    datei: "assets/stil.css",
    ersetze: [["width: 24px; height: 24px;", "width: 14px; height: 14px;"], ["width: 5px; height: 5px;", "width: 3px; height: 3px;"]],
    proben: ["browser"], erwartet: /PUNKTE: in/ },
  { name: "PUNKTEZEIT: die Punkte verschwinden wieder beim ersten Bild",
    datei: "assets/abspielen-rahmen.js",
    ersetze: [["if (!vid.seeking) { zeigeWarte(false); wach(); }", "if (!vid.seeking) { warte.hidden = true; wach(); }"]],
    proben: ["smoke"], erwartet: /mindestens 0,8 s/ },
  { name: "LEISTE: die Leiste trägt wieder einen dunklen Streifen über die ganze Breite",
    datei: "assets/abspielen-rahmen.js",
    ersetze: [["background:transparent;box-shadow:none;", "background:rgba(6,10,16,.66);"]],
    proben: ["smoke"], erwartet: /keinen Hintergrund und keinen Schatten/ },
  { name: "KANTE: die Lage wird wieder am GENEIGTEN Bild gemessen (getBoundingClientRect)",
    datei: "assets/laden.js",
    ersetze: [["var r = flach(el);", "var r = el.getBoundingClientRect();"],
              ["var f0 = flach(aktiv);", "var f0 = aktiv.getBoundingClientRect();"]],
    proben: ["browser"], erwartet: /kein Flackern/ },
  { name: "HALT: der Zeiger über dem freigegebenen Rand gehört nicht mehr zum Knopf",
    datei: "assets/laden.js",
    ersetze: [["if (!el && aktiv) {", "if (false) {"]],
    proben: ["browser"], erwartet: /kein Flackern/ },
  { name: "AUSSEN: der Rand-Riegel fragt nicht mehr, ob der Zeiger in der flachen Lage steht",
    datei: "assets/laden.js",
    ersetze: [["if (f0 && e.clientX >= f0.left && e.clientX <= f0.right && e.clientY >= f0.top && e.clientY <= f0.bottom) el = aktiv;", "if (f0) el = aktiv;"]],
    proben: ["browser"], erwartet: /drei Pixel neben der flachen Lage/ },
  { name: "ROLLEN: Rollen lässt die Neigung stehen",
    datei: "assets/laden.js",
    ersetze: [['addEventListener("scroll", loslassen, { passive: true, capture: true });', ""]],
    proben: ["browser"], erwartet: /rollt unter dem Zeiger weg/ },
  { name: "AUS: ein ausgeschalteter Knopf kippt mit",
    datei: "assets/laden.js",
    ersetze: [["if (!el || el.disabled) return;", "if (!el) return;"]],
    proben: ["browser"], erwartet: /ausgeschalteter Knopf kippt nicht/ },
  { name: "RUHIG: „weniger Bewegung“ wird nicht beachtet",
    datei: "assets/laden.js",
    ersetze: [["if (!ruhig) {", "if (true) {"]],
    proben: ["browser"], erwartet: /weniger Bewegung: der Knopf kippt nicht/ },
  { name: "SUMME: ein Teil mit falscher Prüfsumme wird angenommen",
    datei: "assets/laden.js",
    ersetze: [['if (summe !== t.sha256) throw new Error("Prüfsumme stimmt nicht");', ""]],
    proben: ["browser"], erwartet: /A: Lage „fehler“|Prüfsumme stimmt nicht/ },
  { name: "WEITER: „Weiter laden“ holt die schon geprüften Teile noch einmal",
    datei: "assets/laden.js",
    ersetze: [["if (k.puffer[i]) { geladen += v.teile[i].groesse; continue; }", ""]],
    proben: ["browser"], erwartet: /Teil 1 und 2 wurden NICHT noch einmal geholt/ },
  { name: "EINER: während ein Video lädt, bleiben die anderen Laden-Knöpfe an",
    datei: "assets/laden.js",
    ersetze: [["laeuft = k; alleKnoepfe(false);", "laeuft = k;"]],
    proben: ["browser"], erwartet: /alle anderen Laden-Knöpfe sind aus/ },
  { name: "TEXT: der Titel aus der Liste geht über innerHTML",
    datei: "assets/laden.js",
    ersetze: [["f.titel.textContent = v.titel;", "f.titel.innerHTML = v.titel;"]],
    proben: ["smoke", "browser"], erwartet: /nie über innerHTML|steht als Text da|Skript lief nicht/ },
  { name: "FREMD: ⟳ räumt auch die Vorräte fremder Apps weg",
    datei: "assets/laden.js",
    ersetze: [["var EIGEN = /^fp-videos-/;", "var EIGEN = /./;"]],
    proben: ["browser"], erwartet: /Vorrat einer fremden App bleibt/ },
  { name: "VORRAT: der Worker legt alles ab, auch Teile und Liste",
    datei: "sw.js",
    ersetze: [['if (rest.startsWith("videos/") || rest === "videos.json") return;', ""],
              ["if (!istSchale(url)) return;", ""],
              ["e.respondWith(caches.match(req).then((r) => r || fetch(req)));",
               "e.respondWith(caches.match(req).then((r) => r || fetch(req).then((a) => { const k = a.clone(); caches.open(CACHE_VERSION).then((c) => c.put(req, k)); return a; })));"]],
    proben: ["smoke", "browser"], erwartet: /kein Teil und keine Liste im Vorrat|legt nichts aus videos\/ und videos\.json ab/ },
  { name: "VERSION: die Seite holt laden.js?v=10, der Vorrat kennt ?v=9",
    datei: "sw.js",
    ersetze: [['"assets/laden.js?v=10",', '"assets/laden.js?v=9",']],
    proben: ["smoke"], erwartet: /wortgleich im Vorrat/ },
  { name: "RUCKELN: der Weichzeichner liegt wieder über der Schau",
    datei: "assets/ladeschau.js",
    ersetze: [["html.ls-an .einstieg{text-shadow:", "html.ls-an article.video{backdrop-filter:blur(16px)}html.ls-an .einstieg{text-shadow:"]],
    proben: ["smoke"], erwartet: /kein Weichzeichner/ },
  { name: "RUCKELN: der Hintergrund ragt wieder über den Rand",
    datei: "assets/ladeschau.js",
    ersetze: [[".ls-bild{position:absolute;inset:0;", ".ls-bild{position:absolute;inset:-6%;"]],
    proben: ["smoke"], erwartet: /ragt nicht über den Rand/ },
  { name: "RUCKELN: das Korn läuft wieder",
    datei: "assets/ladeschau.js",
    ersetze: [["%3C/svg%3E\")}", "%3C/svg%3E\");animation:lsKorn .6s steps(3) infinite}"]],
    proben: ["smoke"], erwartet: /Korn steht still/ },
  { name: "RUCKELN: alle acht Bilder bekommen eine Ebene",
    datei: "assets/ladeschau.js",
    ersetze: [["background-position:center;opacity:0;transition:opacity 2.4s ease;visibility:hidden}", "background-position:center;opacity:0;transition:opacity 2.4s ease;will-change:transform,opacity}"]],
    proben: ["smoke"], erwartet: /eigene Ebene/ },
  { name: "FARBEN: die dunklen Schau-Farben greifen im hellen Thema wieder nicht",
    datei: "assets/ladeschau.js",
    ersetze: [["html.ls-an:root{--bg:", "html.ls-an{--bg:"]],
    proben: ["browser"], erwartet: /hellen Gerätethema: Überschrift hell/ },
  { name: "SPEICHERN: ein zweiter Tipp lädt noch einmal",
    datei: "assets/laden.js",
    ersetze: [["if (k.gespeichertUm && jetzt - k.gespeichertUm < 15000) {", "if (false) {"]],
    proben: ["browser"], erwartet: /zweiter Tipp auf Speichern/ },
  { name: "BILDER: „Laden mit Hintergrundbildern“ startet die Werbeschau",
    datei: "assets/laden.js",
    ersetze: [['["laden-bilder", "bilder"]', '["laden-bilder", "werbung"]']],
    proben: ["browser"], erwartet: /läuft die Schau „bilder“/ },
  { name: "SCHAUENDE: die Schau bleibt nach dem Laden stehen",
    datei: "assets/ladeschau.js",
    ersetze: [['s.d.fenster.removeAttribute("data-ls-art");', '']],
    proben: ["browser"], erwartet: /die Schau endet mit dem Laden/ },
  { name: "BASIS: die Ladeschau sucht ihre Bilder wieder fest unter ls/",
    datei: "assets/ladeschau.js",
    ersetze: [['var B = window.LADESCHAU_BASIS || "ls/";', 'var B = "ls/";']],
    proben: ["smoke"], erwartet: /LADESCHAU_BASIS/ },
  { name: "SCANNER: der Balken läuft wieder bei jeder Szene, nicht einmal je Bild",
    datei: "assets/ladeschau.js",
    ersetze: [["if (S.scanBild !== S.bildZaehler) {", "if (true) {"]],
    proben: ["browser"], erwartet: /höchstens EIN Scannerbalken je Hintergrundbild/ },
  { name: "SCANNER: eine dritte Richtung kommt wieder dazu",
    datei: "assets/ladeschau.js",
    ersetze: [['var SCAN_ARTEN = ["runter", "links"];', 'var SCAN_ARTEN = ["runter", "links", "rechts"];']],
    proben: ["smoke", "browser"], erwartet: /nur zwei Richtungen|nur von oben nach unten oder von rechts nach links/ },
  { name: "SCANNER: die Richtung wechselt nicht mehr",
    datei: "assets/ladeschau.js",
    ersetze: [["art = SCAN_ARTEN[S.aufdeckZaehler++ % SCAN_ARTEN.length];", "art = SCAN_ARTEN[0];"]],
    proben: ["browser"], erwartet: /die Richtung wechselt von Bild zu Bild/ },
  { name: "FILM: das Ende des Films wird nie bemerkt, die App-Szenen kommen nicht",
    datei: "assets/ladeschau.js",
    ersetze: [['v.addEventListener("ended", function () { meins.filmLage = "fertig"; });', 'v.addEventListener("ended", function () {});']],
    proben: ["browser"], erwartet: /endet \(„fertig“\)|nach dem Film kommen die App-Szenen/ },
  { name: "FILM: das Finale kommt schon bei Teil 3, mitten im Laden",
    datei: "assets/ladeschau.js",
    ersetze: [["if (S.film) { S.alle = n >= S.N; }", "if (S.film) { S.alle = n >= 3; }"]],
    proben: ["browser"], erwartet: /noch kein Finale|Finale stand nie vor dem letzten Teil/ },
  { name: "FILM: das Finale wird übersprungen, die Schau schließt sofort",
    datei: "assets/ladeschau.js",
    ersetze: [["if (S.film && S.alle && !sofort && !_nachFinale) {", "if (false) {"]],
    proben: ["browser"], erwartet: /kommt das Finale/ },
  { name: "FILM: der Film-Knopf steht auch ohne Vorschaufilm da",
    datei: "assets/laden.js",
    ersetze: [["if (filmKnopf) filmKnopf.hidden = !mitFilm;", "if (filmKnopf) filmKnopf.hidden = false;"]],
    proben: ["browser"], erwartet: /bleibt „Laden mit Vorschaufilm“ verborgen/ },
  { name: "FILM: der Film wird der Schau nicht übergeben",
    datei: "assets/laden.js",
    ersetze: [['function filmAdresse(k) { return k.schau === "film" && filmGueltig(k.v) ? k.v.vorschauFilm.pfad : null; }', "function filmAdresse(k) { return null; }"]],
    proben: ["browser"], erwartet: /Vorschaufilm wurde übergeben/ },
  { name: "FILM: filmGueltig nimmt jeden Pfad an",
    datei: "assets/laden.js",
    ersetze: [['f.pfad === "videos/" + v.id + "/vorschau.mp4"', 'typeof f.pfad === "string"']],
    proben: ["smoke"], erwartet: /weist fremde Pfade/ },
  { name: "STOPP: angehalten setzt keine Lage",
    datei: "assets/laden.js",
    ersetze: [['k.el.setAttribute("data-lage", "angehalten");', ""]],
    proben: ["browser"], erwartet: /Stopp: Lage „angehalten“/ },
  { name: "STOPP: Zurück schließt die Schau nicht",
    datei: "assets/laden.js",
    ersetze: [['if (wie === "zurueck") { schauZu(k); }', 'if (false) {}']],
    proben: ["browser"], erwartet: /Zurück: die Schau ist geschlossen/ },
  { name: "STOPP: Zurück nach Stopp schließt die stehengebliebene Schau nicht",
    datei: "assets/laden.js",
    ersetze: [['    if (wie === "zurueck") schauZu(k);\n', ""]],
    proben: ["browser"], erwartet: /Zurück nach Stopp: die stehengebliebene Schau ist geschlossen/ },
  { name: "STOPP: geprüfte Teile werden nach dem Anhalten noch einmal geholt",
    datei: "assets/laden.js",
    ersetze: [["if (k.puffer[i]) { geladen += v.teile[i].groesse; continue; }", ""]],
    proben: ["browser"], erwartet: /Teil 1 und 2 wurden NICHT noch einmal geholt/ },
  { name: "STOPP: ?laden= startet nicht mehr von selbst",
    datei: "assets/laden.js",
    ersetze: [["laden(ziel, false);", ""]],
    proben: ["browser"], erwartet: /index\.html\?laden=probe-b lädt von selbst/ },
  { name: "ABSPIEL: die Antwort geht über das Ende des Teils hinaus",
    datei: "assets/abspielen-kern.js",
    ersetze: [["bis = Math.min(bis, anfang + v.teile[i].groesse - 1);", ""]],
    proben: ["browser"], erwartet: /höchstens bis ans Ende des Teils/ },
  { name: "ABSPIEL: die Prüfsumme wird nicht mehr geprüft",
    datei: "assets/abspielen-kern.js",
    ersetze: [['if (hex(await crypto.subtle.digest("SHA-256", b)) !== t.sha256) throw new Error("Teil " + (i + 1) + ": Prüfsumme stimmt nicht");', ""]],
    proben: ["browser"], erwartet: /ein kaputter Teil: 502/ },
  { name: "ABSPIEL: außerhalb wird nicht mehr mit 416 beantwortet",
    datei: "assets/abspielen-kern.js",
    ersetze: [['return new Response(null, { status: 416, headers: Object.assign({ "Content-Range": "bytes */" + gesamt }, typ) });', 'return new Response("", { status: 200 });']],
    proben: ["browser"], erwartet: /außerhalb: 416/ },
  { name: "ABSPIEL: der Kern legt Teile in die Cache Storage",
    datei: "assets/abspielen-kern.js",
    ersetze: [["        return b;\n", '        caches.open("fp-videos-abspiel").then(function (c) { c.put(adr, new Response(b.slice())); });\n        return b;\n']],
    proben: ["smoke", "browser"], erwartet: /legt nichts in die Cache Storage|liegen in keinem Vorrat/ },
  { name: "ABSPIEL: keine Grenze für Teile im Arbeitsspeicher",
    datei: "assets/abspielen-kern.js",
    ersetze: [["var TEIL_MAX = 3;", "var TEIL_MAX = 99;"]],
    proben: ["smoke"], erwartet: /höchstens drei Teile/ },
  { name: "ABSPIEL: die Warnung zur falschen Kennung wird überschrieben",
    datei: "assets/abspielen.js",
    ersetze: [['const davor = meldung.dataset.art === "warn" ? meldung.textContent + " " : "";', 'const davor = "";']],
    proben: ["browser"], erwartet: /unbekannte Kennung in der Adresse/ },
  { name: "ABSPIEL: der Worker kennt die Abspiel-Adresse nicht mehr",
    datei: "sw.js",
    ersetze: [["if (abs) { e.respondWith(self.FPAbspielKern.antwort(req, abs[1], new URL(\"./\", self.registration.scope).href)); return; }", ""]],
    proben: ["smoke", "browser"], erwartet: /beantwortet die Abspiel-Adresse|der Spieler kennt die Länge/ },
  { name: "ABSPIEL: ⏩ springt nicht",
    datei: "assets/abspielen.js",
    ersetze: [["vor.addEventListener(\"click\", () => springe(vid.currentTime + 10));", ""]],
    proben: ["browser"], erwartet: /⏩ springt 10 s vor/ },
  /* ── Kapitel (Klaus 2027-01-01) ── */
  { name: "KAPITEL: ein Tipp auf ein Kapitel springt nicht",
    datei: "assets/abspielen.js",
    ersetze: [["if (vid.readyState < 1) wunsch = k.t; else { wunsch = -1; springe(k.t); }", "if (vid.readyState < 1) wunsch = k.t; else { wunsch = -1; }"]],
    proben: ["browser"], erwartet: /KAPITEL: ein Tipp springt an die Zeit des Kapitels/ },
  { name: "KAPITEL: ein Tipp springt, spielt aber nicht",
    datei: "assets/abspielen.js",
    ersetze: [["(spiele und „waiting“). */\n    spiele();", "(spiele und „waiting“). */"]],
    proben: ["browser"], erwartet: /KAPITEL: … und spielt/ },
  { name: "KAPITEL: das laufende Kapitel wird nicht hervorgehoben",
    datei: "assets/abspielen.js",
    ersetze: [['if (n === i) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");', 'b.removeAttribute("aria-current");']],
    proben: ["browser"], erwartet: /KAPITEL: das laufende Kapitel ist hervorgehoben/ },
  { name: "KAPITEL: die Leiste rollt nicht mit, das laufende Kapitel bleibt außer Sicht",
    datei: "assets/abspielen.js",
    ersetze: [["if (i >= 0 && Date.now() >= handBis) insBild(kapKnoepfe[i]);", ""]],
    proben: ["browser"], erwartet: /KAPITEL: das laufende Kapitel rollt von selbst ins Bild/ },
  { name: "KAPITEL: statt nur der Leiste rollt die ganze Seite mit (scrollIntoView)",
    datei: "assets/abspielen.js",
    ersetze: [['kapLeiste.scrollTo({ left: links, behavior: ruhig ? "auto" : "smooth" });', 'b.scrollIntoView({ inline: "center", block: "center" });']],
    proben: ["smoke", "browser"], erwartet: /KAPITEL: dabei rollt nur die Leiste|KAPITEL: abspielen\.js rollt nur die Leiste/ },
  { name: "KAPITEL: bei „weniger Bewegung“ gleitet die Leiste trotzdem",
    datei: "assets/abspielen.js",
    ersetze: [['behavior: ruhig ? "auto" : "smooth"', 'behavior: "smooth"']],
    proben: ["browser"], erwartet: /KAPITEL: weniger Bewegung — die Leiste gleitet nicht/ },
  { name: "KAPITEL: wer selbst in der Leiste rollt, dem wird sie weggezogen",
    datei: "assets/abspielen.js",
    ersetze: [["i >= 0 && Date.now() >= handBis", "i >= 0"]],
    proben: ["browser"], erwartet: /KAPITEL: wer gerade selbst in der Leiste rollt/ },
  { name: "KAPITEL: die Seite nimmt eine Liste mit absteigenden Zeiten an",
    datei: "assets/abspielen.js",
    ersetze: [["if (k.t < 0 || k.t <= davor || k.t >= ende) return [];", "if (k.t < 0 || k.t >= ende) return [];"]],
    proben: ["smoke", "browser"], erwartet: /KAPITEL: abgewiesen von Werkzeug und Seite: absteigende Zeiten|KAPITEL: eine verdorbene Liste/ },
  { name: "KAPITEL: die Seite prüft die Kennung eines Kapitels nicht",
    datei: "assets/abspielen.js",
    ersetze: [['if (typeof k.id !== "string" || !KENNUNG.test(k.id) || kennungen.has(k.id)) return [];', ""]],
    proben: ["smoke"], erwartet: /KAPITEL: abgewiesen von Werkzeug und Seite: Kennung fehlt/ },
  { name: "KAPITEL: die Grenzen von Seite und Werkzeug laufen auseinander",
    datei: "assets/abspielen.js",
    ersetze: [["const KAPITEL_MAX = 40, KAPITEL_TITEL_MAX = 32;", "const KAPITEL_MAX = 40, KAPITEL_TITEL_MAX = 64;"]],
    proben: ["smoke"], erwartet: /KAPITEL: Seite und Werkzeug haben dieselben Grenzen/ },
  { name: "KAPITEL: der Titel eines Kapitels geht über innerHTML",
    datei: "assets/abspielen.js",
    ersetze: [["t.textContent = k.titel;", "t.innerHTML = k.titel;"]],
    proben: ["smoke", "browser"], erwartet: /abspielen\.js setzt Texte nie über innerHTML|KAPITEL: ein Titel mit Markup steht als Text da/ },
  { name: "KAPITEL: beim Sprung in einen ungeladenen Teil stehen keine Warte-Punkte",
    datei: "assets/abspielen.js",
    ersetze: [["    if (vid.readyState < 3) zeigeWarte(true);\n", ""],
              ['vid.addEventListener("waiting", () => { zeigeWarte(true); melde("Lädt kurz vor …"); });', 'vid.addEventListener("waiting", () => { melde("Lädt kurz vor …"); });']],
    proben: ["browser"], erwartet: /KAPITEL: Sprung in einen ungeladenen Teil — die Warte-Punkte stehen/ },
  { name: "KAPITEL: ein Tipp vor dem ersten Bild geht verloren (die gemerkte Stelle wird nie ausgeführt)",
    datei: "assets/abspielen.js",
    ersetze: [["if (w < vid.duration) springe(w);", ""]],
    proben: ["browser"], erwartet: /KAPITEL: Tipp vor dem ersten Bild — sobald die Länge da ist/ },
  { name: "KAPITEL: Stopp vergisst die gemerkte Stelle nicht, das Video springt später doch",
    datei: "assets/abspielen.js",
    ersetze: [['stopp.addEventListener("click", () => { wunsch = -1; vid.pause();', 'stopp.addEventListener("click", () => { vid.pause();']],
    proben: ["browser"], erwartet: /KAPITEL: Stopp vor dem ersten Bild vergisst den gemerkten Sprung/ },
  { name: "KAPITEL: Stopp, bevor der Teil da war, meldet einen Fehler",
    datei: "assets/abspielen.js",
    ersetze: [['      if (e && e.name === "AbortError") return;\n', ""]],
    proben: ["browser"], erwartet: /KAPITEL: Stopp, bevor der Teil da war, ist kein Fehler/ },
  { name: "KAPITEL: Stopp lässt die Warte-Punkte stehen",
    datei: "assets/abspielen.js",
    ersetze: [['springe(0); zeigeWarte(false, true); adresse("");', 'springe(0); adresse("");']],
    proben: ["browser"], erwartet: /KAPITEL: Stopp — die Warte-Punkte gehen sofort weg/ },
  { name: "KAPITEL: die Pfeiltasten wechseln das Kapitel nicht",
    datei: "assets/abspielen.js",
    ersetze: [["tabZiel(n); kapKnoepfe[n].focus();", ""]],
    proben: ["browser"], erwartet: /KAPITEL: Pfeil rechts setzt den Fokus auf das nächste Kapitel/ },
  { name: "KAPITEL: jeder Knopf ist ein eigener Halt in der Tab-Folge",
    datei: "assets/abspielen.js",
    ersetze: [["function tabZiel(n) { kapKnoepfe.forEach((b, i) => { b.tabIndex = i === n ? 0 : -1; }); }", "function tabZiel(n) { kapKnoepfe.forEach((b) => { b.tabIndex = 0; }); }"]],
    proben: ["browser"], erwartet: /KAPITEL: die Leiste ist EIN Halt in der Tab-Folge/ },
  { name: "KAPITEL: auf dem Zeitbalken sitzen keine Marken",
    datei: "assets/abspielen.js",
    ersetze: [["marken.appendChild(m);", ""]],
    proben: ["browser"], erwartet: /KAPITEL: auf dem Zeitbalken sitzt je Kapitelgrenze eine Marke/ },
  { name: "KAPITEL: die Marken rechnen ohne die Breite des Griffs und sitzen daneben",
    datei: "assets/stil.css",
    ersetze: [["left: calc(var(--daumen) / 2 + (100% - var(--daumen)) * var(--f, 0));", "left: calc(100% * var(--f, 0));"]],
    proben: ["browser"], erwartet: /KAPITEL: jede Marke sitzt dort, wo die Mitte des Griffs/ },
  { name: "KAPITEL: die Knöpfe sind zu niedrig für den Finger",
    datei: "assets/stil.css",
    ersetze: [["min-height: 48px; min-width: 72px; max-width: min(320px, 88vw); padding: 6px 14px;", "min-height: 30px; min-width: 72px; max-width: min(320px, 88vw); padding: 0 14px;"]],
    proben: ["browser"], erwartet: /KAPITEL: jeder Knopf ist mindestens 44 px hoch/ },
  { name: "KAPITEL: ein Titel mit vollen 32 Zeichen wird bei 360 px abgeschnitten",
    datei: "assets/stil.css",
    ersetze: [["max-width: min(320px, 88vw); padding: 6px 14px;", "max-width: min(280px, 78vw); padding: 6px 14px;"]],
    proben: ["browser"], erwartet: /KAPITEL: bei 360 px wird kein Titel abgeschnitten/ },
  { name: "KAPITEL: die Leiste lässt die Seite bei 360 px waagerecht rollen",
    datei: "assets/stil.css",
    ersetze: [["  overflow-x: auto; overscroll-behavior-x: contain; scroll-padding-inline: 28px;\n", "  overscroll-behavior-x: contain; scroll-padding-inline: 28px;\n"],
              [".spieler { min-width: 0; }\n", ""]],
    proben: ["browser"], erwartet: /KAPITEL: bei 360 px rollt die Leiste in sich/ },
  { name: "KAPITEL: die Leiste steht auch ohne Kapitel da",
    datei: "abspielen.html",
    ersetze: [['aria-labelledby="ab-kapitel-kopf" hidden>', 'aria-labelledby="ab-kapitel-kopf">']],
    proben: ["smoke", "browser"], erwartet: /KAPITEL: abspielen\.html trägt die Leiste verborgen|KAPITEL: ohne Kapitel bleibt die Leiste verborgen/ },
  { name: "KAPITEL: Sprungadresse — das Kapitel aus der Adresse wird nicht vorgewählt",
    datei: "assets/abspielen.js",
    ersetze: [["if (treffer) return treffer.t;", ""]],
    proben: ["browser"], erwartet: /KAPITEL: Sprungadresse \?kapitel= — die Stelle ist vorgewählt/ },
  { name: "KAPITEL: Sprungadresse — t wird nicht gelesen",
    datei: "assets/abspielen.js",
    ersetze: [["return t && /^\\d{1,6}(\\.\\d{1,3})?$/.test(t) ? Number(t) : 0;", "return 0;"]],
    proben: ["browser"], erwartet: /KAPITEL: Sprungadresse \?t= — die Sekunde ist vorgewählt/ },
  { name: "KAPITEL: Sprungadresse — ein Tipp schreibt die Adresse nicht mit",
    datei: "assets/abspielen.js",
    ersetze: [["    adresse(k.id);\n", ""]],
    proben: ["browser"], erwartet: /KAPITEL: Sprungadresse — ein Tipp schreibt die Adresse mit/ },
  { name: "KAPITEL: Sprungadresse — der Name des Parameters ändert sich (abschnitt statt kapitel)",
    datei: "assets/abspielen.js",
    ersetze: [['const k = suche.get("kapitel"), t = suche.get("t");', 'const k = suche.get("abschnitt"), t = suche.get("t");']],
    proben: ["smoke", "browser"], erwartet: /KAPITEL: Sprungadresse — die zugesagten Namen|KAPITEL: Sprungadresse \?kapitel=/ },
  { name: "KAPITEL: das Werkzeug nimmt absteigende Zeiten an",
    datei: "tools/video-aufnehmen.mjs",
    ersetze: [["    if (t <= davor) return nein(`${nr} (${t} s) beginnt nicht nach dem Kapitel davor (${davor} s) — die Zeiten müssen aufsteigen`);\n", ""]],
    proben: ["smoke"], erwartet: /KAPITEL: abgewiesen von Werkzeug und Seite: absteigende Zeiten/ },
  { name: "KAPITEL: das Werkzeug nimmt ein Kapitel hinter dem Ende des Videos an",
    datei: "tools/video-aufnehmen.mjs",
    ersetze: [["    if (t >= dauer) return nein(`${nr} beginnt bei ${t} s — das Video ist nur ${dauer} s lang`);\n", ""]],
    proben: ["smoke"], erwartet: /KAPITEL: abgewiesen von Werkzeug und Seite: ein Kapitel hinter dem Ende/ },
  { name: "KAPITEL: das Werkzeug lässt dieselbe Kennung zweimal durch",
    datei: "tools/video-aufnehmen.mjs",
    ersetze: [["    if (kennungen.has(k.id)) return nein(`${nr}: die Kennung „${k.id}“ kommt zweimal vor — sie muss je Video eindeutig sein`);\n", ""]],
    proben: ["smoke"], erwartet: /KAPITEL: abgewiesen von Werkzeug und Seite: dieselbe Kennung zweimal/ },
  { name: "KAPITEL: --ersetzen lässt die Kapitel still fallen",
    datei: "tools/video-aufnehmen.mjs",
    ersetze: [['if (alteKapitel && a.kapitel === undefined && !a["ohne-kapitel"]) {', "if (false) {"]],
    proben: ["smoke"], erwartet: /KAPITEL: --ersetzen bei einem Video mit Kapiteln verlangt/ },
  { name: "KAPITEL: das Werkzeug schreibt die Teile, bevor es die Kapitel prüft",
    datei: "tools/video-aufnehmen.mjs",
    ersetze: [["    kapitel = p.kapitel;\n  }\n\n  if (existsSync(ordner)) rmSync(ordner, { recursive: true });\n  mkdirSync(ordner, { recursive: true });\n  const z = zerlegen(quelle, ordner, laengen);\n",
               "    kapitel = p.kapitel;\n  }\n"],
              ["  const m = messen(quelle);\n  let kapitel = [];\n", "  if (existsSync(ordner)) rmSync(ordner, { recursive: true });\n  mkdirSync(ordner, { recursive: true });\n  const z = zerlegen(quelle, ordner, laengen);\n  const m = messen(quelle);\n  let kapitel = [];\n"]],
    proben: ["smoke"], erwartet: /KAPITEL: ein Kapitel hinter dem Ende: abgelehnt, BEVOR etwas geschrieben wird/ },
  { name: "KAPITEL: die Warnung zum unbekannten Video wird von „Bereit.“ überschrieben",
    datei: "assets/abspielen.js",
    ersetze: [['if (meldung.dataset.art === "fehler" || ((meldung.dataset.art === "warn" || meldung.dataset.art === "gut") && vid.paused)) return;', 'if (meldung.dataset.art === "fehler") return;']],
    proben: ["browser"], erwartet: /KAPITEL: die Warnung „Das gefragte Video gibt es nicht“ bleibt stehen/ },
  /* ── Umleitung alter Kennungen (HS-VIDEO 2027-01-01) ── */
  { name: "UMLEITUNG: der Abspieler leitet auch eine Kennung um, die noch in der Liste steht",
    datei: "assets/abspielen.js",
    ersetze: [['if (typeof gefragt !== "string" || !KENNUNG.test(gefragt) || kennt(gefragt)) return null;', 'if (typeof gefragt !== "string" || !KENNUNG.test(gefragt)) return null;']],
    proben: ["smoke", "browser"], erwartet: /UMLEITUNG: Listenseite und Abspieler tragen dieselbe Funktion|UMLEITUNG: eine Kennung, die noch in der Liste steht, wird NICHT umgeleitet/ },
  { name: "UMLEITUNG: beide Seiten leiten auch eine Kennung um, die noch in der Liste steht",
    datei: "assets/abspielen.js",
    ersetze: [['if (typeof gefragt !== "string" || !KENNUNG.test(gefragt) || kennt(gefragt)) return null;', 'if (typeof gefragt !== "string" || !KENNUNG.test(gefragt)) return null;']],
    dazu: [{ datei: "assets/laden.js", ersetze: [['if (typeof gefragt !== "string" || !KENNUNG.test(gefragt) || kennt(gefragt)) return null;', 'if (typeof gefragt !== "string" || !KENNUNG.test(gefragt)) return null;']] }],
    proben: ["smoke", "browser"], erwartet: /UMLEITUNG: keine Umleitung, wenn die alte Kennung steht noch in der Liste|UMLEITUNG: eine Kennung, die noch in der Liste steht/ },
  { name: "UMLEITUNG: beide Seiten folgen einer Umleitung auf ein Ziel, das nicht in der Liste steht",
    datei: "assets/abspielen.js",
    ersetze: [['return typeof ziel === "string" && KENNUNG.test(ziel) && ziel !== gefragt && kennt(ziel) ? ziel : null;', 'return typeof ziel === "string" && KENNUNG.test(ziel) && ziel !== gefragt ? ziel : null;']],
    dazu: [{ datei: "assets/laden.js", ersetze: [['return typeof ziel === "string" && KENNUNG.test(ziel) && ziel !== gefragt && kennt(ziel) ? ziel : null;', 'return typeof ziel === "string" && KENNUNG.test(ziel) && ziel !== gefragt ? ziel : null;']] }],
    proben: ["smoke"], erwartet: /UMLEITUNG: keine Umleitung, wenn das Ziel steht nicht in der Liste/ },
  { name: "UMLEITUNG: der Abspieler fragt die Umleitung gar nicht",
    datei: "assets/abspielen.js",
    ersetze: [["const ersetztDurch = umleitungZiel(liste, gefragt, (id) => videos.some((x) => x.id === id));", "const ersetztDurch = null;"]],
    proben: ["browser"], erwartet: /UMLEITUNG: abspielen\.html\?id=<alt> zeigt die neue Fassung/ },
  { name: "UMLEITUNG: der Abspieler sagt nicht, dass das Video ersetzt wurde",
    datei: "assets/abspielen.js",
    ersetze: [['      melde("Dieses Video wurde durch eine neue Fassung ersetzt.", "gut");\n', ""]],
    proben: ["smoke", "browser"], erwartet: /UMLEITUNG: beide Seiten sagen denselben Satz|UMLEITUNG: der Abspieler sagt/ },
  { name: "UMLEITUNG: der Satz im Abspieler wird von „Bereit.“ überschrieben",
    datei: "assets/abspielen.js",
    ersetze: [['(meldung.dataset.art === "warn" || meldung.dataset.art === "gut") && vid.paused', 'meldung.dataset.art === "warn" && vid.paused']],
    proben: ["browser"], erwartet: /UMLEITUNG: der Abspieler sagt/ },
  { name: "UMLEITUNG: kapitel und t gehen nicht mit zur neuen Fassung",
    datei: "assets/abspielen.js",
    ersetze: [["const stelle = !gefragt || v.id === gefragt || ersetztDurch ? startStelle(new URLSearchParams(location.search)) : 0;", "const stelle = !gefragt || v.id === gefragt ? startStelle(new URLSearchParams(location.search)) : 0;"]],
    proben: ["browser"], erwartet: /UMLEITUNG: kapitel geht mit/ },
  { name: "UMLEITUNG: die Adresse im Abspieler bleibt auf der alten Kennung",
    datei: "assets/abspielen.js",
    ersetze: [['        u.searchParams.set("id", v.id);\n        try { history.replaceState(history.state, "", u); } catch (e) { /* die Adresse bleibt, die neue Fassung steht trotzdem da */ }\n', ""]],
    proben: ["browser"], erwartet: /UMLEITUNG: die Adresse zeigt danach auf die neue Kennung/ },
  { name: "UMLEITUNG: die Listenseite fragt die Umleitung für ?laden= nicht",
    datei: "assets/laden.js",
    ersetze: [["var ladenNeu = umleitungZiel(d, gewuenscht, kennt), ankerNeu = umleitungZiel(d, anker, kennt);", "var ladenNeu = null, ankerNeu = umleitungZiel(d, anker, kennt);"]],
    proben: ["browser"], erwartet: /UMLEITUNG: index\.html\?laden=<alt> lädt die neue Fassung/ },
  { name: "UMLEITUNG: die Listenseite fragt die Umleitung für den Anker nicht",
    datei: "assets/laden.js",
    ersetze: [["var ladenNeu = umleitungZiel(d, gewuenscht, kennt), ankerNeu = umleitungZiel(d, anker, kennt);", "var ladenNeu = umleitungZiel(d, gewuenscht, kennt), ankerNeu = null;"]],
    proben: ["browser"], erwartet: /UMLEITUNG: nur der Anker #video-<alt>/ },
  { name: "UMLEITUNG: an der Karte steht kein Satz",
    datei: "assets/laden.js",
    ersetze: [["        neu.el.insertBefore(hinweis, neu.el.firstChild);\n", ""]],
    proben: ["browser"], erwartet: /UMLEITUNG: an der Karte der neuen Fassung steht derselbe Satz/ },
  { name: "UMLEITUNG: das Werkzeug trägt eine Umleitung auf ein Ziel ein, das nicht in der Liste steht",
    datei: "tools/video-aufnehmen.mjs",
    ersetze: [["  if (!videos.some((v) => v.id === neu)) return nein(`das Ziel „${neu}“ steht nicht in der Liste — eine Umleitung dorthin liefe ins Leere`);\n", ""]],
    proben: ["smoke"], erwartet: /UMLEITUNG: das Werkzeug lehnt ab, wenn das Ziel steht nicht in der Liste/ },
  { name: "UMLEITUNG: das Werkzeug lässt eine Kette zu",
    datei: "tools/video-aufnehmen.mjs",
    ersetze: [["  if (Object.prototype.hasOwnProperty.call(u, neu)) return nein(`„${neu}“ wird selbst umgeleitet (nach „${u[neu]}“) — keine Kette; trag das Ziel direkt ein`);\n", ""]],
    proben: ["smoke"], erwartet: /UMLEITUNG: das Werkzeug lehnt ab, wenn das Ziel wird selbst umgeleitet/ },
  { name: "VERSION2: abspielen.html holt stil.css?v=4, der Vorrat kennt ?v=5",
    datei: "abspielen.html",
    ersetze: [['href="assets/stil.css?v=5"', 'href="assets/stil.css?v=4"']],
    proben: ["smoke"], erwartet: /abspielen\.html: jede \?v=-Adresse steht wortgleich im Vorrat/ }
];

function zaehle(text, anker) { let n = 0, i = 0; while ((i = text.indexOf(anker, i)) !== -1) { n++; i += anker.length; } return n; }

const faelle = FAELLE.filter((f) => !NUR_FALL || f.name.startsWith(NUR_FALL))
  .filter((_f, i) => !NUR_TEIL || i % Number(NUR_TEIL[2]) === Number(NUR_TEIL[1]) - 1);
if (!faelle.length) { console.log("Kein Fall passt zu NUR_FALL=" + NUR_FALL); process.exit(2); }

/* ── 1 · Anker: jeder muss genau einmal in seiner Datei stehen ── */
let tot = 0;
const stellen = (f) => [{ datei: f.datei, ersetze: f.ersetze }].concat(f.dazu || []);
for (const f of faelle) {
  for (const st of stellen(f)) {
    const text = readFileSync(join(WURZEL, st.datei), "utf8");
    for (const [anker] of st.ersetze) {
      const n = zaehle(text, anker);
      if (n !== 1) { tot++; console.log(`  ✗ TOTER ANKER (${n}×): ${f.name}\n      ${st.datei}: ${anker}`); }
    }
  }
}
const anker = faelle.reduce((s, f) => s + stellen(f).reduce((n, st) => n + st.ersetze.length, 0), 0);
console.log(`${anker} Anker in ${faelle.length} Fällen geprüft, ${tot} tot`);
if (NUR_ANKER || tot) process.exit(tot ? 1 : 0);

/* ── 2 · Wegwerf-Kopie ── */
const tmp = mkdtempSync(join(tmpdir(), "fp-videos-gegenprobe-"));
const kopie = join(tmp, "depot");
cpSync(WURZEL, kopie, { recursive: true, filter: (q) => !q.includes(`${WURZEL}/.git`) && !q.includes("/node_modules") });

function fahre(probe) {
  const r = spawnSync(NODE, [join(kopie, "tests", probe + ".mjs")], { cwd: kopie, encoding: "utf8", timeout: 600000, maxBuffer: 64 << 20 });
  const aus = (r.stdout || "") + (r.stderr || "");
  return { code: r.status, aus, rot: aus.split("\n").filter((z) => z.includes("✗ ROT:")), stumm: /⊘ nicht lauffähig/.test(aus) };
}

try {
  /* Ausgangslage: ohne Eingriff muss alles grün sein, sonst misst kein Fall etwas */
  const proben = [...new Set(faelle.flatMap((f) => f.proben))];
  for (const p of proben) {
    const r = fahre(p);
    if (r.code !== 0) {
      console.log(`Ausgangslage: ${p} ist schon OHNE Eingriff nicht grün (Rückgabe ${r.code}) — abgebrochen.\n` + r.rot.join("\n"));
      process.exit(2);
    }
  }
  console.log("Ausgangslage grün: " + proben.join(", "));

  const zahl = { gefangen: 0, falsch: 0, blind: 0 };
  for (const f of faelle) {
    /* jede Stelle des Falls: Datei lesen, ersetzen; unverändert heißt toter Anker */
    const vorher = stellen(f).map((st) => {
      const pfad = join(kopie, st.datei), alt = readFileSync(pfad, "utf8");
      let neu = alt;
      for (const [a, e] of st.ersetze) neu = neu.replace(a, () => e);
      return { pfad, alt, neu };
    });
    if (vorher.some((x) => x.neu === x.alt)) { tot++; console.log(`  ✗ TOTER ANKER: ${f.name} — eine Datei hat sich nicht geändert`); continue; }
    for (const x of vorher) writeFileSync(x.pfad, x.neu);
    let rot = [], stumm = false;
    try {
      for (const p of f.proben) { const r = fahre(p); rot = rot.concat(r.rot); stumm = stumm || r.stumm; }
    } finally { for (const x of vorher) writeFileSync(x.pfad, x.alt); }
    if (!rot.length) {
      zahl.blind++; console.log(`  ✗ BLIND: ${f.name}` + (stumm ? " (eine Probe war nicht lauffähig)" : ""));
    } else if (rot.some((z) => f.erwartet.test(z))) {
      zahl.gefangen++; console.log(`  ✓ gefangen: ${f.name}\n      ${rot.find((z) => f.erwartet.test(z)).trim()}` + (rot.length > 1 ? `  (+${rot.length - 1} weitere rote Zeile(n))` : ""));
    } else {
      zahl.falsch++; console.log(`  ✗ AUS FALSCHEM GRUND: ${f.name}\n      ` + rot.map((z) => z.trim()).join("\n      "));
    }
  }
  console.log(`\n${zahl.gefangen} gefangen · ${zahl.blind} blind · ${zahl.falsch} aus falschem Grund · ${tot} tote Anker`);
  process.exitCode = zahl.blind || zahl.falsch || tot ? 1 : 0;
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
