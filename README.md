# BAHNCHAOS

Interaktive Simulation des deutschen Fernverkehrs- und RE-Netzes im Browser. Stand: **Phase 1 (Prototyp)** plus reale Streckengeometrie und Fahrzeugumläufe aus Phase 2.

## Starten

Die Seite lädt JSON per `fetch` und braucht daher einen lokalen Webserver (`file://` geht nicht):

```sh
python3 -m http.server 8000
# http://localhost:8000
```

Keine Build-Schritte, keine externen Server zur Laufzeit. Leaflet liegt in `assets/vendor/`.

### GitHub Pages

`.github/workflows/pages.yml` führt bei jedem Push auf den Standard-Branch die Tests aus und veröffentlicht `index.html`, `css/`, `js/`, `assets/` und `data/*.json` (ca. 450 KB). Einmalig nötig: *Settings → Pages → Build and deployment → Source: GitHub Actions*.

## Bedienung

- **Pause / Tempo**: 1 Simulationsminute bis 4 Stunden pro Sekunde.
- **Seed / Neustart**: gleicher Seed → identischer Ablauf der Zufallsstörungen.
- **Zufallsstörungen**: Rate pro Simulationsstunde.
- **Manuelle Störung**: Typ wählen, dann auf der Karte klicken – Strecke (Streckenereignisse), beliebiger Ort (Unwetter, Radius 80 km) oder Zug (Zugausfall, verspäteter Zug). „Zufällig“ wählt das Ziel selbst.
- Einstellungen werden im LocalStorage gespeichert.

## Was enthalten ist

- 84 Bahnhöfe, 113 Streckenabschnitte (zusammen 7.607 km reale Gleislänge), 71 Linien (23 ICE/IC, 48 RE), im Mittel ca. 157 gleichzeitig fahrende Züge zwischen 08 und 20 Uhr.
- Linienführung, Länge und Höchstgeschwindigkeit jedes Abschnitts aus dem DB-Datensatz Geo-Streckennetz.
- Fahrzeugumläufe: Eine Fahrt beginnt erst, wenn ihr Fahrzeug aus der Gegenrichtung angekommen und gewendet ist.
- Animierte Zugbewegung, Streckenstörungen und Zugereignisse (alle sieben Typen aus dem Konzept).
- Verspätungsfortpflanzung über Kapazitätsregeln, Trennung von Primär- und Folgeverspätung.
- Kennzahlen: aktive/verspätete Züge, Ø Verspätung, betroffene Bahnhöfe, Pünktlichkeit, Ausfälle, Netzverfügbarkeit.

Nicht enthalten (spätere Phasen): Anschlüsse/Umstiege, Bahnhofsgleiskapazität, eingleisige Abschnitte, S-Bahn/RB/Güterverkehr, Umleitungen, Infrastruktur-Sandbox, Szenarien, Vergleich von Läufen, Zurückspulen, Erholungszeit.

## Modell

Zeitschritt `DT = 0.25` min. Fortpflanzung entsteht ausschließlich aus vier Regeln (`js/simulation.js`):

1. Mindestzugfolgezeit je Abschnitt und Richtung: 3 min.
2. Kein Überholen auf dem Abschnitt, Mindestabstand 2 km zum vorausfahrenden Zug. Überholen nur in Bahnhöfen.
3. Keine Abfahrt vor Planzeit.
4. Umlauf: Die erste Abfahrt einer Fahrt wartet auf das Fahrzeug der Vorfahrt plus Mindestwendezeit.

Wartezeit wegen einer Störung zählt als **Primärverspätung**, Wartezeit wegen eines anderen Zuges oder des Fahrzeugs der Vorfahrt als **Folgeverspätung**.

Die Zuggeschwindigkeit hängt von der Position ab: Jeder Abschnitt hat ein Geschwindigkeitsprofil aus den Daten, der Zug fährt jeweils mit min(Streckengeschwindigkeit, Zug-vmax).

### Modellannahmen (nicht verifiziert, bewusst vereinfacht)

| Annahme | Wert | Ort |
| --- | --- | --- |
| Weg zwischen zwei Bahnhöfen | schnellster Weg im Gleisnetz bei Höchstgeschwindigkeit; reine Güterstrecken mit Fahrzeitaufschlag ×1,5 | `tools/build-geometry.mjs` |
| Streckengeschwindigkeit | Obergrenze des Geschwindigkeitsbands der Daten (z. B. „ab 120 bis 160 km/h“ → 160); ohne Angabe 100 km/h | `tools/build-geometry.mjs` |
| Mindestwendezeit | ICE/IC 15 min, RE 5 min | `js/trains.js` |
| Umlauf bei Ausfall der Vorfahrt | Ersatzfahrzeug steht bereit | `js/simulation.js` |
| Umläufe über Nacht | keine; erste Fahrten des Tages starten aus der Abstellung | `js/trains.js` |
| Zug-vmax | ICE 300, IC 200, RE 160 km/h; keine Beschleunigungsphasen | `js/trains.js` |
| Fahrzeitreserve | 7 % | `js/trains.js` |
| Haltezeit plan/minimal | ICE/IC 2/1 min, RE 1/0,5 min | `js/trains.js` |
| Linienverlauf, Takt, Betriebszeiten | selbst definiert, an reale Relationen angelehnt, keine echten Fahrpläne | `data/timetable.json` |
| Störungsdauer, -wirkung, -häufigkeit | siehe `INCIDENT_TYPES` | `js/incidents.js` |
| Pünktlichkeitsgrenze | < 6 min (DB-Definition) | `js/simulation.js` |

Folgen der Vereinfachungen:

- Fahrzeiten sind kürzer als real (keine Beschleunigung, Obergrenze des Geschwindigkeitsbands). Beispiel: Hamburg – München über Würzburg im Modell 4:16 h.
- Je Bahnhofspaar gibt es genau einen Weg. Parallele Neubau- und Altstrecken sind nicht getrennt; RE fahren dort, wo das Modell den schnellsten Weg wählt.
- Datenstand 10/2019: Später eröffnete Strecken fehlen, u. a. die Neubaustrecke Wendlingen – Ulm (Stuttgart – Ulm läuft über die Filstalbahn, max. 160 km/h).
- Eingleisigkeit (`gleisanzahl`) liegt in den Daten vor, wird aber noch nicht verwendet.

### Fahrplankonstruktion

Die Abfahrtsminuten (`offset`) jeder Linie und Richtung werden von `tools/optimize-offsets.mjs` per Greedy-Suche so gewählt, dass der ungestörte Betrieb ohne Folgeverspätung läuft (Test prüft 100 % Pünktlichkeit ohne Störungen). Nach Änderungen an Strecken oder Linien neu ausführen:

```sh
npm install
npm run build:timetable   # ca. 1–2 min
```

### Beobachtung zum aktuellen Stand

Je 10 Läufe (Seeds 1–10) über einen ganzen Tag:

| Zufallsstörungen/h | Anteil Folgeverspätung (Mittel, min–max) | Pünktlichkeit an Halten (Mittel) |
| --- | --- | --- |
| 2 | 49 % (25–62 %) | 88,2 % |
| 6 | 51 % (35–59 %) | 69,1 % |

Ohne Umläufe lag der Anteil der Folgeverspätung bei etwa 4–8 % (Seed 1). Der Sprung kommt fast vollständig aus den Umläufen: Eine Verspätung wird über die Wende an die Rückfahrt weitergegeben, sofern die Wendezeitreserve sie nicht aufnimmt. Anschlüsse, Bahnhofskapazitäten sowie S-Bahn- und Güterverkehr fehlen weiterhin. Aussagen zur Netzstabilität sind auf diesem Stand nicht belastbar.

## Daten und Lizenzen

| Datei | Quelle | Lizenz |
| --- | --- | --- |
| `data/stations.json` | DB-Stationsdaten über npm-Paket `db-stations` 5.0.2 | Daten: CC BY 4.0, Deutsche Bahn |
| `data/germany.json` | Natural Earth 1:50m über npm-Paket `world-atlas` 2.0.2 | Public Domain |
| `data/raw/geo-streckennetz-2019.zip` | „Geo-Streckennetz“, DB Netz AG, Stand 10/2019, unverändert ([FID move, DOI 10.57806/4i2fe29f](https://doi.org/10.57806/4i2fe29f)) | CC BY 4.0, DB Netz AG |
| `data/geometry.json` | abgeleitet aus „Geo-Streckennetz“, DB Netz AG, Stand 10/2019 ([FID move, DOI 10.57806/4i2fe29f](https://doi.org/10.57806/4i2fe29f)) | CC BY 4.0, DB Netz AG |
| `data/routes.json` (welche Bahnhöfe verbunden sind), `data/timetable.json` | selbst definiert | – |
| `assets/vendor/leaflet/` | Leaflet 1.9.4 | BSD-2-Clause |

`npm run build:data` erzeugt `stations.json`, `germany.json` und die Leaflet-Kopie neu.

`data/geometry.json` neu erzeugen (nötig nach Änderungen an `routes.json` oder `stations.json`, danach `npm run build:timetable`):

```sh
npm run build:geometry
```

Das Skript liest die Rohdaten aus `data/raw/geo-streckennetz-2019.zip` (unveränderte Dateien `strecken_polyline.shp/.shx/.dbf/.prj`, Quelle siehe oben) und braucht kein Netzwerk.

Das Skript gibt je Abschnitt Länge, Umwegfaktor zur Luftlinie und die befahrenen DB-Streckennummern aus. Abschnitte mit Umwegfaktor über ~1,5 sollten geprüft werden.

Der aktuellere Datensatz StreckeDB (DB InfraGO, über das BKG) ist nicht verwendbar: Die Nutzungsbedingungen erlauben die Nutzung nur Bundesbehörden und verbieten die Weitergabe.

## Struktur

```text
index.html
css/main.css, css/map.css
js/app.js          Oberfläche, Taktung, Eingaben
js/map.js          Leaflet-Darstellung, Trefferprüfung bei Klicks
js/network.js      Graph aus Bahnhöfen und Abschnitten, Geschwindigkeitsprofil, Position auf der Linie
js/trains.js       Zugtypen, Fahrplanberechnung, Zugerzeugung je Tag
js/simulation.js   Simulationskern (ohne DOM, läuft in Node)
js/incidents.js    Störungstypen und Wirkungen
js/metrics.js      Kennzahlen, Zustandsfarben
js/rng.js          deterministischer Zufallsgenerator
data/              stations, routes, geometry, timetable, germany
data/raw/          Rohdaten Geo-Streckennetz (Zip)
tools/             Datenaufbereitung, Geometrie aus Geo-Streckennetz, Fahrplanoptimierung
test/              node:test
```

## Tests

```sh
npm test
```
