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
    affectedStations: affected,
    // Anteil der nicht stillgelegten Abschnitte, die gerade befahrbar sind.
    availability: open.length ? open.filter((i) => !sim.edgeState[i].blocked).length / open.length : 0,
    activeIncidents: sim.incidents.filter((i) => i.end > sim.t).length,
    lostPrimary: stats.lostPrimary,
    lostSecondary: stats.lostSecondary,
    secondaryShare: lost ? stats.lostSecondary / lost : 0
  };
}
