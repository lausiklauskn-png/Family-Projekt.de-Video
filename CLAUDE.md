**🔬 Regel: Forschung nur in Kimhub (Klaus 2026-10-31: „einheitlich alles in Kimhub … in den einzelnen Repos soll keine Forschungseinträge sein“):** jeder Forschungseintrag (Sitzungs-Befunde, Messungen, Stunden-Auswertungen, Forschungsnotizen) kommt nach **Kimhub `forschung/messungen/`**; in diesem Repo werden keine Forschungseinträge geführt und keine Forschungsdateien angelegt. Öffentliche Forschungs**aufgaben** stehen in Sage-Protokol.

# Family-Projekt.de · Videos — Sitzungs-Anker

Eine installierbare Seite (PWA) zum Herunterladen großer Videos. Kein
Build-Schritt, kein Server außer GitHub Pages. Gebaut am 2026-10-02 (Klaus:
*„die Downloadseite soll Standard werden bei uns für große Videos und soll auch
über eine App erreichbar sein. Also klick, klick und schwupps“*).

Adresse: https://lausiklauskn-png.github.io/Family-Projekt.de-Video/

## Wie es gebaut ist

| | |
|---|---|
| `videos.json` | die Liste; das Werkzeug schreibt sie, nie von Hand |
| `videos/<kennung>/teil-NN.bin` | das Video in Teilen zu 14 000 000 Bytes, je mit Größe und SHA-256 in der Liste |
| `assets/laden.js` | Liste zeichnen, Teile holen und prüfen, Speichern, Installieren, ⟳, Neigung |
| `assets/stil.css` | Farben aus family-projekt.de (Minze) und Sende-Prüfer (Petrol), Knöpfe nach family-project, flacher |
| `sw.js` | Offline-Schale: nur die Schale im Vorrat, **nie** `videos/` oder `videos.json` |
| `tools/video-aufnehmen.mjs` | aufnehmen · `--ersetzen` · `--entfernen` · `--liste` · `--kapitel` · `--kapitel-nachtragen` · `--texte` · `--umleitung` · `--fassung-von` · `--fassung-nachtragen` · `--fassung-loesen` |

**Ein Video aufnehmen:**

```bash
node tools/video-aufnehmen.mjs <datei.mp4> --id <kennung> --titel "<Titel>" [--beschreibung "…"] [--dateiname <name.mp4>] [--vorschau-bei <s>]
node tools/video-aufnehmen.mjs <datei.mp4> --id werbevideo-60s --titel "…" --ersetzen
node tools/video-aufnehmen.mjs <datei-720p.mp4> --id <kennung>-720p --titel "…" --ohne-film --anlauf   # Stream-Fassung: startet schnell
node tools/video-aufnehmen.mjs <datei.mp4> --id <kennung> --titel "…" --kapitel <kapitel.json>           # mit Kapiteln (siehe unten)
node tools/video-aufnehmen.mjs --kapitel-nachtragen <kennung> <kapitel.json>                            # Kapitel für ein vorhandenes Video
node tools/video-aufnehmen.mjs --texte <kennung> --titel "…" [--beschreibung "…"]                       # nur Titel und Beschreibung ändern, ohne neu aufzunehmen
node tools/video-aufnehmen.mjs --umleitung <alte-kennung> <neue-kennung>                                # alte Links führen zur neuen Fassung
node tools/video-aufnehmen.mjs <datei-480p.mp4> --id <kennung>-480p --titel "…" --ohne-film --anlauf --fassung-von <kennung>   # weitere Fassung desselben Videos
node tools/video-aufnehmen.mjs --fassung-nachtragen <kennung>-480p <kennung>                            # einen vorhandenen Eintrag als Fassung eintragen
```

Messwerte (Bild, Länge, fps, Ton) kommen aus `ffprobe`. Fehlt es, steht `null`
da und die Seite sagt „nicht gemessen“ — nie eine geratene Zahl.

## `apps.json`: Liste der Apps für die HTML-Datei „Alle Apps“ (Klaus 02.01.2027)

Die Datei gibt Klaus selbst weiter; sie ist nicht für alle gedacht. Darum **keine Seite dazu und kein Link hierauf**. Sie liest beim Öffnen und bei „Aktualisieren“ diese Liste: je App `n` Name, `r` Repo (Versionen und Downloads fragt sie bei GitHub), `b` Browser-Fassung, `z` Mindestversion, `v` Video, `t` ein kurzer Satz. Nur Öffentliches, nichts Persönliches. Nach jeder Ausgabe einer App `z` und `t` nachziehen. Was nicht genau passt (andere Adressen, Sonderzeichen in `r`), überspringt die Datei.

## Was hier leicht kaputtgeht

- **Cache-Bump:** wer eine Datei aus `SCHALE` in `sw.js` ändert, erhöht
  `CACHE_VERSION` (`fp-videos-vN`) **und** die `?v=` in `index.html` und in
  `SCHALE` — wortgleich, sonst holt der Worker eine andere Adresse als die Seite.
  Die Smoke-Probe misst das.
- **⟳ räumt nur Vorräte mit `fp-videos-`.** github.io ist eine geteilte Adresse;
  ein Muster, das alles trifft, nähme den Geschwister-Apps ihren Vorrat.
- **Texte aus `videos.json` gehen nie über `innerHTML`** — immer `textContent`.
- **Grenzen:** ganze Seite ≤ 1 GB (Pages), jede Datei < 50 MB, ein Video ≤ 100
  Teile. Das Werkzeug prüft alles **vor** dem Schreiben.
- **Entfernen macht das Depot nicht kleiner** — die Historie behält jedes Video.
  Ein ersetztes Video wächst das Depot um seine volle Größe.
- **Pushen in Etappen:** ein Push mit 190 MB riss im Behälter ab. Je Push etwa
  fünf Teile, mit ausdrücklicher Refspec.
- **Das Depot ist öffentlich.** Nichts hineinlegen, was nicht jeder laden darf.
- **Manifest-`id` ist `/Family-Projekt.de-Video/`, nie `./`** (Klaus 2026-10-18, chrome://webapks): Chrome löst `id`
  gegen den URSPRUNG auf — `./` wird zu `https://lausiklauskn-png.github.io/`, für jede App dort gleich, und Chrome
  hielt zehn Apps für eine. `tests/smoke.mjs` rechnet wie Chrome, Gegenprobe `MANIFESTID:`. Eine schon installierte
  Kopie einmal deinstallieren und neu installieren. Cache `fp-videos-v12`.

## ⚠ Die Neigung flackerte an der Kante — und `getBoundingClientRect` war schuld

Die Knöpfe kippen dem Mauszeiger nach (bis 9°, das Vorschaubild 4°; nicht am
Finger, nicht bei „weniger Bewegung“, nicht ausgeschaltet). `getBoundingClientRect()`
liefert das **geneigte** Bild: die abgewandte Kante rückt einige Pixel nach innen.
Wer danach misst, verliert den Knopf am Rand unter dem Zeiger, die Neigung springt
zurück, der Knopf ist wieder da — ein Flackern genau an der Kante.

Gemessen wird deshalb die **flache** Lage aus dem Layout (`flach()`: offsetLeft
und Co. kennen keine transform), und ein Zeiger über dem freigegebenen Rand gehört
weiter zum Knopf, solange er in dessen flacher Lage steht. Die Probe misst beide
Richtungen: am Rand bleibt die Neigung stehen, drei Pixel daneben liegt der Knopf flach.

⚠ **Und zwei Fassungen der Probe maßen den falschen Augenblick:** die erste las
die Lage des Knopfs, während die Karten noch auftauchten (bis 16 px tiefer); eine
spätere wartete nach dem Rollen 150 ms und war in einer Kopie einmal rot. Gemessen
wird jetzt nach dem Ende aller endlichen Animationen, und beim **ersten**
scroll-Ereignis — danach schickt der Browser selbst eine Zeigerbewegung, und die
legte den Knopf ebenfalls flach.

⚠ **Und die Kante selbst hing an der Last der Maschine.** Die Neigung läuft
`transform .14s` aus; mitten im Übergang lag der Knopf in der Wegwerf-Kopie noch
unter dem Zeiger, und die Gegenprobe KANTE fiel an der **Vorbedingung** statt am
Wächter („aus falschem Grund“). Nach jeder Bewegung wartet die Probe jetzt, bis
die Animationen des Knopfs stehen — eine Bedingung, keine Frist.

⚠ **Eine Probe, die auf etwas wartet, das nicht kommt, misst danach nichts.**
Im Fall VORRAT kam „Weiter laden“ nicht zu „fertig“, die Probe wartete 30 s auf
einen Download und stolperte — Vorrat, offline und ⟳ blieben ungemessen.
Gespeichert wird jetzt nur, wenn die Karte wirklich fertig ist; sonst zwei rote
Zeilen mit Grund, und die Probe läuft weiter.

## ⬇ Drei Lade-Wege, derselbe Inhalt (Klaus 2026-10-02) — seit dem Abend vier, siehe unten

Klaus: *„verschiedene Möglichkeiten des Herunterladens … mit verschiedenen
Hintergründen … aber jeweils immer die gleichen Videos“*. Jede Karte trägt:

| Knopf | was während des Ladens zu sehen ist |
|---|---|
| **Schlicht laden** (`laden`) | nur der Fortschritt — wie bisher |
| **Laden mit Hintergrundbildern** (`laden-bilder`) | Hintergrundbilder und Mycel, keine App-Szenen, **keine Musik**; das Vorschaubild bleibt sichtbar |
| **Laden mit Werbeschau** (`laden-schau`) | die Werbeschau mit App-Szenen und Musik (Knopf „Musik aus“) |

- **Geladen und geprüft wird in allen drei Wegen genau dasselbe** — die Teile,
  ihre SHA-256, die ganze Datei. Die Schau ist nur Begleitung (`k.schau`), sie
  pausiert bei einem Fehler, läuft bei „Weiter laden“ weiter und endet bei „fertig“.
  Die Browser-Probe lädt in beiden Schau-Wegen und vergleicht den Download Byte für Byte.
- `assets/ladeschau.js` + `assets/ls/` (Bilder, Clips, `musik.mp3` = die Spur des
  Werbevideos) stammen aus der Ladeschau-Vorschau vom selben Tag, **Fassung 3**
  (die Fassung 2 schnitt Texte am Fensterrand ab und ist nicht übernommen).
  Der Ordner kommt aus `window.LADESCHAU_BASIS` (laden.js setzt `assets/ls/`).
- **Erst auf Tipp geladen**, nicht im Installations-Vorrat. **three.js r128 kommt
  von cdnjs** — erst nach dem Tipp auf einen Schau-Knopf; offline oder gesperrt
  fällt das Mycel weg, geladen wird trotzdem (eine Warnung sagt es).
- ⚠ **Nicht gemessen:** die Schau am Tablet (Ruckeln, Akku), und ob drei Knöpfe
  neben „Speichern“ am Handy gut zu treffen sind. Klaus entscheidet nach dem
  Sichttest, welche Wege bleiben.
- Proben: `smoke` § D2 · `browser` § 2e2 · Gegenprobe `BILDER:`, `SCHAUENDE:`, `BASIS:`.

### Klaus' Sichttest am Tablet (2026-10-02)

*„es ruckelt an den Rändern rechts, links, oben"* (etwa ab Teil 7) · *„die
Hintergrundbilder … sehr milchig"* · *„ich habe sogar eins, zwei, dreimal gespeichert,
weil es nicht angezeigt wurde"*. Geändert:

| | vorher | jetzt |
|---|---|---|
| Fenster über der Schau | im hellen Gerätethema **galten die dunklen Schau-Farben gar nicht** (`stil.css` `:root:not([data-theme=dark])` schlug `html.ls-an`), dazu falsche Token-Namen und zwei tote Selektoren (`.fassung`, `.blatt>header` gibt es nicht) — helle Karten, blasse Schrift über den Bildern | `html.ls-an:root` mit den Tokens aus `stil.css`: Karten 90 % dunkel in **beiden** Themen, Überschrift mit Schatten, **kein** Weichzeichner (nur der kleine Musik-Knopf trägt einen) |
| Hintergrund | `inset:-6%`, Zoom 1,04→1,16 **mit** Seitwärtsschub, alle 8 Bilder mit `will-change` | `inset:0`, Zoom 1,02→1,08 ohne Schub, 24 s; Ebene nur für das sichtbare und das ausblendende Bild; Bilder vorab entschlüsselt |
| Bilder | 1280×720, Deckkraft 0,55, Sättigungsfilter | **1920×1080** aus `family-project/werbevideo/assets/bg/`, Deckkraft 0,82, Vignette schwächer |
| Korn | lief (0,6 s Schritte) | steht still, halb so stark |
| Mycel | Pixeldichte bis 1,5 | bis 1,25 |
| Speichern | jeder Tipp ein neuer Download | ein zweiter Tipp binnen 15 s lädt nicht noch einmal und sagt, dass die Datei ein paar Sekunden braucht |

⚠ **Die Ursache des Ruckelns ist nicht gemessen** — headless gibt es kein Tablet.
Weggenommen ist, was am meisten kostet (Weichzeichner über bewegtem Grund, acht
übergroße Ebenen, laufendes Korn). Ob es reicht, sagt erst Klaus' nächster Sichttest.
`ls/` wiegt jetzt 4,7 MB statt 2,7 MB (wird erst auf Tipp geladen).
„Googlen" ist nicht untersucht: die Seite lädt nichts von Google (nur three.js von cdnjs).
⚠ **Das „Milchige" war vor allem ein Farbfehler, kein Bildfehler** — gefunden an einem
Bildschirmfoto im hellen Thema, nicht durch Nachdenken. Die Browser-Probe läuft mit
hellem Gerätethema (Playwrights Vorgabe) und misst jetzt Überschrift (hell) und Karte
(dunkel). Der Weichzeichner-Wächter suchte nur an `.fassung` und war blind (Gegenprobe);
er prüft jetzt jede Regel der Ladeschau.
Proben: `smoke` (Ladeschau-Zeilen) · `browser` (zweiter Tipp, Farben im hellen Thema) · Gegenprobe `RUCKELN:` (4), `FARBEN:` (1), `SPEICHERN:` (1).

## 🎬 Der vierte Weg: Laden mit Vorschaufilm (Klaus 2026-10-02)

Knopf **„Laden mit Vorschaufilm"** (`laden-film`, Art `film`). Hintergrundbilder und
Werbeschau bleiben unverändert. Geladen und geprüft wird wie in den anderen drei Wegen.

| | |
|---|---|
| Ablauf | erst der Vorschaufilm (stumm), dann die App-Szenen in Schleife, bis alle Teile geprüft sind; **erst dann** das Finale |
| vorab | alle Symbole und Clips werden beim Start geladen und entschlüsselt (`_zustand().vorab`) — kein schwarzer Handyrahmen, kein spätes Icon; eine Szene, deren Bild nicht bereit ist, wird übersprungen und gezählt |
| Abwechslung | Scanner (Klaus 2026-10-02: „nicht pro Bild zwei, dreimal“): **höchstens einer je Hintergrundbild**, abwechselnd von oben nach unten und von rechts nach links (`SCAN_ARTEN`); jede weitere Szene auf demselben Bild wird nur überblendet. Hintergründe reihum, je mit wechselnder Bewegung und Überblendung (blende · wisch · kreis) |
| Finale | `ende()` wartet im Film-Modus 2,8 s (bei „weniger Bewegung" 1,2 s), damit das Finale sichtbar bleibt |
| Film fehlt / lädt nicht | nach 12 s „laedt" gilt er als `fehler`, es geht mit den App-Szenen weiter — geladen wird trotzdem |

- **Das Werkzeug legt `videos/<kennung>/vorschau.mp4` an** (960×540, H.264, ohne Ton,
  ≤ 14 MB, Bitrate aus der Länge) und trägt `vorschauFilm {pfad, groesse, sha256}` in
  `videos.json` ein. Für ein vorhandenes Video: `node tools/video-aufnehmen.mjs --film-nachtragen <kennung>`.
- **Der Knopf steht nur da, wenn die Liste einen gültigen Film nennt** (`filmGueltig` in
  `laden.js`: Pfad genau `videos/<id>/vorschau.mp4`, Größe 1…14 000 000, SHA-256 aus 64 Hex).
  `ladeschau.js` prüft den Pfad beim Start noch einmal. Der Film steht **nicht** im Vorrat.
- Cache: `fp-videos-v7`, `laden.js?v=7`, `ladeschau.js?v=4`. Proben zum Scanner: `smoke` (zwei Richtungen) · `browser` (je Bild höchstens einer, Richtung wechselt) · Gegenprobe `SCANNER:` (3 Fälle).

⚠ **DER TEST-BROWSER SPIELT KEIN H.264 — gemessen: `canPlayType("avc1")` ist leer.** In der
ersten Fassung der Probe landete der echte Film deshalb immer in `fehler`, und der Film-Weg war
**ungemessen**, obwohl alles grün war (die Probe ließ „laedt" als ersten Zustand gelten). Seitdem
liegt für probe-a ein **VP9-Stellvertreter** an derselben Adresse; gemessen werden `laeuft`,
`fertig` und die App-Szenen danach. Aus demselben Grund laufen die zwei Clips der App-Szenen
(H.264) in der Probe nie (`clipsBereit: 0`) — die Szenen fallen dort auf die Symbole zurück.

> **Nachtrag 2027-01-01 (gemessen):** der Testbrowser der Kapitel-Sitzung — Chromium 159.0.8154.112, Playwright-Bau 1243 —
> **spielt H.264** (`canPlayType('video/mp4; codecs="avc1.42E01E"')` ist „probably“). Der Satz oben galt für den damaligen
> Browser. Die VP9-Stellvertreter bleiben (die Probe soll auch dort laufen, wo H.264 fehlt); die Browser-Probe misst die
> Sprungadresse seitdem zusätzlich am echten MP4, wenn der Browser es spielt, und sagt es sonst dazu.

⚠ **Nicht gemessen:** Film und Clips am Tablet (Chrome auf Android spielt H.264), Ruckeln,
Akku; echte github.io-Auslieferung.

Proben: `smoke` (`filmGueltig` an gestellten Einträgen, beide Richtungen) · `browser` § 2e2
(vier Knöpfe, Film läuft und endet, Finale nie vor dem letzten Teil, Download Byte für Byte) ·
Gegenprobe `FILM:` (6 Fälle). Gemessen 2026-10-02: `browser` 117 grün · 0 ROT, `smoke` grün, Gegenprobe in einer Wegwerf-Kopie **6 gefangen · 0 blind · 0 aus falschem Grund · 0 tote Anker**.

## Prüfen

```bash
node tests/smoke.mjs        # ohne Browser
node tests/browser.mjs      # echter Browser (playwright-core + Chromium)
node tests/gegenprobe.mjs   # in einer Wegwerf-Kopie; NUR_ANKER=1 · NUR_FALL="KANTE:"
```

Fehlt der Browser, meldet die Browser-Probe „nicht lauffähig“ mit Rückgabe 2.
Die Gegenprobe prüft je Fall, ob die rote Zeile den Namen **ihrer** Zusicherung
trägt; „gefangen“ allein reicht nicht.

⚠ **Benannte Grenze:** die Neigung am **Finger** (keine) ist nicht gemessen —
`pointerType` lässt sich im Headless-Browser nicht auf „touch“ stellen, ohne die
Touch-Ereignisse selbst zu stellen. Ebenso nicht gemessen: Laden und Speichern am
Tablet und echte github.io-Auslieferung (aus dem Behälter gesperrt, 403).

> **Nachtrag 2027-01-01:** github.io ist aus dem Behälter erreichbar und gemessen, und Klaus hat 720p am Tablet gesehen („sehr gut“).
> Beides steht im Abschnitt „Abschnitt-Modus“, „Gemessen und nicht gemessen“.

## ▶ Abspielen, während es lädt (Klaus 2026-10-05)

Klaus: *„Das Werbevideo soll wie ein normales Video laufen … Stopp und Zurück
sollen jedes Laden unterbrechen, was geladen ist, bleibt."*

- `abspielen.html` + `assets/abspielen.js`: Zeit, ▶/⏸, ±10 s, Stopp, Ton, Vollbild,
  Vorratsanzeige. Marken `data-video-quelle`, `data-video-weg`, `data-video-sw`, `data-video-laden`.
- `assets/abspielen-kern.js` (`self.FPAbspielKern.antwort(req, id, basis)`) läuft im
  Service-Worker (`importScripts`, Route `videos/<id>/abspielen.mp4`): Range → 206 bis zum
  Ende des Teils, nächster Teil vorgeholt; ohne Range 200 als Strom; 416/404/503/502.
  Jeder Teil 3 Versuche, Größe und SHA-256 geprüft, höchstens 3 Teile im Speicher, nie im Cache.
- Stopp und Zurück unterbrechen jedes Laden (auch `?laden=`); geprüfte Teile bleiben.
- Dieselben zwei Dateien sollen **byte-1:1** nach family-project (Plan:
  `Kimhub/docs/sessions/BRIEF_werbevideo-family-project.md`) — hier pflegen, dort kopieren.
- Gegenproben `ABSPIEL:` 8 gefangen · `STOPP:` 5 gefangen, 0 blind. Der Testbrowser hat
  kein H.264, die Probe nimmt einen VP9-Stellvertreter. ⚠ Am Tablet und mit dem echten
  MP4 nicht gemessen.

## 🖼 Der Rahmen-Spieler für family-projekt.de (Klaus 2026-10-06)

Klaus: *„Das Video soll auf family-projekt.de laufen, im Vorschaufenster der
Startseite … nicht automatisch starten, sondern erst auf Klick … gestreamt …
Herunterladen … verschiedene Qualitäten … wieder gestoppt … Vollbildmodus."*

`assets/abspielen-rahmen.js` baut sich **in einen fremden Behälter**
(`[data-video-rahmen]`), statt feste IDs zu suchen wie `abspielen.js`. Er wird
**byte-1:1** nach `family-project/assets/` kopiert und dort per SHA-256 gepinnt
(`tests/smoke_werbevideo.mjs`) — **hier ändern, dort neu kopieren, Pin nachziehen.**

| | |
|---|---|
| vor dem Tipp | **lädt nichts**: `preload="none"`, keine Quelle, das Bild des Behälters bleibt Vorschaubild; die Leiste liegt `position:absolute` darüber |
| Leiste | ▶/⏸ · ⏹ · −10 · Ladebalken (gespielt / geladen) · Zeit · +10 · 🔊 · Qualität ⬇ · Vollbild; Symbole als SVG, nicht als Schriftzeichen |
| ⏹ Stopp | nimmt die Quelle weg (`removeAttribute("src")` + `load()`): jedes Laden hört auf, das Bild steht wieder da, die gemerkte Stelle ist vergessen |
| Menü | füllt den Behälter (am Handy ~110 px hoch): Qualität · ±10 s und Ton · ⬇ je Qualität mit Größe aus `videos.json` (erst beim Öffnen gefragt) |
| Merken | die Stelle in `localStorage` (Marke `data-video-merken`); nach dem Neuladen „weiter bei …", **kein** Selbststart |
| schmal | unter 460 px wandern ±10 s und Ton ins Menü, unter 330 px die Größen in den `title` |

Marken am Behälter: `data-video-id` (Pflicht) · `-fassungen` (`kennung:Name …`) ·
`-titel` · `-weg` · `-sw` · `-quelle` · `-laden` · `-merken` · `-ausweich`.

**Die Qualitäten sind eigene Einträge:** `werbevideo-67s-720p` (27,3 MB) und
`werbevideo-67s-480p` (9,9 MB), mit ffmpeg aus den geprüften Teilen von
`werbevideo-67s` gerechnet (H.264, `+faststart`), aufgenommen mit dem neuen
Schalter **`--ohne-film`** (eine kleinere Fassung braucht keinen eigenen
11-MB-Vorschaufilm). Gestreamt wird zuerst 720p — das Original hat 23 Mbit/s.

⚠ **Das Werkzeug stellt das zuletzt aufgenommene nach oben.** Auf der Liste stehen
jetzt 480p und 720p **vor** dem Original, und `abspielen.html` ohne `?id=` zeigt
das erste — also 480p. Benannt, nicht geändert: `videos.json` schreibt das Werkzeug,
nie die Hand.

Proben: `smoke` (Rahmen-Spieler ohne Browser, `--ohne-film`). Die Wirkung misst
`family-project/tests/smoke_werbevideo.mjs` im echten Browser mit VP9-Stellvertreter.

**Nach Klaus' erstem Test (2026-10-06):** *„Rechts und links sind ein großer breiter
Balken … Sobald das Video fertig ist, soll es automatisch wieder in die Grundansicht
zurückgehen … beim Start … mit Punkten, die kurz umkreisen."*

- **Der Rahmen nimmt beim Abspielen die Form des Films an.** Die Balken kamen vom
  Bildmaß (`aspect-ratio:2.5016` inline) gegen einen 16:9-Film mit `object-fit:contain`.
  Statt den Rahmen nur breiter zu ziehen, gilt außerhalb von `ruhe` das Verhältnis
  `--vr-format` (bei `loadedmetadata` aus `videoWidth/videoHeight`, Vorgabe 16:9),
  höchstens `85vh` hoch, mittig; im Vollbild `auto`. In Ruhe steht wieder das Bildmaß.
  Beim Start rückt `scrollIntoView({block:"nearest"})` die Leiste ins Fenster.
  ⚠ Der Rahmen wird beim Start höher — das ist ein Sprung nach einem Tipp, kein CLS beim Laden.
- **Am Ende `stoppe()`:** Bild wieder da, keine Quelle, keine Stelle gemerkt, Vollbild zu.
- **Acht kreisende Punkte** (`.vr-punkte`, `steps(8)`) in der Meldung „wird vorbereitet"
  und in der Warte-Pille; die Pille steht auch beim ersten Start, solange `readyState < 3`.
  Bei „weniger Bewegung" stehen sie still.
- Gemessen im Browser in family-project (`smoke_werbevideo` B2/B8/B10): Rahmen 1.7778 beim
  Film 1.7778, Film füllt ihn, nach Stopp und am Ende wieder 2.5016. Gegen die alte Datei
  fallen genau diese drei Wächter. ⚠ Am Tablet nicht gemessen.

**Die schlanke Leiste (Klaus 2026-10-06):** beim Abspielen tritt die Leiste nach
`LEISE_MS` (2,5 s) zurück (`data-vr-leise`); ein Tipp aufs Video holt sie wieder, statt
anzuhalten (`wach()`); die Qualitätsangabe („720p") verschwindet nach `QUAL_MS` (2 s);
sichtbar steht nicht mehr der Name des Videos, nur „weiter bei mm:ss", wenn eine Stelle
gemerkt ist. Datei byte-gleich mit family-project (Pin `bfc69ca9…460e`). Proben: vier
Text-Wächter in `smoke` (160 grün), je von Hand sabotiert → genau ihre rote Zeile; die
Wirkung misst `smoke_werbevideo` B11 in family-project. Nicht im Vorrat (`SCHALE`),
deshalb kein Cache-Bump. ✅ Am Tablet bestätigt (Klaus 2026-10-06: *„Man sieht gar nichts
mehr. So, genauso sollte es sein."*). Hier stand: *„⚠ Am Tablet nicht gemessen (Ausblenden mit
dem Finger)."*

**Die Leiste selbst ist unsichtbar (Klaus 2026-10-06, #10):** nur ▶ und Vollbild bleiben zu
sehen; `.vr-leiste` ohne Grund und Schatten, die Zeit mit Text-Schatten. Pin in family-project
`3e5c3b7c…a905a`, gemessen dort in `smoke_werbevideo` B11, Gegenprobe `LEISTE:`.

## ⏳ Lädt zu lange, Punkte unsichtbar (Klaus 2026-10-06)

Klaus: das Video lädt viel länger als 67 s und ruckelt; die kreisenden Punkte bei
„lädt kurz vor …" sind nicht zu sehen.

| | |
|---|---|
| **Herunterladen hält an** | ein Tipp auf einen Download im Rahmen-Menü (`.vr-laden`) hält das laufende Video an und merkt die Stelle — sonst teilen sich Stream und Download die Leitung |
| **ein Teil nur einmal übers Netz** | `sw.js` fragt bei `videos/<id>/teil-NN.bin` zuerst `FPAbspielKern.ausVorrat()`: hält der Kern den Teil (fertig oder unterwegs), kommt er von dort. Sonst geht die Anfrage wie bisher am Worker vorbei, mit den drei Versuchen der Seite. `laden.js` prüft weiter selbst |
| **Punkte** | 24 px statt 14, Punkte 5 px statt 3, und die Pille steht **mindestens 0,8 s** (`WARTE_MIN_MS`) — im Rahmen-Spieler **und** auf `abspielen.html` (dort gab es gar keine) |

Proben: `smoke` (`LADENPAUSE:`, `TEILVORRAT:`, `PUNKTE:`) · `browser` (Teil 0 aus dem Kern,
Server-Zähler unverändert; ein Teil, den der Kern nicht hält, +1; Punkte 24 px) · Gegenprobe
`LADENPAUSE:`, `TEILVORRAT:`, `TEILVORRAT2:`, `PUNKTE:`, `PUNKTEZEIT:` — je von Hand mit
`NUR_FALL` gefahren, alle 5 gefangen, jede rote Zeile mit ihrem Namen.

⚠ **Die Sperre geht nur in EINE Richtung.** Lädt die Seite zuerst und spielt danach, holt
der Kern die Teile trotzdem neu (er sieht die Abrufe der Seite nicht). Und der Download aus
family-projekt.de läuft auf github.io in einem anderen Worker — dort teilen sich die zwei
nichts; dort hilft nur das Anhalten.

⚠ **BENANNTE GRENZE, gelesen, nicht gemessen:** der Kern antwortet erst, wenn der **ganze**
Teil (14 MB) da und geprüft ist. Bei 720p (27 MB, 2 Teile) heißt das: das erste Bild kommt
erst, wenn die erste Hälfte der Datei geladen ist. Bei 10 Mbit/s sind das rund 11 s Punkte, bei 5 Mbit/s rund 22 s.
Kleinere Teile für die Stream-Fassungen wären die eigentliche Abhilfe.

✅ **Gebaut am 2026-10-23: `--anlauf`** (Klaus: *„er lädt den ersten Teil, fängt an zu spielen und lädt im Hintergrund den
zweiten“*). Die ersten Teile sind 2 · 4 · 8 MB, danach 14 MB (`ANLAUF`, `teilGroessen()` im Werkzeug). Der Kern kann
verschieden große Teile schon immer (Größe je Teil aus der Liste) und holt den nächsten Teil vor — geändert ist nur
das Zerlegen. Mit `--anlauf` aufgenommen: `private-brain-pro-film-720p` und die vier `private-brain-pro-handbuch*-720p`.
Rechnung: 2 MB statt 14 MB vor dem ersten Bild, bei 5 Mbit/s rund 3 s statt 22 s. Proben `smoke` `ANLAUF:` (4).
⚠ Am Tablet und auf github.io nicht gemessen. Die übrigen Videos sind unverändert (ein Neuzerlegen legt ihre volle
Größe noch einmal in die Historie).

Cache `fp-videos-v11`, `stil.css?v=4`, `abspielen.js?v=4`, `abspielen-kern.js?v=2`.

## ⏸ „Lädt seit einer halben Stunde, Teil 2 von 6" (Klaus 2026-10-23)

Werbefilm Private Brain Pro, Full HD (78 MB): Teil 1 kam, Teil 2 stand eine halbe Stunde. Die Teile auf dem Server
stimmen (Größe und SHA-256 nachgerechnet). Die Ursache lag im Holen: **ein `fetch` hat keine eigene Frist.** Bleibt
die Leitung mitten im Teil stehen (WLAN, Funk, Server), wartet er für immer, und die Seite zeigte nicht einmal, dass
nichts mehr kommt — der Stand sprang nur am Ende eines Teils.

- `laden.js`: Teil wird Stück für Stück gelesen (`lesen`), der Stand zählt **innerhalb** des Teils mit
  („Teil 2 von 6 · 17,3 MB von 78,0 MB"). Kommt `STILLE_MS` (25 s) lang kein Byte, wird der Versuch abgebrochen
  und neu begonnen; die Meldung sagt es („die Leitung stand 25 s still — neuer Versuch (2 von 3)"). Stopp wirkt weiter.
- `abspielen-kern.js`: derselbe Wächter (20 s) im Worker. `ausVorrat` wartet höchstens so lange auf einen Teil, den
  der Kern gerade holt, und geht dann selbst ins Netz — vorher hing die Seite an einem hängenden Vorladen des Kerns mit.
- Proben: `browser` HAENGT (Server schickt die halbe Datei und schweigt), `smoke` HAENGT (2) · Gegenprobe `HAENGT:`,
  `HAENGT2:`. Von Hand in einer Kopie: ohne den Wächter die rote Zeile HAENGT als erste.
- ⚠ **Nicht nach family-project kopiert:** der Kern dort ist eine byte-1:1-Kopie (Pin), das Depot ist in dieser
  Sitzung nicht erreichbar. Der Rahmen-Spieler auf family-projekt.de hat den Wächter also noch nicht.
- ⚠ Warum die Leitung stand, ist nicht gemessen (github.io ist aus dem Behälter gesperrt). Am Tablet nicht gemessen.

Cache `fp-videos-v13`, `laden.js?v=9`, `abspielen-kern.js?v=3`.

## 🎞 Private Brain Pro: nur die besten Fassungen (Klaus 2026-10-23)

Klaus: *„nur die besten Varianten … nicht alle anbieten“*, *„jeweils immer zwei Formate“*. Neu aufgenommen nach dem
Siegel-Fehler (Privat-Brain-Pro #73), alle Full HD und mit `--anlauf`:
`private-brain-pro-film` (quer) · `private-brain-pro-film-hoch` (neu, der Querfilm mittig auf dunklem Grund mit Logo) ·
`private-brain-pro-handbuch` (♪1 Mix) · `private-brain-pro-handbuch-uplifting` (♪2) · `private-brain-pro-handbuch-hoch-uplifting`.
Mit `--entfernen` von der Seite genommen (in der Historie): alle fünf `…-720p` und `private-brain-pro-handbuch-hoch` (Mix).
Dazu `workfloh-pdf-erklaervideo-quer` und `workfloh-pdf-versteckte-befehle` mit `--anlauf` neu zerlegt (Bild unverändert).
Seite danach 800,9 MB von 1 000 MB. ⚠ Am Tablet nicht gemessen.

## 🎞 Private Brain Pro: je Film EINE Fassung im neuen Design (Klaus 2026-10-25)

Klaus: *„nur noch eine gute Fassung“*, gestreamt und herunterladbar wie das Werbevideo. Neu aufgenommen mit Private Brain
Pro (Stand .35, Privat-Brain-Pro #83), mit `--ersetzen --anlauf`: `private-brain-pro-film` (1:45, 92,5 MB) und
`private-brain-pro-handbuch` (3:43, 42,1 MB). Entfernt (in der Historie): `private-brain-pro-film-hoch`,
`private-brain-pro-handbuch-uplifting`, `private-brain-pro-handbuch-hoch-uplifting`. Seite danach 689,6 MB von 1 000 MB.
Die Kennungen bleiben, Links im Geschenk und in den Anleitungen gelten weiter. ⚠ Am Tablet nicht gemessen.

## 📑 Kapitel im Abspieler und Sprungadressen (Klaus 2027-01-01)

Klaus: *„unter dem Video … in der Leiste verschiedene Punkte für die Bedienung. Zum Beispiel Scan, ein Button, dann springt
es zu dem Punkt im Video, wo es das nochmal erklärt … wie ein Handbuch als Video."*

| | |
|---|---|
| Daten | `kapitel: [{ id, t, titel }]` am Eintrag in `videos.json`. Nur das Werkzeug schreibt sie: `--kapitel <datei.json>` beim Aufnehmen, `--kapitel-nachtragen <kennung> <datei.json>` danach (ersetzt die ganze Liste, `[]` nimmt sie weg, die Videodateien bleiben unberührt) |
| geprüft **vor** dem Schreiben | `id` nach der Regel der Video-Kennung, eindeutig je Video · `t` Zahl in Sekunden, streng aufsteigend, kleiner als die **gemessene** Länge (ohne gemessene Länge keine Kapitel) · `titel` eine Zeile, höchstens 32 Zeichen · höchstens 40 Kapitel · nur diese drei Felder |
| `--ersetzen` | bei einem Eintrag mit Kapiteln nur mit `--kapitel` (mit dem neuen Video ändern sich die Zeiten) oder ausdrücklich `--ohne-kapitel` — sonst fielen sie still weg |
| Seite | unter dem Zeitbalken eine Leiste, ein Knopf je Kapitel (Titel, klein die Zeit, 48 px hoch). Tipp springt **und spielt**. Das laufende Kapitel trägt `aria-current` und rollt in der Leiste ins Bild. Auf dem Zeitbalken sitzt je Kapitelgrenze eine Marke. Ohne Kapitel: Leiste verborgen, der Regler ist der des Browsers — die Seite ist bildgleich mit vorher |
| Tastatur, Vorleser | `role="toolbar"` mit dem Namen „Kapitel“; die Leiste ist **ein** Halt in der Tab-Folge, Pfeile / Pos1 / Ende wechseln den Knopf, Enter springt; die Marken sind `aria-hidden` |
| dieselbe Regel zweimal | `kapitelAus()` in `abspielen.js`, `kapitelPruefen()` im Werkzeug — `smoke` gibt beiden dieselben Listen. Zwei gewollte Unterschiede: ein unbekanntes Feld und eine fehlende Länge lehnt nur das Werkzeug ab (die Seite aus dem Vorrat soll eine neuere Liste nicht verwerfen) |

**Eingetragen** (Listen aus den Bauquellen der Video-Bausitzung; jede Fassung desselben Schnitts trägt dieselbe Liste):
`workflow-pdf-pro-erklaervideo-entwurf` + `-480p` + `-1080p` je 16 Kapitel · `workflow-pdf-pro-kurz-entwurf` + `-480p` je 10 ·
`private-brain-pro-handbuch-entwurf` + `-480p` + `-1080p` je 11. Hier an Standbildern nachgestellt (37 Kapitel, je vier Bilder
um die genannte Zeit): bei jeder Zeit steht schon das Schild des neuen Kapitels im Bild. Die Zeiten liegen 0,4 s nach dem Schnitt —
eine Sprungadresse wählt die Stelle nur vor, und das Standbild soll schon das neue Kapitel zeigen.
Wird ein Schnitt ersetzt, kommen neue Zeiten; **die Kennungen bleiben**.

### ⚠ Zugesagte Schnittstelle: Sprungadressen

Die Apps verlinken Kapitel unter „Hilfe“. Diese Adressen stecken dann fest in **ausgelieferten** Apps —
**die Form wird nicht mehr geändert**, und eine Kapitel-Kennung wird nicht umbenannt:

```
abspielen.html?id=<video-kennung>&kapitel=<kapitel-kennung>
abspielen.html?id=<video-kennung>&t=<sekunden>
```

- **Vorgewählt, kein Selbststart:** die Stelle steht, der Knopf ist hervorgehoben, die Meldung sagt „Bereit bei „Scannen“ (0:29).“ — ▶ startet dort.
- Eine dritte Form zeigt ein Kapitel für sich: `…&kapitel=<kapitel-kennung>&abschnitt=1` — siehe „Abschnitt-Modus“ unten.
- Stehen beide da, gilt `kapitel`. Kennt die Seite die Kennung nicht, gilt `t`. Sonst beginnt das Video von vorn, **ohne Fehlermeldung**. `t`: nur Ziffern, höchstens drei Nachkommastellen, kleiner als die Länge.
- Ein Tipp auf ein Kapitel schreibt die Adresse mit (`replaceState`), damit man sie teilen kann; Stopp nimmt `kapitel` und `t` wieder heraus.
- Die Warnung „Das gefragte Video gibt es nicht“ bleibt stehen, solange das Video nur bereitsteht (vorher überschrieb „Bereit.“ sie nach einer Sekunde).

### Was hier leicht kaputtgeht

- **Der Sprung vor dem ersten Bild.** Der Spieler kennt die Länge erst, wenn der erste Teil ganz da und geprüft ist (bis 14 MB, mit `--anlauf` 2 MB). Ein Tipp davor wird **gemerkt** (`wunsch`) und bei `loadedmetadata` ausgeführt; Stopp vergisst ihn. Dieselbe gemerkte Stelle trägt die Sprungadressen.
- **Nur die Leiste rollt, nie die Seite** (`scrollTo` an der Leiste). `scrollIntoView` zöge die ganze Seite mit, sobald die Leiste nicht im Fenster steht. Wer gerade selbst in der Leiste rollt, dem wird sie 4 s lang nicht weggezogen.
- **Die Marken rechnen mit der Breite des Griffs** (`--daumen`, 20 px): `links = daumen/2 + (breite − daumen) · t/länge`. Deshalb zeichnet die Seite den Regler mit Kapiteln selbst (`[data-kapitel]`). Die Probe klickt mit der echten Maus auf eine Marke: der Griff landet am Kapitelanfang.
- **Punkte beim Sprung** kommen aus zwei Stellen, die einander decken (`spiele()` bei `readyState < 3` und das Ereignis `waiting`) — die Gegenprobe nimmt beide in **einem** Fall weg.
- **Eine ältere `abspielen.html` kann auf das neue Skript treffen** (der Browser hält die Seite noch): fehlen die Kapitel-Elemente, läuft die Seite wie ohne Kapitel weiter. Gemessen.
- **Der Abspiel-Kern merkt sich `videos.json` 60 s.** Ein Video, das erst danach dazukommt, kennt er so lange nicht (404). In der Probe entstehen die Testvideos deshalb **vor** dem ersten Abspielen (Abschnitt 2i2).
- **`abspielen.html` prüft die Einträge nicht mit `gueltig()`** (vorbestehend, benannt, nicht geändert): ohne `?id=` zeigt es den ersten Eintrag mit gültiger Kennung, auch einen unvollständigen.
- Cache `fp-videos-v14`, `stil.css?v=5`, `abspielen.js?v=5`. `smoke` prüft jetzt auch für `abspielen.html`, dass jede `?v=`-Adresse wortgleich im Vorrat steht.

### Gemessen und nicht gemessen

Proben: `smoke` D4 und F (Regeln in beide Richtungen, Werkzeug in der Wegwerf-Kopie) · `browser` 2k (Leiste, Marken, Sprung in einen
Teil hinter einem **Tor** — der Server hält ihn zurück, bis die Probe öffnet —, Stopp, Tastatur, 360 und 1280 px, hell und dunkel,
Sprungadressen, am echten MP4) · Gegenprobe `KAPITEL:` und `VERSION2:`.

Gemessen 2027-01-01 auf `main` dd7c9d2: `smoke` **359 grün** (ohne die Änderung 288) · `browser` **246 grün** (ohne die Änderung 167,
das gemessen auf 215d4b7) · Gegenprobe über **alle 88 Fälle: 88 gefangen · 0 blind · 0 aus falschem Grund · 0 tote Anker**
(86 in drei Läufen nebeneinander, zwei neue und ein geänderter Fall danach einzeln). Die Gegenprobe lief auf 215d4b7; seitdem kamen
auf `main` nur Daten (zwei alte Videos entfernt, zwei Schnitte ersetzt, sechs Fassungen dazu), der Code ist derselbe.
`smoke` und `browser` liefen danach erneut.
Ohne Kapitel, Bild gegen Bild mit `main` (1280 und 360 px, hell und dunkel, je 8 Läufe): 26 von 32 pixelgleich. Die 6 Abweichungen
liegen alle in demselben 13 px hohen Streifen am unteren Rand des Meldungskastens bei 360 px — und derselbe Streifen weicht bei
`main` gegen `main` 9-mal von 32 ab. Das ist ein Zeichenflackern der Seite selbst, nicht die Änderung. Die Maße sind gleich.

⚠ **Nicht gemessen:** am Tablet (Rollen der Leiste mit dem Finger, Treffen der Knöpfe, Vorleser), Firefox und Safari (die Regeln
`::-moz-range-*` stehen da, gelaufen sind sie nie), echte github.io-Auslieferung. Im Vollbild ist die Leiste nicht zu sehen.
⚠ **Nicht gebaut:** Kapitel im Rahmen-Spieler (`abspielen-rahmen.js` ist byte-gleich nach family-project kopiert und gepinnt —
nicht angefasst), eine Wahl der Auflösung auf `abspielen.html` (jede Fassung ist ein eigener Eintrag; die Seite zeigt genau den aus `?id=`).
→ Die Wahl der Auflösung ist seit dem Abschnitt „Fassungen“ unten gebaut; der Rahmen-Spieler bleibt unangetastet.
Neu an der Gegenprobe: `NUR_TEIL=k/n` fährt jeden n-ten Fall. Drei Läufe nebeneinander (1/3, 2/3, 3/3) brauchten hier für
86 Fälle 60 Minuten; nacheinander wären es bei rund 2 Minuten je Browser-Lauf etwa zwei Stunden (gerechnet, nicht gemessen).

## ↪ Umleitung alter Video-Kennungen (HS-VIDEO 2027-01-01)

HS-VIDEO: *„damit alte Links aus Apps und verschickten Seiten nicht ins Leere laufen, wenn ich alte Videos lösche."*

| | |
|---|---|
| eine Stelle | `videos.json` → `umleitungen: { "<alt>": "<neu>" }`. Nur das Werkzeug schreibt sie: `--umleitung <alt> <neu>` (überschreibt ein altes Ziel), `--umleitung-entfernen <alt>`. `--liste` nennt jede und ob sie **greift**, **ruht** oder **ins Leere läuft** |
| wann sie greift | nur wenn die alte Kennung **nicht mehr** in der Liste steht **und** das Ziel darin steht. Sonst ist alles wie ohne Umleitung. Genau ein Schritt, keine Kette, keine fremden Ziele (beide Kennungen nach der bekannten Regel) |
| wo | `abspielen.html?id=<alt>` · `index.html?laden=<alt>` samt Anker `#video-<alt>` · der Anker allein. `kapitel` und `t` gehen mit, soweit sie beim neuen Video gelten |
| was man sieht | im Abspieler und an der Karte derselbe Satz: „Dieses Video wurde durch eine neue Fassung ersetzt.“ Er bleibt stehen, solange das Video nur bereitsteht. Die Adresse zeigt danach auf die neue Kennung |
| dieselbe Regel zweimal | `umleitungZiel()` steht **wortgleich** in `laden.js` und `abspielen.js` — `smoke` vergleicht den Text. Das Werkzeug (`umleitungPruefen`) ist beim Eintragen strenger: das Ziel muss in der Liste stehen, eine Kette lehnt es ab |

**Eingetragen:** `workfloh-pdf-erklaervideo-hochkant` → `workflow-pdf-pro-erklaervideo-entwurf` (greift: das alte Video ist schon weg) ·
`workfloh-pdf-erklaervideo-quer` → dasselbe Ziel · `private-brain-pro-film` und `private-brain-pro-handbuch` →
`private-brain-pro-handbuch-entwurf` (alle drei **ruhen**, bis das alte Video mit `--entfernen` von der Seite geht).
Die Ziele tragen noch „-entwurf“; bei der Freigabe werden sie mit `--umleitung` auf die endgültigen Kennungen gerichtet.
Nachtrag (PR #37, selber Tag): `private-brain-pro-film` und `workfloh-pdf-erklaervideo-quer` sind entfernt — ihre Umleitungen
**greifen** jetzt. `private-brain-pro-handbuch` steht noch in der Liste, seine Umleitung ruht weiter.

- **Kein Cache-Bump für eine neue Umleitung:** die Zuordnung steht in `videos.json`, und die holt jede Seite frisch. Gebumpt wurde für den Code: `fp-videos-v15`, `laden.js?v=10`, `abspielen.js?v=6`.
- **`--entfernen` sagt, was mit alten Links geschieht:** greift jetzt eine Umleitung, fehlt eine, oder laufen Umleitungen ins Leere, weil ihr Ziel ging.
- **`t` passt nur der Form nach:** es geht mit, wenn es kleiner als die Länge des neuen Videos ist. Dieselbe Sekunde zeigt im neuen Schnitt etwas anderes.
- **Der Rahmen-Spieler und der Abspiel-Kern kennen die Umleitung nicht.** Der Rahmen-Spieler bekommt seine Kennungen als Marke von der Gastseite; `videos/<alt>/abspielen.mp4` bleibt 404.
- Gegenprobe: ein Fall kann jetzt eine zweite Datei mitverändern (`dazu`) — nötig, weil `umleitungZiel` in zwei Dateien steht und ein Riegel allein nichts misst.

Gemessen 2027-01-01 auf `main` 935b7db: `smoke` **460 grün** (ohne die Änderung 417) · `browser` **264 grün** (ohne 246, das gemessen
vor den Daten-PRs #33 und #34) ·
Gegenprobe `UMLEITUNG:` **13 gefangen · 0 blind · 0 aus falschem Grund · 0 tote Anker**, dazu die zwei Fälle, deren Anker sich
geändert haben (`KAPITEL: die Warnung …`, `VERSION:`), beide gefangen (diese zwei einen Stand früher gefahren, vor den Daten-PRs
#33 und #34). Die übrigen 86 Fälle liefen nicht noch einmal; ihre Anker stehen (110 Anker in 101 Fällen, 0 tot).
⚠ **Nicht gemessen:** am Tablet, github.io, und ob die App-Links, die heute unterwegs sind, genau diese alten Kennungen tragen.

## 🎚 Fassungen: eine Karte je Video, Wahl der Qualität (HS-VIDEO 2027-01-01)

HS-VIDEO: *„auf abspielen.html eine Auswahl 1080p · 720p · 480p mit Dateigröße, Wechsel an derselben Stelle, und „Herunterladen“
für die gewählte Fassung. Auf der Listenseite je Video EINE Karte mit den Fassungen darin statt drei Karten.“*

| | |
|---|---|
| Daten | jede Fassung bleibt ein **eigener Eintrag mit eigener Kennung**. Zwei Felder verbinden sie: `stufe` („720p“) an jeder Fassung, `fassungVon` (die Kennung der **Hauptfassung**) an jeder weiteren. Nur das Werkzeug schreibt sie |
| Stufe | wird **gerechnet, nie genannt**: die kurze Seite des gemessenen Bildes (1920 × 1080 → „1080p“, auch hochkant). Ohne gemessenes Bild keine Stufe |
| Werkzeug | `--fassung-von <haupt>` beim Aufnehmen · `--fassung-nachtragen <kennung> <haupt>` für einen vorhandenen Eintrag · `--fassung-loesen <kennung>`. `--liste` nennt Hauptfassung und Fassungen und mit ⚠ jedes Problem |
| geprüft **vor** dem Schreiben | die Hauptfassung steht in der Liste · keine Kette, in keiner Richtung · das Bild beider ist gemessen · jede Stufe nur einmal · gleiche Länge ± 1 s (derselbe Schnitt) · höchstens 6 Fassungen |
| Listenseite | je Familie **eine** Karte, dort wo ihre erste Fassung in der Liste steht; vorgewählt ist die Hauptfassung. Die Wahl: ein Knopf je Stufe mit Dateigröße, der gewählte gedrückt (`aria-pressed`, Gruppe „Qualität“). Ein Tipp baut die Karte für diese Datei neu: Titel, Daten, Teile, Prüfsumme |
| Abspieler | die Wahl steht über „Herunterladen“. Der Wechsel bleibt **an derselben Stelle**: lief das Video, läuft es dort weiter; stand es, steht es dort. Adresse, Titel und „Herunterladen“ nennen danach die gewählte Fassung |
| dieselbe Regel zweimal | `fassungenVon()` steht **wortgleich** in `laden.js` und `abspielen.js`, `smoke` vergleicht den Text. **Ganz oder gar nicht:** stimmt etwas nicht (Hauptfassung fehlt, Kette, Stufe fehlt, doppelt oder ungültig, mehr als 6), steht jeder Eintrag für sich — wie ohne die Felder |

**Eingetragen** (mit `--fassung-nachtragen`; geändert sind nur die zwei Felder an 17 Einträgen, keine Videodatei):
`private-akte-erklaervideo-entwurf` (720p) + `-1080p` + `-480p` · `werbevideo-2027-fassung2` (1080p) + `-720p` + `-480p` ·
`private-brain-pro-handbuch-entwurf` (720p) + `-1080p` + `-480p` · `workflow-pdf-pro-kurz-entwurf` (720p) + `-480p` ·
`workflow-pdf-pro-erklaervideo-entwurf` (720p) + `-1080p` + `-480p` · `werbevideo-67s` (1080p) + `-720p` + `-480p`.
Die Hauptfassung ist jeweils die Kennung ohne Zusatz. Die Listenseite zeigt damit **8 Karten statt 19** (Stand `main` 4ba7a30).

### Was hier leicht kaputtgeht

- **Die Kennungen bleiben.** `?id=<fassung>`, `?laden=<fassung>` und `#video-<fassung>` gelten weiter; die zwei letzten wählen die
  Fassung in ihrer Karte. Die Sprungadressen der Kapitel sind unverändert. Eine Umleitung darf auf eine Fassung zeigen.
- **Ein neuer Schnitt kommt Fassung für Fassung.** `--ersetzen` behält die Zugehörigkeit (die Stufe wird neu gerechnet) und
  **warnt**, solange die Längen auseinanderliegen; `smoke` meldet es bis dahin als ROT. Mit `--fassung-von` ist eine andere Länge ein Fehler.
- **Eine Hauptfassung mit Fassungen lässt sich nicht entfernen** — erst die Fassungen entfernen oder lösen. Geht die letzte
  Fassung, verliert die Hauptfassung ihre Stufe und steht wieder da wie ein einzelnes Video.
- **Ein älteres Werkzeug kennt die Felder nicht.** Wer mit einem Stand vor diesem Abschnitt `--ersetzen` fährt, wirft `stufe` und
  `fassungVon` des Eintrags weg. Die Seiten zeigen die Familie dann einzeln, `smoke` meldet es. Also: frisch von `origin/main`.
- **Wechsel auf der Listenseite = Neubau der Karte** (ein neues Element, `data-gewechselt`, ohne Einblenden). Was von der alten
  Fassung geladen war, wird freigegeben, und die Karte sagt es. Während eines Ladens sind die Knöpfe der Wahl aus.
- **Der Regler beim Wechsel.** Bis der Spieler die neue Datei kennt, steht der Regler an der gemerkten Stelle, mit der Länge aus
  der Liste (`laengeJetzt`, `stelleJetzt`) — sonst spränge er kurz auf null. Das gilt jetzt auch für Sprungadressen vor dem ersten Bild.
- **Die Kapitelleiste bleibt stehen**, wenn die neue Fassung dieselben Kapitel trägt; sonst wird sie neu gebaut. Ihre Zuhörer
  hängen nur einmal (`kapHorcht`) — doppelt sprängen die Pfeiltasten zwei Kapitel weit.
- **Die Meldung „Qualität 720p (30,5 MB) — weiter bei 1:23.“** bleibt stehen, solange das Video nur bereitsteht (wie der Satz der Umleitung).
- **`setze src` hält den Spieler an.** Der Wechsel merkt sich vorher, ob das Video lief, und ruft danach wieder `play()`.
- **Im Abspieler kommen nur ganze Einträge in die Wahl** (Teile und Größe da) — die Listenseite zeigt unvollständige gar nicht.
- **Der Titel ohne die Auflösung** (HS-VIDEO, selber Tag: *„die Auflösung („, 720p“) weglassen, sobald die Qualitätsknöpfe da sind,
  sie steht ja dort“*). Wo die Wahl steht, zeigen Karte, Abspieler und Fenstertitel den Titel ohne die eigene Stufe des Eintrags:
  „… (Entwurf 2027, 720p)“ wird „… (Entwurf 2027)“, „… · Fassung 2 · 480p“ wird „… · Fassung 2“. `titelOhneStufe()` steht
  **wortgleich** in `laden.js` und `abspielen.js`. Sie nimmt die Stufe nur als eigenes Wort weg („720p-Qualität“ bleibt) und nur
  einmal. Ohne Wahl steht der Titel, wie er in der Liste steht. **`videos.json` bleibt, wie sie ist** — gekürzt wird nur die Anzeige.
  `smoke` nennt je Familie, was gezeigt wird, und sagt mit ⚠, wenn ein Titel die Stufe weiter nennt (ein Hinweis, kein ROT).
  Hier stand: „ein Titel lässt sich nur mit `--ersetzen` ändern“ — seit `--texte` (Abschnitt unten) geht es ohne neues Aufnehmen.
- Cache `fp-videos-v16`, `stil.css?v=6`, `laden.js?v=11`, `abspielen.js?v=7`; mit dem Titel-Nachtrag `fp-videos-v17`, `laden.js?v=12`, `abspielen.js?v=8`.

### Gemessen und nicht gemessen

Gemessen 2027-01-01. Fassungen (PR #39) auf `main` 4ba7a30: `smoke` **522 grün** (ohne die Änderung 437) · `browser` **324 grün**
(ohne 264). Der Wechsel ist auch am echten MP4 gemessen (an derselben Stelle, ohne Selbststart); der Augenblick vor der neuen Datei
mit einem Tor (der Testserver hält die Teile zurück, bis die Probe öffnet).
Mit dem Nachtrag (Titel ohne Auflösung, eine Probe zur angehaltenen Ladeschau) auf `main` 6a3bdd5: `smoke` **578 grün** (ohne den
Nachtrag 557) · `browser` **330 grün**. Gegenprobe, die neuen Fälle des Nachtrags (`TITEL:` 8, `VERSION:` 1, der Fall zur Ladeschau):
**10 gefangen · 0 blind · 0 aus falschem Grund · 0 tote Anker**; die Anker aller 150 Fälle stehen (168 Anker, 0 tot).
Die Gegenprobe über **alle** Fälle von #39 (141, davon 40 `FASSUNG:`; drei Läufe nebeneinander, auf 3df254e mit dem Code von #39)
lief beim Zusammenführen noch. Ihr Ergebnis steht im PR „Fassungen, Nachtrag“.
⚠ **Nicht gemessen:** am Tablet (Treffen der Knöpfe, Wechsel über Funk: bis der erste Teil der neuen Fassung geprüft da ist, stehen
die Punkte — mit `--anlauf` sind das 2 MB, sonst bis 14 MB), Firefox und Safari, echte github.io-Auslieferung.
⚠ **Nicht gebaut:** die Wahl im Rahmen-Spieler (nicht angefasst; er bekommt seine Fassungen weiter als Marke von der Gastseite).
Die Seiten prüfen die Länge der Fassungen nicht — das tut das Werkzeug beim Eintragen und `smoke` an der echten Liste.

## ✏ Titel und Beschreibung ändern, ohne neu aufzunehmen (HS-VIDEO 2 2027-01-01)

HS-VIDEO 2: *„das Werkzeug soll Titel und Beschreibung eines vorhandenen Eintrags ändern können …, ohne das Video neu
aufzunehmen.“* Anlass: Klaus hat das Werbevideo 2027 freigegeben, in den Texten stand noch „Entwurf, noch nicht freigegeben“
und „Fassung 2“.

```bash
node tools/video-aufnehmen.mjs --texte <kennung> --titel "<Titel>"                     # nur der Titel
node tools/video-aufnehmen.mjs --texte <kennung> --beschreibung "<ein, zwei Sätze>"    # nur die Beschreibung
node tools/video-aufnehmen.mjs --texte <kennung> --titel "…" --ohne-beschreibung       # Titel neu, Beschreibung leer
```

- **Es ändert nur diese zwei Felder.** Teile, Prüfsummen, Messwerte, Kapitel, `stufe`, `fassungVon` und `aufgenommen` bleiben;
  der Eintrag behält seinen Platz in der Liste. Keine Videodatei wird angefasst, das Depot wächst nicht. (Mit `--ersetzen`
  läge für einen neuen Titel die volle Größe des Videos noch einmal in der Historie.)
- **Geprüft vor dem Schreiben** (`textePruefen`): je eine Zeile ohne Steuerzeichen; der Titel nicht leer und höchstens
  120 Zeichen; die Beschreibung höchstens 1000. Rand-Leerzeichen fallen weg. Stehen die Texte schon so da, wird nichts geschrieben.
- **Jede Fassung trägt ihre eigenen Texte** — je Fassung ein Aufruf. Das Werkzeug nennt die Fassungen, die es nicht angefasst hat.
  (Wo die Wahl der Qualität steht, zeigen die Seiten den Titel der gewählten Fassung ohne ihre Stufe.)
- **Kennung und Dateiname bleiben.** Die Kennung steckt in Links und Sprungadressen. Der Dateiname (`dateiname`, der Name beim
  Speichern) lässt sich weiter nur beim Aufnehmen setzen (`--ersetzen --dateiname`).
- **Beim Aufnehmen gilt diese Regel nicht** (unverändert: dort muss nur ein Titel da sein). `--texte` ist also strenger.
- **Kein Cache-Bump:** die Texte stehen in `videos.json`, und die holt jede Seite frisch. Der Rahmen-Spieler liest aus der Liste
  nur die Größen; sein Titel kommt von der Gastseite (Marke `data-video-titel`).
- **Geändert** (2027-01-01, mit dem Werkzeug): `werbevideo-2027-fassung2` + `-720p` + `-480p` heißen „family-projekt.de ·
  Werbevideo 2027“ (+ „ · 720p“, „ · 480p“). Aus den Beschreibungen sind „Entwurf, noch nicht freigegeben“ und „Fassung 2“
  heraus; die Hinweise zu Mikrofon, Beispiel-Daten und Zahlen stehen wortgleich da. Kennungen und Dateinamen tragen weiter „fassung2“.

Proben: `smoke` D7 (die Regel, beide Richtungen) und F (`--texte` in der Wegwerf-Kopie: nur die zwei Felder, zurückgeändert
Byte für Byte wie vorher) · Gegenprobe `TEXTE:` (7 Fälle).
Gemessen 2027-01-01 auf `main` 2e14d1e: `smoke` **614 grün** (ohne die Änderung 578) · `browser` **330 grün** (wie vorher: geändert
sind das Werkzeug und drei Texte in der Liste, kein Seitencode) · Gegenprobe `TEXTE:` **7 gefangen · 0 blind · 0 aus falschem
Grund · 0 tote Anker**; die Anker aller 157 Fälle stehen (175 Anker, 0 tot). Die übrigen 150 Fälle liefen nicht noch einmal.

## 🎥 Abschnitt-Modus: ein Kapitel für sich (Klaus 2027-01-01)

Klaus (über HS-VIDEO): *„in den Apps auf jeder Seite eine kleine Kamera, die genau das passende Kapitel zeigt.“*

### ⚠ Zugesagte Schnittstelle: die Adresse

```
abspielen.html?id=<video-kennung>&kapitel=<kapitel-kennung>&abschnitt=1
```

Die Apps tragen diese Adresse fest in sich — **die Form wird nicht mehr geändert.** Ohne `abschnitt=1` bleibt alles, wie es war;
die Sprungadressen oben (`&kapitel=`, `&t=`) sind unverändert.

| | |
|---|---|
| Anfang | das Kapitel steht vorgewählt an seinem Beginn, **kein Selbststart**; ▶ spielt es |
| Ende | es hält **1,4 s vor dem Beginn des nächsten Kapitels** (`ABSCHNITT_VORHALT`); beim letzten Kapitel ist das Ende das Ende des Films. Die letzten 0,4 s klingt der Ton aus, ein Vollbild wird verlassen |
| danach | drei Knöpfe, 52 px hoch: **↺ Nochmal** · **Weiter ▸** (das nächste Kapitel, wieder als Abschnitt; klein steht sein Name dabei; fehlt beim letzten) · **Ganzes Video** (Modus aus, es spielt ab hier weiter; am Ende des Films von vorn). Auch ▶ heißt am Ende „↺ Nochmal“ |
| Ansicht | knapp: klein der Titel des Videos (eine Zeile, gekürzt), groß der Titel des Kapitels, Video, Regler, ▶ · Ton · Vollbild, die drei Knöpfe — darunter die Leiste aller Kapitel, Qualität, Herunterladen. Einleitung, Stopp, ±10 s und „vorgeladen bis“ treten zurück. Die Uhr zählt im Kapitel („0:12 / 0:49“) |
| wann er gilt | nur mit genau `abschnitt=1`, beim gefragten Video (oder der neuen Fassung einer Umleitung) und mit einem Kapitel, das dieses Video kennt. Sonst zeigt die Seite das ganze Video wie immer, **ohne Fehlermeldung**, und nimmt `abschnitt` aus der Adresse |

**Wie sich die Grenzfälle auflösen** (HS-VIDEO: *„sinnvoll auflösen und dokumentieren“*; mit HS-VIDEO 2 abgestimmt):

- **Der Regler reicht nur über das Kapitel.** Herausziehen lässt er sich nicht; auch Pos1/Ende am Regler und die Pfeiltasten (±10 s) bleiben im Kapitel.
- **Ein Tipp auf ein anderes Kapitel** zeigt *dieses* als Abschnitt und spielt es. Der Modus bleibt, die Adresse nennt das neue Kapitel.
- **Ein Wechsel der Qualität** behält Kapitel und Modus, die Stelle bleibt im Kapitel. Kennt die neue Fassung das Kapitel nicht, ist der Modus aus.
- **Verschiebt etwas anderes die Stelle** (Medientasten, ein fremdes Skript): vor dem Kapitel geht es an seinen Anfang zurück, dahinter hält es an seinem Ende.
- **Stopp gibt es im Abschnitt nicht.** Pause hält das Bild an; ein Teil, der gerade unterwegs ist, lädt noch zu Ende (am Kern gelesen, nicht gemessen). Wer das Laden ganz abbrechen will, verlässt die Seite oder wählt „Ganzes Video“ und dann Stopp.

**Warum 1,4 s — und warum nicht mehr 0,9 s.** Der Übergang zum nächsten Bild beginnt vor dem eingetragenen Beginn des Kapitels.
HS-VIDEO 2 hat ihn an der echten Seite an den fünf Erklärvideos gemessen (30 Bilder je Sekunde): Notizblock bis 1,23 s (fast jedes
Kapitel 1,1 bis 1,2 s), Workflow PDF Pro 1,27 s, Private Brain Pro rund 1,3 s, beide Akten 0,97 s. Die erste Fassung hielt 0,9 s
vorher — nach einer Messung an Standbildern dreier Entwürfe (0,7 s). ⚠ Das war zu knapp: im Notizblock, Kapitel „Rechner“, wischte
beim Halt (377,2 s) schon die Karte „7 Tresor“ herein. Die Browser-Probe vergleicht seitdem am echten Film das Bild beim Halt mit
einem Bild davor und einem aus dem nächsten Kapitel (gemessen bei 1,4 s, Notizblock 480p: Abstand zum Bild davor 0,2 bis 1,4,
zum nächsten Kapitel rund 30). Wer neue Filme mit längeren Übergängen baut, misst neu.

### Was hier leicht kaputtgeht

- **Der Halt wird Bild für Bild geprüft** (`abWache`, `requestAnimationFrame`), solange es läuft. `timeupdate` allein käme bis zu einer
  Viertelsekunde zu spät; es bleibt als Rückfall für ein Fenster im Hintergrund. Die Browser-Probe lässt dem Halt 0,1 s Spiel — so viel
  liegt zwischen den 1,4 s und dem Beginn des Übergangs (1,3 s).
- **Die Spalte der Seite ist im Modus so breit wie das Fenster** (`grid-template-columns: minmax(0, 1fr)` an `.blatt`). Ohne das machte
  die eine gekürzte Zeile mit dem Titel des Videos die ganze Seite breiter — gemessen: 40 Pixel quer bei 360.
- **Die Leiste aller Kapitel wandert in der Seite** unter die drei Knöpfe (und bei „Ganzes Video“ zurück), nicht nur im Bild: Tastatur
  und Auge haben dieselbe Reihenfolge.
- **Jede Regel des Modus hängt an `html[data-abschnitt]`** oder an einer eigenen Klasse (`abschnitt-…`). Fehlt das Präfix in einer
  Aufzählung, greift die Regel auf jeder Seite. `smoke` prüft es.
- **Der Titel des Videos kommt aus `filmTitel`** (gesetzt in `videoZeigen` und `fassungZeigen`); `abschnittTitel()` schreibt danach die
  Überschrift. Alle Titel gehen über `textContent`.
- **Eine ältere `abspielen.html`** ohne die drei Knöpfe kennt den Modus nicht: das Kapitel ist vorgewählt, ▶ spielt das ganze Video. Gemessen.
- **Lautstärke:** der Ausklang setzt `vid.volume`. Auf iPhone und iPad lässt sich die Lautstärke nicht setzen (gelesen, nicht gemessen) —
  dort endet der Ton ohne Ausklang.
- Cache `fp-videos-v18`, `stil.css?v=7`, `abspielen.js?v=9`; mit dem Halt bei 1,4 s `fp-videos-v20`, `abspielen.js?v=11`.

### Nur laden, was das Kapitel braucht — und die Grenze

Im Modus steht das Video auf `preload="metadata"`: vor dem Tipp holt der Browser nicht von sich aus auf Vorrat. Gemessen am echten
Baum (`workflow-pdf-pro-erklaervideo-entwurf`, 720p, 30,5 MB in fünf Teilen, Kapitel „Scannen“ bei 1:26; Stand vor PR #49 — der
Eintrag heißt inzwischen `workflow-pdf-pro-erklaervideo` und ist ein neuer Schnitt):

| | vor dem Tipp geholt | bis zum Ende des Kapitels |
|---|---|---|
| ohne den Modus (`preload="auto"`) | Teile 00–03 (28 von 30,5 MB) | — |
| im Modus | Teile 00–02 | Teile 00–03 |
| im Modus, Kapitel „Überblick“ (der Anfang) | Teile 00–01 | Teile 00–02 |
| im Modus, 1080p, Kapitel „Scannen“ | Teile 00–03 | Teile 00–04 |

⚠ **Die Grenze setzt der Abspiel-Kern, nicht die Seite** (nicht angefasst): er liefert ganze Teile, die späteren sind 14 MB groß, und
er holt zu jedem Teil den nächsten vor. Ein Kapitel von 50 Sekunden kostet darum mehrere Megabyte mehr, als es selbst lang ist. Der
Anfang des Videos (Teil 00) wird immer gebraucht: dort steht das Verzeichnis der Datei.

### Einbetten in eine App (gemessen 2027-01-01, Chromium 159)

HS-VIDEO: *„Prüfe und melde, ob die Seite sich auf GitHub Pages einbetten lässt und ob Abspielen mit Service-Worker in einem
eingebetteten Fenster fremder Herkunft geht.“*

- **Kopfzeilen der echten Seite** (hier und von HS-VIDEO 2 gemessen, für `abspielen.html` und `videos.json` gleich):
  `access-control-allow-origin: *`, `cache-control: max-age=600`, `accept-ranges: bytes`; kein `X-Frame-Options`, keine CSP,
  kein COOP/COEP/CORP. Die Seite **lässt sich einbetten**.
- **Ein einfacher Rahmen fremder Herkunft geht:** der Service-Worker meldet sich an, steuert die Seite, das Kapitel spielt und hält.
  Das misst die Browser-Probe bei jedem Lauf (`EINBETTEN:`, Gastseite auf 127.0.0.1, Rahmen auf localhost, 360 × 640).
- **Eine Gastseite mit COOP und COEP** (so sind die Pro-Apps abgeschottet) sperrt den einfachen Rahmen. Mit dem Attribut
  `credentialless` am Rahmen geht es. Auch mit gesperrten Drittanbieter-Cookies ging es.
- ⚠ **Grenzen:** `credentialless` kennt nur Chromium. Safari und Firefox sind gelesen, nicht gemessen. Der Speicher im Rahmen ist
  von dem der Seite getrennt: der Service-Worker richtet sich dort eigens ein. Geht es im Rahmen nicht, bleibt das Öffnen im
  Browser — die Adresse ist dieselbe. Der andere Weg für eine App: `abspielen-kern.js` im eigenen Service-Worker (so macht es
  family-projekt.de).
- **Bei 360 × 640 Pixeln** stehen Video und die drei Knöpfe ohne Rollen im Fenster (Video bis 315 px, Knöpfe bis 510 px), nichts
  läuft quer über. Bei 320 px ebenso (von Hand gemessen).

### ⚠ Zugesagte Schnittstelle: `videos.json`

HS-WPP wünschte *„eine JSON-Datei mit Kapiteln, Start, Ende, Datenmenge und Adressen“*. Es gibt sie schon: die Liste. **Keine zweite
Datei** — eine zweite liefe auseinander. Die Apps dürfen diese Felder lesen; **ihr Name und ihre Form ändern sich nicht mehr**:

```
https://lausiklauskn-png.github.io/Family-Projekt.de-Video/videos.json      (von jeder Herkunft abrufbar)
```

| Feld | Form | Bedeutung |
|---|---|---|
| `videos` | Liste | ein Eintrag je Video oder Fassung. Die Reihenfolge ist **nicht** zugesagt (heute: das zuletzt aufgenommene zuerst) |
| `videos[].id` | Kennung (klein, Ziffern, Bindestriche) | steht in jeder Adresse |
| `.titel`, `.beschreibung` | Text, eine Zeile | änderbar mit `--texte`; als Text zeigen, nie als HTML |
| `.dateiname` | `….mp4` | der Name beim Speichern |
| `.groesse`, `.sha256` | Bytes, 64 Hex-Zeichen | die ganze Datei |
| `.dauer` | Sekunden als Zahl, oder `null` (nicht gemessen) | die Länge |
| `.breite`, `.hoehe` | Pixel, oder `null` | das Bild |
| `.aufgenommen` | Zeit nach ISO 8601 | wann das Video abgelegt wurde; `--texte` ändert sie nicht |
| `.teile[]` | `{ groesse, sha256 }` | Teil *n* liegt unter `videos/<id>/teil-NN.bin`, zweistellig ab `00`; die Summe ist `groesse` |
| `.kapitel[]` | `{ id, t, titel }` — genau diese drei; fehlt ohne Kapitel | `t`: Beginn in Sekunden, aufsteigend, kleiner als `dauer` |
| `.stufe`, `.fassungVon` | „720p“, Kennung der Hauptfassung; fehlen ohne Fassungen | siehe „Fassungen“ |
| `umleitungen` | `{ "<alte Kennung>": "<neue Kennung>" }`; fehlt, wenn es keine gibt | siehe „Umleitung“ — wer die Liste selbst liest, wendet sie selbst an (ein Schritt) |

- **Das Ende eines Kapitels steht nicht in der Liste.** Es ist der Beginn des nächsten, beim letzten `dauer`. (Der Abschnitt-Modus hält 1,4 s früher.)
- **Die Datenmenge eines Kapitels lässt sich nur schätzen:** `groesse × (Ende − t) ÷ dauer`. Geladen werden ganze Teile, siehe oben.
- **Adressen dazu:** `abspielen.html?id=<id>&kapitel=<kapitel-id>&abschnitt=1` (ein Kapitel für sich) · `…&kapitel=<kapitel-id>` und
  `…&t=<sekunden>` (Sprungadressen) · `index.html?laden=<id>#video-<id>` (Herunterladen) · `videos/<id>/teil-NN.bin` (die Teile selbst).
  `videos/<id>/abspielen.mp4` gibt es nur hinter dem Service-Worker dieser Seite, nicht von außen.
- **Nicht zugesagt:** alle anderen Felder (`vorschau`, `vorschauFilm`, `fps`, `video`, `ton` …), die Reihenfolge, die Texte selbst.
- **Frische:** GitHub Pages hält die Datei bis zu zehn Minuten vor (`max-age=600`).
- `smoke` D4c (`ZUSAGE:`) prüft die echte Liste gegen diese Form und rechnet die Abschnitte; acht gestellte Listen zeigen, dass die
  Probe einen umbenannten Schlüssel oder eine andere Form erkennt.

### Gemessen und nicht gemessen

✅ **Erste Messung am echten Gerät:** Klaus hat am 2027-01-01 auf seinem langsamen Tablet mit langsamem Internet 720p gesehen
(Workflow PDF Pro): *„sehr gut“* (gemeldet von HS-VIDEO).

✅ **Die echte Seite auf github.io ist aus dem Behälter erreichbar** (2027-01-01, Chromium 159; früher gesperrt, 403). Gemessen vor
diesem PR: Listenseite „9 Videos“, 9 Karten, 7 mit der Wahl der Qualität; im Abspieler steuert der Service-Worker, der Wechsel auf
480p bleibt bei 0:30.

Gemessen 2027-01-01 auf `main` 2b1cd88: `smoke` **695 grün** (18 neue Zeilen: D4b und D4c) · `browser` **379 grün** (49 neue Zeilen: 2n,
davon drei eingebettet in eine Seite fremder Herkunft) · Gegenprobe, die 27 neuen Fälle `ABSCHNITT:` und 5 betroffene alte (`TITEL:` 2,
`FASSUNG:` 2, `VERSION2:`): **32 gefangen · 0 blind · 0 aus falschem Grund · 0 tote Anker**; die Anker aller 184 Fälle stehen (203 Anker,
0 tot). Im ersten Durchgang war ein alter Fall **blind** (der Fenstertitel wurde an zwei Stellen geschrieben — behoben: `abschnittTitel()`
schreibt ihn nur noch, wenn der Modus endet) und ein neuer **aus falschem Grund** rot (der Browser verweigert einen Selbststart, das
Video blieb stehen — die Zeile „kein Selbststart“ prüft jetzt auch, dass keine Fehlermeldung steht). Beide danach gefangen.
Neu an der Gegenprobe: `NUR_LISTE=<datei>` fährt nur die genannten Fälle.

⚠ **Nicht gemessen:** der Abschnitt-Modus am Tablet (Treffen der drei Knöpfe, Ton am Ende, Vollbild), Firefox und Safari, eine echte
App als Gastseite, die echte Seite auf github.io **nach** diesem PR. Der Ausklang ist nur als Zahl gemessen, nicht gehört.
⚠ **Nicht gebaut:** der Abschnitt-Modus im Rahmen-Spieler (nicht angefasst); kleinere Teile für die späteren Megabytes eines Videos.
## 🪟 Schlanke Ansicht für einen Rahmen (HS-VIDEO 2 2027-01-01)

HS-VIDEO 2: *„eine schlanke Ansicht für den Rahmen, `&rahmen=1` (mit und ohne abschnitt/kapitel): ohne Kopfzeile, Titel,
Beschreibung und Fußtext, Video ganz oben … Im Rahmen darf ein Selbststart versucht werden, wenn die Gastseite ihn mit `&start=1`
verlangt.“* Genutzt von family-projekt.de, PWA Toolpoint und den Apps (Workflow PDF Pro 1.0.43 bettet das Kapitel in 400 × 320 ein).

### ⚠ Zugesagte Schnittstelle: `rahmen=1`, `start=1`, Meldungen

```
abspielen.html?id=<video-kennung>&rahmen=1                                       nur der Abspieler
abspielen.html?id=<video-kennung>&kapitel=<kapitel-kennung>&abschnitt=1&rahmen=1   ein Kapitel für sich, schlank
…&rahmen=1&start=1                                                                 dazu ein Selbststart-Versuch
```

| | |
|---|---|
| `rahmen=1` | genau dieser Wert. Kein Kopf, kein Titel, keine Beschreibung, kein Fußtext, kein „Herunterladen“. Das Video steht ganz oben und füllt die Breite; ist der Rahmen niedrig, wird das Bild kleiner, damit Regler und ▶ ohne Rollen sichtbar bleiben. Kapitel und Qualität stehen darunter. Hell und dunkel folgen dem Gerät |
| Höhe (ab 02.01.2027, Baustein Fassung 3) | **Breite × 9/16 + 100 px**, ohne `abschnitt`: Bild, Zeile (40 px) und die Reihe aller Kapitel (60 px) ohne Rollen. Zugesagt für alle Apps, nicht ohne Absprache ändern |
| `start=1` | gilt nur **zusammen mit `rahmen=1` und nur in einem Rahmen** (dort ist der Tipp auf das Vorschaubild der Gastseite schon geschehen). Verweigert der Browser den Selbststart, bleibt es **ohne Fehlermeldung** beim Knopf. Als eigene Seite geöffnet startet nichts von selbst |
| Meldungen | steht die Seite in einem Rahmen (mit oder ohne `rahmen=1`), schickt sie der Gastseite `{ quelle: "fp-video", art: "bereit" | "fehler" | "ende", video: "<kennung>", kapitel: "<kapitel-kennung>" | null }` per `postMessage` (HS-VIDEO 2: nur diese drei Arten und die zwei Kennungen). `bereit`: die Länge ist da (einmal). `fehler`: die Seite kann nicht abspielen (einmal). `ende`: das Video oder das Kapitel ist am Ende (jedes Mal). Sonst geht nichts aus der Seite mit |

- **Die Gastseite prüft `event.origin`** (die Seite schickt an `*`, weil sie ihre Gastseite nicht kennt) und behält eine Frist:
  lädt die Seite gar nicht, kommt auch keine Meldung.
- **Die Marke `html[data-rahmen]` setzt die Seite zweimal:** eine Zeile in `abspielen.html` vor dem ersten Bild (sonst blitzt der Kopf
  auf) und das Skript (für eine ältere Seite aus dem Vorrat). Jede Regel hängt an `html[data-rahmen]`.
- Cache `fp-videos-v19`, `stil.css?v=8`, `abspielen.js?v=10`.
- Proben: `smoke` D4d · `browser` 2o (als eigene Seite bei 320 px; in einer Gastseite fremder Herkunft bei 400 × 320) · Gegenprobe `RAHMEN:` (5 Fälle).

Gemessen 2027-01-01 auf `main` 6288f38: `smoke` **700 grün** (5 neue Zeilen) · `browser` **388 grün** (9 neue Zeilen) · Gegenprobe
`RAHMEN:` (5 Fälle) und `VERSION2:`: **6 gefangen · 0 blind · 0 aus falschem Grund · 0 tote Anker** (208 Anker in 189 Fällen, 0 tot).

⚠ **Nicht gemessen:** ein gelungener Selbststart (der Test-Browser verweigert ihn ohne Tipp), eine echte App als Gastseite, Tablet,
Firefox und Safari.

### Schmale Bedienung (Klaus 2027-01-01)

Klaus zum kleinen Fenster in Workflow PDF Pro (mit Foto, über HS-WPP 2): *„Die Knöpfe sind riesig, die Bedienknöpfe. Normal in der
Höhe zu fett.“*

- **Im Rahmen EINE Zeile** unter dem Bild: ▶ · Uhr · Regler · Ton · Vollbild (`.rahmen-zeile`, baut `abspielen.js`, weil Tastatur und
  Auge dieselbe Reihenfolge haben sollen). Knöpfe flach, 28 px, Strichzeichen (`data-zeichen` → `--zeichen` in `stil.css`); ein
  durchsichtiger Rand macht 40 px Tippfläche. Ihr Text bleibt in der Seite stehen (Schriftgröße 0) und ist der Name für Vorleser.
- **±10 s und Stopp gibt es im Rahmen nicht mehr**; der Regler und die Pfeiltasten tun dasselbe. Die Meldung steht nur da, wenn es ein
  Fehler oder Hinweis ist (sonst nur für Vorleser).
- ⚠ **Zugesagt (mit HS-WPP 2): die Zeile ist genau `2.5rem` hoch**, das Bild füllt den Rest. Der Baustein der Apps rechnet
  Rahmenhöhe = Breite × 9/16 + 2.5rem. Ist der Rahmen so eng (`html[data-eng]`: weniger als 56 px mehr als das; bis 01.01.2027 waren es 110), stehen nur Bild und
  Zeile da, nichts rollt; die drei Knöpfe des Abschnitts (30 px) legen sich erst am Ende des Kapitels ins Bild, Fehler ebenso. Mit mehr
  Platz (Detailseiten der zwei Marktplätze) stehen Kapitel und Qualität darunter.
- **Ohne `rahmen=1`:** die Bedienung unter dem Video ist ebenfalls flach und 38 px hoch statt 46. Die Glas-Knöpfe der Listenseite bleiben.
- Adressen und Meldungen sind unverändert. Cache `fp-videos-v21`, `stil.css?v=9`, `abspielen.js?v=12`.
- Proben: `browser` 2o (280 bis 720 px) · Gegenprobe `RAHMEN:` (jetzt 6). ⚠ Am Tablet nicht gemessen.

## 🛡 Workfloh-PDF-Videos zum Herunterladen (Klaus 2026-10-07)

Klaus: *„damit ich von da aus die Downloads starten kann … Vielleicht ist es besser, wenn es doppelt gespeichert
wird, falls der Server ausfällt."* Aufgenommen mit `--ohne-film` (deutsche Fassungen):
`workfloh-pdf-erklaervideo-quer` (25,8 MB, 2 Teile) · `workfloh-pdf-erklaervideo-hochkant` (29,9 MB, 3 Teile) ·
`workfloh-pdf-versteckte-befehle` (13,8 MB, 1 Teil). Quelle: `Workfloh-PDF-Page/assets/` (workfloh-pdf-quer.mp4,
workfloh-pdf-hochvoll.mp4, neu-befehle-quer.mp4) — dort liegt das Original, hier die Zweitablage.
Seite danach **532,8 MB von 1 000 MB**. ⚠ Wer das Erklärvideo neu baut und hier mit `--ersetzen` nachzieht, legt
die volle Größe noch einmal in die Historie.

## Netzweit

Freibrief · frisch von `origin/main` · Ton · kein PII · Ehrlichkeit:
[Sage-Protokol/docs/NETZWEIT.md](https://github.com/lausiklauskn-png/Sage-Protokol/blob/main/docs/NETZWEIT.md)
