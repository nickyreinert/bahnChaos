// Störungsereignisse und ihre Wirkung auf Strecken und Züge.
import { haversineKm } from './network.js';

// duration: [min, max] in Minuten. weight: relative Häufigkeit bei Zufallsereignissen.
// Alle Werte sind Modellannahmen.
export const INCIDENT_TYPES = {
  signal: { label: 'Signalstörung', target: 'edge', weight: 3, duration: [30, 120], effect: { headwayFactor: 4, speedFactor: 0.6 } },
  switch: { label: 'Weichenstörung', target: 'edge', weight: 3, duration: [20, 90], effect: { blocked: true } },
  works: { label: 'Baustelle', target: 'edge', weight: 1, duration: [120, 480], effect: { speedFactor: 0.5 } },
  medical: { label: 'Notarzteinsatz', target: 'edge', weight: 2, duration: [30, 120], effect: { blocked: true } },
  storm: { label: 'Unwetter', target: 'area', weight: 0.5, duration: [60, 240], radiusKm: 80, blockShare: 0.3, effect: { speedFactor: 0.5 } },
  cancel: { label: 'Zugausfall', target: 'train', weight: 2 },
  late: { label: 'Verspäteter Zug', target: 'train', weight: 4, duration: [10, 30] }
};

function pick(rng, list) {
  return list[Math.floor(rng() * list.length)];
}

function pickType(rng) {
  const entries = Object.entries(INCIDENT_TYPES);
  let r = rng() * entries.reduce((sum, [, def]) => sum + def.weight, 0);
  for (const [key, def] of entries) {
    r -= def.weight;
    if (r <= 0) return key;
  }
  return entries[entries.length - 1][0];
}

function edgeMidpoint(network, edge) {
  const a = network.stationById.get(edge.a);
  const b = network.stationById.get(edge.b);
  return { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 };
}

// target (optional): { edge } für Streckenereignisse, { lat, lon } für Unwetter, { train } für Zugereignisse.
// Ohne target wird zufällig gewählt. Gibt das Ereignis zurück oder null, wenn kein Ziel existiert.
export function createIncident(sim, typeKey, target = {}) {
  const def = INCIDENT_TYPES[typeKey];
  const { rng, network, t } = sim;
  const duration = def.duration ? def.duration[0] + rng() * (def.duration[1] - def.duration[0]) : 0;
  const incident = { id: sim.incidents.length + 1, type: typeKey, label: def.label, start: t, end: t + duration, edges: [], train: null, line: null, place: '' };

  if (def.target === 'edge') {
    const edge = network.edges[target.edge ?? Math.floor(rng() * network.edges.length)];
    incident.edges.push({ edge: edge.index, effect: def.effect });
    incident.place = `${network.stationById.get(edge.a).name} – ${network.stationById.get(edge.b).name}`;
  } else if (def.target === 'area') {
    const center = target.lat !== undefined ? target : pick(rng, network.stations);
    for (const edge of network.edges) {
      if (haversineKm(center, edgeMidpoint(network, edge)) <= def.radiusKm) {
        const effect = rng() < def.blockShare ? { blocked: true } : def.effect;
        incident.edges.push({ edge: edge.index, effect });
      }
    }
    incident.place = center.name ?? `${center.lat.toFixed(2)}° N, ${center.lon.toFixed(2)}° O`;
  } else {
    const running = sim.active.filter((tr) => tr.state === 'station' || tr.state === 'run');
    const train = target.train ?? (running.length ? pick(rng, running) : null);
    if (!train) return null;
    incident.train = train.id;
    incident.line = train.line;
    if (typeKey === 'cancel') sim.cancelTrain(train);
    else train.holdUntil = Math.max(train.holdUntil, incident.end);
  }
  sim.incidents.push(incident);
  return incident;
}

export function spawnRandomIncident(sim) {
  return createIncident(sim, pickType(sim.rng));
}

// Setzt die Streckenzustände aus allen zum Zeitpunkt t aktiven Ereignissen zusammen.
export function applyIncidentEffects(sim) {
  for (const es of sim.edgeState) {
    es.speedFactor = 1;
    es.headwayFactor = 1;
    es.blocked = false;
  }
  for (const incident of sim.incidents) {
    if (incident.end <= sim.t) continue;
    for (const { edge, effect } of incident.edges) {
      const es = sim.edgeState[edge];
      es.speedFactor = Math.min(es.speedFactor, effect.speedFactor ?? 1);
      es.headwayFactor = Math.max(es.headwayFactor, effect.headwayFactor ?? 1);
      es.blocked = es.blocked || effect.blocked === true;
    }
  }
}
