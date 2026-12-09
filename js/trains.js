// Zugtypen, Fahrplanberechnung und Erzeugung der Zugfahrten eines Tages.
import { speedLimit } from './network.js';

// vmax in km/h, minDwell: technisch minimale Haltezeit in Minuten (die planmäßige steht im Fahrplan),
// turnaround: Mindestwendezeit am Endbahnhof in Minuten. Modellannahmen.
export const TRAIN_TYPES = {
  ICE: { vmax: 300, minDwell: 1, turnaround: 15 },
  IC: { vmax: 200, minDwell: 1, turnaround: 15 },
  RE: { vmax: 160, minDwell: 0.5, turnaround: 5 }
};

// Fahrzeitzuschlag für Planzeiten, die das Modell selbst bildet (Umleitungen). Modellannahme.
// Die Planzeiten der Fahrplandaten enthalten ihre eigenen Reserven.
export const RUNNING_RESERVE = 0.07;

// Umlauf nur, wenn die Folgefahrt höchstens so viele Minuten nach Ankunft plus Wendezeit beginnt. Modellannahme.
export const MAX_TURN_GAP = 60;

export const DAY = 1440;

// Anschlüsse: Umstieg zwischen zwei Fahrten verschiedener Linien am selben Halt, wenn die
// planmäßige Übergangszeit zwischen MIN_TRANSFER und MAX_TRANSFER Minuten liegt. Je ankommender
// Fahrt zählt nur die erste Abfahrt jeder Linie und Richtung. Keine Anschlüsse zurück in die
// Herkunftsrichtung. Modellannahmen.
export const MIN_TRANSFER = 5;
export const MAX_TRANSFER = 30;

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

// Fahrt aus dem Fahrplan (data/timetable.json) → Vorlage mit Laufweg und Planzeiten an jedem Knoten.
// trip: { id, line, route, legs?, times }. route: Bahnhöfe, "-" = Durchfahrt. legs: Index des Abschnitts je
// Teilstrecke (fehlt → network.leg). times: [ab 0, an 1, ab 1, …, an n] nur für Halte, in Minuten ab 00:00.
// Planzeiten der Durchfahrten: anteilig nach Modellfahrzeit zwischen den umgebenden Halten.
export function buildTrip(network, trip, type) {
  const nodes = trip.route.map((code) => ({ station: code.replace(/^-/, ''), stop: !code.startsWith('-') }));
  const last = nodes.length - 1;
  nodes[0].stop = true;
  nodes[last].stop = true;
  const legs = nodes.slice(1).map((n, i) => {
    if (!trip.legs) return network.leg(nodes[i].station, n.station);
    const edge = network.edges[trip.legs[i]];
    return { edge: edge.index, dir: edge.a === nodes[i].station ? 0 : 1 };
  });
  const arr = new Array(nodes.length);
  const dep = new Array(nodes.length);
  let k = 0;
  nodes.forEach((n, i) => {
    if (!n.stop) return;
    arr[i] = i === 0 ? trip.times[0] : trip.times[k++];
    dep[i] = i === last ? arr[i] : trip.times[k++];
  });
  for (let i = 1; i < last; i++) {
    if (nodes[i].stop) continue;
    let j = i;
    while (!nodes[j].stop) j++;
    const run = legs.slice(i - 1, j).map((leg) => runMinutes(network.edges[leg.edge], type));
    const total = run.reduce((a, b) => a + b, 0);
    let sum = 0;
    for (let x = i; x < j; x++) {
      sum += run[x - i];
      arr[x] = dep[x] = dep[i - 1] + ((arr[j] - dep[i - 1]) * sum) / total;
    }
    i = j;
  }
  return { id: trip.id, line: trip.line, type, nodes, legs, arr, dep };
}

// Zugfahrten eines Tages (day = 0, 1, …) aus den Vorlagen, sortiert nach Abfahrt. Fahrten, die vor from
// beginnen, entfallen (Simulationsbeginn; sie wären sonst bei Start alle verspätet).
// turnBuffer: Mindestpuffer in Minuten, den ein Umlauf über die Wendezeit hinaus haben muss (siehe linkVehicles).
export function generateTrains(templates, day, from = -Infinity, turnBuffer = 0) {
  const trains = [];
  for (const tpl of templates) {
    const shift = day * DAY;
    if (tpl.dep[0] + shift < from) continue;
    trains.push({
      id: `${tpl.id}-${day}`,
      line: tpl.line,
      type: tpl.type,
      nodes: tpl.nodes,
      legs: tpl.legs,
      arr: tpl.arr.map((x) => x + shift),
      dep: tpl.dep.map((x) => x + shift),
      state: 'scheduled', // scheduled | station | run | done | cancelled
      i: 0, // Index des aktuellen Bahnhofs bzw. des aktuellen Abschnitts
      pos: 0, // km auf dem aktuellen Abschnitt
      readyAt: 0,
      holdUntil: -Infinity,
      delay: 0, // Verspätung beim letzten Ereignis (Ankunft/Abfahrt)
      lostPrimary: 0,
      lostSecondary: 0,
      causes: new Map(), // Störungs-id → Verspätungsminuten, die auf diese Störung zurückgehen
      vehicleFrom: null, // Zugfahrt, deren Fahrzeug diese Fahrt übernimmt (Umlauf)
      vehicleTo: null, // Zugfahrt, die das Fahrzeug dieser Fahrt übernimmt
      feeders: [], // [{ station, feeder }] Zubringer, auf die diese Fahrt an station wartet
      stopAt: new Map() // Bahnhof → tatsächliche Ankunftszeit an Halten
    });
  }
  trains.sort((x, y) => x.dep[0] - y.dep[0]);
  linkVehicles(trains, turnBuffer);
  linkConnections(trains);
  return trains;
}

function linkConnections(trains) {
  const arrivals = new Map(); // Bahnhof → [{ tr, t, prev }]
  const departures = new Map(); // Bahnhof → [{ tr, t, next }]
  const add = (map, key, item) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  };
  for (const tr of trains) {
    const last = tr.nodes.length - 1;
    tr.nodes.forEach((n, i) => {
      if (!n.stop) return;
      if (i > 0) add(arrivals, n.station, { tr, t: tr.arr[i], prev: tr.nodes[i - 1].station });
      if (i < last) add(departures, n.station, { tr, t: tr.dep[i], next: tr.nodes[i + 1].station });
    });
  }
  for (const [station, deps] of departures) {
    deps.sort((x, y) => x.t - y.t);
    for (const a of arrivals.get(station) ?? []) {
      const line = a.tr.line;
      const seen = new Set();
      let k = 0;
      while (k < deps.length && deps[k].t < a.t + MIN_TRANSFER) k++;
      for (; k < deps.length && deps[k].t <= a.t + MAX_TRANSFER; k++) {
        const d = deps[k];
        const group = `${d.tr.line}|${d.next}`;
        if (d.tr.line === line || d.next === a.prev || seen.has(group)) continue;
        seen.add(group);
        d.tr.feeders.push({ station, feeder: a.tr });
      }
    }
  }
}

// Umlaufbildung (die Fahrplandaten enthalten keine Umläufe, Modellannahme): Jede ankommende Fahrt übergibt
// ihr Fahrzeug an die früheste noch freie Fahrt derselben Linie, die am Endbahnhof frühestens die Wendezeit
// und höchstens MAX_TURN_GAP Minuten nach der Planankunft beginnt. Sonst beginnt die Fahrt mit einem Fahrzeug
// aus der Abstellung. Keine Umläufe über Nacht.
// turnBuffer verlangt zusätzlich so viele Minuten Puffer; kürzere Wenden bekommen ein eigenes Fahrzeug
// (Maßnahme „mehr Wendezeit“ bei festem Fahrplan, kostet Fahrzeuge).
function linkVehicles(trains, turnBuffer) {
  const starts = new Map(); // Linie|Bahnhof → Fahrten nach Abfahrt
  for (const tr of trains) {
    const key = `${tr.line}|${tr.nodes[0].station}`;
    if (!starts.has(key)) starts.set(key, []);
    starts.get(key).push(tr);
  }
  const ends = trains.map((tr) => ({ tr, ready: tr.arr[tr.arr.length - 1] + TRAIN_TYPES[tr.type].turnaround + turnBuffer }))
    .sort((x, y) => x.ready - y.ready);
  const next = new Map(); // Linie|Bahnhof → Index der ersten noch möglichen Abfahrt
  for (const { tr, ready } of ends) {
    const key = `${tr.line}|${tr.nodes[tr.nodes.length - 1].station}`;
    const list = starts.get(key);
    if (!list) continue;
    let k = next.get(key) ?? 0;
    while (k < list.length && list[k].dep[0] < ready) k++;
    next.set(key, k);
    while (k < list.length && list[k].vehicleFrom) k++;
    if (k === list.length || list[k].dep[0] > ready - turnBuffer + MAX_TURN_GAP) continue;
    list[k].vehicleFrom = tr;
    tr.vehicleTo = list[k];
  }
}
