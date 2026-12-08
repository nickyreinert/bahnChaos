// Simulationskern. Unabhängig von der Darstellung (läuft auch in Node).
//
// Verspätungsfortpflanzung entsteht aus drei Regeln, nicht aus einer eigenen Formel:
// 1. Ein Abschnitt darf je Richtung erst headway Minuten nach dem vorigen Zug befahren werden.
// 2. Auf einem Abschnitt gibt es kein Überholen: Ein Zug hält GAP_KM Abstand zum vorausfahrenden.
// 3. Kein Zug fährt vor seiner Planabfahrt ab.
// 4. Eine Fahrt beginnt erst, wenn ihr Fahrzeug aus der Vorfahrt angekommen und gewendet ist (Umlauf).
// Wartet ein Zug wegen einer Störung, zählt das als Primärverspätung.
// Wartet er wegen eines anderen Zuges, zählt das als Folgeverspätung.
import { generateTrains, idealSpeed, TRAIN_TYPES, DAY } from './trains.js';
import { applyIncidentEffects, spawnRandomIncident } from './incidents.js';
import { mulberry32 } from './rng.js';

export const DT = 0.25; // Minuten je Simulationsschritt
export const HEADWAY_MIN = 3; // Standard-Mindestzugfolgezeit je Richtung (Modellannahme)
export const GAP_KM = 2; // Mindestabstand auf dem Abschnitt (Modellannahme)
export const HISTORY_WINDOW = 60; // Minuten, über die Strecken- und Bahnhofszustände gemittelt werden

export class Simulation {
  constructor({ network, lines, seed = 1, start = 5 * 60, randomIncidentsPerHour = 0, headway = HEADWAY_MIN }) {
    this.headway = headway;
    this.network = network;
    this.lines = lines;
    this.rng = mulberry32(seed);
    this.t = start;
    this.randomIncidentsPerHour = randomIncidentsPerHour;
    this.pending = []; // erzeugte, noch nicht gestartete Züge (nach Abfahrt sortiert)
    this.active = []; // Züge im Netz (state station | run)
    this.generatedUntilDay = -1;
    this.incidents = [];
    this.edgeState = network.edges.map(() => ({
      queues: [[], []], // Züge je Richtung, vorderster zuerst
      lastEntry: [-Infinity, -Infinity],
      speedFactor: 1,
      headwayFactor: 1,
      blocked: false,
      history: [] // { t, delay } beim Verlassen des Abschnitts
    }));
    this.stationHistory = new Map(network.stations.map((s) => [s.id, []]));
    this.stats = {
      started: 0, arrivals: 0, punctualArrivals: 0, arrivalDelaySum: 0, completed: 0, cancelled: 0,
      lostPrimary: 0, lostSecondary: 0, affectedStations: new Set() // Bahnhöfe mit mindestens einer Ankunft ≥ PUNCTUAL_LIMIT
    };
  }

  step() {
    const t = this.t;
    while (this.generatedUntilDay < Math.floor((t + 60) / DAY)) {
      this.generatedUntilDay += 1;
      this.pending.push(...generateTrains(this.network, this.lines, this.generatedUntilDay));
    }
    while (this.pending.length && this.pending[0].dep[0] <= t) {
      const tr = this.pending.shift();
      tr.state = 'station';
      tr.readyAt = t;
      this.stats.started += 1;
      this.active.push(tr);
    }
    if (this.rng() < (this.randomIncidentsPerHour * DT) / 60) spawnRandomIncident(this);
    applyIncidentEffects(this);
    this.departures(t);
    this.movement(t);
    this.active = this.active.filter((tr) => tr.state === 'station' || tr.state === 'run');
    this.t = t + DT;
  }

  run(until) {
    while (this.t < until) this.step();
  }

  // null, wenn der Zug einfahren darf; sonst 'incident' oder 'traffic'.
  entryBlocker(es, dir, t) {
    if (es.blocked) return 'incident';
    const since = t - es.lastEntry[dir];
    if (since < this.headway) return 'traffic';
    if (since < this.headway * es.headwayFactor) return 'incident';
    const queue = es.queues[dir];
    if (queue.length && queue[queue.length - 1].pos < GAP_KM) return 'traffic';
    return null;
  }

  departures(t) {
    const waiting = this.active
      .filter((tr) => tr.state === 'station' && t >= tr.dep[tr.i] && t >= tr.readyAt)
      .sort((x, y) => x.dep[x.i] - y.dep[y.i]);
    for (const tr of waiting) {
      if (tr.holdUntil > t) {
        this.lose(tr, DT, 0);
        continue;
      }
      if (tr.i === 0 && !vehicleReady(tr, t)) {
        this.lose(tr, 0, DT);
        continue;
      }
      const leg = tr.legs[tr.i];
      const es = this.edgeState[leg.edge];
      const blocker = this.entryBlocker(es, leg.dir, t);
      if (blocker === 'incident') this.lose(tr, DT, 0);
      else if (blocker === 'traffic') this.lose(tr, 0, DT);
      else {
        es.queues[leg.dir].push(tr);
        es.lastEntry[leg.dir] = t;
        tr.state = 'run';
        tr.pos = 0;
        tr.delay = Math.max(0, t - tr.dep[tr.i]);
      }
    }
  }

  movement(t) {
    const { edges } = this.network;
    for (let e = 0; e < edges.length; e++) {
      const edge = edges[e];
      const es = this.edgeState[e];
      for (let dir = 0; dir < 2; dir++) {
        let leaderPos = Infinity;
        for (const tr of es.queues[dir]) {
          const vIdeal = idealSpeed(edge, dir, tr.pos, tr.type);
          const v = es.blocked || tr.holdUntil > t ? 0 : vIdeal * es.speedFactor;
          const ideal = (vIdeal * DT) / 60;
          const free = (v * DT) / 60;
          const advance = Math.max(0, Math.min(free, leaderPos - GAP_KM - tr.pos));
          this.lose(tr, ((ideal - free) / ideal) * DT, ((free - advance) / ideal) * DT);
          tr.pos += advance;
          leaderPos = tr.pos;
          if (tr.pos >= edge.km) this.arrive(tr, t + DT, es);
        }
      }
      es.queues[0] = es.queues[0].filter((tr) => tr.state === 'run');
      es.queues[1] = es.queues[1].filter((tr) => tr.state === 'run');
    }
  }

  arrive(tr, time, es) {
    tr.i += 1;
    const node = tr.nodes[tr.i];
    tr.delay = Math.max(0, time - tr.arr[tr.i]);
    pushHistory(es.history, time, tr.delay);
    if (node.stop) {
      pushHistory(this.stationHistory.get(node.station), time, tr.delay);
      this.stats.arrivals += 1;
      this.stats.arrivalDelaySum += tr.delay;
      if (tr.delay < PUNCTUAL_LIMIT) this.stats.punctualArrivals += 1;
      else this.stats.affectedStations.add(node.station);
    }
    if (tr.i === tr.nodes.length - 1) {
      tr.state = 'done';
      tr.arrivedAt = time;
      this.stats.completed += 1;
      return;
    }
    tr.state = 'station';
    tr.readyAt = time + (node.stop ? TRAIN_TYPES[tr.type].minDwell : 0);
  }

  cancelTrain(tr) {
    if (tr.state === 'run') {
      const leg = tr.legs[tr.i];
      const queues = this.edgeState[leg.edge].queues;
      queues[leg.dir] = queues[leg.dir].filter((x) => x !== tr);
    }
    tr.state = 'cancelled';
    this.stats.cancelled += 1;
  }

  lose(tr, primary, secondary) {
    tr.lostPrimary += primary;
    tr.lostSecondary += secondary;
    this.stats.lostPrimary += primary;
    this.stats.lostSecondary += secondary;
  }
}

// DB-Definition: pünktlich bis 5:59 Minuten Verspätung.
export const PUNCTUAL_LIMIT = 6;

function pushHistory(history, time, delay) {
  history.push({ t: time, delay });
  while (history.length && history[0].t < time - HISTORY_WINDOW) history.shift();
}

// Fahrzeug der Vorfahrt angekommen und Wendezeit abgelaufen. Fällt die Vorfahrt aus,
// steht ein Ersatzfahrzeug bereit (Modellannahme).
function vehicleReady(tr, t) {
  const prev = tr.vehicleFrom;
  if (!prev || prev.state === 'cancelled') return true;
  return prev.state === 'done' && t >= prev.arrivedAt + TRAIN_TYPES[tr.type].turnaround;
}

// Aktuelle Verspätung: letzter Messwert oder, falls größer, Überschreitung der nächsten Planzeit.
export function liveDelay(tr, t) {
  const next = tr.state === 'run' ? tr.arr[tr.i + 1] : tr.dep[tr.i];
  return Math.max(tr.delay, t - next, 0);
}
