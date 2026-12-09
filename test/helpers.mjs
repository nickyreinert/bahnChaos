// Hilfen für Tests mit kleinen, selbst gebauten Netzen.
import { readFileSync } from 'node:fs';
import { runMinutes, buildTrip, RUNNING_RESERVE } from '../js/trains.js';
import { createIncident } from '../js/incidents.js';

const DWELL = { ICE: 2, IC: 2, RE: 1 };

// Fahrt im Format von data/timetable.json mit Planzeiten aus Modellfahrzeit plus RUNNING_RESERVE und
// Haltezeit DWELL. start: Abfahrt in Minuten ab 00:00. Linie = id, wenn nicht angegeben.
export function plannedTrip(network, id, route, type, start, line = id) {
  const ids = route.map((c) => c.replace(/^-/, ''));
  const times = [start];
  let t = start;
  for (let i = 1; i < ids.length; i++) {
    t += runMinutes(network.edges[network.leg(ids[i - 1], ids[i]).edge], type) * (1 + RUNNING_RESERVE);
    if (route[i].startsWith('-') && i < ids.length - 1) continue;
    times.push(t);
    if (i < ids.length - 1) {
      t += DWELL[type];
      times.push(t);
    }
  }
  return { id, line, route, times };
}

// Fahrtvorlagen für die Simulation: specs = [[id, route, type, start, line?], …].
export function templates(network, specs) {
  return specs.map(([id, route, type, start, line]) => buildTrip(network, plannedTrip(network, id, route, type, start, line), type));
}

// Basisdaten aus data/.
export function readBase() {
  const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), 'utf8'));
  const timetable = read('timetable.json');
  return { stations: read('stations.json'), routes: read('routes.json'), geometry: read('geometry.json'), lines: timetable.lines, trips: timetable.trips };
}

// Sperrung genau eines Abschnitts (Weichenstörung am Bahnhof a, Wirkung auf diesen Abschnitt beschränkt).
export function blockEdge(sim, edge) {
  const inc = createIncident(sim, 'switch', { station: sim.network.edges[edge].a });
  inc.edges = [{ edge, effect: { blocked: true } }];
  return inc;
}
