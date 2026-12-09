// Regeln, die mit Eingleisigkeit, Anschlüssen, Umleitungen, Störungszuordnung und Wiederholung dazukamen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildNetwork } from '../js/network.js';
import { Simulation, DT } from '../js/simulation.js';
import { createIncident } from '../js/incidents.js';
import { computeMetrics } from '../js/metrics.js';
import { applyConfig, DEFAULT_CONFIG } from '../js/infrastructure.js';

// Dreieck A – B – C mit direkter Verbindung A – C (90 km). Alle Abschnitte 160 km/h.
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
const trip = (id, route, first, extra = {}) => ({
  id, type: 'RE', name: id, route, interval: 1440, first, last: first, offset: [0, 1440], ...extra
});
const done = (sim) => {
  const list = [];
  const arrive = sim.arrive.bind(sim);
  sim.arrive = (tr, time, es) => {
    arrive(tr, time, es);
    if (tr.state === 'done') list.push(tr);
  };
  return list;
};

test('eingleisiger Engpass: Gegenzüge sind nie gleichzeitig darin', () => {
  const geo = [{ a: 'A', b: 'B', km: 80, profile: [[30, 160, 2], [20, 160, 1], [30, 160, 2]], geometry: [[52.0, 10.0], [51.5, 10.5]] }];
  const network = buildNetwork(stations.slice(0, 2), [{ a: 'A', b: 'B' }], geo);
  assert.deepEqual(network.edges[0].singleTrack, [{ start: 30, end: 50 }]);
  // Hin- und Rückfahrt starten gleichzeitig und treffen sich mitten im Engpass.
  const sim = new Simulation({ network, lines: [trip('X', ['A', 'B'], '06:00', { offset: [0, 0] })] });
  const finished = done(sim);
  while (sim.t < 8 * 60) {
    sim.step();
    const s = sim.edgeState[0].single[0];
    const dirs = new Set(s.inside.map((tr) => tr.legs[tr.i].dir));
    assert.ok(dirs.size <= 1, `beide Richtungen im Engpass um ${sim.t}`);
  }
  assert.equal(finished.length, 2);
  assert.ok(finished.some((tr) => tr.lostSecondary > 5), 'ein Zug wartet vor dem Engpass');
});

test('Anschluss: Zug wartet bis zur Wartezeit, danach gilt der Anschluss als verpasst', () => {
  const network = buildNetwork(stations, routes, geometry);
  // F: A → B, an B ca. 06:32. D: B → C, ab B 06:40 (Übergang 8 min).
  const lines = [trip('F', ['A', 'B'], '06:00'), trip('D', ['B', 'C'], '06:40')];
  const sim = new Simulation({ network, lines, connectionWait: 3 });
  const finished = done(sim);
  sim.run(6 * 60 + 1);
  const feeder = sim.active.find((tr) => tr.line === 'F');
  const inc = createIncident(sim, 'late', { train: feeder.id });
  inc.end = sim.t + 20; // F kommt ca. 06:53 an
  feeder.holdUntil = inc.end;
  sim.run(9 * 60);
  const d = finished.find((tr) => tr.line === 'D');
  assert.equal(sim.stats.connections, 1);
  assert.equal(sim.stats.lostConnections, 1);
  assert.equal(inc.impact.lostConnections, 1);
  assert.ok(Math.abs(d.lostSecondary - 3) <= DT + 1e-9, `lostSecondary=${d.lostSecondary}`);
  assert.ok(inc.impact.trains.has(d.id), 'Wartezeit wird der Störung des Zubringers zugeschrieben');
});

test('Anschluss wird bei kleiner Verspätung des Zubringers gehalten', () => {
  const network = buildNetwork(stations, routes, geometry);
  const lines = [trip('F', ['A', 'B'], '06:00'), trip('D', ['B', 'C'], '06:40')];
  const sim = new Simulation({ network, lines, connectionWait: 10 });
  sim.run(6 * 60 + 1);
  const feeder = sim.active.find((tr) => tr.line === 'F');
  const inc = createIncident(sim, 'late', { train: feeder.id });
  inc.end = sim.t + 6; // F ca. 06:39 an B, Übergang bis 06:44
  feeder.holdUntil = inc.end;
  sim.run(9 * 60);
  assert.equal(sim.stats.connections, 1);
  assert.equal(sim.stats.lostConnections, 0);
});

test('Umleitung um einen lange gesperrten Abschnitt', () => {
  const network = buildNetwork(stations, routes, geometry);
  const sim = new Simulation({ network, lines: [trip('X', ['A', 'C'], '06:00')] });
  const finished = done(sim);
  sim.run(6 * 60 - DT);
  const inc = createIncident(sim, 'switch', { edge: 2 });
  inc.end = sim.t + 120;
  sim.run(9 * 60);
  const tr = finished[0];
  assert.deepEqual(tr.nodes.map((n) => n.station), ['A', 'B', 'C']);
  assert.equal(tr.nodes[1].stop, false);
  assert.equal(inc.impact.rerouted, 1);
  // Umweg ca. 64 min statt 120 min Warten plus 36 min Fahrt.
  assert.ok(tr.arrivedAt - 6 * 60 < 70, `Ankunft ${tr.arrivedAt}`);
});

test('ohne Umleitung wartet der Zug die Sperrung ab', () => {
  const network = buildNetwork(stations, routes, geometry);
  const sim = new Simulation({ network, lines: [trip('X', ['A', 'C'], '06:00')], reroute: false });
  const finished = done(sim);
  sim.run(6 * 60 - DT);
  createIncident(sim, 'switch', { edge: 2 }).end = sim.t + 120;
  sim.run(10 * 60);
  assert.deepEqual(finished[0].nodes.map((n) => n.station), ['A', 'C']);
});

test('Folgeverspätung wird der auslösenden Störung zugeschrieben, danach Erholung', () => {
  const network = buildNetwork(stations, routes, geometry);
  const lines = [trip('LEAD', ['A', 'B'], '06:00'), trip('FOLLOW', ['A', 'B'], '06:05')];
  const sim = new Simulation({ network, lines, reroute: false });
  const finished = done(sim);
  sim.run(6 * 60 + 1);
  const lead = sim.active.find((tr) => tr.line === 'LEAD');
  const inc = createIncident(sim, 'late', { train: lead.id });
  inc.end = sim.t + 20;
  lead.holdUntil = inc.end;
  sim.run(10 * 60);
  const follow = finished.find((tr) => tr.line === 'FOLLOW');
  assert.ok(follow.lostSecondary > 5);
  assert.ok(follow.causes.get(inc.id) > 5, `causes=${follow.causes.get(inc.id)}`);
  assert.ok(inc.impact.trains.has(follow.id) && inc.impact.trains.has(lead.id));
  assert.ok(inc.recoveredAt !== null && inc.recoveredAt >= inc.end);
});

test('aufgezeichnete manuelle Störung ergibt bei Wiederholung denselben Ablauf', () => {
  const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), 'utf8'));
  const base = { stations: read('stations.json'), routes: read('routes.json'), geometry: read('geometry.json'), lines: read('timetable.json') };
  const options = { ...applyConfig(base, DEFAULT_CONFIG), seed: 7, randomIncidentsPerHour: 3 };
  const live = new Simulation(options);
  live.run(8 * 60);
  const entry = { t: live.t, type: 'switch', target: { station: 'HH' } };
  live.trigger(entry.type, entry.target);
  live.run(14 * 60);
  const replay = new Simulation({ ...options, manual: [entry] });
  replay.run(14 * 60);
  assert.deepEqual(computeMetrics(replay), computeMetrics(live));
  assert.deepEqual(replay.incidents.map((i) => [i.type, i.start, i.end]), live.incidents.map((i) => [i.type, i.start, i.end]));
  // Zufallsstörungen bleiben dieselben wie ohne manuelle Störung.
  const plain = new Simulation(options);
  plain.run(14 * 60);
  const random = (sim) => sim.incidents.filter((i) => !i.manual).map((i) => [i.type, i.start]);
  assert.deepEqual(random(live), random(plain));
});

test('stillgelegter Abschnitt: Linie fährt mit rerouteClosed über den Umweg', () => {
  const base = { stations, routes, geometry, lines: [trip('X', ['A', 'C'], '06:00')] };
  const closed = { ...DEFAULT_CONFIG, closedEdges: ['A|C'] };
  assert.equal(applyConfig(base, closed).lines.length, 0);
  const { lines } = applyConfig(base, { ...closed, rerouteClosed: true });
  assert.deepEqual(lines.map((l) => l.route), [['A', '-B', 'C']]);
});
