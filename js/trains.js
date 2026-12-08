// Zugtypen, Fahrplanberechnung und Erzeugung der Zugfahrten eines Tages.
import { speedLimit } from './network.js';

// vmax in km/h, Haltezeiten in Minuten (planmäßig / technisch minimal),
// turnaround: Mindestwendezeit am Endbahnhof in Minuten. Modellannahmen.
export const TRAIN_TYPES = {
  ICE: { vmax: 300, dwell: 2, minDwell: 1, turnaround: 15 },
  IC: { vmax: 200, dwell: 2, minDwell: 1, turnaround: 15 },
  RE: { vmax: 160, dwell: 1, minDwell: 0.5, turnaround: 5 }
};

// Fahrzeitzuschlag im Fahrplan. Damit können verspätete Züge Zeit aufholen. Modellannahme.
export const RUNNING_RESERVE = 0.07;

export const DAY = 1440;

export function parseTime(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function formatTime(minutes) {
  const m = Math.floor(minutes) % DAY;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

// Höchstgeschwindigkeit eines Zuges an Position pos (km ab Einfahrt in Richtung dir).
export function idealSpeed(edge, dir, pos, type) {
  return Math.min(speedLimit(edge, dir, pos), TRAIN_TYPES[type].vmax);
}

// Reine Fahrzeit über den Abschnitt bei Höchstgeschwindigkeit, in Minuten.
export function runMinutes(edge, type) {
  const vmax = TRAIN_TYPES[type].vmax;
  return edge.segments.reduce((sum, seg) => sum + ((seg.end - seg.start) / Math.min(seg.v, vmax)) * 60, 0);
}

// Laufweg und Fahrplan relativ zur Abfahrt am Startbahnhof.
// Ein Bahnhof mit Präfix "-" in der Route wird ohne Halt durchfahren.
export function buildService(network, line, reverse) {
  const route = reverse ? [...line.route].reverse() : line.route;
  const last = route.length - 1;
  const nodes = route.map((code, i) => ({
    station: code.replace(/^-/, ''),
    stop: i === 0 || i === last || !code.startsWith('-')
  }));
  const legs = [];
  const arr = [0];
  const dep = [0];
  for (let i = 0; i < last; i++) {
    const leg = network.leg(nodes[i].station, nodes[i + 1].station);
    const edge = network.edges[leg.edge];
    const run = runMinutes(edge, line.type) * (1 + RUNNING_RESERVE);
    legs.push(leg);
    arr.push(dep[i] + run);
    const dwell = nodes[i + 1].stop && i + 1 < last ? TRAIN_TYPES[line.type].dwell : 0;
    dep.push(arr[i + 1] + dwell);
  }
  return { nodes, legs, arr, dep };
}

// Alle Zugfahrten eines Tages (day = 0, 1, …), sortiert nach Abfahrt.
// Optionale Linienfelder aus der Infrastruktur-Konfiguration:
// keep: Anteil der Abfahrten, der gefahren wird (gleichmäßig ausgedünnt, erste Abfahrt bleibt),
// shift: [min, min] Versatz je Richtung für Teilstücke geteilter Linien.
export function generateTrains(network, lines, day) {
  const trains = [];
  for (const line of lines) {
    const byDir = [[], []];
    for (const dir of [0, 1]) {
      const service = buildService(network, line, dir === 1);
      const end = day * DAY + parseTime(line.last);
      const keep = line.keep ?? 1;
      const shift = line.shift?.[dir] ?? 0;
      let k = 0;
      for (let planned = day * DAY + parseTime(line.first) + line.offset[dir]; planned <= end; planned += line.interval, k++) {
        if (Math.floor(k * keep) === Math.floor((k - 1) * keep)) continue;
        const start = planned + shift;
        byDir[dir].push({
          id: `${line.id}-${dir}-${day}-${formatTime(start)}`,
          line: line.id,
          type: line.type,
          nodes: service.nodes,
          legs: service.legs,
          arr: service.arr.map((x) => x + start),
          dep: service.dep.map((x) => x + start),
          state: 'scheduled', // scheduled | station | run | done | cancelled
          i: 0, // Index des aktuellen Bahnhofs bzw. des aktuellen Abschnitts
          pos: 0, // km auf dem aktuellen Abschnitt
          readyAt: 0,
          holdUntil: -Infinity,
          delay: 0, // Verspätung beim letzten Ereignis (Ankunft/Abfahrt)
          lostPrimary: 0,
          lostSecondary: 0,
          vehicleFrom: null // Zugfahrt, deren Fahrzeug diese Fahrt übernimmt (Umlauf)
        });
      }
    }
    linkVehicles(byDir[0], byDir[1], line.type);
    linkVehicles(byDir[1], byDir[0], line.type);
    trains.push(...byDir[0], ...byDir[1]);
  }
  return trains.sort((x, y) => x.dep[0] - y.dep[0]);
}

// Umlaufbildung: Jede ankommende Fahrt übernimmt die früheste noch freie Gegenfahrt,
// die mindestens die Wendezeit nach der Planankunft abfährt. Fahrten ohne Vorgänger
// beginnen mit einem Fahrzeug aus der Abstellung. Keine Umläufe über Nacht.
function linkVehicles(arriving, departing, type) {
  const turnaround = TRAIN_TYPES[type].turnaround;
  let k = 0;
  for (const tr of arriving) {
    const ready = tr.arr[tr.arr.length - 1] + turnaround;
    while (k < departing.length && departing[k].dep[0] < ready) k++;
    if (k === departing.length) break;
    departing[k].vehicleFrom = tr;
    k++;
  }
}
