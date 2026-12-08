// Szenarienvergleich: dieselben Seeds (= dieselbe Störungsfolge) unter verschiedenen Konfigurationen.
// Ein einzelner Lauf ist kein belastbarer Vergleich, daher Mittelwert, Minimum und Maximum über mehrere Seeds.
import { applyConfig } from './infrastructure.js';
import { Simulation, PUNCTUAL_LIMIT } from './simulation.js';

export const COMPARE_METRICS = {
  trains: 'Gestartete Fahrten',
  punctuality: `Pünktlichkeit an Halten (< ${PUNCTUAL_LIMIT} min)`,
  avgArrivalDelay: 'Ø Verspätung bei Ankunft (min)',
  cancelled: 'Zugausfälle',
  affectedStations: `Bahnhöfe mit Ankunft ≥ ${PUNCTUAL_LIMIT} min`,
  lostPrimary: 'Primärverspätung (Summe, min)',
  lostSecondary: 'Folgeverspätung (Summe, min)',
  secondaryShare: 'Anteil Folgeverspätung'
};

function runOnce(network, lines, headway, seed, rate, until) {
  const sim = new Simulation({ network, lines, headway, seed, randomIncidentsPerHour: rate });
  sim.run(until);
  const s = sim.stats;
  const lost = s.lostPrimary + s.lostSecondary;
  return {
    trains: s.started,
    punctuality: s.arrivals ? s.punctualArrivals / s.arrivals : 1,
    avgArrivalDelay: s.arrivals ? s.arrivalDelaySum / s.arrivals : 0,
    cancelled: s.cancelled,
    affectedStations: s.affectedStations.size,
    lostPrimary: s.lostPrimary,
    lostSecondary: s.lostSecondary,
    secondaryShare: lost ? s.lostSecondary / lost : 0
  };
}

// Simuliert Seeds 1..seeds jeweils von 05:00 bis until. onRun(k) nach jedem Lauf.
export function runScenario(base, config, { seeds, rate, until = 24 * 60, onRun = () => {} }) {
  const { network, lines, headway } = applyConfig(base, config);
  const runs = [];
  for (let seed = 1; seed <= seeds; seed++) {
    runs.push(runOnce(network, lines, headway, seed, rate, until));
    onRun(seed);
  }
  const summary = {};
  for (const key of Object.keys(COMPARE_METRICS)) {
    const values = runs.map((r) => r[key]);
    summary[key] = { mean: values.reduce((a, b) => a + b, 0) / values.length, min: Math.min(...values), max: Math.max(...values) };
  }
  return summary;
}
