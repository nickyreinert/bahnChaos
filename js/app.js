// Verdrahtung: Daten laden, Simulation takten, Oberfläche aktualisieren.
import { Simulation, DT } from './simulation.js';
import { createIncident, INCIDENT_TYPES } from './incidents.js';
import { computeStatus, computeMetrics } from './metrics.js';
import { formatTime, DAY, generateTrains } from './trains.js';
import { createMap } from './map.js';
import { applyConfig, resolveScenario, describeConfig, DEFAULT_CONFIG } from './infrastructure.js';
import { COMPARE_METRICS } from './compare.js';
import { edgeKey } from './network.js';

const SETTINGS_KEY = 'bahnchaos.settings';
const SCENARIOS_KEY = 'bahnchaos.scenarios';
const STATUS_INTERVAL_MS = 500; // Farben und Kennzahlen seltener als Zugpositionen aktualisieren
const MAX_FRAME_S = 0.25; // verhindert Zeitsprünge nach inaktivem Tab
const LOG_LENGTH = 12;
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
const toggle = (list, item) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);

async function main() {
  const [stations, routes, geometry, baseLines, germany, presets] = await Promise.all(
    ['stations', 'routes', 'geometry', 'timetable', 'germany', 'scenarios'].map((name) => loadJson(`data/${name}.json`))
  );
  const base = { stations, routes, geometry, lines: baseLines };
  const lineName = new Map(baseLines.map((l) => [l.id, l.name]));

  const settings = {
    speed: 5, rate: 2, seed: 1, scenario: presets[0].id, config: { ...DEFAULT_CONFIG },
    ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}')
  };
  settings.config = { ...DEFAULT_CONFIG, ...settings.config };
  let saved = JSON.parse(localStorage.getItem(SCENARIOS_KEY) ?? '[]'); // [{ id, name, config }]
  const save = () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    localStorage.setItem(SCENARIOS_KEY, JSON.stringify(saved));
  };

  let built = applyConfig(base, settings.config);
  const view = createMap($('map'), { germany, network: built.network });
  let stops = new Set();
  let sim;
  let running = true;
  let editMode = false;
  let carry = 0;
  let lastFrame = performance.now();
  let lastRefresh = 0;

  // Neue Simulation mit aktueller Konfiguration. Mit keepTime wird bis zur bisherigen Uhrzeit
  // vorgespult (gleicher Seed, also gleiche Zufallsstörungen; manuelle Störungen entfallen).
  function restart(keepTime) {
    const until = keepTime && sim ? sim.t : 0;
    built = applyConfig(base, settings.config);
    const { network, lines, headway } = built;
    stops = new Set(lines.flatMap((l) => l.route.filter((c) => !c.startsWith('-'))));
    sim = new Simulation({ network, lines, headway, seed: settings.seed, randomIncidentsPerHour: settings.rate });
    sim.run(until);
    carry = 0;
    renderInfrastructure();
    refresh();
  }

  function incidentText(inc) {
    const place = inc.train ? `${lineName.get(inc.line.split('.')[0])} (ab ${inc.train.split('-').pop()})` : inc.place;
    const until = inc.end > inc.start ? ` bis ${formatTime(inc.end)}` : '';
    return `${formatTime(inc.start)} ${inc.label} · ${place}${until}`;
  }

  function refresh() {
    const status = computeStatus(sim);
    const m = computeMetrics(sim, status);
    view.setStatus(status, stops);
    $('clock').textContent = `Tag ${Math.floor(sim.t / DAY) + 1} · ${formatTime(sim.t)}`;
    $('kpi-active').textContent = fmt(m.activeTrains);
    $('kpi-delayed').textContent = fmt(m.delayedTrains);
    $('kpi-avg').textContent = `${fmt(m.avgDelay, 1)} min`;
    $('kpi-stations').textContent = fmt(m.affectedStations);
    $('m-punctuality').textContent = pct(m.punctuality);
    $('m-cancelled').textContent = fmt(m.cancelled);
    $('m-availability').textContent = pct(m.availability);
    $('m-incidents').textContent = fmt(m.activeIncidents);
    $('m-primary').textContent = `${fmt(m.lostPrimary)} min`;
    $('m-secondary').textContent = `${fmt(m.lostSecondary)} min`;
    $('m-share').textContent = pct(m.secondaryShare);
    $('incident-log').replaceChildren(...sim.incidents.slice(-LOG_LENGTH).reverse().map((inc) => {
      const li = document.createElement('li');
      li.textContent = incidentText(inc);
      if (inc.end > sim.t) li.className = 'active';
      return li;
    }));
  }

  function frame(now) {
    const elapsed = Math.min((now - lastFrame) / 1000, MAX_FRAME_S);
    lastFrame = now;
    if (running) {
      carry += elapsed * settings.speed;
      while (carry >= DT) {
        sim.step();
        carry -= DT;
      }
    }
    if (now - lastRefresh > STATUS_INTERVAL_MS) {
      refresh();
      lastRefresh = now;
    }
    view.drawTrains(sim);
    requestAnimationFrame(frame);
  }

  // --- Simulation ---
  $('speed').value = String(settings.speed);
  $('speed').addEventListener('change', (e) => {
    settings.speed = Number(e.target.value);
    save();
  });
  $('btn-play').addEventListener('click', (e) => {
    running = !running;
    e.target.textContent = running ? 'Pause' : 'Weiter';
  });
  $('seed').value = String(settings.seed);
  $('btn-restart').addEventListener('click', () => {
    settings.seed = Math.max(1, Math.floor(Number($('seed').value)) || 1);
    $('seed').value = String(settings.seed);
    save();
    restart(false);
  });

  // --- Störungen ---
  const showRate = () => { $('rate-label').textContent = fmt(settings.rate, 1); };
  $('rate').value = String(settings.rate);
  showRate();
  $('rate').addEventListener('input', (e) => {
    settings.rate = Number(e.target.value);
    sim.randomIncidentsPerHour = settings.rate;
    showRate();
    save();
  });
  const typeSelect = $('incident-type');
  typeSelect.replaceChildren(...Object.entries(INCIDENT_TYPES).map(([key, def]) => new Option(def.label, key)));
  const placeSelect = $('incident-place');
  placeSelect.replaceChildren(
    new Option('Ort: auf der Karte anklicken', ''),
    new Option('Ort: zufällig', 'random'),
    ...[...stations].sort((a, b) => a.name.localeCompare(b.name, 'de')).map((s) => new Option(s.name, s.id))
  );
  const hint = (text) => { $('incident-hint').textContent = text; };
  $('btn-incident').addEventListener('click', () => {
    const place = placeSelect.value;
    if (!place) {
      hint('Auf der Karte eine Strecke, einen Ort oder einen Zug anklicken.');
      return;
    }
    const incident = createIncident(sim, typeSelect.value, place === 'random' ? {} : { station: place });
    hint(incident ? `Ausgelöst: ${incidentText(incident)}` : 'Kein passender Zug an diesem Ort.');
    refresh();
  });

  function placeIncident(latlng) {
    const typeKey = typeSelect.value;
    const target = INCIDENT_TYPES[typeKey].target;
    let incident = null;
    if (target === 'edge') {
      const edge = view.nearestEdge(latlng);
      if (edge !== null) incident = createIncident(sim, typeKey, { edge });
    } else if (target === 'area') {
      incident = createIncident(sim, typeKey, { lat: latlng.lat, lon: latlng.lng });
    } else {
      const train = view.nearestTrain(sim, latlng);
      if (train) incident = createIncident(sim, typeKey, { train });
    }
    hint(incident
      ? `Ausgelöst: ${incidentText(incident)}`
      : `Kein Ziel getroffen – ${target === 'edge' ? 'näher an eine Strecke' : 'näher an einen Zug'} klicken.`);
    refresh();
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
    return saved.find((s) => s.id === id).config;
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
    headway: { el: 'headway', label: (v) => `${fmt(v, 1)} min` },
    speedFactor: { el: 'speedfactor', label: (v) => `${fmt(v * 100)} %` }
  };
  function renderInfrastructure() {
    for (const [key, s] of Object.entries(sliders)) {
      $(s.el).value = String(settings.config[key]);
      $(`${s.el}-label`).textContent = s.label(settings.config[key]);
    }
    const d = describeConfig(built.network, built.lines, base);
    const trips = generateTrains(built.network, built.lines, 0).length;
    $('infra-summary').textContent =
      `Streckennetz erhalten ${pct(d.networkShare)} · Halte ${d.stops}/${d.totalStations} · Linien ${d.lines}/${d.totalLines} · ${fmt(trips)} Fahrten/Tag`;
    const disabled = new Set(settings.config.disabledLines);
    $('line-list').replaceChildren(...baseLines.map((l) => {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = !disabled.has(l.id);
      box.addEventListener('change', () => changeConfig({ disabledLines: toggle(settings.config.disabledLines, l.id) }));
      label.append(box, ` ${l.type} ${l.name}`);
      return label;
    }));
    renderScenarioLists();
  }

  function changeConfig(patch) {
    settings.config = { ...settings.config, ...patch };
    settings.scenario = CUSTOM;
    save();
    restart(true);
  }
  for (const [key, s] of Object.entries(sliders)) {
    $(s.el).addEventListener('input', (e) => { $(`${s.el}-label`).textContent = s.label(Number(e.target.value)); });
    $(s.el).addEventListener('change', (e) => changeConfig({ [key]: Number(e.target.value) }));
  }
  scenarioSelect.addEventListener('change', () => {
    if (scenarioSelect.value === CUSTOM) return;
    settings.scenario = scenarioSelect.value;
    settings.config = { ...DEFAULT_CONFIG, ...configFor(settings.scenario) };
    save();
    restart(true);
  });
  $('btn-edit').addEventListener('click', (e) => {
    editMode = !editMode;
    e.target.classList.toggle('on', editMode);
    e.target.textContent = editMode ? 'Bearbeiten beenden' : 'Netz auf der Karte bearbeiten';
    hint(editMode ? 'Bearbeiten: Bahnhof anklicken = Halt an/aus, Strecke anklicken = stilllegen/reaktivieren.' : '');
  });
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
    if (!editMode) {
      placeIncident(e.latlng);
      return;
    }
    const station = view.nearestStation(e.latlng);
    if (station) {
      changeConfig({ closedStations: toggle(settings.config.closedStations, station) });
      return;
    }
    const edge = view.nearestEdge(e.latlng);
    if (edge !== null) {
      const e2 = built.network.edges[edge];
      changeConfig({ closedEdges: toggle(settings.config.closedEdges, edgeKey(e2.a, e2.b)) });
    }
  });

  // --- Vergleich ---
  $('btn-compare').addEventListener('click', () => {
    const seeds = Math.min(30, Math.max(1, Math.floor(Number($('compare-seeds').value)) || 1));
    const ids = [$('compare-a').value, $('compare-b').value];
    const names = ['compare-a', 'compare-b'].map((id) => $(id).selectedOptions[0].text);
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
        `${seeds} Läufe je Szenario, 05:00–24:00, ${fmt(settings.rate, 1)} Zufallsstörungen/h, gleiche Störungsfolge je Seed. Mittelwert (min–max).`;
      renderComparison(names, data.results);
    };
    worker.onerror = (err) => {
      $('btn-compare').disabled = false;
      $('compare-status').textContent = `Fehler: ${err.message}`;
    };
    worker.postMessage({ base, configs: ids.map(configFor), seeds, rate: settings.rate });
  });

  function renderComparison(names, results) {
    const value = (key, x) => (key === 'punctuality' || key === 'secondaryShare' ? pct(x) : fmt(x, key === 'avgArrivalDelay' ? 1 : 0));
    const head = document.createElement('tr');
    for (const text of ['', ...names]) {
      const th = document.createElement('th');
      th.textContent = text;
      head.append(th);
    }
    const rows = Object.entries(COMPARE_METRICS).map(([key, label]) => {
      const tr = document.createElement('tr');
      const th = document.createElement('th');
      th.textContent = label;
      tr.append(th);
      for (const r of results) {
        const td = document.createElement('td');
        const s = r[key];
        td.innerHTML = `${value(key, s.mean)}<small>${value(key, s.min)}–${value(key, s.max)}</small>`;
        tr.append(td);
      }
      return tr;
    });
    $('compare-table').replaceChildren(head, ...rows);
  }

  restart(false);
  requestAnimationFrame(frame);
}

main().catch((err) => {
  document.body.insertAdjacentHTML('afterbegin', `<p class="fatal">Fehler beim Laden: ${err.message}. Die Seite muss über einen Webserver geöffnet werden (z. B. <code>python3 -m http.server</code>).</p>`);
  throw err;
});
