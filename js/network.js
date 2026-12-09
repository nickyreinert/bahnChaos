// Netzgraph: Bahnhöfe (Knoten) und Streckenabschnitte (Kanten).

const EARTH_RADIUS_KM = 6371;
// Zusammenhängend eingleisige Stücke ab dieser Länge sind Engpässe (Gegenzüge schließen sich aus).
// Kürzere eingleisige Stücke liegen an Knoten und Abzweigen; vermutlich überwiegend Verbindungskurven,
// die im Betrieb je Richtung getrennt liegen (nicht geprüft). Modellannahme.
export const SINGLE_TRACK_MIN_KM = 5;

// Richtungsunabhängiger Schlüssel eines Abschnitts, z. B. "AH|AHAR".
export function edgeKey(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

// Eindeutige Schlüssel aller Abschnitte in der Reihenfolge von routes. Parallele Abschnitte zwischen denselben
// Bahnhöfen (z. B. Neubau- und Altstrecke) erhalten ab dem zweiten den Zusatz "#2", "#3", …
export function edgeKeys(routes) {
  const count = new Map();
  return routes.map((r) => {
    const key = edgeKey(r.a, r.b);
    const n = (count.get(key) ?? 0) + 1;
    count.set(key, n);
    return n > 1 ? `${key}#${n}` : key;
  });
}

export function haversineKm(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

// stations: [{id, name, lat, lon, category}], routes: [{a, b}],
// geometry: [{a, b, km, profile: [[km, vmax, gleise], …], geometry: [[lat, lon], …]}] (Richtung a → b, gleiche
// Reihenfolge wie routes),
// gleise fehlt → zweigleisig.
// speedFactor skaliert alle Streckengeschwindigkeiten (Infrastruktur-Stellschraube).
export function buildNetwork(stations, routes, geometry, speedFactor = 1) {
  const stationById = new Map(stations.map((s) => [s.id, s]));
  const keys = edgeKeys(routes);
  const edges = routes.map((r, index) => {
    if (!stationById.has(r.a) || !stationById.has(r.b)) throw new Error(`Unbekannter Bahnhof in Strecke ${r.a}–${r.b}`);
    const g = geometry[index];
    if (!g || g.a !== r.a || g.b !== r.b) throw new Error(`Keine Geometrie für Strecke ${r.a}–${r.b}`);
    let start = 0;
    const segments = g.profile.map(([km, v, tracks = 2]) => {
      const seg = { start, end: start + km, v: v * speedFactor, tracks };
      start += km;
      return seg;
    });
    // Eingleisige Engpässe in km ab a.
    const singleTrack = [];
    for (const seg of segments) {
      const last = singleTrack[singleTrack.length - 1];
      if (seg.tracks !== 1) continue;
      if (last && Math.abs(last.end - seg.start) < 1e-9) last.end = seg.end;
      else singleTrack.push({ start: seg.start, end: seg.end });
    }
    // Kilometrierung der Stützpunkte, skaliert auf die Profillänge.
    const raw = [0];
    for (let i = 1; i < g.geometry.length; i++) {
      const [lat1, lon1] = g.geometry[i - 1];
      const [lat2, lon2] = g.geometry[i];
      raw.push(raw[i - 1] + haversineKm({ lat: lat1, lon: lon1 }, { lat: lat2, lon: lon2 }));
    }
    const scale = raw[raw.length - 1] > 0 ? start / raw[raw.length - 1] : 0;
    return {
      index, a: r.a, b: r.b, key: keys[index], closed: false, km: start, segments,
      singleTrack: singleTrack.filter((x) => x.end - x.start >= SINGLE_TRACK_MIN_KM),
      geometry: g.geometry, cum: raw.map((x) => x * scale)
    };
  });
  const edgeByPair = new Map(); // erster Abschnitt je Bahnhofspaar
  for (const e of edges) {
    if (!edgeByPair.has(`${e.a}|${e.b}`)) edgeByPair.set(`${e.a}|${e.b}`, { edge: e.index, dir: 0 });
    if (!edgeByPair.has(`${e.b}|${e.a}`)) edgeByPair.set(`${e.b}|${e.a}`, { edge: e.index, dir: 1 });
  }
  const neighbors = new Map(stations.map((s) => [s.id, []])); // Bahnhof → [{ to, edge, dir }]
  for (const e of edges) {
    neighbors.get(e.a).push({ to: e.b, edge: e.index, dir: 0 });
    neighbors.get(e.b).push({ to: e.a, edge: e.index, dir: 1 });
  }
  return {
    stations,
    stationById,
    edges,
    neighbors,
    // Richtung 0: a → b, Richtung 1: b → a. Bei parallelen Abschnitten der erste.
    leg(from, to) {
      const leg = edgeByPair.get(`${from}|${to}`);
      if (!leg) throw new Error(`Keine Strecke zwischen ${from} und ${to}`);
      return leg;
    }
  };
}

// Zulässige Geschwindigkeit an Position pos (km ab Einfahrt in Fahrtrichtung dir).
export function speedLimit(edge, dir, pos) {
  const s = dir === 0 ? pos : edge.km - pos;
  const { segments } = edge;
  for (const seg of segments) if (s < seg.end) return seg.v;
  return segments[segments.length - 1].v;
}

// [lat, lon] an Position pos (km ab Einfahrt in Fahrtrichtung dir).
export function pointAt(edge, dir, pos) {
  const s = Math.min(Math.max(dir === 0 ? pos : edge.km - pos, 0), edge.km);
  const { cum, geometry } = edge;
  let i = 1;
  while (i < cum.length - 1 && cum[i] < s) i++;
  const span = cum[i] - cum[i - 1];
  const f = span > 0 ? (s - cum[i - 1]) / span : 0;
  const [lat1, lon1] = geometry[i - 1];
  const [lat2, lon2] = geometry[i];
  return [lat1 + (lat2 - lat1) * f, lon1 + (lon2 - lon1) * f];
}
