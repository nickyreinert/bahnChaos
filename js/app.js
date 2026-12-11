// Verdrahtung: Daten laden, Simulation takten, Oberfläche aktualisieren.
import { Simulation, DT, liveDelay } from './simulation.js';
import { INCIDENT_TYPES, DEFAULT_RATE } from './incidents.js';
import { computeStatus, computeIncidentStatus, computeMetrics } from './metrics.js';
import { formatTime, DAY } from './trains.js';
import { createMap } from './map.js';
import { applyConfig, resolveScenario, describeConfig, DEFAULT_CONFIG } from './infrastructure.js';
import { COMPARE_METRICS } from './compare.js';
import { lineChart, rangeChart, legend, SERIES_COLORS } from './charts.js';

const SETTINGS_KEY = 'bahnchaos.settings';
const INTRO_KEY = 'bahnchaos.intro'; // gesetzt, sobald der Einstieg einmal geschlossen wurde
const RESET_WARNING_KEY = 'bahnchaos.noResetWarning'; // gesetzt: vor dem Löschen des Verlaufs nicht mehr fragen
const SHARE_DOMAIN = 'bahnchaos.nickyreinert.de'; // Verweis im heruntergeladenen Bild
const GIF_LIBRARY = '../assets/vendor/gifenc/gifenc.esm.js'; // erst bei der ersten Aufnahme geladen (rund 10 kB)
const GIF_WIDTH = 480; // Breite der GIF-Aufnahme in px
const GIF_COLORS = 32; // Farben je Bild; weniger Farben, kleinere Datei
const GIF_FRAME_MS = 100; // Anzeigedauer je Bild; 288 Bilder (24 h in 5-min-Schritten) = rund 29 s
const GIF_END_MS = 1500; // Pause am Ende, bevor die Schleife neu beginnt
const SHOT_LIBRARY = 'assets/vendor/html2canvas/html2canvas.min.js'; // erst beim ersten Bild geladen (rund 200 kB)
// Fahrplan je Linie: Fahrplandaten, Ausdünnung (Anteil der Fahrten) oder fester Takt (Minuten).
const LINE_PLANS = [
  ['plan', 'Fahrplan'], ['share:0.75', '75 %'], ['share:0.5', '50 %'], ['share:0.25', '25 %'],
  ['interval:15', 'Takt 15'], ['interval:30', 'Takt 30'], ['interval:60', 'Takt 60'], ['interval:120', 'Takt 120']
];
const SCENARIOS_KEY = 'bahnchaos.scenarios';
const START = 5 * 60; // Simulationsbeginn Tag 1, 05:00
const SCRUB_RANGE = 8 * 60; // Zeitleiste in Pause: so viele Minuten vor und zurück um die aktuelle Zeit
const FRAME_STEP = 5; // Abstand der aufgezeichneten Kartenbilder in Simulationsminuten
const STATUS_INTERVAL_MS = 500; // Farben, Kennzahlen und Lagebild seltener als Zugpositionen aktualisieren
const MAX_FRAME_S = 0.25; // verhindert Zeitsprünge nach inaktivem Tab
const FRAME_BUDGET_MS = 50; // Rechenzeit je Bild; was darüber hinausgeht, entfällt (Tempo dann durch den Rechner begrenzt)
const RECOVERED_SHOWN = 30; // erholte Störungen im Lagebild
const CURRENT = 'current'; // Vergleich: aktuelle Konfiguration
const CUSTOM = 'custom'; // Szenarioauswahl: von Hand verändert

async function loadJson(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
}

const $ = (id) => document.getElementById(id);
const fmt = (n, digits = 0) => n.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const pct = (x) => `${fmt(x * 100, 1)} %`;
const speedLabel = (minPerS) => (minPerS < 60 ? `${fmt(minPerS)} min/s` : `${fmt(minPerS / 60, 1)} h/s`);
const toggle = (list, item) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
// JSON ↔ base64url (Teil-Link).
const toParam = (value) => btoa(Array.from(new TextEncoder().encode(JSON.stringify(value)), (b) => String.fromCharCode(b)).join(''))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromParam = (text) => JSON.parse(new TextDecoder().decode(
  Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
));
// Konfiguration als Abweichung von einer anderen; Listen als { add, remove }, damit Links auch bei Szenarien
// mit Tausenden stillgelegten Abschnitten kurz bleiben.
function configDiff(from, to) {
  const diff = {};
  for (const [key, value] of Object.entries(to)) {
    if (JSON.stringify(value) === JSON.stringify(from[key])) continue;
    if (!Array.isArray(value)) {
      diff[key] = value;
      continue;
    }
    const before = new Set(from[key]);
    const after = new Set(value);
    diff[key] = { add: value.filter((x) => !before.has(x)), remove: from[key].filter((x) => !after.has(x)) };
  }
  return diff;
}
function applyConfigDiff(from, diff) {
  const config = { ...from };
  for (const [key, value] of Object.entries(diff)) {
    if (!Array.isArray(from[key])) {
      config[key] = value;
      continue;
    }
    const removed = new Set(value.remove);
    config[key] = [...from[key].filter((x) => !removed.has(x)), ...value.add];
  }
  return config;
}
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

async function main() {
  const [stations, routes, geometry, timetable, germany, presets] = await Promise.all(
    ['stations', 'routes', 'geometry', 'timetable', 'germany', 'scenarios'].map((name) => loadJson(`data/${name}.json`))
  );
  const baseLines = timetable.lines;
  const base = { stations, routes, geometry, lines: baseLines, trips: timetable.trips };
  const lineById = new Map(baseLines.map((l) => [l.id, l]));
  $('data-source').textContent = `Fahrplan: ${timetable.source}, Stichtag ${new Date(timetable.date).toLocaleDateString('de-DE')}. Strecken: DB Netz AG, Geo-Streckennetz 2019.`;

  const settings = {
    speed: 5, rate: DEFAULT_RATE, chartStep: 'auto', punctualityMode: 'rolling', seed: 1, scenario: presets[0].id, tab: 'incident', config: { ...DEFAULT_CONFIG },
    ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}')
  };
  settings.config = { ...DEFAULT_CONFIG, ...settings.config };
  // Teilbarer Zustand in der URL, Vorrang vor den gespeicherten Einstellungen: seed, rate, speed, base
  // (vordefiniertes Szenario, dem die Konfiguration am nächsten ist), config (Abweichungen davon), manual
  // (manuelle Störungen). Nicht enthalten: die Simulationszeit; ein geteilter Link beginnt Tag 1, 05:00.
  const presetConfigs = new Map(); // id → vollständige Konfiguration, erst bei Bedarf berechnet
  const presetConfig = (id) => {
    if (!presetConfigs.has(id)) presetConfigs.set(id, resolveScenario(presets.find((p) => p.id === id), base));
    return presetConfigs.get(id);
  };
  const query = new URLSearchParams(location.search);
  for (const key of ['seed', 'rate', 'speed']) if (query.has(key)) settings[key] = Number(query.get(key));
  if (query.has('base')) {
    const diff = query.has('config') ? fromParam(query.get('config')) : {};
    settings.config = applyConfigDiff(presetConfig(query.get('base')), diff);
    settings.scenario = Object.keys(diff).length ? CUSTOM : query.get('base');
  }
  let saved = JSON.parse(localStorage.getItem(SCENARIOS_KEY) ?? '[]'); // [{ id, name, config }]
  const save = () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    localStorage.setItem(SCENARIOS_KEY, JSON.stringify(saved));
    writeUrl();
  };
  function shareUrl() {
    const closest = presets
      .map((p) => ({ id: p.id, diff: configDiff(presetConfig(p.id), settings.config) }))
      .reduce((a, b) => (JSON.stringify(b.diff).length < JSON.stringify(a.diff).length ? b : a));
    const params = new URLSearchParams({ seed: settings.seed, rate: settings.rate, speed: settings.speed, base: closest.id });
    if (Object.keys(closest.diff).length) params.set('config', toParam(closest.diff));
    if (manualLog.length) params.set('manual', toParam(manualLog));
    return `${location.origin}${location.pathname}?${params}`;
  }
  function writeUrl() {
    history.replaceState(null, '', shareUrl());
  }

  let built = applyConfig(base, settings.config);
  const view = createMap($('map'), { germany, network: built.network });
  // Manuell ausgelöste Störungen dieser Sitzung [{ t, type, target }]. Sie werden bei jedem Neuaufbau
  // (Zurückspulen, Netzänderung) zur selben Zeit wieder ausgelöst und gehen in den Vergleich ein.
  let manualLog = query.has('manual') ? fromParam(query.get('manual')) : [];
  let stops = new Set();
  let sim;
  let running = true;
  let editMode = false;
  let selected = null; // im Lagebild gewählte Störung (id)
  let scrubbing = false;
  // Kartenbilder für das Zurückspulen ohne Neuberechnung: Zeit → { status, metrics, trains }, nur im Bereich
  // ±SCRUB_RANGE um die aktuelle Zeit. Gültig für Konfiguration, Seed, Rate und manuelle Störungen, unter denen
  // sie entstanden; bei Änderungen verworfen.
  const frames = new Map();
  // Verlauf für die Diagramme im Lagebild: je FRAME_STEP Minuten ein Messpunkt seit 05:00, lückenlos
  // (siehe sample). Gültig wie frames.
  let samples = [];
  let historyKey = '';
  let settledKey = '';
  let chartHover = false;
  let preview = null; // während des Ziehens an der Zeitleiste gezeigtes Kartenbild
  let dragFrom = null; // Simulationszeit beim Beginn des Ziehens
  let carry = 0;
  const pace = { wall: 0, sim: 0, speed: null }; // erreichtes Tempo in Simulationsminuten je Sekunde, je Sekunde gemessen
  let lastFrame = performance.now();
  let lastRefresh = 0;

  // Simulation mit aktueller Konfiguration neu aufbauen und bis until vorspulen.
  // Gleicher Seed und gleiche manuelle Störungen ergeben bis until denselben Ablauf.
  function rebuild(until) {
    const previous = selected && sim ? sim.incidents[selected - 1] : null;
    built = applyConfig(base, settings.config);
    const { network, trips } = built;
    stops = new Set(trips.flatMap((t) => t.nodes.filter((n) => n.stop).map((n) => n.station)));
    sim = new Simulation({ ...built, seed: settings.seed, randomIncidentsPerHour: settings.rate, manual: manualLog });
    samples = samples.filter((s) => s.t <= until);
    advance(until, until - SCRUB_RANGE);
    view.setNetwork(network);
    const same = previous && sim.incidents[selected - 1];
    if (!same || same.type !== previous.type || same.start !== previous.start) selected = null;
    carry = 0;
    renderInfrastructure();
    showRate();
    refresh();
  }

  function seek(to) {
    const target = Math.max(START, to);
    if (target >= sim.t) advance(target);
    else rebuild(target);
    refresh();
  }

  // Simulation bis to rechnen, dabei Messpunkte für den Verlauf und ab framesFrom Kartenbilder aufzeichnen.
  // deadline (performance.now()): spätestens dann aufhören, auch vor to.
  function advance(to, framesFrom = -Infinity, deadline = Infinity) {
    while (sim.t < to && performance.now() < deadline) {
      sim.step();
      if (sim.t % FRAME_STEP !== 0) continue;
      if (!samples.length || samples[samples.length - 1].t < sim.t) samples.push(sample());
      if (sim.t >= framesFrom && !frames.has(sim.t)) record();
    }
  }

  // Aufzeichnungen verwerfen (Konfiguration, Seed, Rate oder manuelle Störungen geändert).
  function invalidate() {
    frames.clear();
    samples = [];
    historyKey = ''; // gleiche Anzahl Messpunkte nach Neuaufbau heißt nicht gleiche Werte
    settledKey = '';
  }

  // Messpunkt: kumulierte Ankünfte (für die Pünktlichkeit eines Zeitfensters), Ø aktuelle Verspätung der Züge
  // im Netz, Störungen (aktiv / vorbei, aber noch Züge mit Verspätung daraus), gesperrte und eingeschränkte
  // Streckenkilometer (langsamer, längere Zugfolge oder eingleisig; ohne stillgelegte).
  function sample() {
    const { t, stats } = sim;
    let blockedKm = 0;
    let restrictedKm = 0;
    sim.edgeState.forEach((es, i) => {
      const edge = built.network.edges[i];
      if (edge.closed) return;
      if (es.blocked) blockedKm += edge.km;
      else if (es.speedFactor < 1 || es.headwayFactor > 1 || es.singleTrack) restrictedKm += edge.km;
    });
    const delays = sim.active.map((tr) => liveDelay(tr, t));
    return {
      t,
      arrivals: stats.arrivals,
      punctual: stats.punctualArrivals,
      avgDelay: delays.length ? delays.reduce((a, b) => a + b, 0) / delays.length : 0,
      active: sim.incidents.filter((i) => i.start <= t && i.end > t).length,
      recovering: sim.incidents.filter((i) => i.end <= t && (i.recoveredAt === null || i.recoveredAt > t)).length,
      blockedKm,
      restrictedKm
    };
  }

  // Diagramme im Lagebild; neu gezeichnet nur bei neuen Messpunkten oder anderer Markierung und nicht unter dem Zeiger.
  const PUNCTUALITY_WINDOW = 60;
  const PUNCTUALITY_DAY = DAY; // gleitender Tageswert: zeigt, ob sich die Lage über mehrere Tage einpendelt
  // Zeitliche Auflösung der Diagramme in Minuten; automatisch gröber, je länger der Verlauf (weniger zu zeichnen).
  const autoChartStep = (span) => (span <= DAY ? 5 : span <= 2 * DAY ? 15 : span <= 4 * DAY ? 30 : 60);
  // force: auch zeichnen, wenn der Zeiger über den Diagrammen ist (Änderung der Auflösung).
  function renderHistory(force = false) {
    const box = $('history');
    const marker = preview ? preview.t : sim.t;
    const key = `${samples.length}|${samples.length ? samples[samples.length - 1].t : 0}|${marker}|${settings.chartStep}|${settings.punctualityMode}`;
    if (!box.open || (!force && (key === historyKey || chartHover))) return;
    historyKey = key;
    const span = samples.length ? samples[samples.length - 1].t - samples[0].t : 0;
    // Aufzeichnung beginnt neu, wenn Rate, Seed, Netz oder manuelle Störungen geändert werden.
    $('history-since').textContent = samples.length ? `seit Tag ${Math.floor(samples[0].t / DAY) + 1}, ${formatTime(samples[0].t)}` : '';
    const resolution = settings.chartStep === 'auto' ? autoChartStep(span) : Number(settings.chartStep);
    // Nur bei Änderung schreiben: jede DOM-Änderung am Select lässt den nativen Picker (Android) neu aufgehen.
    const autoLabel = `automatisch (${autoChartStep(span)} min)`;
    if ($('chart-step').options[0].text !== autoLabel) $('chart-step').options[0].text = autoLabel;
    // Gezeichnete Messpunkte: jeder resolution-te Zeitpunkt und der letzte. Werte über Zeitfenster werden vorher
    // aus allen Messpunkten berechnet.
    const keep = samples.flatMap((s, i) => ((s.t - samples[0].t) % resolution === 0 || i === samples.length - 1 ? [i] : []));
    const pick = (values) => keep.map((i) => values[i]);
    const x = pick(samples.map((s) => s.t));
    const step = span > 3 * DAY ? DAY : span > 1.5 * DAY ? DAY / 2 : span > 16 * 60 ? 360 : span > 8 * 60 ? 240 : 120;
    const xTicks = [];
    for (let v = Math.ceil(START / step) * step; v <= (x[x.length - 1] ?? START); v += step) xTicks.push(v);
    const multiDay = (x[x.length - 1] ?? 0) >= DAY;
    const xFormat = multiDay ? (t) => `T${Math.floor(t / DAY) + 1} ${formatTime(t)}` : formatTime;
    const common = { x, xTicks, xFormat, marker };
    // Anteil pünktlicher Ankünfte der letzten window Minuten (am Anfang: seit Beginn).
    const punctualityOver = (window) => samples.map((s, i) => {
      const from = samples[Math.max(0, i - window / FRAME_STEP)];
      const n = s.arrivals - from.arrivals;
      return n ? (s.punctual - from.punctual) / n : NaN;
    });
    const last = samples[samples.length - 1];
    const now = (v, f) => (v === undefined || !Number.isFinite(v) ? '' : ` · jetzt ${f(v)}`);
    if (settings.punctualityMode === 'total') {
      // Gesamt: alle Ankünfte seit Tag 1, 05:00, wie die Kachel „Pünktlichkeit gesamt“.
      const total = pick(samples.map((s) => (s.arrivals ? s.punctual / s.arrivals : NaN)));
      lineChart($('chart-punctuality'), {
        ...common, title: `Pünktlichkeit an Halten seit Tag 1${now(total[total.length - 1], pct)}`,
        series: [{ name: 'seit Tag 1', color: SERIES_COLORS[0], values: total }],
        yFormat: (v) => `${fmt(v * 100)} %`, yMax: 1, zeroBase: false
      });
    } else {
      const punctuality = pick(punctualityOver(PUNCTUALITY_WINDOW));
      const punctualityDay = pick(punctualityOver(PUNCTUALITY_DAY));
      lineChart($('chart-punctuality'), {
        ...common,
        title: `Pünktlichkeit an Halten${Number.isFinite(punctuality[punctuality.length - 1])
          ? ` · jetzt ${pct(punctuality[punctuality.length - 1])} (60 min), ${pct(punctualityDay[punctualityDay.length - 1])} (24 h)` : ''}`,
        series: [
          { name: `letzte ${PUNCTUALITY_WINDOW} min`, color: SERIES_COLORS[0], values: punctuality },
          { name: 'letzte 24 h', color: SERIES_COLORS[1], values: punctualityDay }
        ],
        yFormat: (v) => `${fmt(v * 100)} %`, yMax: 1, zeroBase: false
      });
    }
    lineChart($('chart-delay'), {
      ...common, title: `Ø Verspätung der Züge im Netz${now(last?.avgDelay, (v) => `${fmt(v, 1)} min`)}`,
      series: [{ name: 'Ø Verspätung', color: SERIES_COLORS[0], values: pick(samples.map((s) => s.avgDelay)) }],
      yFormat: (v) => `${fmt(v, 1)}`
    });
    lineChart($('chart-incidents'), {
      ...common, title: 'Störungen (Anzahl)',
      series: [
        { name: 'aktiv', color: SERIES_COLORS[0], values: pick(samples.map((s) => s.active)) },
        { name: 'wirken nach', color: SERIES_COLORS[1], values: pick(samples.map((s) => s.recovering)) }
      ],
      yFormat: (v) => fmt(v)
    });
    lineChart($('chart-network'), {
      ...common, title: 'Strecke betroffen (km)',
      series: [
        { name: 'gesperrt', color: SERIES_COLORS[0], values: pick(samples.map((s) => s.blockedKm)) },
        { name: 'eingeschränkt', color: SERIES_COLORS[1], values: pick(samples.map((s) => s.restrictedKm)) }
      ],
      yFormat: (v) => fmt(v)
    });
  }

  // Einpendeln: Pünktlichkeit je Simulationstag (05:00 bis 05:00), ab Tag 2 (Tag 1 beginnt mit leerem Netz).
  // Gemessen über 10 Tage schwankt sie ohne Trend um ein Niveau (README), daher Mittel und Spanne statt eines Festwerts.
  // Nur Tage, die vollständig aufgezeichnet sind.
  function showSettled() {
    const lastIndex = samples.length - 1;
    const key = `${samples.length}|${lastIndex < 0 ? 0 : samples[lastIndex].t}|${settings.rate}`;
    if (key === settledKey) return;
    settledKey = key;
    const at = new Map(samples.map((s) => [s.t, s]));
    const days = [];
    for (let t = START + DAY; lastIndex >= 0 && t + DAY <= samples[lastIndex].t; t += DAY) {
      const from = at.get(t);
      const to = at.get(t + DAY);
      if (from && to) days.push((to.punctual - from.punctual) / (to.arrivals - from.arrivals));
    }
    const ratio = settings.rate ? ` · 1 Störung je ${fmt(built.trips.length / (settings.rate * 24))} Fahrten` : '';
    $('m-settled').textContent = days.length
      ? `Ø ${pct(days.reduce((a, b) => a + b, 0) / days.length)}${days.length > 1
        ? ` (${fmt(Math.min(...days) * 100, 1)}–${fmt(Math.max(...days) * 100, 1)}) · ${days.length} Tage` : ' · 1 Tag'}${ratio}`
      : `erster Wert Tag ${Math.max(1, Math.ceil(((samples[0]?.t ?? sim.t) - START) / DAY)) + 2}, 05:00${ratio}`;
  }

  function record() {
    const status = computeStatus(sim);
    frames.set(sim.t, {
      t: sim.t,
      edges: status.edges,
      stations: built.network.stations.map((s) => status.stations.get(s.id)),
      metrics: computeMetrics(sim, status),
      trains: view.trainFrame(sim)
    });
    for (const t of frames.keys()) if (Math.abs(t - sim.t) > SCRUB_RANGE + FRAME_STEP) frames.delete(t);
  }

  // Aufgezeichnetes Kartenbild zeigen (ohne Hervorhebung einer Störung; das Lagebild bleibt beim aktuellen Stand).
  function showFrame(frame) {
    preview = frame;
    const stations = new Map(built.network.stations.map((s, i) => [s.id, frame.stations[i]]));
    view.setStatus({ edges: frame.edges, stations }, stops);
    view.drawTrainFrame(frame.trains);
    showMetrics(frame.metrics);
    renderHistory();
  }

  function lineLabel(lineId) {
    return lineById.get(lineId)?.name ?? lineId;
  }

  function incidentTitle(inc) {
    return `${formatTime(inc.start)} ${inc.label} · ${inc.train ? `${lineLabel(inc.line)}, ${inc.place}` : inc.place}`;
  }

  function banner(text) {
    $('map-banner').hidden = !text;
    $('map-banner').textContent = text ?? '';
  }

  function hint(text) {
    $('incident-hint').textContent = text;
  }

  // --- Anzeige ---
  function refresh() {
    const inc = selected ? sim.incidents[selected - 1] : null;
    const status = computeStatus(sim);
    const m = computeMetrics(sim, status);
    view.setStatus(inc ? computeIncidentStatus(sim, inc) : status, stops);
    // Erreichtes Tempo anzeigen, wenn der Rechner das eingestellte nicht schafft (ab 1 h/s; darunter nur beim Laden).
    const slow = running && settings.speed >= 60 && pace.speed !== null && pace.speed < 0.9 * settings.speed;
    $('clock').textContent = `Tag ${Math.floor(sim.t / DAY) + 1} · ${formatTime(sim.t)}`;
    $('pace').hidden = !slow;
    if (slow) $('pace').textContent = `erreicht: ${speedLabel(pace.speed)}`;
    const timeline = $('timeline');
    // Zeitleiste relativ zur aktuellen Zeit, Mitte = jetzt; nur in Pause bedienbar.
    timeline.disabled = running;
    if (!scrubbing) timeline.value = '0';
    showMetrics(m);
    $('manual-count').textContent = manualLog.length
      ? `${manualLog.length} manuelle Störung${manualLog.length > 1 ? 'en' : ''} aufgezeichnet`
      : 'Keine manuellen Störungen';
    $('compare-manual-label').textContent = `manuelle Störungen einbeziehen (${manualLog.length})`;
    renderFeed();
    renderHistory();
    showSettled();
  }

  function showMetrics(m) {
    $('kpi-active').textContent = fmt(m.activeTrains);
    $('kpi-delayed').textContent = fmt(m.delayedTrains);
    $('kpi-avg').textContent = `${fmt(m.avgDelay, 1)} min`;
    $('kpi-stations').textContent = fmt(m.affectedStations);
    $('m-punctuality').textContent = pct(m.punctuality);
    $('m-cancelled').textContent = m.shortened ? `${fmt(m.cancelled)} (${fmt(m.shortened)} teilw.)` : fmt(m.cancelled);
    $('m-connections').textContent = `${fmt(m.lostConnections)} · ${pct(m.connections ? m.lostConnections / m.connections : 0)}`;
    $('m-rerouted').textContent = fmt(m.rerouted);
    $('m-availability').textContent = pct(m.availability);
    $('m-share').textContent = pct(m.secondaryShare);
    $('m-lost').textContent = `${fmt(m.lostPrimary)} / ${fmt(m.lostSecondary)}`;
    $('m-recovery').textContent = m.recovery === null ? '–' : `≥ ${fmt(m.recovery)} min`;
  }

  function renderFeed() {
    const t = sim.t;
    const active = sim.incidents.filter((i) => i.end > t);
    const recovering = sim.incidents.filter((i) => i.end <= t && i.recoveredAt === null);
    const recovered = sim.incidents.filter((i) => i.recoveredAt !== null);
    $('feed-summary').textContent =
      `${active.length} aktiv · ${recovering.length} wirken nach · ${recovered.length} erholt`;
    $('btn-deselect').hidden = selected === null;
    if (!$('feed-list').open) return;
    const items = [...active.reverse(), ...recovering.reverse(), ...recovered.slice(-RECOVERED_SHOWN).reverse()];
    $('incident-list').replaceChildren(...items.map((inc) => {
      const li = el('li', inc.end > t ? 'active' : inc.recoveredAt === null ? 'recovering' : 'recovered');
      if (inc.id === selected) li.classList.add('selected');
      const head = el('div', 'inc-head');
      const title = el('span', '', incidentTitle(inc));
      if (inc.manual) title.append(el('span', 'tag', 'manuell'));
      const state = inc.end > t
        ? (inc.end > inc.start ? `bis ${formatTime(inc.end)}` : 'jetzt')
        : inc.recoveredAt === null ? 'wirkt nach' : `erholt +${fmt(inc.recoveredAt - inc.end)} min`;
      head.append(title, el('span', 'inc-state', state));
      const { impact } = inc;
      const parts = [`${fmt(impact.trains.size)} ${impact.trains.size === 1 ? 'Zug' : 'Züge'}`, `${fmt(impact.delay)} min Verspätung`];
      if (impact.lostConnections) parts.push(`${fmt(impact.lostConnections)} ${impact.lostConnections === 1 ? 'Anschluss' : 'Anschlüsse'} verpasst`);
      if (impact.rerouted) parts.push(`${fmt(impact.rerouted)} umgeleitet`);
      if (impact.stations.size) parts.push(`${fmt(impact.stations.size)} ${impact.stations.size === 1 ? 'Bahnhof' : 'Bahnhöfe'} ≥ 6 min`);
      li.append(head, el('div', 'inc-impact', impact.trains.size || impact.delay >= 1 ? parts.join(' · ') : 'keine Auswirkung auf Züge'));
      li.addEventListener('click', () => select(inc.id === selected ? null : inc.id));
      return li;
    }));
  }

  function select(id) {
    selected = id;
    refresh();
  }
  $('btn-deselect').addEventListener('click', (e) => {
    e.preventDefault(); // liegt in der Kopfzeile der Liste, soll sie nicht auf- oder zuklappen
    select(null);
  });
  $('feed-list').addEventListener('toggle', renderFeed);
  // Zeiger über den Diagrammen (nur Maus): nicht neu zeichnen, damit der Zeiger die Werte zeigen kann.
  // Auf Touchscreens bliebe :hover nach dem Antippen hängen und die Diagramme stünden still.
  $('history').addEventListener('pointerenter', (e) => { chartHover = e.pointerType === 'mouse'; });
  $('history').addEventListener('pointerleave', () => { chartHover = false; });
  $('punctuality-mode').value = settings.punctualityMode;
  $('punctuality-mode').addEventListener('change', (e) => {
    settings.punctualityMode = e.target.value;
    save();
    renderHistory(true);
  });
  $('chart-step').value = String(settings.chartStep);
  $('chart-step').addEventListener('change', (e) => {
    settings.chartStep = e.target.value;
    save();
    renderHistory(true);
  });

  function frame(now) {
    const elapsed = Math.min((now - lastFrame) / 1000, MAX_FRAME_S);
    lastFrame = now;
    if (running && !scrubbing) {
      carry += elapsed * settings.speed;
      const steps = Math.floor(carry / DT);
      carry -= steps * DT;
      const from = sim.t;
      advance(sim.t + steps * DT, -Infinity, now + FRAME_BUDGET_MS);
      if (sim.t < from + steps * DT) carry = 0;
      pace.wall += elapsed;
      pace.sim += sim.t - from;
      if (pace.wall >= 1) {
        pace.speed = pace.sim / pace.wall;
        pace.wall = 0;
        pace.sim = 0;
      }
    }
    if (preview) {
      view.drawTrainFrame(preview.trains);
    } else {
      if (now - lastRefresh > STATUS_INTERVAL_MS) {
        refresh();
        lastRefresh = now;
      }
      view.drawTrains(sim, selected);
    }
    requestAnimationFrame(frame);
  }

  // --- Zeitsteuerung ---
  $('speed').value = String(settings.speed);
  $('speed').addEventListener('change', (e) => {
    settings.speed = Number(e.target.value);
    pace.speed = null;
    save();
  });
  $('btn-play').addEventListener('click', (e) => {
    running = !running;
    pace.speed = null;
    e.target.textContent = running ? 'Pause' : 'Weiter';
    refresh();
  });
  const timeline = $('timeline');
  timeline.min = String(-SCRUB_RANGE);
  timeline.max = String(SCRUB_RANGE);
  // Ziehen wirkt sofort: vorwärts wird gerechnet, rückwärts ein aufgezeichnetes Kartenbild gezeigt.
  // Beim Loslassen wird rückwärts neu aufgebaut (dauert, siehe rebuild); Weiter spielt ab dort.
  const dragTarget = () => Math.max(START, dragFrom + Number(timeline.value));
  const dayTime = (t) => `Tag ${Math.floor(t / DAY) + 1} · ${formatTime(t)}`;
  timeline.addEventListener('input', () => {
    scrubbing = true;
    if (dragFrom === null) dragFrom = sim.t;
    const target = dragTarget();
    if (target >= sim.t) {
      preview = null;
      advance(target);
      refresh();
    } else {
      const frame = frames.get(Math.floor(target / FRAME_STEP) * FRAME_STEP);
      if (frame) showFrame(frame);
    }
    $('clock').textContent = `→ ${dayTime(target)}`;
  });
  timeline.addEventListener('change', () => {
    const target = dragTarget();
    dragFrom = null;
    if (target >= sim.t) {
      scrubbing = false;
      preview = null;
      seek(target);
      return;
    }
    banner('Spule zurück …');
    // Erst zeichnen lassen, dann rechnen (blockiert bis zum Neuaufbau).
    requestAnimationFrame(() => setTimeout(() => {
      rebuild(target);
      scrubbing = false;
      preview = null;
      banner(null);
      refresh();
    }));
  });

  // --- Reiter ---
  function showTab(tab, allowCollapse) {
    const body = $('tab-body');
    const collapse = allowCollapse && settings.tab === tab && !body.classList.contains('collapsed');
    body.classList.toggle('collapsed', collapse);
    settings.tab = tab;
    for (const b of document.querySelectorAll('.tabs button')) b.classList.toggle('on', b.dataset.tab === tab && !collapse);
    for (const s of body.querySelectorAll('section')) s.hidden = s.dataset.tab !== tab;
    save();
  }
  for (const b of document.querySelectorAll('.tabs button')) b.addEventListener('click', () => showTab(b.dataset.tab, true));
  showTab(settings.tab, false);

  // --- Störungen ---
  // Rate als Verhältnis zu Fahrten und Strecke der aktuellen Konfiguration (Fahrten eines Tages, offene Abschnitte).
  function showRate(rate = settings.rate) {
    $('rate-label').textContent = fmt(rate, 1);
    const perDay = rate * 24;
    const km = built.network.edges.reduce((sum, e) => sum + (e.closed ? 0 : e.km), 0);
    $('rate-day').textContent = fmt(perDay);
    $('rate-trips').textContent = perDay ? fmt(built.trips.length / perDay) : '–';
    $('rate-km').textContent = perDay ? fmt(km / perDay) : '–';
    $('rate-db').textContent = `${fmt(DEFAULT_RATE)} pro Stunde`;
  }
  $('rate').value = String(settings.rate);
  showRate();
  // Vor dem Löschen des Verlaufs fragen (abschaltbar). true: löschen.
  function confirmReset() {
    if (samples.length < 2 || localStorage.getItem(RESET_WARNING_KEY)) return Promise.resolve(true);
    const dialog = $('reset-warning');
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise((resolve) => dialog.addEventListener('close', () => {
      const ok = dialog.returnValue === 'ok';
      if (ok && $('reset-warning-off').checked) localStorage.setItem(RESET_WARNING_KEY, '1');
      resolve(ok);
    }, { once: true }));
  }
  // Beim Ziehen nur anzeigen; erst beim Loslassen anwenden, weil das den Verlauf löscht.
  $('rate').addEventListener('input', (e) => showRate(Number(e.target.value)));
  $('rate').addEventListener('change', async (e) => {
    if (!(await confirmReset())) {
      e.target.value = String(settings.rate);
      showRate();
      return;
    }
    settings.rate = Number(e.target.value);
    sim.randomIncidentsPerHour = settings.rate;
    invalidate(); // Zurückspulen rechnet den ganzen Tag mit der neuen Rate
    showRate();
    showSettled();
    save();
  });
  const typeSelect = $('incident-type');
  typeSelect.replaceChildren(...Object.entries(INCIDENT_TYPES).map(([key, def]) => new Option(def.label, key)));
  const placeSelect = $('incident-place');
  placeSelect.replaceChildren(
    new Option('Ort zufällig', 'random'),
    ...[...stations].sort((a, b) => a.name.localeCompare(b.name, 'de')).map((s) => new Option(s.name, s.id))
  );

  // Manuelle Störung auslösen und aufzeichnen. Auch ohne Treffer aufzeichnen: Die Wiederholung
  // verbraucht dann dieselben Zufallszahlen und bleibt deckungsgleich.
  function fire(type, target) {
    manualLog.push({ t: sim.t, type, target });
    writeUrl();
    for (const t of frames.keys()) if (t > sim.t) frames.delete(t);
    samples = samples.filter((s) => s.t <= sim.t);
    const inc = sim.trigger(type, target);
    if (inc) {
      hint(`Ausgelöst: ${incidentTitle(inc)}`);
      select(inc.id);
    } else {
      hint('Kein passender Zug an diesem Ort.');
      refresh();
    }
    return inc;
  }

  $('btn-incident').addEventListener('click', () => {
    const place = placeSelect.value;
    fire(typeSelect.value, place === 'random' ? {} : { station: place });
  });
  $('btn-clear-manual').addEventListener('click', () => {
    manualLog = [];
    writeUrl();
    invalidate();
    rebuild(sim.t);
  });

  // Angaben zu einem Zug als Zeilen.
  function trainLines(tr) {
    const name = (id) => built.network.stationById.get(id).name;
    const delay = liveDelay(tr, sim.t);
    const next = tr.nodes.findIndex((n, i) => i > tr.i && n.stop);
    const causes = [...tr.causes].sort((a, b) => b[1] - a[1]).filter(([, m]) => m >= 0.5);
    const lines = [
      `nach ${name(tr.nodes[tr.nodes.length - 1].station)}, ab ${name(tr.nodes[0].station)} ${formatTime(tr.dep[0])}`,
      next > 0 ? `nächster Halt ${name(tr.nodes[next].station)} (plan ${formatTime(tr.arr[next])})` : '',
      `Verspätung ${fmt(delay, 1)} min`
    ].filter(Boolean);
    // Zwischen zwei Halten kann die Zuordnung die aktuelle Verspätung übersteigen (Kürzung erst am Halt).
    const sum = causes.reduce((x, [, m]) => x + m, 0);
    const f = sum > delay ? delay / sum : 1;
    for (const [id, m] of causes) lines.push(`· ${fmt(m * f, 1)} min aus ${incidentTitle(sim.incidents[id - 1])}`);
    if (tr.rerouted) lines.push('umgeleitet');
    return lines;
  }

  // Kartenklick: Popup mit dem getroffenen Zug, Bahnhof, Abschnitt oder Ort und den dort möglichen Störungen.
  // Nach dem Auslösen ist die Störung im Lagebild gewählt; die Karte zeigt dann ihre Ausbreitung.
  function mapPopup(latlng) {
    const { network } = built;
    const train = view.nearestTrain(sim, latlng);
    const station = view.nearestStation(latlng);
    const edge = station === null ? view.nearestEdge(latlng) : null;
    const options = []; // [{ type, target, label }]
    // where: Ortsangabe, für Bereichsereignisse mit dem Radius des Typs.
    const add = (types, target, where) => {
      for (const [type, def] of Object.entries(INCIDENT_TYPES)) {
        if (types.includes(def.target)) options.push({ type, target, label: `${def.label} ${typeof where === 'function' ? where(def) : where}` });
      }
    };
    const box = el('div', 'map-popup');
    if (train) {
      box.append(el('b', '', lineLabel(train.line)));
      for (const line of trainLines(train)) box.append(el('div', '', line));
      add(['train'], { train: train.id }, '(dieser Zug)');
    }
    if (station !== null) {
      const name = network.stationById.get(station).name;
      box.append(el('b', '', name));
      add(['station'], { station }, `(ein Abschnitt an ${name} gesperrt)`);
      add(['edge'], { station }, `(alle Strecken an ${name})`);
      add(['area'], { station }, (def) => `(${def.radiusKm} km um ${name})`);
    } else if (edge !== null) {
      const e = network.edges[edge];
      const where = `${network.stationById.get(e.a).name} – ${network.stationById.get(e.b).name}`;
      box.append(el('b', '', where));
      add(['edge'], { edge }, `(${where})`);
    }
    if (station === null) add(['area'], { lat: latlng.lat, lon: latlng.lng }, (def) => `(${def.radiusKm} km um diesen Ort)`);
    if (!train && station === null && edge === null) box.append(el('b', '', `${fmt(latlng.lat, 2)}° N, ${fmt(latlng.lng, 2)}° O`));

    const choice = document.createElement('select');
    choice.append(...options.map((o, i) => new Option(o.label, String(i))));
    const button = el('button', 'primary', 'Störung auslösen');
    button.type = 'button';
    const result = el('div', 'hint');
    button.addEventListener('click', () => {
      const o = options[Number(choice.value)];
      const inc = fire(o.type, o.target);
      result.textContent = inc
        ? 'Ausgelöst. Die Karte zeigt jetzt nur Züge und Bahnhöfe mit Verspätung aus dieser Störung („Auswahl aufheben“ im Lagebild).'
        : 'Kein passender Zug an diesem Ort.';
      choice.disabled = button.disabled = Boolean(inc);
    });
    const form = el('div', 'popup-form');
    form.append(el('span', 'hint', 'Störung hier:'), choice, button, result);
    box.append(form);
    view.popup(latlng, box);
  }

  // --- Infrastruktur ---
  const scenarioSelect = $('scenario');
  function scenarioOptions(select, extra) {
    select.replaceChildren(
      ...extra,
      ...presets.map((p) => new Option(p.name, p.id)),
      ...saved.map((s) => new Option(`Eigenes: ${s.name}`, s.id))
    );
  }
  function configFor(id) {
    if (id === CURRENT) return settings.config;
    const preset = presets.find((p) => p.id === id);
    if (preset) return resolveScenario(preset, base);
    return { ...DEFAULT_CONFIG, ...saved.find((s) => s.id === id).config };
  }
  function renderScenarioLists() {
    scenarioOptions(scenarioSelect, [new Option('Benutzerdefiniert', CUSTOM)]);
    if (![...scenarioSelect.options].some((o) => o.value === settings.scenario)) settings.scenario = CUSTOM;
    scenarioSelect.value = settings.scenario;
    for (const id of ['compare-a', 'compare-b']) {
      const select = $(id);
      const value = select.value;
      scenarioOptions(select, [new Option('Aktuelle Konfiguration', CURRENT)]);
      select.value = [...select.options].some((o) => o.value === value) ? value : CURRENT;
    }
    $('btn-delete-scenario').disabled = !saved.some((s) => s.id === settings.scenario);
  }

  const sliders = {
    keepShare: { el: 'keep', label: (v) => `${fmt(v * 100)} %` },
    runReserve: { el: 'runreserve', label: (v) => `+${fmt(v * 100)} %` },
    turnBuffer: { el: 'turnbuffer', label: (v) => `${fmt(v)} min` },
    headway: { el: 'headway', label: (v) => `${fmt(v, 1)} min` },
    speedFactor: { el: 'speedfactor', label: (v) => `${fmt(v * 100)} %` },
    connectionWait: { el: 'connectionwait', label: (v) => (v ? `bis ${fmt(v)} min` : 'keine') }
  };
  const checks = { reroute: 'reroute', rerouteClosed: 'reroute-closed' };
  function renderInfrastructure() {
    for (const [key, s] of Object.entries(sliders)) {
      $(s.el).value = String(settings.config[key]);
      $(`${s.el}-label`).textContent = s.label(settings.config[key]);
    }
    for (const [key, id] of Object.entries(checks)) $(id).checked = settings.config[key];
    const d = describeConfig(built.network, built.trips, base, built.turnBuffer);
    const trips = built.trips.length;
    $('infra-summary').textContent =
      `Streckennetz erhalten ${pct(d.networkShare)} · Halte ${d.stops}/${d.totalStations} · Linien ${d.lines}/${d.totalLines} · ${fmt(trips)} Fahrten/Tag · ${fmt(d.vehicles)} Fahrzeuge`;
    const disabled = new Set(settings.config.disabledLines);
    const { lineShare, lineInterval } = settings.config;
    $('line-list').replaceChildren(...baseLines.map((l) => {
      const row = el('div', 'line-row');
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = !disabled.has(l.id);
      box.addEventListener('change', () => changeConfig({ disabledLines: toggle(settings.config.disabledLines, l.id) }));
      label.append(box, ` ${l.name}`);
      const plan = document.createElement('select');
      plan.append(...LINE_PLANS.map(([value, text]) => new Option(text, value)));
      plan.value = lineInterval[l.id] ? `interval:${lineInterval[l.id]}` : lineShare[l.id] ? `share:${lineShare[l.id]}` : 'plan';
      plan.addEventListener('change', () => {
        const [kind, value] = plan.value.split(':');
        const share = { ...settings.config.lineShare };
        const interval = { ...settings.config.lineInterval };
        delete share[l.id];
        delete interval[l.id];
        if (kind === 'share') share[l.id] = Number(value);
        if (kind === 'interval') interval[l.id] = Number(value);
        changeConfig({ lineShare: share, lineInterval: interval });
      });
      row.append(label, plan);
      return row;
    }));
    renderScenarioLists();
  }

  function changeConfig(patch) {
    settings.config = { ...settings.config, ...patch };
    settings.scenario = CUSTOM;
    save();
    invalidate();
    rebuild(sim.t);
  }
  for (const [key, s] of Object.entries(sliders)) {
    $(s.el).addEventListener('input', (e) => { $(`${s.el}-label`).textContent = s.label(Number(e.target.value)); });
    $(s.el).addEventListener('change', (e) => changeConfig({ [key]: Number(e.target.value) }));
  }
  for (const [key, id] of Object.entries(checks)) {
    $(id).addEventListener('change', (e) => changeConfig({ [key]: e.target.checked }));
  }
  scenarioSelect.addEventListener('change', () => {
    if (scenarioSelect.value === CUSTOM) return;
    settings.scenario = scenarioSelect.value;
    settings.config = { ...DEFAULT_CONFIG, ...configFor(settings.scenario) };
    save();
    invalidate();
    rebuild(sim.t);
  });
  function setEdit(on) {
    editMode = on;
    $('btn-edit').classList.toggle('on', on);
    $('btn-edit').textContent = on ? 'Bearbeiten beenden' : 'Netz auf der Karte bearbeiten';
    banner(on ? 'Netz bearbeiten: Bahnhof anklicken = Halt an/aus, Strecke anklicken = stilllegen/reaktivieren (Esc beendet)' : null);
  }
  $('btn-edit').addEventListener('click', () => setEdit(!editMode));
  $('btn-save-scenario').addEventListener('click', () => {
    const name = $('scenario-name').value.trim();
    if (!name) return;
    const id = `saved-${Date.now()}`;
    saved = [...saved, { id, name, config: settings.config }];
    settings.scenario = id;
    $('scenario-name').value = '';
    save();
    renderScenarioLists();
  });
  $('btn-delete-scenario').addEventListener('click', () => {
    saved = saved.filter((s) => s.id !== settings.scenario);
    settings.scenario = CUSTOM;
    save();
    renderScenarioLists();
  });

  view.map.on('click', (e) => {
    if (view.dismissedClick()) return;
    if (editMode) {
      const station = view.nearestStation(e.latlng);
      if (station) {
        changeConfig({ closedStations: toggle(settings.config.closedStations, station) });
        return;
      }
      const edge = view.nearestEdge(e.latlng);
      if (edge !== null) {
        changeConfig({ closedEdges: toggle(settings.config.closedEdges, built.network.edges[edge].key) });
      }
      return;
    }
    mapPopup(e.latlng);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && editMode) setEdit(false);
  });

  // --- Vergleich ---
  $('btn-compare').addEventListener('click', () => {
    const seeds = Math.min(30, Math.max(1, Math.floor(Number($('compare-seeds').value)) || 1));
    const ids = [$('compare-a').value, $('compare-b').value];
    const names = ['compare-a', 'compare-b'].map((id) => $(id).selectedOptions[0].text);
    const manual = $('compare-manual').checked ? manualLog : [];
    const worker = new Worker(new URL('./compare-worker.js', import.meta.url), { type: 'module' });
    $('btn-compare').disabled = true;
    $('compare-status').textContent = 'Läuft …';
    worker.onmessage = ({ data }) => {
      if (data.progress !== undefined) {
        $('compare-status').textContent = `Läuft … ${fmt(data.progress * 100)} %`;
        return;
      }
      worker.terminate();
      $('btn-compare').disabled = false;
      $('compare-status').textContent =
        `${seeds} Läufe je Szenario, 05:00–24:00, ${fmt(settings.rate, 1)} Zufallsstörungen/h` +
        `${manual.length ? `, ${manual.length} manuelle Störung${manual.length > 1 ? 'en' : ''}` : ''}, gleiche Störungsfolge je Seed. Mittelwert (min–max).`;
      renderComparison(names, data.results);
    };
    worker.onerror = (err) => {
      $('btn-compare').disabled = false;
      $('compare-status').textContent = `Fehler: ${err.message}`;
    };
    worker.postMessage({ base, configs: ids.map(configFor), seeds, rate: settings.rate, manual });
  });

  function renderComparison(names, results) {
    const percent = new Set(['punctuality', 'secondaryShare', 'connectionShare']);
    const value = (key, x) => (percent.has(key) ? pct(x) : fmt(x, key === 'avgArrivalDelay' ? 1 : 0));
    const head = document.createElement('tr');
    for (const text of ['', ...names]) head.append(el('th', '', text));
    const rows = Object.entries(COMPARE_METRICS).map(([key, label]) => {
      const tr = document.createElement('tr');
      tr.append(el('th', '', label));
      for (const r of results) {
        const td = el('td', '', value(key, r[key].mean));
        td.append(el('small', '', `${value(key, r[key].min)}–${value(key, r[key].max)}`));
        tr.append(td);
      }
      return tr;
    });
    $('compare-table').replaceChildren(head, ...rows);
    const keys = ['A', 'B'];
    $('compare-charts').replaceChildren(
      legend(names.map((name, i) => ({ name: `${keys[i]}: ${name}`, color: SERIES_COLORS[i] }))),
      ...Object.entries(COMPARE_METRICS).map(([key, label]) => {
        const box = el('div', 'chart-box');
        // Erst einhängen, dann zeichnen: die Breite kommt aus dem Layout.
        requestAnimationFrame(() => rangeChart(box, {
          title: label,
          rows: results.map((r, i) => ({ name: keys[i], color: SERIES_COLORS[i], ...r[key] })),
          format: (x) => value(key, x)
        }));
        return box;
      })
    );
  }

  // --- Parameterkurve ---
  // Stufen je Parameter; Beschriftung wie im Netz-Reiter (sliders).
  const SWEEP = {
    keepShare: { label: 'Verbindungen', values: [0.2, 0.4, 0.6, 0.8, 1] },
    runReserve: { label: 'Fahrzeitreserve', values: [0, 0.05, 0.1, 0.15, 0.2] },
    turnBuffer: { label: 'Wendepuffer', values: [0, 5, 10, 20, 30] },
    headway: { label: 'Mindestzugfolgezeit', values: [2, 3, 4, 6, 8] },
    speedFactor: { label: 'Streckengeschwindigkeit', values: [0.6, 0.7, 0.8, 0.9, 1] },
    connectionWait: { label: 'Wartezeit für Anschlüsse', values: [0, 2, 3, 5, 10] }
  };
  const SWEEP_METRICS = ['punctuality', 'avgArrivalDelay', 'secondaryShare', 'connectionShare', 'recovery'];
  $('sweep-param').replaceChildren(...Object.entries(SWEEP).map(([key, p]) => new Option(p.label, key)));
  $('btn-sweep').addEventListener('click', () => {
    const param = $('sweep-param').value;
    const { label, values } = SWEEP[param];
    const seeds = Math.min(10, Math.max(1, Math.floor(Number($('sweep-seeds').value)) || 1));
    const manual = $('compare-manual').checked ? manualLog : [];
    const worker = new Worker(new URL('./compare-worker.js', import.meta.url), { type: 'module' });
    $('btn-sweep').disabled = true;
    $('sweep-status').textContent = 'Läuft …';
    worker.onmessage = ({ data }) => {
      if (data.progress !== undefined) {
        $('sweep-status').textContent = `Läuft … ${fmt(data.progress * 100)} %`;
        return;
      }
      worker.terminate();
      $('btn-sweep').disabled = false;
      $('sweep-status').textContent =
        `${label}, übrige Einstellungen wie aktuell. ${seeds} Läufe je Stufe, 05:00–24:00, ${fmt(settings.rate, 1)} Zufallsstörungen/h` +
        `${manual.length ? `, ${manual.length} manuelle Störung${manual.length > 1 ? 'en' : ''}` : ''}.`;
      renderSweep(param, data.results);
    };
    worker.onerror = (err) => {
      $('btn-sweep').disabled = false;
      $('sweep-status').textContent = `Fehler: ${err.message}`;
    };
    worker.postMessage({
      base, configs: values.map((v) => ({ ...settings.config, [param]: v })), seeds, rate: settings.rate, manual
    });
  });

  function renderSweep(param, results) {
    const percent = new Set(['punctuality', 'secondaryShare', 'connectionShare']);
    const value = (key, x) => (percent.has(key) ? `${fmt(x * 100, 1)} %` : fmt(x, key === 'avgArrivalDelay' ? 1 : 0));
    const { values } = SWEEP[param];
    $('sweep-charts').replaceChildren(...SWEEP_METRICS.map((key) => {
      const box = el('div', 'chart-box');
      requestAnimationFrame(() => lineChart(box, {
        title: COMPARE_METRICS[key],
        x: values,
        xTicks: values,
        xFormat: sliders[param].label,
        yFormat: (v) => value(key, v),
        zeroBase: !percent.has(key),
        height: 110,
        series: [{
          name: COMPARE_METRICS[key], color: SERIES_COLORS[0],
          values: results.map((r) => r[key].mean), lo: results.map((r) => r[key].min), hi: results.map((r) => r[key].max)
        }]
      }));
      return box;
    }));
  }

  // --- Bild zum Teilen ---
  // Ganze Seite als PNG, darunter eine Leiste mit Domain und Simulationszeit. Bereiche, die sonst einzeln scrollen
  // (Reiter und Lagebild am Desktop), werden im Abbild ganz ausgeklappt; die Karte behält ihre Höhe.
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.onload = resolve;
      script.onerror = reject;
      document.head.append(script);
    });
  }
  $('btn-shot').addEventListener('click', async (e) => {
    const button = e.currentTarget;
    button.disabled = true;
    try {
      if (!globalThis.html2canvas) await loadScript(SHOT_LIBRARY);
      const scale = window.devicePixelRatio || 1;
      const style = getComputedStyle(document.documentElement);
      const mapHeight = document.querySelector('.map-wrap').offsetHeight;
      const shot = await globalThis.html2canvas(document.body, {
        backgroundColor: style.getPropertyValue('--bg').trim(), logging: false, scale,
        // html2canvas zeichnet Schieberegler als Textfeld und Aufklapper als nummerierte Liste: im Abbild ersetzen.
        onclone: (doc) => {
          doc.documentElement.style.height = 'auto';
          doc.body.style.height = 'auto';
          doc.querySelector('.layout').style.alignItems = 'flex-start';
          doc.querySelector('.map-wrap').style.cssText += `;flex:1 1 auto;height:${mapHeight}px`;
          for (const el of doc.querySelectorAll('.tab-body, .feed')) el.style.cssText += ';max-height:none;overflow:visible;flex:none';
          for (const input of doc.querySelectorAll('input[type="range"]')) {
            const share = (Number(input.value) - Number(input.min || 0)) / ((Number(input.max || 100) - Number(input.min || 0)) || 1);
            const bar = doc.createElement('div');
            bar.id = input.id; // Layoutregeln (z. B. Zeitleiste über zwei Spalten) bleiben erhalten
            bar.style.cssText = `height:6px;border-radius:3px;align-self:center;margin:8px 0;width:${input.offsetWidth}px;`
              + `background:linear-gradient(to right, ${style.getPropertyValue('--accent')} ${share * 100}%, ${style.getPropertyValue('--line')} ${share * 100}%);`;
            input.replaceWith(bar);
          }
          for (const summary of doc.querySelectorAll('summary')) summary.style.listStyle = 'none';
        }
      });
      const bar = Math.round(32 * scale);
      const out = document.createElement('canvas');
      out.width = shot.width;
      out.height = shot.height + bar;
      const ctx = out.getContext('2d');
      ctx.fillStyle = style.getPropertyValue('--panel').trim();
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(shot, 0, 0);
      ctx.textBaseline = 'middle';
      ctx.font = `bold ${14 * scale}px system-ui, sans-serif`;
      ctx.fillStyle = style.getPropertyValue('--accent').trim();
      ctx.fillText(SHARE_DOMAIN, 12 * scale, shot.height + bar / 2);
      ctx.font = `${13 * scale}px system-ui, sans-serif`;
      ctx.fillStyle = style.getPropertyValue('--muted').trim();
      ctx.textAlign = 'right';
      ctx.fillText(`Tag ${Math.floor(sim.t / DAY) + 1} · ${formatTime(sim.t)} · ${fmt(settings.rate, 1)} Störungen/h`, out.width - 12 * scale, shot.height + bar / 2);
      const blob = await new Promise((resolve) => out.toBlob(resolve, 'image/png'));
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `bahnchaos-tag${Math.floor(sim.t / DAY) + 1}-${formatTime(sim.t).replace(':', '')}.png`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    } catch (err) {
      hint(`Bild fehlgeschlagen: ${err.message}`);
    } finally {
      button.disabled = false;
    }
  });

  // GIF der Karte: ab der aktuellen Zeit 24 h Simulation in FRAME_STEP-Schritten, je Schritt ein Bild (Karten-Canvas
  // zusammengesetzt, Uhrzeit darüber). Offline gerechnet, daher gleichmäßig unabhängig von der Rechnerleistung. Die
  // Simulation läuft danach bis zum Ende der Aufnahme weiter.
  let recording = false;
  $('btn-gif').addEventListener('click', async (e) => {
    if (recording) return;
    const button = e.currentTarget;
    recording = true;
    button.disabled = true;
    $('btn-play').disabled = true;
    const wasRunning = running;
    running = false;
    try {
      const { GIFEncoder, quantize, applyPalette } = await import(GIF_LIBRARY);
      const mapBox = $('map');
      const rect = mapBox.getBoundingClientRect();
      const scale = GIF_WIDTH / rect.width;
      const out = document.createElement('canvas');
      out.width = GIF_WIDTH;
      out.height = Math.round(rect.height * scale);
      const ctx = out.getContext('2d', { willReadFrequently: true });
      const style = getComputedStyle(document.documentElement);
      const encoder = GIFEncoder();
      const frames = DAY / FRAME_STEP;
      const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      for (let i = 0; i < frames; i++) {
        banner(`GIF wird aufgenommen … ${fmt((i / frames) * 100)} %`);
        advance((Math.floor(sim.t / FRAME_STEP) + 1) * FRAME_STEP);
        const inc = selected ? sim.incidents[selected - 1] : null;
        view.setStatus(inc ? computeIncidentStatus(sim, inc) : computeStatus(sim), stops);
        await nextFrame(); // Leaflet zeichnet die Canvas-Ebenen im nächsten Bild
        ctx.fillStyle = getComputedStyle(mapBox).backgroundColor;
        ctx.fillRect(0, 0, out.width, out.height);
        for (const layer of mapBox.querySelectorAll('canvas')) {
          const r = layer.getBoundingClientRect();
          ctx.drawImage(layer, (r.left - rect.left) * scale, (r.top - rect.top) * scale, r.width * scale, r.height * scale);
        }
        ctx.textBaseline = 'top';
        ctx.font = `bold ${Math.round(22 * scale * 1.5)}px system-ui, sans-serif`;
        ctx.fillStyle = style.getPropertyValue('--text').trim();
        ctx.fillText(`Tag ${Math.floor(sim.t / DAY) + 1} · ${formatTime(sim.t)}`, 10, 8);
        ctx.textBaseline = 'bottom';
        ctx.font = `${Math.round(11 * scale * 1.5)}px system-ui, sans-serif`;
        ctx.fillStyle = style.getPropertyValue('--muted').trim();
        ctx.fillText(`${SHARE_DOMAIN} · ${fmt(settings.rate, 1)} Störungen/h`, 10, out.height - 8);
        const { data } = ctx.getImageData(0, 0, out.width, out.height);
        const palette = quantize(data, GIF_COLORS, { format: 'rgb444' });
        encoder.writeFrame(applyPalette(data, palette, 'rgb444'), out.width, out.height, {
          palette, delay: i === frames - 1 ? GIF_END_MS : GIF_FRAME_MS, repeat: 0
        });
      }
      encoder.finish();
      const blob = new Blob([encoder.bytes()], { type: 'image/gif' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `bahnchaos-karte-seed${settings.seed}.gif`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
      hint(`GIF gespeichert (${fmt(blob.size / 1e6, 1)} MB).`);
    } catch (err) {
      hint(`GIF fehlgeschlagen: ${err.message}`);
    } finally {
      banner(null);
      recording = false;
      button.disabled = false;
      $('btn-play').disabled = false;
      running = wasRunning;
      refresh();
    }
  });

  // Link mit dem aktuellen Zustand (siehe shareUrl): Teilen-Menü des Geräts, sonst Zwischenablage.
  $('btn-share').addEventListener('click', async (e) => {
    const button = e.currentTarget;
    const url = shareUrl();
    if (navigator.share) {
      await navigator.share({ title: document.title, url }).catch(() => {}); // abgebrochen: nichts zu tun
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt('Link kopieren:', url);
      return;
    }
    // Kurz ein Haken statt des Symbols (Text wäre auf schmalen Bildschirmen zu breit).
    const icon = button.innerHTML;
    button.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    button.title = 'Link kopiert';
    setTimeout(() => {
      button.innerHTML = icon;
      button.title = 'Link teilen (Seed, Rate, Tempo, Netz, manuelle Störungen)';
    }, 1500);
  });

  // --- Einstieg beim ersten Aufruf ---
  if (!localStorage.getItem(INTRO_KEY)) {
    $('intro').addEventListener('close', () => localStorage.setItem(INTRO_KEY, '1'));
    $('intro').showModal();
  }

  // --- Lauf ---
  $('seed').value = String(settings.seed);
  $('btn-restart').addEventListener('click', () => {
    settings.seed = Math.max(1, Math.floor(Number($('seed').value)) || 1);
    $('seed').value = String(settings.seed);
    manualLog = [];
    save();
    invalidate();
    rebuild(START);
  });

  const topbarHeight = () => document.documentElement.style.setProperty('--topbar-height', `${document.querySelector('.topbar').offsetHeight}px`);
  window.addEventListener('resize', topbarHeight);
  topbarHeight();

  writeUrl();
  rebuild(START);
  requestAnimationFrame(frame);
}

main().catch((err) => {
  document.body.insertAdjacentHTML('afterbegin', `<p class="fatal">Fehler beim Laden: ${err.message}. Die Seite muss über einen Webserver geöffnet werden (z. B. <code>python3 -m http.server</code>).</p>`);
  throw err;
});
