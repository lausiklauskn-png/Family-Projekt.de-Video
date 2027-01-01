/* Videos · family-projekt.de — Liste, Laden, Prüfen, Speichern, Installieren.
 *
 * Die Liste steht in videos.json (gebaut von tools/video-aufnehmen.mjs, nie von
 * Hand). Jedes Video liegt in Teilen unter videos/<kennung>/teil-NN.bin; jeder
 * Teil wird nach dem Laden mit seiner Größe UND seiner SHA-256-Prüfsumme
 * verglichen. Erst wenn alle stimmen, wird zusammengesetzt und gespeichert.
 *
 * Fassungen (HS-VIDEO 2027-01-01: „je Video EINE Karte mit den Fassungen darin
 * statt drei Karten"): verbindet die Liste mehrere Einträge als Fassungen
 * desselben Videos (`fassungVon`, `stufe`, vom Werkzeug geschrieben), stehen sie
 * in einer Karte, mit einer Wahl „1080p · 720p · 480p" samt Dateigröße. Jede
 * Fassung bleibt ein eigener Eintrag mit eigener Kennung: ?laden=<kennung> und
 * #video-<kennung> gelten weiter. Ohne die Felder bleibt jeder Eintrag eine Karte.
 *
 * Alle Texte aus der Liste gehen über textContent, nie über innerHTML. */
(function () {
  "use strict";
  var KENNUNG = /^[a-z0-9][a-z0-9-]{1,59}$/;
  var EIGEN = /^fp-videos-/;            /* nur die eigenen Vorräte — github.io teilen sich viele Apps */
  var VERSUCHE = 3;
  /* Klaus 2026-10-23: „lädt seit einer halben Stunde und ist immer noch bei Teil 2 von 6".
     Ein fetch hat keine eigene Frist — steht die Leitung still, wartet er für immer.
     Kommt so lange kein einziges Byte, wird der Versuch abgebrochen und neu begonnen. */
  var STILLE_MS = 25000;

  var listeEl = document.getElementById("liste");
  var listeMeldung = document.getElementById("liste-meldung");
  var vorlage = document.getElementById("karte-vorlage");
  var karten = [];                       /* je Video: { v, el, felder, puffer, blob, holZaehler } */
  var laeuft = null;                     /* die Karte, die gerade lädt */

  /* Für die Proben: was zuletzt gespeichert wurde, und wie oft jeder Teil geholt wurde. */
  var probe = window.__videos = { letzterDownload: null, karten: karten, stilleMs: function (ms) { STILLE_MS = ms; } };

  function zahl(n, stellen) {
    return n.toLocaleString("de-DE", { minimumFractionDigits: stellen, maximumFractionDigits: stellen });
  }
  function mb(bytes) { return zahl(bytes / 1e6, 1) + " MB"; }
  function hex(buf) {
    var b = new Uint8Array(buf), s = "";
    for (var i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, "0");
    return s;
  }
  function zwei(n) { return String(n).padStart(2, "0"); }
  function teilAdresse(v, i) { return "videos/" + v.id + "/teil-" + zwei(i) + ".bin"; }

  function setze(el, text) {
    /* null/undefined → „nicht gemessen“: eine Lücke wird benannt, nicht als 0 gezeigt */
    if (text === null || text === undefined || text === "") {
      el.textContent = "nicht gemessen"; el.setAttribute("data-leer", "");
    } else { el.textContent = text; el.removeAttribute("data-leer"); }
  }

  function bildText(v) { return v.breite && v.hoehe ? v.breite + " × " + v.hoehe : null; }
  function laengeText(v) {
    if (!v.dauer) return null;
    /* Zeilen statt „ · “: in der schmalen Spalte bricht sonst mitten in einer Angabe um */
    return zahl(v.dauer, 1) + " s" + (v.fps ? "\n" + zahl(v.fps, Number.isInteger(v.fps) ? 0 : 2) + " fps" : "");
  }
  function videoText(v) {
    if (!v.video) return null;
    return v.video + (v.videoBitrate ? "\n" + zahl(v.videoBitrate / 1e6, 1) + " Mbit/s" : "");
  }
  function tonText(v) {
    if (!v.ton) return null;
    var k = v.tonKanaele === 2 ? " · Stereo" : v.tonKanaele === 1 ? " · Mono" : v.tonKanaele ? " · " + v.tonKanaele + " Kanäle" : "";
    return v.ton + k + (v.tonHz ? "\n" + zahl(v.tonHz / 1000, Number.isInteger(v.tonHz / 1000) ? 0 : 1) + " kHz" : "");
  }

  function gueltig(v) {
    return v && typeof v === "object" && KENNUNG.test(String(v.id || "")) && typeof v.titel === "string" &&
      Array.isArray(v.teile) && v.teile.length > 0 && v.teile.length <= 100 &&
      v.teile.every(function (t) { return t && Number.isInteger(t.groesse) && t.groesse > 0 && /^[0-9a-f]{64}$/.test(String(t.sha256)); }) &&
      v.teile.reduce(function (s, t) { return s + t.groesse; }, 0) === v.groesse &&
      /^[0-9a-f]{64}$/.test(String(v.sha256)) && typeof v.dateiname === "string" && /\.mp4$/i.test(v.dateiname);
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

  /* Der Vorschaufilm: nur ein Pfad unter videos/<kennung>/, mit Größe und SHA-256 aus dem Werkzeug. */
  function filmGueltig(v) {
    var f = v && v.vorschauFilm;
    return !!(f && typeof f === "object" && f.pfad === "videos/" + v.id + "/vorschau.mp4" &&
      Number.isInteger(f.groesse) && f.groesse > 0 && f.groesse <= 14000000 && /^[0-9a-f]{64}$/.test(String(f.sha256)));
  }

  function melde(k, text, art) {
    k.felder.meldung.textContent = text;
    if (art) k.felder.meldung.setAttribute("data-art", art); else k.felder.meldung.removeAttribute("data-art");
  }

  function karteBauen(v) {
    var el = vorlage.content.firstElementChild.cloneNode(true);
    el.setAttribute("data-id", v.id);
    el.id = "video-" + v.id;
    var f = {};
    el.querySelectorAll("[data-feld]").forEach(function (n) { f[n.getAttribute("data-feld")] = n; });
    f.laden = el.querySelector('[data-knopf="laden"]');
    f.speichern = el.querySelector('[data-knopf="speichern"]');
    f.stopp = el.querySelector('[data-knopf="stopp"]');
    f.zurueck = el.querySelector('[data-knopf="zurueck"]');
    f.abspielen = el.querySelector('[data-knopf="abspielen"]');
    /* Vier Wege, derselbe Inhalt: schlicht · mit Hintergrundbildern · mit Werbeschau ·
       mit Vorschaufilm. Die Teile, die Prüfung und die gespeicherte Datei sind in allen gleich.
       Der Film-Knopf steht nur da, wenn die Liste einen gültigen Vorschaufilm nennt —
       sonst bleibt er verborgen und wird nie freigegeben (er steht nicht in f.arten). */
    var mitFilm = filmGueltig(v);
    f.arten = [["laden-bilder", "bilder"], ["laden-schau", "werbung"], ["laden-film", "film"]]
      .map(function (a) { return { knopf: el.querySelector('[data-knopf="' + a[0] + '"]'), art: a[1] }; })
      .filter(function (a) { return a.knopf && (a.art !== "film" || mitFilm); });
    var filmKnopf = el.querySelector('[data-knopf="laden-film"]');
    if (filmKnopf) filmKnopf.hidden = !mitFilm;

    f.titel.textContent = v.titel;
    f.beschreibung.textContent = v.beschreibung || "";
    if (v.vorschau) {
      var img = document.createElement("img");
      img.src = v.vorschau; img.alt = "Vorschaubild: " + v.titel; img.loading = "lazy"; img.decoding = "async";
      img.width = 1280; img.height = 720;
      f.vorschau.appendChild(img);
    } else f.vorschau.textContent = "kein Vorschaubild";
    setze(f.bild, bildText(v));
    setze(f.laenge, laengeText(v));
    setze(f.video, videoText(v));
    setze(f.ton, tonText(v));
    setze(f.datei, mb(v.groesse));
    f["teile-titel"].textContent = v.teile.length === 1 ? "1 Teil" : "Die " + v.teile.length + " Teile";
    f.dateiname.textContent = v.dateiname;
    f.bytes.textContent = v.groesse.toLocaleString("de-DE");
    f.sha256.textContent = v.sha256;

    var k = { v: v, el: el, felder: f, puffer: [], blob: null, holZaehler: v.teile.map(function () { return 0; }), streifen: [] };
    v.teile.forEach(function (t, i) {
      var feld = document.createElement("div");
      feld.className = "feld";
      feld.setAttribute("role", "listitem");
      feld.setAttribute("aria-label", "Teil " + (i + 1) + " von " + v.teile.length);
      feld.textContent = zwei(i + 1);
      feld.style.setProperty("--i", String(i));   /* für die Lichtwelle am Ende */
      f.streifen.appendChild(feld);
      k.streifen.push(feld);
    });
    melde(k, "Erst laden, dann speichern. Das Laden braucht je nach Verbindung ein paar Minuten (" + mb(v.groesse) + ").");
    f.laden.addEventListener("click", function () { laden(k, false); });
    f.arten.forEach(function (a) { a.knopf.addEventListener("click", function () { laden(k, a.art); }); });
    f.speichern.addEventListener("click", function () { speichern(k); });
    /* Stopp und Zurück (Klaus 2026-10-05): wer nur sehen wollte, wie es geht, hört auf.
       Die schon geprüften Teile bleiben, „Weiter laden“ macht an der Stelle weiter. */
    if (f.stopp) f.stopp.addEventListener("click", function () { anhalten(k, "stopp"); });
    if (f.zurueck) f.zurueck.addEventListener("click", function () { anhalten(k, "zurueck"); });
    if (f.abspielen) f.abspielen.addEventListener("click", function () {
      if (laeuft) return;
      location.href = "abspielen.html?id=" + encodeURIComponent(v.id);
    });
    return k;
  }

  /* Eine Karte je Video. Trägt die Liste Fassungen (fassungenVon), stehen sie in der Karte zur Wahl:
     ein Knopf je Stufe mit der Dateigröße, der gewählte ist gedrückt (aria-pressed). Ohne Fassungen
     (familie = []) ist es die Karte wie bisher. */
  function karteMitWahl(familie, v) {
    var k = karteBauen(v);
    k.familie = familie;
    var rahmen = k.felder.fassungen, wahl = k.felder["fassung-wahl"];
    if (!familie.length || !rahmen || !wahl) return k;
    k.wahl = familie.map(function (x) {
      var b = document.createElement("button");
      b.type = "button"; b.className = "fassung-knopf";
      b.setAttribute("aria-pressed", x === v ? "true" : "false");
      var st = document.createElement("span"); st.className = "fassung-stufe"; st.textContent = x.stufe;
      var gr = document.createElement("span"); gr.className = "fassung-groesse"; gr.textContent = mb(x.groesse);
      b.appendChild(st); b.appendChild(gr);
      b.addEventListener("click", function () { fassungWaehlen(k, x); });
      wahl.appendChild(b);
      return b;
    });
    rahmen.hidden = false;
    /* Die Wahl nennt die Auflösung — im Titel stünde sie doppelt. */
    var kurz = titelOhneStufe(v.titel, v.stufe), bild = k.felder.vorschau.querySelector("img");
    k.felder.titel.textContent = kurz;
    if (bild) bild.alt = "Vorschaubild: " + kurz;
    return k;
  }

  /* Eine andere Fassung wählen: die Karte wird für sie neu gebaut — Titel, Daten, Teile und Prüfsumme
     gehören dann zur gewählten Datei. Während eines Ladens bleibt die Wahl stehen (die Knöpfe sind dann
     aus). Was von der alten Fassung im Speicher lag, wird freigegeben, und die Karte sagt es. */
  function fassungWaehlen(k, x) {
    var i = karten.indexOf(k);
    if (laeuft || i < 0 || !x || x === k.v) return k;
    if (k.schau) schauZu(k);
    var hatte = k.puffer.some(Boolean) || !!k.blob;
    var imFokus = k.wahl ? k.wahl.indexOf(document.activeElement) : -1;
    var neu = karteMitWahl(k.familie, x);
    neu.el.setAttribute("data-gewechselt", "");   /* taucht nicht noch einmal auf (stil.css) */
    var hinweis = k.el.querySelector('[data-feld="ersetzt"]');
    if (hinweis) neu.el.insertBefore(hinweis, neu.el.firstChild);
    k.el.parentNode.replaceChild(neu.el, k.el);
    karten[i] = neu;
    k.puffer = []; k.blob = null;
    if (hatte) {
      melde(neu, "Die geladenen Teile der Fassung " + k.v.stufe + " sind freigegeben, weil eine andere Fassung gewählt wurde. " +
        "Es wird immer nur ein Video im Speicher gehalten.", "warn");
    }
    if (imFokus >= 0 && neu.wahl) neu.wahl[k.familie.indexOf(x)].focus();
    return neu;
  }

  /* Es wird immer nur ein Video im Speicher gehalten. */
  function freigeben(k, grund) {
    if (!k.puffer.some(Boolean) && !k.blob) return;
    k.puffer = []; k.blob = null;
    k.streifen.forEach(function (s) { s.removeAttribute("data-lage"); });
    k.felder.stand.textContent = "noch nicht geladen";
    k.felder.laden.textContent = "Schlicht laden";
    k.felder.laden.className = "haupt"; k.felder.speichern.className = "zweit";
    artKnoepfe(k, { hidden: false, disabled: false });
    k.felder.speichern.disabled = true;
    k.el.removeAttribute("data-lage");
    melde(k, grund, "warn");
  }

  function artKnoepfe(k, was) {
    k.felder.arten.forEach(function (a) { for (var x in was) a.knopf[x] = was[x]; });
  }
  function alleKnoepfe(an) {
    karten.forEach(function (k) {
      if (k.felder.abspielen) k.felder.abspielen.disabled = !an;
      if (k.wahl) k.wahl.forEach(function (b) { b.disabled = !an; });   /* während eines Ladens wird keine Fassung gewechselt */
      if (k !== laeuft) { k.felder.laden.disabled = !an; artKnoepfe(k, { disabled: !an }); }
    });
  }

  function abgebrochen() { var e = new Error("angehalten"); e.angehalten = true; return e; }

  /* Stopp: anhalten, die Schau bleibt angehalten stehen. Zurück: anhalten UND die Schau
     schließen. Ohne laufendes Laden schließt Zurück nur eine stehengebliebene Schau. */
  function anhalten(k, wie) {
    if (laeuft === k && k.abbruch) {
      k.anhalten = wie;
      try { k.abbruch.abort(); } catch (e) {}
      return;
    }
    if (wie === "zurueck") schauZu(k);
  }
  function schauZu(k) {
    if (k.schau) { schau(k, "ende", true); k.schau = false; }
    k.felder.zurueck.hidden = true;
    if (!k.blob) artKnoepfe(k, { hidden: false, disabled: !!laeuft });
  }
  function angehalten(k, i, wie) {
    var f = k.felder, n = k.v.teile.length, da = k.puffer.filter(Boolean).length;
    if (k.streifen[i]) k.streifen[i].removeAttribute("data-lage");
    k.abbruch = null; k.anhalten = null;
    laeuft = null;
    f.stopp.hidden = true;
    f.stand.textContent = da + " von " + n + " Teilen geprüft";
    f.laden.textContent = da ? "Weiter laden" : "Schlicht laden";
    f.laden.disabled = false;
    k.el.setAttribute("data-lage", "angehalten");
    if (wie === "zurueck") { schauZu(k); }
    else {
      schau(k, "pause");
      artKnoepfe(k, { hidden: !!k.schau });
      f.zurueck.hidden = !k.schau;
    }
    alleKnoepfe(true);
    melde(k, "Angehalten: " + da + " von " + n + " Teilen geprüft. " +
      (da ? "Sie bleiben im Speicher — „Weiter laden“ macht an dieser Stelle weiter." : "Es wurde noch kein Teil geladen."), "warn");
  }

  /* Liest eine Antwort Stück für Stück: so sieht man den Fortschritt auch INNERHALB
     eines Teils, und der Wächter merkt, ob noch etwas kommt. */
  async function lesen(antwort, groesse, jeStueck) {
    if (!antwort.body || !antwort.body.getReader) return antwort.arrayBuffer();
    var leser = antwort.body.getReader(), ziel = new Uint8Array(groesse), da = 0;
    for (;;) {
      var r = await leser.read();
      if (r.done) break;
      if (da + r.value.byteLength > groesse) {
        try { leser.cancel(); } catch (e) {}
        throw new Error("falsche Größe: mehr als " + groesse + " Bytes");
      }
      ziel.set(r.value, da); da += r.value.byteLength;
      jeStueck(da);
    }
    if (da !== groesse) throw new Error("falsche Größe: " + da + " statt " + groesse + " Bytes");
    return ziel.buffer;
  }

  function teilStand(k, i, imTeil) {
    var jetzt = Date.now();
    if (k.standUm && jetzt - k.standUm < 250) return;   /* höchstens viermal je Sekunde */
    k.standUm = jetzt;
    var vorher = 0;
    for (var j = 0; j < k.v.teile.length; j++) if (k.puffer[j]) vorher += k.v.teile[j].groesse;
    k.felder.stand.textContent = "Teil " + (i + 1) + " von " + k.v.teile.length + " · " + mb(vorher + imTeil) + " von " + mb(k.v.groesse);
  }

  async function holeTeil(k, i) {
    var t = k.v.teile[i];
    var letzter = null;
    for (var versuch = 1; versuch <= VERSUCHE; versuch++) {
      var signal = k.abbruch ? k.abbruch.signal : undefined;
      var eigen = typeof AbortController === "function" ? new AbortController() : null;
      var weiterreichen = function () { if (eigen) eigen.abort(); };
      if (signal && eigen) signal.addEventListener("abort", weiterreichen);
      var still = false, uhr = null;
      var wecken = function () {
        if (!eigen) return;
        clearTimeout(uhr);
        uhr = setTimeout(function () { still = true; eigen.abort(); }, STILLE_MS);
      };
      try {
        k.holZaehler[i]++;
        if (versuch > 1 && letzter) melde(k, "Teil " + (i + 1) + ": " + letzter.message + " — neuer Versuch (" + versuch + " von " + VERSUCHE + ") …");
        wecken();
        var antwort = await fetch(teilAdresse(k.v, i), { cache: "no-store", signal: eigen ? eigen.signal : signal });
        if (!antwort.ok) throw new Error("Antwort " + antwort.status);
        wecken();
        var buf = await lesen(antwort, t.groesse, function (da) { wecken(); teilStand(k, i, da); });
        clearTimeout(uhr);
        var summe = hex(await crypto.subtle.digest("SHA-256", buf));
        if (signal && signal.aborted) throw abgebrochen();
        if (summe !== t.sha256) throw new Error("Prüfsumme stimmt nicht");
        return buf;
      } catch (e) {
        /* Angehalten heißt angehalten: kein zweiter Versuch */
        if (signal && signal.aborted) throw abgebrochen();
        letzter = still ? new Error("die Leitung stand " + (STILLE_MS / 1000) + " s still") : e;
      } finally {
        clearTimeout(uhr);
        if (signal && eigen) signal.removeEventListener("abort", weiterreichen);
      }
    }
    throw letzter;
  }

  /* Die Werbeschau: dieselben Teile, dieselbe Prüfung — nur läuft im
     Vorschaufenster eine Schau, bis das Video da ist. Sie wird erst beim
     Tippen geholt; wer schlicht lädt, lädt nichts davon. */
  var schauLaedt = null;
  function holeSchau() {
    if (window.Ladeschau) return Promise.resolve(true);
    if (schauLaedt) return schauLaedt;
    window.LADESCHAU_BASIS = "assets/ls/";
    schauLaedt = new Promise(function (ok) {
      var s = document.createElement("script");
      s.src = "assets/ladeschau.js?v=4";
      s.onload = function () { ok(!!window.Ladeschau); };
      s.onerror = function () { schauLaedt = null; ok(false); };
      document.head.appendChild(s);
    });
    return schauLaedt;
  }
  function schau(k, was, a, b, c) {
    if (!k.schau || !window.Ladeschau) return;
    try { window.Ladeschau[was](a, b, c); } catch (e) {}
  }

  function filmAdresse(k) { return k.schau === "film" && filmGueltig(k.v) ? k.v.vorschauFilm.pfad : null; }

  async function laden(k, mitSchau) {
    if (laeuft) return;
    /* eine stehengebliebene Schau einer anderen Karte zuerst schließen */
    karten.forEach(function (andere) { if (andere !== k && andere.schau) schauZu(andere); });
    if (mitSchau && !k.schau) {
      if (await holeSchau()) { k.schau = mitSchau; schau(k, "start", k.felder.vorschau, mitSchau, filmAdresse(k)); }
      else melde(k, "Die Schau ließ sich nicht laden. Das Video wird trotzdem geladen und geprüft.", "warn");
      if (laeuft) return;   /* während des Holens hat ein anderes Video begonnen */
    } else if (k.schau) schau(k, "start", k.felder.vorschau, k.schau, filmAdresse(k));   /* „Weiter laden“: die Schau läuft weiter */
    if (!window.crypto || !crypto.subtle) {
      melde(k, "Dieser Browser kann hier nicht prüfen (kein crypto.subtle — die Seite muss über https geöffnet sein).", "fehler");
      return;
    }
    karten.forEach(function (andere) { if (andere !== k) freigeben(andere, "Freigegeben, weil ein anderes Video geladen wird. Es wird immer nur ein Video im Speicher gehalten."); });
    laeuft = k; alleKnoepfe(false);
    k.el.setAttribute("data-lage", "laedt");
    var f = k.felder, v = k.v, n = v.teile.length;
    f.laden.disabled = true; f.speichern.disabled = true; artKnoepfe(k, { disabled: true });
    k.blob = null;
    k.abbruch = typeof AbortController === "function" ? new AbortController() : null;
    k.anhalten = null;
    f.stopp.hidden = false; f.zurueck.hidden = false;
    var geladen = 0;
    for (var i = 0; i < n; i++) {
      if (k.puffer[i]) { geladen += v.teile[i].groesse; continue; }
      k.streifen[i].setAttribute("data-lage", "laedt");
      f.stand.textContent = "Teil " + (i + 1) + " von " + n + " · " + mb(geladen) + " von " + mb(v.groesse);
      melde(k, "Lade Teil " + (i + 1) + " von " + n + " …");
      try {
        k.puffer[i] = await holeTeil(k, i);
        if (k.anhalten) throw abgebrochen();
      } catch (e) {
        if (k.anhalten || (e && e.angehalten)) { angehalten(k, i, k.anhalten || "stopp"); return; }
        f.stopp.hidden = true; k.abbruch = null;
        f.zurueck.hidden = !k.schau;
        k.streifen[i].setAttribute("data-lage", "fehler");
        schau(k, "pause");
        f.stand.textContent = k.puffer.filter(Boolean).length + " von " + n + " Teilen geprüft";
        melde(k, "Teil " + (i + 1) + " kam nicht richtig an (" + (e && e.message ? e.message : "unbekannter Fehler") +
          "). Tippe auf „Weiter laden“, dann geht es an dieser Stelle weiter — die schon geprüften Teile bleiben.", "fehler");
        f.laden.textContent = "Weiter laden";
        f.laden.disabled = false;
        artKnoepfe(k, { hidden: true });
        k.el.setAttribute("data-lage", "fehler");
        laeuft = null; alleKnoepfe(true);
        return;
      }
      geladen += v.teile[i].groesse;
      k.streifen[i].setAttribute("data-lage", "ok");
      schau(k, "teil", k.puffer.filter(Boolean).length, n);
    }
    f.stopp.hidden = true; f.zurueck.hidden = true; k.abbruch = null;
    var blob = new Blob(k.puffer, { type: "video/mp4" });
    k.puffer = [];
    laeuft = null; alleKnoepfe(true);
    schau(k, "ende"); k.schau = false;
    if (blob.size !== v.groesse) {
      k.streifen.forEach(function (s) { s.removeAttribute("data-lage"); });
      k.el.setAttribute("data-lage", "fehler");
      melde(k, "Zusammengesetzt sind " + blob.size + " Bytes statt " + v.groesse + ". Bitte noch einmal laden.", "fehler");
      f.laden.textContent = "Schlicht laden";
      f.laden.disabled = false;
      artKnoepfe(k, { hidden: false, disabled: false });
      return;
    }
    k.blob = blob;
    k.el.setAttribute("data-lage", "fertig");
    f.stand.textContent = n + " von " + n + " Teilen geprüft · " + mb(v.groesse);
    f.laden.textContent = "Geladen";
    f.laden.disabled = true;
    artKnoepfe(k, { hidden: true });
    f.laden.className = "zweit"; f.speichern.className = "haupt";
    f.speichern.disabled = false;
    melde(k, "Alle " + n + " Teile stimmen mit ihrer Prüfsumme überein. Tippe jetzt auf „Video speichern“.", "gut");
    f.speichern.focus();
  }

  function speichern(k) {
    if (!k.blob) return;
    /* Zweiter Tipp kurz danach: kein zweiter Download. Der Browser braucht für eine große
       Datei ein paar Sekunden, bis sie unter „Downloads“ erscheint (Klaus 2026-10-02). */
    var jetzt = Date.now();
    if (k.gespeichertUm && jetzt - k.gespeichertUm < 15000) {
      probe.doppelGesperrt = (probe.doppelGesperrt || 0) + 1;
      melde(k, "Schon gespeichert. Bei einer großen Datei dauert es ein paar Sekunden, bis sie unter „Downloads“ erscheint. " +
        "Kein zweiter Download — sonst liegt die Datei doppelt da.", "warn");
      return;
    }
    k.gespeichertUm = jetzt;
    var url = URL.createObjectURL(k.blob);
    var a = document.createElement("a");
    a.href = url; a.download = k.v.dateiname; a.rel = "noopener";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 120000);
    probe.letzterDownload = { id: k.v.id, name: k.v.dateiname, groesse: k.blob.size };
    melde(k, "Der Browser legt „" + k.v.dateiname + "“ (" + mb(k.blob.size) + ") jetzt ab — meist im Ordner „Downloads“. " +
      "Fragt er nach, bitte bestätigen. Bei einer großen Datei dauert es ein paar Sekunden, bis sie dort erscheint — bitte nicht noch einmal tippen.", "gut");
  }

  async function listeLaden() {
    var d;
    try {
      var antwort = await fetch("videos.json", { cache: "no-store" });
      if (!antwort.ok) throw new Error("Antwort " + antwort.status);
      d = await antwort.json();
    } catch (e) {
      listeMeldung.textContent = "Die Liste der Videos kam nicht an (" + (e && e.message ? e.message : "kein Netz") +
        "). Ohne Netz gibt es hier nichts zu laden — mit Verbindung oben auf ⟳ tippen.";
      listeMeldung.setAttribute("data-art", "fehler");
      return;
    }
    var videos = d && Array.isArray(d.videos) ? d.videos : [];
    var gute = videos.filter(gueltig);
    var schlecht = videos.length - gute.length;
    /* Fassungen desselben Videos stehen in EINER Karte, die Hauptfassung ist vorgewählt. Die Karte steht dort,
       wo die erste ihrer Fassungen in der Liste steht. Ohne die Felder bleibt jeder Eintrag eine eigene Karte. */
    var mitWahl = !!vorlage.content.querySelector('[data-feld="fassung-wahl"]');
    var gesetzt = {};
    gute.forEach(function (v) {
      if (gesetzt[v.id]) return;
      var familie = mitWahl ? fassungenVon(gute, v.id) : [];
      familie.forEach(function (x) { gesetzt[x.id] = true; });
      var k = karteMitWahl(familie, familie.filter(function (x) { return x.fassungVon === undefined; })[0] || v);
      k.el.style.setProperty("--i", String(karten.length));    /* Karten erscheinen nacheinander */
      karten.push(k); listeEl.appendChild(k.el);
    });
    if (!gute.length) {
      listeMeldung.textContent = "Gerade liegt hier kein Video zum Herunterladen.";
      listeMeldung.setAttribute("data-art", "warn");
    } else {
      listeMeldung.textContent = (karten.length === 1 ? "1 Video" : karten.length + " Videos") + " zum Herunterladen, das neueste oben." +
        (schlecht ? " " + schlecht + " Eintrag/Einträge in der Liste sind unvollständig und werden nicht gezeigt." : "");
      if (schlecht) listeMeldung.setAttribute("data-art", "warn"); else listeMeldung.removeAttribute("data-art");
    }
    probe.bereit = true;
    /* index.html?laden=<kennung> (aus dem Abspieler: „Herunterladen“) startet das schlichte Laden.
       Eine alte Kennung — in ?laden= oder im Anker #video-… — führt zur neuen Fassung (umleitungZiel). */
    try {
      var traegt = function (x, id) { return x.v.id === id || x.familie.some(function (f) { return f.id === id; }); };
      var kennt = function (id) { return karten.some(function (x) { return traegt(x, id); }); };
      /* Die Karte zu einer Kennung. Steht die Kennung als Fassung in einer Karte, wird sie dort gewählt. */
      var karteVon = function (id) {
        var k = karten.filter(function (x) { return traegt(x, id); })[0];
        return k && k.v.id !== id ? fassungWaehlen(k, k.familie.filter(function (f) { return f.id === id; })[0]) : k;
      };
      var gewuenscht = new URLSearchParams(location.search).get("laden");
      var anker = (/^#video-(.+)$/.exec(location.hash) || [])[1] || "";
      var ladenNeu = umleitungZiel(d, gewuenscht, kennt), ankerNeu = umleitungZiel(d, anker, kennt);
      var ersetzt = ladenNeu || ankerNeu;
      if (ersetzt) {
        var neu = karteVon(ersetzt);
        var hinweis = document.createElement("p");
        hinweis.className = "meldung"; hinweis.setAttribute("data-art", "gut"); hinweis.setAttribute("role", "status");
        hinweis.setAttribute("data-feld", "ersetzt");
        hinweis.textContent = "Dieses Video wurde durch eine neue Fassung ersetzt.";
        neu.el.insertBefore(hinweis, neu.el.firstChild);
        /* Die Adresse zeigt danach auf die neue Fassung: ein Neuladen oder Weitergeben trifft sie direkt. */
        if (history.replaceState) {
          var adr = new URL(location.href);
          if (ladenNeu) adr.searchParams.set("laden", ladenNeu);
          adr.hash = "#video-" + ersetzt;
          try { history.replaceState(history.state, "", adr); } catch (e) {}
        }
        if (!ladenNeu) { try { neu.el.scrollIntoView({ block: "start" }); } catch (e) {} }
        gewuenscht = ladenNeu || gewuenscht;
      }
      if (gewuenscht && KENNUNG.test(gewuenscht)) {
        var ziel = karteVon(gewuenscht);
        if (ziel) { try { ziel.el.scrollIntoView({ block: "start" }); } catch (e) {} laden(ziel, false); }
      } else if (KENNUNG.test(anker)) {
        /* Der Anker allein nennt eine Fassung, die in einer Karte mit anderen steht: sie wird gewählt und gezeigt. */
        var mitFassungen = karten.filter(function (x) { return x.familie.length && traegt(x, anker); })[0];
        if (mitFassungen) { try { karteVon(anker).el.scrollIntoView({ block: "start" }); } catch (e) {} }
      }
    } catch (e) {}
  }

  /* ── Installieren ── */
  var ereignis = null;
  function alsApp() {
    try {
      return matchMedia("(display-mode: standalone)").matches || matchMedia("(display-mode: window-controls-overlay)").matches ||
        matchMedia("(display-mode: minimal-ui)").matches || navigator.standalone === true;
    } catch (_e) { return false; }
  }
  function installMeldung(text) {
    var m = document.getElementById("install-meldung");
    if (!m) {
      m = document.createElement("div"); m.id = "install-meldung"; m.setAttribute("role", "status");
      var zu = document.createElement("button"); zu.type = "button"; zu.className = "rund"; zu.textContent = "✕";
      zu.setAttribute("aria-label", "Hinweis schließen");
      zu.addEventListener("click", function () { m.hidden = true; });
      var t = document.createElement("span"); t.id = "install-meldung-text";
      m.appendChild(zu); m.appendChild(t); document.body.appendChild(m);
    }
    document.getElementById("install-meldung-text").textContent = text;
    m.hidden = false;
  }
  function installKnopf() {
    var k = document.getElementById("installieren");
    if (!k) return;
    var app = alsApp();
    k.hidden = app;
    k.setAttribute("data-lage", app ? "app" : (ereignis ? "angeboten" : "nicht-angeboten"));
    k.title = ereignis ? "Als App installieren" : "Installieren — ein Tipp sagt, wie";
  }
  window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); ereignis = e; installKnopf(); });
  window.addEventListener("appinstalled", function () { ereignis = null; installKnopf(); installMeldung("Installiert. Die App liegt jetzt auf dem Startbildschirm bzw. Desktop."); });
  document.getElementById("installieren").addEventListener("click", function () {
    if (alsApp()) return;
    if (ereignis) {
      var e = ereignis; ereignis = null;
      e.prompt();
      e.userChoice.then(function (w) {
        installMeldung(w && w.outcome === "accepted" ? "Installiert. Die App liegt jetzt auf dem Startbildschirm bzw. Desktop." : "Nicht installiert — abgebrochen.");
        installKnopf();
      }).catch(installKnopf);
      return;
    }
    installMeldung("Der Browser bietet die Installation gerade nicht an.\n\n" +
      "Am Computer (Chrome oder Edge): rechts in der Adresszeile das Symbol „App installieren“ (Bildschirm mit Pfeil), " +
      "oder ⋮ → „Streamen, speichern und teilen“ → „Seite als App installieren“.\n\n" +
      "Am Tablet/Handy (Chrome): ⋮ → „App installieren“ bzw. „Zum Startbildschirm hinzufügen“.\n\n" +
      "Am iPhone/iPad (Safari): Teilen → „Zum Home-Bildschirm“.\n\n" +
      "Liegt schon eine Verknüpfung mit Chrome-Zeichen auf dem Startbildschirm, hält Chrome die Seite für installiert: " +
      "Verknüpfung entfernen, Seite neu laden, dann noch einmal.");
  });
  try { matchMedia("(display-mode: standalone)").addEventListener("change", installKnopf); } catch (_e) {}
  installKnopf();

  /* ── Neu laden: eigenen Vorrat leeren, Worker abmelden, mit geänderter Adresse laden ── */
  async function neuLaden(k) {
    k.disabled = true; k.setAttribute("data-laedt", "");
    try {
      if (window.caches && caches.keys) {
        var namen = await caches.keys();
        await Promise.all(namen.filter(function (n) { return EIGEN.test(n); }).map(function (n) { return caches.delete(n); }));
      }
    } catch (_e) {}
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
        var hier = new URL("./", location.href).href;
        var regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.filter(function (r) { return r.scope === hier; }).map(function (r) { return r.unregister(); }));
      }
    } catch (_e) {}
    location.replace(location.pathname + "?frisch=" + Date.now() + location.hash);
  }
  document.getElementById("neuladen").addEventListener("click", function () { neuLaden(this); });
  try {
    if (/[?&]frisch=/.test(location.search) && history.replaceState) history.replaceState(null, "", location.pathname + location.hash);
  } catch (_e) {}

  /* ── Glas-Knöpfe: neigen sich zum Zeiger, der Schimmer läuft mit ──
     Übernommen aus family-projekt.de (wireHoloButtons): ein Zuhörer für die
     ganze Seite, der Knöpfe und Vorschaubilder findet, auch wenn sie erst
     später entstehen. Setzt nur Variablen — das Bild macht das CSS.
     Bei „weniger Bewegung“ und am Finger (ohne Schweben) bleibt alles flach. */
  var NEIGBAR = ".knoepfe button, .rund, .vorschau";
  var ruhig = false;
  try { ruhig = matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (_e) {}

  /* Die Lage des Knopfs OHNE Neigung, aus dem Layout gerechnet (offsetLeft &
     Co. kennen keine transform). getBoundingClientRect() liefert dagegen das
     GENEIGTE Bild: die abgewandte Kante rückt dort um einige Pixel nach innen.
     Wer danach misst, verliert den Knopf am Rand unter dem Zeiger, die Neigung
     springt zurück, der Knopf ist wieder da — ein Flackern genau an der Kante. */
  function flach(el) {
    var op = el.offsetParent;
    if (!op) return null;
    var o = op.getBoundingClientRect();
    var x = o.left + op.clientLeft + el.offsetLeft, y = o.top + op.clientTop + el.offsetTop;
    return { left: x, top: y, right: x + el.offsetWidth, bottom: y + el.offsetHeight, width: el.offsetWidth, height: el.offsetHeight };
  }
  function glatt(el) { ["--mx", "--my", "--rx", "--ry"].forEach(function (n) { el.style.removeProperty(n); }); }

  if (!ruhig) {
    var aktiv = null;   /* der Knopf, der gerade geneigt ist */
    function loslassen() { if (aktiv) { glatt(aktiv); aktiv = null; } }
    document.addEventListener("pointermove", function (e) {
      if (e.pointerType === "touch") return;
      var el = e.target && e.target.closest ? e.target.closest(NEIGBAR) : null;
      if (!el && aktiv) {
        /* Der Zeiger steht über dem Rand, den die Neigung freigegeben hat:
           er gehört weiter zum Knopf, solange er in dessen flacher Lage ist. */
        var f0 = flach(aktiv);
        if (f0 && e.clientX >= f0.left && e.clientX <= f0.right && e.clientY >= f0.top && e.clientY <= f0.bottom) el = aktiv;
      }
      if (el !== aktiv) loslassen();
      if (!el || el.disabled) return;
      var r = flach(el);
      if (!r || !r.width || !r.height) return;
      var px = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      var py = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
      var max = el.classList.contains("vorschau") ? 4 : 9;   /* Grad; das große Bild nur sanft */
      el.style.setProperty("--mx", (px * 100).toFixed(1) + "%");
      el.style.setProperty("--my", (py * 100).toFixed(1) + "%");
      el.style.setProperty("--rx", ((0.5 - py) * 2 * max).toFixed(2) + "deg");
      el.style.setProperty("--ry", ((px - 0.5) * 2 * max).toFixed(2) + "deg");
      aktiv = el;
    }, { passive: true });
    /* Zeiger verlässt das Fenster, oder die Seite rollt unter ihm weg */
    document.addEventListener("pointerout", function (e) { if (!e.relatedTarget) loslassen(); }, { passive: true });
    addEventListener("scroll", loslassen, { passive: true, capture: true });
    addEventListener("blur", loslassen);
  }

  /* ── Offline-Schale ── */
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker.register("sw.js").catch(function () {});
  }

  listeLaden();
})();
