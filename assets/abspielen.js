/* Videos · family-projekt.de — Abspielen.
 *
 * Klaus 2026-10-05: „dass wir das dann laufen lassen können, mit einer Zeit, wie
 * jedes Video auch mit Stoppen, mit Weitermachen, mit Weiter vor, Weiter zurück.
 * Während des Abspielens soll das Video laden und wenn die Zeit nicht reicht,
 * soll es kurz vorladen."
 *
 * Das Video selbst kommt aus dem Service-Worker (sw.js): videos/<id>/abspielen.mp4
 * gibt es nicht als Datei, der Worker setzt es Teil für Teil aus den geprüften
 * Stücken zusammen. Diese Seite wartet deshalb, bis der Worker die Seite steuert,
 * und sagt es, wenn er das nicht tut. Texte nur über textContent.
 *
 * Was auf einer anderen Seite anders wäre, steht als Marke am <html>, nie im Code
 * (nach family-project kopiert sind nur abspielen-kern.js und abspielen-rahmen.js,
 * diese Datei nicht — gemessen 2027-01-01):
 *   data-video-quelle  wo videos.json und die Teile liegen (Vorgabe: hier)
 *   data-video-weg     die Abspiel-Adresse, {id} wird ersetzt
 *   data-video-sw      der Worker, der sie bedient (Vorgabe: sw.js)
 *   data-video-laden   wohin „Herunterladen" führt, {id} wird ersetzt
 *
 * Kapitel (Klaus 2027-01-01: „Zum Beispiel Scan, ein Button, dann springt es zu
 * dem Punkt im Video, wo es das nochmal erklärt … wie ein Handbuch als Video"):
 * trägt der Eintrag in videos.json `kapitel` ([{ t, titel }], vom Werkzeug
 * geprüft), steht unter dem Zeitbalken eine Leiste mit einem Knopf je Kapitel,
 * und auf dem Zeitbalken sitzen Marken. Ohne Kapitel bleibt die Seite wie zuvor.
 *
 * Sprungadressen — eine ZUGESAGTE SCHNITTSTELLE (CLAUDE.md): Apps tragen sie fest
 * in sich („Hilfe" → dieses Kapitel). Die Form wird nicht mehr geändert.
 *   abspielen.html?id=<video>&kapitel=<kapitel-kennung>   das Kapitel ist vorgewählt
 *   abspielen.html?id=<video>&t=<sekunden>                die Sekunde ist vorgewählt
 * Stehen beide da, gilt das Kapitel; kennt die Seite es nicht, gilt t; sonst
 * beginnt das Video von vorn — ohne Fehlermeldung. Vorgewählt heißt: die Stelle
 * steht, der Knopf ist hervorgehoben, ▶ startet dort. Kein Selbststart.
 *
 * Fassungen (HS-VIDEO 2027-01-01: „eine Auswahl 1080p · 720p · 480p mit
 * Dateigröße, Wechsel an derselben Stelle, und „Herunterladen“ für die gewählte
 * Fassung"): verbindet videos.json mehrere Einträge als Fassungen desselben
 * Videos (`fassungVon`, `stufe`, vom Werkzeug geschrieben), steht über
 * „Herunterladen" eine Wahl. Jede Fassung ist ein eigener Eintrag mit eigener
 * Kennung; ?id= nennt, welche gezeigt wird. Ohne Fassungen bleibt die Seite wie zuvor.
 *
 * Abschnitt-Modus (Klaus 2027-01-01: „in den Apps auf jeder Seite eine kleine
 * Kamera, die genau das passende Kapitel zeigt") — ebenfalls ZUGESAGT:
 *   abspielen.html?id=<video>&kapitel=<kapitel-kennung>&abschnitt=1
 * Das Kapitel ist vorgewählt (kein Selbststart), ▶ spielt es und hält an seinem
 * Ende: 1,4 s vor dem Beginn des nächsten Kapitels, beim letzten am Ende des
 * Films. Dann „Nochmal", „Weiter" (das nächste Kapitel, wieder als Abschnitt),
 * „Ganzes Video" (Modus aus, ab hier weiter). Die Ansicht ist knapp: Titel des
 * Kapitels, Video, Bedienung. Ohne abschnitt=1 bleibt alles wie zuvor; kennt die
 * Seite das Kapitel nicht, ebenso (ganzes Video, ohne Fehlermeldung). */
(function () {
  "use strict";
  const KENNUNG = /^[a-z0-9][a-z0-9-]{1,59}$/;
  const $ = (s) => document.getElementById(s);
  const meldung = $("ab-meldung"), spieler = $("spieler"), vid = $("ab-video");
  const zeit = $("ab-zeit"), uhr = $("ab-uhr"), vorrat = $("ab-vorrat"), warte = $("ab-warte");
  const spielen = $("ab-spielen"), stopp = $("ab-stopp"), zur = $("ab-zurueck"), vor = $("ab-vor");
  const ton = $("ab-ton"), voll = $("ab-voll"), laden = $("ab-laden");
  /* Fehlt eines dieser vier (eine ältere abspielen.html, die der Browser noch hält),
     läuft die Seite wie ohne Kapitel weiter. */
  const kapRahmen = $("ab-kapitel"), kapLeiste = $("ab-kapitel-leiste"), balken = $("ab-zeitbalken"), marken = $("ab-marken");
  /* Ebenso die Wahl der Fassung: fehlt sie in der Seite, läuft alles wie ohne Fassungen. */
  const fasRahmen = $("ab-fassungen"), fasWahl = $("ab-fassung-wahl");
  /* Schlanke Ansicht für einen Rahmen (HS-VIDEO 2 2027-01-01) — ZUGESAGT: …&rahmen=1 zeigt nur den Abspieler
     (kein Kopf, kein Titel, keine Beschreibung, kein Fußtext), mit und ohne kapitel/abschnitt. …&start=1 dazu
     verlangt einen Selbststart-Versuch — nur in einem Rahmen: dort ist der Tipp auf das Vorschaubild der Gastseite
     schon geschehen. Verweigert der Browser ihn, bleibt es still beim Knopf. Steht die Seite in einem Rahmen,
     meldet sie der Gastseite { quelle: "fp-video", art: "bereit" | "fehler" | "ende", video, kapitel } (postMessage). */
  const RAHMEN = new URLSearchParams(location.search).get("rahmen") === "1";
  const IM_RAHMEN = window.top !== window.self;
  if (RAHMEN) document.documentElement.setAttribute("data-rahmen", "");
  /* Im Rahmen steht die ganze Bedienung in EINER schmalen Zeile unter dem Bild (Klaus 2027-01-01 zum kleinen Fenster in
     den Apps: „Die Knöpfe sind riesig, die Bedienknöpfe. Normal in der Höhe zu fett.“): ▶, Uhr, Regler, Ton, Vollbild —
     in der Seite selbst, damit Tastatur und Auge dieselbe Reihenfolge haben. Die Knöpfe zeigen nur ihr Zeichen
     (data-zeichen, gezeichnet in stil.css); ihr Text bleibt stehen und ist der Name für Vorleser. */
  if (RAHMEN && balken) {
    const zeile = document.createElement("div");
    zeile.className = "rahmen-zeile";
    [spielen, ton, voll].forEach((b) => { b.className = "rahmen-knopf"; });
    voll.dataset.zeichen = "voll"; voll.title = "Vollbild";
    balken.parentNode.insertBefore(zeile, balken);
    zeile.append(spielen, uhr, balken, ton, voll);
    /* Mit HS-WPP 2 vereinbart (Baustein der Apps: Rahmenhöhe = Breite × 9/16 + 2.5rem): in einem engen Rahmen füllt das
       Bild alles bis auf die Zeile, nichts rollt. Ist darunter Platz für die Kapitel (die Detailseiten von
       family-projekt.de und PWA Toolpoint, das Video-Handbuch der Apps ab Fassung 3: Breite × 9/16 + 100 px), stehen
       sie dort. 56 px = die Reihe der Kapitel; die Qualität darunter darf abgeschnitten sein, die Seite rollt. */
    const eng = () => document.documentElement.toggleAttribute("data-eng", innerHeight < innerWidth * 9 / 16 + zeile.offsetHeight + 56);
    window.addEventListener("resize", eng);
    eng();
  }
  const gesagt = {};
  function sage(art) {
    if (!IM_RAHMEN || (art !== "ende" && gesagt[art])) return;
    gesagt[art] = true;
    /* Dazu nur die Kennung des Videos und die des Kapitels (im Abschnitt: seines, sonst das laufende) — keine weiteren Daten. */
    const k = abschnitt >= 0 ? kapitel[abschnitt] : kapJetzt >= 0 ? kapitel[kapJetzt] : null;
    try { window.parent.postMessage({ quelle: "fp-video", art: art, video: videoKennung || null, kapitel: k ? k.id : null }, "*"); } catch (e) { /* die Gastseite hört nicht zu — die Seite läuft trotzdem */ }
  }
  /* Und der Abschnitt-Modus: ohne seine drei Knöpfe in der Seite gibt es ihn nicht. */
  const abLeiste = $("ab-abschnitt"), abNochmal = $("ab-nochmal"), abWeiter = $("ab-weiter"), abWeiterTitel = $("ab-weiter-titel"), abGanz = $("ab-ganz"), abFilm = $("ab-film");

  const M = document.documentElement.dataset;
  const QUELLE = M.videoQuelle || "";
  const WEG = M.videoWeg || "videos/{id}/abspielen.mp4";
  const SW = M.videoSw || "sw.js";
  const LADEN = M.videoLaden || "index.html?laden={id}#video-{id}";
  const mit = (vorlage, id) => vorlage.split("{id}").join(encodeURIComponent(id));

  function melde(text, art) {
    meldung.textContent = text;
    if (art) meldung.dataset.art = art; else delete meldung.dataset.art;
  }
  function mmss(s) {
    if (!isFinite(s) || s < 0) s = 0;
    const m = Math.floor(s / 60), r = Math.floor(s % 60);
    return m + ":" + String(r).padStart(2, "0");
  }
  function vorgeladenBis() {
    const b = vid.buffered, t = vid.currentTime;
    for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.25 && t <= b.end(i)) return b.end(i);
    return t;
  }

  /* Umleitung einer alten Video-Kennung (HS-VIDEO 2027-01-01: „damit alte Links aus Apps und verschickten
     Seiten nicht ins Leere laufen"). Die Zuordnung steht an EINER Stelle: videos.json → umleitungen { alt: neu },
     geschrieben vom Werkzeug. Sie greift nur, wenn die gefragte Kennung NICHT mehr in der Liste steht und ihr
     Ziel darin steht. Genau ein Schritt, keine Kette; beide Kennungen nach der bekannten Regel. Sonst null —
     dann bleibt alles wie ohne Umleitung. Diese Funktion steht wortgleich in laden.js und abspielen.js. */
  function umleitungZiel(liste, gefragt, kennt) {
    var u = liste && liste.umleitungen;
    if (typeof gefragt !== "string" || !KENNUNG.test(gefragt) || kennt(gefragt)) return null;
    if (!u || typeof u !== "object" || Array.isArray(u) || !Object.prototype.hasOwnProperty.call(u, gefragt)) return null;
    var ziel = u[gefragt];
    return typeof ziel === "string" && KENNUNG.test(ziel) && ziel !== gefragt && kennt(ziel) ? ziel : null;
  }

  /* Fassungen eines Videos (HS-VIDEO 2027-01-01: „eine Auswahl 1080p · 720p · 480p mit Dateigröße“): dasselbe
     Video in mehreren Stufen. videos.json verbindet sie mit zwei Feldern, geschrieben vom Werkzeug: `stufe`
     („720p“) an jeder Fassung und `fassungVon` (die Kennung der Hauptfassung) an jeder weiteren. Gibt die
     Familie zu einer Kennung zurück, die höchste Stufe zuerst — oder [], wenn der Eintrag allein steht oder
     irgendetwas nicht stimmt: dann bleibt jeder Eintrag für sich, wie ohne die Felder. Ganz oder gar nicht.
     Diese Funktion steht wortgleich in laden.js und abspielen.js. */
  var FASSUNGEN_MAX = 6, STUFE = /^[1-9][0-9]{2,3}p$/;
  function fassungenVon(videos, id) {
    var v = videos.filter(function (x) { return x.id === id; })[0];
    if (!v) return [];
    var hauptId = v.fassungVon === undefined ? v.id : v.fassungVon;
    var haupt = videos.filter(function (x) { return x.id === hauptId; })[0];
    if (!haupt || haupt.fassungVon !== undefined) return [];
    var familie = [haupt].concat(videos.filter(function (x) { return x.fassungVon === haupt.id; }));
    if (familie.length < 2 || familie.length > FASSUNGEN_MAX) return [];
    var stufen = {};
    for (var i = 0; i < familie.length; i++) {
      var s = familie[i].stufe;
      if (typeof s !== "string" || !STUFE.test(s) || stufen[s]) return [];
      stufen[s] = true;
    }
    return familie.sort(function (a, b) { return parseInt(b.stufe, 10) - parseInt(a.stufe, 10); });
  }

  /* Der Titel ohne die Stufe (HS-VIDEO 2027-01-01: „die Auflösung weglassen, sobald die Qualitätsknöpfe da sind,
     sie steht ja dort“). Weg fällt genau die eigene Stufe des Eintrags, einmal, samt einem Trennzeichen davor
     („… 2027, 720p)“ · „… · 720p“) oder, steht keins davor, danach („720p · …“); eine leere Klammer geht mit.
     Nur wenn die Stufe als eigenes Wort dasteht — „720p-Qualität“ bleibt. Steht sie nicht im Titel, bleibt er,
     wie er ist. Diese Funktion steht wortgleich in laden.js und abspielen.js. */
  function titelOhneStufe(titel, stufe) {
    if (typeof titel !== "string" || typeof stufe !== "string" || !STUFE.test(stufe)) return titel;
    var m = new RegExp("(^|[\\s(])" + stufe + "(?=$|[\\s),])").exec(titel);
    if (!m) return titel;
    var vor = titel.slice(0, m.index + m[1].length), nach = titel.slice(m.index + m[1].length + stufe.length);
    var ohne = vor.replace(/\s*[,·–—-]\s*$/, "");
    if (ohne !== vor) vor = ohne; else nach = nach.replace(/^\s*[,·–—-]\s*/, "");
    var kurz = (vor + nach).replace(/\(\s*\)/g, "").replace(/\(\s+/g, "(").replace(/\s+([),])/g, "$1").replace(/\s{2,}/g, " ").replace(/^\s+|\s+$/g, "");
    return kurz || titel;
  }

  /* ── Kapitel ──
     Dieselben zwei Grenzen und dieselbe Kennungs-Regel stehen in
     tools/video-aufnehmen.mjs; die Smoke-Probe vergleicht sie. Ganz oder gar nicht:
     stimmt ein Eintrag nicht, gibt es keine Leiste. Unbekannte Felder überliest die
     Seite (das Werkzeug lehnt sie ab) — eine Seite aus dem Vorrat soll eine neuere
     Liste nicht verwerfen. */
  const KAPITEL_MAX = 40, KAPITEL_TITEL_MAX = 32;
  function kapitelAus(v) {
    const roh = v && v.kapitel;
    if (!Array.isArray(roh) || !roh.length || roh.length > KAPITEL_MAX) return [];
    const ende = typeof v.dauer === "number" && isFinite(v.dauer) && v.dauer > 0 ? v.dauer : Infinity;
    const aus = [], kennungen = new Set();
    let davor = -1;
    for (const k of roh) {
      if (!k || typeof k !== "object" || typeof k.t !== "number" || !isFinite(k.t)) return [];
      if (typeof k.id !== "string" || !KENNUNG.test(k.id) || kennungen.has(k.id)) return [];
      kennungen.add(k.id);
      if (k.t < 0 || k.t <= davor || k.t >= ende) return [];
      if (typeof k.titel !== "string") return [];
      const titel = k.titel.trim();
      if (!titel || titel.length > KAPITEL_TITEL_MAX || /[\u0000-\u001f\u007f]/.test(titel)) return [];
      aus.push({ id: k.id, t: k.t, titel: titel });
      davor = k.t;
    }
    return aus;
  }
  /* Das laufende Kapitel: das letzte, das schon begonnen hat; davor keines (-1). */
  function kapitelBei(liste, t) {
    let i = -1;
    for (let n = 0; n < liste.length; n++) { if (liste[n].t <= t + 0.15) i = n; else break; }
    return i;
  }

  let kapitel = [], kapKnoepfe = [], kapJetzt = -2, listenDauer = 0, videoKennung = "", kapHorcht = false;
  /* Eine gemerkte Stelle in Sekunden (-1: keine): ein Sprung, bevor der Spieler die
     Länge kennt. Ausgeführt wird er bei loadedmetadata. */
  let wunsch = -1;
  /* Wer gerade selbst in der Leiste rollt oder tippt, dem wird sie nicht weggezogen. */
  let HAND_MS = 4000, handBis = 0;
  const ruhig = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function tabZiel(n) { kapKnoepfe.forEach((b, i) => { b.tabIndex = i === n ? 0 : -1; }); }
  /* Nur die Leiste rollt, nie die Seite: scrollIntoView zöge die ganze Seite mit,
     sobald die Leiste nicht im Fenster steht — mitten im Lesen weiter unten. */
  function insBild(b) {
    const max = kapLeiste.scrollWidth - kapLeiste.clientWidth;
    const links = Math.max(0, Math.min(max, b.offsetLeft - (kapLeiste.clientWidth - b.offsetWidth) / 2));
    if (Math.abs(links - kapLeiste.scrollLeft) < 2) return;
    kapLeiste.scrollTo({ left: links, behavior: ruhig ? "auto" : "smooth" });
  }
  function raender() {
    const mehr = [];
    if (kapLeiste.scrollLeft > 2) mehr.push("links");
    if (kapLeiste.scrollLeft < kapLeiste.scrollWidth - kapLeiste.clientWidth - 2) mehr.push("rechts");
    if (mehr.length) kapLeiste.setAttribute("data-mehr", mehr.join(" ")); else kapLeiste.removeAttribute("data-mehr");
  }
  function kapitelZeigen(t) {
    if (!kapitel.length) return;
    const i = kapitelBei(kapitel, t);
    if (i === kapJetzt) return;
    kapJetzt = i;
    kapKnoepfe.forEach((b, n) => { if (n === i) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current"); });
    if (!kapLeiste.contains(document.activeElement)) tabZiel(i < 0 ? 0 : i);
    if (i >= 0 && Date.now() >= handBis) insBild(kapKnoepfe[i]);
  }
  /* Die Marken sitzen dort, wo die Mitte des Reglers bei dieser Zeit steht (stil.css rechnet mit --f).
     Bis der Spieler die Länge selbst kennt, gilt die gemessene aus der Liste. */
  function markenSetzen() {
    if (!marken || !balken || !kapitel.length) return;
    const d = isFinite(vid.duration) && vid.duration > 0 ? vid.duration : listenDauer;
    marken.textContent = "";
    balken.setAttribute("data-kapitel", "");
    if (abschnitt >= 0) { marken.hidden = true; return; }   /* im Abschnitt reicht der Regler nur über das Kapitel */
    if (!d) { marken.hidden = true; return; }
    kapitel.forEach((k) => {
      if (!(k.t > 0 && k.t < d)) return;
      const m = document.createElement("i");
      m.style.setProperty("--f", String(k.t / d));
      marken.appendChild(m);
    });
    marken.hidden = false;
  }
  function zuKapitel(i) {
    const k = kapitel[i];
    if (!k) return;
    if (abschnitt >= 0) { abschnittAn(i, true); return; }   /* im Abschnitt-Modus zeigt ein Tipp dieses Kapitel als Abschnitt */
    /* Vor dem ersten Bild kennt der Spieler die Länge noch nicht: der Sprung wird
       gemerkt und ausgeführt, sobald sie da ist (loadedmetadata). */
    if (vid.readyState < 1) wunsch = k.t; else { wunsch = -1; springe(k.t); }
    kapitelZeigen(k.t);
    adresse(k.id);
    if (meldung.dataset.art !== "fehler") melde("Kapitel „" + k.titel + "“ ab " + mmss(k.t) + ".");
    /* Fehlt der Teil noch, stehen die Punkte da, bis er geprüft ankommt (spiele und „waiting“). */
    spiele();
  }
  /* Ein Tipp auf ein Kapitel schreibt die Adresse mit, damit man sie teilen kann. */
  function adresse(kapitelKennung) {
    if (!window.history || !history.replaceState) return;
    const u = new URL(location.href);
    if (kapitelKennung) { u.searchParams.set("id", videoKennung); u.searchParams.set("kapitel", kapitelKennung); }
    else if (!u.searchParams.has("kapitel") && !u.searchParams.has("t")) return;
    else u.searchParams.delete("kapitel");
    u.searchParams.delete("t");
    try { history.replaceState(history.state, "", u); } catch (e) { /* die Adresse bleibt stehen, der Sprung gilt trotzdem */ }
  }
  /* Die Stelle aus der Adresse: erst das Kapitel, sonst t, sonst 0 (von vorn). */
  function startStelle(suche) {
    const k = suche.get("kapitel"), t = suche.get("t");
    const treffer = k ? kapitel.filter((x) => x.id === k)[0] : null;
    if (treffer) return treffer.t;
    return t && /^\d{1,6}(\.\d{1,3})?$/.test(t) ? Number(t) : 0;
  }
  function kapitelBauen(v) {
    if (!kapRahmen || !kapLeiste) return;
    kapitel = kapitelAus(v);
    if (!kapitel.length) return;
    listenDauer = typeof v.dauer === "number" && isFinite(v.dauer) && v.dauer > 0 ? v.dauer : 0;
    kapitel.forEach((k, i) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "kapitel-knopf"; b.tabIndex = i === 0 ? 0 : -1;
      const t = document.createElement("span"); t.className = "kapitel-titel"; t.textContent = k.titel;
      const z = document.createElement("span"); z.className = "kapitel-zeit"; z.textContent = mmss(k.t);
      b.appendChild(t); b.appendChild(z);
      b.addEventListener("click", () => zuKapitel(i));
      kapLeiste.appendChild(b);
      kapKnoepfe.push(b);
    });
    kapRahmen.hidden = false;
    /* Die Zuhörer hängen nur einmal an der Leiste — nach einem Wechsel der Fassung wird sie nur neu gefüllt. */
    if (kapHorcht) { markenSetzen(); raender(); return; }
    kapHorcht = true;
    /* Pfeile wechseln das Kapitel, Pos1 und Ende springen an den Rand; die Leiste ist EIN Halt in der Tab-Folge. */
    kapLeiste.addEventListener("keydown", (e) => {
      const i = kapKnoepfe.indexOf(document.activeElement);
      if (i < 0) return;
      const n = e.key === "ArrowRight" ? Math.min(kapKnoepfe.length - 1, i + 1) : e.key === "ArrowLeft" ? Math.max(0, i - 1)
        : e.key === "Home" ? 0 : e.key === "End" ? kapKnoepfe.length - 1 : -1;
      if (n < 0) return;
      e.preventDefault();
      tabZiel(n); kapKnoepfe[n].focus();
    });
    kapLeiste.addEventListener("focusin", (e) => { const i = kapKnoepfe.indexOf(e.target); if (i >= 0) tabZiel(i); });
    kapLeiste.addEventListener("focusout", (e) => { if (!kapLeiste.contains(e.relatedTarget)) tabZiel(kapJetzt < 0 ? 0 : kapJetzt); });
    ["pointerdown", "wheel", "touchmove", "keydown"].forEach((n) => kapLeiste.addEventListener(n, () => { handBis = Date.now() + HAND_MS; }, { passive: true }));
    kapLeiste.addEventListener("scroll", raender, { passive: true });
    window.addEventListener("resize", raender);
    markenSetzen();
    raender();
  }

  /* Die Leiste leeren: Knöpfe, Marken und der eigene Regler gehen, die Zuhörer bleiben (kapHorcht). */
  function kapitelLeeren() {
    kapitel = []; kapKnoepfe = []; kapJetzt = -2;
    if (kapLeiste) { kapLeiste.textContent = ""; kapLeiste.removeAttribute("data-mehr"); }
    if (kapRahmen) kapRahmen.hidden = true;
    if (marken) { marken.textContent = ""; marken.hidden = true; }
    if (balken) { balken.removeAttribute("data-kapitel"); balken.style.removeProperty("--gespielt"); }
  }

  /* Länge und Stelle, wie die Seite sie zeigt. Solange eine gemerkte Stelle aussteht (Wechsel der Fassung,
     Sprungadresse, Tipp auf ein Kapitel vor dem ersten Bild), ist sie die Stelle; und bis der Spieler die
     Länge selbst kennt, gilt dann die gemessene aus der Liste. So springt der Regler beim Wechsel der
     Fassung nicht kurz auf null. Ohne gemerkte Stelle ist alles wie zuvor. */
  function laengeJetzt() { return isFinite(vid.duration) && vid.duration > 0 ? vid.duration : wunsch >= 0 ? listenDauer : 0; }
  function stelleJetzt() { const d = laengeJetzt(); return wunsch >= 0 ? (d ? Math.min(wunsch, d) : wunsch) : vid.currentTime; }

  /* ── Abschnitt-Modus ──
     Ein Kapitel für sich: abschnitt ist seine Nummer in der Liste (-1: der Modus ist aus). Der Abschnitt reicht
     vom Beginn des Kapitels bis ABSCHNITT_VORHALT Sekunden vor den Beginn des nächsten — das nächste Bild soll am
     Ende nicht hereinwischen. 1,4 s, weil der Übergang in den fünf Erklärvideos bis 1,3 s vor dem eingetragenen
     Beginn anfängt (HS-VIDEO 2 an der echten Seite, 2027-01-01, 30 Bilder je Sekunde: Notizblock bis 1,23 s,
     Workflow PDF Pro 1,27 s, Private Brain Pro rund 1,3 s, beide Akten 0,97 s). Die ersten 0,9 s stammten aus
     einer Messung an drei Entwürfen (0,7 s) — am Notizblock wischte beim Halt schon die nächste Karte herein.
     Beim letzten Kapitel ist das Ende das Ende des Films. */
  const ABSCHNITT_VORHALT = 1.4, ABSCHNITT_AUSKLANG = 0.4;
  let abschnitt = -1, filmTitel = "", abBild = 0;
  function abVon() { const k = kapitel[abschnitt]; return k ? k.t : 0; }
  function abBis() {
    const k = kapitel[abschnitt], naechstes = kapitel[abschnitt + 1];
    if (!k) return 0;
    if (!naechstes) return isFinite(vid.duration) && vid.duration > 0 ? vid.duration : listenDauer;
    return Math.max(k.t + 0.2, naechstes.t - ABSCHNITT_VORHALT);
  }
  function abAmEnde() { return abschnitt >= 0 && wunsch < 0 && vid.readyState > 0 && (vid.ended || (vid.paused && vid.currentTime >= abBis() - 0.05)); }
  /* Im Abschnitt steht das Kapitel groß da und der Titel des Videos klein darüber. */
  /* zurueck: der Modus endet gerade — nur dann schreibt diese Funktion den Titel des Videos wieder hin.
     Sonst tun das videoZeigen und fassungZeigen selbst (zwei Stellen, die dasselbe schrieben, deckten einander). */
  function abschnittTitel(zurueck) {
    const k = abschnitt >= 0 ? kapitel[abschnitt] : null;
    if (abFilm) { abFilm.textContent = k ? filmTitel : ""; abFilm.hidden = !k || !filmTitel; }
    if (k) { $("ab-titel").textContent = k.titel; document.title = k.titel + " · " + (filmTitel ? filmTitel + " · " : "") + "family-projekt.de"; }
    else if (zurueck && filmTitel) { $("ab-titel").textContent = filmTitel; document.title = filmTitel + " · family-projekt.de"; }
  }
  /* Der Modus beginnt nur über die Adresse (dort steht abschnitt=1 schon); endet er, nennt die Adresse ihn nicht mehr. */
  function adresseOhneAbschnitt() {
    if (!window.history || !history.replaceState) return;
    const u = new URL(location.href);
    if (!u.searchParams.has("abschnitt")) return;
    u.searchParams.delete("abschnitt");
    try { history.replaceState(history.state, "", u); } catch (e) { /* die Adresse bleibt stehen, der Modus ist trotzdem aus */ }
  }
  /* Was vom Kapitel abhängt: gibt es ein nächstes (sonst fehlt „Weiter“), wie heißt es, Titel, Marken. */
  function abschnittZeigen() {
    const naechstes = kapitel[abschnitt + 1];
    abWeiter.hidden = !naechstes;
    if (abWeiterTitel) abWeiterTitel.textContent = naechstes ? naechstes.titel : "";
    abschnittTitel();
    markenSetzen();
  }
  /* Das Kapitel i als Abschnitt zeigen; los: gleich abspielen (nach einem Tipp), sonst steht es vorgewählt da. */
  function abschnittAn(i, los) {
    const k = kapitel[i];
    if (!k || !abLeiste || !abNochmal || !abWeiter || !abGanz) return false;
    abschnitt = i;
    document.documentElement.setAttribute("data-abschnitt", "");
    abLeiste.hidden = false;
    /* Im Abschnitt steht die Bedienung direkt unter dem Video; die Leiste aller Kapitel rückt darunter —
       in der Seite selbst, damit Tastatur und Auge dieselbe Reihenfolge haben. */
    if (kapRahmen && abLeiste.nextElementSibling !== kapRahmen) abLeiste.parentNode.insertBefore(kapRahmen, abLeiste.nextSibling);
    abschnittZeigen();
    vid.volume = 1;
    /* Kennt der Spieler die Länge noch nicht, wird der Beginn gemerkt (wie bei einem Tipp auf ein Kapitel). */
    const beginn = k.t;
    if (vid.readyState >= 1) { wunsch = -1; springe(beginn); } else wunsch = beginn;
    adresse(kapitel[i].id);
    if (los) { if (meldung.dataset.art !== "fehler") melde("Kapitel „" + k.titel + "“."); spiele(); } else zeichne();
    if (!abBild && !vid.paused) abBild = requestAnimationFrame(abWache);
    return true;
  }
  function abschnittAus() {
    if (abschnitt < 0) return;
    abschnitt = -1;
    document.documentElement.removeAttribute("data-abschnitt");
    if (abLeiste) { abLeiste.hidden = true; abLeiste.removeAttribute("data-ende"); }
    /* die Leiste aller Kapitel steht wieder unter dem Zeitbalken, vor der Bedienung */
    const bedienung = spielen.parentNode;
    if (!RAHMEN && kapRahmen && bedienung && bedienung.parentNode === kapRahmen.parentNode) bedienung.parentNode.insertBefore(kapRahmen, bedienung);
    vid.volume = 1;
    abschnittTitel(true);
    markenSetzen();
    adresseOhneAbschnitt();
    zeichne();
  }
  /* Hält am Ende des Abschnitts. Die letzten Zehntelsekunden klingt der Ton aus, statt abzureißen. */
  function abHalt() {
    if (abschnitt < 0 || vid.paused || vid.seeking || wunsch >= 0 || vid.readyState < 1) return;
    const von = abVon(), bis = abBis(), t = vid.currentTime;
    /* Hat etwas anderes als diese Seite die Stelle verschoben (Medientasten, ein fremdes Skript), bleibt sie im
       Kapitel: vor seinem Beginn geht es an den Beginn, hinter seinem Ende an das Ende. */
    if (t < von - 0.5) { springe(von); return; }
    if (!kapitel[abschnitt + 1]) return;   /* letztes Kapitel: der Film endet von selbst */
    const rest = bis - t;
    if (rest > 0) { vid.volume = rest < ABSCHNITT_AUSKLANG ? Math.max(0, rest / ABSCHNITT_AUSKLANG) : 1; return; }
    vid.pause();
    if (rest < -0.5) vid.currentTime = bis;
    vid.volume = 1;
    zeigeWarte(false, true);
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});   /* die drei Knöpfe stehen unter dem Bild */
    sage("ende");
    if (meldung.dataset.art !== "fehler") melde(bereit());
    zeichne();
  }
  /* Bild für Bild geprüft, solange es läuft: timeupdate allein käme bis zu einer Viertelsekunde zu spät. */
  function abWache() { abBild = 0; abHalt(); if (abschnitt >= 0 && !vid.paused) abBild = requestAnimationFrame(abWache); }

  let ziehen = false;
  /* Die Uhr: im Abschnitt zählt sie im Kapitel. */
  function uhrText(t) {
    const von = abschnitt >= 0 ? abVon() : 0, bis = abschnitt >= 0 ? abBis() : laengeJetzt();
    return mmss(Math.max(0, t - von)) + " / " + mmss(Math.max(0, bis - von));
  }
  function zeichne() {
    const d = laengeJetzt(), t = stelleJetzt();
    /* Im Abschnitt reicht der Regler nur über das Kapitel — herausziehen lässt er sich nicht. */
    const von = abschnitt >= 0 ? abVon() : 0, bis = abschnitt >= 0 ? abBis() : d;
    zeit.min = String(von);
    zeit.max = String(bis);
    if (!ziehen) zeit.value = String(Math.max(von, Math.min(bis, t)));
    uhr.textContent = uhrText(t);
    vorrat.textContent = "vorgeladen bis " + mmss(vorgeladenBis());
    const ende = abAmEnde();
    /* Im Abschnitt heißt der Knopf nie „Weiter“: so heißt dort der Knopf zum nächsten Kapitel. */
    spielen.textContent = vid.paused ? (ende ? "↺ Nochmal" : abschnitt < 0 && t > 0 && !vid.ended ? "▶ Weiter" : "▶ Abspielen") : "⏸ Pause";
    spielen.setAttribute("aria-pressed", vid.paused ? "false" : "true");
    ton.textContent = vid.muted ? "🔇 Ton aus" : "🔊 Ton an";
    if (RAHMEN) {
      spielen.dataset.zeichen = vid.paused ? (ende ? "nochmal" : "spielen") : "pause";
      spielen.title = vid.paused ? (ende ? "Nochmal" : "Abspielen") : "Pause";
      ton.dataset.zeichen = vid.muted ? "stumm" : "ton";
      ton.title = vid.muted ? "Ton ist aus" : "Ton ist an";
    }
    if (abLeiste && abschnitt >= 0) {
      if (ende) abLeiste.setAttribute("data-ende", ""); else abLeiste.removeAttribute("data-ende");
      const haupt = kapitel[abschnitt + 1] ? abWeiter : abNochmal;
      [abNochmal, abWeiter].forEach((b) => { if (b === haupt) b.setAttribute("data-haupt", ""); else b.removeAttribute("data-haupt"); });
    }
    stelleZeigen(ziehen ? Number(zeit.value) : t);
  }
  /* Kapitel und gefüllter Balken folgen der Stelle — beim Ziehen dem Regler, bei einer gemerkten Stelle dem Ziel. */
  function stelleZeigen(t) {
    if (!kapitel.length) return;
    const von = abschnitt >= 0 ? abVon() : 0, bis = abschnitt >= 0 ? abBis() : laengeJetzt();
    if (balken) balken.style.setProperty("--gespielt", bis > von ? String(Math.max(0, Math.min(1, (t - von) / (bis - von)))) : "0");
    kapitelZeigen(abschnitt >= 0 ? abVon() : t);
  }
  function springe(s) {
    const d = isFinite(vid.duration) ? vid.duration : 0;
    /* Im Abschnitt bleibt jeder Sprung im Kapitel. */
    const von = abschnitt >= 0 ? abVon() : 0, bis = abschnitt >= 0 ? Math.min(d || 0, abBis()) : d || 0;
    vid.currentTime = Math.max(von, Math.min(bis, s));
    zeichne();
  }
  /* Die Punkte stehen mindestens WARTE_MIN_MS da — ein Aufblitzen sieht niemand. */
  const WARTE_MIN_MS = 800;
  let warteSeit = 0, warteUhr = 0;
  function zeigeWarte(an, sofort) {
    clearTimeout(warteUhr);
    if (an) { if (warte.hidden) { warte.hidden = false; warteSeit = Date.now(); } return; }
    const rest = WARTE_MIN_MS - (Date.now() - warteSeit);
    if (sofort || warte.hidden || rest <= 0) { warte.hidden = true; return; }
    warteUhr = setTimeout(() => { warte.hidden = true; }, rest);
  }
  /* Steht das Video mitten in einem Kapitel, sagt die Meldung, wo: wer über eine Sprungadresse kommt, sieht es sofort. */
  function bereit() {
    if (abschnitt >= 0) return (abAmEnde() ? "Ende des Kapitels „" : "Bereit: Kapitel „") + kapitel[abschnitt].titel + "“.";
    const k = kapJetzt >= 0 ? kapitel[kapJetzt] : null;
    return k && vid.currentTime > 0.5 ? "Bereit bei „" + k.titel + "“ (" + mmss(vid.currentTime) + ")." : "Bereit.";
  }
  function spiele() {
    if (vid.readyState < 3) zeigeWarte(true);
    const p = vid.play();
    if (p && p.catch) p.catch((e) => {
      /* Stopp oder Pause, bevor das erste Bild da war: das ist der Wunsch des Nutzers, kein Fehler. */
      if (e && e.name === "AbortError") return;
      zeigeWarte(false, true);
      melde("Abspielen ging nicht: " + (e && e.message || e), "fehler");
    });
  }

  /* Am Ende eines Abschnitts heißt ▶: dasselbe Kapitel noch einmal. */
  function abNochmalTun() { wunsch = -1; springe(abVon()); spiele(); }
  spielen.addEventListener("click", () => {
    if (abAmEnde()) abNochmalTun();
    else if (vid.paused || vid.ended) spiele();
    else vid.pause();
  });
  if (abNochmal) abNochmal.addEventListener("click", () => { if (abschnitt >= 0) abNochmalTun(); });
  /* Führt „Weiter“ ins letzte Kapitel, ist der Knopf danach weg — der Fokus geht auf „Nochmal“, statt verloren zu gehen. */
  if (abWeiter) abWeiter.addEventListener("click", () => { if (abschnitt < 0) return; abschnittAn(abschnitt + 1, true); if (abWeiter.hidden) abNochmal.focus(); });
  /* „Ganzes Video“: der Modus ist aus, und es läuft ab hier weiter — über das Ende des Kapitels hinaus. */
  if (abGanz) abGanz.addEventListener("click", () => { if (abschnitt < 0) return; abschnittAus(); spielen.focus(); spiele(); });
  /* Stopp vergisst auch eine gemerkte Stelle, die Punkte gehen sofort weg, und die Adresse zeigt wieder auf den Anfang. */
  stopp.addEventListener("click", () => { wunsch = -1; vid.pause(); springe(0); zeigeWarte(false, true); adresse(""); });
  zur.addEventListener("click", () => springe(vid.currentTime - 10));
  vor.addEventListener("click", () => springe(vid.currentTime + 10));
  ton.addEventListener("click", () => { vid.muted = !vid.muted; zeichne(); });
  voll.addEventListener("click", () => {
    const z = vid.parentElement;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (z.requestFullscreen) z.requestFullscreen().catch(() => {});
  });
  zeit.addEventListener("input", () => { ziehen = true; uhr.textContent = uhrText(Number(zeit.value)); stelleZeigen(Number(zeit.value)); });
  /* Steht eine gemerkte Stelle aus und der Spieler kennt die Länge noch nicht, verschiebt der Regler die gemerkte Stelle. */
  zeit.addEventListener("change", () => {
    ziehen = false;
    if (wunsch >= 0 && vid.readyState < 1) { wunsch = Number(zeit.value); zeichne(); }
    else springe(Number(zeit.value));
  });
  vid.addEventListener("click", () => spielen.click());

  ["timeupdate", "progress", "durationchange", "loadedmetadata", "play", "pause", "ended", "seeked", "volumechange"]
    .forEach((n) => vid.addEventListener(n, zeichne));
  vid.addEventListener("durationchange", markenSetzen);
  vid.addEventListener("loadedmetadata", () => {
    if (wunsch < 0) return;
    const w = wunsch;
    wunsch = -1;
    if (w < vid.duration) springe(w);   /* eine Stelle hinter dem Ende gilt nicht: von vorn */
  });
  vid.addEventListener("waiting", () => { zeigeWarte(true); melde("Lädt kurz vor …"); });
  /* Abschnitt-Modus: solange es läuft, wird Bild für Bild geprüft; timeupdate deckt ein Fenster im Hintergrund ab. */
  vid.addEventListener("playing", () => { if (abschnitt >= 0 && !abBild) abBild = requestAnimationFrame(abWache); });
  vid.addEventListener("timeupdate", abHalt);
  vid.addEventListener("pause", () => { if (vid.volume !== 1) vid.volume = 1; });
  vid.addEventListener("ended", () => { if (abschnitt >= 0 && meldung.dataset.art !== "fehler") melde(bereit()); sage("ende"); });
  vid.addEventListener("loadedmetadata", () => sage("bereit"));
  ["playing", "canplay", "seeked"].forEach((n) => vid.addEventListener(n, () => {
    if (vid.seeking) return;
    zeigeWarte(false);
    /* Eine rote Meldung bleibt. Eine Warnung (das gefragte Video gibt es nicht) und der Hinweis auf die neue Fassung
       bleiben, solange das Video nur bereitsteht: wer über einen Link aus einer App kommt, soll sie lesen können —
       „Bereit.“ überschrieb sie nach einer Sekunde. */
    if (meldung.dataset.art === "fehler" || ((meldung.dataset.art === "warn" || meldung.dataset.art === "gut") && vid.paused)) return;
    melde(vid.paused ? bereit() : "Läuft — es lädt beim Abspielen weiter.");
  }));
  vid.addEventListener("error", () => {
    zeigeWarte(false, true);
    /* Eine Warnung davor (falsche Kennung) bleibt stehen, statt überschrieben zu werden. */
    const davor = meldung.dataset.art === "warn" ? meldung.textContent + " " : "";
    melde(davor + "Das Video lässt sich hier nicht abspielen. Herunterladen geht trotzdem: „Herunterladen“ antippen.", "fehler");
    sage("fehler");
  });
  document.addEventListener("keydown", (e) => {
    if (spieler.hidden || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test((e.target && e.target.tagName) || "")) return;
    if (e.key === " ") { e.preventDefault(); spielen.click(); }
    else if (e.key === "ArrowLeft") springe(vid.currentTime - 10);
    else if (e.key === "ArrowRight") springe(vid.currentTime + 10);
  });

  /* ── Fassungen ──
     Die Wahl steht über „Herunterladen“: ein Knopf je Stufe mit der Dateigröße, der gewählte ist gedrückt.
     Der Wechsel bleibt an derselben Stelle: lief das Video, läuft es dort weiter; stand es, steht es dort. */
  let familie = [], fasKnoepfe = [], listeVideos = [];
  function mb(bytes) { return (bytes / 1e6).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " MB"; }
  /* Was zum gezeigten Video gehört: Titel, Beschreibung, Vorschaubild, wohin „Herunterladen“ führt. */
  function videoZeigen(v) {
    if (v.titel) { $("ab-titel").textContent = v.titel; document.title = v.titel + " · family-projekt.de"; }
    if (v.beschreibung) $("ab-beschreibung").textContent = v.beschreibung;
    laden.href = mit(LADEN, v.id);
    if (v.vorschau && /^[a-z0-9./_-]+$/i.test(v.vorschau)) vid.poster = QUELLE + v.vorschau;
    listenDauer = typeof v.dauer === "number" && isFinite(v.dauer) && v.dauer > 0 ? v.dauer : 0;
    if (v.titel) filmTitel = v.titel;
    abschnittTitel();   /* im Abschnitt steht das Kapitel groß da, dieser Titel klein darüber */
  }
  function fassungZeigen(v) {
    fasKnoepfe.forEach((b, i) => b.setAttribute("aria-pressed", familie[i] === v ? "true" : "false"));
    /* Die Wahl nennt die Auflösung — im Titel stünde sie doppelt. */
    if (v.titel) { const kurz = titelOhneStufe(v.titel, v.stufe); $("ab-titel").textContent = kurz; document.title = kurz + " · family-projekt.de"; filmTitel = kurz; }
    abschnittTitel();   /* im Abschnitt steht das Kapitel groß da, dieser Titel klein darüber */
    laden.textContent = "⬇ Herunterladen: " + v.stufe + " · " + mb(v.groesse) + " (ganze Datei, geprüft)";
  }
  function fassungBauen(v) {
    if (!fasRahmen || !fasWahl) return;
    /* Nur Einträge mit Teilen und Größe kommen in die Wahl — die Listenseite zeigt unvollständige gar nicht. */
    familie = fassungenVon(listeVideos.filter((x) => Array.isArray(x.teile) && x.teile.length > 0 && typeof x.groesse === "number" && x.groesse > 0), v.id);
    if (!familie.length) return;
    familie.forEach((x) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "fassung-knopf";
      const st = document.createElement("span"); st.className = "fassung-stufe"; st.textContent = x.stufe;
      const gr = document.createElement("span"); gr.className = "fassung-groesse"; gr.textContent = mb(x.groesse);
      b.appendChild(st); b.appendChild(gr);
      b.addEventListener("click", () => fassungWaehlen(x));
      fasWahl.appendChild(b);
      fasKnoepfe.push(b);
    });
    fasRahmen.hidden = false;
    fassungZeigen(v);
  }
  function fassungWaehlen(x) {
    if (!x || x.id === videoKennung) return;
    /* Die Stelle: eine gemerkte, die noch aussteht, zählt vor der Uhr des Spielers. Am Ende angekommen heißt: von vorn. */
    const stelle = vid.ended ? 0 : stelleJetzt();
    const lief = !vid.paused && !vid.ended;
    /* Im Abschnitt bleibt die Stelle im Kapitel; am Ende des Films heißt „von vorn“ dort: vom Anfang des Kapitels. */
    const imKapitel = abschnitt >= 0 ? (vid.ended ? abVon() : Math.max(abVon(), Math.min(abBis(), stelle))) : -1;
    videoZeigen(x);
    /* Dieselben Kapitel (der Regelfall: derselbe Schnitt): die Leiste bleibt stehen, wie sie ist. */
    const abKennung = abschnitt >= 0 ? kapitel[abschnitt].id : "";
    if (JSON.stringify(kapitelAus(x)) !== JSON.stringify(kapitel)) { kapitelLeeren(); kapitelBauen(x); }
    /* Der Abschnitt bleibt am selben Kapitel; kennt die neue Fassung es nicht, ist der Modus aus. */
    if (abKennung) { const i = kapitel.findIndex((k) => k.id === abKennung); if (i < 0) abschnittAus(); else { abschnitt = i; abschnittZeigen(); } }
    fassungZeigen(x);
    videoKennung = x.id;
    wunsch = stelle > 0 ? stelle : -1;
    vid.src = mit(WEG, x.id);
    if (imKapitel >= 0) wunsch = imKapitel;
    /* Die Adresse nennt die gewählte Fassung; kapitel und t bleiben stehen. */
    if (window.history && history.replaceState) {
      const u = new URL(location.href);
      u.searchParams.set("id", x.id);
      try { history.replaceState(history.state, "", u); } catch (e) { /* die Adresse bleibt, die Fassung ist trotzdem gewählt */ }
    }
    melde("Qualität " + x.stufe + " (" + mb(x.groesse) + ")" + (stelle > 0.5 ? " — weiter bei " + mmss(stelle) + "." : "."), "gut");
    if (lief) spiele(); else zeichne();
  }

  function gesteuert() {
    if (navigator.serviceWorker.controller) return Promise.resolve(true);
    return new Promise((ok) => {
      const t = setTimeout(() => ok(false), 15000);
      navigator.serviceWorker.addEventListener("controllerchange", () => { clearTimeout(t); ok(true); }, { once: true });
    });
  }

  async function start() {
    if (!("serviceWorker" in navigator)) {
      melde("Dieser Browser kann das Video hier nicht abspielen (kein Service-Worker). Herunterladen geht über die Startseite.", "warn");
      sage("fehler");
      return;
    }
    let liste;
    try {
      const r = await fetch(QUELLE + "videos.json", { cache: "no-store" });
      if (!r.ok) throw new Error("Antwort " + r.status);
      liste = await r.json();
    } catch (e) {
      melde("Die Liste der Videos ist nicht erreichbar: " + (e && e.message || e), "fehler");
      sage("fehler");
      return;
    }
    const videos = (liste && Array.isArray(liste.videos) ? liste.videos : []).filter((v) => v && KENNUNG.test(v.id || ""));
    const gefragt = new URLSearchParams(location.search).get("id");
    /* Eine alte Kennung führt zur neuen Fassung, wenn die Liste eine Umleitung dafür trägt (umleitungZiel). */
    const ersetztDurch = umleitungZiel(liste, gefragt, (id) => videos.some((x) => x.id === id));
    const v = videos.filter((x) => x.id === (ersetztDurch || gefragt))[0] || videos[0];
    if (!v) { melde("Es ist kein Video eingetragen.", "warn"); return; }
    if (ersetztDurch) {
      melde("Dieses Video wurde durch eine neue Fassung ersetzt.", "gut");
      /* Die Adresse zeigt danach auf die neue Fassung; kapitel und t bleiben stehen und gelten, soweit sie dort passen. */
      if (window.history && history.replaceState) {
        const u = new URL(location.href);
        u.searchParams.set("id", v.id);
        try { history.replaceState(history.state, "", u); } catch (e) { /* die Adresse bleibt, die neue Fassung steht trotzdem da */ }
      }
    } else if (gefragt && v.id !== gefragt) melde("Das gefragte Video gibt es nicht — gezeigt wird „" + (v.titel || v.id) + "“.", "warn");
    videoZeigen(v);

    try { await navigator.serviceWorker.register(SW); } catch (e) { /* unten benannt */ }
    if (!(await gesteuert())) {
      melde("Der Hintergrund-Helfer der Seite ist noch nicht bereit. Einmal neu laden (⟳), dann geht es. Herunterladen geht schon jetzt.", "warn");
      spieler.hidden = false;
      [spielen, stopp, zur, vor].forEach((b) => { b.disabled = true; });
      sage("fehler");
      return;
    }
    videoKennung = v.id;
    /* Abschnitt-Modus: nur laden, was das Kapitel braucht — der Browser holt dann nicht von sich aus auf Vorrat. */
    if (new URLSearchParams(location.search).get("abschnitt") === "1") vid.preload = "metadata";
    vid.src = mit(WEG, v.id);
    spieler.hidden = false;
    kapitelBauen(v);
    listeVideos = videos;
    fassungBauen(v);
    /* Sprungadresse: die Stelle ist vorgewählt (kein Selbststart). Das gefragte Video muss es sein. */
    const stelle = !gefragt || v.id === gefragt || ersetztDurch ? startStelle(new URLSearchParams(location.search)) : 0;
    const laut = typeof v.dauer === "number" && v.dauer > 0 ? v.dauer : Infinity;
    if (stelle > 0 && stelle < laut) wunsch = stelle;
    /* Abschnitt-Modus: nur mit abschnitt=1 UND einem Kapitel, das dieses Video kennt. Sonst bleibt alles wie zuvor. */
    const such = new URLSearchParams(location.search);
    if (such.get("abschnitt") === "1" && (!gefragt || v.id === gefragt || ersetztDurch)) {
      const nr = kapitel.findIndex((k) => k.id === such.get("kapitel"));
      if (nr >= 0) abschnittAn(nr, false);
    }
    /* Gilt der Modus nicht (unbekanntes Kapitel, anderes Video, eine ältere Seite ohne die drei Knöpfe), nennt die
       Adresse ihn auch nicht mehr: ein späterer Tipp auf ein Kapitel schriebe sonst eine Abschnitt-Adresse mit. */
    if (abschnitt < 0) adresseOhneAbschnitt();
    /* Selbststart nur auf Verlangen der Gastseite und nur im Rahmen. Verweigert der Browser ihn, bleibt es beim Knopf — ohne Fehlermeldung. */
    if (RAHMEN && IM_RAHMEN && such.get("start") === "1") {
      const p = vid.play();
      if (p && p.catch) p.catch(() => { zeigeWarte(false, true); zeichne(); });
    }
    if (!meldung.dataset.art) melde("Bereit. Es lädt beim Abspielen, Teil für Teil, jeder mit Prüfsumme.");
    zeichne();
  }
  window.__abspielen = { vid, springe, handMs: (ms) => { HAND_MS = ms; handBis = 0; } };
  start();
})();
