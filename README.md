# Family-Projekt.de · Videos

Eine kleine App zum Herunterladen großer Videos von family-projekt.de.
Sie läuft im Browser, lässt sich als App installieren und braucht keinen Server
außer GitHub Pages.

**Adresse:** https://lausiklauskn-png.github.io/Family-Projekt.de-Video/

## So lädt man ein Video herunter

1. Die Seite öffnen. Jedes Video hat eine Karte mit Vorschaubild, Länge, Bild und Größe.
2. **⬇ Laden** tippen. Die App holt das Video in Teilen; der Streifen darunter zeigt jeden Teil.
3. Ist alles da und geprüft, **💾 Speichern** tippen. Die Datei landet bei den Downloads.

Bricht die Leitung ab, heißt der Knopf **Weiter laden**. Die schon geprüften Teile
werden dann nicht noch einmal geholt.

**Qualität.** Manche Videos gibt es in mehreren Stufen, zum Beispiel 1080p, 720p und 480p. Sie stehen dann in **einer**
Karte, mit einer Wahl und der Dateigröße je Stufe. Die kleinere Datei lädt schneller, die größere ist schärfer.

## Anschauen, ohne herunterzuladen

Im Verzeichnis führt **▶ Abspielen** zu `abspielen.html`. Das Video lädt beim Abspielen Teil für Teil und wird geprüft. Stopp oder Zurück halten das Laden an, und was schon geladen ist, bleibt.

**Kapitel.** Hat ein Video Kapitel, steht unter dem Zeitbalken eine Leiste mit einem Knopf je Kapitel. Ein Tipp springt an
die Stelle und spielt dort weiter. Auf dem Zeitbalken zeigen kleine Marken, wo ein Kapitel beginnt.

**Direkt zu einem Kapitel.** `abspielen.html?id=<video>&kapitel=<kapitel>` öffnet das Video an diesem Kapitel,
`abspielen.html?id=<video>&t=<sekunden>` an dieser Sekunde. Die Stelle ist dann vorgewählt; **▶** startet dort.

**Qualität wechseln.** Gibt es das Video in mehreren Stufen, steht über „Herunterladen“ die Wahl mit der Dateigröße.
Ein Wechsel bleibt an derselben Stelle: lief das Video, läuft es dort weiter. „Herunterladen“ gilt für die gewählte Stufe.

## Als App installieren

Oben steht **⬇ Installieren**. Bietet der Browser das Installieren an, öffnet sich
sein Dialog. Bietet er es nicht an, sagt die Seite, wie es von Hand geht
(Menü ⋮ → „App installieren“ bzw. „Zum Startbildschirm“).
Läuft die Seite schon als App, ist der Knopf verborgen.

**⟳** lädt die Seite frisch (wirft nur den eigenen Vorrat weg, nie den fremder Apps).

## Warum in Teilen?

GitHub lehnt Dateien über 100 MB ab und warnt ab 50 MB. Ein Video wird deshalb in
Teile zu je **14 000 000 Bytes** zerlegt (`videos/<kennung>/teil-NN.bin`). Die App
holt die Teile einzeln, prüft bei jedem Größe und **SHA-256-Prüfsumme** und setzt
sie erst im Browser wieder zusammen. Die gespeicherte Datei ist Byte für Byte das
Original — die Probe misst das.

Ein Teil wird bis zu dreimal versucht. Stimmt er dann noch nicht, hält die App an
und sagt, welcher Teil warum nicht kam.

## Ein Video aufnehmen, ersetzen, entfernen

Gebraucht werden Node 22, `ffprobe` und `ffmpeg` (ohne sie geht es auch, dann steht
„nicht gemessen“ da statt einer geratenen Zahl).

```bash
node tools/video-aufnehmen.mjs <datei.mp4> --id <kennung> --titel "<Titel>" \
     [--beschreibung "<ein, zwei Sätze>"] [--dateiname <name.mp4>] \
     [--vorschau <bild.jpg> | --vorschau-bei <sekunden>] [--kapitel <kapitel.json>]
node tools/video-aufnehmen.mjs <datei.mp4> --id <kennung> --titel "…" --ersetzen
node tools/video-aufnehmen.mjs --kapitel-nachtragen <kennung> <kapitel.json>
node tools/video-aufnehmen.mjs --texte <kennung> --titel "<Titel>" [--beschreibung "<Text>" | --ohne-beschreibung]
node tools/video-aufnehmen.mjs --umleitung <alte-kennung> <neue-kennung>
node tools/video-aufnehmen.mjs <datei-480p.mp4> --id <kennung>-480p --titel "…" --ohne-film --anlauf --fassung-von <kennung>
node tools/video-aufnehmen.mjs --fassung-nachtragen <kennung>-480p <kennung>
node tools/video-aufnehmen.mjs --fassung-loesen <kennung>-480p
node tools/video-aufnehmen.mjs --entfernen <kennung>
node tools/video-aufnehmen.mjs --liste
```

Eine Kapitelliste ist eine JSON-Datei: `[ { "id": "scannen", "t": 29.5, "titel": "Scannen" }, … ]` — `id` klein mit
Bindestrich und je Video eindeutig, `t` in Sekunden und aufsteigend, der Titel höchstens 32 Zeichen, höchstens 40 Kapitel.
Das Werkzeug prüft die Liste, bevor es etwas schreibt.

Mit `--texte` ändert das Werkzeug nur Titel und Beschreibung eines vorhandenen Eintrags. Das Video wird dafür nicht neu
aufgenommen: Teile, Prüfsummen, Kapitel und das Datum bleiben, das Depot wächst nicht. Jede Fassung trägt ihre eigenen Texte.

Ein Kapitel für sich zeigt `abspielen.html?id=<kennung>&kapitel=<kapitel-kennung>&abschnitt=1`: es steht vorgewählt da, hält an
seinem Ende und bietet „Nochmal“, „Weiter“ und „Ganzes Video“ an. Die Apps verlinken so aus ihrer Hilfe.

Mit `--umleitung` führen alte Links zur neuen Fassung, sobald das alte Video von der Seite geht:
`abspielen.html?id=<alt>` und `index.html?laden=<alt>#video-<alt>` zeigen dann das neue Video und sagen
„Dieses Video wurde durch eine neue Fassung ersetzt.“

Mit `--fassung-von` wird ein Video eine weitere **Fassung** eines vorhandenen: dasselbe Video in einer anderen Stufe.
Das Werkzeug rechnet die Stufe aus dem gemessenen Bild (die kurze Seite, zum Beispiel „480p“) und prüft vor dem
Schreiben, dass es derselbe Schnitt ist (gleiche Länge) und jede Stufe nur einmal vorkommt. Die Seiten zeigen die
Fassungen in einer Karte. Jede Fassung behält ihre Kennung; Links darauf gelten weiter.

Das Werkzeug zerlegt, rechnet die Prüfsummen, misst Bild, Länge und Ton, legt ein
Vorschaubild ab und trägt das Video in `videos.json` ein (das neueste oben).
Ein Video, das es schon gibt, wird nur mit `--ersetzen` überschrieben.

## Grenzen

| | |
|---|---|
| ganze Seite | höchstens **1 GB** (GitHub Pages). Das Werkzeug warnt ab 900 MB und bricht über 1 GB ab |
| eine Datei | unter **50 MB** |
| ein Video | höchstens **100 Teile** (1,4 GB) |
| Speicher im Browser | das Video liegt beim Zusammensetzen ganz im Arbeitsspeicher; es wird immer nur **eines** gehalten |

⚠ **Entfernen macht das Depot nicht kleiner.** Ein gelöschtes Video verschwindet von
der Seite, bleibt aber in der Git-Historie. Jedes ersetzte Video wächst das Depot
um seine volle Größe.

⚠ **Das Depot ist öffentlich.** Alles, was hier liegt, kann jeder herunterladen.

## Prüfen

```bash
node tests/smoke.mjs        # ohne Browser: Liste, Vorrat, Manifest, Werkzeug
node tests/browser.mjs      # echter Browser: Laden, Fehler, Weiter laden, offline, Installieren, Neigung
node tests/gegenprobe.mjs   # baut Fehler ein — jeder muss in seiner Prüfzeile rot werden
```

Die Browser-Probe braucht `playwright-core` und Chromium. Fehlt eines, meldet sie
„nicht lauffähig“ (Rückgabe 2), nicht grün.

## Rechtliches

Impressum und Datenschutz: https://family-projekt.de/impressum.html
