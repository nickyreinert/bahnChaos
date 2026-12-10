// Kleine SVG-Diagramme ohne Bibliothek: Linien mit optionalem Band (min–max) und Spannen je Szenario.
// Farben: Kategorien 1 und 2 der Referenzpalette, Stufen für dunklen Hintergrund (geprüft gegen #111a24).
export const SERIES_COLORS = ['#338ced', '#e76624'];

const SVG = 'http://www.w3.org/2000/svg';
const MARGIN = { left: 38, right: 10, top: 6, bottom: 18 };

function svg(tag, attrs = {}, parent = null) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (parent) parent.append(node);
  return node;
}

function html(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Runde Achsenwerte, die lo und hi einschließen, etwa count Abstände.
function ticks(lo, hi, count) {
  const span = hi - lo || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => s >= raw);
  const result = [];
  const end = Math.ceil(hi / step - 1e-9) * step;
  for (let v = Math.floor(lo / step + 1e-9) * step; v <= end + step * 1e-9; v += step) result.push(Number(v.toPrecision(12)));
  return result;
}

// Legende mit Linienschlüssel je Reihe.
export function legend(series) {
  const box = html('div', 'chart-legend');
  for (const s of series) {
    const item = html('span', 'chart-key');
    item.append(html('i'), document.createTextNode(s.name));
    item.firstChild.style.background = s.color;
    box.append(item);
  }
  return box;
}

// Liniendiagramm in container (ersetzt dessen Inhalt).
// x: aufsteigende Zahlen; series: [{ name, color, values, lo?, hi? }] (lo/hi: Band, z. B. min–max über Seeds);
// title: Überschrift (Text), xFormat/yFormat: Zahl → Text; xTicks: Achsenwerte (sonst automatisch);
// yMin/yMax: feste Grenzen (sonst aus den Daten, yMin höchstens 0 bei nichtnegativen Daten, wenn zeroBase);
// marker: x-Wert einer senkrechten Markierung (z. B. aktuelle Zeit); height: Zeichenhöhe in px.
export function lineChart(container, { x, series, title, xFormat, yFormat, xTicks, yMin, yMax, zeroBase = true, marker = null, height = 90 }) {
  const width = Math.max(container.clientWidth, 240);
  const head = html('div', 'chart-title', title);
  const wrap = html('div', 'chart-plot');
  const parts = [head];
  if (series.length > 1) parts.push(legend(series));
  parts.push(wrap);
  container.replaceChildren(...parts);
  const all = series.flatMap((s) => [...s.values, ...(s.lo ?? []), ...(s.hi ?? [])]).filter(Number.isFinite);
  if (!all.length) return;
  let lo = yMin ?? Math.min(...all);
  let hi = yMax ?? Math.max(...all);
  if (yMin === undefined && zeroBase && lo >= 0) lo = 0;
  if (hi - lo < 1e-9) {
    if (yMax === undefined) hi = lo + 1;
    else lo = hi - 1;
  }
  const yt = ticks(lo, hi, 3);
  lo = Math.min(lo, yt[0]);
  hi = Math.max(hi, yt[yt.length - 1]);
  const x0 = x[0];
  const x1 = x[x.length - 1] === x0 ? x0 + 1 : x[x.length - 1];
  const W = width - MARGIN.left - MARGIN.right;
  const H = height - MARGIN.top - MARGIN.bottom;
  const px = (v) => MARGIN.left + ((v - x0) / (x1 - x0)) * W;
  const py = (v) => MARGIN.top + H - ((v - lo) / (hi - lo)) * H;

  const root = svg('svg', { width, height, viewBox: `0 0 ${width} ${height}`, class: 'chart' }, wrap);
  for (const v of yt) {
    svg('line', { x1: MARGIN.left, x2: width - MARGIN.right, y1: py(v), y2: py(v), class: v === yt[0] ? 'axis' : 'grid' }, root);
    svg('text', { x: MARGIN.left - 4, y: py(v) + 3, 'text-anchor': 'end', class: 'tick' }, root).textContent = yFormat(v);
  }
  // Achsenbeschriftung: Etiketten, die das vorige berühren würden, entfallen; am Rand nach innen ausgerichtet.
  const TICK_CHAR = 6;
  const TICK_GAP = 8;
  let edge = -Infinity;
  for (const v of xTicks ?? ticks(x0, x1, 4)) {
    if (v < x0 || v > x1) continue;
    const label = xFormat(v);
    const half = (label.length * TICK_CHAR) / 2;
    const anchor = px(v) - half < 0 ? 'start' : px(v) + half > width ? 'end' : 'middle';
    const from = anchor === 'start' ? px(v) : anchor === 'end' ? px(v) - 2 * half : px(v) - half;
    if (from < edge + TICK_GAP) continue;
    edge = from + 2 * half;
    svg('text', { x: px(v), y: height - 4, 'text-anchor': anchor, class: 'tick' }, root).textContent = label;
  }
  const path = (values) => values.map((v, i) => (Number.isFinite(v) ? `${px(x[i])},${py(v)}` : null))
    .filter(Boolean).map((p, i) => `${i ? 'L' : 'M'}${p}`).join('');
  for (const s of series) {
    if (s.lo && s.hi) {
      const upper = s.hi.map((v, i) => `${px(x[i])},${py(v)}`);
      const lower = s.lo.map((v, i) => `${px(x[i])},${py(v)}`).reverse();
      svg('path', { d: `M${upper.join('L')}L${lower.join('L')}Z`, fill: s.color, 'fill-opacity': 0.12 }, root);
    }
    svg('path', { d: path(s.values), class: 'line', stroke: s.color }, root);
    if (x.length > 12) continue;
    for (let i = 0; i < x.length; i++) {
      if (Number.isFinite(s.values[i])) svg('circle', { cx: px(x[i]), cy: py(s.values[i]), r: 4, fill: s.color, class: 'dot' }, root);
    }
  }
  if (marker !== null && marker >= x0 && marker <= x1) {
    svg('line', { x1: px(marker), x2: px(marker), y1: MARGIN.top, y2: MARGIN.top + H, class: 'marker' }, root);
  }

  // Fadenkreuz: rastet am nächsten x ein, Tooltip mit allen Reihen.
  const cross = svg('line', { y1: MARGIN.top, y2: MARGIN.top + H, class: 'cross', visibility: 'hidden' }, root);
  const dots = series.map((s) => svg('circle', { r: 4, fill: s.color, class: 'dot', visibility: 'hidden' }, root));
  const tip = html('div', 'chart-tip');
  tip.hidden = true;
  wrap.append(tip);
  const hit = svg('rect', { x: MARGIN.left, y: 0, width: W, height, fill: 'transparent' }, root);
  const show = (clientX) => {
    const box = root.getBoundingClientRect();
    const v = x0 + ((clientX - box.left - MARGIN.left) / W) * (x1 - x0);
    let i = 0;
    for (let k = 1; k < x.length; k++) if (Math.abs(x[k] - v) < Math.abs(x[i] - v)) i = k;
    cross.setAttribute('x1', px(x[i]));
    cross.setAttribute('x2', px(x[i]));
    cross.setAttribute('visibility', 'visible');
    series.forEach((s, k) => {
      const ok = Number.isFinite(s.values[i]);
      dots[k].setAttribute('visibility', ok ? 'visible' : 'hidden');
      if (ok) {
        dots[k].setAttribute('cx', px(x[i]));
        dots[k].setAttribute('cy', py(s.values[i]));
      }
    });
    tip.replaceChildren(html('div', 'tip-x', xFormat(x[i])), ...series.map((s) => {
      const row = html('div', 'tip-row');
      const key = html('i');
      key.style.background = s.color;
      const band = s.lo && s.hi ? ` (${yFormat(s.lo[i])}–${yFormat(s.hi[i])})` : '';
      row.append(key, html('b', '', Number.isFinite(s.values[i]) ? yFormat(s.values[i]) : '–'), html('span', '', `${band} ${series.length > 1 ? s.name : ''}`));
      return row;
    }));
    tip.hidden = false;
    const left = px(x[i]);
    tip.style.left = `${Math.min(left + 8, width - tip.offsetWidth - 2)}px`;
    if (left + 8 + tip.offsetWidth > width) tip.style.left = `${Math.max(0, left - tip.offsetWidth - 8)}px`;
  };
  const hide = () => {
    tip.hidden = true;
    cross.setAttribute('visibility', 'hidden');
    for (const d of dots) d.setAttribute('visibility', 'hidden');
  };
  hit.addEventListener('pointermove', (e) => show(e.clientX));
  hit.addEventListener('pointerdown', (e) => show(e.clientX));
  hit.addEventListener('pointerleave', hide);
}

// Spannen je Reihe auf einer gemeinsamen Achse: Linie min–max, Punkt = Mittelwert. rows: [{ name, color, mean, min, max }].
export function rangeChart(container, { title, rows, format }) {
  const width = Math.max(container.clientWidth, 240);
  const rowH = 16;
  const height = MARGIN.top + rows.length * rowH + MARGIN.bottom;
  const head = html('div', 'chart-title', `${title} · ${rows.map((r) => `${r.name} ${format(r.mean)}`).join(' · ')}`);
  const wrap = html('div', 'chart-plot');
  container.replaceChildren(head, wrap);
  let lo = Math.min(...rows.map((r) => r.min));
  let hi = Math.max(...rows.map((r) => r.max));
  if (hi - lo < 1e-9) {
    lo -= Math.abs(lo) * 0.05 || 1;
    hi += Math.abs(hi) * 0.05 || 1;
  }
  const xt = ticks(lo, hi, 3);
  lo = Math.min(lo, xt[0]);
  hi = Math.max(hi, xt[xt.length - 1]);
  const left = 22;
  const W = width - left - MARGIN.right;
  const px = (v) => left + ((v - lo) / (hi - lo)) * W;
  const root = svg('svg', { width, height, viewBox: `0 0 ${width} ${height}`, class: 'chart' }, wrap);
  for (const v of xt) {
    svg('line', { x1: px(v), x2: px(v), y1: MARGIN.top, y2: height - MARGIN.bottom, class: 'grid' }, root);
    svg('text', { x: px(v), y: height - 4, 'text-anchor': 'middle', class: 'tick' }, root).textContent = format(v);
  }
  const tip = html('div', 'chart-tip');
  tip.hidden = true;
  wrap.append(tip);
  rows.forEach((r, k) => {
    const y = MARGIN.top + k * rowH + rowH / 2;
    svg('text', { x: 2, y: y + 3, class: 'tick' }, root).textContent = r.name;
    svg('line', { x1: px(r.min), x2: px(r.max), y1: y, y2: y, class: 'line', stroke: r.color }, root);
    svg('circle', { cx: px(r.mean), cy: y, r: 4, fill: r.color, class: 'dot' }, root);
    const hit = svg('rect', { x: left, y: y - rowH / 2, width: W, height: rowH, fill: 'transparent' }, root);
    hit.addEventListener('pointerenter', () => {
      tip.replaceChildren(html('b', '', format(r.mean)), html('span', '', ` ${r.name}, ${format(r.min)}–${format(r.max)}`));
      tip.hidden = false;
      tip.style.left = `${Math.min(px(r.mean) + 8, width - tip.offsetWidth - 2)}px`;
      tip.style.top = `${y + 8}px`;
    });
    hit.addEventListener('pointerleave', () => { tip.hidden = true; });
  });
}
