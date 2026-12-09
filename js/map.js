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
const POPUP_MIN_HEIGHT = 220; // darunter Leiste statt Popup
const POPUP_MAX_HEIGHT = 420;
const POPUP_CHROME_PX = 60; // Rand und Spitze des Popups
const POPUP_WIDTH = 300;
const POPUP_HALF_SPAN_PX = POPUP_WIDTH / 2 + 20; // halbe Breite mit Rand und Abstand zum Kartenrand
// Markergröße nach DB-Bahnhofskategorie (ohne Kategorie bzw. ab 4: 2 px) bei Zoomstufe 6; je zwei Zoomstufen
// Faktor 2, begrenzt auf STATION_SCALE. Auf kleinen Bildschirmen (geringer Zoom) überdecken sich die Marker sonst.
const STATION_RADIUS = { 1: 5, 2: 4, 3: 3 };
const STATION_SCALE = [0.6, 1.6];
const zoomScale = (zoom) => Math.min(STATION_SCALE[1], Math.max(STATION_SCALE[0], 2 ** ((zoom - 6) / 2)));
const stationRadius = (category, zoom) => (STATION_RADIUS[category] ?? 2) * zoomScale(zoom);
const SINGLE_TRACK_WEIGHT = 7; // Randbreite eingleisiger Engpässe bei Zoomstufe 6, skaliert wie die Bahnhöfe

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
  map.attributionControl.addAttribution('Fahrplan: DELFI e.V. via gtfs.de (CC BY 4.0) · Bahnhöfe: Deutsche Bahn (CC BY 4.0) · Strecken: DB Netz AG, Geo-Streckennetz 2019 (CC BY 4.0) · Grenzen: Natural Earth · <a href="https://leafletjs.com">Leaflet</a>');

  const latLng = (id) => {
    const s = network.stationById.get(id);
    return [s.lat, s.lon];
  };
  // Eingleisige Engpässe als heller Rand unter der Strecke.
  const singleTrackLines = network.edges.flatMap((e) => e.singleTrack.map((s) =>
    L.polyline(slice(e, s.start, s.end), { color: '#9fb3c8', weight: SINGLE_TRACK_WEIGHT * zoomScale(map.getZoom()), opacity: 0.35, interactive: false }).addTo(map)));
  const edgeLevels = network.edges.map(() => null);
  const stationLevels = new Map();
  const edgeLines = network.edges.map((e) =>
    L.polyline(e.geometry, { color: LEVEL_COLORS.grey, weight: 3, opacity: 0.9, interactive: false }).addTo(map)
  );
  const stationMarkers = new Map(network.stations.map((s) => [
    s.id,
    L.circleMarker([s.lat, s.lon], {
      radius: stationRadius(s.category, map.getZoom()),
      color: '#0b1118',
      weight: 1.5 * zoomScale(map.getZoom()),
      fillColor: LEVEL_COLORS.grey,
      fillOpacity: 1
    }).bindTooltip(s.name, { direction: 'top' }).addTo(map)
  ]));

  // Leiste am unteren Kartenrand für Popup-Inhalte, wenn über dem Klickpunkt zu wenig Platz ist.
  const sheet = L.DomUtil.create('div', 'map-sheet', map.getContainer());
  sheet.hidden = true;
  L.DomEvent.disableClickPropagation(sheet);
  L.DomEvent.disableScrollPropagation(sheet);
  map.on('popupopen', () => { sheet.hidden = true; });
  // Klick außerhalb von Popup und Leiste schließt beide; dieser Klick öffnet kein neues Popup (dismissed).
  // Verschieben der Karte zählt nicht als Klick.
  let dismissed = false;
  document.addEventListener('click', (e) => {
    const popup = map.getContainer().querySelector('.leaflet-popup');
    dismissed = Boolean(popup || !sheet.hidden) && !map.dragging.moved()
      && !popup?.contains(e.target) && !sheet.contains(e.target);
    if (!dismissed) return;
    map.closePopup();
    sheet.hidden = true;
  }, true);

  map.on('zoomend', () => {
    for (const s of network.stations) stationMarkers.get(s.id)?.setRadius(stationRadius(s.category, map.getZoom())).setStyle({ weight: 1.5 * zoomScale(map.getZoom()) });
    for (const line of singleTrackLines) line.setStyle({ weight: SINGLE_TRACK_WEIGHT * zoomScale(map.getZoom()) });
  });

  // Züge auf eigener Canvas-Ebene, da sie jedes Frame neu gezeichnet werden. Eigene Ebene unter Tooltips und
  // Popups (zIndex 650/700), über Strecken und Bahnhöfen.
  const trainPane = map.createPane('trains');
  trainPane.style.zIndex = 640;
  trainPane.style.pointerEvents = 'none';
  const canvas = L.DomUtil.create('canvas', 'train-layer', trainPane);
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

  function clearTrains() {
    const size = map.getSize();
    // Die Ebene verschiebt sich mit der Karte; Ausgleich, damit Containerkoordinaten gelten.
    L.DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]));
    ctx.clearRect(0, 0, size.x, size.y);
  }

  function drawTrain(latlng, re, fill, grow, ring) {
    const p = map.latLngToContainerPoint(latlng);
    ctx.beginPath();
    ctx.arc(p.x, p.y, (re ? 2.5 : 3.5) + grow, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    if (!ring) return;
    ctx.lineWidth = 1;
    ctx.strokeStyle = re ? '#0b1118' : '#ffffff';
    ctx.stroke();
  }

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

    // content: HTML-Text oder DOM-Element. Popups öffnen zentriert nach oben, und die Karte lässt sich wegen der
    // Begrenzung auf Deutschland nicht beliebig verschieben. Reicht der Platz über oder neben dem Punkt nicht (kleine
    // Bildschirme, Klick nahe am Rand), erscheint der Inhalt stattdessen als Leiste am unteren Kartenrand.
    // true, wenn der laufende Klick ein offenes Popup oder die Leiste geschlossen hat.
    dismissedClick() {
      return dismissed;
    },

    popup(latlng, content) {
      const point = map.latLngToContainerPoint(latlng);
      const space = point.y - POPUP_CHROME_PX;
      const fitsX = point.x >= POPUP_HALF_SPAN_PX && map.getSize().x - point.x >= POPUP_HALF_SPAN_PX;
      if (space >= POPUP_MIN_HEIGHT && fitsX) {
        sheet.hidden = true;
        L.popup({ className: 'train-popup', maxWidth: POPUP_WIDTH, maxHeight: Math.min(POPUP_MAX_HEIGHT, space) })
          .setLatLng(latlng).setContent(content).openOn(map);
        return;
      }
      map.closePopup();
      const close = L.DomUtil.create('button', 'sheet-close');
      close.type = 'button';
      close.textContent = '×';
      close.addEventListener('click', () => { sheet.hidden = true; });
      sheet.replaceChildren(close, content);
      sheet.hidden = false;
    },

    // stops: Menge der Bahnhöfe mit Halt; Bahnhöfe ohne Halt werden hohl gezeichnet.
    // Nur geänderte Stile setzen (jeder setStyle zeichnet die Canvas-Ebene neu).
    setStatus(status, stops) {
      status.edges.forEach((level, i) => {
        if (edgeLevels[i] === level) return;
        edgeLevels[i] = level;
        edgeLines[i].setStyle(level === 'closed'
          ? { color: LEVEL_COLORS.closed, opacity: 0.35, dashArray: '3 6', weight: 2 }
          : { color: LEVEL_COLORS[level], opacity: 0.9, dashArray: null, weight: level === 'dim' ? 2 : 3 });
      });
      for (const [id, level] of status.stations) {
        const style = stops.has(id) ? level : 'nostop';
        if (stationLevels.get(id) === style) continue;
        stationLevels.set(id, style);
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
      clearTrains();
      for (const tr of sim.active) {
        const share = highlight ? tr.causes.get(highlight) ?? 0 : null;
        const fill = highlight
          ? (share >= 1 ? LEVEL_COLORS[delayLevel(share)] : LEVEL_COLORS.dim)
          : LEVEL_COLORS[delayLevel(liveDelay(tr, sim.t))];
        // Nicht betroffene Züge ohne Rand, damit die Ausbreitung hervortritt.
        drawTrain(trainLatLng(tr), tr.type === 'RE', fill, share >= 1 ? 1 : 0, !highlight || share >= 1);
      }
    },

    // Zugpositionen und -farben (ohne Hervorhebung) kompakt für die Aufzeichnung: je Zug lat, lon, RE (0/1),
    // Verspätung in min.
    trainFrame(sim) {
      const frame = new Float32Array(sim.active.length * 4);
      sim.active.forEach((tr, i) => frame.set([...trainLatLng(tr), tr.type === 'RE' ? 1 : 0, liveDelay(tr, sim.t)], i * 4));
      return frame;
    },

    drawTrainFrame(frame) {
      clearTrains();
      for (let i = 0; i < frame.length; i += 4) {
        drawTrain([frame[i], frame[i + 1]], frame[i + 2] === 1, LEVEL_COLORS[delayLevel(frame[i + 3])], 0, true);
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
