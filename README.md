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

- **Zeit**: Pause, Tempo (1 Simulationsminute bis 4 Stunden pro Sekunde) und Zeitleiste. Die Zeitleiste ist nur in Pause bedienbar und steht in der Mitte (= jetzt); Ziehen spult bis zu 8 h zurück oder vor, „Weiter“ spielt ab der gewählten Stelle. Vorwärts wird beim Ziehen gerechnet. Rückwärts zeigt die Karte beim Ziehen aufgezeichnete Bilder (alle 5 Simulationsminuten, ohne Hervorhebung einer Störung; die Störungsliste im Lagebild bleibt beim Stand vor dem Ziehen); beim Loslassen wird die Simulation mit gleichem Seed und gleichen manuellen Störungen neu aufgebaut und bis zur Zielzeit gerechnet (Tag 1: unter 1 s bis wenige Sekunden, spätere Tage länger). Der Ablauf ist deterministisch, Bild und neu gerechneter Stand sind identisch. Aufzeichnungen verfallen bei Änderung von Netz, Rate, Seed oder manuellen Störungen; ohne Aufzeichnung ändert sich beim Ziehen zurück nur die Uhrzeit.
- **Störung**: Typ und Ort wählen, „Auslösen“. Ort ist ein Bahnhof aus der Liste oder „zufällig“. An einem Bahnhof wirken Streckenereignisse auf alle angrenzenden Abschnitte, die Weichenstörung sperrt den Bahnhof (alle angrenzenden Abschnitte), Unwetter wirkt im Radius 80 km, Stellwerksausfall im Radius 15 km, Zugereignisse treffen einen Zug am Bahnhof oder auf einem angrenzenden Abschnitt. Wirkung der einzelnen Arten: siehe [Störungsarten](#störungsarten). Dazu Rate der Zufallsstörungen, Seed und Neustart.
- **Klick in die Karte**: Popup für das, was im Umkreis von 15 px liegt: Zug (Linie, Ziel, nächster Halt, Verspätung und deren Ursachen), Bahnhof, sonst Streckenabschnitt, sonst der Ort. Darunter eine Auswahl der dort möglichen Störungen: Zugausfall und verspäteter Zug für den getroffenen Zug, Weichenstörung für den Bahnhof, Streckenereignisse für alle Abschnitte am Bahnhof bzw. für den getroffenen Abschnitt, Unwetter und Stellwerksausfall um den Bahnhof bzw. um den Klickpunkt. „Störung auslösen“ löst sie aus und wählt sie im Lagebild; die Karte zeigt ab dann ihre Ausbreitung (siehe Lagebild). Reicht der Platz über dem Klickpunkt nicht (Smartphone, Klick nahe am oberen Rand), erscheint der Inhalt als Leiste am unteren Kartenrand.
- **Netz**: Szenario oder eigene Einstellung (siehe [Infrastruktur und Szenarien](#infrastruktur-und-szenarien)); „Netz auf der Karte bearbeiten“: Bahnhof anklicken schaltet den Halt um, Strecke anklicken legt sie still bzw. reaktiviert sie. Unter „Linien“ je Linie: an/aus und Fahrplan (Fahrplandaten, Ausdünnung auf 75/50/25 % oder Takt 15/30/60/120 min). Die Zeile oben nennt Streckennetz, Halte, Linien, Fahrten und Fahrzeuge (Umläufe eines Tages). Eigene Konfigurationen lassen sich speichern.
- **Vergleich**: zwei Szenarien über 1–30 Seeds je einen Tag (05:00–24:00), wahlweise mit den manuellen Störungen der Sitzung. Ausgabe je Kennzahl als Spanne (Punkt = Mittelwert, Linie = min–max über die Seeds) und als Tabelle, Berechnung im Web Worker.
- **Parameterkurve** (im Reiter Vergleich): ein Parameter der aktuellen Konfiguration in fünf Stufen (Verbindungen, Fahrzeitreserve, Wendepuffer, Mindestzugfolgezeit, Streckengeschwindigkeit, Wartezeit für Anschlüsse), je Stufe 1–10 Seeds. Diagramme für Pünktlichkeit, Ø Ankunftsverspätung, Anteil Folgeverspätung, Anteil verpasster Anschlüsse und Erholungszeit: Linie = Mittelwert, Band = min–max. Rechenzeit ca. 4 s je Stufe und Seed.
- **Verlauf** (im Lagebild, einklappbar): seit 05:00 je 5 Simulationsminuten Pünktlichkeit an Halten der letzten 60 min, Ø aktuelle Verspätung der Züge im Netz, Störungen (aktiv / wirken nach) und betroffene Streckenkilometer (gesperrt / eingeschränkt: langsamer, längere Zugfolge oder eingleisig). Je Größe ein eigenes Diagramm mit eigener Achse; Zeiger zeigt die Werte, die senkrechte Linie die angezeigte Zeit.
- **Lagebild**: Kennzahlen und alle Störungen, getrennt nach *aktiv*, *wirkt nach* (vorbei, aber Züge tragen noch Verspätung daraus) und *erholt* (mit Erholungszeit). Je Störung: betroffene Züge, verursachte Verspätungsminuten, verpasste Anschlüsse, Umleitungen, Bahnhöfe mit Ankünften ≥ 6 min. **Klick auf eine Störung** färbt die Karte nach der Verspätung, die Züge und Bahnhöfe aus genau dieser Störung tragen; alles andere wird abgeblendet.
- Einstellungen und eigene Szenarien liegen im LocalStorage; manuelle Störungen gelten nur für die Sitzung.

## Was enthalten ist

- Echter Fahrplan eines Werktags (Mittwoch, 16.12.2026) aus den GTFS-Daten von gtfs.de/DELFI: Fernverkehr vollständig, aus dem Regionalverkehr alle RE-Linien. 7.810 Fahrten auf 289 Linien (47 ICE/ECE, 17 IC/EC/RJ/EN, 225 RE).
- 2.316 Bahnhöfe (alle Halte dieser Fahrten mit Gleis im Datensatz), 2.570 Streckenabschnitte, zusammen 21.591 km.
- Linienführung, Länge, Höchstgeschwindigkeit und Gleisanzahl jedes Abschnitts aus dem DB-Datensatz Geo-Streckennetz.
- Fahrzeugumläufe, Anschlüsse, eingleisige Engpässe, Umleitungen um gesperrte Abschnitte.
- Die sieben Störungstypen aus dem Konzept, Stellwerksausfall und Baum / Oberleitungsschaden, zufällig oder manuell.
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

### Störungsarten

Werte in `INCIDENT_TYPES` (`js/incidents.js`). Gewicht = relative Häufigkeit bei Zufallsstörungen. Die Dauer wird je Störung log-gleichverteilt zwischen min und max gezogen: viele kurze, wenige lange Störungen, Median = √(min · max). Die rechtsschiefe Form folgt der Literatur (Verspätungs- und Störungsdauern werden dort meist mit Lognormal-, Exponential- oder Weibull-Verteilungen angepasst, [Yang et al. 2019](https://link.springer.com/article/10.1007/s40534-019-0188-z)); die log-gleichverteilte Form selbst ist eine Vereinfachung.

| Art | Ziel | Wirkung | Dauer (Median) | Gewicht | Grundlage |
| --- | --- | --- | --- | --- | --- |
| Signalstörung | Abschnitt | offen, 60 % Geschwindigkeit, 4-fache Mindestzugfolgezeit | 30–120 min (60) | 3 | Annahme |
| Weichenstörung | Bahnhof | alle angrenzenden Abschnitte gesperrt | 20–90 min (42) | 3 | Annahme |
| Baustelle | Abschnitt | 50 % Geschwindigkeit | 120–480 min (240) | 1 | Annahme |
| Notarzteinsatz | Abschnitt | ein Gleis gesperrt: der ganze Abschnitt wird eingleisig befahren, Gegenzüge warten; ist der Abschnitt schon zu mindestens 50 % eingleisig, ist er ganz gesperrt | 45–180 min (90) | 2 | Dauer: Quellen 1–3; Gewicht Annahme |
| Baum / Oberleitungsschaden | Abschnitt | gesperrt | 2–24 h (6,9 h) | 0,5 | Dauer: Quellen 4–7; Gewicht: Quelle 8 |
| Unwetter | Umkreis 80 km | je Abschnitt 30 % Wahrscheinlichkeit gesperrt, sonst 50 % Geschwindigkeit. Gesperrte Abschnitte bleiben nach dem Unwetter noch für eine Räumung mit der Dauer von „Baum / Oberleitungsschaden“ gesperrt | 1–8 h (2,8 h), Sperrungen bis zu 32 h | 0,5 | Dauer: Quellen 4, 9, 10; Rest Annahme |
| Stellwerksausfall | Umkreis 15 km | alle Abschnitte gesperrt, die den Umkreis berühren | 1,5–12 h (4,2 h) | 0,5 | Dauer: Quellen 11–13; Radius und Gewicht Annahme |
| Zugausfall | Zug | Zug fällt aus, die Folgefahrt bekommt ein Ersatzfahrzeug | – | 2 | Annahme |
| Verspäteter Zug | Zug | Zug wird festgehalten | 10–30 min (17) | 4 | Annahme |

Quellen (Einzelfälle aus der Presse, keine Statistik über Dauern; die Bereiche sind daraus geschätzt):

1. Personen im Gleis: 2022 über 4.000 Streckensperrungen mit zusammen über 5.060 Stunden, also im Mittel rund 75 min ([Nordkurier](https://www.nordkurier.de/panorama/bahn-verspaetungen-durch-menschen-an-und-auf-gleisen-1678630)).
2. SBB: nach einem Personenunfall rollen Reisende nach rund 90 min wieder, die Strecke ist rund 3 h beeinträchtigt ([SBB](https://company.sbb.ch/de/bahnentwicklung/bahnbetrieb/bahnumfeld/personenunfall.html)).
3. Notarzteinsatz Bamberg – Forchheim: rund 2,5 h gesperrt ([inFranken](https://www.infranken.de/lk/bamberg/blaulicht/bambergforchheim-bahn-chaos-wegen-notarzteinsatz-sperrung-aufgehoben-art-6326426)).
4. Baum bei Regenstauf (Juli 2024): nach rund 3 h wieder frei ([inFranken](https://www.infranken.de/bayern/unwetter-starkregen-sturmboeen-baeume-oberpfalz-niederbayern-retter-regensburg-feuerwehr-art-5901610)).
5. Baum in der Oberleitung bei Schwelm: Fahrgäste über 4 h im ICE; Mönchengladbach – Aachen (Bäume, Oberleitungsschaden) mit noch unklarem Ende gesperrt ([web.de](https://web.de/magazine/panorama/unfaelle-ungluecke/fahrgaeste-sitzen-stunden-ice-fest-42574800)).
6. Baum auf Berlin – Hamburg (Juni 2025): mehrstündige Sperrung ([ZDFheute](https://www.zdfheute.de/panorama/bahn-unwetter-berlin-hamburg-sperrung-s-bahn-100.html)).
7. Bäume auf zwei Strecken bei Cottbus nach Unwetter am Freitag (September 2026): Räumung bis in den Samstag, ab Sonntag wieder planmäßig ([Volksstimme](https://www.volksstimme.de/panorama/bahnstrecken-bei-cottbus-wegen-unwetterschaden-gesperrt-4314263), [Volksstimme](https://www.volksstimme.de/panorama/bahnstrecken-bei-cottbus-nach-unwetter-wieder-frei-4314685)).
8. Vegetationsbedingte Störungen: rund 2.000 (2013), 2.328 (2016), 3.629 (2017) im Jahr ([Bundestag 18/6938](https://dserver.bundestag.de/btd/18/069/1806938.pdf), [Bundestag 19/7364](https://dserver.bundestag.de/btd/19/073/1907364.pdf)); dagegen 2022 rund 17.300 Signal- und 34.000 Weichenstörungen ([GIGA](https://www.giga.de/news/armutszeugnis-fuer-die-bahn-so-viele-zuege-fallen-wirklich-aus/)). Verhältnis zur Signalstörung rund 1 : 6, daher Gewicht 0,5 neben 3.
9. Sturmtief Xavier (Oktober 2017): Fernverkehr im Norden eingestellt, Wiederaufnahme in Stufen über mehrere Tage ([web.de](https://web.de/magazine/reise/bahn-probleme-xavier-dauern-32566672), [leinetal24](https://www.leinetal24.de/niedersachsen/zugausfaelle-norddeutschland-nach-sturmtief-xavier-8747821.html)).
10. Orkantief Sabine (Februar 2020): Fernverkehr rund einen Tag eingestellt, im Süden wegen umgestürzter Bäume länger ([Business Traveller](https://www.businesstraveller.com/news/nach-orkantief-sabine-bahn-fernverkehr-laeuft-in-norddeutschland-wieder-an/), [Land Baden-Württemberg](https://www.baden-wuerttemberg.de/de/service/presse/pressemitteilung/pid/orkan-sabine-bilanz-fuer-den-schienennahverkehr)).
11. Stellwerk Stuttgart Hbf (Stromausfall): rund 2 h ([Stuttgarter Zeitung](https://www.stuttgarter-zeitung.de/lokales/stuttgart/hauptbahnhof-stuttgart-stromausfall-legt-stellwerk-lahm-bahnverkehr-laeuft-wieder-an-79249482.html)).
12. Stellwerk Heidelberg: fast 4 h ([Stuttgarter Zeitung](https://www.stuttgarter-zeitung.de/lokales/baden-wuerttemberg/kaputtes-stellwerk-in-heidelberg-strompanne-bei-der-bahn-mit-massiven-folgen-79054253.html)).
13. Signalstörungen S-Bahn Berlin: rund 12 h ([Tagesspiegel](https://www.tagesspiegel.de/berlin/massenhaft-signalstorungen-das-steckt-hinter-dem-chaos-bei-der-berliner-s-bahn-13466353.html)).

Nicht übernommen: Nach den Häufigkeiten von 2022 wäre die Weichenstörung doppelt so häufig wie die Signalstörung (Gewicht 6 statt 3). Im Modell sperrt sie aber den ganzen Bahnhof; reale Weichenstörungen betreffen meist nur einzelne Fahrwege. Eine Dauer der Signal- und Weichenstörungen ließ sich nicht belegen; zum Vergleich: im niederländischen Netz dauern infrastrukturbedingte Störungen im Mittel 1,8 h (Jespersen-Groth et al. 2009, zitiert in [Bologna, TRB 2023](https://cris.unibo.it/bitstream/11585/956062/2/TRB_2023_postprint.pdf)).

Streckenereignisse an einem Bahnhof (Auswahl „Ort: Bahnhof“ oder Kartenklick auf einen Bahnhof) wirken auf alle angrenzenden Abschnitte. Beim eingleisigen Betrieb (Notarzteinsatz) fahren Züge, die bei Beginn schon auf dem Abschnitt sind, zu Ende; danach wird er richtungsweise freigegeben wie ein eingleisiger Engpass. Die Wartezeit davor zählt als Primärverspätung der Störung. Der Radius des Stellwerksausfalls ist geschätzt; reale Stellwerksbereiche sind unterschiedlich groß und folgen nicht einem Kreis.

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
| Umlauf | nicht in den Daten; gebildet: Fahrzeug geht an die früheste freie Fahrt derselben Linie ab dem Endbahnhof, frühestens nach Mindestwendezeit plus Wendepuffer (`turnBuffer`, Standard 0), höchstens 60 min nach Mindestwendezeit | `js/trains.js` |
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
| Taktfrequenz je Linie | `lineShare` | `{ Linie: Anteil }`, ersetzt `keepShare` für diese Linie |
| Takt je Linie | `lineInterval` | `{ Linie: Minuten }`: Die Linie fährt im festen Takt auf ihrer Hauptrelation (Start und Ziel mit den meisten Fahrten, bei Gleichstand die längste) in beiden Richtungen. Muster je Richtung ist die echte Fahrt mit dem häufigsten Laufweg, verschoben im Takt von der ersten bis zur letzten Abfahrt der Linie im Fahrplan. Andere Relationen der Linie entfallen. Ausdünnung gilt dann für diese Linie nicht |
| Fahrzeitreserve | `runReserve` | zusätzliche Reserve als Anteil der planmäßigen Fahrzeit zwischen zwei Knoten; Ankünfte und alle folgenden Planzeiten verschieben sich, Haltezeiten bleiben. Spätere Ankunft verkürzt die Wende, mehr Fahrten brauchen ein eigenes Fahrzeug |
| Wendezeit | `turnBuffer` | Minuten Puffer, die ein Umlauf über die Mindestwendezeit hinaus haben muss. Bei festem Fahrplan heißt mehr Wendezeit: Wenden mit weniger Puffer bekommen ein eigenes Fahrzeug, Verspätung wird dort nicht weitergegeben. Kosten: Fahrzeuge (Anzeige im Netz-Reiter; Referenz 2.593, mit 10 min Puffer 3.904) |
| Zugangebot | `disabledLines` | entfernte Linien |
| Reservekapazität | `headway` | Mindestzugfolgezeit |
| Umsteigeverbindungen | `connectionWait` | wie lange Züge auf verspätete Zubringer warten (0 = gar nicht) |
| Geschwindigkeit | `speedFactor` | Faktor auf alle Streckengeschwindigkeiten |
| Ausweichmöglichkeiten | `reroute` | Umleitung um gesperrte Abschnitte an/aus |

Szenarioregeln: `mainAxesOnly` legt alle Abschnitte still, die keine ICE-Fahrt befährt; RE-Fahrten zerfallen dabei in viele Teilstücke auf ICE-Abschnitten, die einzeln als Fahrten zählen. `stopCategoryMax` hält nur in Bahnhöfen bis zu dieser DB-Bahnhofskategorie (Halte ohne DB-Zuordnung: kein Halt).

Gleicher Seed bedeutet in jeder Konfiguration dieselbe Folge von Zufallsstörungen (Zeitpunkt, Typ, Ort); die Zielauswahl verbraucht unabhängig vom Netzzustand gleich viele Zufallszahlen. Manuelle Störungen haben eine eigene Zufallsquelle und werden mit Zeitpunkt und Ziel aufgezeichnet; sie ändern die Folge der Zufallsstörungen nicht. Damit lässt sich genau das Experiment aus dem Konzept machen: gleiche Störung, gleicher Zeitpunkt, gleiche Ausgangslage, unterschiedliche Netzdichte. Für eine einzelne Störung ohne Hintergrundrauschen die Zufallsrate auf 0 setzen.

Einschränkungen:

- Störungen, die einen stillgelegten Abschnitt treffen, bleiben wirkungslos. Die Störungsrate pro Stunde ist für alle Szenarien gleich, nicht pro Streckenkilometer oder Zug skaliert.
- Die Planzeiten bleiben bei Ausdünnung und Stilllegung unverändert (kein neuer Fahrplan). Ein Takt (`lineInterval`) erfindet Fahrten: Laufweg und Fahrzeiten stammen aus einer echten Fahrt, die Abfahrtszeiten nicht; Konflikte mit anderen Linien sind nicht abgestimmt.
- Fahrzeitreserve und Wendepuffer gelten für alle Linien gleich.
- Ein manuell angeklickter Zug existiert in einer anderen Konfiguration eventuell nicht; die Störung entfällt dort.

### Beobachtungen

Alle Werte: Seeds 1–10, 05:00–24:00, Mittelwert (min–max), Stand Fahrplandaten 16.12.2026. Sie beschreiben das Modell, nicht die Realität. Alle Werte enthalten die Konflikte ohne Störung (siehe oben: im Referenznetz rund 20.000 min Folgeverspätung pro Tag ohne jede Störung).

**A: Szenarien mit 2 Zufallsstörungen pro Stunde** (`runScenario`)

| Szenario | Fahrten | Pünktlichkeit an Halten | Anteil Folgeverspätung | verpasste Anschlüsse | Umleitungen | Ø Erholung (min, Untergrenze) |
| --- | --- | --- | --- | --- | --- | --- |
| heute | 7408 | 96,9 % (92,7–99,4) | 71,0 % (56,1–89,7) | 5,5 % (0,5–17,1) | 150,5 (0–591) | 80 (44–183) |
| minus20 | 5746 | 97,3 % (93,3–99,5) | 63,7 % (46,2–87,3) | 5,3 % (0,4–16,4) | 130,0 (2–484) | 78 (43–158) |
| minus40 | 4584 | 97,4 % (93,7–99,6) | 56,6 % (36,2–83,4) | 5,0 % (0,4–15,5) | 111,9 (2–415) | 79 (33–117) |
| minus60 | 3365 | 97,6 % (93,8–99,7) | 49,5 % (26,9–79,2) | 5,0 % (0,4–15,5) | 89,3 (1–329) | 66 (31–118) |
| achsen | 7118 | 96,9 % (93,3–99,4) | 72,6 % (54,3–91,6) | 5,3 % (0,3–15,2) | 80,9 (0–354) | 104 (50–201) |
| maximal | 3319 | 96,8 % (92,0–99,3) | 53,3 % (25,4–82,8) | 5,4 % (0,3–16,9) | 49,2 (0–208) | 68 (25–167) |

Die Streuung zwischen Seeds ist bei allen Kennzahlen größer als der Unterschied zwischen den Szenarien. Über die Mittelwerte sinkt der Anteil der Folgeverspätung mit der Zahl der Fahrten; die Erholungszeit nur schwach (heute 80, minus60 66 min), „achsen“ liegt mit 104 min darüber. „achsen“ zählt mehr Fahrten als „minus20“, weil an aufgelassenen Abschnitten geteilte RE-Fahrten als mehrere Fahrten zählen. Umleitungen kommen fast nur aus Unwettern und Baum / Oberleitungsschaden („heute“, Seeds 1–10: 1.398 aus 10 Unwettern, 106 aus 10 Baumschäden, 1 aus den übrigen 354 Störungen), weil deren Sperrungen viele Stunden dauern; die Spanne 0–591 hängt daran, ob und wo ein Unwetter fällt. Um einen gesperrten Bahnhof kann das Modell nicht umleiten (siehe B).

**B: Eine einzelne Störung um 08:00, ohne Zufallsstörungen.** Gezählt ist nur, was der Störung selbst zugeschrieben wird.

Notarzteinsatz Hannover Hbf – Göttingen (Abschnitt `HG|HH`, zweigleisig, also eingleisiger Betrieb), 54–176 min je Seed:

| Szenario | betroffene Züge | zugeschriebene Verspätung (min) | verpasste Anschlüsse | Erholung (min) |
| --- | --- | --- | --- | --- |
| heute | 41 (4–120) | 416 (32–1287) | 36 (1–115) | 188 (0–508) |
| minus40 | 8 (4–15) | 80 (31–137) | 3 (1–7) | 44 (0–95) |
| achsen | 32 (4–94) | 390 (32–1210) | 26 (1–87) | 188 (0–508) |

Weichenstörung Göttingen (Bahnhof gesperrt, 5 Abschnitte), 24–88 min je Seed:

| Szenario | betroffene Züge | zugeschriebene Verspätung (min) | verpasste Anschlüsse | Erholung (min) |
| --- | --- | --- | --- | --- |
| heute | 58 (12–123) | 578 (127–1406) | 49 (2–123) | 180 (113–263) |
| minus40 | 23 (6–47) | 316 (73–770) | 18 (1–44) | 160 (98–263) |
| achsen | 37 (7–77) | 366 (83–859) | 27 (2–67) | 167 (113–263) |

Der eingleisige Betrieb wirkt stark nichtlinear: Bei 40 % weniger Fahrten sinkt die zugeschriebene Verspätung auf ein Fünftel, weil weniger Gegenzüge um das eine Gleis konkurrieren. Bei der Weichenstörung sind die Werte mit und ohne Umleitung identisch (0 Umleitungen): Das Modell sucht Umwege nur zwischen zwei aufeinanderfolgenden Knoten einer Fahrt, und der gesperrte Bahnhof ist selbst ein Knoten, auch für Züge, die dort nur durchfahren. Real könnten durchfahrende Züge ihn je nach Netz umfahren.

Erholungszeiten von Stunden nach einer Störung von höchstens drei Stunden entstehen aus den Fahrzeugumläufen: Ein Fahrzeug mit Verspätung gibt sie über jede Wende weiter, bis die Wendezeitreserven sie aufgezehrt haben. Das Modell kennt keine Dispositionsmaßnahmen (Ersatzfahrzeug, vorzeitiges Wenden, Teilausfall), mit denen der reale Betrieb Umläufe wieder in den Plan bringt. Absolute Erholungszeiten sind deshalb zu lang. Wendepuffer (`turnBuffer`) unterbricht die Weitergabe an Wenden mit weniger Puffer, auf Kosten zusätzlicher Fahrzeuge (Wirkung nicht gemessen).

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
js/charts.js       SVG-Diagramme (Linie mit Band, Spannen) ohne Bibliothek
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
