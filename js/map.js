// Darstellung mit Leaflet (global L aus assets/vendor/leaflet). Liest den Simulationszustand, ändert ihn nicht.
import { liveDelay } from './simulation.js';
import { pointAt } from './network.js';
import { delayLevel } from './metrics.js';

export const LEVEL_COLORS = {
  green: '#2ecc71',
  yellow: '#f1c40f',
  orange: '#e67e22',
  red: '#e74c3c',
  grey: '#5b6675',
  closed: '#5b6675',
  dim: '#2a3644' // Hervorhebung einer Störung: nicht betroffen
};

const PICK_RADIUS_PX = 15;

// Stützpunkte eines Abschnitts zwischen km start und end (ab a).
function slice(edge, start, end) {
  const points = [pointAt(edge, 0, start)];
  edge.cum.forEach((km, i) => { if (km > start && km < end) points.push(edge.geometry[i]); });
  points.push(pointAt(edge, 0, end));
  return points;
}

export function createMap(element, { germany, network }) {
  const L = globalThis.L;
  const map = L.map(element, { preferCanvas: true, zoomAnimation: false, zoomSnap: 0.25, maxZoom: 10, maxBoundsViscosity: 1 });
  const outline = L.geoJSON(germany, {
    interactive: false,
    style: { color: '#3b4b5e', weight: 1, fillColor: '#121a24', fillOpacity: 1 }
  }).addTo(map);
  // Verschieben und Herauszoomen nur so weit, dass Deutschland den Ausschnitt füllt.
  const bounds = outline.getBounds();
  map.setMaxBounds(bounds.pad(0.05));
  const fit = () => {
    map.setMinZoom(map.getBoundsZoom(bounds));
    map.fitBounds(bounds);
  };
  fit();
  map.attributionControl.setPrefix(false);
  map.attributionControl.addAttribution('Bahnhöfe: Deutsche Bahn (CC BY 4.0) · Strecken: DB Netz AG, Geo-Streckennetz 2019 (CC BY 4.0) · Grenzen: Natural Earth · <a href="https://leafletjs.com">Leaflet</a>');

  const latLng = (id) => {
    const s = network.stationById.get(id);
    return [s.lat, s.lon];
  };
  // Eingleisige Engpässe als heller Rand unter der Strecke.
  for (const e of network.edges) {
    for (const s of e.singleTrack) {
      L.polyline(slice(e, s.start, s.end), { color: '#9fb3c8', weight: 7, opacity: 0.35, interactive: false }).addTo(map);
    }
  }
  const edgeLines = network.edges.map((e) =>
    L.polyline(e.geometry, { color: LEVEL_COLORS.grey, weight: 3, opacity: 0.9, interactive: false }).addTo(map)
  );
  const stationMarkers = new Map(network.stations.map((s) => [
    s.id,
    L.circleMarker([s.lat, s.lon], {
      radius: s.category === 1 ? 5 : 3.5,
      color: '#0b1118',
      weight: 1.5,
      fillColor: LEVEL_COLORS.grey,
      fillOpacity: 1
    }).bindTooltip(s.name, { direction: 'top' }).addTo(map)
  ]));

  // Züge auf eigener Canvas-Ebene, da sie jedes Frame neu gezeichnet werden.
  const canvas = L.DomUtil.create('canvas', 'train-layer', map.getContainer());
  const ctx = canvas.getContext('2d');
  function resize() {
    const size = map.getSize();
    const ratio = window.devicePixelRatio || 1;
    canvas.width = size.x * ratio;
    canvas.height = size.y * ratio;
    canvas.style.width = `${size.x}px`;
    canvas.style.height = `${size.y}px`;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }
  map.on('resize', () => {
    resize();
    fit();
  });
  resize();

  function trainLatLng(tr) {
    if (tr.state !== 'run') return latLng(tr.nodes[tr.i].station);
    const leg = tr.legs[tr.i];
    return pointAt(network.edges[leg.edge], leg.dir, tr.pos);
  }

  return {
    map,

    // Neues Netz nach Änderung der Infrastruktur (gleiche Abschnitte und Geometrie).
    setNetwork(next) {
      network = next;
    },

    popup(latlng, html) {
      L.popup({ className: 'train-popup' }).setLatLng(latlng).setContent(html).openOn(map);
    },

    // stops: Menge der Bahnhöfe mit Halt; Bahnhöfe ohne Halt werden hohl gezeichnet.
    setStatus(status, stops) {
      status.edges.forEach((level, i) => edgeLines[i].setStyle(level === 'closed'
        ? { color: LEVEL_COLORS.closed, opacity: 0.35, dashArray: '3 6', weight: 2 }
        : { color: LEVEL_COLORS[level], opacity: 0.9, dashArray: null, weight: level === 'dim' ? 2 : 3 }));
      for (const [id, level] of status.stations) {
        stationMarkers.get(id).setStyle(stops.has(id)
          ? { fillColor: LEVEL_COLORS[level], fillOpacity: 1, color: '#0b1118' }
          : { fillOpacity: 0, color: LEVEL_COLORS.closed });
      }
    },

    // Nächster Bahnhof zum Klickpunkt (id) oder null.
    nearestStation(clickLatLng) {
      const p = map.latLngToLayerPoint(clickLatLng);
      let best = null;
      let bestDist = PICK_RADIUS_PX;
      for (const s of network.stations) {
        const d = p.distanceTo(map.latLngToLayerPoint([s.lat, s.lon]));
        if (d < bestDist) {
          bestDist = d;
          best = s.id;
        }
      }
      return best;
    },

    // highlight: id einer Störung; dann nur Züge mit Verspätung aus dieser Störung farbig (nach ihrem Anteil).
    drawTrains(sim, highlight = null) {
      const size = map.getSize();
      ctx.clearRect(0, 0, size.x, size.y);
      for (const tr of sim.active) {
        const p = map.latLngToContainerPoint(trainLatLng(tr));
        const share = highlight ? tr.causes.get(highlight) ?? 0 : null;
        ctx.beginPath();
        ctx.arc(p.x, p.y, (tr.type === 'RE' ? 2.5 : 3.5) + (share >= 1 ? 1 : 0), 0, Math.PI * 2);
        ctx.fillStyle = highlight
          ? (share >= 1 ? LEVEL_COLORS[delayLevel(share)] : LEVEL_COLORS.dim)
          : LEVEL_COLORS[delayLevel(liveDelay(tr, sim.t))];
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = tr.type === 'RE' ? '#0b1118' : '#ffffff';
        ctx.stroke();
      }
    },

    // Nächster Streckenabschnitt zum Klickpunkt (Index) oder null.
    nearestEdge(clickLatLng) {
      const p = map.latLngToLayerPoint(clickLatLng);
      let best = null;
      let bestDist = PICK_RADIUS_PX;
      network.edges.forEach((e, i) => {
        const pts = e.geometry.map((g) => map.latLngToLayerPoint(g));
        for (let k = 1; k < pts.length; k++) {
          const d = L.LineUtil.pointToSegmentDistance(p, pts[k - 1], pts[k]);
          if (d < bestDist) {
            bestDist = d;
            best = i;
          }
        }
      });
      return best;
    },

    // Nächster Zug zum Klickpunkt oder null.
    nearestTrain(sim, clickLatLng) {
      const p = map.latLngToLayerPoint(clickLatLng);
      let best = null;
      let bestDist = PICK_RADIUS_PX;
      for (const tr of sim.active) {
        const d = p.distanceTo(map.latLngToLayerPoint(trainLatLng(tr)));
        if (d < bestDist) {
          bestDist = d;
          best = tr;
        }
      }
      return best;
    }
  };
}
