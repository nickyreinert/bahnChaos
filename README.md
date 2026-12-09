# BAHNCHAOS

Interaktive Simulation des deutschen Fernverkehrs- und RE-Netzes im Browser, mit dem echten Fahrplan eines Werktags. Man beobachtet den Betrieb, löst Störungen aus, verfolgt ihre Ausbreitung über Züge, Umläufe und Anschlüsse und vergleicht dieselben Störungen in verschieden stark ausgedünnten Netzen.

## Starten

Die Seite lädt JSON per `fetch` und braucht daher einen lokalen Webserver (`file://` geht nicht):

```sh
python3 -m http.server 8000
# http://localhost:8000
```

Keine Build-Schritte, keine externen Server zur Laufzeit. Leaflet und html2canvas liegen in `assets/vendor/`.

### GitHub Pages

`.github/workflows/pages.yml` führt bei jedem Push auf den Standard-Branch die Tests aus und veröffentlicht `index.html`, `css/`, `js/`, `assets/` und `data/*.json`. Einmalig nötig: *Settings → Pages → Build and deployment → Source: GitHub Actions*.

## Bedienung

Beim ersten Aufruf erklärt ein Einstiegsfenster die Idee (Zahlen darin: Notarzteinsatz Hannover – Göttingen, Szenario „heute“, Seeds 1–10, siehe Beobachtungen B; „Kiel oder Flensburg“: Bahnhöfe mit Ankünften ≥ 6 min aus dieser Störung in 7 von 10 Läufen über 260 km entfernt). Danach merkt sich der Browser, dass es gezeigt wurde.

Die URL enthält den Zustand und wird bei jeder Änderung nachgeführt: `seed`, `rate`, `speed`, `base` (vordefiniertes Szenario, dem die Netzkonfiguration am nächsten ist), `config` (Abweichungen davon, Listen als hinzugefügt/entfernt) und `manual` (manuelle Störungen mit Zeitpunkt); `config` und `manual` als JSON in base64url. Ein Link hat Vorrang vor den im Browser gespeicherten Einstellungen. Nicht enthalten: die Simulationszeit (ein Link beginnt Tag 1, 05:00, weil das Nachrechnen bis Tag N rund 8–10 s je Tag dauert) und Ratenänderungen während des Laufs (der Link startet mit der zuletzt gewählten Rate).

Aufbau: Kopfzeile mit Uhr, Zeitsteuerung und Hauptkennzahlen (immer sichtbar), Karte, Seitenleiste. Die Seitenleiste hat oben vier Reiter (Störung, Netz, Vergleich, Info) und darunter dauerhaft das **Lagebild**; beide Bereiche scrollen getrennt. Ein Klick auf den aktiven Reiter klappt ihn ein, dann hat das Lagebild die ganze Höhe. Auf schmalen Bildschirmen (≤ 800 px) bleibt die Kopfzeile oben fixiert, darunter folgen Karte, Reiter und Lagebild.

- **Zeit**: Pause, Tempo (1 Simulationsminute bis 24 Stunden pro Sekunde) und Zeitleiste. Rechts daneben: Link teilen (Teilen-Menü des Geräts, sonst Zwischenablage) und ganze Seite als PNG herunterladen (mit Leiste „bahnchaos.nickyreinert.de“, Tag, Uhrzeit, Störungsrate). Bereiche, die sonst einzeln scrollen, sind im Bild ganz ausgeklappt, die Karte behält ihre Höhe; html2canvas wird erst beim ersten Bild geladen, Schieberegler erscheinen im Bild als Balken. Je Bild rechnet die Simulation höchstens 50 ms; schafft der Rechner das eingestellte Tempo nicht, läuft sie langsamer und die Uhr zeigt das erreichte Tempo (reine Rechenzeit in Node, Szenario „heute“, 8 Störungen/h: 8–10 s je Simulationstag, also rund 2,5–3 h/s; im Browser kommt das Zeichnen hinzu). Die Zeitleiste ist nur in Pause bedienbar und steht in der Mitte (= jetzt); Ziehen spult bis zu 8 h zurück oder vor, „Weiter“ spielt ab der gewählten Stelle. Vorwärts wird beim Ziehen gerechnet. Rückwärts zeigt die Karte beim Ziehen aufgezeichnete Bilder (alle 5 Simulationsminuten, ohne Hervorhebung einer Störung; die Störungsliste im Lagebild bleibt beim Stand vor dem Ziehen); beim Loslassen wird die Simulation mit gleichem Seed und gleichen manuellen Störungen neu aufgebaut und bis zur Zielzeit gerechnet (Tag 1: unter 1 s bis wenige Sekunden, spätere Tage länger). Der Ablauf ist deterministisch, Bild und neu gerechneter Stand sind identisch. Aufzeichnungen verfallen bei Änderung von Netz, Rate, Seed oder manuellen Störungen; ohne Aufzeichnung ändert sich beim Ziehen zurück nur die Uhrzeit.
- **Störung**: Typ und Ort wählen, „Auslösen“. Ort ist ein Bahnhof aus der Liste oder „zufällig“. An einem Bahnhof wirken Streckenereignisse auf alle angrenzenden Abschnitte, die Weichenstörung sperrt einen zufälligen angrenzenden Abschnitt, Unwetter wirkt im Radius 80 km, Stellwerksausfall im Radius 15 km, Zugereignisse treffen einen Zug am Bahnhof oder auf einem angrenzenden Abschnitt. Wirkung der einzelnen Arten: siehe [Störungsarten](#störungsarten). Dazu Rate der Zufallsstörungen (0–50 pro Stunde, gilt ab Loslassen des Reglers und ab dem aktuellen Zeitpunkt; löscht den bisherigen Verlauf, davor eine Warnung, die sich abschalten lässt; darunter als Kacheln: Störungen am Tag, planmäßige Zugfahrten je Störung, Streckenkilometer je Störung, DB-Mittel 8 pro Stunde), Seed und Neustart.
- **Klick in die Karte**: Popup für das, was im Umkreis von 15 px liegt: Zug (Linie, Ziel, nächster Halt, Verspätung und deren Ursachen), Bahnhof, sonst Streckenabschnitt, sonst der Ort. Darunter eine Auswahl der dort möglichen Störungen: Zugausfall und verspäteter Zug für den getroffenen Zug, Weichenstörung für einen Abschnitt am Bahnhof, Streckenereignisse für alle Abschnitte am Bahnhof bzw. für den getroffenen Abschnitt, Unwetter und Stellwerksausfall um den Bahnhof bzw. um den Klickpunkt. „Störung auslösen“ löst sie aus und wählt sie im Lagebild; die Karte zeigt ab dann ihre Ausbreitung (siehe Lagebild). Reicht der Platz über dem Klickpunkt nicht oder daneben (Smartphone, Klick nahe am oberen oder seitlichen Rand), erscheint der Inhalt als Leiste am unteren Kartenrand. Ein Klick außerhalb von Popup oder Leiste schließt sie, ohne ein neues Popup zu öffnen; Verschieben der Karte schließt nicht.
- **Netz**: Szenario oder eigene Einstellung (siehe [Infrastruktur und Szenarien](#infrastruktur-und-szenarien)); „Netz auf der Karte bearbeiten“: Bahnhof anklicken schaltet den Halt um, Strecke anklicken legt sie still bzw. reaktiviert sie. Unter „Linien“ je Linie: an/aus und Fahrplan (Fahrplandaten, Ausdünnung auf 75/50/25 % oder Takt 15/30/60/120 min). Die Zeile oben nennt Streckennetz, Halte, Linien, Fahrten und Fahrzeuge (Umläufe eines Tages). Eigene Konfigurationen lassen sich speichern.
- **Vergleich**: zwei Szenarien über 1–30 Seeds je einen Tag (05:00–24:00), wahlweise mit den manuellen Störungen der Sitzung. Ausgabe je Kennzahl als Spanne (Punkt = Mittelwert, Linie = min–max über die Seeds) und als Tabelle, Berechnung im Web Worker.
- **Parameterkurve** (im Reiter Vergleich): ein Parameter der aktuellen Konfiguration in fünf Stufen (Verbindungen, Fahrzeitreserve, Wendepuffer, Mindestzugfolgezeit, Streckengeschwindigkeit, Wartezeit für Anschlüsse), je Stufe 1–10 Seeds. Diagramme für Pünktlichkeit, Ø Ankunftsverspätung, Anteil Folgeverspätung, Anteil verpasster Anschlüsse und Erholungszeit: Linie = Mittelwert, Band = min–max. Rechenzeit ca. 4 s je Stufe und Seed.
- **Verlauf** (im Lagebild, einklappbar): seit Beginn der Aufzeichnung (Tag 1, 05:00; neu ab dem Zeitpunkt, an dem Rate, Seed, Netz oder manuelle Störungen geändert werden), über beliebig viele Tage je 5 Simulationsminuten Pünktlichkeit an Halten der letzten 60 min und der letzten 24 h (der Tageswert zeigt, ob sich die Lage einpendelt), Ø aktuelle Verspätung der Züge im Netz, Störungen (aktiv / wirken nach) und betroffene Streckenkilometer (gesperrt / eingeschränkt: langsamer, längere Zugfolge oder eingleisig). Pünktlichkeit umschaltbar: rollierend (letzte 60 min und 24 h) oder gesamt (alle Ankünfte seit Tag 1, wie die Kachel „Pünktlichkeit gesamt“). Auflösung wählbar (5, 15, 30, 60 min) oder automatisch: bis 1 Tag 5 min, bis 2 Tage 15 min, bis 4 Tage 30 min, danach 60 min; Werte über Zeitfenster werden aus allen Messpunkten berechnet, nur das Zeichnen ist gröber. Je Größe ein eigenes Diagramm mit eigener Achse; Zeiger (Maus) zeigt die Werte und hält das Neuzeichnen an, die senkrechte Linie die angezeigte Zeit.
- **Lagebild**: Kennzahlen (Pünktlichkeit gesamt: alle Ankünfte seit Tag 1, 05:00; Zugausfälle mit Anzahl der vorzeitig beendeten; Einpendeln: Mittel und Spanne der Pünktlichkeit je Tag, 05:00 bis 05:00, ab Tag 2, nur vollständig aufgezeichnete Tage, mit Störungen je Zugfahrt) und, eingeklappt (Kopfzeile mit Anzahlen, Klick klappt auf), alle Störungen, getrennt nach *aktiv*, *wirkt nach* (vorbei, aber Züge tragen noch Verspätung daraus) und *erholt* (mit Erholungszeit). Je Störung: betroffene Züge, verursachte Verspätungsminuten, verpasste Anschlüsse, Umleitungen, Bahnhöfe mit Ankünften ≥ 6 min. **Klick auf eine Störung** färbt die Karte nach der Verspätung, die Züge und Bahnhöfe aus genau dieser Störung tragen; alles andere wird abgeblendet.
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
| Signalstörung | Abschnitt | offen, 60 % Geschwindigkeit, 4-fache Mindestzugfolgezeit | 30–120 min (60) | 3 | Gewicht: Quelle 8 (Bezugsgröße); Rest Annahme |
| Weichenstörung | Bahnhof | ein zufälliger angrenzender Abschnitt gesperrt (Fahrweg über die gestörte Weiche), der Bahnhof bleibt für die übrigen Richtungen offen | 20–90 min (42) | 6 | Gewicht: Quelle 8; Rest Annahme |
| Baustelle | Abschnitt | 50 % Geschwindigkeit | 120–480 min (240) | 1 | Annahme |
| Notarzteinsatz | Abschnitt | ein Gleis gesperrt: der ganze Abschnitt wird eingleisig befahren, Gegenzüge warten; ist der Abschnitt schon zu mindestens 50 % eingleisig, ist er ganz gesperrt | 45–180 min (90) | 0,7 | Dauer: Quellen 1–3; Gewicht: Quelle 1 |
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
8. Vegetationsbedingte Störungen: rund 2.000 (2013), 2.328 (2016), 3.629 (2017) im Jahr ([Bundestag 18/6938](https://dserver.bundestag.de/btd/18/069/1806938.pdf), [Bundestag 19/7364](https://dserver.bundestag.de/btd/19/073/1907364.pdf)); dagegen 2022 rund 17.300 Signal- und 34.000 Weichenstörungen ([GIGA](https://www.giga.de/news/armutszeugnis-fuer-die-bahn-so-viele-zuege-fallen-wirklich-aus/)). Mit der Signalstörung als Bezug (Gewicht 3): Weiche 6, Baum 0,5, Notarzteinsatz (4.000 Sperrungen wegen Personen im Gleis, Quelle 1) 0,7.
9. Sturmtief Xavier (Oktober 2017): Fernverkehr im Norden eingestellt, Wiederaufnahme in Stufen über mehrere Tage ([web.de](https://web.de/magazine/reise/bahn-probleme-xavier-dauern-32566672), [leinetal24](https://www.leinetal24.de/niedersachsen/zugausfaelle-norddeutschland-nach-sturmtief-xavier-8747821.html)).
10. Orkantief Sabine (Februar 2020): Fernverkehr rund einen Tag eingestellt, im Süden wegen umgestürzter Bäume länger ([Business Traveller](https://www.businesstraveller.com/news/nach-orkantief-sabine-bahn-fernverkehr-laeuft-in-norddeutschland-wieder-an/), [Land Baden-Württemberg](https://www.baden-wuerttemberg.de/de/service/presse/pressemitteilung/pid/orkan-sabine-bilanz-fuer-den-schienennahverkehr)).
11. Stellwerk Stuttgart Hbf (Stromausfall): rund 2 h ([Stuttgarter Zeitung](https://www.stuttgarter-zeitung.de/lokales/stuttgart/hauptbahnhof-stuttgart-stromausfall-legt-stellwerk-lahm-bahnverkehr-laeuft-wieder-an-79249482.html)).
12. Stellwerk Heidelberg: fast 4 h ([Stuttgarter Zeitung](https://www.stuttgarter-zeitung.de/lokales/baden-wuerttemberg/kaputtes-stellwerk-in-heidelberg-strompanne-bei-der-bahn-mit-massiven-folgen-79054253.html)).
13. Signalstörungen S-Bahn Berlin: rund 12 h ([Tagesspiegel](https://www.tagesspiegel.de/berlin/massenhaft-signalstorungen-das-steckt-hinter-dem-chaos-bei-der-berliner-s-bahn-13466353.html)).

Die Wirkung der Weichenstörung (ein Abschnitt) ist eine Annahme: Das Netzmodell kennt keine Gleispläne, reale Weichenstörungen sperren je nach Lage einzelne Fahrwege bis zu ganzen Bahnhofsköpfen. Eine Dauer der Signal- und Weichenstörungen ließ sich nicht belegen; zum Vergleich: im niederländischen Netz dauern infrastrukturbedingte Störungen im Mittel 1,8 h (Jespersen-Groth et al. 2009, zitiert in [Bologna, TRB 2023](https://cris.unibo.it/bitstream/11585/956062/2/TRB_2023_postprint.pdf)).

**Rate der Zufallsstörungen** (Voreinstellung 8 pro Stunde, `DEFAULT_RATE`): Die vier belegten Arten ergeben im DB-Netz rund 58.900 Störungen im Jahr (Quellen 1 und 8). Das DB-Netz ist 33.389 km lang ([DB InfraGO, Geschäftsbericht 2025](https://ir.deutschebahn.com/fileadmin/Deutsch/2026/Toechter_2025/DB25_InfraGO_web.pdf)), das Modellnetz 21.591 km; nach Länge umgerechnet sind das 4,35 Störungen pro Stunde. Diese vier Arten haben zusammen Gewicht 10,2 von 18,2, hochgerechnet auf alle Arten 7,8 pro Stunde, gerundet auf die Schrittweite des Reglers 8. Vorbehalte: Die Zählungen enthalten auch kurze Störungen ohne Sperrung, die im Modell mindestens 20 min sperren (Überschätzung); Bahnübergangsstörungen (32.000 im Jahr 2022) und geplante Baustellen (28.000 im Jahr 2026, [Deutsche Bahn, Newsblog 22.10.2026](https://www.deutschebahn.com/de/presse/newsblog-12829716)) fehlen (Unterschätzung); die Umrechnung nach Kilometern unterstellt gleiche Störungsdichte im Haupt- und Nebennetz. Gespeicherte Einstellungen behalten ihre Rate.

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
| Disposition (`DISPATCH_WAIT`) | wartet ein Zug 60 min an einem Bahnhof vor einem gesperrten Abschnitt ohne Umweg, endet er dort (am ersten Bahnhof: fällt ganz aus); die Folgefahrt seines Fahrzeugs fährt mit Ersatzfahrzeug. Eine feste Grenze der DB ist nicht veröffentlicht; Vergleich der Ausfallquote siehe Beobachtungen A | `js/simulation.js` |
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

**A: Szenarien mit 8 Zufallsstörungen pro Stunde** (Voreinstellung, `runScenario`)

| Szenario | Fahrten | Pünktlichkeit an Halten | Anteil Folgeverspätung | verpasste Anschlüsse | Umleitungen | Ø Erholung (min, Untergrenze) |
| --- | --- | --- | --- | --- | --- | --- |
| heute | 7408 | 94,5 % (83,6–97,5) | 49,6 % (40,1–68,9) | 7,5 % (2,3–23,7) | 515 (97–1606) | 73 (49–117) |
| minus20 | 5746 | 94,9 % (84,7–97,5) | 41,7 % (29,8–60,9) | 7,2 % (1,7–23,8) | 424 (80–1340) | 59 (45–97) |
| minus40 | 4584 | 95,2 % (86,2–97,5) | 35,8 % (23,6–56,8) | 6,8 % (1,7–21,6) | 347 (65–1083) | 57 (37–86) |
| minus60 | 3365 | 95,7 % (87,0–98,6) | 27,3 % (18,6–46,9) | 6,4 % (1,2–20,6) | 264 (50–836) | 46 (27–69) |
| achsen | 7118 | 96,0 % (91,8–98,4) | 48,6 % (36,3–71,3) | 6,0 % (1,7–16,3) | 172 (11–379) | 74 (50–99) |
| maximal | 3319 | 96,2 % (93,3–98,5) | 26,2 % (14,1–51,4) | 6,3 % (1,5–17,4) | 91 (7–194) | 48 (27–77) |

Die Streuung zwischen Seeds ist bei allen Kennzahlen größer als der Unterschied zwischen den Szenarien. Der Anteil der Folgeverspätung sinkt deutlich mit der Zahl der Fahrten (heute 50 %, minus60 27 %), die Erholungszeit ebenfalls (heute 73, minus60 46 min). „achsen“ zählt mehr Fahrten als „minus20“, weil an aufgelassenen Abschnitten geteilte RE-Fahrten als mehrere Fahrten zählen. Umleitungen in „heute“, Seeds 1–10, nach Art: 4.431 aus 39 Unwettern, 584 aus 39 Baumschäden, 105 aus 484 Weichenstörungen, 25 aus 37 Stellwerksausfällen, 3 aus 54 Notarzteinsätzen; die Spanne hängt vor allem daran, ob und wo ein Unwetter fällt.

Ausfälle (Disposition, siehe Modellannahmen): „heute“, Seeds 1–5, 05:00–24:00: 8,0 % der gestarteten Züge fallen ganz oder teilweise aus (1,5–16,4 %), überwiegend als vorzeitig beendete Fahrt. Zum Vergleich: Im Fernverkehr der DB wurden 2024 4 % der Fahrten gestrichen, im Regionalverkehr 5 %, Streiks eingerechnet; ob Teilausfälle mitzählen, ist nicht angegeben ([ZDFheute, Antwort des Bundesverkehrsministeriums](https://www.zdfheute.de/wirtschaft/unternehmen/deutsche-bahn-mehr-ausfaelle-regional-fernverkehr-100.html)).

Zum Vergleich mit der Wirklichkeit: Die DB meldet für 2025 im Fernverkehr 60,1 % pünktliche Züge (Vorjahr 62,5 %, [DB Bilanz 2025](https://www.deutschebahn.com/resource/blob/13792052/bdef59b876537ee9fb47f0e2c59f9270/DB-Presseinformation-Bilanz-2025-data.pdf)), im Regionalverkehr 88,7 % ([DB Newsblog 4.1.2026](https://www.deutschebahn.com/de/presse/newsblog-12829716)), jeweils unter 6 min. Die Werte sind nicht direkt vergleichbar (das Modell zählt alle Halte von Fern- und RE-Zügen zusammen, ausgefallene Halte zählen nicht), aber das Modell ist erkennbar zu pünktlich. Es fehlen geplante Baustellen, Bahnübergangsstörungen, Fahrzeugstörungen und Verspätungen beim Ein- und Aussteigen, und Engpässe in Knoten sind nur als Mindestzugfolgezeit abgebildet.

**B: Eine einzelne Störung um 08:00, ohne Zufallsstörungen.** Gezählt ist nur, was der Störung selbst zugeschrieben wird.

Notarzteinsatz Hannover Hbf – Göttingen (Abschnitt `HG|HH`, zweigleisig, also eingleisiger Betrieb), 54–176 min je Seed:

| Szenario | betroffene Züge | zugeschriebene Verspätung (min) | verpasste Anschlüsse | Erholung (min) |
| --- | --- | --- | --- | --- |
| heute | 41 (4–120) | 416 (32–1287) | 36 (1–115) | 188 (0–508) |
| minus40 | 8 (4–15) | 80 (31–137) | 3 (1–7) | 44 (0–95) |
| achsen | 32 (4–94) | 390 (32–1210) | 26 (1–87) | 188 (0–508) |

Weichenstörung Göttingen (ein zufälliger der 5 angrenzenden Abschnitte gesperrt, je Seed zufällig), 24–88 min je Seed, mit und ohne Umleitung:

| Szenario | Umleitung | betroffene Züge | zugeschriebene Verspätung (min) | verpasste Anschlüsse | Umleitungen | Erholung (min) |
| --- | --- | --- | --- | --- | --- | --- |
| heute | ja | 5 (0–13) | 38 (0–92) | 2 (0–10) | 1,1 (0–5) | 49 (0–106) |
| heute | nein | 12 (2–53) | 120 (26–495) | 9 (0–49) | 0 | 89 (0–198) |
| minus40 | ja | 2 (0–5) | 20 (0–49) | 1 (0–3) | 0,8 (0–4) | 27 (0–98) |
| minus40 | nein | 6 (0–26) | 68 (0–291) | 3 (0–18) | 0 | 51 (0–168) |
| achsen | ja | 8 (0–40) | 86 (0–457) | 6 (0–31) | 0,1 (0–1) | 54 (0–182) |
| achsen | nein | 8 (0–40) | 92 (0–457) | 6 (0–31) | 0 | 55 (0–182) |

Der eingleisige Betrieb wirkt stark nichtlinear: Bei 40 % weniger Fahrten sinkt die zugeschriebene Verspätung auf ein Fünftel, weil weniger Gegenzüge um das eine Gleis konkurrieren. Bei der Weichenstörung hängt die Wirkung stark davon ab, welcher Abschnitt gesperrt ist (0–495 min); mit Umleitung sinkt sie in „heute“ auf rund ein Drittel. In „achsen“ bringt die Umleitung kaum etwas (Ursache nicht untersucht). Um einen Bahnhof, an dem alle Abschnitte gesperrt sind (Stellwerksausfall), leitet das Modell nicht um: Es sucht Umwege nur zwischen zwei aufeinanderfolgenden Knoten einer Fahrt, und der Bahnhof ist selbst ein Knoten, auch für Züge, die dort nur durchfahren.

Erholungszeiten von Stunden nach einer Störung von höchstens drei Stunden entstehen aus den Fahrzeugumläufen: Ein Fahrzeug mit Verspätung gibt sie über jede Wende weiter, bis die Wendezeitreserven sie aufgezehrt haben. Von den Dispositionsmaßnahmen, mit denen der reale Betrieb Umläufe wieder in den Plan bringt, kennt das Modell nur eine: Züge, die lange vor einer Sperrung warten, enden vorzeitig (siehe Modellannahmen). Verspätete Fahrzeuge werden nicht getauscht, Fahrten nicht vorzeitig gewendet. Absolute Erholungszeiten sind deshalb zu lang. Wendepuffer (`turnBuffer`) unterbricht die Weitergabe an Wenden mit weniger Puffer, auf Kosten zusätzlicher Fahrzeuge (Wirkung nicht gemessen).

### Mehrere Tage

Szenario „heute“, Seed 1, Pünktlichkeit an Halten je Tag (05:00 bis 05:00):

| Zufallsstörungen | Tag 1 | Tag 2 | Tag 3 | Tag 4 | Rechenzeit je Tag (Node) |
| --- | --- | --- | --- | --- | --- |
| 8 pro Stunde | 94,0 % | 90,7 % | 88,3 % | 89,5 % | 8–10 s |
| 50 pro Stunde | 81,4 % | 72,8 % | 74,1 % | 72,6 % | 10–12 s |

Die Lage pendelt sich nach etwa einem Tag ein. Tag 1 ist besser, weil der Tag ohne Vorbelastung beginnt: Züge und lange Sperrungen (Unwetter bis 32 h, Baum bis 24 h) reichen in den nächsten Tag. Um 05:00 sind bei 8 Störungen pro Stunde rund 330–350 Züge unterwegs (ohne Störungen 285). Ohne die Disposition (vorzeitiges Ende nach 60 min Warten vor einer Sperrung) waren es 1.179, davon 809 mit mehr als 6 h Verspätung, und die Pünktlichkeit fiel ab Tag 2 auf rund 67 %. Zurückspulen baut die Simulation ab Tag 1 neu auf und dauert an späteren Tagen entsprechend länger (je Tag die Rechenzeit oben).

Über 10 Tage (Szenario „heute“, Tag 2 bis 10; Werte je Tag / aktive Züge um 05:00 zwischen 292 und 399) gibt es keinen festen Wert, sondern ein Niveau mit Streuung ohne erkennbaren Trend:

| Zufallsstörungen | Seed | Tag 2–10 | Ø Tag 2–10 |
| --- | --- | --- | --- |
| 8 pro Stunde | 1 | 90,7 · 88,3 · 89,5 · 94,3 · 88,4 · 85,6 · 87,6 · 81,6 · 83,2 | 87,7 % |
| 8 pro Stunde | 2 | 84,6 · 81,6 · 88,7 · 88,6 · 93,8 · 91,8 · 85,1 · 85,5 · 92,3 | 88,0 % |
| 8 pro Stunde | 3 | 86,3 · 78,5 · 82,2 · 75,6 · 86,7 · 90,5 · 90,6 · 83,4 · 80,7 | 83,8 % |
| 20 pro Stunde | 1 | 83,0 · 73,7 · 80,9 · 75,6 · 72,0 · 73,8 · 82,8 · 80,7 · 78,2 | 77,9 % |

Einzelne Tage weichen um bis zu rund 8 Prozentpunkte vom Mittel ab (große Unwetter oder Stellwerksausfälle). Die Kachel „Einpendeln“ im Lagebild zeigt deshalb Mittel und Spanne der Tageswerte ab Tag 2, kein Ja/Nein.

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
| `assets/vendor/html2canvas/` | html2canvas 1.4.1 (npm), unverändert | MIT |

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
