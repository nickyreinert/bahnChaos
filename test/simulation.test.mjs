import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildNetwork } from '../js/network.js';
import { Simulation, HEADWAY_MIN, DT } from '../js/simulation.js';
import { createIncident } from '../js/incidents.js';
import { computeMetrics } from '../js/metrics.js';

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
const line = (id, type, first, extra = {}) => ({
  id, type, name: id, route: ['A', 'B', 'C'], interval: 1440, first, last: first, offset: [0, 1440], ...extra
});

function finished(sim, lineId) {
  return sim.lastDone.find((tr) => tr.line === lineId);
}

function makeSim(lines, opts = {}) {
  const network = buildNetwork(stations, routes, geometry);
  const sim = new Simulation({ network, lines, start: 5 * 60, ...opts });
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
  const sim = makeSim([line('X', 'RE', '06:00')]);
  sim.run(10 * 60);
  const tr = finished(sim, 'X');
  assert.ok(tr);
  assert.equal(tr.delay, 0);
  assert.equal(tr.lostPrimary + tr.lostSecondary, 0);
});

test('Streckensperrung erzeugt Primärverspätung in Sperrdauer', () => {
  const sim = makeSim([line('X', 'RE', '06:00')]);
  sim.run(6 * 60 - DT);
  const inc = createIncident(sim, 'switch', { edge: 0 });
  inc.end = sim.t + 30;
  sim.run(10 * 60);
  const tr = finished(sim, 'X');
  assert.ok(tr.lostPrimary >= 29 && tr.lostPrimary <= 31, `lostPrimary=${tr.lostPrimary}`);
  assert.equal(tr.lostSecondary, 0);
  // Fahrzeitreserve holt einen Teil auf, aber nicht 30 Minuten.
  assert.ok(tr.delay > 20 && tr.delay <= 30.5, `delay=${tr.delay}`);
});

test('Verspätung pflanzt sich als Folgeverspätung auf nachfolgenden Zug fort', () => {
  const sim = makeSim([line('LEAD', 'RE', '06:00'), line('FOLLOW', 'ICE', '06:05')]);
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
  const sim = makeSim([line('X', 'RE', '06:00', { last: '08:00', offset: [0, 75] })]);
  sim.run(6 * 60 + 1);
  const out = sim.active.find((tr) => tr.line === 'X');
  createIncident(sim, 'late', { train: out.id });
  sim.run(14 * 60);
  const back = sim.lastDone.find((tr) => tr.line === 'X' && tr !== out);
  assert.equal(back.vehicleFrom, out);
  assert.ok(back.lostSecondary > 0, `lostSecondary=${back.lostSecondary}`);
  assert.equal(back.lostPrimary, 0);
});

test('Mindestzugfolgezeit wird eingehalten', () => {
  const sim = makeSim([line('X1', 'RE', '06:00'), line('X2', 'RE', '06:00')]);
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
  const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), 'utf8'));
  const runOnce = () => {
    const network = buildNetwork(read('stations.json'), read('routes.json'), read('geometry.json'));
    const sim = new Simulation({ network, lines: read('timetable.json'), seed: 42, randomIncidentsPerHour: 4 });
    sim.run(14 * 60);
    return computeMetrics(sim);
  };
  assert.deepEqual(runOnce(), runOnce());
});

test('Referenznetz läuft ohne Störungen konfliktfrei', () => {
  const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), 'utf8'));
  const network = buildNetwork(read('stations.json'), read('routes.json'), read('geometry.json'));
  const sim = new Simulation({ network, lines: read('timetable.json') });
  sim.run(24 * 60);
  const m = computeMetrics(sim);
  assert.equal(m.punctuality, 1);
  assert.ok(sim.stats.lostSecondary < 1, `lostSecondary=${sim.stats.lostSecondary}`);
});
