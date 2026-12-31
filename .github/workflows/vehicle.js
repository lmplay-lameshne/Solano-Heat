import * as THREE from 'three';
import { clamp, damp, rand, wrapAngle } from '../core/utils.js';
import { LAYER_DETAIL } from '../config.js';
import { rampClimb, groundHeight } from '../systems/collision.js';
import { buildKits } from './kit.js';

const std = o => new THREE.MeshStandardMaterial(o);
let shared = null;
const paints = new Map();
const REST = 0.38, TRAVEL = 0.14, GRAVITY = 18, SPRING = 40, DAMPER = 5;
const WHEELS = [['wheel_FL', 0.975, 1.49, true], ['wheel_FR', -0.975, 1.48, true], ['wheel_RL', 0.975, -1.31, false], ['wheel_RR', -0.975, -1.31, false]];
const PARTS = ['hood', 'doorL', 'doorR'];

function noiseNormal(size, cells, strength) {
  const data = new Uint8Array(size * size * 4);
  const height = Array.from({ length: cells * cells }, () => Math.random());
  const at = (x, y) => {
    const fx = x / size * cells, fy = y / size * cells, i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
    const h = (a, b) => height[((b + cells) % cells) * cells + ((a + cells) % cells)];
    return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v;
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (at(x - 1, y) - at(x + 1, y)) * strength, dy = (at(x, y - 1) - at(x, y + 1)) * strength, l = Math.hypot(dx, dy, 1), k = (y * size + x) * 4;
    data[k] = (dx / l * 0.5 + 0.5) * 255; data[k + 1] = (dy / l * 0.5 + 0.5) * 255; data[k + 2] = (1 / l * 0.5 + 0.5) * 255; data[k + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}

const FINISHES = {
  metallic: { metalness: 0.7, roughness: 0.34, clearcoatRoughness: 0.03 },
  pearl: { metalness: 0.55, roughness: 0.3, clearcoatRoughness: 0.02, iridescence: 0.45, iridescenceIOR: 1.6 },
  solid: { metalness: 0.15, roughness: 0.32, clearcoatRoughness: 0.05 },
  matte: { metalness: 0.4, roughness: 0.6, clearcoat: 0.25, clearcoatRoughness: 0.45 }
};
function paint(color, finish) {
  const key = color + finish;
  if (!paints.has(key)) {
    const flakes = finish === 'metallic' || finish === 'pearl';
    paints.set(key, new THREE.MeshPhysicalMaterial({
      color, clearcoat: 1, envMapIntensity: 1.25,
      normalMap: flakes ? shared.flakes : null, normalScale: new THREE.Vector2(0.16, 0.16),
      clearcoatNormalMap: shared.peel, clearcoatNormalScale: new THREE.Vector2(0.035, 0.035),
      ...FINISHES[finish]
    }));
  }
  return paints.get(key);
}

function addPlanarUv(g) {
  const p = g.attributes.position, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { uv[i * 2] = (p.getX(i) + p.getZ(i) * 0.7) * 2.2; uv[i * 2 + 1] = (p.getY(i) + p.getZ(i) * 0.7) * 2.2; }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

export function prepareVehicles(assets) {
  const geo = {}, hinges = {};
  assets.car.scene.traverse(o => {
    if (!o.isMesh) return;
    addPlanarUv(o.geometry);
    geo[o.name] = o.geometry;
    const part = o.name.split('-')[0];
    if (PARTS.includes(part)) hinges[part] = o.position.clone();
  });
  shared = {
    geo, hinges, kits: null,
    flakes: noiseNormal(128, 96, 2.5), peel: noiseNormal(128, 14, 0.8),
    trim: std({ vertexColors: true, metalness: 0.45, roughness: 0.45 }),
    wheel: std({ vertexColors: true, metalness: 0.65, roughness: 0.34 }),
    glass: std({ color: 0x1b2a33, metalness: 0.9, roughness: 0.04, transparent: true, opacity: 0.62, envMapIntensity: 1.6 }),
    cracked: std({ map: crackTexture(), color: 0x9fb4bd, metalness: 0.6, roughness: 0.3, transparent: true, opacity: 0.8 }),
    head: std({ color: 0xdfe8ee, emissive: 0xfff2d8, emissiveIntensity: 0.4, roughness: 0.15, metalness: 0.3 }),
    headBroken: std({ color: 0x25282b, roughness: 0.5, metalness: 0.4 }),
    brake: std({ color: 0x5a0606, emissive: 0xff1208, emissiveIntensity: 0.35, roughness: 0.2 }),
    brakeOn: std({ color: 0x8a0808, emissive: 0xff1208, emissiveIntensity: 5, roughness: 0.2 }),
    blinkOff: std({ color: 0x4a2a05, roughness: 0.3 }),
    blinkOn: std({ color: 0xffa31a, emissive: 0xff8c00, emissiveIntensity: 4 }),
    blinkGeo: new THREE.BoxGeometry(0.16, 0.08, 0.06),
    charred: std({ color: 0x0c0a09, roughness: 0.95, metalness: 0.2 }),
    barGeo: new THREE.BoxGeometry(0.55, 0.13, 0.32),
    barBase: new THREE.BoxGeometry(1.25, 0.06, 0.36),
    red: std({ color: 0x550000, emissive: 0xff1111, emissiveIntensity: 0.2 }),
    redOn: std({ color: 0xff2222, emissive: 0xff1111, emissiveIntensity: 7 }),
    blue: std({ color: 0x001055, emissive: 0x1144ff, emissiveIntensity: 0.2 }),
    blueOn: std({ color: 0x2255ff, emissive: 0x1144ff, emissiveIntensity: 7 })
  };
  shared.kits = buildKits();
}
function crackTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#35444c'; g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(235,245,250,0.9)'; g.lineWidth = 1.4;
  for (let s = 0; s < 4; s++) {
    const cx = 40 + Math.random() * 176, cy = 40 + Math.random() * 176;
    for (let i = 0; i < 14; i++) {
      const a = i / 14 * 6.283 + Math.random() * 0.3; let x = cx, y = cy;
      g.beginPath(); g.moveTo(x, y);
      for (let k = 1; k < 6; k++) { x += Math.cos(a + (Math.random() - 0.5) * 0.7) * 16; y += Math.sin(a + (Math.random() - 0.5) * 0.7) * 16; g.lineTo(x, y); }
      g.stroke();
    }
    for (const r of [14, 30, 52]) { g.beginPath(); g.arc(cx, cy, r, Math.random() * 3, 3 + Math.random() * 3); g.stroke(); }
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.repeat.set(0.35, 0.35);
  return t;
}
export const nightLights = n => { shared.head.emissiveIntensity = 0.3 + n * 3.5; };

export class Vehicle {
  constructor(game, { color = 0x8c1118, color2 = null, kind = 'civilian', style = null, finish = null } = {}) {
    this.game = game; this.kind = kind;
    this.style = style ?? (kind === 'civilian' ? 'sedan' : kind);
    this.x = 0; this.z = 0; this.y = 0; this.heading = 0;
    this.vx = 0; this.vz = 0; this.yaw = 0; this.steerAngle = 0;
    this.vy = 0; this.pitch = 0; this.pitchVel = 0; this.roll = 0; this.rollVel = 0;
    this.accel = 0; this.airborne = false; this.airTime = 0; this.blinker = 0;
    this.health = 100; this.dead = false; this.driver = null; this.fuse = 0; this.lastImpact = -9;
    this.input = { throttle: 0, steer: 0, handbrake: false };
    this.braking = false; this.slip = 0; this.spin = 0;
    this.mass = kind === 'swat' || this.style === 'van' ? 2.2 : this.style === 'suv' ? 1.4 : 1;
    this.group = new THREE.Group();
    this.body = new THREE.Group();
    this.group.add(this.body);
    finish ??= kind === 'swat' ? 'matte' : this.style === 'taxi' || kind === 'police' ? 'solid' : 'metallic';
    this.bodyMats = [paint(color, finish), paint(color2 ?? color, finish)];
    this.compress = [0, 0, 0, 0]; this.wheelGround = [0, 0, 0, 0];
    this.damageZone = { front: 0, rear: 0, left: 0, right: 0 };
    this.hi = this.buildBody(false);
    this.lo = this.buildBody(true);
    this.lo.meshes.forEach(m => { m.visible = false; });
    if (kind !== 'civilian') this.addLightbar();
    this.addKit();
    this.addBlinkers();
    if (kind === 'swat') this.body.scale.set(1.08, 1.2, 1.05);
    if (this.style === 'suv') this.body.scale.set(1.04, 1.16, 0.98);
    game.scene.add(this.group);
    this.lodNear = true;
  }
  buildBody(low) {
    const g = shared.geo, meshes = [], wheels = [], painted = [], trims = [], glass = [], parts = {};
    const prefix = low ? 'lod_' : '';
    const mesh = (name, mat, to, cast = false) => {
      const m = new THREE.Mesh(g[name], mat);
      m.castShadow = cast; m.receiveShadow = true;
      to.add(m); meshes.push(m);
      return m;
    };
    painted.push(mesh(prefix + 'paint', this.bodyMats[0], this.body, true), mesh(prefix + 'paint2', this.bodyMats[1], this.body, true));
    trims.push(mesh(prefix + 'trim', shared.trim, this.body, !low));
    glass.push(mesh(prefix + 'glass', shared.glass, this.body));
    const head = mesh(prefix + 'headlight', shared.head, this.body);
    const brake = mesh(prefix + 'brake', shared.brake, this.body);
    if (!low) for (const part of PARTS) {
      const pivot = new THREE.Group();
      pivot.position.copy(shared.hinges[part]);
      this.body.add(pivot);
      const list = [];
      for (const [kind, mat] of [['paint', this.bodyMats[0]], ['paint2', this.bodyMats[1]], ['trim', shared.trim], ['glass', shared.glass]]) {
        const name = `${part}-${kind}`;
        if (!g[name]) continue;
        const m = mesh(name, mat, pivot, kind === 'paint');
        list.push(m);
        (kind === 'trim' ? trims : kind === 'glass' ? glass : painted).push(m);
      }
      parts[part] = { pivot, meshes: list, state: 0, swing: 0, vel: 0 };
    }
    for (const [name, x, z, front] of WHEELS) {
      const pivot = new THREE.Group(); pivot.position.set(x, REST, z);
      const spinner = new THREE.Group(); pivot.add(spinner);
      mesh(prefix + name, shared.wheel, spinner, !low);
      this.group.add(pivot);
      wheels.push({ pivot, spinner, front, x, z, lost: false });
    }
    return { meshes, wheels, brake, head, painted, trims, glass, parts };
  }
  addKit() {
    this.kitMeshes = shared.kits[this.style].map(([geometry, material]) => {
      const m = new THREE.Mesh(geometry, material);
      m.castShadow = true; m.receiveShadow = true;
      this.body.add(m);
      return m;
    });
    if (this.style === 'van') for (const set of [this.hi, this.lo]) {
      for (const m of set.meshes) if (!set.wheels.some(w => m.parent === w.spinner)) m.userData.hidden = true;
      for (const m of set.meshes) if (m.userData.hidden) m.visible = false;
    }
  }
  addBlinkers() {
    const tall = this.style === 'van';
    this.blinkers = [1, -1].map(side => [2.3, -2.3].map(z => {
      const m = new THREE.Mesh(shared.blinkGeo, shared.blinkOff);
      m.position.set(side * (tall ? 1.0 : 0.82), tall ? 0.85 : 0.62, z > 0 ? (tall ? 2.31 : 2.22) : (tall ? -2.36 : -2.28));
      m.layers.set(LAYER_DETAIL);
      this.body.add(m);
      return m;
    }));
  }
  addLightbar() {
    const base = new THREE.Mesh(shared.barBase, shared.charred);
    base.position.set(0, 1.335, -0.05);
    this.lamps = [-0.32, 0.32].map((x, i) => {
      const m = new THREE.Mesh(shared.barGeo, i ? shared.blue : shared.red);
      m.position.set(x, 1.41, -0.05);
      this.body.add(m);
      return m;
    });
    this.body.add(base);
  }
  place(x, z, heading) {
    this.x = x; this.z = z; this.heading = heading;
    this.vx = this.vz = this.yaw = this.vy = this.pitch = this.roll = this.pitchVel = this.rollVel = 0;
    this.y = groundHeight(x, z);
    this.sync(0);
  }
  get speed() { return this.vx * Math.sin(this.heading) + this.vz * Math.cos(this.heading); }
  local(lx, lz) {
    const s = Math.sin(this.heading), c = Math.cos(this.heading);
    return { x: this.x + lx * c + lz * s, z: this.z - lx * s + lz * c };
  }
  drive(dt) {
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    let vf = this.vx * fx + this.vz * fz, vs = this.vx * fz - this.vz * fx;
    const inp = this.dead ? { throttle: 0, steer: 0, handbrake: true } : this.input;
    const max = this.kind === 'police' ? 44 : this.kind === 'swat' || this.style === 'van' ? 34 : this.style === 'sport' ? 52 : 46;
    const lost = this.hi.wheels.filter(w => w.lost).length;
    const power = (this.health < 35 ? 0.65 : 1) * (this.kind === 'police' ? 15 : this.style === 'van' ? 10 : 14) * (1 - lost * 0.3);
    const grounded = !this.airborne;
    let a = 0;
    this.braking = false;
    if (inp.throttle > 0) {
      if (vf < -0.8) { a = 24 * inp.throttle; this.braking = true; }
      else a = power * inp.throttle * Math.max(0, 1 - Math.pow(vf / max, 2));
    } else if (inp.throttle < 0) {
      if (vf > 0.8) { a = 24 * inp.throttle; this.braking = true; }
      else if (vf > -11) a = 8 * inp.throttle;
    }
    if (!grounded) a = 0;
    a -= vf * (grounded ? 0.04 : 0) + vf * Math.abs(vf) * 0.0015;
    vf += a * dt;
    if (inp.throttle === 0 && grounded && Math.abs(vf) < 0.4) vf = damp(vf, 0, 6, dt);
    if (inp.handbrake && grounded) { vf = damp(vf, 0, 0.55, dt); this.braking = true; }
    const wetness = this.game.puddleAt(this.x, this.z);
    const grip = (inp.handbrake ? 1.4 : 8) * (1 - wetness * 0.3);
    const limit = (inp.handbrake ? 8 : 24) * (1 - wetness * 0.25) * dt;
    if (grounded) vs -= clamp(vs * (1 - Math.exp(-grip * dt)), -limit, limit);
    const lock = 0.62 / (1 + Math.abs(vf) / 17);
    this.steerAngle = damp(this.steerAngle, clamp(inp.steer, -1, 1) * lock, 10, dt);
    if (grounded) {
      let target = clamp(vf * Math.tan(this.steerAngle) / 2.8, -2.3, 2.3);
      if (inp.handbrake && Math.abs(vf) > 6) target *= 1.6;
      if (lost) target += 0.22 * Math.sign(vf) * Math.min(1, Math.abs(vf) / 8);
      this.yaw = damp(this.yaw, target, inp.handbrake ? 3 : 9, dt);
    }
    this.heading = wrapAngle(this.heading + this.yaw * dt);
    this.vx = fx * vf + fz * vs; this.vz = fz * vf - fx * vs;
    this.x += this.vx * dt; this.z += this.vz * dt;
    this.slip = grounded ? Math.abs(vs) : 0;
    this.accel = grounded ? a : 0;
    this.game.destructibles.ram(this);
    this.collideStatic();
  }
  suspend(dt) {
    const s = Math.sin(this.heading), c = Math.cos(this.heading);
    for (let i = 0; i < 4; i++) {
      const [, lx, lz] = WHEELS[i];
      this.wheelGround[i] = groundHeight(this.x + lx * c + lz * s, this.z - lx * s + lz * c) - (this.hi.wheels[i].lost ? 0.24 : 0);
    }
    // Throw the car when its rear axle clears the lip of a ramp.
    const rearX = this.x - s * 1.3, rearZ = this.z - c * 1.3;
    const climb = rampClimb(rearX, rearZ, this.vx, this.vz);
    if (climb === 0 && this.climb > 2.5 && groundHeight(rearX, rearZ) < 0.3) {
      this.vy = Math.max(this.vy, this.climb * 1.15);
      this.pitch = Math.min(this.pitch, -0.14);
      this.pitchVel = 0.22;
    }
    this.climb = climb;
    const steps = Math.max(1, Math.ceil(dt / 0.012)), h = dt / steps;
    const vf = this.speed, lateral = clamp(vf * this.yaw, -22, 22), accel = clamp(this.accel, -24, 16);
    let hardest = 0;
    for (let n = 0; n < steps; n++) {
      let lift = -GRAVITY, pitchAcc = -accel * 0.16, rollAcc = lateral * 0.26, touching = 0;
      for (let i = 0; i < 4; i++) {
        const [, lx, lz] = WHEELS[i];
        const height = this.y - this.pitch * lz + this.roll * lx;
        const x = this.wheelGround[i] - height;
        const rate = -(this.vy - this.pitchVel * lz + this.rollVel * lx);
        const force = Math.max(0, GRAVITY / 4 + SPRING * x + (x > -TRAVEL ? DAMPER * rate : 0));
        if (x > -TRAVEL && force > 0) touching++;
        this.compress[i] = clamp(x, -TRAVEL, TRAVEL);
        lift += force; pitchAcc -= force * lz / 1.9; rollAcc += force * lx / 0.9;
        hardest = Math.max(hardest, x > TRAVEL * 0.8 ? rate : 0);
      }
      this.vy += lift * h;
      this.pitchVel += pitchAcc * h; this.rollVel += rollAcc * h;
      this.pitchVel *= Math.exp(-(touching ? 1.5 : 0.3) * h); this.rollVel *= Math.exp(-(touching ? 1.5 : 0.3) * h);
      this.y += this.vy * h; this.pitch += this.pitchVel * h; this.roll += this.rollVel * h;
      const floor = Math.max(...this.wheelGround) - 0.2;
      if (this.y < floor) { hardest = Math.max(hardest, -this.vy); this.y = floor; this.vy = Math.max(0, this.vy * -0.15); }
      this.airborne = touching === 0;
    }
    this.pitch = clamp(this.pitch, -0.4, 0.4); this.roll = clamp(this.roll, -0.3, 0.3);
    this.airTime = this.airborne ? this.airTime + dt : Math.max(0, this.airTime - dt * 4);
    if (hardest > 4.5) {
      const g = this.game;
      g.effects.sparks({ x: this.x, y: this.y + 0.2, z: this.z }, 14);
      g.effects.dust({ x: this.x, y: this.y + 0.1, z: this.z });
      g.audio.thump(70, 0.25, Math.min(1, hardest / 10), this);
      if (hardest > 7) this.damage((hardest - 7) * 2);
      if (this === g.player.vehicle) g.shake = Math.min(1, g.shake + hardest / 20);
    }
  }
  collideStatic() {
    for (const off of [1.45, 0, -1.45]) {
      const p = this.local(0, off);
      const r = this.game.colliders.resolve(p.x, p.z, 1.08);
      if (!r.hit) continue;
      this.x += r.x - p.x; this.z += r.z - p.z;
      const into = this.vx * r.nx + this.vz * r.nz;
      if (into < 0) {
        this.vx -= r.nx * into * 1.25; this.vz -= r.nz * into * 1.25;
        const torque = (p.x - this.x) * r.nz - (p.z - this.z) * r.nx;
        this.yaw -= torque * into * 0.06;
        if (into < -4) this.impact(-into, p.x - r.nx * 1.05, p.z - r.nz * 1.05);
      }
    }
  }
  toLocal(x, z) {
    const s = Math.sin(this.heading), c = Math.cos(this.heading), dx = x - this.x, dz = z - this.z;
    return { x: dx * c - dz * s, z: dx * s + dz * c };
  }
  impact(strength, x, z) {
    const g = this.game;
    if (g.clock - this.lastImpact < 0.35) return;
    this.lastImpact = g.clock;
    g.effects.sparks({ x, y: 0.6, z }, Math.min(30, strength * 2));
    g.audio.crash(clamp(strength / 25, 0.1, 1), { x, z });
    const at = this.toLocal(x, z);
    this.crumple(clamp(at.x, -1.15, 1.15), 0.65, clamp(at.z, -2.4, 2.4), strength);
    this.rollVel += clamp(-at.x * strength * 0.03, -1.2, 1.2);
    this.pitchVel += clamp(at.z * strength * 0.012, -0.8, 0.8);
    this.damage(strength * (this === g.player.vehicle ? 0.6 : 1.1));
    if (this === g.player.vehicle) {
      g.shake = Math.min(1, g.shake + strength / 30);
      if (strength > 14) g.player.hurt((strength - 14) * 0.8);
      if (strength > 17) g.slowMotion(0.45);
    }
  }
  crumple(lx, ly, lz, strength) {
    if (this.dead || strength < 5 || this.style === 'van' && this.health > 60) return;
    const depth = Math.min(0.3, (strength - 4) * 0.016), radius = 1.15;
    const len = Math.hypot(lx, lz) || 1, dx = -lx / len, dz = -lz / len;
    if (!this.deformed) this.deformed = new Map();
    for (const set of [this.hi, this.lo]) for (const m of [...set.painted, ...set.trims, ...set.glass, set.head, set.brake]) {
      const off = m.parent === this.body ? null : m.parent.position;
      const px = lx - (off?.x ?? 0), py = ly - (off?.y ?? 0), pz = lz - (off?.z ?? 0);
      let geo = m.geometry;
      if (!geo.boundingSphere) geo.computeBoundingSphere();
      const b = geo.boundingSphere;
      if (Math.hypot(b.center.x - px, b.center.y - py, b.center.z - pz) > b.radius + radius) continue;
      if (!this.deformed.has(m)) {
        const clone = geo.clone();
        this.deformed.set(m, { original: geo, clone });
        m.geometry = geo = clone;
      }
      const original = this.deformed.get(m).original.attributes.position, pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        const d = Math.hypot(x - px, (y - py) * 0.8, z - pz);
        if (d >= radius) continue;
        const ox = original.getX(i), oy = original.getY(i), oz = original.getZ(i);
        const n = Math.sin(ox * 17.3 + oy * 29.1 + oz * 11.7);
        const push = depth * (1 - d / radius) ** 1.6 * (1 + n * 0.45);
        let nx = x + dx * push - ox, ny = y - oy - push * 0.25 * n, nz = z + dz * push - oz;
        const total = Math.hypot(nx, ny, nz);
        if (total > 0.45) { nx *= 0.45 / total; ny *= 0.45 / total; nz *= 0.45 / total; }
        pos.setXYZ(i, ox + nx, oy + ny, oz + nz);
      }
      pos.needsUpdate = true;
      geo.computeVertexNormals();
      geo.computeBoundingSphere();
    }
    const zone = Math.abs(lz) > Math.abs(lx) * 1.6 ? (lz > 0 ? 'front' : 'rear') : (lx > 0 ? 'left' : 'right');
    this.damageZone[zone] += strength;
    const world = this.local(lx, lz), fx = this.game.effects;
    if (strength > 9) {
      fx.debris(world.x, this.y + 0.9, world.z, this.vx, this.vz, Math.min(16, strength), 'glass');
      fx.debris(world.x, this.y + 0.6, world.z, this.vx, this.vz, Math.min(8, strength / 2), 'metal', this.bodyMats[0].color);
    }
    this.breakParts(strength);
  }
  breakParts(strength) {
    if (this.style === 'van') return;
    const z = this.damageZone;
    if (z.front > 16 || z.rear > 22) for (const m of this.hi.glass) m.material = shared.cracked;
    if (z.front > 20) for (const set of [this.hi, this.lo]) set.head.material = shared.headBroken;
    const { hood, doorL, doorR } = this.hi.parts;
    for (const [part, total, loose, off] of [[hood, z.front, 14, 42], [doorL, z.left, 14, 34], [doorR, z.right, 14, 34]]) {
      if (part.state === 0 && total > loose) part.state = 1;
      if (part.state === 1 && total > off && strength > 9) this.detach(part);
    }
  }
  detach(part) {
    part.state = 2;
    this.game.effects.throwPart(part.pivot, this.vx, this.vz);
    part.meshes.forEach(m => { m.userData.hidden = true; });
  }
  animateParts(dt) {
    const { hood, doorL, doorR } = this.hi.parts, speed = this.speed;
    for (const [part, axis, sign] of [[hood, 'x', -1], [doorL, 'y', -1], [doorR, 'y', 1]]) {
      if (part.state !== 1) continue;
      const push = axis === 'x' ? clamp(speed / 18, 0, 1) * 0.9 + 0.12 : clamp(0.18 - speed * 0.01 + Math.abs(this.yaw) * 0.6 - this.accel * 0.03, 0, 1.1);
      part.vel += ((push - part.swing) * 30 - part.vel * 3 + (Math.random() - 0.5) * Math.abs(speed) * 1.2 - this.vy * 4) * dt;
      part.swing += part.vel * dt;
      if (part.swing < 0) { part.swing = 0; part.vel *= -0.4; }
      if (part.swing > 1.1) { part.swing = 1.1; part.vel *= -0.4; }
      part.pivot.rotation[axis] = sign * part.swing;
    }
  }
  damage(amount) {
    if (this.dead) return;
    this.health -= amount * (this.kind === 'swat' ? 0.45 : 0.7);
    if (this.health <= 0 && !this.fuse) this.fuse = 2.8;
  }
  popWheel(index) {
    for (const set of [this.hi, this.lo]) set.wheels[index].lost = true;
    this.game.effects.throwPart(this.hi.wheels[index].pivot, this.vx, this.vz, true);
    this.hi.wheels[index].pivot.visible = this.lo.wheels[index].pivot.visible = false;
  }
  explode() {
    const g = this.game;
    this.dead = true; this.fuse = 0; this.health = 0; this.burn = 14;
    for (const set of [this.hi, this.lo]) for (const m of [...set.painted, ...set.trims, ...set.glass, set.brake, set.head]) m.material = shared.charred;
    for (const m of this.kitMeshes) m.material = shared.charred;
    g.effects.explosion({ x: this.x, y: this.y, z: this.z });
    g.destructibles.blast(this.x, this.z, 9);
    g.effects.debris(this.x, this.y + 1, this.z, this.vx, this.vz, 30, 'metal', this.bodyMats[0].color);
    g.audio.explosion({ x: this.x, z: this.z });
    if (this.style !== 'van') for (const part of [this.hi.parts.hood, this.hi.parts[Math.random() < 0.5 ? 'doorL' : 'doorR']]) if (part.state < 2) this.detach(part);
    this.popWheel(Math.floor(rand(4)));
    this.vx += rand(-2, 2); this.vz += rand(-2, 2);
    this.vy = 6.5; this.pitchVel += rand(-2, 2); this.rollVel += rand(-3, 3);
    g.onExplosion(this);
  }
  sync(dt, camera) {
    if (dt > 0) this.suspend(dt);
    this.group.position.set(this.x, 0, this.z);
    this.group.rotation.y = this.heading;
    this.body.position.y = this.y;
    this.body.rotation.set(this.pitch, 0, this.roll);
    const d = camera ? Math.hypot(camera.position.x - this.x, camera.position.z - this.z) : 0;
    const near = d < (this.game.lite ? 20 : 45) || this.deformedNear(d);
    if (near !== this.lodNear) {
      this.lodNear = near;
      for (const m of this.hi.meshes) m.visible = near && !m.userData.hidden;
      for (const m of this.lo.meshes) m.visible = !near && !m.userData.hidden;
    }
    this.group.visible = d < (this.game.lite ? 150 : 260);
    const set = near ? this.hi : this.lo;
    this.spin += this.speed * dt / 0.38;
    for (let i = 0; i < 4; i++) {
      const w = set.wheels[i];
      const chassis = this.y - this.pitch * w.z + this.roll * w.x;
      w.pivot.position.y = clamp(this.wheelGround[i], chassis - TRAVEL, chassis + TRAVEL) + REST;
      w.spinner.rotation.x = this.spin;
      if (w.front) w.pivot.rotation.y = this.steerAngle;
    }
    if (!this.dead) set.brake.material = this.braking && this.driver ? shared.brakeOn : shared.brake;
    this.animateParts(dt);
    const blink = this.blinker && Math.floor(this.game.clock * 3) % 2 === 0;
    this.blinkers.forEach((pair, i) => {
      const on = !this.dead && blink && (i === 0 ? this.blinker > 0 : this.blinker < 0);
      for (const m of pair) m.material = on ? shared.blinkOn : shared.blinkOff;
    });
  }
  deformedNear(d) { return d < 80 && this.deformed !== undefined && this.deformed.size > 0; }
  updateDamage(dt) {
    const fx = this.game.effects, p = this.local(0, 1.7);
    this.emitClock = (this.emitClock ?? 0) + dt;
    if (this.emitClock < 0.07) return;
    this.emitClock = 0;
    if (this.dead) {
      if (this.burn > 0) { this.burn -= 0.07; fx.fire(this.x, this.y + 1, this.z); fx.smoke(this.x, this.y + 1.6, this.z, 0.06, 0.7, 0.5, 2); }
      return;
    }
    if (this.health < 55) fx.smoke(p.x, this.y + 1, p.z, this.health < 30 ? 0.12 : 0.65, 0.35, 0.4);
    if (this.health < 20 || this.fuse) fx.fire(p.x, this.y + 0.9, p.z);
  }
  tickFuse(dt) {
    if (this.health < 18 && !this.dead && !this.fuse) this.health -= dt * 1.5;
    if (this.health <= 0 && !this.dead && !this.fuse) this.fuse = 2.8;
    if (this.fuse > 0) { this.fuse -= dt; if (this.fuse <= 0) this.explode(); }
  }
  flash(t) {
    if (!this.lamps) return;
    const on = !this.dead && this.sirenOn;
    const phase = Math.floor(t * 7) % 2;
    this.lamps[0].material = on && phase ? shared.redOn : shared.red;
    this.lamps[1].material = on && !phase ? shared.blueOn : shared.blue;
  }
  trackEffects(dt) {
    const fx = this.game.effects, speed = Math.abs(this.speed);
    const drifting = !this.airborne && (this.slip > 3.2 || (this.input.handbrake && speed > 5)) && !this.dead;
    const pts = [this.local(0.975, -1.31), this.local(-0.975, -1.31)];
    if (drifting && this.lastSkid) {
      pts.forEach((p, i) => fx.skid(this.lastSkid[i].x, this.lastSkid[i].z, p.x, p.z));
      for (const p of pts) if (Math.random() < 0.6) fx.smoke(p.x, this.y + 0.2, p.z, 0.75, 0.4, 0.28, 0.4);
    }
    this.lastSkid = drifting ? pts : null;
    if (speed > 5 && !this.airborne) for (const p of pts) {
      const w = this.game.puddleAt(p.x, p.z);
      if (w > 0.35 && Math.random() < w * Math.min(1, speed / 18)) fx.splash(p.x, this.y + 0.1, p.z, this.vx, this.vz, w);
    }
    if (this.driver === 'player' && this.style === 'sport') {
      const gear = this.game.engineInfo?.gear ?? 1;
      if (gear > (this.lastGear ?? 1)) this.flame = 0.22;
      this.lastGear = gear;
      if (this.flame > 0) {
        this.flame -= dt;
        for (const side of [0.55, -0.55]) { const p = this.local(side, -2.4); fx.exhaust(p.x, this.y + 0.42, p.z, this.vx - Math.sin(this.heading) * 5, this.vz - Math.cos(this.heading) * 5); }
      }
    }
    return drifting ? clamp(this.slip / 10 + 0.3, 0, 1) : 0;
  }
  dispose() {
    this.game.scene.remove(this.group);
    if (this.deformed) for (const { clone } of this.deformed.values()) clone.dispose();
  }
}

export function collideVehicles(list, game) {
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], b = list[j];
    if (Math.abs(a.x - b.x) > 5.5 || Math.abs(a.z - b.z) > 5.5 || Math.abs(a.y - b.y) > 1.5) continue;
    let best = 0, bn = null;
    for (const oa of [1.4, 0, -1.4]) for (const ob of [1.4, 0, -1.4]) {
      const p = a.local(0, oa), q = b.local(0, ob);
      const dx = p.x - q.x, dz = p.z - q.z, d = Math.hypot(dx, dz), over = 2.14 - d;
      if (over > best && d > 1e-3) { best = over; bn = { x: dx / d, z: dz / d, px: (p.x + q.x) / 2, pz: (p.z + q.z) / 2 }; }
    }
    if (!bn) continue;
    const ia = 1 / a.mass, ib = 1 / b.mass, sum = ia + ib;
    a.x += bn.x * best * ia / sum; a.z += bn.z * best * ia / sum;
    b.x -= bn.x * best * ib / sum; b.z -= bn.z * best * ib / sum;
    const rel = (a.vx - b.vx) * bn.x + (a.vz - b.vz) * bn.z;
    a.bumped = b.bumped = true;
    if (rel >= 0) continue;
    const imp = -rel * 1.3 / sum;
    a.vx += bn.x * imp * ia; a.vz += bn.z * imp * ia;
    b.vx -= bn.x * imp * ib; b.vz -= bn.z * imp * ib;
    a.yaw += ((bn.px - a.x) * bn.z - (bn.pz - a.z) * bn.x) * rel * 0.035 * ia;
    b.yaw -= ((bn.px - b.x) * bn.z - (bn.pz - b.z) * bn.x) * rel * 0.035 * ib;
    if (rel < -3) {
      a.impact(-rel * 0.75, bn.px, bn.pz); b.impact(-rel * 0.75, bn.px, bn.pz);
      game.onCrash(a, b, -rel);
    }
  }
}
