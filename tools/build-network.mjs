// Erzeugt Netz und Fahrplan aus echten Daten:
// - Fahrplan: GTFS-Feeds von gtfs.de (Daten DELFI e.V., CC BY 4.0), Stichtag REFERENCE_DATE.
//   Fernverkehr vollständig, aus dem Regionalverkehr nur Linien „RE…“.
// - Strecken: DB-Datensatz „Geo-Streckennetz“ (DB Netz AG, Stand 10/2019, CC BY 4.0).
// - RIL100-Kürzel und Bahnhofskategorie: DB-Stationsdaten (npm: db-stations).
// Schreibt data/stations.json, routes.json, geometry.json, timetable.json.
//
// Knoten sind alle Halte der übernommenen Fahrten. Für jedes Paar aufeinanderfolgender Halte wird der
// schnellste Weg im Gleisnetz gesucht und an jedem anderen Halt geteilt, den er durchfährt. So teilen sich
// Züge mit unterschiedlichen Halten dieselben Abschnitte.
//
// Quellen (unverändert): data/raw/geo-streckennetz-2019.zip, data/raw/gtfs-de-fv-2026-12-05.zip,
// data/raw/gtfs-de-rv-2026-12-05.zip.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { haversineKm } from '../js/network.js';

const require = createRequire(import.meta.url);
const shapefile = require('shapefile');
const { unzipSync } = require('fflate');
const root = new URL('..', import.meta.url).pathname;

// Ein Werktag nach dem Fahrplanwechsel am 13.12.2026. Modellannahme: jeder Simulationstag fährt diesen Fahrplan.
const REFERENCE_DATE = '20261216';
const REFERENCE_WEEKDAY = 'wednesday';
const FEEDS = [
  { file: 'gtfs-de-fv-2026-12-05.zip', prefix: 'f', keep: () => true },
  { file: 'gtfs-de-rv-2026-12-05.zip', prefix: 'r', keep: (name) => /^RE/.test(name) }
];

// S-Bahn-, Hafen- und Seilzugstrecken bleiben außen vor. Reine Güterstrecken werden nur
// mit Aufschlag auf die Fahrzeit benutzt: Einige Verbindungskurven im Personenverkehr sind in
// den Daten als Güterstrecke geführt (z. B. Groß Gleidingen – Braunschweig).
const USAGE_PENALTY = { 'Pz-Bahn': 1, 'Pz/Gz-Bahn': 1, 'Gz-Bahn': 1.5 };
// Obergrenze des Geschwindigkeitsbands als vmax. Fehlende Angabe: Modellannahme 100 km/h.
const UNKNOWN_SPEED = 100;
// Eingleisige Abschnitte mit Aufschlag auf die Fahrzeit: Wo eine zweigleisige Parallelstrecke
// existiert, wählt der Weg diese (Modellannahme, entspricht der üblichen Betriebsführung).
const SINGLE_TRACK_PENALTY = 1.2;
// Halt → Gleis: nächster Stützpunkt je Streckennummer in diesem Umkreis.
const SNAP_MAX_KM = 0.8;
// Zugangskosten zu einem Gleis, das weiter vom Halt entfernt liegt als das nächste: Mehrentfernung bei
// dieser Geschwindigkeit. Ohne sie beginnen Wege an einem Halt der Altstrecke auf einer nahen Neubaustrecke.
// Modellannahme.
const ACCESS_KMH = 4;
// Ein Weg durchfährt einen Halt, wenn er einen Stützpunkt berührt, der dem Halt näher liegt als PASS_KM.
const PASS_KM = 0.4;
// Halt aus GTFS → DB-Station (RIL100, Kategorie), wenn näher als MATCH_KM.
const MATCH_KM = 0.4;
// Weg zwischen zwei Halten unplausibel (fehlende Verbindung in den Daten von 2019): länger als
// DETOUR_FACTOR × Luftlinie + DETOUR_EXTRA_KM. Die Fahrt wird dort geteilt.
const DETOUR_FACTOR = 2;
const DETOUR_EXTRA_KM = 10;
const SIMPLIFY_KM = 0.03;
const MODEL_VMAX = { ICE: 300, IC: 200, RE: 160 }; // wie js/trains.js
// Wegsuche je Zugtyp mit dessen Höchstgeschwindigkeit. RE fahren auf Schnellfahrstrecken (ab 250 km/h) nur,
// wo es keine ähnlich schnelle Alternative gibt: Aufschlag auf die Fahrzeit. Modellannahme.
const RE_HIGHSPEED_PENALTY = 1.5;

function bandMax(text) {
  const m = text && text.match(/bis (\d+) km\/h/);
  return m ? Number(m[1]) : UNKNOWN_SPEED;
}

// --- Gleisnetz ---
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

const geo = unzipSync(readFileSync(`${root}data/raw/geo-streckennetz-2019.zip`));
const lines = []; // [{ ids, v }]
const source = await shapefile.open(geo['strecken_polyline.shp'], geo['strecken_polyline.dbf'], { encoding: 'utf-8' });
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
const SNAP_CELL = 0.01;
const snapGrid = new Map();
nodes.forEach((p, i) => {
  if (!adj[i].length) return;
  const k = `${Math.floor(p.lon / SNAP_CELL)},${Math.floor(p.lat / SNAP_CELL)}`;
  if (!snapGrid.has(k)) snapGrid.set(k, []);
  snapGrid.get(k).push(i);
});
// maxKm: Umkreis. Gibt die Knoten (je Streckennummer der nächste) zurück, leer, wenn kein Gleis in der Nähe.
function snapCandidates(station, maxKm) {
  const best = new Map(); // nr -> { node, km }
  const cx = Math.floor(station.lon / SNAP_CELL);
  const cy = Math.floor(station.lat / SNAP_CELL);
  for (let dx = -2; dx <= 2; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (const i of snapGrid.get(`${cx + dx},${cy + dy}`) ?? []) {
        const d = haversineKm(station, nodes[i]);
        if (d > maxKm) continue;
        for (const nr of nodeLines[i]) {
          if (!best.has(nr) || best.get(nr).km > d) best.set(nr, { node: i, km: d });
        }
      }
    }
  }
  return [...new Set([...best.values()].map((c) => c.node))];
}

// Dijkstra nach Fahrzeit bei Höchstgeschwindigkeit von den Startkandidaten zum günstigsten Zielkandidaten.
// from, to: Map Knoten → Zugangskosten in Stunden. Gibt die Knotenfolge mit Segmenten zurück.
const time = new Float64Array(nodes.length).fill(Infinity);
const prev = new Int32Array(nodes.length).fill(-1);
const prevSeg = new Array(nodes.length);
function fastestPath(from, to, limitHours, type) {
  const vmax = MODEL_VMAX[type];
  const hsPenalty = type === 'RE' ? RE_HIGHSPEED_PENALTY : 1;
  const touched = [];
  const heap = [];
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
  for (const [f, cost] of from) {
    time[f] = cost;
    touched.push(f);
    push([cost, f]);
  }
  let end = -1;
  let best = Infinity;
  while (heap.length) {
    const [t, u] = pop();
    if (t > limitHours || t >= best) break;
    if (t > time[u]) continue;
    if (to.has(u) && t + to.get(u) < best) {
      best = t + to.get(u);
      end = u;
    }
    for (const seg of adj[u]) {
      const nt = t + (seg.km / Math.min(seg.v, vmax)) * seg.penalty * (seg.tracks === 1 ? SINGLE_TRACK_PENALTY : 1) * (seg.v >= 250 ? hsPenalty : 1);
      if (nt < time[seg.to]) {
        if (time[seg.to] === Infinity) touched.push(seg.to);
        time[seg.to] = nt;
        prev[seg.to] = u;
        prevSeg[seg.to] = seg;
        push([nt, seg.to]);
      }
    }
  }
  let path = null;
  if (end >= 0) {
    path = [];
    let u = end;
    for (; prev[u] >= 0; u = prev[u]) path.push({ node: u, seg: prevSeg[u] });
    path.push({ node: u, seg: null });
    path.reverse();
  }
  for (const i of touched) {
    time[i] = Infinity;
    prev[i] = -1;
  }
  return path;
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

// --- GTFS ---
function parseCsv(text, onRow) {
  let pos = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let header = null;
  while (pos < text.length) {
    let end = text.indexOf('\n', pos);
    if (end < 0) end = text.length;
    let line = text.slice(pos, end);
    pos = end + 1;
    if (line.endsWith('\r')) line = line.slice(0, -1);
    if (!line) continue;
    let fields;
    if (!line.includes('"')) {
      fields = line.split(',');
    } else {
      fields = [];
      let cur = '';
      let quoted = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (quoted) {
          if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') quoted = false;
          else cur += c;
        } else if (c === '"') quoted = true;
        else if (c === ',') { fields.push(cur); cur = ''; } else cur += c;
      }
      fields.push(cur);
    }
    if (!header) {
      header = fields;
      continue;
    }
    const row = {};
    header.forEach((h, i) => { row[h] = fields[i] ?? ''; });
    onRow(row);
  }
}
const decoder = new TextDecoder('utf-8');
const csv = (files, name) => {
  const out = [];
  parseCsv(decoder.decode(files[name]), (r) => out.push(r));
  return out;
};
const minutes = (hms) => {
  const [h, m, s] = hms.split(':').map(Number);
  return h * 60 + m + s / 60;
};
function trainType(shortName) {
  if (/^RE/.test(shortName)) return 'RE';
  if (/^(ICE|ECE)\b/.test(shortName)) return 'ICE';
  return 'IC';
}

// DB-Stationen für RIL100 und Kategorie
const dbStations = require('db-stations/full.json').filter((s) => s.ril100 && s.location);
const dbGrid = new Map();
for (const s of dbStations) {
  const k = `${Math.floor(s.location.longitude / SNAP_CELL)},${Math.floor(s.location.latitude / SNAP_CELL)}`;
  if (!dbGrid.has(k)) dbGrid.set(k, []);
  dbGrid.get(k).push(s);
}
function matchDbStation(p) {
  let best = null;
  let bestKm = MATCH_KM;
  const cx = Math.floor(p.lon / SNAP_CELL);
  const cy = Math.floor(p.lat / SNAP_CELL);
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (const s of dbGrid.get(`${cx + dx},${cy + dy}`) ?? []) {
        const d = haversineKm(p, { lat: s.location.latitude, lon: s.location.longitude });
        if (d < bestKm) {
          bestKm = d;
          best = s;
        }
      }
    }
  }
  return best;
}

const stationByKey = new Map(); // RIL100 oder Name → { id, name, lat, lon, category, snap, pass }
const unmapped = new Set();
let unmatchedCount = 0;
// GTFS-Halt (Elternstation) → Bahnhof im Modell oder null (kein Gleis in der Nähe, z. B. im Ausland).
function resolveStation(stop) {
  const p = { lat: Number(stop.stop_lat), lon: Number(stop.stop_lon) };
  const db = matchDbStation(p);
  const key = db ? db.ril100 : `${stop.stop_name}|${p.lat.toFixed(2)}|${p.lon.toFixed(2)}`;
  if (stationByKey.has(key)) return stationByKey.get(key);
  const pos = db ? { lat: db.location.latitude, lon: db.location.longitude } : p;
  const snap = snapCandidates(pos, SNAP_MAX_KM);
  let station = null;
  if (snap.length) {
    station = {
      id: db ? db.ril100 : `X${++unmatchedCount}`,
      name: db ? db.name : stop.stop_name,
      lat: pos.lat,
      lon: pos.lon,
      category: db ? db.category : null,
      snap,
      pass: snapCandidates(pos, PASS_KM)
    };
  } else {
    unmapped.add(stop.stop_name);
  }
  stationByKey.set(key, station);
  return station;
}

const rawTrips = []; // { id, lineKey, shortName, stops: [{ station, arr, dep }] }
const lineInfo = new Map(); // lineKey → { shortName, agency }
for (const feed of FEEDS) {
  const files = unzipSync(readFileSync(`${root}data/raw/${feed.file}`));
  const routes = new Map(csv(files, 'routes.txt').map((r) => [r.route_id, r]));
  const agencies = new Map(csv(files, 'agency.txt').map((a) => [a.agency_id, a.agency_name]));
  const active = new Set();
  for (const c of csv(files, 'calendar.txt')) {
    if (c[REFERENCE_WEEKDAY] === '1' && c.start_date <= REFERENCE_DATE && REFERENCE_DATE <= c.end_date) active.add(c.service_id);
  }
  for (const c of csv(files, 'calendar_dates.txt')) {
    if (c.date !== REFERENCE_DATE) continue;
    if (c.exception_type === '1') active.add(c.service_id);
    else active.delete(c.service_id);
  }
  const trips = new Map();
  for (const t of csv(files, 'trips.txt')) {
    const route = routes.get(t.route_id);
    if (!active.has(t.service_id) || !feed.keep(route.route_short_name)) continue;
    // Fernverkehr: Linie = Liniennummer (Codesharing-Betreiber zusammengefasst). RE: Liniennummer je Betreiber.
    const lineKey = feed.prefix === 'f' ? route.route_short_name : `${route.route_short_name}|${agencies.get(route.agency_id)}`;
    lineInfo.set(lineKey, { shortName: route.route_short_name });
    trips.set(t.trip_id, { id: `${feed.prefix}${t.trip_id}`, lineKey, shortName: route.route_short_name, times: [] });
  }
  const stops = new Map(csv(files, 'stops.txt').map((s) => [s.stop_id, s]));
  parseCsv(decoder.decode(files['stop_times.txt']), (st) => {
    const trip = trips.get(st.trip_id);
    if (trip) trip.times.push(st);
  });
  for (const trip of trips.values()) {
    trip.times.sort((a, b) => Number(a.stop_sequence) - Number(b.stop_sequence));
    const list = [];
    for (const st of trip.times) {
      const stop = stops.get(st.stop_id);
      const station = resolveStation(stops.get(stop.parent_station) ?? stop);
      const dep = minutes(st.departure_time || st.arrival_time);
      const arr = minutes(st.arrival_time || st.departure_time);
      const last = list[list.length - 1];
      if (last && last.station === station && station) last.dep = dep;
      else list.push({ station, arr, dep });
    }
    rawTrips.push({ id: trip.id, lineKey: trip.lineKey, shortName: trip.shortName, stops: list });
  }
}

// Doppelt geführte Fahrten (Codesharing) nur einmal.
const seen = new Set();
const uniqueTrips = rawTrips.filter((t) => {
  const sig = t.stops.map((s) => `${s.station?.id}@${s.dep}`).join(',');
  if (seen.has(sig)) return false;
  seen.add(sig);
  return true;
});

// Weg je Haltepaar (ungerichtet), zerlegt an durchfahrenen Halten.
const passByNode = new Map(); // Knoten → [station]
for (const s of stationByKey.values()) {
  if (!s) continue;
  for (const n of s.pass) {
    if (!passByNode.has(n)) passByNode.set(n, []);
    passByNode.get(n).push(s);
  }
}
const paths = new Map(); // "a|b" → { from: id, path } oder null
const pairs = new Map(); // "a|b" → { ids: [station-id …], keys: [Abschnitt …] } von a nach b
// Abschnitte je Bahnhofspaar und vorherrschender Streckennummer: Neubau- und Altstrecke zwischen denselben
// Bahnhöfen bleiben getrennte Abschnitte.
const edges = new Map(); // "a|b|nr" → { a, b, hours, path }
let rejected = 0;
function edgeId(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}
// Schnellster Weg zwischen zwei aufeinanderfolgenden Halten für Zugtyp type oder null, wenn unplausibel.
function findPath(a, b, type) {
  const key = `${edgeId(a.id, b.id)}|${type}`;
  if (paths.has(key)) return paths.get(key);
  const air = haversineKm(a, b);
  // Liegen zwei nahe Halte am selben Stützpunkt (z. B. Koblenz Hbf und Stadtmitte), je nur der nächste Stützpunkt.
  const shared = a.snap.some((n) => b.snap.includes(n));
  const access = (s) => {
    const d = new Map(s.snap.map((n) => [n, haversineKm(s, nodes[n])]));
    const min = Math.min(...d.values());
    if (shared) return new Map([[[...d].find(([, x]) => x === min)[0], 0]]);
    return new Map([...d].map(([n, x]) => [n, (x - min) / ACCESS_KMH]));
  };
  const from = access(a);
  const to = access(b);
  const same = shared && [...from.keys()][0] === [...to.keys()][0];
  const path = same ? null : fastestPath(from, to, ((DETOUR_FACTOR * air + DETOUR_EXTRA_KM) / 60) * 2 + 1, type);
  const km = path ? path.slice(1).reduce((s, x) => s + x.seg.km, 0) : Infinity;
  const result = !path || km > DETOUR_FACTOR * air + DETOUR_EXTRA_KM ? null : { from: a.id, path };
  if (!result) rejected += 1;
  paths.set(key, result);
  return result;
}

// Streckennummern, auf denen ein Halt bedient wird: Segmente der Wege, die dort beginnen oder enden,
// soweit sie näher als PASS_KM am Halt liegen.
const servedLines = new Map(); // station-id → Set(Streckennummer)
for (const t of uniqueTrips) {
  for (let i = 1; i < t.stops.length; i++) {
    const a = t.stops[i - 1].station;
    const b = t.stops[i].station;
    if (!a || !b || a === b) continue;
    const r = findPath(a, b, trainType(t.shortName));
    if (!r) continue;
    for (const s of [a, b]) {
      if (!servedLines.has(s.id)) servedLines.set(s.id, new Set());
      for (const x of r.path) if (x.seg && haversineKm(s, nodes[x.node]) <= PASS_KM) servedLines.get(s.id).add(x.seg.nr);
    }
  }
}

// Weg a → b, zerlegt an den Halten, die er durchfährt: Er berührt einen Stützpunkt nahe dem Halt auf einer
// Strecke, auf der der Halt bedient wird. Eine Neubaustrecke neben einem Bahnhof der Altstrecke durchfährt
// diesen also nicht. Gibt { ids, keys } (Bahnhöfe und Abschnitte in Fahrtrichtung) zurück oder null.
function decompose(a, b, type) {
  const key = `${edgeId(a.id, b.id)}|${type}`;
  if (pairs.has(key)) {
    const r = pairs.get(key);
    return r.ids[0] !== a.id ? { ids: [...r.ids].reverse(), keys: [...r.keys].reverse() } : r;
  }
  const found = findPath(a, b, type);
  if (!found) return null;
  const path = found.from === a.id ? found.path : [...found.path].reverse().map((x, k, arr) => ({ node: x.node, seg: k ? arr[k - 1].seg : null }));
  const cuts = [{ k: 0, station: a }];
  const used = new Set([a.id, b.id]);
  for (let k = 1; k < path.length - 1; k++) {
    for (const s of passByNode.get(path[k].node) ?? []) {
      const served = servedLines.get(s.id);
      if (used.has(s.id) || cuts[cuts.length - 1].k === k || !served) continue;
      if (!served.has(path[k].seg.nr) && !served.has(path[k + 1].seg.nr)) continue;
      used.add(s.id);
      cuts.push({ k, station: s });
    }
  }
  cuts.push({ k: path.length - 1, station: b });
  const keys = [];
  for (let c = 1; c < cuts.length; c++) {
    const sub = path.slice(cuts[c - 1].k, cuts[c].k + 1);
    const hours = sub.slice(1).reduce((s, x) => s + x.seg.km / x.seg.v, 0);
    const kmByNr = new Map();
    for (const x of sub.slice(1)) kmByNr.set(x.seg.nr, (kmByNr.get(x.seg.nr) ?? 0) + x.seg.km);
    const nr = [...kmByNr].sort((x, y) => y[1] - x[1])[0][0];
    const id = `${edgeId(cuts[c - 1].station.id, cuts[c].station.id)}|${nr}`;
    const prevEdge = edges.get(id);
    if (!prevEdge || hours < prevEdge.hours) edges.set(id, { a: cuts[c - 1].station.id, b: cuts[c].station.id, hours, path: sub });
    keys.push(id);
  }
  const result = { ids: cuts.map((c) => c.station.id), keys };
  pairs.set(key, result);
  return result;
}

// Fahrten: Laufweg mit Durchfahrten, geteilt an Halten ohne Gleis und an unplausiblen Wegen.
const trips = [];
const stats = { pieces: 0, dropped: 0 };
for (const t of uniqueTrips) {
  let piece = [];
  const pieces = [];
  const flush = () => {
    if (piece.filter((x) => x.stop).length >= 2) pieces.push(piece);
    else if (piece.length) stats.dropped += 1;
    piece = [];
  };
  for (let i = 0; i < t.stops.length; i++) {
    const s = t.stops[i];
    if (!s.station) {
      flush();
      continue;
    }
    const prevStop = piece[piece.length - 1];
    if (prevStop) {
      const via = decompose(prevStop.s, s.station, trainType(t.shortName));
      if (!via) {
        flush();
      } else {
        piece[piece.length - 1].next = via.keys[0];
        via.ids.slice(1, -1).forEach((id, k) => piece.push({ id, stop: false, next: via.keys[k + 1] }));
      }
    }
    piece.push({ id: s.station.id, s: s.station, stop: true, arr: s.arr, dep: s.dep });
  }
  flush();
  if (pieces.length > 1) stats.pieces += pieces.length - 1;
  pieces.forEach((p, k) => {
    const stopNodes = p.filter((x) => x.stop);
    const times = [];
    stopNodes.forEach((x, i) => {
      if (i > 0) times.push(Number(x.arr.toFixed(2)));
      if (i < stopNodes.length - 1) times.push(Number(x.dep.toFixed(2)));
    });
    // Durchfahrten am Anfang oder Ende eines Teilstücks entfallen.
    const first = p.findIndex((x) => x.stop);
    const last = p.length - 1 - [...p].reverse().findIndex((x) => x.stop);
    trips.push({
      id: pieces.length > 1 ? `${t.id}-${k + 1}` : t.id,
      lineKey: t.lineKey,
      route: p.slice(first, last + 1).map((x) => (x.stop ? x.id : `-${x.id}`)),
      legKeys: p.slice(first, last).map((x) => x.next),
      times
    });
  });
}

// Linien: Kennung je Liniennummer, bei mehrfach vergebener RE-Nummer mit laufender Nummer.
// Name aus dem häufigsten Endpunktpaar.
const stationById = new Map([...stationByKey.values()].filter(Boolean).map((s) => [s.id, s]));
const keysByShort = new Map();
for (const [key, info] of lineInfo) {
  if (!trips.some((t) => t.lineKey === key)) continue;
  if (!keysByShort.has(info.shortName)) keysByShort.set(info.shortName, []);
  keysByShort.get(info.shortName).push(key);
}
const lineId = new Map();
const outLines = [];
for (const [short, keys] of [...keysByShort].sort((x, y) => x[0].localeCompare(y[0], 'de', { numeric: true }))) {
  keys.sort();
  keys.forEach((key, k) => {
    const id = (keys.length > 1 ? `${short}-${k + 1}` : short).replace(/\./g, '');
    lineId.set(key, id);
    const ends = new Map();
    for (const t of trips) {
      if (t.lineKey !== key) continue;
      const pair = [t.route[0], t.route[t.route.length - 1]].sort().join('|');
      ends.set(pair, (ends.get(pair) ?? 0) + 1);
    }
    const [a, b] = [...ends].sort((x, y) => y[1] - x[1])[0][0].split('|');
    outLines.push({ id, type: trainType(short), name: `${short} ${stationById.get(a).name} – ${stationById.get(b).name}` });
  });
}

// Abschnitte: nur, wenn von einer Fahrt befahren. Index = Position in routes.json/geometry.json.
const usedEdges = new Set(trips.flatMap((t) => t.legKeys));
const edgeIndex = new Map([...edges.keys()].filter((k) => usedEdges.has(k)).sort().map((k, i) => [k, i]));
// legs: Index des befahrenen Abschnitts je Teilstrecke (bei parallelen Abschnitten nicht aus dem Laufweg ableitbar).
const outTrips = trips
  .map((t) => ({ id: t.id, line: lineId.get(t.lineKey), route: t.route, legs: t.legKeys.map((k) => edgeIndex.get(k)), times: t.times }))
  .sort((x, y) => x.times[0] - y.times[0] || x.id.localeCompare(y.id));

// Bahnhöfe: nur, wenn von einer Fahrt berührt.
const usedStations = new Set(outTrips.flatMap((t) => t.route.map((c) => c.replace(/^-/, ''))));
const outStations = [...stationById.values()]
  .filter((s) => usedStations.has(s.id))
  .sort((x, y) => x.id.localeCompare(y.id))
  .map((s) => ({ id: s.id, name: s.name, lat: Number(s.lat.toFixed(6)), lon: Number(s.lon.toFixed(6)), category: s.category }));

const outRoutes = [];
const outGeometry = [];
for (const id of edgeIndex.keys()) {
  const e = edges.get(id);
  const profile = [];
  for (const { seg } of e.path.slice(1)) {
    const last = profile[profile.length - 1];
    if (last && last[1] === seg.v && last[2] === seg.tracks) last[0] += seg.km;
    else profile.push([seg.km, seg.v, seg.tracks]);
  }
  const km = profile.reduce((sum, [l]) => sum + l, 0);
  if (km <= 0) throw new Error(`Abschnitt ${id} ohne Länge`);
  const geometry = simplify(e.path.map((x) => nodes[x.node]), SIMPLIFY_KM)
    .map((p) => [Number(p.lat.toFixed(5)), Number(p.lon.toFixed(5))]);
  outRoutes.push({ a: e.a, b: e.b });
  outGeometry.push({
    a: e.a,
    b: e.b,
    km: Number(km.toFixed(2)),
    profile: profile.map(([l, v, tracks]) => [Number(l.toFixed(3)), v, tracks]),
    geometry
  });
}

// Auswertung: planmäßige Fahrzeit zwischen zwei Halten kürzer als die Modellfahrzeit bei Höchstgeschwindigkeit.
const runMin = (g, type) => g.profile.reduce((s, [l, v]) => s + (l / Math.min(v, MODEL_VMAX[type])) * 60, 0);
let legs = 0;
let tooFast = 0;
const lineType = new Map(outLines.map((l) => [l.id, l.type]));
for (const t of outTrips) {
  const type = lineType.get(t.line);
  let model = 0;
  let k = 0;
  for (let i = 1; i < t.route.length; i++) {
    model += runMin(outGeometry[t.legs[i - 1]], type);
    if (t.route[i].startsWith('-')) continue;
    const planned = t.times[2 * k + 1] - t.times[2 * k];
    legs += 1;
    if (planned + 0.5 < model) tooFast += 1;
    model = 0;
    k += 1;
  }
}

writeFileSync(`${root}data/stations.json`, '[\n' + outStations.map((s) => '  ' + JSON.stringify(s)).join(',\n') + '\n]\n');
writeFileSync(`${root}data/routes.json`, '[\n' + outRoutes.map((r) => '  ' + JSON.stringify(r)).join(',\n') + '\n]\n');
writeFileSync(`${root}data/geometry.json`, '[\n' + outGeometry.map((r) => '  ' + JSON.stringify(r)).join(',\n') + '\n]\n');
writeFileSync(`${root}data/timetable.json`, JSON.stringify({
  source: 'gtfs.de (Daten: DELFI e.V., CC BY 4.0), Feeds vom 05.12.2026',
  date: `${REFERENCE_DATE.slice(0, 4)}-${REFERENCE_DATE.slice(4, 6)}-${REFERENCE_DATE.slice(6)}`,
  lines: outLines,
  trips: outTrips
}) + '\n');

const totalKm = outGeometry.reduce((s, g) => s + g.km, 0);
console.log(`GTFS-Fahrten am ${REFERENCE_DATE}: ${rawTrips.length}, ohne Doppelungen ${uniqueTrips.length}`);
console.log(`Halte ohne Gleis im Umkreis von ${SNAP_MAX_KM} km (Ausland oder fehlende Strecke): ${unmapped.size}`);
console.log(`Haltepaare ohne plausiblen Weg (Fahrt dort geteilt): ${rejected}; zusätzliche Teilstücke ${stats.pieces}, verworfene Reste ${stats.dropped}`);
console.log(`Bahnhöfe ${outStations.length} (ohne DB-Zuordnung ${outStations.filter((s) => s.category === null).length}), Abschnitte ${outGeometry.length}, ${totalKm.toFixed(0)} km`);
console.log(`Linien ${outLines.length}, Fahrten ${outTrips.length}, parallele Abschnitte zwischen denselben Bahnhöfen ${outGeometry.length - new Set(outGeometry.map((g) => edgeId(g.a, g.b))).size}`);
console.log(`Haltepaare mit Planfahrzeit unter Modellfahrzeit: ${tooFast} von ${legs} (${((100 * tooFast) / legs).toFixed(1)} %)`);
