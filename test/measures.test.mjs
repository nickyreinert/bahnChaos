// Fahrplanmaßnahmen (Ausdünnung je Linie, Takt, Fahrzeitreserve, Wendepuffer) und Wirkung der Störungsarten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildNetwork } from '../js/network.js';
import { Simulation, DT } from '../js/simulation.js';
import { createIncident, applyIncidentEffects, INCIDENT_TYPES } from '../js/incidents.js';
import { generateTrains, TRAIN_TYPES } from '../js/trains.js';
import { applyConfig, DEFAULT_CONFIG } from '../js/infrastructure.js';
import { templates, plannedTrip } from './helpers.mjs';

// Dreieck A – B – C mit direkter Verbindung A – C. Alle Abschnitte zweigleisig, 160 km/h.
const stations = [
  { id: 'A', name: 'A', lat: 52.0, lon: 10.0, category: 1 },
  { id: 'B', name: 'B', lat: 51.5, lon: 10.5, category: 1 },
  { id: 'C', name: 'C', lat: 51.0, lon: 10.0, category: 1 }
];
const geometry = [
  { a: 'A', b: 'B', km: 80, profile: [[80, 160]], geometry: [[52.0, 10.0], [51.5, 10.5]] },
  { a: 'B', b: 'C', km: 80, profile: [[80, 160]], geometry: [[51.5, 10.5], [51.0, 10.0]] },
  { a: 'A', b: 'C', km: 90, profile: [[90, 160]], geometry: [[52.0, 10.0], [51.0, 10.0]] }
];
const routes = [{ a: 'A', b: 'B' }, { a: 'B', b: 'C' }, { a: 'A', b: 'C' }];
const network = buildNetwork(stations, routes, geometry);
const base = (trips, lines) => ({ stations, routes, geometry, lines, trips });
const re = (id) => ({ id, type: 'RE', name: id });

test('Ausdünnung je Linie betrifft nur diese Linie', () => {
  const trips = [];
  for (let k = 0; k < 4; k++) {
    trips.push(plannedTrip(network, `L1-${k}`, ['A', 'C'], 'RE', 360 + 60 * k, 'L1'));
    trips.push(plannedTrip(network, `L2-${k}`, ['A', 'C'], 'RE', 360 + 60 * k, 'L2'));
  }
  const built = applyConfig(base(trips, [re('L1'), re('L2')]), { ...DEFAULT_CONFIG, lineShare: { L1: 0.5 } });
  assert.equal(built.trips.filter((t) => t.line === 'L1').length, 2);
  assert.equal(built.trips.filter((t) => t.line === 'L2').length, 4);
});

test('Takt: Hauptrelation in beiden Richtungen, häufigster Laufweg, von erster bis letzter Abfahrt der Linie', () => {
  const trips = [
    plannedTrip(network, 'a', ['A', 'C'], 'RE', 360, 'L'),
    plannedTrip(network, 'b', ['A', 'B', 'C'], 'RE', 420, 'L'),
    plannedTrip(network, 'c', ['A', 'C'], 'RE', 540, 'L'),
    plannedTrip(network, 'd', ['C', 'A'], 'RE', 400, 'L'),
    plannedTrip(network, 'e', ['A', 'B'], 'RE', 380, 'L') // Nebenrelation entfällt
  ];
  const built = applyConfig(base(trips, [re('L')]), { ...DEFAULT_CONFIG, lineInterval: { L: 30 } });
  const deps = [360, 390, 420, 450, 480, 510, 540];
  const dir = (from) => built.trips.filter((t) => t.nodes[0].station === from);
  assert.equal(built.trips.length, 14);
  assert.deepEqual(dir('A').map((t) => t.dep[0]), deps);
  assert.deepEqual(dir('C').map((t) => t.dep[0]), deps);
  const run = trips[0].times[1] - trips[0].times[0];
  for (const t of dir('A')) {
    assert.deepEqual(t.nodes.map((n) => n.station), ['A', 'C']);
    assert.ok(Math.abs(t.arr[1] - t.dep[0] - run) < 1e-9);
  }
});

test('Fahrzeitreserve verlängert die Fahrzeiten anteilig, Haltezeiten bleiben', () => {
  const trip = plannedTrip(network, 'X', ['A', 'B', 'C'], 'RE', 360);
  const plain = applyConfig(base([trip], [re('X')]), DEFAULT_CONFIG).trips[0];
  const more = applyConfig(base([trip], [re('X')]), { ...DEFAULT_CONFIG, runReserve: 0.1 }).trips[0];
  const run = plain.arr[1] - plain.dep[0] + plain.arr[2] - plain.dep[1];
  assert.equal(more.dep[0], plain.dep[0]);
  assert.ok(Math.abs(more.arr[2] - plain.arr[2] - 0.1 * run) < 1e-9);
  assert.ok(Math.abs(more.dep[1] - more.arr[1] - (plain.dep[1] - plain.arr[1])) < 1e-9);
});

test('Wendepuffer: kürzere Wende bekommt ein eigenes Fahrzeug', () => {
  const [out] = templates(network, [['X1', ['A', 'B'], 'RE', 360, 'X']]);
  const back = out.arr[1] + TRAIN_TYPES.RE.turnaround + 3;
  const tpls = [out, ...templates(network, [['X2', ['B', 'A'], 'RE', back, 'X']])];
  const linked = (buffer) => generateTrains(tpls, 0, -Infinity, buffer).find((tr) => tr.id === 'X2-0').vehicleFrom;
  assert.ok(linked(0));
  assert.equal(linked(5), null);
});

test('Notarzteinsatz: zweigleisiger Abschnitt wird eingleisig, Wartezeit gehört der Störung', () => {
  const sim = new Simulation({ network, trips: templates(network, [['X', ['A', 'B'], 'RE', 360], ['Y', ['B', 'A'], 'RE', 360]]) });
  sim.run(6 * 60 - DT);
  const inc = createIncident(sim, 'medical', { edge: 0 });
  inc.end = sim.t + 120;
  assert.deepEqual(inc.edges[0].effect, { singleTrack: true });
  while (sim.t < 8 * 60) {
    sim.step();
    const s = sim.edgeState[0].singleTrack;
    if (s) assert.ok(new Set(s.inside.map((tr) => tr.legs[tr.i].dir)).size <= 1, `beide Richtungen um ${sim.t}`);
  }
  assert.equal(sim.edgeState[0].blocked, false);
  assert.ok(inc.impact.delay > 20, `delay=${inc.impact.delay}`);
});

test('Notarzteinsatz auf überwiegend eingleisigem Abschnitt sperrt ihn', () => {
  const geo = [{ a: 'A', b: 'B', km: 80, profile: [[80, 160, 1]], geometry: [[52.0, 10.0], [51.5, 10.5]] }];
  const single = buildNetwork(stations.slice(0, 2), [{ a: 'A', b: 'B' }], geo);
  const sim = new Simulation({ network: single, trips: [] });
  assert.deepEqual(createIncident(sim, 'medical', { edge: 0 }).edges[0].effect, { blocked: true });
});

// Zufallsquelle mit vorgegebener Zahlenfolge.
const scripted = (values) => () => values.shift();

test('Weichenstörung sperrt einen Abschnitt am Bahnhof, Stellwerksausfall alle Abschnitte im Bereich', () => {
  const sim = new Simulation({ network, trips: [] });
  // Bahnhof B: Abschnitte A – B (0) und B – C (1); zweite Zufallszahl wählt den Abschnitt.
  const sw = createIncident(sim, 'switch', { station: 'B' }, scripted([0.5, 0.6]));
  assert.deepEqual(sw.edges, [{ edge: 1, effect: { blocked: true } }]);
  assert.equal(sw.place, 'B Richtung C');
  const il = createIncident(sim, 'interlocking', { station: 'A' });
  assert.deepEqual(il.edges.map((e) => [e.edge, e.effect.blocked]), [[0, true], [2, true]]);
});

test('Dauer log-gleichverteilt zwischen min und max, Median = Wurzel aus min · max', () => {
  for (const [key, def] of Object.entries(INCIDENT_TYPES)) {
    if (!def.duration || def.target === 'train' || def.target === 'area') continue;
    const [min, max] = def.duration;
    for (const [u, expected] of [[0, min], [0.5, Math.sqrt(min * max)], [1, max]]) {
      const sim = new Simulation({ network, trips: [] });
      const inc = createIncident(sim, key, { edge: 0, station: key === 'switch' ? 'A' : undefined }, scripted([u, 0]));
      assert.ok(Math.abs(inc.end - inc.start - expected) < 1e-9, `${key} u=${u}: ${inc.end - inc.start}`);
    }
  }
});

test('Unwetter: gesperrte Abschnitte bleiben nach dem Unwetter für die Räumung gesperrt', () => {
  const sim = new Simulation({ network, trips: [] });
  const t0 = sim.t;
  // Dauer 60 min; A – B gesperrt, Räumung 120 min; B – C und A – C nur langsamer.
  const storm = createIncident(sim, 'storm', { station: 'A' }, scripted([0, 0, 0, 0.9, 0.5, 0.9, 0.5]));
  assert.deepEqual(storm.edges.map((x) => [x.edge, x.effect.blocked === true, x.end - t0]), [[0, true, 180], [1, false, 60], [2, false, 60]]);
  assert.equal(storm.end - t0, 180);
  sim.t = t0 + 30;
  applyIncidentEffects(sim);
  assert.equal(sim.edgeState[0].blocked, true);
  assert.equal(sim.edgeState[1].speedFactor, 0.5);
  sim.t = t0 + 90;
  applyIncidentEffects(sim);
  assert.equal(sim.edgeState[0].blocked, true);
  assert.equal(sim.edgeState[0].blockedUntil, t0 + 180);
  assert.equal(sim.edgeState[1].speedFactor, 1);
  sim.t = t0 + 180;
  applyIncidentEffects(sim);
  assert.equal(sim.edgeState[0].blocked, false);
});

test('Baum / Oberleitungsschaden sperrt einen Abschnitt', () => {
  const sim = new Simulation({ network, trips: [] });
  assert.deepEqual(createIncident(sim, 'tree', { edge: 1 }).edges, [{ edge: 1, effect: { blocked: true } }]);
});
