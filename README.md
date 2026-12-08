# BAHNCHAOS

Interaktive Simulation des deutschen Fernverkehrs- und RE-Netzes im Browser. Stand: **Phase 1 (Prototyp)**.

## Starten

Die Seite lädt JSON per `fetch` und braucht daher einen lokalen Webserver (`file://` geht nicht):

```sh
python3 -m http.server 8000
# http://localhost:8000
```

Keine Build-Schritte, keine externen Server zur Laufzeit. Leaflet liegt in `assets/vendor/`.

## Bedienung

- **Pause / Tempo**: 1 Simulationsminute bis 4 Stunden pro Sekunde.
- **Seed / Neustart**: gleicher Seed → identischer Ablauf der Zufallsstörungen.
- **Zufallsstörungen**: Rate pro Simulationsstunde.
- **Manuelle Störung**: Typ wählen, dann auf der Karte klicken – Strecke (Streckenereignisse), beliebiger Ort (Unwetter, Radius 80 km) oder Zug (Zugausfall, verspäteter Zug). „Zufällig“ wählt das Ziel selbst.
- Einstellungen werden im LocalStorage gespeichert.

## Was Phase 1 enthält

- 84 Bahnhöfe, 113 Streckenabschnitte, 71 Linien (23 ICE/IC, 48 RE), ca. 150 gleichzeitig fahrende Züge tagsüber.
- Animierte Zugbewegung, Streckenstörungen und Zugereignisse (alle sieben Typen aus dem Konzept).
- Verspätungsfortpflanzung über Kapazitätsregeln, Trennung von Primär- und Folgeverspätung.
- Kennzahlen: aktive/verspätete Züge, Ø Verspätung, betroffene Bahnhöfe, Pünktlichkeit, Ausfälle, Netzverfügbarkeit.

Nicht enthalten (spätere Phasen): Anschlüsse/Umstiege, Fahrzeugumläufe, Bahnhofsgleiskapazität, eingleisige Abschnitte, S-Bahn/RB/Güterverkehr, Umleitungen, Infrastruktur-Sandbox, Szenarien, Vergleich von Läufen, Zurückspulen, Erholungszeit.

## Modell

Zeitschritt `DT = 0.25` min. Fortpflanzung entsteht ausschließlich aus drei Regeln (`js/simulation.js`):

1. Mindestzugfolgezeit je Abschnitt und Richtung: 3 min.
2. Kein Überholen auf dem Abschnitt, Mindestabstand 2 km zum vorausfahrenden Zug. Überholen nur in Bahnhöfen.
3. Keine Abfahrt vor Planzeit.

Wartezeit wegen einer Störung zählt als **Primärverspätung**, Wartezeit wegen eines anderen Zuges als **Folgeverspätung**.

### Modellannahmen (nicht verifiziert, bewusst vereinfacht)

| Annahme | Wert | Ort |
| --- | --- | --- |
| Streckenlänge | Luftlinie × 1,2 | `js/network.js` |
| Streckenhöchstgeschwindigkeit | Näherungswerte aus allgemeinem Wissen, je Abschnitt ein Wert | `data/routes.json` |
| Zug-vmax | ICE 300, IC 200, RE 160 km/h; keine Beschleunigungsphasen | `js/trains.js` |
| Fahrzeitreserve | 7 % | `js/trains.js` |
| Haltezeit plan/minimal | ICE/IC 2/1 min, RE 1/0,5 min | `js/trains.js` |
| Linienverlauf, Takt, Betriebszeiten | selbst definiert, an reale Relationen angelehnt, keine echten Fahrpläne | `data/timetable.json` |
| Störungsdauer, -wirkung, -häufigkeit | siehe `INCIDENT_TYPES` | `js/incidents.js` |
| Pünktlichkeitsgrenze | < 6 min (DB-Definition) | `js/simulation.js` |

Folgen der Vereinfachungen: Fahrzeiten sind kürzer als real (keine Beschleunigung, volle vmax über ganze Abschnitte). Parallel verlaufende reale Strecken (z. B. Neubau- und Altstrecke) sind teils zu einem Abschnitt zusammengefasst, teils fehlen sie.

### Fahrplankonstruktion

Die Abfahrtsminuten (`offset`) jeder Linie und Richtung werden von `tools/optimize-offsets.mjs` per Greedy-Suche so gewählt, dass der ungestörte Betrieb ohne Folgeverspätung läuft (Test prüft 100 % Pünktlichkeit ohne Störungen). Nach Änderungen an Strecken oder Linien neu ausführen:

```sh
npm install
npm run build:timetable   # ca. 1–2 min
```

### Beobachtung zum aktuellen Stand

Gemessen mit Seed 1 und 2 bzw. 6 Zufallsstörungen pro Stunde liegt der Anteil der Folgeverspätung an der Gesamtverspätung bei etwa 4–8 %. Das ist vermutlich deutlich weniger als im realen Netz, weil Anschlüsse, Umläufe, Bahnhofskapazitäten sowie S-Bahn- und Güterverkehr fehlen und das Netz mit ca. 150 Zügen dünn belegt ist. Aussagen zur Netzstabilität sind auf diesem Stand nicht belastbar.

## Daten und Lizenzen

| Datei | Quelle | Lizenz |
| --- | --- | --- |
| `data/stations.json` | DB-Stationsdaten über npm-Paket `db-stations` 5.0.2 | Daten: CC BY 4.0, Deutsche Bahn |
| `data/germany.json` | Natural Earth 1:50m über npm-Paket `world-atlas` 2.0.2 | Public Domain |
| `data/routes.json`, `data/timetable.json` | selbst definiert | – |
| `assets/vendor/leaflet/` | Leaflet 1.9.4 | BSD-2-Clause |

`npm run build:data` erzeugt `stations.json`, `germany.json` und die Leaflet-Kopie neu.

## Struktur

```text
index.html
css/main.css, css/map.css
js/app.js          Oberfläche, Taktung, Eingaben
js/map.js          Leaflet-Darstellung, Trefferprüfung bei Klicks
js/network.js      Graph aus Bahnhöfen und Abschnitten
js/trains.js       Zugtypen, Fahrplanberechnung, Zugerzeugung je Tag
js/simulation.js   Simulationskern (ohne DOM, läuft in Node)
js/incidents.js    Störungstypen und Wirkungen
js/metrics.js      Kennzahlen, Zustandsfarben
js/rng.js          deterministischer Zufallsgenerator
data/              stations, routes, timetable, germany
tools/             Datenaufbereitung, Fahrplanoptimierung
test/              node:test
```

## Tests

```sh
npm test
```
