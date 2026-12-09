// Simulationskern. Unabhängig von der Darstellung (läuft auch in Node).
//
// Verspätungsfortpflanzung entsteht aus Regeln, nicht aus einer eigenen Formel:
// 1. Ein Abschnitt darf je Richtung erst headway Minuten nach dem vorigen Zug befahren werden.
// 2. Auf einem Abschnitt gibt es kein Überholen: Ein Zug hält GAP_KM Abstand zum vorausfahrenden.
// 3. Kein Zug fährt vor seiner Planabfahrt ab.
// 4. Eine Fahrt beginnt erst, wenn ihr Fahrzeug aus der Vorfahrt angekommen und gewendet ist (Umlauf).
// 5. Eingleisige Engpässe: Ein Zug fährt nur ein, wenn kein Gegenzug darin ist.
// 6. Anschlüsse: Ein Zug wartet bis zu connectionWait Minuten auf verspätete Zubringer.
// 7. Disposition: Wartet ein Zug DISPATCH_WAIT Minuten an einem Bahnhof vor einem gesperrten Abschnitt ohne Umweg,
//    endet er dort (am ersten Bahnhof: fällt ganz aus); die Folgefahrt seines Fahrzeugs bekommt ein Ersatzfahrzeug.
// Wartet ein Zug wegen einer Störung, zählt das als Primärverspätung.
// Wartet er wegen eines anderen Zuges, zählt das als Folgeverspätung.
//
// Jede Verspätungsminute wird, soweit möglich, einer Störung zugeschrieben (tr.causes):
// Primärverspätung der auslösenden Störung, Folgeverspätung anteilig den Ursachen des Zuges,
// auf den gewartet wird. Daraus ergeben sich je Störung betroffene Züge, verursachte Minuten,
// Anschlussverluste und die Erholungszeit.
import { generateTrains, idealSpeed, runMinutes, TRAIN_TYPES, DAY, MIN_TRANSFER, RUNNING_RESERVE } from './trains.js';
import { applyIncidentEffects, spawnRandomIncident, createIncident } from './incidents.js';
import { shortestPath } from './routing.js';
import { mulberry32 } from './rng.js';

export const DT = 0.25; // Minuten je Simulationsschritt
export const HEADWAY_MIN = 3; // Standard-Mindestzugfolgezeit je Richtung (Modellannahme)
export const CONNECTION_WAIT = 3; // Standard-Wartezeit für Anschlüsse in min (Modellannahme)
export const GAP_KM = 2; // Mindestabstand auf dem Abschnitt (Modellannahme)
export const HISTORY_WINDOW = 60; // Minuten, über die Strecken- und Bahnhofszustände gemittelt werden
// Erholt: kein Zug mehr mit mindestens so viel Verspätung aus der Störung (Grenze „Normalbetrieb“ der Karte).
export const RECOVERED_BELOW = 2;
// Umleitung um einen gesperrten Abschnitt nur, wenn sie mindestens so viele Minuten spart. Modellannahme.
export const REROUTE_MARGIN = 10;
// Wartezeit vor einem gesperrten Abschnitt, nach der ein Zug vorzeitig endet. Modellannahme: eine feste Grenze
// der Disposition ist nicht veröffentlicht.
export const DISPATCH_WAIT = 60;

export class Simulation {
  // trips: Fahrtvorlagen (applyConfig bzw. buildTrip). Fahrten, die vor start beginnen, entfallen.
  // manual: [{ t, type, target }] manuell ausgelöste Störungen, die zum Zeitpunkt t eintreten.
  // turnBuffer: Mindestpuffer der Umläufe (siehe generateTrains).
  constructor({
    network, trips, seed = 1, start = 5 * 60, randomIncidentsPerHour = 0,
    headway = HEADWAY_MIN, connectionWait = CONNECTION_WAIT, reroute = true, manual = [], turnBuffer = 0
  }) {
    this.headway = headway;
    this.turnBuffer = turnBuffer;
    this.connectionWait = connectionWait;
    this.reroute = reroute;
    this.network = network;
    this.trips = trips;
    this.start = start;
    this.rng = mulberry32(seed);
    this.manualRng = mulberry32((seed + 0x9e3779b9) >>> 0);
    this.manual = [...manual].sort((x, y) => x.t - y.t);
    this.t = start;
    this.randomIncidentsPerHour = randomIncidentsPerHour;
    this.pending = []; // erzeugte, noch nicht gestartete Züge (nach Abfahrt sortiert)
    this.active = []; // Züge im Netz (state station | run)
    this.parked = []; // angekommene Züge mit Störungsverspätung, deren Fahrzeug noch nicht weitergefahren ist
    this.generatedUntilDay = -1;
    this.incidents = [];
    this.recovering = []; // Störungen, deren Erholung noch nicht festgestellt ist
    this.edgeState = network.edges.map((edge) => ({
      queues: [[], []], // Züge je Richtung, vorderster zuerst
      lastEntry: [-Infinity, -Infinity],
      lastTrain: [null, null],
      speedFactor: 1,
      headwayFactor: 1,
      blocked: false,
      single: edge.singleTrack.map((x) => ({ ...x, dir: -1, inside: [], deniedAt: [-Infinity, -Infinity] })),
      singleTrack: null, // eingleisiger Betrieb wegen Störung (siehe applyIncidentEffects), ersetzt single
      history: [] // { t, delay } beim Verlassen des Abschnitts
    }));
    this.stationHistory = new Map(network.stations.map((s) => [s.id, []]));
    this.stats = {
      started: 0, arrivals: 0, punctualArrivals: 0, arrivalDelaySum: 0, completed: 0,
      cancelled: 0, // ausgefallene Züge, ganz oder teilweise
      shortened: 0, // davon vorzeitig beendet (Teilausfall, siehe DISPATCH_WAIT)
      lostPrimary: 0, lostSecondary: 0, affectedStations: new Set(), // Bahnhöfe mit mindestens einer Ankunft ≥ PUNCTUAL_LIMIT
      connections: 0, lostConnections: 0, rerouted: 0
    };
  }

  step() {
    const t = this.t;
    while (this.manual.length && this.manual[0].t <= t) {
      const m = this.manual.shift();
      this.trigger(m.type, m.target);
    }
    while (this.generatedUntilDay < Math.floor((t + 60) / DAY)) {
      this.generatedUntilDay += 1;
      this.pending.push(...generateTrains(this.trips, this.generatedUntilDay, this.start, this.turnBuffer));
      this.pending.sort((x, y) => x.dep[0] - y.dep[0]);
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
    this.checkRecovery(t + DT);
    this.t = t + DT;
  }

  run(until) {
    while (this.t < until) this.step();
  }

  // Manuelle Störung jetzt auslösen (eigene Zufallsquelle, damit die Zufallsstörungen unverändert bleiben).
  trigger(type, target) {
    const incident = createIncident(this, type, target, this.manualRng);
    if (incident) incident.manual = true;
    return incident;
  }

  // Quelle einer Wartezeit: { incident: id } (Primärverspätung) oder { train } (Folgeverspätung) oder null.
  entryBlocker(es, dir, t) {
    if (es.blocked) return { incident: es.blockedBy };
    const since = t - es.lastEntry[dir];
    if (since < this.headway) return { train: es.lastTrain[dir] };
    if (since < this.headway * es.headwayFactor) return { incident: es.headwayBy };
    const queue = es.queues[dir];
    if (queue.length && queue[queue.length - 1].pos < GAP_KM) return { train: queue[queue.length - 1] };
    return null;
  }

  departures(t) {
    const waiting = this.active
      .filter((tr) => tr.state === 'station' && t >= tr.dep[tr.i] && t >= tr.readyAt)
      .sort((x, y) => x.dep[x.i] - y.dep[y.i]);
    for (const tr of waiting) {
      if (tr.holdUntil > t) {
        this.lose(tr, DT, { incident: tr.holdBy });
        continue;
      }
      if (tr.i === 0 && !vehicleReady(tr, t)) {
        this.lose(tr, DT, { train: tr.vehicleFrom });
        continue;
      }
      const feeder = this.awaitedFeeder(tr, t);
      if (feeder) {
        this.lose(tr, DT, { train: feeder });
        continue;
      }
      let es = this.edgeState[tr.legs[tr.i].edge];
      if (es.blocked && this.reroute && tr.rerouteChecked !== tr.i) {
        tr.rerouteChecked = tr.i;
        if (this.detour(tr, t, es)) es = this.edgeState[tr.legs[tr.i].edge];
      }
      if (es.blocked && t - Math.max(tr.dep[tr.i], tr.readyAt) >= DISPATCH_WAIT) {
        if (tr.i > 0) this.stats.shortened += 1;
        this.cancelTrain(tr);
        continue;
      }
      const leg = tr.legs[tr.i];
      const blocker = this.entryBlocker(es, leg.dir, t);
      if (blocker) {
        this.lose(tr, DT, blocker);
        continue;
      }
      this.resolveConnections(tr, t);
      es.queues[leg.dir].push(tr);
      es.lastEntry[leg.dir] = t;
      es.lastTrain[leg.dir] = tr;
      tr.state = 'run';
      tr.pos = 0;
      tr.delay = Math.max(0, t - tr.dep[tr.i]);
      trimCauses(tr);
    }
  }

  // Zubringer am aktuellen Halt, auf den noch gewartet wird (innerhalb von connectionWait), sonst null.
  awaitedFeeder(tr, t) {
    if (!tr.nodes[tr.i].stop || t >= tr.dep[tr.i] + this.connectionWait) return null;
    const station = tr.nodes[tr.i].station;
    for (const c of tr.feeders) {
      if (c.station !== station || c.feeder.state === 'cancelled') continue;
      const arrived = c.feeder.stopAt.get(station);
      if (arrived === undefined || arrived + MIN_TRANSFER > t) return c.feeder;
    }
    return null;
  }

  // Bei Abfahrt: Anschlüsse am Halt zählen, verpasste der Hauptursache des Zubringers zuschreiben.
  resolveConnections(tr, t) {
    if (!tr.nodes[tr.i].stop) return;
    const station = tr.nodes[tr.i].station;
    for (const c of tr.feeders) {
      if (c.station !== station || c.feeder.state === 'cancelled') continue;
      this.stats.connections += 1;
      const arrived = c.feeder.stopAt.get(station);
      if (arrived !== undefined && arrived + MIN_TRANSFER <= t) continue;
      this.stats.lostConnections += 1;
      const id = mainCause(c.feeder);
      if (id !== null) this.incidents[id - 1].impact.lostConnections += 1;
    }
  }

  // Umleitung um einen gesperrten Abschnitt: schnellster Weg über offene, nicht gesperrte Abschnitte,
  // wenn er mindestens REROUTE_MARGIN Minuten gegenüber dem Warten spart. Zwischenbahnhöfe ohne Halt.
  detour(tr, t, es) {
    const { network } = this;
    const from = tr.nodes[tr.i].station;
    const to = tr.nodes[tr.i + 1].station;
    const edge = network.edges[tr.legs[tr.i].edge];
    const path = shortestPath(network, from, to, tr.type, (e) => network.edges[e].closed || this.edgeState[e].blocked);
    if (!path) return false;
    const wait = es.blockedUntil - t + runMinutes(edge, tr.type) * (1 + RUNNING_RESERVE);
    if (path.minutes * (1 + RUNNING_RESERVE) + REROUTE_MARGIN > wait) return false;
    // Planzeiten der eingefügten Durchfahrten: anteilig zwischen Abfahrt und Planankunft am nächsten Halt.
    const t0 = tr.dep[tr.i];
    const t1 = tr.arr[tr.i + 1];
    let run = 0;
    const times = path.legs.slice(0, -1).map((leg) => {
      run += runMinutes(network.edges[leg.edge], tr.type);
      return t0 + ((t1 - t0) * run) / path.minutes;
    });
    const inserted = path.stations.slice(1, -1).map((station) => ({ station, stop: false }));
    tr.nodes = [...tr.nodes.slice(0, tr.i + 1), ...inserted, ...tr.nodes.slice(tr.i + 1)];
    tr.legs = [...tr.legs.slice(0, tr.i), ...path.legs, ...tr.legs.slice(tr.i + 1)];
    tr.arr = [...tr.arr.slice(0, tr.i + 1), ...times, ...tr.arr.slice(tr.i + 1)];
    tr.dep = [...tr.dep.slice(0, tr.i + 1), ...times, ...tr.dep.slice(tr.i + 1)];
    tr.rerouteChecked = tr.i;
    tr.rerouted = true;
    this.stats.rerouted += 1;
    this.incidents[es.blockedBy - 1].impact.rerouted += 1;
    return true;
  }

  movement(t) {
    const { edges } = this.network;
    for (let e = 0; e < edges.length; e++) {
      const edge = edges[e];
      const es = this.edgeState[e];
      for (let dir = 0; dir < 2; dir++) {
        let leader = null;
        for (const tr of es.queues[dir]) {
          const vIdeal = idealSpeed(edge, dir, tr.pos, tr.type);
          const held = tr.holdUntil > t;
          const v = es.blocked || held ? 0 : vIdeal * es.speedFactor;
          const ideal = (vIdeal * DT) / 60;
          const free = (v * DT) / 60;
          let advance = free;
          let blocker = null;
          let blockedBy = null; // Störung, deren eingleisiger Betrieb den Zug aufhält
          if (leader && leader.pos - GAP_KM - tr.pos < advance) {
            advance = Math.max(0, leader.pos - GAP_KM - tr.pos);
            blocker = leader;
          }
          const single = this.singleTrackLimit(es, edge, dir, tr, advance, t);
          if (single && single.limit < advance) {
            advance = single.limit;
            blocker = single.by;
            blockedBy = single.incident ?? null;
          }
          const cause = held ? tr.holdBy : es.blocked ? es.blockedBy : es.slowBy;
          this.lose(tr, ((ideal - free) / ideal) * DT, { incident: cause });
          this.lose(tr, ((free - advance) / ideal) * DT, blockedBy ? { incident: blockedBy } : { train: blocker });
          tr.pos += advance;
          this.releaseSingleTrack(edge, dir, tr);
          leader = tr;
          if (tr.pos >= edge.km) this.arrive(tr, t + DT, es);
        }
      }
      es.queues[0] = es.queues[0].filter((tr) => tr.state === 'run');
      es.queues[1] = es.queues[1].filter((tr) => tr.state === 'run');
    }
  }

  // Eingleisige Engpässe vor dem Zug: Einfahrt nur, wenn leer oder in eigener Richtung belegt und kein
  // Gegenzug wartet. Gibt { limit, by, incident } zurück, wenn der Zug vor einem Engpass halten muss, sonst null.
  // incident: Störung, wenn der Engpass aus ihr entsteht (Wartezeit ist dann Primärverspätung).
  singleTrackLimit(es, edge, dir, tr, advance, t) {
    const segments = es.singleTrack ? [es.singleTrack] : es.single;
    const n = segments.length;
    for (let k = 0; k < n; k++) {
      const s = segments[dir === 0 ? k : n - 1 - k]; // in Fahrtrichtung geordnet
      const start = dir === 0 ? s.start : edge.km - s.end;
      const end = dir === 0 ? s.end : edge.km - s.start;
      if (end <= tr.pos || s.inside.includes(tr)) continue;
      if (start > tr.pos + advance) return null;
      const opposingWaits = s.deniedAt[1 - dir] >= t - DT;
      if (s.inside.length === 0 || (s.dir === dir && !opposingWaits)) {
        s.dir = dir;
        s.inside.push(tr);
        continue;
      }
      s.deniedAt[dir] = t;
      return { limit: Math.max(0, start - tr.pos), by: s.inside[s.inside.length - 1], incident: s.incident };
    }
    return null;
  }

  releaseSingleTrack(edge, dir, tr) {
    const es = this.edgeState[edge.index];
    for (const s of es.singleTrack ? [...es.single, es.singleTrack] : es.single) {
      const end = dir === 0 ? s.end : edge.km - s.start;
      if (tr.pos >= end && s.inside.includes(tr)) s.inside = s.inside.filter((x) => x !== tr);
    }
  }

  arrive(tr, time, es) {
    tr.i += 1;
    const node = tr.nodes[tr.i];
    tr.delay = Math.max(0, time - tr.arr[tr.i]);
    trimCauses(tr);
    pushHistory(es.history, time, tr.delay);
    if (node.stop) {
      tr.stopAt.set(node.station, time);
      pushHistory(this.stationHistory.get(node.station), time, tr.delay);
      this.stats.arrivals += 1;
      this.stats.arrivalDelaySum += tr.delay;
      if (tr.delay < PUNCTUAL_LIMIT) this.stats.punctualArrivals += 1;
      else this.stats.affectedStations.add(node.station);
      for (const [id, m] of tr.causes) if (m >= PUNCTUAL_LIMIT) this.incidents[id - 1].impact.stations.add(node.station);
    }
    if (tr.i === tr.nodes.length - 1) {
      tr.state = 'done';
      tr.arrivedAt = time;
      this.stats.completed += 1;
      if (tr.causes.size && tr.vehicleTo) this.parked.push(tr);
      return;
    }
    tr.state = 'station';
    tr.readyAt = time + (node.stop ? TRAIN_TYPES[tr.type].minDwell : 0);
  }

  cancelTrain(tr) {
    if (tr.state === 'run') {
      const leg = tr.legs[tr.i];
      const es = this.edgeState[leg.edge];
      es.queues[leg.dir] = es.queues[leg.dir].filter((x) => x !== tr);
      for (const s of es.singleTrack ? [...es.single, es.singleTrack] : es.single) s.inside = s.inside.filter((x) => x !== tr);
    }
    tr.state = 'cancelled';
    this.stats.cancelled += 1;
  }

  // Wartezeit dt verbuchen. source: { incident: id } → Primärverspätung dieser Störung;
  // { train } → Folgeverspätung, anteilig den Ursachen dieses Zuges zugeschrieben.
  lose(tr, dt, source) {
    if (!(dt > 1e-9)) return;
    if (source && 'incident' in source) {
      tr.lostPrimary += dt;
      this.stats.lostPrimary += dt;
      if (source.incident) this.attribute(tr, source.incident, dt);
      return;
    }
    tr.lostSecondary += dt;
    this.stats.lostSecondary += dt;
    const other = source?.train;
    if (!other?.causes.size) return;
    let sum = 0;
    for (const m of other.causes.values()) sum += m;
    const base = Math.max(sum, other.state === 'run' || other.state === 'station' ? liveDelay(other, this.t) : other.delay);
    for (const [id, m] of other.causes) this.attribute(tr, id, (dt * m) / base);
  }

  attribute(tr, id, minutes) {
    const m = (tr.causes.get(id) ?? 0) + minutes;
    tr.causes.set(id, m);
    const impact = this.incidents[id - 1].impact;
    impact.delay += minutes;
    if (m >= 1) impact.trains.add(tr.id);
  }

  // Eine Störung gilt als erholt, sobald sie vorbei ist und kein Zug im Netz und kein abgestelltes
  // Fahrzeug vor seiner nächsten Fahrt mehr RECOVERED_BELOW Minuten Verspätung aus ihr trägt.
  checkRecovery(t) {
    this.parked = this.parked.filter((tr) => {
      const next = tr.vehicleTo;
      return next.state === 'scheduled' || (next.state === 'station' && next.i === 0);
    });
    if (!this.recovering.some((inc) => inc.end <= t)) return;
    // Zwischen zwei Halten kann die zugeschriebene Verspätung die aktuelle übersteigen (Kürzung erst bei
    // Ankunft/Abfahrt); hier deshalb anteilig auf die aktuelle Verspätung begrenzt.
    const carried = new Set();
    for (const list of [this.active, this.parked]) {
      for (const tr of list) {
        if (!tr.causes.size) continue;
        let sum = 0;
        for (const m of tr.causes.values()) sum += m;
        const f = Math.min(1, (tr.state === 'done' ? tr.delay : liveDelay(tr, t)) / sum);
        for (const [id, m] of tr.causes) if (m * f >= RECOVERED_BELOW) carried.add(id);
      }
    }
    this.recovering = this.recovering.filter((inc) => {
      if (inc.end > t || carried.has(inc.id)) return true;
      inc.recoveredAt = t;
      return false;
    });
  }
}

// DB-Definition: pünktlich bis 5:59 Minuten Verspätung.
export const PUNCTUAL_LIMIT = 6;

function pushHistory(history, time, delay) {
  history.push({ t: time, delay });
  while (history.length && history[0].t < time - HISTORY_WINDOW) history.shift();
}

// Zugeschriebene Minuten können die tatsächliche Verspätung nicht übersteigen (Fahrzeitreserve holt auf).
function trimCauses(tr) {
  let sum = 0;
  for (const m of tr.causes.values()) sum += m;
  if (sum <= tr.delay) return;
  const f = tr.delay / sum;
  for (const [id, m] of tr.causes) {
    if (m * f < 0.01) tr.causes.delete(id);
    else tr.causes.set(id, m * f);
  }
}

// Störung mit dem größten Anteil an der Verspätung des Zuges oder null.
export function mainCause(tr) {
  let best = null;
  let bestMinutes = 0;
  for (const [id, m] of tr.causes) {
    if (m > bestMinutes) {
      best = id;
      bestMinutes = m;
    }
  }
  return best;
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
