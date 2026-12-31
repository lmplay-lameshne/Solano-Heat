import * as THREE from 'three';
import { ROADS, LANES, ROAD_W, LAYER_DETAIL, roadCoord } from '../config.js';
import { clamp, pick, rand, wrapAngle, damp, dist2 } from '../core/utils.js';
import { Vehicle } from './vehicle.js';

const COLORS = [0x8c1118, 0x16295c, 0xd9d9d6, 0x111114, 0x6d7278, 0x0f5e55, 0x7a3b12, 0x3a6ea8, 0x5a1a5c];
const STYLES = ['sedan', 'sedan', 'sport', 'suv', 'taxi', 'sedan', 'van', 'suv'];
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const STOP = 11.5;
const inGrid = (i, j) => i >= 0 && j >= 0 && i < ROADS && j < ROADS;
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
const rightOf = d => [-d[1], d[0]];

function lanePoint(i, j, d, offset, along) {
  const r = rightOf(d);
  return { x: roadCoord(i) + d[0] * along + r[0] * offset, z: roadCoord(j) + d[1] * along + r[1] * offset };
}
function exitsFrom(i, j, d) {
  return DIRS.filter(o => !same(o, [-d[0], -d[1]]) && inGrid(i + o[0], j + o[1]));
}
const turnKind = (d, next) => same(d, next) ? 'straight' : same(next, rightOf(d)) ? 'right' : 'left';
function bezier(a, b, d0, d1) {
  const c = same(d0, d1) ? { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 } : d0[0] ? { x: b.x, z: a.z } : { x: a.x, z: b.z };
  const pts = [];
  for (let k = 0; k <= 12; k++) {
    const t = k / 12, u = 1 - t;
    pts.push({ x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, z: u * u * a.z + 2 * u * t * c.z + t * t * b.z });
  }
  return pts;
}
const length = pts => pts.reduce((s, p, i) => i ? s + dist2(p.x, p.z, pts[i - 1].x, pts[i - 1].z) : 0, 0);
function sample(pts, s) {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], l = dist2(a.x, a.z, b.x, b.z);
    if (s <= l || i === pts.length - 1) {
      const t = l ? clamp(s / l, 0, 1) : 0;
      return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, h: Math.atan2(b.x - a.x, b.z - a.z) };
    }
    s -= l;
  }
}

export class Traffic {
  constructor(game, count) {
    this.game = game;
    this.cars = [];
    this.occupancy = new Map();
    for (let k = 0; k < count; k++) {
      const car = this.create(k);
      this.cars.push(car);
      this.spawn(car, true);
      game.vehicles.push(car);
    }
    this.buildOverlay(count);
  }
  create(k) {
    const style = STYLES[k % STYLES.length];
    const car = new Vehicle(this.game, {
      style, color: style === 'taxi' ? 0xf0b400 : COLORS[k % COLORS.length],
      color2: style === 'sport' || k % 4 === 0 ? 0x111114 : null, finish: style !== 'taxi' && k % 5 === 0 ? 'pearl' : null
    });
    car.driver = 'ai'; car.index = k;
    return car;
  }
  segment(route) {
    const { i, j, d } = route;
    route.from = lanePoint(i, j, d, 0, STOP);
    route.len = roadCoord(1) - roadCoord(0) - STOP * 2;
    const ni = i + d[0], nj = j + d[1];
    const options = exitsFrom(ni, nj, d);
    const straight = options.find(o => same(o, d));
    route.next = straight && Math.random() < 0.55 ? straight : pick(options);
    route.kind = turnKind(d, route.next);
    route.wanted = route.kind === 'right' ? 1 : route.kind === 'left' ? 0 : route.lane;
    route.turning = false; route.s = 0;
  }
  spawn(car, initial) {
    const focus = this.game.focus;
    this.release(car);
    for (let tries = 0; tries < 60; tries++) {
      const i = Math.floor(rand(ROADS)), j = Math.floor(rand(ROADS)), d = pick(DIRS), lane = Math.floor(rand(2));
      if (!inGrid(i + d[0], j + d[1])) continue;
      const route = { i, j, d, lane, offset: LANES[lane] };
      this.segment(route);
      route.s = rand(route.len - 6);
      const p = this.position(route);
      const far = dist2(p.x, p.z, focus.x, focus.z);
      if (far < (initial ? 18 : 90) || (!initial && far > 190)) continue;
      if (this.game.vehicles.some(v => v !== car && dist2(v.x, v.z, p.x, p.z) < 12)) continue;
      car.place(p.x, p.z, p.h);
      car.route = route;
      car.rail = true; car.cruise = rand(9, 14); car.v = car.cruise; car.loose = 0; car.blocked = 0; car.honkWait = 0;
      return true;
    }
    return false;
  }
  position(r) {
    if (r.turning) return sample(r.pts, r.s);
    const side = rightOf(r.d);
    return {
      x: r.from.x + r.d[0] * r.s + side[0] * r.offset, z: r.from.z + r.d[1] * r.s + side[1] * r.offset,
      h: Math.atan2(r.d[0], r.d[1])
    };
  }
  obstacleAhead(car) {
    const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
    let gap = 99, speed = 0, what = null;
    const check = (x, z, pad, vx, vz, ref, stopShort) => {
      const dx = x - car.x, dz = z - car.z, ahead = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx);
      if (ahead > 0 && ahead < 30 && side < pad && ahead - stopShort < gap) { gap = ahead - stopShort; speed = vx * fx + vz * fz; what = ref; }
    };
    for (const v of this.game.vehicles) if (v !== car) check(v.x, v.z, 2.1, v.vx, v.vz, v, 5);
    const p = this.game.player;
    if (!p.vehicle) check(p.x, p.z, 1.7, 0, 0, p, 3.6);
    for (const q of this.game.pedestrians.list) if (q.mode === 'cross' || q.mode === 'flee' || q.down) check(q.x, q.z, 1.8, 0, 0, q, 3.6);
    return { gap: Math.max(0.1, gap), speed, what };
  }
  laneFree(car, lane) {
    const r = car.route, side = rightOf(r.d), shift = LANES[lane] - r.offset;
    const x = car.x + side[0] * shift, z = car.z + side[1] * shift;
    return !this.game.vehicles.some(v => {
      if (v === car) return false;
      const dx = v.x - x, dz = v.z - z, ahead = dx * r.d[0] + dz * r.d[1];
      return ahead > -9 && ahead < 10 && Math.abs(dx * side[0] + dz * side[1]) < 2;
    });
  }
  mayEnter(car) {
    const r = car.route, key = `${r.i + r.d[0]},${r.j + r.d[1]}`;
    let inside = this.occupancy.get(key);
    if (!inside) this.occupancy.set(key, inside = new Map());
    for (const [other, move] of inside) {
      if (other === car) continue;
      const parallel = same(move.d, r.d), opposite = same(move.d, [-r.d[0], -r.d[1]]);
      if (parallel) continue;
      if (opposite && move.kind !== 'left' && r.kind !== 'left') continue;
      return false;
    }
    inside.set(car, { d: r.d, kind: r.kind });
    car.reserved = key;
    return true;
  }
  release(car) {
    if (car.reserved) { this.occupancy.get(car.reserved)?.delete(car); car.reserved = null; }
  }
  advance(car) {
    const r = car.route;
    if (r.turning) {
      this.release(car);
      Object.assign(r, { i: r.ni, j: r.nj, d: r.next, lane: r.outLane, offset: LANES[r.outLane] });
      this.segment(r);
      return;
    }
    const ni = r.i + r.d[0], nj = r.j + r.d[1];
    const a = this.position(r);
    r.outLane = r.kind === 'right' ? 1 : r.kind === 'left' ? 0 : r.lane;
    const b = lanePoint(ni, nj, r.next, LANES[r.outLane], STOP);
    r.pts = bezier(a, b, r.d, r.next);
    Object.assign(r, { ni, nj, turning: true, s: 0, len: length(r.pts) });
  }
  drive(car, dt, far) {
    const g = this.game, r = car.route;
    let desired = r.turning ? (r.kind === 'straight' ? car.cruise : 6.5) : car.cruise;
    const obstacle = this.obstacleAhead(car);
    let gap = obstacle.gap, leader = obstacle.speed;
    const toEnd = r.len - r.s;
    car.blinker = 0;
    if (!r.turning) {
      if (r.wanted !== r.lane && toEnd > 12 && this.laneFree(car, r.wanted)) r.lane = r.wanted;
      else if (obstacle.what && obstacle.speed < 2 && gap < 12 && toEnd > 26 && r.kind === 'straight' && car.blocked > 1.2 && this.laneFree(car, 1 - r.lane)) { r.lane = 1 - r.lane; r.wanted = r.lane; }
      const target = LANES[r.lane];
      if (Math.abs(r.offset - target) > 0.1) car.blinker = target > r.offset ? -1 : 1;
      else if (toEnd < 22 && r.kind !== 'straight') car.blinker = r.kind === 'right' ? -1 : 1;
      r.offset += clamp(target - r.offset, -1, 1) * Math.min(3, car.v * 0.35) * dt;
      const state = g.city.lightState((r.i + r.d[0] + r.j + r.d[1]) % 2, r.d[0] ? 1 : 0);
      const mustStop = (state === 0 && toEnd > 0.8) || (state === 1 && toEnd > 7);
      if (mustStop && toEnd < 30) { if (toEnd - 1.2 < gap) { gap = Math.max(0.1, toEnd - 1.2); leader = 0; } }
      else if (toEnd < 5 && !this.mayEnter(car)) { gap = Math.max(0.1, toEnd + 1); leader = 0; }
      if (r.kind !== 'straight' && toEnd < 18) desired = Math.min(desired, 6 + toEnd * 0.3);
    } else if (r.kind !== 'straight') car.blinker = r.kind === 'right' ? -1 : 1;
    const want = 2 + car.v * 0.9 + car.v * (car.v - leader) / (2 * Math.sqrt(5 * 7));
    const acc = 5 * (1 - (car.v / desired) ** 4 - (Math.max(0, want) / gap) ** 2);
    car.accel = clamp(acc, -22, 5);
    car.braking = car.accel < -1.5 || car.v < 0.5;
    car.v = Math.max(0, car.v + car.accel * dt);
    if (gap < 0.6) car.v = 0;
    car.blocked = car.v < 0.5 && obstacle.gap < 4 ? car.blocked + dt : 0;
    car.honkWait -= dt;
    if (car.blocked > 1.5 && car.honkWait <= 0 && obstacle.what && (obstacle.what === g.player || obstacle.what === g.player.vehicle)) {
      g.audio.horn(car); car.honkWait = rand(2.5, 5);
    }
    if (car.blocked > 12 && far > 35) { this.recycle(car); return; }
    r.s += car.v * dt;
    if (r.s >= r.len) this.advance(car);
    const p = this.position(car.route);
    const moved = Math.hypot(p.x - car.x, p.z - car.z);
    const heading = !car.route.turning && moved > 0.01 ? Math.atan2(p.x - car.x, p.z - car.z) : p.h;
    const turn = wrapAngle(heading - car.heading);
    car.steerAngle = damp(car.steerAngle, clamp(turn * 3, -0.5, 0.5), 8, dt);
    car.yaw = turn * Math.min(1, dt * 12) / Math.max(dt, 1e-3);
    car.heading = wrapAngle(car.heading + turn * Math.min(1, dt * 12));
    car.x = p.x; car.z = p.z;
    car.vx = Math.sin(car.heading) * car.v; car.vz = Math.cos(car.heading) * car.v;
  }
  update(dt) {
    const g = this.game, f = g.focus;
    for (const car of this.cars) {
      if (car === g.player.vehicle) continue;
      const far = dist2(car.x, car.z, f.x, f.z);
      if (far > 210 || (car.dead && car.burn <= 0 && far > 45) || (!car.driver && !car.dead && far > 130)) { this.recycle(car); continue; }
      if (car.rail && (car.bumped || car.dead || !car.driver || car.airborne)) { this.abandon(car); }
      car.bumped = false;
      if (!car.rail) {
        car.input = { throttle: 0, steer: 0, handbrake: Math.abs(car.speed) < 3 };
        car.drive(dt);
        car.loose += dt;
        car.blinker = 0;
        if (car.loose > 6 && car.driver && !car.dead && far > 60) this.spawn(car, false);
        continue;
      }
      this.drive(car, dt, far);
    }
    this.updateOverlay();
  }
  abandon(car) { this.release(car); car.rail = false; car.loose = 0; car.blinker = 0; }
  recycle(car) {
    if (car.dead || car.deformed || car.hi.wheels.some(w => w.lost)) {
      const i = this.cars.indexOf(car), k = this.game.vehicles.indexOf(car);
      this.release(car);
      car.dispose();
      const fresh = this.create(car.index);
      this.cars[i] = fresh; this.game.vehicles[k] = fresh;
      this.spawn(fresh, false);
      return;
    }
    car.driver = 'ai'; car.health = 100; car.fuse = 0;
    this.spawn(car, false);
  }
  buildOverlay(count) {
    const lanes = [];
    for (let i = 0; i < ROADS; i++) for (let j = 0; j < ROADS; j++) for (const d of DIRS) {
      if (!inGrid(i + d[0], j + d[1])) continue;
      for (const lane of [0, 1]) {
        const a = lanePoint(i, j, d, LANES[lane], ROAD_W / 2 + 3), b = lanePoint(i + d[0], j + d[1], d, LANES[lane], -(ROAD_W / 2 + 3));
        const r = rightOf(d), tip = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
        lanes.push(a.x, 0.25, a.z, b.x, 0.25, b.z);
        for (const side of [1, -1]) lanes.push(tip.x, 0.25, tip.z, tip.x - d[0] * 1.4 + r[0] * 0.7 * side, 0.25, tip.z - d[1] * 1.4 + r[1] * 0.7 * side);
      }
    }
    const make = (positions, color) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, toneMapped: false }));
      l.frustumCulled = false; l.visible = false; l.layers.set(LAYER_DETAIL);
      this.game.scene.add(l);
      return l;
    };
    this.laneLines = make(new Float32Array(lanes), 0x1fb8a8);
    this.pathLines = make(new Float32Array(count * 14 * 6), 0xffd23c);
  }
  toggleOverlay() {
    this.laneLines.visible = this.pathLines.visible = !this.laneLines.visible;
    return this.laneLines.visible;
  }
  updateOverlay() {
    if (!this.pathLines.visible) return;
    const attr = this.pathLines.geometry.attributes.position, arr = attr.array;
    arr.fill(0);
    let n = 0;
    const seg = (a, b) => { if (n + 6 <= arr.length) { arr.set([a.x, 0.5, a.z, b.x, 0.5, b.z], n); n += 6; } };
    for (const car of this.cars) {
      if (!car.rail || car === this.game.player.vehicle) continue;
      const r = car.route;
      if (r.turning) { for (let i = 1; i < r.pts.length; i++) seg(r.pts[i - 1], r.pts[i]); continue; }
      const side = rightOf(r.d);
      const end = { x: r.from.x + r.d[0] * r.len + side[0] * LANES[r.lane], z: r.from.z + r.d[1] * r.len + side[1] * LANES[r.lane] };
      seg(car, end);
    }
    attr.needsUpdate = true;
  }
}
