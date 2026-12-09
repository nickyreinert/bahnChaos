# BAHNCHAOS

Interaktive Simulation des deutschen Fernverkehrs- und RE-Netzes im Browser, mit dem echten Fahrplan eines Werktags. Man beobachtet den Betrieb, löst Störungen aus, verfolgt ihre Ausbreitung über Züge, Umläufe und Anschlüsse und vergleicht dieselben Störungen in verschieden stark ausgedünnten Netzen.

## Starten

Die Seite lädt JSON per `fetch` und braucht daher einen lokalen Webserver (`file://` geht nicht):

```sh
python3 -m http.server 8000
# http://localhost:8000
```

Keine Build-Schritte, keine externen Server zur Laufzeit. Leaflet liegt in `assets/vendor/`.

### GitHub Pages

`.github/workflows/pages.yml` führt bei jedem Push auf den Standard-Branch die Tests aus und veröffentlicht `index.html`, `css/`, `js/`, `assets/` und `data/*.json`. Einmalig nötig: *Settings → Pages → Build and deployment → Source: GitHub Actions*.

## Bedienung

Aufbau: Kopfzeile mit Uhr, Zeitsteuerung und Hauptkennzahlen (immer sichtbar), Karte, Seitenleiste. Die Seitenleiste hat oben vier Reiter (Störung, Netz, Vergleich, Info) und darunter dauerhaft das **Lagebild**; beide Bereiche scrollen getrennt. Ein Klick auf den aktiven Reiter klappt ihn ein, dann hat das Lagebild die ganze Höhe. Auf schmalen Bildschirmen (≤ 800 px) bleibt die Kopfzeile oben fixiert, darunter folgen Karte, Reiter und Lagebild.

- **Zeit**: Pause, Tempo (1 Simulationsminute bis 4 Stunden pro Sekunde), „−1 h“ und Zeitleiste. Die Zeitleiste reicht von 05:00 bis zur weitesten erreichten Zeit; Zurückspulen baut die Simulation mit gleichem Seed und gleichen manuellen Störungen neu auf und spult vor. Der Ablauf ist deterministisch, also identisch.
- **Störung**: Typ und Ort wählen, „Auslösen“. Ort ist ein Bahnhof aus der Liste oder „zufällig“. An einem Bahnhof sperren/verlangsamen Streckenereignisse alle angrenzenden Abschnitte, Unwetter wirkt im Radius 80 km, Zugereignisse treffen einen Zug am Bahnhof oder auf einem angrenzenden Abschnitt. Dazu Rate der Zufallsstörungen, Seed und Neustart.
- **Klick in die Karte**: Popup für das, was im Umkreis von 15 px liegt: Zug (Linie, Ziel, nächster Halt, Verspätung und deren Ursachen), Bahnhof, sonst Streckenabschnitt, sonst der Ort. Darunter eine Auswahl der dort möglichen Störungen: Zugausfall und verspäteter Zug für den getroffenen Zug, Streckenereignisse für alle Abschnitte am Bahnhof bzw. für den getroffenen Abschnitt, Unwetter um den Bahnhof bzw. um den Klickpunkt. „Störung auslösen“ löst sie aus und wählt sie im Lagebild; die Karte zeigt ab dann ihre Ausbreitung (siehe Lagebild). Reicht der Platz über dem Klickpunkt nicht (Smartphone, Klick nahe am oberen Rand), erscheint der Inhalt als Leiste am unteren Kartenrand.
- **Netz**: Szenario oder eigene Einstellung (siehe [Infrastruktur und Szenarien](#infrastruktur-und-szenarien)); „Netz auf der Karte bearbeiten“: Bahnhof anklicken schaltet den Halt um, Strecke anklicken legt sie still bzw. reaktiviert sie. Eigene Konfigurationen lassen sich speichern.
- **Vergleich**: zwei Szenarien über 1–30 Seeds je einen Tag (05:00–24:00), wahlweise mit den manuellen Störungen der Sitzung. Ausgabe Mittelwert (min–max), Berechnung im Web Worker.
- **Lagebild**: Kennzahlen und alle Störungen, getrennt nach *aktiv*, *wirkt nach* (vorbei, aber Züge tragen noch Verspätung daraus) und *erholt* (mit Erholungszeit). Je Störung: betroffene Züge, verursachte Verspätungsminuten, verpasste Anschlüsse, Umleitungen, Bahnhöfe mit Ankünften ≥ 6 min. **Klick auf eine Störung** färbt die Karte nach der Verspätung, die Züge und Bahnhöfe aus genau dieser Störung tragen; alles andere wird abgeblendet.
- Einstellungen und eigene Szenarien liegen im LocalStorage; manuelle Störungen gelten nur für die Sitzung.

## Was enthalten ist

- Echter Fahrplan eines Werktags (Mittwoch, 16.12.2026) aus den GTFS-Daten von gtfs.de/DELFI: Fernverkehr vollständig, aus dem Regionalverkehr alle RE-Linien. 7.810 Fahrten auf 289 Linien (47 ICE/ECE, 17 IC/EC/RJ/EN, 225 RE).
- 2.316 Bahnhöfe (alle Halte dieser Fahrten mit Gleis im Datensatz), 2.570 Streckenabschnitte, zusammen 21.591 km.
- Linienführung, Länge, Höchstgeschwindigkeit und Gleisanzahl jedes Abschnitts aus dem DB-Datensatz Geo-Streckennetz.
- Fahrzeugumläufe, Anschlüsse, eingleisige Engpässe, Umleitungen um gesperrte Abschnitte.
- Alle sieben Störungstypen aus dem Konzept, zufällig oder manuell.
- Zuordnung jeder Verspätungsminute zur auslösenden Störung, daraus Wirkung und Erholungszeit je Störung.
- Infrastruktur-Sandbox mit sechs vordefinierten Szenarien (`data/scenarios.json`), eigene Szenarien, Vergleich über mehrere Seeds.
- Zurückspulen über deterministische Wiederholung.

Nicht enthalten, mit Grund:

- **Regionalbahn, S-Bahn, Güterverkehr.** Bewusst nicht übernommen. Überholen ist im Modell nur an Bahnhöfen möglich; ein langsamer RB hält einen schnelleren Zug dahinter bis zum nächsten Bahnhof auf. Mit 2.316 Knoten liegen Bahnhöfe jetzt deutlich dichter als vorher (84), ob das für RB als Überholmöglichkeit reicht, ist nicht geprüft. S-Bahnen fahren in den großen Knoten meist auf eigenen Gleisen, die der Datensatz als S-Bahn-Strecken führt und die hier nicht verwendet werden.
- **Halte ohne Gleis im Datensatz.** 378 GTFS-Halte haben kein Gleis im Umkreis von 0,8 km: Ausland, Strecken anderer Eigentümer (z. B. Murgtalbahn), S-Bahn-Strecken (z. B. Flughafen München) und nach 2019 eröffnete Halte (z. B. Merklingen). Fahrten werden dort geteilt bzw. enden an der Grenze.
- **Bahnhofsgleiskapazität.** Die Zahl der Bahnsteiggleise je Bahnhof liegt in den verwendeten Daten nicht vor.
- **Mehrere Gleise je Richtung.** Ein Abschnitt hat je Richtung ein Gleis. Neubau- und Altstrecke zwischen denselben Bahnhöfen sind getrennte Abschnitte, wenn ihre vorherrschenden Streckennummern verschieden sind (11 Fälle), viergleisige Strecken unter einer Streckennummer nicht.

## Modell

Zeitschritt `DT = 0.25` min. Fortpflanzung entsteht ausschließlich aus Regeln (`js/simulation.js`), nicht aus einer Formel:

1. Mindestzugfolgezeit je Abschnitt und Richtung: 3 min (2–8 min einstellbar).
2. Kein Überholen auf dem Abschnitt, Mindestabstand 2 km zum vorausfahrenden Zug. Überholen nur in Bahnhöfen.
3. Keine Abfahrt vor Planzeit, auch nicht an Durchfahrten (deren Planzeit liegt anteilig nach Modellfahrzeit zwischen den umgebenden Halten).
4. Umlauf: Die erste Abfahrt einer Fahrt wartet auf das Fahrzeug der Vorfahrt plus Mindestwendezeit.
5. Eingleisige Engpässe: Ein Zug fährt nur ein, wenn kein Gegenzug darin ist. Wartet ein Gegenzug, folgen keine weiteren Züge derselben Richtung nach (abwechselnde Freigabe).
6. Anschlüsse: Ein Zug wartet bis zu 3 min (0–10 min einstellbar) auf verspätete Zubringer. Kommt der Zubringer später, fährt er ab; der Anschluss gilt als verpasst.

Dazu kommt die **Umleitung**: Steht ein Zug vor einem durch eine Störung gesperrten Abschnitt, sucht er den schnellsten Weg über offene, nicht gesperrte Abschnitte zum nächsten Bahnhof seines Laufwegs. Er nimmt ihn, wenn er mindestens 10 min früher ankommt als nach Abwarten der Sperrung (das Sperrende gilt als bekannt). Zwischenbahnhöfe des Umwegs durchfährt er ohne Halt.

Wartezeit wegen einer Störung zählt als **Primärverspätung**, Wartezeit wegen eines anderen Zuges, des Fahrzeugs oder eines Zubringers als **Folgeverspätung**.

Die Zuggeschwindigkeit hängt von der Position ab: Jeder Abschnitt hat ein Geschwindigkeitsprofil aus den Daten, der Zug fährt jeweils mit min(Streckengeschwindigkeit, Zug-vmax).

### Zuordnung zu Störungen und Erholungszeit

Jeder Zug führt, wie viele seiner Verspätungsminuten auf welche Störung zurückgehen. Primärverspätung wird der Störung zugeschrieben, die sie verursacht. Folgeverspätung wird anteilig auf die Ursachen des Zuges verteilt, auf den gewartet wird (vorausfahrender Zug, Gegenzug im Engpass, Fahrzeug der Vorfahrt, Zubringer). Holt ein Zug durch die Fahrzeitreserve auf, sinken alle Anteile im selben Verhältnis. Ein verpasster Anschluss zählt bei der Störung mit dem größten Anteil an der Verspätung des Zubringers.

**Erholt** ist eine Störung, sobald sie vorbei ist und kein Zug im Netz und kein abgestelltes Fahrzeug vor seiner nächsten Fahrt mehr ≥ 2 min Verspätung aus ihr trägt (2 min ist die Grenze „Normalbetrieb“ der Kartenfarben). **Erholungszeit** = Zeit vom Ende der Störung bis dahin. Die Kennzahl „Ø Erholung“ mittelt über beendete Störungen mit mindestens einem betroffenen Zug; noch nicht erholte gehen mit der bisherigen Zeit ein, der Wert ist daher eine Untergrenze.

Folge der anteiligen Zuordnung: Trägt ein Zug Verspätung aus mehreren Störungen, bleibt ein Anteil jeder Störung so lange erhalten, wie der Zug insgesamt verspätet ist. Über Fahrzeugumläufe wird Verspätung den ganzen Tag weitergereicht. Erholungszeiten von mehreren Stunden sind im Modell deshalb häufig.

### Anschlüsse

Ein Anschluss besteht zwischen einer ankommenden und einer abfahrenden Fahrt verschiedener Linien am selben Halt, wenn die planmäßige Übergangszeit 5 bis 30 min beträgt. Je ankommender Fahrt zählt nur die erste Abfahrt jeder Linie und Richtung, und nicht zurück in die Herkunftsrichtung. Ein Anschluss ist gehalten, wenn der Zubringer mindestens 5 min vor der tatsächlichen Abfahrt angekommen ist. Es werden Fahrtpaare gezählt, keine Reisenden.

### Eingleisigkeit

`tools/build-network.mjs` übernimmt die Gleisanzahl aus dem Datensatz in das Profil jedes Abschnitts. Engpass im Modell ist jedes zusammenhängend eingleisige Stück ab 5 km. Kürzere eingleisige Stücke liegen in den Daten an Knoten und Abzweigen; vermutlich (nicht geprüft) sind es überwiegend Verbindungskurven, die im Betrieb je Richtung getrennt liegen. Ergebnis: 355 Abschnitte mit zusammen 3.208 km Engpass (eingleisig insgesamt 4.470 km). Gekreuzt wird an jedem Bahnhof des Modells, also an jedem Halt einer übernommenen Fahrt. Kreuzungsbahnhöfe ohne Personenhalt kennt das Modell nicht; ein Engpass kann also strenger sein als die reale Strecke. Die Wegsuche bevorzugt zweigleisige Strecken (Fahrzeitaufschlag ×1,2 auf eingleisige), wo es eine Parallelstrecke gibt.

### Modellannahmen (nicht verifiziert, bewusst vereinfacht)

| Annahme | Wert | Ort |
| --- | --- | --- |
| Weg zwischen zwei Halten | schnellster Weg im Gleisnetz bei min(Streckengeschwindigkeit, Zug-vmax); reine Güterstrecken ×1,5, eingleisige ×1,2, für RE Schnellfahrstrecken (ab 250 km/h) ×1,5 Fahrzeitaufschlag; Gleis weiter weg vom Halt als das nächste: Mehrentfernung bei 4 km/h als Zugangszeit | `tools/build-network.mjs` |
| Durchfahrt | ein Weg durchfährt einen Halt, wenn er einen Stützpunkt näher als 0,4 km berührt, auf einer Streckennummer, auf der der Halt bedient wird | `tools/build-network.mjs` |
| Halt ↔ DB-Station | nächste DB-Station (RIL100, Kategorie) im Umkreis von 0,4 km; 79 Halte ohne Zuordnung, sie haben keine Kategorie | `tools/build-network.mjs` |
| Streckengeschwindigkeit | Obergrenze des Geschwindigkeitsbands der Daten (z. B. „ab 120 bis 160 km/h“ → 160); ohne Angabe 100 km/h | `tools/build-network.mjs` |
| Eingleisiger Engpass | zusammenhängend ab 5 km, ohne Kreuzungsmöglichkeit | `js/network.js` |
| Mindestwendezeit | ICE/IC 15 min, RE 5 min | `js/trains.js` |
| Umlauf bei Ausfall der Vorfahrt | Ersatzfahrzeug steht bereit | `js/simulation.js` |
| Umlauf | nicht in den Daten; gebildet: Fahrzeug geht an die früheste freie Fahrt derselben Linie ab dem Endbahnhof, frühestens nach Mindestwendezeit, höchstens 60 min danach | `js/trains.js` |
| Umläufe über Nacht | keine; erste Fahrten des Tages starten aus der Abstellung | `js/trains.js` |
| Zug-vmax | ICE 300, IC 200, RE 160 km/h; keine Beschleunigungsphasen | `js/trains.js` |
| Fahrzeitreserve | Differenz zwischen Planzeit der Daten und Modellfahrzeit; 7 % nur für Planzeiten, die das Modell selbst bildet (Umleitung um stillgelegte Abschnitte) | `js/trains.js` |
| Haltezeit | planmäßig aus den Daten; minimal ICE/IC 1 min, RE 0,5 min | `js/trains.js` |
| Anschluss | Übergang 5–30 min, Wartezeit 3 min für alle Zuggattungen | `js/trains.js`, `js/simulation.js` |
| Umleitung | wenn ≥ 10 min schneller als Abwarten; Sperrende bekannt | `js/simulation.js` |
| Fahrplan | jeder Simulationstag fährt den Fahrplan vom Mittwoch, 16.12.2026; Fahrten, die vor 05:00 beginnen, fehlen am ersten Tag | `data/timetable.json`, `js/simulation.js` |
| Linie | Fernverkehr: Liniennummer (z. B. „ICE 20“; ohne Nummer „IC“, „ICE“ als je eine Linie); RE: Liniennummer je Betreiber | `tools/build-network.mjs` |
| Störungsdauer, -wirkung, -häufigkeit | siehe `INCIDENT_TYPES` | `js/incidents.js` |
| Pünktlichkeitsgrenze | < 6 min (DB-Definition) | `js/simulation.js` |
| Erholt | kein Zug mehr ≥ 2 min Verspätung aus der Störung | `js/simulation.js` |

Folgen der Vereinfachungen:

- Modellfahrzeiten sind kürzer als real (keine Beschleunigung, Obergrenze des Geschwindigkeitsbands). Züge fahren deshalb meist vor Plan und warten an Halten und Durchfahrten auf die Planzeit.
- Der Weg zwischen zwei Halten ist der schnellste nach den Regeln oben, nicht der im Fahrplan tatsächlich gefahrene (den enthalten die Daten nicht). Bei Fahrten mit vielen Halten legen die Halte den Weg weitgehend fest, bei langen Abschnitten ohne Halt nicht.
- Durchfahrten sind heuristisch erkannt. Wo Alt- und Neubaustrecke unter derselben Streckennummer laufen oder sehr nah beieinander liegen, kann eine Fahrt einen Bahnhof „durchfahren“, an dem sie real auf eigenen Gleisen vorbeifährt; dann teilt sie sich dort Abschnitte mit dem Regionalverkehr. Nicht systematisch geprüft.
- Datenstand 10/2019: Später eröffnete oder ausgebaute Strecken fehlen, u. a. die Neubaustrecke Wendlingen – Ulm (Stuttgart – Ulm läuft über die Filstalbahn, max. 160 km/h). Bei 164 von 87.249 Haltepaaren (0,2 %) ist die Planzeit kürzer als die Modellfahrzeit, die Fahrt wird dort planmäßig verspätet. Größte Fälle: Berlin Südkreuz – Blankenfelde und – Flughafen BER (vermutlich, weil die Dresdner Bahn in den Daten fehlt; nicht geprüft), Stuttgart – Ulm, Horka – Hoyerswerda.

### Konflikte ohne Störung

Der echte Fahrplan läuft im Modell nicht konfliktfrei (Messung `heute`, Seed 1, keine Störungen, 05:00–24:00): 99,7 % pünktliche Ankünfte, 20.190 min Folgeverspätung bei 80.764 Ankünften (Ø 0,16 min Ankunftsverspätung). Davon entfallen 9.855 min auf Warten auf Zubringer, 9.430 min auf Warten vor der Einfahrt in einen Abschnitt (Mindestzugfolgezeit oder Abstand), 890 min auf Warten auf dem Abschnitt (Engpass, Vordermann), 16 min auf Fahrzeuge. Schwerpunkte sind dichte Knoten (Berlin Stadtbahn, Köln, Duisburg, Essen) und eingleisige Strecken. Ursachen im Modell: einheitliche Mindestzugfolgezeit von 3 min (real in dichten Knoten kürzer), ein Gleis je Richtung und Abschnitt, Überholen nur an Bahnhöfen, Kreuzen nur an Bahnhöfen mit Halt. Diese Folgeverspätung ist ein Modellartefakt, kein Befund; sie liegt in allen Messwerten unten mit drin.

## Infrastruktur und Szenarien

`js/infrastructure.js` erzeugt aus den unveränderten Basisdaten und einer Konfiguration Netz und Fahrten:

| Stellschraube (Konzept) | Konfiguration | Wirkung |
| --- | --- | --- |
| Streckennetz | `closedEdges` | stillgelegte Abschnitte; eine Fahrt zerfällt dort in Teilstücke, die mit unverändertem Fahrplan fahren. Mit `rerouteClosed` fährt sie stattdessen einen Umweg ohne Halt, wenn er höchstens doppelt so lange dauert und keinen Bahnhof der Fahrt berührt; die Planzeiten dahinter verschieben sich um die Mehrfahrzeit (mit 7 % Reserve) |
| Bahnhofsdichte | `closedStations` | Bahnhöfe ohne Halt; Züge fahren ohne Haltezeit durch, spätere Planzeiten bleiben. Ist der Bahnhof Endpunkt einer Fahrt, wird dort weiter gehalten |
| Taktfrequenz | `keepShare` | Anteil gefahrener Fahrten je Linie, Start- und Zielbahnhof, gleichmäßig über den Tag verteilt (Fahrt k fährt, wenn `floor(k·keep) ≠ floor((k−1)·keep)`) |
| Zugangebot | `disabledLines` | entfernte Linien |
| Reservekapazität | `headway` | Mindestzugfolgezeit |
| Umsteigeverbindungen | `connectionWait` | wie lange Züge auf verspätete Zubringer warten (0 = gar nicht) |
| Geschwindigkeit | `speedFactor` | Faktor auf alle Streckengeschwindigkeiten |
| Ausweichmöglichkeiten | `reroute` | Umleitung um gesperrte Abschnitte an/aus |

Szenarioregeln: `mainAxesOnly` legt alle Abschnitte still, die keine ICE-Fahrt befährt; RE-Fahrten zerfallen dabei in viele Teilstücke auf ICE-Abschnitten, die einzeln als Fahrten zählen. `stopCategoryMax` hält nur in Bahnhöfen bis zu dieser DB-Bahnhofskategorie (Halte ohne DB-Zuordnung: kein Halt).

Gleicher Seed bedeutet in jeder Konfiguration dieselbe Folge von Zufallsstörungen (Zeitpunkt, Typ, Ort); die Zielauswahl verbraucht unabhängig vom Netzzustand gleich viele Zufallszahlen. Manuelle Störungen haben eine eigene Zufallsquelle und werden mit Zeitpunkt und Ziel aufgezeichnet; sie ändern die Folge der Zufallsstörungen nicht. Damit lässt sich genau das Experiment aus dem Konzept machen: gleiche Störung, gleicher Zeitpunkt, gleiche Ausgangslage, unterschiedliche Netzdichte. Für eine einzelne Störung ohne Hintergrundrauschen die Zufallsrate auf 0 setzen.

Einschränkungen:

- Störungen, die einen stillgelegten Abschnitt treffen, bleiben wirkungslos. Die Störungsrate pro Stunde ist für alle Szenarien gleich, nicht pro Streckenkilometer oder Zug skaliert.
- Die Planzeiten bleiben bei Ausdünnung und Stilllegung unverändert (kein neuer Fahrplan).
- Ein manuell angeklickter Zug existiert in einer anderen Konfiguration eventuell nicht; die Störung entfällt dort.

### Beobachtungen

Alle Werte: `runScenario`, Seeds 1–10, 05:00–24:00, Mittelwert (min–max). Sie beschreiben das Modell, nicht die Realität.

**A: Szenarien mit 2 Zufallsstörungen pro Stunde**

| Szenario | Fahrten | Pünktlichkeit an Halten | Anteil Folgeverspätung | verpasste Anschlüsse | Umleitungen | Ø Erholung (min, Untergrenze) |
| --- | --- | --- | --- | --- | --- | --- |
| heute | 2136 | 88,2 % (74,0–97,1) | 55 % (36–64) | 8,6 % (1,9–18,1) | 4,3 (1–12) | 184 (113–280) |
| minus20 | 1658 | 90,8 % (80,1–98,2) | 39 % (23–48) | 7,3 % (1,5–15,3) | 3,0 (0–8) | 137 (65–232) |
| minus40 | 1302 | 91,5 % (82,5–97,8) | 27 % (20–39) | 6,5 % (1,8–12,8) | 2,6 (0–7) | 137 (78–237) |
| minus60 | 836 | 91,6 % (81,4–98,6) | 17 % (6–36) | 6,2 % (0,6–13,7) | 1,6 (0–7) | 126 (78–210) |
| achsen | 1082 | 87,2 % (71,1–97,0) | 50 % (27–62) | 8,8 % (1,5–20,4) | 1,3 (0–8) | 201 (123–374) |
| maximal | 424 | 90,6 % (78,0–97,9) | 14 % (6–36) | 6,0 % (1,3–15,6) | 0,3 (0–3) | 129 (73–240) |

Die Streuung zwischen Seeds ist bei der Pünktlichkeit größer als der Unterschied zwischen den Szenarien. Deutlich und gleichgerichtet ist nur der Anteil der Folgeverspätung: Er sinkt mit der Zahl der Fahrten. „achsen“ liegt trotz halbierter Fahrtenzahl nahe bei „heute“ und hat die längste Erholung. Ursachen sind nicht einzeln gemessen; naheliegend, aber nicht geprüft: Auf den verbliebenen ICE-Abschnitten fährt weiterhin der dichteste Verkehr, während die Ausweichwege fehlen (Umleitungen 1,3 statt 4,3).

**B: Eine einzelne Störung, ohne Zufallsstörungen.** Notarzteinsatz Hannover – Göttingen um 08:00 (Sperrung 30–120 min, Dauer je Seed verschieden), mit und ohne Umleitung:

| Szenario | Umleitung | Pünktlichkeit | Folgeverspätung (min) | verpasste Anschlüsse | Umleitungen | Erholung (min) |
| --- | --- | --- | --- | --- | --- | --- |
| heute | ja | 99,9 % | 35 (29–50) | 7 (7–9) | 3,2 (2–4) | 180 (140–224) |
| heute | nein | 99,1 % | 457 (173–782) | 94 (43–143) | 0 | 687 (470–755) |
| minus40 | ja | 99,8 % | 25 (21–32) | 7 (7–9) | 3,2 (2–4) | 291 (252–329) |
| minus40 | nein | 98,7 % | 327 (118–529) | 59 (30–81) | 0 | 666 (470–752) |
| achsen | ja | 99,0 % | 197 (121–328) | 35 (24–48) | 1,7 (0–3) | 357 (193–578) |
| achsen | nein | 98,6 % | 386 (121–745) | 54 (24–86) | 0 | 687 (470–755) |

Hier wirkt die Ausweichmöglichkeit stärker als die Netzdichte: Mit Umleitung über Hildesheim bleibt die Folgeverspätung im Referenznetz bei einem Zehntel. Im Szenario „achsen“ hilft die Umleitung deutlich weniger.

Erholungszeiten von mehreren Stunden nach einer Sperrung von höchstens zwei Stunden entstehen aus den Fahrzeugumläufen: Ein Fahrzeug, das 80 min Verspätung hat, gibt sie über jede Wende weiter, bis die Wendezeitreserven sie aufgezehrt haben (bei einer Weichenstörung in Hannover um 08:00, Seed 1: letzter Zug mit ≥ 2 min daraus gegen 22 Uhr). Das Modell kennt keine Dispositionsmaßnahmen (Ersatzfahrzeug, vorzeitiges Wenden, Teilausfall), mit denen der reale Betrieb Umläufe wieder in den Plan bringt. Absolute Erholungszeiten sind deshalb zu lang; brauchbar ist nur der Vergleich zwischen Szenarien.


### Netz und Fahrplan aus den Daten

`tools/build-network.mjs` erzeugt `stations.json`, `routes.json`, `geometry.json` und `timetable.json`:

1. Fahrten des Stichtags aus beiden GTFS-Feeds (Fernverkehr vollständig, Regionalverkehr nur Linien „RE…“), doppelt geführte Fahrten (Codesharing) einmal. 8.160 Fahrten, 8.153 ohne Doppelungen.
2. Jeder Halt (Elternstation) wird der nächsten DB-Station im Umkreis von 0,4 km zugeordnet (RIL100-Kürzel als id, Kategorie) und an das Gleisnetz angebunden. Halte ohne Gleis im Umkreis von 0,8 km entfallen, die Fahrt wird dort geteilt.
3. Für jedes Paar aufeinanderfolgender Halte und jeden Zugtyp der schnellste Weg im Gleisnetz (Regeln siehe Modellannahmen). Weg länger als 2 × Luftlinie + 10 km: unplausibel, Fahrt dort geteilt (3 Haltepaare).
4. Jeder Weg wird an den Halten geteilt, die er durchfährt. Abschnitte sind die Stücke dazwischen, je Bahnhofspaar und vorherrschender Streckennummer einer. Eine Fahrt führt die Durchfahrten in `route` mit „-“ und die befahrenen Abschnitte in `legs`.

Ergebnis: 7.810 Fahrten (85 zusätzliche Teilstücke durch Teilung, 257 Reste mit nur einem Halt verworfen). `timetable.json` enthält je Fahrt die Planzeiten an den Halten (`times`: ab, an, ab, …, an in Minuten ab 00:00, über 1440 nach Mitternacht).

```sh
npm install
npm run build:network   # ca. 15 s, kein Netzwerk nötig
```

## Daten und Lizenzen

| Datei | Quelle | Lizenz |
| --- | --- | --- |
| `data/raw/gtfs-de-fv-2026-12-05.zip`, `data/raw/gtfs-de-rv-2026-12-05.zip` | GTFS-Feeds „Fernverkehr“ und „Regionalverkehr“ von [gtfs.de](https://gtfs.de), Daten bereitgestellt von DELFI e.V., Stand 05.12.2026, unverändert | CC BY 4.0 |
| `data/timetable.json` (Fahrten, Planzeiten, Linien) | abgeleitet aus den GTFS-Feeds (gtfs.de, DELFI e.V.) | CC BY 4.0 |
| `data/stations.json` | Halte aus den GTFS-Feeds; Name, Koordinaten, RIL100-Kürzel und Kategorie aus den DB-Stationsdaten über npm-Paket `db-stations` 5.0.2 | CC BY 4.0, DELFI e.V. / Deutsche Bahn |
| `data/germany.json` | Natural Earth 1:50m über npm-Paket `world-atlas` 2.0.2 | Public Domain |
| `data/raw/geo-streckennetz-2019.zip` | „Geo-Streckennetz“, DB Netz AG, Stand 10/2019, unverändert ([FID move, DOI 10.57806/4i2fe29f](https://doi.org/10.57806/4i2fe29f)) | CC BY 4.0, DB Netz AG |
| `data/geometry.json` (Länge, Geschwindigkeit, Gleisanzahl, Linienführung) | abgeleitet aus „Geo-Streckennetz“, DB Netz AG, Stand 10/2019 ([FID move, DOI 10.57806/4i2fe29f](https://doi.org/10.57806/4i2fe29f)) | CC BY 4.0, DB Netz AG |
| `data/routes.json` (welche Bahnhöfe verbunden sind) | abgeleitet aus GTFS-Feeds und Geo-Streckennetz | CC BY 4.0 |
| `data/scenarios.json` | selbst definiert | – |
| `assets/vendor/leaflet/` | Leaflet 1.9.4 | BSD-2-Clause |

`npm run build:data` erzeugt `germany.json` und die Leaflet-Kopie neu, `npm run build:network` Bahnhöfe, Abschnitte und Fahrplan (siehe [Netz und Fahrplan aus den Daten](#netz-und-fahrplan-aus-den-daten)). Das Skript liest die Rohdaten aus `data/raw/` (Geo-Streckennetz: unveränderte Dateien `strecken_polyline.shp/.shx/.dbf/.prj`) und gibt Kennzahlen zur Prüfung aus (Halte ohne Gleis, geteilte Fahrten, Haltepaare mit Planzeit unter Modellfahrzeit).

Der aktuellere Datensatz StreckeDB (DB InfraGO, über das BKG) ist nicht verwendbar: Die Nutzungsbedingungen erlauben die Nutzung nur Bundesbehörden und verbieten die Weitergabe.

## Struktur

```text
index.html
css/main.css, css/map.css
js/app.js          Oberfläche, Taktung, Eingaben
js/map.js          Leaflet-Darstellung, Trefferprüfung bei Klicks
js/network.js      Graph aus Bahnhöfen und Abschnitten, Geschwindigkeitsprofil, Position auf der Linie
js/trains.js       Zugtypen, Fahrten aus dem Fahrplan, Zugerzeugung je Tag, Umläufe, Anschlüsse
js/simulation.js   Simulationskern (ohne DOM, läuft in Node)
js/infrastructure.js  Konfiguration → Netz und Fahrten, Szenarioregeln
js/routing.js      schnellster Weg im Netzgraphen (Umleitungen)
js/compare.js      Mehrfachläufe und Zusammenfassung für den Szenarienvergleich
js/compare-worker.js  Web Worker für den Vergleich
js/incidents.js    Störungstypen und Wirkungen
js/metrics.js      Kennzahlen, Zustandsfarben, Hervorhebung einer Störung, Erholungszeit
js/rng.js          deterministischer Zufallsgenerator
data/              stations, routes, geometry, timetable, germany, scenarios
data/raw/          Rohdaten Geo-Streckennetz und GTFS (Zip)
tools/             Datenaufbereitung; build-network.mjs: Netz und Fahrplan aus GTFS und Geo-Streckennetz
test/              node:test (helpers.mjs: Hilfen für Testnetze)
```

## Tests

```sh
npm test
```
