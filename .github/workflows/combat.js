import * as THREE from 'three';
import { rand, clamp } from '../core/utils.js';

export const WEAPONS = {
  pistol: { name: 'Pistol', mag: 12, reserve: 60, rate: 0.24, damage: 24, spread: 0.012, kick: 0.028, auto: false, reload: 1.1 },
  rifle: { name: 'Rifle', mag: 30, reserve: 150, rate: 0.095, damage: 18, spread: 0.018, kick: 0.016, auto: true, reload: 1.8 }
};
const v = new THREE.Vector3();

function raySphere(o, d, cx, cy, cz, r) {
  const x = cx - o.x, y = cy - o.y, z = cz - o.z;
  const t = x * d.x + y * d.y + z * d.z;
  if (t < 0) return Infinity;
  const miss = x * x + y * y + z * z - t * t;
  return miss > r * r ? Infinity : t - Math.sqrt(r * r - miss);
}
function rayCar(o, d, car, max) {
  const s = Math.sin(car.heading), c = Math.cos(car.heading), dx = o.x - car.x, dz = o.z - car.z;
  const ro = [dx * c - dz * s, o.y - car.y, dx * s + dz * c];
  const rd = [d.x * c - d.z * s, d.y, d.x * s + d.z * c];
  const lo = [-1.12, 0.22, -2.45], hi = [1.12, 1.32, 2.5];
  let t0 = 0, t1 = max, axis = 0;
  for (let i = 0; i < 3; i++) {
    let a = (lo[i] - ro[i]) / rd[i], b = (hi[i] - ro[i]) / rd[i];
    if (a > b) [a, b] = [b, a];
    if (a > t0) { t0 = a; axis = i; }
    if (b < t1) t1 = b;
    if (t0 > t1) return null;
  }
  const n = [0, 0, 0]; n[axis] = -Math.sign(rd[axis]);
  return { t: t0, normal: new THREE.Vector3(n[0] * c + n[2] * s, n[1], -n[0] * s + n[2] * c) };
}

export class Combat {
  constructor(game) {
    this.game = game;
    this.current = 'pistol';
    this.ammo = {}; this.refill();
    this.cool = 0; this.reloading = 0; this.bloom = 0;
  }
  refill() { this.ammo = Object.fromEntries(Object.entries(WEAPONS).map(([k, w]) => [k, { mag: w.mag, reserve: w.reserve }])); }
  addAmmo() { for (const [k, w] of Object.entries(WEAPONS)) this.ammo[k].reserve = Math.min(w.reserve * 2, this.ammo[k].reserve + w.mag * 2); }
  switchTo(name) { if (name !== this.current) { this.current = name; this.reloading = 0; this.cool = 0.25; this.game.audio.beep(520, 0.06); } }
  reload() {
    const a = this.ammo[this.current], w = WEAPONS[this.current];
    if (this.reloading || a.mag === w.mag || !a.reserve) return;
    this.reloading = w.reload;
    this.game.audio.burst({ freq: 3000, dur: 0.08, vol: 0.2, type: 'highpass', sweep: 1 });
  }
  update(dt) {
    const g = this.game, input = g.input, p = g.player;
    this.cool -= dt;
    this.bloom = Math.max(0, this.bloom - dt * 3);
    if (input.hit('Digit1')) this.switchTo('pistol');
    if (input.hit('Digit2')) this.switchTo('rifle');
    if (input.hit('KeyQ')) this.switchTo(this.current === 'pistol' ? 'rifle' : 'pistol');
    if (input.hit('KeyR')) this.reload();
    const a = this.ammo[this.current], w = WEAPONS[this.current];
    if (this.reloading) {
      this.reloading -= dt;
      if (this.reloading <= 0) {
        const n = Math.min(w.mag - a.mag, a.reserve);
        a.mag += n; a.reserve -= n; this.reloading = 0;
      }
      return;
    }
    if (p.vehicle || p.deadTimer) return;
    const trigger = w.auto ? input.fire || input.fireTap : input.fireTap;
    if (!trigger || this.cool > 0) return;
    if (!a.mag) { g.audio.beep(180, 0.05); this.cool = 0.3; this.reload(); return; }
    a.mag--;
    this.cool = w.rate;
    this.shoot(w);
    if (!a.mag) this.reload();
  }
  shoot(w) {
    const g = this.game, p = g.player, cam = g.camera;
    p.lastShot = g.clock; p.aiming = true;
    const spread = w.spread * (g.input.aim ? 0.35 : 1) * (1 + this.bloom * 1.6 + (p.moving ? 0.8 : 0));
    const dir = cam.getWorldDirection(new THREE.Vector3());
    dir.x += rand(-spread, spread); dir.y += rand(-spread, spread); dir.z += rand(-spread, spread);
    dir.normalize();
    const origin = cam.position.clone();
    const skip = Math.max(0, v.set(p.x, p.y + 1.5, p.z).sub(origin).dot(dir));
    origin.addScaledVector(dir, skip);
    const hit = this.cast(origin, dir, 160);
    const gun = p.guns[this.current];
    p.heading = g.camYaw; p.character.heading = p.heading;
    p.pose(0, cam, dir, this.current);
    const muzzle = gun.position.clone().addScaledVector(dir, gun.userData.muzzle);
    g.effects.muzzle(muzzle, dir);
    g.effects.tracer(muzzle, hit.point);
    g.effects.shell(gun.position, v.set(-Math.cos(p.heading), 0, Math.sin(p.heading)));
    g.audio.gunshot(this.current === 'rifle');
    g.camPitch = clamp(g.camPitch + w.kick, -1.1, 1.2);
    g.camYaw += rand(-w.kick, w.kick) * 0.35;
    g.recoil = Math.min(1, g.recoil + 0.45);
    this.bloom = Math.min(1.5, this.bloom + 0.28);
    g.pedestrians.alarm(p.x, p.z, 45);
    if (g.police.nearby(p.x, p.z, 60) || g.pedestrians.list.some(q => !q.down && Math.hypot(q.x - p.x, q.z - p.z) < 25)) g.wanted.crime(g.wanted.stars ? 0.14 : 1, 'Shots fired');
    this.apply(hit, w, dir);
  }
  cast(o, d, max) {
    const g = this.game;
    let t = g.colliders.rayDistance(o, d, max), type = t < max ? 'world' : 'sky', target = null, normal = null;
    for (const car of g.vehicles) {
      if (car === g.player.vehicle) continue;
      const h = rayCar(o, d, car, t);
      if (h && h.t < t) { t = h.t; type = 'car'; target = car; normal = h.normal; }
    }
    for (let step = 1; step < t; step += 0.5) {
      const x = o.x + d.x * step, y = o.y + d.y * step, z = o.z + d.z * step;
      if (y > 4) continue;
      if (g.destructibles.near(x, z, 1.2).some(i => y < i.y + (i.kind === 'cone' || i.kind === 'crate' ? 1.1 : 3) && Math.hypot(i.x - x, i.z - z) < i.radius + 0.12)) { t = step; type = 'world'; target = null; break; }
    }
    const people = (list, kind) => {
      for (const c of list) {
        if (c.down || (kind === 'cop' && !c.active)) continue;
        for (const [h, r] of [[0.45, 0.28], [1.05, 0.3], [1.62, 0.17]]) {
          const k = raySphere(o, d, c.x, c.y + h, c.z, r);
          if (k < t) { t = k; type = kind; target = c; normal = null; this.head = h > 1.5; }
        }
      }
    };
    this.head = false;
    people(g.pedestrians.list, 'ped');
    people(g.police.pool, 'cop');
    return { t, type, target, normal, point: o.clone().addScaledVector(d, t) };
  }
  apply(hit, w, dir) {
    const g = this.game, fx = g.effects;
    const dmg = w.damage * (this.head ? 2.5 : 1);
    if (hit.type === 'car') {
      hit.target.damage(dmg * 0.55); hit.target.bumped = hit.target.driver === 'ai';
      fx.sparks(hit.point, 12); fx.decal(hit.point, hit.normal);
      g.audio.burst({ freq: 5000, dur: 0.06, vol: 0.25, type: 'bandpass', at: hit.point });
      g.hud.hitMarker();
    } else if (hit.type === 'ped' || hit.type === 'cop') {
      const c = hit.target;
      c.health -= dmg;
      fx.dust(hit.point, 0.35, 0.04, 0.04);
      g.hud.hitMarker();
      if (hit.type === 'ped') {
        if (c.health <= 0) { g.pedestrians.knock(c, dir.x * 3, dir.z * 3); g.wanted.crime(1.2, 'Civilian down'); }
        else { c.panic = 8; c.mode = 'flee'; c.from = { x: g.player.x, z: g.player.z }; g.wanted.crime(0.5, 'Assault'); }
      } else if (c.health <= 0) {
        c.down = 0.001; c.play('Idle', 0);
        g.player.money += 50;
        g.wanted.crime(1, 'Officer down');
      } else g.wanted.crime(0.25, 'Assaulting police');
    } else if (hit.type === 'world') {
      const n = new THREE.Vector3(0, 1, 0);
      if (hit.point.y > 0.05) {
        const r = g.colliders.resolve(hit.point.x, hit.point.z, 0.05);
        if (r.hit) n.set(r.nx, 0, r.nz); else n.copy(dir).negate();
      }
      fx.sparks(hit.point, 7, 0.7); fx.dust(hit.point); fx.decal(hit.point, n);
      g.destructibles.shot(hit.point, w.damage);
    }
  }
}
