import * as THREE from 'three';
import { clamp, dampAngle, dist2, damp } from '../core/utils.js';
import { Character, makeGun } from './character.js';
import { groundHeight } from '../systems/collision.js';

export class Player {
  constructor(game) {
    this.game = game;
    this.character = new Character(game, game.assets.soldier, { tint: 0x9a949c, faceFlip: true });
    this.guns = { pistol: makeGun(false), rifle: makeGun(true) };
    game.scene.add(this.guns.pistol, this.guns.rifle);
    this.x = -129.8; this.z = -88; this.y = 0.16; this.vy = 0;
    this.heading = 0; this.health = 100; this.armor = 50; this.money = 2500;
    this.vehicle = null; this.moving = false; this.lastShot = -9; this.deadTimer = 0; this.aimBlend = 0;
  }
  get position() { return this.vehicle ?? this; }
  hurt(amount) {
    if (this.deadTimer) return;
    const soak = Math.min(this.armor, amount * 0.7);
    this.armor -= soak;
    this.health -= amount - soak;
    this.game.hud.damage();
    if (this.health <= 0) { this.health = 0; this.game.respawn('WASTED'); }
  }
  nearestVehicle() {
    let best = null, bd = 4.2;
    for (const v of this.game.vehicles) {
      if (v.dead) continue;
      const d = dist2(v.x, v.z, this.x, this.z);
      if (d < bd) { bd = d; best = v; }
    }
    return best;
  }
  enter(v) {
    const g = this.game;
    if (v.driver === 'ai') {
      const p = v.local(-2, 0);
      g.pedestrians.spawnEjected(p.x, p.z, { x: v.x, z: v.z });
      g.wanted.crime(1, 'Carjacking');
    } else if (v.driver === 'cop' || v.kind !== 'civilian') g.wanted.crime(2, 'Police vehicle stolen');
    else if (!v.owned) g.wanted.crime(1, 'Car theft');
    g.traffic.release(v);
    v.owned = true; v.driver = 'player'; v.sirenOn = false;
    this.vehicle = v;
    this.character.hidden = true;
    for (const gun of Object.values(this.guns)) gun.visible = false;
    g.startTransition();
    g.audio.thump(160, 0.12, 0.4);
  }
  exit() {
    const g = this.game, v = this.vehicle;
    if (Math.hypot(v.vx, v.vz) > 9) { g.hud.message('Slow down to get out'); return; }
    let spot = null;
    for (const [lx, lz] of [[1.9, 0.2], [-1.9, 0.2], [0, -3.3], [0, 3.3]]) {
      const p = v.local(lx, lz), r = g.colliders.resolve(p.x, p.z, 0.4);
      if (!r.hit) { spot = p; break; }
    }
    spot ??= v.local(1.9, 0);
    this.x = spot.x; this.z = spot.z; this.y = groundHeight(spot.x, spot.z); this.vy = 0;
    this.heading = v.heading;
    v.driver = null; v.input = { throttle: 0, steer: 0, handbrake: true }; v.braking = false;
    this.vehicle = null;
    this.character.hidden = false;
    g.startTransition();
    g.audio.thump(140, 0.1, 0.4);
  }
  update(dt) {
    const g = this.game, input = g.input;
    if (!this.deadTimer && input.hit('KeyF', 'KeyE')) {
      if (this.vehicle) this.exit();
      else { const v = this.nearestVehicle(); if (v) this.enter(v); }
    }
    if (this.vehicle) {
      const v = this.vehicle;
      v.input = this.deadTimer ? { throttle: 0, steer: 0, handbrake: true }
        : { throttle: clamp(input.axisY(), -1, 1), steer: clamp(-input.axisX(), -1, 1), handbrake: input.down('Space') };
      v.drive(dt);
      const gas = Math.abs(v.input.throttle) > 0.5 && !v.input.handbrake && !v.dead ? Math.sign(v.input.throttle) : 0;
      this.unstick(dt, v, gas, 0, 1.25, 2.5);
      this.x = v.x; this.z = v.z; this.y = v.y;
      this.moving = Math.hypot(v.vx, v.vz) > 2;
      if (v.dead) { this.exitWreck(); }
      return;
    }
    const ax = this.deadTimer ? 0 : clamp(input.axisX(), -1, 1), ay = this.deadTimer ? 0 : clamp(input.axisY(), -1, 1);
    const yaw = g.camYaw;
    let mx = Math.sin(yaw) * ay - Math.cos(yaw) * ax, mz = Math.cos(yaw) * ay + Math.sin(yaw) * ax;
    const mag = Math.min(1, Math.hypot(mx, mz));
    const aiming = !this.deadTimer && (input.aim || input.fire || g.clock - this.lastShot < 0.8);
    this.aiming = aiming;
    const sprint = input.down('ShiftLeft', 'ShiftRight') && !aiming && ay > 0.1;
    const speed = sprint ? 7.4 : aiming ? 2.4 : 4.4;
    this.moving = mag > 0.1;
    let nx = this.x, nz = this.z;
    if (this.moving) {
      const l = Math.hypot(mx, mz);
      nx += mx / l * mag * speed * dt; nz += mz / l * mag * speed * dt;
    }
    if (aiming) this.heading = dampAngle(this.heading, yaw, 20, dt);
    else if (this.moving) this.heading = dampAngle(this.heading, Math.atan2(mx, mz), 14, dt);
    const r = g.colliders.resolve(nx, nz, 0.36);
    this.x = r.x; this.z = r.z;
    const push = this.moving && !this.deadTimer ? mag : 0;
    this.unstick(dt, this, push && mx / mag, push && mz / mag, 0.4, 1.5);
    for (const v of g.vehicles) {
      const dx = this.x - v.x, dz = this.z - v.z;
      if (Math.abs(dx) > 5 || Math.abs(dz) > 5 || this.y > 1.2) continue;
      const s = Math.sin(v.heading), c = Math.cos(v.heading);
      const lx = dx * c - dz * s, lz = dx * s + dz * c, hw = 1.45, hl = 2.75;
      if (Math.abs(lx) >= hw || Math.abs(lz) >= hl) continue;
      const spd = Math.hypot(v.vx, v.vz);
      if (spd > 6 && v.driver === 'ai' && !this.deadTimer) { this.hurt(spd * 2.2); g.audio.thump(100, 0.25, 0.8); v.bumped = true; }
      let px = lx, pz = lz;
      if (hw - Math.abs(lx) < hl - Math.abs(lz)) px = Math.sign(lx || 1) * hw; else pz = Math.sign(lz || 1) * hl;
      this.x = v.x + px * c + pz * s; this.z = v.z - px * s + pz * c;
    }
    const floor = groundHeight(this.x, this.z);
    if (input.hit('Space') && this.y <= floor + 0.02 && !this.deadTimer) this.vy = 6.2;
    this.vy -= 17 * dt;
    this.y += this.vy * dt;
    if (this.y <= floor) { this.y = floor; this.vy = 0; }
    const c = this.character;
    c.x = this.x; c.y = this.y; c.z = this.z; c.heading = this.heading;
    c.fall = this.deadTimer ? Math.min(1, c.fall + dt * 2.5) : 0;
    const air = this.y > floor + 0.1;
    if (!this.moving) c.play('Idle');
    else if (speed > 3) c.play('Run', air ? 0.3 : sprint ? 1.35 : 0.95);
    else c.play('Walk', 1.5);
  }
  // Rescues a body that has pushed two opposing ways without getting anywhere. Leaning on a wall
  // from one side never counts, so only a real trap triggers it.
  unstick(dt, body, dx, dz, radius, patience) {
    let a = this.anchor;
    if (!a || a.body !== body || Math.hypot(body.x - a.x, body.z - a.z) > 0.8) a = this.anchor = { body, x: body.x, z: body.z, time: 0, first: null, opposed: false };
    if (!dx && !dz) return;
    a.first ??= [dx, dz];
    if (a.first[0] * dx + a.first[1] * dz < -0.2) a.opposed = true;
    a.time += dt;
    if (a.time < patience || !a.opposed) return;
    this.anchor = null;
    const g = this.game;
    for (let dist = 2; dist <= 10; dist += 2) {
      for (let i = 0; i < 8; i++) {
        const x = body.x + Math.sin(i * Math.PI / 4) * dist, z = body.z + Math.cos(i * Math.PI / 4) * dist;
        if (g.colliders.resolve(x, z, radius + 0.6).hit) continue;
        if (g.vehicles.some(v => v !== body && Math.hypot(v.x - x, v.z - z) < radius + 3)) continue;
        body.x = x; body.z = z;
        if (body !== this) { body.vx = 0; body.vz = 0; }
        g.hud.message('Unstuck');
        return;
      }
    }
  }
  exitWreck() {
    this.hurt(65);
    const v = this.vehicle;
    const p = v.local(2.6, 0), r = this.game.colliders.resolve(p.x, p.z, 0.4);
    this.x = r.x; this.z = r.z; this.y = groundHeight(r.x, r.z);
    v.driver = null; this.vehicle = null; this.character.hidden = false;
    this.game.startTransition();
  }
  pose(dt, camera, aimDir, weapon) {
    const c = this.character;
    c.sync(dt, camera);
    this.aimBlend = damp(this.aimBlend, this.aiming ? 1 : 0, 18, dt);
    for (const [name, gun] of Object.entries(this.guns)) gun.visible = name === weapon && !this.vehicle && !this.deadTimer;
    if (this.vehicle || this.deadTimer) return;
    const gun = this.guns[weapon];
    if (this.aiming) {
      c.aimArms(aimDir, weapon === 'rifle');
      c.handPosition(gun.position);
      gun.lookAt(gun.position.x + aimDir.x, gun.position.y + aimDir.y, gun.position.z + aimDir.z);
    } else {
      c.handPosition(gun.position);
      gun.rotation.set(weapon === 'rifle' ? 0.45 : 1.3, this.heading, 0, 'YXZ');
    }
  }
}
