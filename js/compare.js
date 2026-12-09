// Szenarienvergleich: dieselben Seeds (= dieselbe Störungsfolge) unter verschiedenen Konfigurationen.
// Ein einzelner Lauf ist kein belastbarer Vergleich, daher Mittelwert, Minimum und Maximum über mehrere Seeds.
import { applyConfig } from './infrastructure.js';
import { Simulation, PUNCTUAL_LIMIT } from './simulation.js';
import { recoveryStats } from './metrics.js';

export const COMPARE_METRICS = {
  trains: 'Gestartete Fahrten',
  punctuality: `Pünktlichkeit an Halten (< ${PUNCTUAL_LIMIT} min)`,
  avgArrivalDelay: 'Ø Verspätung bei Ankunft (min)',
  cancelled: 'Zugausfälle',
  affectedStations: `Bahnhöfe mit Ankunft ≥ ${PUNCTUAL_LIMIT} min`,
  lostConnections: 'Anschlussverluste',
  connectionShare: 'Anteil verpasster Anschlüsse',
  rerouted: 'Umleitungen',
  lostPrimary: 'Primärverspätung (Summe, min)',
  lostSecondary: 'Folgeverspätung (Summe, min)',
  secondaryShare: 'Anteil Folgeverspätung',
  recovery: 'Ø Erholungszeit nach Störungsende (min, Untergrenze)'
};

// Kennzahlen am Ende eines Laufs. Nicht erholte Störungen gehen mit der Zeit bis Laufende ein (Untergrenze).
export function runSummary(sim) {
  const s = sim.stats;
  const lost = s.lostPrimary + s.lostSecondary;
  return {
    trains: s.started,
    punctuality: s.arrivals ? s.punctualArrivals / s.arrivals : 1,
    avgArrivalDelay: s.arrivals ? s.arrivalDelaySum / s.arrivals : 0,
    cancelled: s.cancelled,
    affectedStations: s.affectedStations.size,
    lostConnections: s.lostConnections,
    connectionShare: s.connections ? s.lostConnections / s.connections : 0,
    rerouted: s.rerouted,
    lostPrimary: s.lostPrimary,
    lostSecondary: s.lostSecondary,
    secondaryShare: lost ? s.lostSecondary / lost : 0,
    recovery: recoveryStats(sim).mean ?? 0
  };
}

// Simuliert Seeds 1..seeds jeweils von 05:00 bis until. manual: manuelle Störungen [{ t, type, target }],
// in jedem Lauf zur selben Zeit am selben Ort. onRun(k) nach jedem Lauf.
export function runScenario(base, config, { seeds, rate, until = 24 * 60, manual = [], onRun = () => {} }) {
  const options = applyConfig(base, config);
  const runs = [];
  for (let seed = 1; seed <= seeds; seed++) {
    const sim = new Simulation({ ...options, seed, randomIncidentsPerHour: rate, manual });
    sim.run(until);
    runs.push(runSummary(sim));
    onRun(seed);
  }
  const summary = {};
  for (const key of Object.keys(COMPARE_METRICS)) {
    const values = runs.map((r) => r[key]);
    summary[key] = { mean: values.reduce((a, b) => a + b, 0) / values.length, min: Math.min(...values), max: Math.max(...values) };
  }
  return summary;
}
