// Verdrahtung: Daten laden, Simulation takten, Oberfläche aktualisieren.
import { buildNetwork } from './network.js';
import { Simulation, DT } from './simulation.js';
import { createIncident, INCIDENT_TYPES } from './incidents.js';
import { computeStatus, computeMetrics } from './metrics.js';
import { formatTime, DAY } from './trains.js';
import { createMap } from './map.js';

const SETTINGS_KEY = 'bahnchaos.settings';
const STATUS_INTERVAL_MS = 500; // Farben und Kennzahlen seltener als Zugpositionen aktualisieren
const MAX_FRAME_S = 0.25; // verhindert Zeitsprünge nach inaktivem Tab
const LOG_LENGTH = 12;

async function loadJson(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
}

const $ = (id) => document.getElementById(id);
const fmt = (n, digits = 0) => n.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const pct = (x) => `${fmt(x * 100, 1)} %`;

async function main() {
  const [stations, routes, geometry, lines, germany] = await Promise.all(
    ['stations', 'routes', 'geometry', 'timetable', 'germany'].map((name) => loadJson(`data/${name}.json`))
  );
  const network = buildNetwork(stations, routes, geometry);
  const view = createMap($('map'), { germany, network });
  const lineName = new Map(lines.map((l) => [l.id, l.name]));

  const settings = { speed: 5, rate: 2, seed: 1, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') };
  const save = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));

  let sim;
  let running = true;
  let carry = 0;
  let lastFrame = performance.now();
  let lastRefresh = 0;

  function restart() {
    sim = new Simulation({ network, lines, seed: settings.seed, randomIncidentsPerHour: settings.rate });
    carry = 0;
    refresh();
  }

  function incidentText(inc) {
    const place = inc.train
      ? `${lineName.get(inc.line)} (ab ${inc.train.split('-').pop()})`
      : inc.place;
    const until = inc.end > inc.start ? ` bis ${formatTime(inc.end)}` : '';
    return `${formatTime(inc.start)} ${inc.label} · ${place}${until}`;
  }

  function refresh() {
    const status = computeStatus(sim);
    const m = computeMetrics(sim, status);
    view.setStatus(status);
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
    const log = $('incident-log');
    log.replaceChildren(...sim.incidents.slice(-LOG_LENGTH).reverse().map((inc) => {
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

  // Steuerung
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
    restart();
  });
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
  $('btn-random-incident').addEventListener('click', () => {
    if (!createIncident(sim, typeSelect.value)) $('incident-hint').textContent = 'Kein Zug unterwegs.';
    refresh();
  });
  view.map.on('click', (e) => {
    const typeKey = typeSelect.value;
    const target = INCIDENT_TYPES[typeKey].target;
    let incident = null;
    if (target === 'edge') {
      const edge = view.nearestEdge(e.latlng);
      if (edge !== null) incident = createIncident(sim, typeKey, { edge });
    } else if (target === 'area') {
      incident = createIncident(sim, typeKey, { lat: e.latlng.lat, lon: e.latlng.lng });
    } else {
      const train = view.nearestTrain(sim, e.latlng);
      if (train) incident = createIncident(sim, typeKey, { train });
    }
    $('incident-hint').textContent = incident
      ? `Ausgelöst: ${incidentText(incident)}`
      : `Kein Ziel getroffen – ${target === 'edge' ? 'näher an eine Strecke' : 'näher an einen Zug'} klicken.`;
    refresh();
  });

  restart();
  requestAnimationFrame(frame);
}

main().catch((err) => {
  document.body.insertAdjacentHTML('afterbegin', `<p class="fatal">Fehler beim Laden: ${err.message}. Die Seite muss über einen Webserver geöffnet werden (z. B. <code>python3 -m http.server</code>).</p>`);
  throw err;
});
