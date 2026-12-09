// Vereinfachte Fahrplankonstruktion: wählt je Linie und Richtung die Abfahrtsminute (offset),
// bei der im ungestörten Betrieb möglichst wenig Folgeverspätung entsteht.
// Greedy-Koordinatenabstieg über alle Linien, mehrere Durchgänge. Schreibt data/timetable.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { buildNetwork } from '../js/network.js';
import { Simulation } from '../js/simulation.js';

const root = new URL('..', import.meta.url).pathname;
const read = (f) => JSON.parse(readFileSync(`${root}data/${f}`, 'utf8'));
const network = buildNetwork(read('stations.json'), read('routes.json'), read('geometry.json'));
const lines = read('timetable.json');

const STEP = 5; // Minuten-Raster der Kandidaten
const PASSES = 2;
const WINDOW_END = 24 * 60; // Bewertung des Betriebs von 05:00 bis 24:00

function cost() {
  const sim = new Simulation({ network, lines });
  sim.run(WINDOW_END);
  return sim.stats.lostSecondary;
}

let best = cost();
console.log(`Start: ${best.toFixed(1)} min Folgeverspätung`);
for (let pass = 1; pass <= PASSES; pass++) {
  for (const line of lines) {
    for (const dir of [0, 1]) {
      let bestOffset = line.offset[dir];
      for (let o = 0; o < line.interval; o += STEP) {
        line.offset[dir] = o;
        const c = cost();
        if (c < best) {
          best = c;
          bestOffset = o;
        }
      }
      line.offset[dir] = bestOffset;
    }
  }
  console.log(`Durchgang ${pass}: ${best.toFixed(1)} min Folgeverspätung`);
  if (best === 0) break;
}

writeFileSync(`${root}data/timetable.json`, '[\n' + lines.map((l) => '  ' + JSON.stringify(l)).join(',\n') + '\n]\n');
