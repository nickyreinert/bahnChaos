// Wegsuche im Netzgraphen für Umleitungen.
import { runMinutes } from './trains.js';

// Schnellster Weg von Bahnhof from nach to für Zugtyp type (reine Fahrzeit bei Höchstgeschwindigkeit).
// avoid(edgeIndex) → true schließt einen Abschnitt aus. Gibt { stations, legs, minutes } oder null zurück.
// Dijkstra mit binärem Heap.
export function shortestPath(network, from, to, type, avoid = () => false) {
  const time = new Map([[from, 0]]);
  const prev = new Map();
  const done = new Set();
  const heap = [[0, from]];
  const push = (item) => {
    heap.push(item);
    let i = heap.length - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (heap[up][0] <= heap[i][0]) break;
      [heap[up], heap[i]] = [heap[i], heap[up]];
      i = up;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  for (;;) {
    if (!heap.length) return null;
    const [t, u] = pop();
    if (done.has(u)) continue;
    if (u === to) break;
    done.add(u);
    for (const n of network.neighbors.get(u)) {
      if (avoid(n.edge) || done.has(n.to)) continue;
      const nt = t + runMinutes(network.edges[n.edge], type);
      if (nt < (time.get(n.to) ?? Infinity)) {
        time.set(n.to, nt);
        prev.set(n.to, { from: u, edge: n.edge, dir: n.dir });
        push([nt, n.to]);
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
