import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyConfig, resolveScenario, DEFAULT_CONFIG } from '../js/infrastructure.js';
import { generateTrains } from '../js/trains.js';
import { Simulation } from '../js/simulation.js';
import { runScenario } from '../js/compare.js';

const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), 'utf8'));
const base = { stations: read('stations.json'), routes: read('routes.json'), geometry: read('geometry.json'), lines: read('timetable.json') };
const config = (patch) => ({ ...DEFAULT_CONFIG, ...patch });

test('Referenzkonfiguration erzeugt denselben Fahrplan wie die Basisdaten', () => {
  const { network, lines } = applyConfig(base, DEFAULT_CONFIG);
  assert.equal(lines.length, base.lines.length);
  assert.equal(generateTrains(network, lines, 0).length, generateTrains(network, base.lines, 0).length);
});

test('stillgelegter Abschnitt teilt die Linie, Teilstücke behalten die Planzeiten', () => {
  // L01 Hamburg – München; Stilllegung Kassel-Wilhelmshöhe – Fulda.
  const ref = applyConfig(base, DEFAULT_CONFIG);
  const cut = applyConfig(base, config({ closedEdges: ['FFU|FKW'] }));
  const pieces = cut.lines.filter((l) => l.id.startsWith('L01.'));
  assert.deepEqual(pieces.map((l) => [l.route[0], l.route[l.route.length - 1]]), [['AH', 'FKW'], ['FFU', 'MH']]);
  const refTrain = generateTrains(ref.network, ref.lines, 0).find((t) => t.line === 'L01' && t.id.startsWith('L01-0-'));
  const piece2 = generateTrains(cut.network, cut.lines, 0).find((t) => t.line === 'L01.2' && t.id.startsWith('L01.2-0-'));
  const fulda = refTrain.nodes.findIndex((n) => n.station === 'FFU');
  assert.ok(Math.abs(piece2.dep[0] - refTrain.dep[fulda]) < 1e-9);
  assert.ok(cut.network.edges.find((e) => e.key === 'FFU|FKW').closed);
});

test('Bahnhof ohne Halt wird durchfahren, als Endpunkt bleibt der Halt', () => {
  const { lines } = applyConfig(base, config({ closedStations: ['HG', 'AH'] }));
  const l01 = lines.find((l) => l.id === 'L01');
  assert.ok(l01.route.includes('-HG'));
  assert.equal(l01.route[0], '-AH');
  const t = generateTrains(applyConfig(base, config({ closedStations: ['AH'] })).network, [l01], 0)[0];
  assert.equal(t.nodes[0].stop, true);
});

test('Ausdünnung behält den eingestellten Anteil der Abfahrten', () => {
  const ref = generateTrains(applyConfig(base, DEFAULT_CONFIG).network, base.lines, 0).length;
  const { network, lines } = applyConfig(base, config({ keepShare: 0.6 }));
  const share = generateTrains(network, lines, 0).length / ref;
  assert.ok(share > 0.55 && share < 0.66, `share=${share}`);
});

test('Hauptachsen-Szenario legt nur Abschnitte ohne ICE-Linie still', () => {
  const cfg = resolveScenario({ config: {}, rules: { mainAxesOnly: true } }, base);
  assert.ok(cfg.closedEdges.length > 0);
  assert.ok(!cfg.closedEdges.includes('HG|HH')); // Hannover – Göttingen: ICE
  assert.ok(cfg.closedEdges.includes('BFP|BHBF')); // Berlin – Frankfurt (Oder): nur RE
});

test('gleicher Seed ergibt dieselbe Störungsfolge in unterschiedlichen Netzen', () => {
  const stream = (cfg) => {
    const { network, lines, headway } = applyConfig(base, cfg);
    const sim = new Simulation({ network, lines, headway, seed: 3, randomIncidentsPerHour: 4 });
    sim.run(20 * 60);
    return sim.incidents.map((i) => `${i.type}@${i.start}:${i.edges.map((e) => e.edge).join(',')}`);
  };
  assert.deepEqual(stream(DEFAULT_CONFIG), stream(resolveScenario(read('scenarios.json').find((s) => s.id === 'maximal'), base)));
});

test('Szenarienvergleich liefert Mittelwert, Minimum und Maximum', () => {
  const r = runScenario(base, DEFAULT_CONFIG, { seeds: 2, rate: 2, until: 12 * 60 });
  assert.ok(r.punctuality.min <= r.punctuality.mean && r.punctuality.mean <= r.punctuality.max);
  assert.ok(r.trains.mean > 0);
});
