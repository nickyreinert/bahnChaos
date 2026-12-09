// Kennzahlen und Zustandsfarben für Strecken und Bahnhöfe.
import { liveDelay, PUNCTUAL_LIMIT, HISTORY_WINDOW } from './simulation.js';

// Mittlere Verspätung (min) → Stufe. Grau = kein Verkehr im Zeitfenster, closed = stillgelegt.
export function delayLevel(delay) {
  if (delay < 2) return 'green';
  if (delay < PUNCTUAL_LIMIT) return 'yellow';
  if (delay < 15) return 'orange';
  return 'red';
}

function mean(values) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

// Zustand je Strecke und Bahnhof aus den Messwerten der letzten HISTORY_WINDOW Minuten
// und den Verspätungen der Züge, die sich gerade dort befinden.
export function computeStatus(sim) {
  const { t, network } = sim;
  const recent = (history) => history.filter((h) => h.t >= t - HISTORY_WINDOW).map((h) => h.delay);
  const edgeDelays = sim.edgeState.map((es) => recent(es.history));
  const stationDelays = new Map(network.stations.map((s) => [s.id, recent(sim.stationHistory.get(s.id))]));
  for (const tr of sim.active) {
    const d = liveDelay(tr, t);
    if (tr.state === 'run') edgeDelays[tr.legs[tr.i].edge].push(d);
    else if (tr.nodes[tr.i].stop) stationDelays.get(tr.nodes[tr.i].station).push(d);
  }
  const level = (delays) => {
    const m = mean(delays);
    return m === null ? 'grey' : delayLevel(m);
  };
  return {
    edges: edgeDelays.map((d, i) => {
      if (network.edges[i].closed) return 'closed';
      return sim.edgeState[i].blocked ? 'red' : level(d);
    }),
    stations: new Map([...stationDelays].map(([id, d]) => [id, level(d)]))
  };
}

export function computeMetrics(sim, status = computeStatus(sim)) {
  const delays = sim.active.map((tr) => liveDelay(tr, sim.t));
  const { stats } = sim;
  const lost = stats.lostPrimary + stats.lostSecondary;
  const open = sim.network.edges.filter((e) => !e.closed).map((e) => e.index);
  const affected = [...status.stations.values()].filter((l) => l === 'orange' || l === 'red').length;
  return {
    activeTrains: delays.length,
    delayedTrains: delays.filter((d) => d >= PUNCTUAL_LIMIT).length,
    avgDelay: mean(delays) ?? 0,
    punctuality: stats.arrivals ? stats.punctualArrivals / stats.arrivals : 1,
    cancelled: stats.cancelled,
    shortened: stats.shortened,
    affectedStations: affected,
    // Anteil der nicht stillgelegten Abschnitte, die gerade befahrbar sind.
    availability: open.length ? open.filter((i) => !sim.edgeState[i].blocked).length / open.length : 0,
    activeIncidents: sim.incidents.filter((i) => i.end > sim.t).length,
    // vorbei, aber noch nicht erholt
    recoveringIncidents: sim.recovering.filter((i) => i.end <= sim.t).length,
    recovery: recoveryStats(sim).mean,
    connections: stats.connections,
    lostConnections: stats.lostConnections,
    rerouted: stats.rerouted,
    lostPrimary: stats.lostPrimary,
    lostSecondary: stats.lostSecondary,
    secondaryShare: lost ? stats.lostSecondary / lost : 0
  };
}

// Erholungszeit = Zeit vom Ende einer Störung bis zu ihrer Erholung (recoveredAt). Nur beendete
// Störungen, die mindestens einen Zug betroffen haben. Noch nicht erholte gehen mit der bisherigen Zeit
// seit Ende ein; der Mittelwert ist damit eine Untergrenze. mean ist null, wenn keine Störung eingeht.
export function recoveryStats(sim) {
  const values = [];
  for (const inc of sim.incidents) {
    if (inc.end > sim.t || !inc.impact.trains.size) continue;
    values.push((inc.recoveredAt ?? sim.t) - inc.end);
  }
  return { mean: mean(values), count: values.length };
}

// Zustand für die Hervorhebung einer Störung: Strecken und Bahnhöfe nach der Verspätung, die die Züge
// dort gerade aus dieser Störung tragen; nicht betroffene als 'dim'. Solange die Störung aktiv ist,
// sind ihre eigenen Abschnitte rot. Bahnhöfe, an denen ein Zug ≥ PUNCTUAL_LIMIT aus ihr ankam, mindestens orange.
export function computeIncidentStatus(sim, inc) {
  const { network } = sim;
  const edgeDelay = network.edges.map(() => 0);
  const stationDelay = new Map(network.stations.map((s) => [s.id, 0]));
  for (const tr of sim.active) {
    const m = tr.causes.get(inc.id);
    if (!m) continue;
    if (tr.state === 'run') {
      const e = tr.legs[tr.i].edge;
      edgeDelay[e] = Math.max(edgeDelay[e], m);
    } else {
      const s = tr.nodes[tr.i].station;
      stationDelay.set(s, Math.max(stationDelay.get(s), m));
    }
  }
  const active = inc.end > sim.t;
  const own = new Set(inc.edges.filter((x) => (x.end ?? inc.end) > sim.t).map((x) => x.edge));
  const level = (d) => (d >= 1 ? delayLevel(d) : 'dim');
  return {
    edges: edgeDelay.map((d, i) => {
      if (network.edges[i].closed) return 'closed';
      return active && own.has(i) ? 'red' : level(d);
    }),
    stations: new Map([...stationDelay].map(([id, d]) => {
      if (active && inc.station === id) return [id, 'red'];
      const l = level(d);
      return [id, l === 'dim' && inc.impact.stations.has(id) ? 'orange' : l];
    }))
  };
}
