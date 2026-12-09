// Wegsuche im Netzgraphen für Umleitungen.
import { runMinutes } from './trains.js';

// Schnellster Weg von Bahnhof from nach to für Zugtyp type (reine Fahrzeit bei Höchstgeschwindigkeit).
// avoid(edgeIndex) → true schließt einen Abschnitt aus. Gibt { stations, legs, minutes } oder null zurück.
export function shortestPath(network, from, to, type, avoid = () => false) {
  const time = new Map([[from, 0]]);
  const prev = new Map();
  const done = new Set();
  for (;;) {
    let u = null;
    for (const [id, t] of time) if (!done.has(id) && (u === null || t < time.get(u))) u = id;
    if (u === null) return null;
    if (u === to) break;
    done.add(u);
    for (const n of network.neighbors.get(u)) {
      if (avoid(n.edge) || done.has(n.to)) continue;
      const t = time.get(u) + runMinutes(network.edges[n.edge], type);
      if (t < (time.get(n.to) ?? Infinity)) {
        time.set(n.to, t);
        prev.set(n.to, { from: u, edge: n.edge, dir: n.dir });
      }
    }
  }
  const stations = [to];
  const legs = [];
  for (let id = to; id !== from; id = prev.get(id).from) {
    const p = prev.get(id);
    legs.unshift({ edge: p.edge, dir: p.dir });
    stations.unshift(p.from);
  }
  return { stations, legs, minutes: time.get(to) };
}
