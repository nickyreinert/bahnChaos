// Störungsereignisse und ihre Wirkung auf Strecken und Züge.
import { haversineKm } from './network.js';

// duration: [min, max] in Minuten, log-gleichverteilt (rechtsschief: viele kurze, wenige lange Störungen;
// Median = Wurzel aus min · max). weight: relative Häufigkeit bei Zufallsereignissen.
// Dauern von Notarzteinsatz, Baum / Oberleitungsschaden, Unwetter und Stellwerksausfall nach Presse- und
// Behördenangaben (Quellen im README), alle übrigen Werte sind Modellannahmen.
// target: edge = ein Abschnitt (am Bahnhof: alle angrenzenden), station = ein zufälliger Abschnitt am Bahnhof (Fahrweg über die
// gestörte Weiche; der Bahnhof bleibt für die übrigen Richtungen offen),
// area = alle Abschnitte im Radius radiusKm, davon blockShare gesperrt, train = ein Zug.
// singleTrack: ein Gleis gesperrt, der Abschnitt wird auf ganzer Länge eingleisig befahren; ist er schon
// überwiegend eingleisig (SINGLE_TRACK_BLOCK_SHARE), ist er ganz gesperrt.
// aftermath (Unwetter): gesperrte Abschnitte bleiben nach dem Ende des Unwetters noch für die Dauer dieses Typs gesperrt
// (Räumung umgestürzter Bäume, Reparatur der Oberleitung).
export const INCIDENT_TYPES = {
  signal: { label: 'Signalstörung', target: 'edge', weight: 3, duration: [30, 120], effect: { headwayFactor: 4, speedFactor: 0.6 } },
  switch: { label: 'Weichenstörung', target: 'station', weight: 6, duration: [20, 90], effect: { blocked: true } },
  works: { label: 'Baustelle', target: 'edge', weight: 1, duration: [120, 480], effect: { speedFactor: 0.5 } },
  medical: { label: 'Notarzteinsatz', target: 'edge', weight: 0.7, duration: [45, 180], effect: { singleTrack: true } },
  tree: { label: 'Baum / Oberleitungsschaden', target: 'edge', weight: 0.5, duration: [120, 1440], effect: { blocked: true } },
  storm: { label: 'Unwetter', target: 'area', weight: 0.5, duration: [60, 480], radiusKm: 80, blockShare: 0.3, aftermath: 'tree', effect: { speedFactor: 0.5 } },
  interlocking: { label: 'Stellwerksausfall', target: 'area', weight: 0.5, duration: [90, 720], radiusKm: 15, blockShare: 1, effect: { blocked: true } },
  cancel: { label: 'Zugausfall', target: 'train', weight: 2 },
  late: { label: 'Verspäteter Zug', target: 'train', weight: 4, duration: [10, 30] }
};

// Voreinstellung der Zufallsstörungen pro Stunde im ganzen Netz. Belegte Jahreszahlen für das DB-Netz (33.389 km):
// 34.000 Weichen-, 17.300 Signalstörungen (2022), 4.000 Sperrungen wegen Personen im Gleis (2022), 3.629
// Vegetationsstörungen (2017). Auf das Modellnetz (21.591 km) umgerechnet 4,35 pro Stunde für Weiche, Signal,
// Notarzteinsatz und Baum; diese haben zusammen Gewicht 10,2 von 18,2. Hochgerechnet 7,8, gerundet auf die
// Schrittweite des Reglers. Quellen und Vorbehalte im README.
export const DEFAULT_RATE = 8;

export const SINGLE_TRACK_BLOCK_SHARE = 0.5;

function edgeEffect(edge, effect) {
  if (!effect.singleTrack) return effect;
  const single = edge.singleTrack.reduce((sum, s) => sum + s.end - s.start, 0);
  return single >= SINGLE_TRACK_BLOCK_SHARE * edge.km ? { blocked: true } : effect;
}

function pick(rng, list) {
  return list[Math.floor(rng() * list.length)];
}

function drawDuration(rng, [min, max]) {
  return min * (max / min) ** rng();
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

function edgeWithin(edge, center, radiusKm) {
  return edge.geometry.some(([lat, lon]) => haversineKm(center, { lat, lon }) <= radiusKm);
}

// target (optional): { edge } für Streckenereignisse, { lat, lon } für Unwetter, { train: id } für Zugereignisse,
// { station } für alle Ereignistypen (Strecke und Bahnhof: alle Abschnitte am Bahnhof, Bereich: um den Bahnhof,
// Zug: ein Zug am Bahnhof oder auf einem angrenzenden Abschnitt).
// Ohne target wird zufällig gewählt. Gibt das Ereignis zurück oder null, wenn kein Ziel existiert.
// Zufallsziele verbrauchen unabhängig vom Netzzustand gleich viele Zufallszahlen. So erzeugt derselbe
// Seed in verschiedenen Infrastruktur-Konfigurationen dieselbe Störungsfolge.
// rng: Zufallsquelle (Zufallsstörungen und manuelle Störungen haben getrennte Quellen).
// impact: Wirkung, die der Simulationskern der Störung zuschreibt (siehe Simulation.attribute).
// edges[].end (optional): früheres oder späteres Ende für diesen Abschnitt; incident.end ist das späteste Ende.
export function createIncident(sim, typeKey, target = {}, rng = sim.rng) {
  const def = INCIDENT_TYPES[typeKey];
  const { network, t } = sim;
  const duration = def.duration ? drawDuration(rng, def.duration) : 0;
  const incident = {
    id: sim.incidents.length + 1, type: typeKey, label: def.label, start: t, end: t + duration,
    edges: [], train: null, line: null, place: '', station: null,
    impact: { trains: new Set(), delay: 0, lostConnections: 0, rerouted: 0, stations: new Set() },
    recoveredAt: null // erster Zeitpunkt nach Ende, an dem kein Zug mehr ≥ RECOVERED_BELOW min wegen ihr verspätet ist
  };

  const station = target.station ? network.stationById.get(target.station) : null;
  if ((def.target === 'edge' && station) || def.target === 'station') {
    const s = station ?? pick(rng, network.stations);
    const at = network.edges.filter((edge) => edge.a === s.id || edge.b === s.id);
    const edges = def.target === 'station' ? [pick(rng, at)] : at;
    for (const edge of edges) incident.edges.push({ edge: edge.index, effect: edgeEffect(edge, def.effect) });
    const other = (edge) => network.stationById.get(edge.a === s.id ? edge.b : edge.a).name;
    incident.place = def.target === 'station' ? `${s.name} Richtung ${other(edges[0])}` : s.name;
    incident.station = s.id;
  } else if (def.target === 'edge') {
    const edge = network.edges[target.edge ?? Math.floor(rng() * network.edges.length)];
    incident.edges.push({ edge: edge.index, effect: edgeEffect(edge, def.effect) });
    incident.place = `${network.stationById.get(edge.a).name} – ${network.stationById.get(edge.b).name}`;
  } else if (def.target === 'area') {
    const center = station ?? (target.lat !== undefined ? target : pick(rng, network.stations));
    for (const edge of network.edges) {
      if (edgeWithin(edge, center, def.radiusKm)) {
        const blocked = rng() < def.blockShare;
        const entry = { edge: edge.index, effect: blocked ? { blocked: true } : def.effect };
        if (def.aftermath) {
          // Je Abschnitt eine Zahl, auch ohne Sperrung: gleicher Verbrauch unabhängig vom Ergebnis.
          const clearing = drawDuration(rng, INCIDENT_TYPES[def.aftermath].duration);
          entry.end = blocked ? incident.end + clearing : incident.end;
        }
        incident.edges.push(entry);
      }
    }
    incident.end = Math.max(incident.end, ...incident.edges.map((x) => x.end ?? incident.end));
    incident.place = center.name ?? `${center.lat.toFixed(2)}° N, ${center.lon.toFixed(2)}° O`;
  } else {
    const touches = (tr) => station && (tr.state === 'run'
      ? [network.edges[tr.legs[tr.i].edge].a, network.edges[tr.legs[tr.i].edge].b].includes(station.id)
      : tr.nodes[tr.i].station === station.id);
    const candidates = sim.active.filter((tr) => (tr.state === 'station' || tr.state === 'run') && (!station || touches(tr)));
    const u = target.train ? 0 : rng();
    const train = target.train
      ? candidates.find((tr) => tr.id === target.train)
      : (candidates.length ? candidates[Math.floor(u * candidates.length)] : null);
    if (!train) return null;
    incident.train = train.id;
    incident.line = train.line;
    incident.place = train.state === 'run'
      ? `${network.stationById.get(network.edges[train.legs[train.i].edge].a).name} – ${network.stationById.get(network.edges[train.legs[train.i].edge].b).name}`
      : network.stationById.get(train.nodes[train.i].station).name;
    sim.incidents.push(incident);
    sim.recovering.push(incident);
    if (typeKey === 'cancel') {
      sim.cancelTrain(train);
    } else {
      train.holdUntil = Math.max(train.holdUntil, incident.end);
      train.holdBy = incident.id;
    }
    return incident;
  }
  sim.incidents.push(incident);
  sim.recovering.push(incident);
  return incident;
}

export function spawnRandomIncident(sim) {
  return createIncident(sim, pickType(sim.rng));
}

// Setzt die Streckenzustände aus allen zum Zeitpunkt t aktiven Ereignissen zusammen.
// *By: id der Störung mit der stärksten Wirkung (für die Zuordnung von Verspätungen),
// blockedUntil: spätestes Ende der sperrenden Störungen.
// singleTrack: eingleisiger Engpass über den ganzen Abschnitt, solange eine Störung ihn verlangt. Züge, die bei
// Beginn schon auf dem Abschnitt sind, fahren zu Ende; erst danach wird der Engpass richtungsweise freigegeben.
export function applyIncidentEffects(sim) {
  const singleBy = new Map(); // Abschnitt → id der Störung mit eingleisigem Betrieb
  for (const es of sim.edgeState) {
    es.speedFactor = 1;
    es.headwayFactor = 1;
    es.blocked = false;
    es.slowBy = null;
    es.headwayBy = null;
    es.blockedBy = null;
    es.blockedUntil = -Infinity;
  }
  for (const incident of sim.incidents) {
    if (incident.end <= sim.t) continue;
    for (const { edge, effect, end = incident.end } of incident.edges) {
      if (end <= sim.t) continue;
      const es = sim.edgeState[edge];
      if ((effect.speedFactor ?? 1) < es.speedFactor) {
        es.speedFactor = effect.speedFactor;
        es.slowBy = incident.id;
      }
      if ((effect.headwayFactor ?? 1) > es.headwayFactor) {
        es.headwayFactor = effect.headwayFactor;
        es.headwayBy = incident.id;
      }
      if (effect.blocked === true) {
        es.blocked = true;
        if (end > es.blockedUntil) {
          es.blockedUntil = end;
          es.blockedBy = incident.id;
        }
      }
      if (effect.singleTrack === true) singleBy.set(edge, incident.id);
    }
  }
  sim.edgeState.forEach((es, e) => {
    const incident = singleBy.get(e);
    if (incident === undefined) es.singleTrack = null;
    else if (es.singleTrack) es.singleTrack.incident = incident;
    else {
      es.singleTrack = {
        start: 0, end: sim.network.edges[e].km, dir: -1, inside: [...es.queues[0], ...es.queues[1]],
        deniedAt: [-Infinity, -Infinity], incident
      };
    }
  });
}
