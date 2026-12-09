// Infrastruktur-Stellschrauben: aus Basisdaten und Konfiguration entstehen Netz und Fahrten
// für die Simulation. Die Basisdaten bleiben unverändert.
import { buildNetwork, edgeKeys } from './network.js';
import { buildTrip, runMinutes, generateTrains, RUNNING_RESERVE } from './trains.js';
import { HEADWAY_MIN, CONNECTION_WAIT } from './simulation.js';
import { shortestPath } from './routing.js';

// Umleitung einer Fahrt um einen stillgelegten Abschnitt nur bis zum Vielfachen seiner Fahrzeit. Modellannahme.
export const REROUTE_MAX_FACTOR = 2;

// closedEdges: stillgelegte Abschnitte (Schlüssel aus edgeKeys), closedStations: Bahnhöfe ohne Halt,
// disabledLines: entfernte Linien, keepShare: Anteil gefahrener Fahrten,
// lineShare: { Linie: Anteil } ersetzt keepShare für einzelne Linien,
// lineInterval: { Linie: Minuten } Linie im festen Takt auf ihrer Hauptrelation (ersetzt die Fahrten der Linie),
// runReserve: zusätzliche Fahrzeitreserve als Anteil der planmäßigen Fahrzeit zwischen den Halten,
// turnBuffer: Mindestpuffer der Umläufe in Minuten über die Wendezeit hinaus (kürzere Wenden: eigenes Fahrzeug),
// headway: Mindestzugfolgezeit in min, speedFactor: Faktor auf alle Streckengeschwindigkeiten,
// connectionWait: maximale Wartezeit auf verspätete Zubringer in min,
// reroute: Züge weichen gesperrten Abschnitten (Störung) aus, wenn ein Umweg schneller ist,
// rerouteClosed: Fahrten nehmen einen Umweg statt an stillgelegten Abschnitten geteilt zu werden.
export const DEFAULT_CONFIG = {
  closedEdges: [],
  closedStations: [],
  disabledLines: [],
  keepShare: 1,
  lineShare: {},
  lineInterval: {},
  runReserve: 0,
  turnBuffer: 0,
  headway: HEADWAY_MIN,
  speedFactor: 1,
  connectionWait: CONNECTION_WAIT,
  reroute: true,
  rerouteClosed: false
};

// Vordefiniertes Szenario (data/scenarios.json) → vollständige Konfiguration.
// Regeln: mainAxesOnly = nur Abschnitte, die eine ICE-Fahrt befährt;
// stopCategoryMax = Halt nur in Bahnhöfen bis zu dieser DB-Bahnhofskategorie (ohne Kategorie: kein Halt).
export function resolveScenario(scenario, base) {
  const config = { ...DEFAULT_CONFIG, ...scenario.config };
  if (scenario.rules?.mainAxesOnly) {
    const ice = new Set(base.lines.filter((l) => l.type === 'ICE').map((l) => l.id));
    const used = new Set();
    for (const trip of base.trips) if (ice.has(trip.line)) for (const e of trip.legs) used.add(e);
    config.closedEdges = edgeKeys(base.routes).filter((_, i) => !used.has(i));
  }
  if (scenario.rules?.stopCategoryMax) {
    config.closedStations = base.stations.filter((s) => (s.category ?? Infinity) > scenario.rules.stopCategoryMax).map((s) => s.id);
  }
  return config;
}

// base: { stations, routes, geometry, lines, trips }. Gibt { network, lines, trips, headway, connectionWait, reroute,
// turnBuffer } zurück; trips sind Vorlagen (siehe buildTrip) für generateTrains.
// Ausdünnung: je Linie, Start- und Zielbahnhof fährt der Anteil keepShare (bzw. lineShare der Linie) der Fahrten,
// gleichmäßig über den Tag (Fahrt k fährt, wenn floor(k·keep) ≠ floor((k−1)·keep)).
// Takt (lineInterval): Hauptrelation der Linie = Start und Ziel mit den meisten Fahrten (bei Gleichstand die mit
// den meisten Knoten), in beiden Richtungen, soweit vorhanden. Muster je Richtung: Fahrt mit dem häufigsten Laufweg,
// zeitlich verschoben im Abstand des Takts von der ersten bis zur letzten Abfahrt der Linie. Andere Relationen
// der Linie entfallen. Keine Ausdünnung.
// Fahrzeitreserve: jede Fahrzeit zwischen zwei Knoten wird um den Anteil runReserve länger, alle folgenden
// Planzeiten verschieben sich entsprechend; Haltezeiten bleiben.
// Bahnhöfe ohne Halt werden ohne Haltezeit durchfahren; als Endpunkt einer Fahrt halten sie weiter.
// Stillgelegte Abschnitte teilen eine Fahrt in Teilstücke mit unveränderten Planzeiten. Mit rerouteClosed fährt
// sie stattdessen den schnellsten Umweg ohne Halt, sofern er höchstens REROUTE_MAX_FACTOR-mal so lange dauert
// und keinen Bahnhof der Fahrt berührt; die Planzeiten dahinter verschieben sich um die Mehrfahrzeit.
export function applyConfig(base, config) {
  const network = buildNetwork(base.stations, base.routes, base.geometry, config.speedFactor);
  const closed = new Set(config.closedEdges);
  for (const edge of network.edges) edge.closed = closed.has(edge.key);
  const noStop = new Set(config.closedStations);
  const disabled = new Set(config.disabledLines);
  const typeOf = new Map(base.lines.map((l) => [l.id, l.type]));

  const groups = new Map(); // Linie|Start|Ziel → Vorlagen; Taktlinien: Linie → Vorlagen
  for (const trip of base.trips) {
    if (disabled.has(trip.line)) continue;
    const tpl = buildTrip(network, trip, typeOf.get(trip.line));
    const key = config.lineInterval?.[tpl.line] ? tpl.line : `${tpl.line}|${relation(tpl)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(tpl);
  }
  const detours = new Map();
  const trips = [];
  for (const list of groups.values()) {
    list.sort((x, y) => x.dep[0] - y.dep[0]);
    const line = list[0].line;
    const interval = config.lineInterval?.[line];
    const keep = config.lineShare?.[line] ?? config.keepShare;
    const selected = interval
      ? atInterval(list, interval)
      : list.filter((_, k) => Math.floor(k * keep) !== Math.floor((k - 1) * keep));
    selected.forEach((plan) => {
      const tpl = withReserve(plan, config.runReserve ?? 0);
      for (let i = 1; i < tpl.nodes.length - 1; i++) {
        if (tpl.nodes[i].stop && noStop.has(tpl.nodes[i].station)) {
          tpl.nodes[i].stop = false;
          tpl.dep[i] = tpl.arr[i];
        }
      }
      const routed = config.rerouteClosed ? rerouteClosed(network, tpl, detours) : tpl;
      trips.push(...splitAtClosed(network, routed));
    });
  }
  return {
    network,
    lines: base.lines.filter((l) => !disabled.has(l.id)),
    trips,
    headway: config.headway,
    connectionWait: config.connectionWait,
    reroute: config.reroute,
    turnBuffer: config.turnBuffer ?? 0
  };
}

const relation = (tpl) => `${tpl.nodes[0].station}|${tpl.nodes[tpl.nodes.length - 1].station}`;

// Häufigstes Element nach key; bei Gleichstand das erste mit dem größten tie-Wert.
function mostFrequent(list, key, tie) {
  const count = new Map();
  for (const x of list) count.set(key(x), (count.get(key(x)) ?? 0) + 1);
  return list.reduce((best, x) => {
    const d = count.get(key(x)) - count.get(key(best));
    return d > 0 || (d === 0 && tie(x) > tie(best)) ? x : best;
  });
}

// Takt einer Linie (alle Vorlagen der Linie, nach Abfahrt sortiert), siehe applyConfig.
function atInterval(list, interval) {
  const main = mostFrequent(list, relation, (tpl) => tpl.nodes.length);
  const [from, to] = relation(main).split('|');
  const first = list[0].dep[0];
  const last = list[list.length - 1].dep[0];
  const signature = (tpl) => tpl.nodes.map((n) => (n.stop ? n.station : `-${n.station}`)).join(' ');
  const result = [];
  for (const rel of new Set([`${from}|${to}`, `${to}|${from}`])) {
    const candidates = list.filter((tpl) => relation(tpl) === rel);
    if (!candidates.length) continue;
    const pattern = mostFrequent(candidates, signature, () => 0);
    for (let k = 0; first + k * interval <= last; k++) {
      const shift = first + k * interval - pattern.dep[0];
      result.push({
        ...pattern,
        id: `${pattern.id}~${k}`,
        nodes: pattern.nodes.map((n) => ({ ...n })),
        arr: pattern.arr.map((x) => x + shift),
        dep: pattern.dep.map((x) => x + shift)
      });
    }
  }
  return result;
}

// Planzeiten mit zusätzlicher Fahrzeitreserve (Anteil der Fahrzeit zwischen zwei Knoten).
function withReserve(tpl, reserve) {
  if (!reserve) return tpl;
  const arr = [...tpl.arr];
  const dep = [...tpl.dep];
  let shift = 0;
  for (let i = 1; i < arr.length; i++) {
    shift += (tpl.arr[i] - tpl.dep[i - 1]) * reserve;
    arr[i] += shift;
    dep[i] += shift;
  }
  return { ...tpl, arr, dep };
}

// Stillgelegte Abschnitte durch den schnellsten offenen Umweg ersetzen (Durchfahrten, Planzeiten mit Reserve).
function rerouteClosed(network, tpl, cache) {
  const stations = new Set(tpl.nodes.map((n) => n.station));
  let { nodes, legs, arr, dep } = tpl;
  for (let i = 0; i < legs.length; i++) {
    const edge = network.edges[legs[i].edge];
    if (!edge.closed) continue;
    const from = nodes[i].station;
    const to = nodes[i + 1].station;
    const key = `${from}|${to}|${tpl.type}`;
    if (!cache.has(key)) cache.set(key, shortestPath(network, from, to, tpl.type, (e) => network.edges[e].closed));
    const path = cache.get(key);
    const direct = runMinutes(edge, tpl.type);
    const via = path ? path.stations.slice(1, -1) : [];
    if (!path || path.minutes > REROUTE_MAX_FACTOR * direct || via.some((v) => stations.has(v))) continue;
    const extra = (path.minutes - direct) * (1 + RUNNING_RESERVE);
    let run = 0;
    const times = path.legs.slice(0, -1).map((leg) => {
      run += runMinutes(network.edges[leg.edge], tpl.type);
      return dep[i] + run * (1 + RUNNING_RESERVE);
    });
    nodes = [...nodes.slice(0, i + 1), ...via.map((station) => ({ station, stop: false })), ...nodes.slice(i + 1)];
    legs = [...legs.slice(0, i), ...path.legs, ...legs.slice(i + 1)];
    arr = [...arr.slice(0, i + 1), ...times, ...arr.slice(i + 1).map((x) => x + extra)];
    dep = [...dep.slice(0, i + 1), ...times, ...dep.slice(i + 1).map((x) => x + extra)];
    i += path.legs.length - 1;
  }
  return { ...tpl, nodes, legs, arr, dep };
}

// Teilstücke zwischen stillgelegten Abschnitten; Enden eines Teilstücks sind Halte.
function splitAtClosed(network, tpl) {
  const pieces = [];
  let from = 0;
  tpl.legs.forEach((leg, i) => {
    if (!network.edges[leg.edge].closed) return;
    pieces.push([from, i]);
    from = i + 1;
  });
  pieces.push([from, tpl.nodes.length - 1]);
  const valid = pieces.filter(([s, e]) => e > s);
  return valid.map(([s, e], k) => ({
    ...tpl,
    id: valid.length > 1 ? `${tpl.id}.${k + 1}` : tpl.id,
    nodes: tpl.nodes.slice(s, e + 1).map((n, j) => (j === 0 || j === e - s ? { ...n, stop: true } : n)),
    legs: tpl.legs.slice(s, e),
    arr: tpl.arr.slice(s, e + 1),
    dep: tpl.dep.slice(s, e + 1)
  }));
}

// Kennzahlen der Konfiguration: Anteil erhaltener Streckenkilometer, Halte, Linien,
// Fahrzeuge (Umläufe eines Tages, siehe generateTrains).
export function describeConfig(network, trips, base, turnBuffer = 0) {
  const totalKm = network.edges.reduce((s, e) => s + e.km, 0);
  const openKm = network.edges.filter((e) => !e.closed).reduce((s, e) => s + e.km, 0);
  const stopping = new Set();
  for (const trip of trips) for (const n of trip.nodes) if (n.stop) stopping.add(n.station);
  return {
    networkShare: openKm / totalKm,
    stops: stopping.size,
    totalStations: base.stations.length,
    lines: new Set(trips.map((t) => t.line)).size,
    totalLines: base.lines.length,
    vehicles: generateTrains(trips, 0, -Infinity, turnBuffer).filter((tr) => !tr.vehicleFrom).length
  };
}
