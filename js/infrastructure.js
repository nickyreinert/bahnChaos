// Infrastruktur-Stellschrauben: aus Basisdaten und Konfiguration entstehen Netz und Linien
// für die Simulation. Die Basisdaten bleiben unverändert.
import { buildNetwork, edgeKey } from './network.js';
import { buildService, runMinutes } from './trains.js';
import { HEADWAY_MIN, CONNECTION_WAIT } from './simulation.js';
import { shortestPath } from './routing.js';

// Umleitung einer Linie um einen stillgelegten Abschnitt nur bis zum Vielfachen seiner Fahrzeit. Modellannahme.
export const REROUTE_MAX_FACTOR = 2;

// closedEdges: stillgelegte Abschnitte (edgeKey), closedStations: Bahnhöfe ohne Halt,
// disabledLines: entfernte Linien, keepShare: Anteil gefahrener Abfahrten,
// headway: Mindestzugfolgezeit in min, speedFactor: Faktor auf alle Streckengeschwindigkeiten,
// connectionWait: maximale Wartezeit auf verspätete Zubringer in min,
// reroute: Züge weichen gesperrten Abschnitten (Störung) aus, wenn ein Umweg schneller ist,
// rerouteClosed: Linien fahren über einen Umweg statt an stillgelegten Abschnitten geteilt zu werden.
export const DEFAULT_CONFIG = {
  closedEdges: [],
  closedStations: [],
  disabledLines: [],
  keepShare: 1,
  headway: HEADWAY_MIN,
  speedFactor: 1,
  connectionWait: CONNECTION_WAIT,
  reroute: true,
  rerouteClosed: false
};

// Vordefiniertes Szenario (data/scenarios.json) → vollständige Konfiguration.
// Regeln: mainAxesOnly = nur Abschnitte, die eine ICE-Linie befährt;
// stopCategoryMax = Halt nur in Bahnhöfen bis zu dieser DB-Bahnhofskategorie.
export function resolveScenario(scenario, base) {
  const config = { ...DEFAULT_CONFIG, ...scenario.config };
  if (scenario.rules?.mainAxesOnly) {
    const used = new Set();
    for (const line of base.lines) {
      if (line.type !== 'ICE') continue;
      const ids = line.route.map((c) => c.replace(/^-/, ''));
      for (let i = 1; i < ids.length; i++) used.add(edgeKey(ids[i - 1], ids[i]));
    }
    config.closedEdges = base.routes.map((r) => edgeKey(r.a, r.b)).filter((k) => !used.has(k));
  }
  if (scenario.rules?.stopCategoryMax) {
    config.closedStations = base.stations.filter((s) => s.category > scenario.rules.stopCategoryMax).map((s) => s.id);
  }
  return config;
}

// base: { stations, routes, geometry, lines }. Gibt { network, lines, headway, connectionWait, reroute } zurück.
// Stillgelegte Abschnitte teilen eine Linie in Teilstücke, die mit unverändertem Fahrplan fahren.
// Mit rerouteClosed fährt die Linie stattdessen den schnellsten Umweg ohne Halt, sofern er höchstens
// REROUTE_MAX_FACTOR-mal so lange dauert und keinen Bahnhof der Linie berührt; der Fahrplan dahinter
// verschiebt sich um die Mehrfahrzeit. Bahnhöfe ohne Halt werden durchfahren; als Endpunkt einer Linie
// halten sie weiter.
export function applyConfig(base, config) {
  const network = buildNetwork(base.stations, base.routes, base.geometry, config.speedFactor);
  const closed = new Set(config.closedEdges);
  for (const edge of network.edges) edge.closed = closed.has(edge.key);
  const noStop = new Set(config.closedStations);
  const disabled = new Set(config.disabledLines);

  const lines = [];
  for (const line of base.lines) {
    if (disabled.has(line.id)) continue;
    let ids = line.route.map((c) => c.replace(/^-/, ''));
    let route = line.route.map((c, i) => (noStop.has(ids[i]) ? `-${ids[i]}` : c));
    if (config.rerouteClosed) {
      const out = [route[0]];
      for (let i = 1; i < ids.length; i++) {
        if (closed.has(edgeKey(ids[i - 1], ids[i]))) {
          const direct = runMinutes(network.edges[network.leg(ids[i - 1], ids[i]).edge], line.type);
          const path = shortestPath(network, ids[i - 1], ids[i], line.type, (e) => network.edges[e].closed);
          const via = path ? path.stations.slice(1, -1) : [];
          if (path && path.minutes <= REROUTE_MAX_FACTOR * direct && via.every((v) => !ids.includes(v))) {
            out.push(...via.map((v) => `-${v}`));
          }
        }
        out.push(route[i]);
      }
      route = out;
      ids = route.map((c) => c.replace(/^-/, ''));
    }
    const pieces = [];
    let from = 0;
    for (let i = 1; i < ids.length; i++) {
      if (closed.has(edgeKey(ids[i - 1], ids[i]))) {
        pieces.push([from, i - 1]);
        from = i;
      }
    }
    pieces.push([from, ids.length - 1]);
    const valid = pieces.filter(([s, e]) => e > s);
    const forward = buildService(network, { ...line, route }, false);
    const backward = buildService(network, { ...line, route }, true);
    const last = ids.length - 1;
    valid.forEach(([s, e], k) => {
      lines.push({
        ...line,
        id: valid.length > 1 ? `${line.id}.${k + 1}` : line.id,
        name: valid.length > 1 ? `${line.name} (Teil ${k + 1})` : line.name,
        route: route.slice(s, e + 1),
        shift: [forward.dep[s], backward.dep[last - e]],
        keep: config.keepShare
      });
    });
  }
  return { network, lines, headway: config.headway, connectionWait: config.connectionWait, reroute: config.reroute };
}

// Kennzahlen der Konfiguration: Anteil erhaltener Streckenkilometer, Halte, Linien.
export function describeConfig(network, lines, base) {
  const totalKm = network.edges.reduce((s, e) => s + e.km, 0);
  const openKm = network.edges.filter((e) => !e.closed).reduce((s, e) => s + e.km, 0);
  const stopping = new Set();
  for (const line of lines) for (const c of line.route) if (!c.startsWith('-')) stopping.add(c);
  return {
    networkShare: openKm / totalKm,
    stops: stopping.size,
    totalStations: base.stations.length,
    lines: new Set(lines.map((l) => l.id.split('.')[0])).size,
    totalLines: base.lines.length
  };
}
