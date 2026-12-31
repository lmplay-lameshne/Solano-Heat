import * as THREE from 'three';
import { ROADS, LANES, roadCoord, BOUNDS } from '../config.js';
import { clamp, rand, dist2, wrapAngle, dampAngle } from '../core/utils.js';
import { Vehicle } from './vehicle.js';
import { Character, makeGun } from './character.js';
import { groundHeight } from '../systems/collision.js';

const CARS = [0, 1, 2, 3, 5, 6];
const nearestRoad = v => clamp(Math.round((v - roadCoord(0)) / 80), 0, ROADS - 1);
const hand = new THREE.Vector3(), aim = new THREE.Vector3();

export class Police {
  constructor(game) {
    this.game = game;
    this.cars = []; this.officers = [];
    this.spawnClock = 0; this.roadblockClock = 8; this.time = 0;
    this.lights = [0xff1a1a, 0x2255ff].map(c => { const l = new THREE.PointLight(c, 0, 22, 1.6); game.scene.add(l); return l; });
    this.pool = Array.from({ length: 10 }, () => {
      const c = new Character(game, game.assets.soldier, { tint: 0x2f468c, faceFlip: true });
      c.gun = makeGun(false); game.scene.add(c.gun);
      c.active = false; c.hidden = true; c.gun.visible = false;
      c.sync(0);
      return c;
    });
  }
  spawnPoint(min, max) {
    const t = this.game.focus, list = [];
    for (let i = 0; i < ROADS; i++) for (let j = 0; j < ROADS; j++) {
      const x = roadCoord(i), z = roadCoord(j), d = dist2(x, z, t.x, t.z);
      if (d > min && d < max && !this.game.vehicles.some(v => dist2(v.x, v.z, x, z) < 9)) list.push({ x, z });
    }
    return list.length ? list[Math.floor(rand(list.length))] : null;
  }
  addCar(x, z, heading, kind) {
    const car = new Vehicle(this.game, kind === 'swat' ? { color: 0x0c0e11, color2: 0x1a1d22, kind } : { color: 0x07080b, color2: 0xe8eaec, kind: 'police' });
    car.place(x, z, heading);
    car.driver = 'cop'; car.sirenOn = true; car.crew = kind === 'swat' ? 4 : 2; car.stuck = 0; car.reverse = 0; car.stopped = 0;
    this.cars.push(car); this.game.vehicles.push(car);
    return car;
  }
  removeCar(car) {
    car.dispose();
    this.cars.splice(this.cars.indexOf(car), 1);
    this.game.vehicles.splice(this.game.vehicles.indexOf(car), 1);
  }
  deploy(car, count) {
    for (let k = 0; k < count && car.crew > 0; k++) {
      const o = this.pool.find(c => !c.active);
      if (!o) return;
      const p = car.local(k % 2 ? -1.9 : 1.9, k > 1 ? -1.2 : 0.4);
      const r = this.game.colliders.resolve(p.x, p.z, 0.35);
      Object.assign(o, { x: r.x, z: r.z, y: groundHeight(r.x, r.z), active: true, hidden: false, health: car.kind === 'swat' ? 110 : 60, fall: 0, down: 0, cool: rand(0.6, 1.6), heading: car.heading, home: car, sees: false });
      car.crew--;
    }
  }
  roadblock() {
    const g = this.game, p = g.player;
    if (!p.vehicle || Math.hypot(p.vehicle.vx, p.vehicle.vz) < 8) return false;
    const v = p.vehicle, alongX = Math.abs(v.vx) > Math.abs(v.vz), dir = Math.sign(alongX ? v.vx : v.vz);
    const lane = alongX ? roadCoord(nearestRoad(v.z)) : roadCoord(nearestRoad(v.x));
    if (Math.abs((alongX ? v.z : v.x) - lane) > 9) return false;
    const at = (alongX ? v.x : v.z) + dir * rand(65, 85);
    if (at < BOUNDS.minX + 20 || at > -BOUNDS.minX - 20) return false;
    for (const off of [-LANES[1] + 1.4, LANES[1] - 1.4]) {
      const x = alongX ? at : lane + off, z = alongX ? lane + off : at;
      if (this.game.vehicles.some(o => dist2(o.x, o.z, x, z) < 5)) continue;
      const car = this.addCar(x, z, alongX ? 0 : Math.PI / 2, 'police');
      car.roadblock = true;
      this.deploy(car, 2);
    }
    g.hud.message('Roadblock ahead');
    return true;
  }
  steerTo(car, tx, tz, dt, chasing) {
    const want = Math.atan2(tx - car.x, tz - car.z), diff = wrapAngle(want - car.heading);
    const spd = car.speed;
    let throttle = Math.abs(diff) > 0.9 && spd > 14 ? -0.7 : chasing ? 1 : 0.7;
    car.input = { throttle, steer: clamp(diff * 2.2, -1, 1), handbrake: Math.abs(diff) > 1.5 && spd > 12 };
    car.stuck = Math.abs(spd) < 1.5 ? car.stuck + dt : 0;
    if (car.stuck > 1.6) { car.reverse = 1.2; car.stuck = 0; }
    if (car.reverse > 0) { car.reverse -= dt; car.input = { throttle: -1, steer: -clamp(diff * 2, -1, 1), handbrake: false }; }
  }
  updateCar(car, dt) {
    const g = this.game, p = g.player, stars = g.wanted.stars;
    const d = dist2(car.x, car.z, p.x, p.z);
    car.distance = d;
    car.sees = d < 70 && g.colliders.clear(car.x, car.z, p.x, p.z);
    if (d > 210 || (car.dead && car.burn <= 0 && d > 40)) { this.removeCar(car); return; }
    car.sirenOn = stars > 0;
    if (car.dead || car.driver !== 'cop') { car.input = { throttle: 0, steer: 0, handbrake: true }; car.drive(dt); return; }
    if (car.roadblock || car.crew === 0) {
      car.input = { throttle: 0, steer: 0, handbrake: true }; car.drive(dt);
      if ((!stars || d > 130) && d > 50) this.removeCar(car);
      return;
    }
    if (!stars) {
      this.steerTo(car, car.x + (car.x - p.x), car.z + (car.z - p.z), dt, false);
      car.drive(dt);
      if (d > 70) this.removeCar(car);
      return;
    }
    let tx = p.x, tz = p.z;
    const pv = p.vehicle;
    if (car.sees) {
      if (pv && stars >= 2 && d < 22) {
        const side = Math.sign((car.x - pv.x) * Math.cos(pv.heading) - (car.z - pv.z) * Math.sin(pv.heading)) || 1;
        const quarter = pv.local(side * (d > 7 ? 2.4 : -0.4), -1.9);
        tx = quarter.x + pv.vx * 0.3; tz = quarter.z + pv.vz * 0.3;
      } else if (pv) { tx += pv.vx * Math.min(1.2, d / 30); tz += pv.vz * Math.min(1.2, d / 30); }
    } else {
      const ci = nearestRoad(car.x), cj = nearestRoad(car.z), pi = nearestRoad(p.x), pj = nearestRoad(p.z);
      const onX = Math.abs(car.z - roadCoord(cj)) < 7, onZ = Math.abs(car.x - roadCoord(ci)) < 7;
      if (onX && ci !== pi) { tx = roadCoord(ci + Math.sign(pi - ci)); tz = roadCoord(cj); if (onZ) tx = roadCoord(pi); }
      else if (onZ && cj !== pj) { tx = roadCoord(ci); tz = roadCoord(pj); }
      else if (!onX && !onZ) { tx = roadCoord(ci); tz = roadCoord(cj); }
    }
    const pspd = pv ? Math.hypot(pv.vx, pv.vz) : 0;
    const arrive = car.sees && (!pv ? d < 17 : d < 10 && pspd < 2.5);
    if (arrive) {
      car.input = { throttle: car.speed > 1 ? -1 : 0, steer: 0, handbrake: car.speed <= 1 };
      car.stopped += dt;
      if (car.stopped > 0.5 && Math.abs(car.speed) < 3) this.deploy(car, car.crew);
    } else {
      car.stopped = 0;
      this.steerTo(car, tx, tz, dt, true);
      if (!pv && car.sees && d < 40 && car.speed > 9) car.input.throttle = -1;
    }
    car.drive(dt);
  }
  updateOfficer(o, dt, camera) {
    const g = this.game, p = g.player, stars = g.wanted.stars;
    if (o.down) {
      o.down += dt; o.fall = Math.min(1, o.fall + dt * 3.5);
      o.gun.visible = false;
      if (o.down > 9) { o.active = false; o.hidden = true; }
      o.sync(dt, camera);
      return;
    }
    const dx = p.x - o.x, dz = p.z - o.z, d = Math.hypot(dx, dz);
    if (d > 110 || (!stars && d > 30)) { o.active = false; o.hidden = true; o.gun.visible = false; o.sync(dt, camera); return; }
    o.sees = d < 55 && g.colliders.clear(o.x, o.z, p.x, p.z);
    const busting = stars > 0 && stars <= 2 && !p.vehicle;
    const hold = busting ? 1.2 : p.vehicle ? 8 : 11;
    const move = stars > 0 && (d > hold || !o.sees);
    let want = Math.atan2(dx, dz);
    if (!stars) want += Math.PI;
    o.heading = dampAngle(o.heading, want, 8, dt);
    if (move || !stars) {
      const speed = stars ? 4.2 : 1.6;
      const r = g.colliders.resolve(o.x + Math.sin(o.heading) * speed * dt, o.z + Math.cos(o.heading) * speed * dt, 0.35);
      if (r.hit) { o.x = r.x + -r.nz * speed * dt * 0.8; o.z = r.z + r.nx * speed * dt * 0.8; }
      else { o.x = r.x; o.z = r.z; }
      o.play(stars ? 'Run' : 'Walk');
    } else o.play('Idle');
    o.y = groundHeight(o.x, o.z);
    o.sync(dt, camera);
    const aiming = stars > 0 && o.sees && d < 40;
    o.gun.visible = o.root.visible;
    aim.set(dx, (p.y + 1.1) - (o.y + 1.4), dz).normalize();
    if (aiming) o.aimArms(aim, false);
    o.handPosition(o.gun.position);
    if (aiming) o.gun.lookAt(hand.copy(o.gun.position).add(aim));
    else o.gun.rotation.set(1.3, o.heading, 0, 'YXZ');
    o.cool -= dt;
    if (aiming && stars >= 2 && o.cool <= 0 && !p.deadTimer) {
      o.cool = rand(0.9, 1.8) - stars * 0.12;
      const muzzle = o.gun.position.clone().addScaledVector(aim, 0.25);
      const chance = clamp(0.62 - d * 0.012 + stars * 0.03 - (p.moving ? 0.18 : 0), 0.08, 0.6);
      const hit = Math.random() < chance;
      const end = new THREE.Vector3(p.x, p.y + 1.1, p.z);
      if (!hit) end.add(new THREE.Vector3(rand(-1.6, 1.6), rand(-0.5, 1), rand(-1.6, 1.6)));
      g.effects.muzzle(muzzle, aim); g.effects.tracer(muzzle, end); g.audio.gunshot(false, o);
      if (hit) {
        if (p.vehicle) { p.vehicle.damage(4); g.effects.sparks(end, 6); p.hurt(2); }
        else p.hurt(3 + stars * 0.9);
      } else g.effects.dust(end);
    }
    if (busting && d < 1.8 && !p.moving && g.clock - p.lastShot > 2) g.arrest += dt;
  }
  update(dt, camera) {
    const g = this.game, stars = g.wanted.stars;
    this.time += dt;
    const active = this.cars.filter(c => !c.dead && !c.roadblock && c.driver === 'cop' && c.crew > 0).length;
    this.spawnClock -= dt;
    if (stars && active < CARS[stars] && this.cars.length < 9 && this.spawnClock <= 0) {
      const sp = this.spawnPoint(55, 130);
      if (sp) {
        const h = Math.atan2(g.focus.x - sp.x, g.focus.z - sp.z);
        this.addCar(sp.x, sp.z, Math.round(h / (Math.PI / 2)) * (Math.PI / 2), stars >= 5 && Math.random() < 0.5 ? 'swat' : 'police');
      }
      this.spawnClock = 4.5 - stars * 0.6;
    }
    this.roadblockClock -= dt;
    if (stars >= 3 && this.roadblockClock <= 0 && this.cars.length < 8) this.roadblockClock = this.roadblock() ? 16 : 2;
    for (const car of [...this.cars]) this.updateCar(car, dt);
    for (const o of this.pool) if (o.active) this.updateOfficer(o, dt, camera);
    let nearest = null;
    for (const c of this.cars) {
      c.flash(this.time);
      if (c.sirenOn && !c.dead && c.driver === 'cop' && (!nearest || c.distance < nearest.distance)) nearest = c;
    }
    const phase = Math.floor(this.time * 7) % 2;
    this.lights.forEach((l, i) => {
      l.intensity = nearest && i === phase ? 30 + g.sky.night * 40 : 0;
      if (nearest) l.position.set(nearest.x, 2.2, nearest.z);
    });
    g.audio.siren(nearest);
  }
  seesPlayer() {
    return this.cars.some(c => !c.dead && c.driver === 'cop' && c.sees) || this.pool.some(o => o.active && !o.down && o.sees);
  }
  nearby(x, z, r) {
    return this.cars.some(c => !c.dead && c.driver === 'cop' && dist2(c.x, c.z, x, z) < r) || this.pool.some(o => o.active && !o.down && dist2(o.x, o.z, x, z) < r);
  }
  clear() {
    for (const c of [...this.cars]) if (c !== this.game.player.vehicle) this.removeCar(c);
    for (const o of this.pool) { o.active = false; o.hidden = true; o.gun.visible = false; o.sync(0); }
  }
}
