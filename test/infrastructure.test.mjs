import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyConfig, resolveScenario, DEFAULT_CONFIG } from '../js/infrastructure.js';
import { generateTrains } from '../js/trains.js';
import { Simulation } from '../js/simulation.js';
import { runScenario } from '../js/compare.js';
import { readBase } from './helpers.mjs';

const base = readBase();
const scenarios = JSON.parse(readFileSync(new URL('../data/scenarios.json', import.meta.url), 'utf8'));
const config = (patch) => ({ ...DEFAULT_CONFIG, ...patch });
const ref = applyConfig(base, DEFAULT_CONFIG);
const typeOf = new Map(base.lines.map((l) => [l.id, l.type]));

test('Referenzkonfiguration übernimmt alle Fahrten mit den Planzeiten der Fahrplandaten', () => {
  assert.equal(ref.trips.length, base.trips.length);
  const byId = new Map(base.trips.map((t) => [t.id, t]));
  for (const tpl of ref.trips) {
    const times = byId.get(tpl.id).times;
    const stops = tpl.nodes.map((n, i) => i).filter((i) => tpl.nodes[i].stop);
    assert.equal(tpl.dep[stops[0]], times[0]);
    assert.equal(tpl.arr[stops[stops.length - 1]], times[times.length - 1]);
    // Durchfahrten liegen zeitlich zwischen den umgebenden Halten.
    for (let i = 1; i < tpl.nodes.length; i++) assert.ok(tpl.arr[i] >= tpl.dep[i - 1] - 1e-9, `${tpl.id} Knoten ${i}`);
  }
});

test('Fahrten befahren nur Abschnitte zwischen ihren aufeinanderfolgenden Knoten', () => {
  for (const tpl of ref.trips) {
    tpl.legs.forEach((leg, i) => {
      const e = ref.network.edges[leg.edge];
      const [from, to] = leg.dir === 0 ? [e.a, e.b] : [e.b, e.a];
      assert.deepEqual([from, to], [tpl.nodes[i].station, tpl.nodes[i + 1].station]);
    });
  }
});

test('stillgelegter Abschnitt teilt die Fahrt, Teilstücke behalten die Planzeiten', () => {
  // Abschnitt aus der Mitte einer ICE-Fahrt
  const tpl = ref.trips.find((t) => t.type === 'ICE' && t.legs.length > 10);
  const once = (i) => tpl.legs.filter((l) => l.edge === tpl.legs[i].edge).length === 1; // nicht bei Kopfbahnhof-Wende
  let k = Math.floor(tpl.legs.length / 2);
  while (!once(k)) k++;
  const key = ref.network.edges[tpl.legs[k].edge].key;
  const cut = applyConfig(base, config({ closedEdges: [key] }));
  const pieces = cut.trips.filter((t) => t.id.startsWith(`${tpl.id}.`));
  assert.equal(pieces.length, 2);
  assert.equal(pieces[0].nodes[pieces[0].nodes.length - 1].station, tpl.nodes[k].station);
  assert.equal(pieces[1].nodes[0].station, tpl.nodes[k + 1].station);
  assert.ok(pieces[1].nodes[0].stop && pieces[0].nodes[pieces[0].nodes.length - 1].stop);
  assert.equal(pieces[1].dep[0], tpl.dep[k + 1]);
  assert.ok(cut.network.edges.find((e) => e.key === key).closed);
});

test('Bahnhof ohne Halt wird ohne Haltezeit durchfahren, als Endpunkt bleibt der Halt', () => {
  const tpl = ref.trips.find((t) => t.nodes.filter((n) => n.stop).length > 3);
  const first = tpl.nodes[0].station;
  const middle = tpl.nodes.findIndex((n, i) => i > 0 && n.stop);
  const changed = applyConfig(base, config({ closedStations: [first, tpl.nodes[middle].station] })).trips.find((t) => t.id === tpl.id);
  assert.equal(changed.nodes[0].stop, true);
  assert.equal(changed.nodes[middle].stop, false);
  assert.equal(changed.dep[middle], changed.arr[middle]);
});

test('Ausdünnung behält den eingestellten Anteil der Fahrten', () => {
  const share = applyConfig(base, config({ keepShare: 0.6 })).trips.length / ref.trips.length;
  assert.ok(share > 0.55 && share < 0.66, `share=${share}`);
});

test('Hauptachsen-Szenario legt genau die Abschnitte ohne ICE-Fahrt still', () => {
  const cfg = resolveScenario({ config: {}, rules: { mainAxesOnly: true } }, base);
  const closed = new Set(cfg.closedEdges);
  const ice = new Set();
  for (const t of base.trips) if (typeOf.get(t.line) === 'ICE') for (const e of t.legs) ice.add(e);
  assert.ok(closed.size > 0);
  ref.network.edges.forEach((e) => assert.equal(closed.has(e.key), !ice.has(e.index), e.key));
});

test('Umläufe verbinden nur Fahrten derselben Linie am selben Bahnhof', () => {
  const trains = generateTrains(ref.trips, 0, 5 * 60);
  const linked = trains.filter((tr) => tr.vehicleFrom);
  assert.ok(linked.length > 0);
  for (const tr of linked) {
    const prev = tr.vehicleFrom;
    assert.equal(prev.line, tr.line);
    assert.equal(prev.nodes[prev.nodes.length - 1].station, tr.nodes[0].station);
    assert.ok(tr.dep[0] >= prev.arr[prev.arr.length - 1]);
    assert.ok(trains.includes(prev), 'keine Verknüpfung zu einer weggelassenen Fahrt');
  }
});

test('gleicher Seed ergibt dieselbe Störungsfolge in unterschiedlichen Netzen', () => {
  const stream = (cfg) => {
    const sim = new Simulation({ ...applyConfig(base, cfg), seed: 3, randomIncidentsPerHour: 4 });
    sim.run(10 * 60);
    return sim.incidents.map((i) => `${i.type}@${i.start}:${i.edges.map((e) => e.edge).join(',')}`);
  };
  assert.deepEqual(stream(DEFAULT_CONFIG), stream(resolveScenario(scenarios.find((s) => s.id === 'maximal'), base)));
});

test('Szenarienvergleich liefert Mittelwert, Minimum und Maximum', () => {
  const r = runScenario(base, DEFAULT_CONFIG, { seeds: 2, rate: 2, until: 9 * 60 });
  assert.ok(r.punctuality.min <= r.punctuality.mean && r.punctuality.mean <= r.punctuality.max);
  assert.ok(r.trains.mean > 0);
});
