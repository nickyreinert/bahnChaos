// Zugtypen, Fahrplanberechnung und Erzeugung der Zugfahrten eines Tages.

// vmax in km/h, Haltezeiten in Minuten (planmäßig / technisch minimal).
export const TRAIN_TYPES = {
  ICE: { vmax: 300, dwell: 2, minDwell: 1 },
  IC: { vmax: 200, dwell: 2, minDwell: 1 },
  RE: { vmax: 160, dwell: 1, minDwell: 0.5 }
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

export function idealSpeed(edge, type) {
  return Math.min(edge.vmax, TRAIN_TYPES[type].vmax);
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
    const run = (edge.km / idealSpeed(edge, line.type)) * 60 * (1 + RUNNING_RESERVE);
    legs.push(leg);
    arr.push(dep[i] + run);
    const dwell = nodes[i + 1].stop && i + 1 < last ? TRAIN_TYPES[line.type].dwell : 0;
    dep.push(arr[i + 1] + dwell);
  }
  return { nodes, legs, arr, dep };
}

// Alle Zugfahrten eines Tages (day = 0, 1, …), sortiert nach Abfahrt.
export function generateTrains(network, lines, day) {
  const trains = [];
  for (const line of lines) {
    for (const dir of [0, 1]) {
      const service = buildService(network, line, dir === 1);
      const end = day * DAY + parseTime(line.last);
      for (let start = day * DAY + parseTime(line.first) + line.offset[dir]; start <= end; start += line.interval) {
        trains.push({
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
          lostSecondary: 0
        });
      }
    }
  }
  return trains.sort((x, y) => x.dep[0] - y.dep[0]);
}
