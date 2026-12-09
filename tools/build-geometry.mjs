// Erzeugt data/geometry.json aus dem DB-Datensatz "Geo-Streckennetz" (DB Netz AG, Stand 10/2019, CC BY 4.0).
// Für jeden Abschnitt aus data/routes.json wird der schnellste Weg im realen Gleisnetz gesucht.
// Ergebnis je Abschnitt: reale Länge, Profil aus Geschwindigkeit und Gleisanzahl, vereinfachte Linienführung.
//
// Quelle: data/raw/geo-streckennetz-2019.zip (unveränderte Shapefile-Dateien des Datensatzes).
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { haversineKm } from '../js/network.js';

const require = createRequire(import.meta.url);
const shapefile = require('shapefile');
const { unzipSync } = require('fflate');
const root = new URL('..', import.meta.url).pathname;
const read = (f) => JSON.parse(readFileSync(`${root}data/${f}`, 'utf8'));

const raw = unzipSync(readFileSync(`${root}data/raw/geo-streckennetz-2019.zip`));

// S-Bahn-, Hafen- und Seilzugstrecken bleiben außen vor. Reine Güterstrecken werden nur
// mit Aufschlag auf die Fahrzeit benutzt: Einige Verbindungskurven im Personenverkehr sind in
// den Daten als Güterstrecke geführt (z. B. Groß Gleidingen – Braunschweig).
const USAGE_PENALTY = { 'Pz-Bahn': 1, 'Pz/Gz-Bahn': 1, 'Gz-Bahn': 1.5 };
// Obergrenze des Geschwindigkeitsbands als vmax. Fehlende Angabe: Modellannahme 100 km/h.
const UNKNOWN_SPEED = 100;
// Eingleisige Abschnitte mit Aufschlag auf die Fahrzeit: Wo eine zweigleisige Parallelstrecke
// existiert, wählt der Weg diese (Modellannahme, entspricht der üblichen Betriebsführung).
const SINGLE_TRACK_PENALTY = 1.2;
const SNAP_MAX_KM = 0.8;
const SIMPLIFY_KM = 0.03;

function bandMax(text) {
  const m = text && text.match(/bis (\d+) km\/h/);
  return m ? Number(m[1]) : UNKNOWN_SPEED;
}

// Graph: Knoten = Stützpunkte, Kanten = Liniensegmente.
// Abzweige liegen in den Daten oft als Endpunkt eines Datensatzes nahe einem inneren Stützpunkt
// eines anderen, nicht exakt deckungsgleich. Endpunkte werden deshalb mit allen Stützpunkten
// im Umkreis von JOIN_KM verschmolzen. Innere Stützpunkte untereinander nie, damit kreuzende
// Strecken ohne Verbindung getrennt bleiben.
// 30 m: Mit 15 m blieb das Ende der NBS Erfurt – Ebensfeld (5919) von Strecke 5100 getrennt, und der Weg
// Erfurt – Bamberg lief über eine eingleisige Nebenstrecke.
const JOIN_KM = 0.03;
const nodeIndex = new Map();
const nodes = []; // { lat, lon }
function node(lon, lat) {
  const key = `${lon.toFixed(6)},${lat.toFixed(6)}`;
  let i = nodeIndex.get(key);
  if (i === undefined) {
    i = nodes.length;
    nodeIndex.set(key, i);
    nodes.push({ lat, lon });
  }
  return i;
}

const lines = []; // [{ ids, v }]
const source = await shapefile.open(raw['strecken_polyline.shp'], raw['strecken_polyline.dbf'], { encoding: 'utf-8' });
for (;;) {
  const { done, value } = await source.read();
  if (done) break;
  const p = value.properties;
  const penalty = USAGE_PENALTY[p.bahnnutzun];
  if (!penalty) continue;
  const tracks = p.gleisanzah === 'eingleisig' ? 1 : 2;
  lines.push({ ids: value.geometry.coordinates.map((c) => node(...c)), v: bandMax(p.geschwindi), nr: p.strecke_nr, penalty, tracks });
}

const parent = nodes.map((_, i) => i);
const find = (x) => {
  while (parent[x] !== x) x = parent[x] = parent[parent[x]];
  return x;
};
const CELL = 0.001;
const cellKey = (p) => `${Math.floor(p.lon / CELL)},${Math.floor(p.lat / CELL)}`;
const grid = new Map();
nodes.forEach((p, i) => {
  const k = cellKey(p);
  if (!grid.has(k)) grid.set(k, []);
  grid.get(k).push(i);
});
for (const { ids } of lines) {
  for (const e of [ids[0], ids[ids.length - 1]]) {
    const p = nodes[e];
    const cx = Math.floor(p.lon / CELL);
    const cy = Math.floor(p.lat / CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const j of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (j !== e && haversineKm(p, nodes[j]) <= JOIN_KM) parent[find(j)] = find(e);
        }
      }
    }
  }
}

const adj = nodes.map(() => []); // [{ to, km, v }], nur an Repräsentanten belegt
for (const { ids, v, nr, penalty, tracks } of lines) {
  for (let k = 1; k < ids.length; k++) {
    const a = find(ids[k - 1]);
    const b = find(ids[k]);
    if (a === b) continue;
    const km = haversineKm(nodes[a], nodes[b]);
    adj[a].push({ to: b, km, v, nr, penalty, tracks });
    adj[b].push({ to: a, km, v, nr, penalty, tracks });
  }
}

// Je Streckennummer der nächstgelegene Knoten im Umkreis. In großen Bahnhöfen laufen mehrere
// Strecken zusammen, die in den Daten nicht immer am Bahnhofspunkt verknüpft sind.
const nodeLines = nodes.map(() => null);
for (const { ids, nr } of lines) {
  for (const id of ids) {
    const r = find(id);
    (nodeLines[r] ??= new Set()).add(nr);
  }
}
function snapCandidates(station) {
  const best = new Map(); // nr -> { node, km }
  for (let i = 0; i < nodes.length; i++) {
    if (!adj[i].length) continue;
    if (Math.abs(nodes[i].lat - station.lat) > 0.02 || Math.abs(nodes[i].lon - station.lon) > 0.03) continue;
    const d = haversineKm(station, nodes[i]);
    if (d > SNAP_MAX_KM) continue;
    for (const nr of nodeLines[i]) {
      if (!best.has(nr) || best.get(nr).km > d) best.set(nr, { node: i, km: d });
    }
  }
  if (!best.size) throw new Error(`${station.name}: kein Gleis im Umkreis von ${SNAP_MAX_KM} km`);
  return [...new Set([...best.values()].map((c) => c.node))];
}

// Dijkstra nach Fahrzeit bei Höchstgeschwindigkeit von allen Startkandidaten zum ersten
// erreichten Zielkandidaten. Gibt die Knoten- und Segmentfolge zurück.
function fastestPath(fromList, toList) {
  const targets = new Set(toList);
  const time = new Float64Array(nodes.length).fill(Infinity);
  const prev = new Int32Array(nodes.length).fill(-1);
  const prevSeg = new Array(nodes.length);
  const heap = fromList.map((f) => [0, f]);
  for (const f of fromList) time[f] = 0;
  let to = -1;
  const push = (item) => {
    heap.push(item);
    let i = heap.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent][0] <= heap[i][0]) break;
      [heap[parent], heap[i]] = [heap[i], heap[parent]];
      i = parent;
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
  while (heap.length) {
    const [t, u] = pop();
    if (targets.has(u)) {
      to = u;
      break;
    }
    if (t > time[u]) continue;
    for (const seg of adj[u]) {
      const nt = t + (seg.km / seg.v) * seg.penalty * (seg.tracks === 1 ? SINGLE_TRACK_PENALTY : 1);
      if (nt < time[seg.to]) {
        time[seg.to] = nt;
        prev[seg.to] = u;
        prevSeg[seg.to] = seg;
        push([nt, seg.to]);
      }
    }
  }
  if (to < 0) return null;
  const path = [];
  let u = to;
  for (; prev[u] >= 0; u = prev[u]) path.push({ node: u, seg: prevSeg[u] });
  path.push({ node: u, seg: null });
  return path.reverse();
}

// Douglas-Peucker auf lokal ebener Projektion.
function simplify(points, tol) {
  const lat0 = (points[0].lat * Math.PI) / 180;
  const xy = points.map((p) => [p.lon * 111.32 * Math.cos(lat0), p.lat * 110.57]);
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    const [x1, y1] = xy[s];
    const [x2, y2] = xy[e];
    const len = Math.hypot(x2 - x1, y2 - y1) || 1e-9;
    let maxD = 0;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = Math.abs((x2 - x1) * (y1 - xy[i][1]) - (x1 - xy[i][0]) * (y2 - y1)) / len;
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > tol) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

const stations = new Map(read('stations.json').map((s) => [s.id, s]));
const snapped = new Map([...stations].map(([id, s]) => [id, snapCandidates(s)]));
const result = [];
for (const route of read('routes.json')) {
  const a = stations.get(route.a);
  const b = stations.get(route.b);
  const path = fastestPath(snapped.get(route.a), snapped.get(route.b));
  if (!path) throw new Error(`Kein Weg im Gleisnetz: ${a.name} – ${b.name}`);
  const profile = [];
  for (const { seg } of path.slice(1)) {
    const last = profile[profile.length - 1];
    if (last && last[1] === seg.v && last[2] === seg.tracks) last[0] += seg.km;
    else profile.push([seg.km, seg.v, seg.tracks]);
  }
  const km = profile.reduce((sum, [l]) => sum + l, 0);
  const geometry = simplify(path.map((x) => nodes[x.node]), SIMPLIFY_KM)
    .map((p) => [Number(p.lat.toFixed(5)), Number(p.lon.toFixed(5))]);
  result.push({
    a: route.a,
    b: route.b,
    km: Number(km.toFixed(2)),
    profile: profile.map(([l, v, tracks]) => [Number(l.toFixed(3)), v, tracks]),
    geometry
  });
  const lineNumbers = [];
  for (const { seg } of path.slice(1)) if (lineNumbers[lineNumbers.length - 1] !== seg.nr) lineNumbers.push(seg.nr);
  const hours = profile.reduce((sum, [l, v]) => sum + l / v, 0);
  const singleKm = profile.filter((p) => p[2] === 1).reduce((sum, [l]) => sum + l, 0);
  console.log(`${a.name} – ${b.name}: ${km.toFixed(1)} km (Luftlinie ×${(km / haversineKm(a, b)).toFixed(2)}), Ø bei vmax ${(km / hours).toFixed(0)} km/h, max ${Math.max(...profile.map((p) => p[1]))} km/h, eingleisig ${singleKm.toFixed(1)} km, Strecken ${lineNumbers.join('>')}`);
}
writeFileSync(`${root}data/geometry.json`, '[\n' + result.map((r) => '  ' + JSON.stringify(r)).join(',\n') + '\n]\n');
console.log(`${result.length} Abschnitte, ${result.reduce((s, r) => s + r.geometry.length, 0)} Stützpunkte geschrieben.`);
