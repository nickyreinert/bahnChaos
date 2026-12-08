// Netzgraph: Bahnhöfe (Knoten) und Streckenabschnitte (Kanten).

// Luftlinie × Umwegfaktor ≈ Streckenlänge. Modellannahme, nicht gemessen.
export const DETOUR_FACTOR = 1.2;

const EARTH_RADIUS_KM = 6371;

export function haversineKm(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

// stations: [{id, name, lat, lon, category}], routes: [{a, b, vmax}]
export function buildNetwork(stations, routes) {
  const stationById = new Map(stations.map((s) => [s.id, s]));
  const edges = routes.map((r, index) => {
    const a = stationById.get(r.a);
    const b = stationById.get(r.b);
    if (!a || !b) throw new Error(`Unbekannter Bahnhof in Strecke ${r.a}–${r.b}`);
    return { index, a: r.a, b: r.b, vmax: r.vmax, km: haversineKm(a, b) * DETOUR_FACTOR };
  });
  const edgeByPair = new Map();
  for (const e of edges) {
    edgeByPair.set(`${e.a}|${e.b}`, { edge: e.index, dir: 0 });
    edgeByPair.set(`${e.b}|${e.a}`, { edge: e.index, dir: 1 });
  }
  return {
    stations,
    stationById,
    edges,
    // Richtung 0: a → b, Richtung 1: b → a
    leg(from, to) {
      const leg = edgeByPair.get(`${from}|${to}`);
      if (!leg) throw new Error(`Keine Strecke zwischen ${from} und ${to}`);
      return leg;
    }
  };
}
