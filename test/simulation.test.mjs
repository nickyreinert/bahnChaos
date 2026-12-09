import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildNetwork } from '../js/network.js';
import { Simulation, HEADWAY_MIN, DT } from '../js/simulation.js';
import { createIncident } from '../js/incidents.js';
import { computeMetrics } from '../js/metrics.js';
import { applyConfig, DEFAULT_CONFIG } from '../js/infrastructure.js';
import { templates, readBase, blockEdge } from './helpers.mjs';

// Kleines Testnetz: A – B – C, je 80 km mit 160 km/h.
const stations = [
  { id: 'A', name: 'A', lat: 52.0, lon: 10.0, category: 1 },
  { id: 'B', name: 'B', lat: 51.5, lon: 10.0, category: 1 },
  { id: 'C', name: 'C', lat: 51.0, lon: 10.0, category: 1 }
];
const routes = [{ a: 'A', b: 'B' }, { a: 'B', b: 'C' }];
const geometry = [
  { a: 'A', b: 'B', km: 80, profile: [[80, 160]], geometry: [[52.0, 10.0], [51.5, 10.0]] },
  { a: 'B', b: 'C', km: 80, profile: [[80, 160]], geometry: [[51.5, 10.0], [51.0, 10.0]] }
];
const network = buildNetwork(stations, routes, geometry);
// Fahrt A → B → C; start in Minuten.
const line = (id, type, start, route = ['A', 'B', 'C'], lineId = id) => [id, route, type, start, lineId];

function finished(sim, lineId) {
  return sim.lastDone.find((tr) => tr.line === lineId);
}

function makeSim(specs, opts = {}) {
  const sim = new Simulation({ network, trips: templates(network, specs), start: 5 * 60, ...opts });
  // Fertige Züge für die Prüfungen festhalten.
  sim.lastDone = [];
  const arrive = sim.arrive.bind(sim);
  sim.arrive = (tr, time, es) => {
    arrive(tr, time, es);
    if (tr.state === 'done') sim.lastDone.push(tr);
  };
  return sim;
}

test('ungestörter Zug kommt pünktlich an', () => {
  const sim = makeSim([line('X', 'RE', 360)]);
  sim.run(10 * 60);
  const tr = finished(sim, 'X');
  assert.ok(tr);
  assert.equal(tr.delay, 0);
  assert.equal(tr.lostPrimary + tr.lostSecondary, 0);
});

test('Streckensperrung erzeugt Primärverspätung in Sperrdauer', () => {
  const sim = makeSim([line('X', 'RE', 360)]);
  sim.run(6 * 60 - DT);
  const inc = blockEdge(sim, 0);
  inc.end = sim.t + 30;
  sim.run(10 * 60);
  const tr = finished(sim, 'X');
  assert.ok(tr.lostPrimary >= 29 && tr.lostPrimary <= 31, `lostPrimary=${tr.lostPrimary}`);
  assert.equal(tr.lostSecondary, 0);
  // Fahrzeitreserve holt einen Teil auf, aber nicht 30 Minuten.
  assert.ok(tr.delay > 20 && tr.delay <= 30.5, `delay=${tr.delay}`);
});

test('Verspätung pflanzt sich als Folgeverspätung auf nachfolgenden Zug fort', () => {
  const sim = makeSim([line('LEAD', 'RE', 360), line('FOLLOW', 'ICE', 365)]);
  sim.run(6 * 60 + 1);
  const lead = sim.active.find((tr) => tr.line === 'LEAD');
  createIncident(sim, 'late', { train: lead.id });
  sim.run(12 * 60);
  const follow = finished(sim, 'FOLLOW');
  assert.ok(follow.lostSecondary > 5, `lostSecondary=${follow.lostSecondary}`);
  assert.equal(follow.lostPrimary, 0);
});

test('Rückfahrt wartet auf verspätetes Fahrzeug der Hinfahrt (Umlauf)', () => {
  // Hinfahrt 06:00, Ankunft C ca. 07:05, Rückfahrt 07:15 mit demselben Fahrzeug (RE-Wendezeit 5 min).
  const sim = makeSim([line('X', 'RE', 360, ['A', 'B', 'C'], 'X'), line('Y', 'RE', 435, ['C', 'B', 'A'], 'X')]);
  sim.run(6 * 60 + 1);
  const out = sim.active.find((tr) => tr.line === 'X');
  createIncident(sim, 'late', { train: out.id });
  sim.run(14 * 60);
  const back = sim.lastDone.find((tr) => tr.line === 'X' && tr !== out);
  assert.equal(back.vehicleFrom, out);
  assert.ok(back.lostSecondary > 0, `lostSecondary=${back.lostSecondary}`);
  assert.equal(back.lostPrimary, 0);
});

test('Disposition: Zug endet nach DISPATCH_WAIT vor gesperrtem Abschnitt, Folgefahrt mit Ersatzfahrzeug', () => {
  // Hinfahrt A → C ab 06:00, Rückfahrt C → A ab 07:15 mit demselben Fahrzeug; B – C von 06:00 bis 07:40 gesperrt.
  const sim = makeSim([line('X', 'RE', 360, ['A', 'B', 'C'], 'X'), line('Y', 'RE', 435, ['C', 'B', 'A'], 'X')]);
  sim.run(6 * 60 - DT);
  const inc = blockEdge(sim, 1);
  inc.end = sim.t + 100;
  let x = null;
  while (sim.t < 12 * 60) {
    x ??= sim.active.find((tr) => tr.nodes[0].station === 'A') ?? null;
    sim.step();
  }
  const back = sim.lastDone.find((tr) => tr.nodes[0].station === 'C');
  assert.equal(x.state, 'cancelled');
  assert.equal(x.i, 1); // endet in B
  assert.equal(sim.stats.shortened, 1);
  assert.ok(back.arrivedAt < 9 * 60, `Rückfahrt an ${back.arrivedAt}`);
});

test('Mindestzugfolgezeit wird eingehalten', () => {
  const sim = makeSim([line('X1', 'RE', 360), line('X2', 'RE', 360)]);
  const entries = [];
  while (sim.t < 7 * 60) {
    sim.step();
    for (const tr of sim.active) {
      if (tr.state === 'run' && tr.i === 0 && !entries.some((e) => e.id === tr.id)) entries.push({ id: tr.id, t: sim.t });
    }
  }
  assert.equal(entries.length, 2);
  assert.ok(entries[1].t - entries[0].t >= HEADWAY_MIN);
});

test('gleicher Seed ergibt identischen Lauf mit Zufallsstörungen', () => {
  const built = applyConfig(readBase(), DEFAULT_CONFIG);
  const runOnce = () => {
    const sim = new Simulation({ ...built, seed: 42, randomIncidentsPerHour: 4 });
    sim.run(12 * 60);
    return computeMetrics(sim);
  };
  assert.deepEqual(runOnce(), runOnce());
});

// Mit dem echten Fahrplan entstehen auch ohne Störungen Konflikte (Modellartefakte, siehe README).
// Geprüft wird, dass kein Zug dauerhaft blockiert und alle Fahrten des Tages ankommen.
test('Referenznetz ohne Störungen: keine Blockade, alle Fahrten bis 23 Uhr kommen an', () => {
  const sim = new Simulation(applyConfig(readBase(), DEFAULT_CONFIG));
  sim.run(24 * 60);
  const stuck = sim.active.filter((tr) => tr.arr[tr.arr.length - 1] < 23 * 60);
  assert.deepEqual(stuck.map((tr) => tr.id), []);
  assert.equal(sim.stats.lostPrimary, 0);
  assert.ok(computeMetrics(sim).punctuality > 0.95);
});
