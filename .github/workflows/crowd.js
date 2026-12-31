import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { ROADS, CURB, LAYER_DETAIL } from '../config.js';
import { rand, pick, dist2, dampAngle, damp } from '../core/utils.js';
import { Character } from './character.js';
import { blockRect } from '../world/city.js';
import { groundHeight } from '../systems/collision.js';

const TINTS = [0xffffff, 0xe8d8cc, 0xffffff, 0xb9a99c, 0xffffff, 0xd4dce8, 0x9a8a80];
const CLOTHES = [null, 215, 355, 140, 275, 25];
const CLIPS = ['Idle', 'Walk', 'Run'];
const FRAMES = 20;
const INSET = 2.2;

function cornersOf(rect) {
  const x0 = rect.x0 + INSET, x1 = rect.x1 - INSET, z0 = rect.z0 + INSET, z1 = rect.z1 - INSET;
  return [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
}

function bake(gltf, clips) {
  const model = SkeletonUtils.clone(gltf.scene);
  let mesh = null;
  model.traverse(o => { if (o.isSkinnedMesh) mesh = o; });
  const count = mesh.geometry.attributes.position.count;
  const width = 1024, rows = Math.ceil(count * FRAMES * clips.length / width);
  const positions = new Float32Array(width * rows * 4), normals = new Float32Array(width * rows * 4);
  const mixer = new THREE.AnimationMixer(model);
  const v = new THREE.Vector3(), scratch = new THREE.BufferGeometry();
  scratch.setIndex(mesh.geometry.index);
  const current = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  scratch.setAttribute('position', current);
  const durations = [];
  clips.forEach((clip, c) => {
    mixer.stopAllAction();
    mixer.clipAction(clip).reset().play();
    durations.push(clip.duration);
    for (let f = 0; f < FRAMES; f++) {
      mixer.setTime(clip.duration * f / FRAMES);
      model.updateMatrixWorld(true);
      mesh.skeleton.update();
      for (let i = 0; i < count; i++) {
        v.fromBufferAttribute(mesh.geometry.attributes.position, i);
        mesh.applyBoneTransform(i, v);
        v.applyMatrix4(mesh.matrixWorld);
        current.setXYZ(i, v.x, v.y, v.z);
      }
      scratch.computeVertexNormals();
      const base = (c * FRAMES + f) * count, n = scratch.attributes.normal;
      for (let i = 0; i < count; i++) {
        positions.set([current.getX(i), current.getY(i), current.getZ(i), 1], (base + i) * 4);
        normals.set([n.getX(i), n.getY(i), n.getZ(i), 0], (base + i) * 4);
      }
    }
  });
  const tex = data => { const t = new THREE.DataTexture(data, width, rows, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return t; };
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(mesh.geometry.index);
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('uv', mesh.geometry.attributes.uv);
  return { geometry, count, durations, positions: tex(positions), normals: tex(normals) };
}

class CrowdRenderer {
  constructor(game, max) {
    const assets = game.assets;
    const clips = CLIPS.map(n => assets.civilian.animations.find(a => a.name === n));
    this.baked = bake(assets.civilianLod, clips);
    let source = null;
    assets.civilian.scene.traverse(o => { if (o.isMesh) source = o.material; });
    const material = new THREE.MeshStandardMaterial({ map: source.map, roughness: 0.8, metalness: 0 });
    const uniforms = { uPos: { value: this.baked.positions }, uNrm: { value: this.baked.normals }, uCount: { value: this.baked.count } };
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          uniform sampler2D uPos, uNrm; uniform int uCount;
          attribute float aFrame; attribute vec4 aCloth; varying vec4 vCloth;
          ivec2 bakedCoord(){ int k = int(aFrame) * uCount + gl_VertexID; return ivec2(k % 1024, k / 1024); }`)
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = texelFetch(uNrm, bakedCoord(), 0).xyz;')
        .replace('#include <begin_vertex>', 'vec3 transformed = texelFetch(uPos, bakedCoord(), 0).xyz; vCloth = aCloth;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec4 vCloth;')
        .replace('#include <map_fragment>', `#include <map_fragment>
          if (vCloth.a > 0.5 && diffuseColor.r > 0.08 && diffuseColor.g > diffuseColor.r * 0.32 && diffuseColor.g < diffuseColor.r * 1.25 && diffuseColor.b < diffuseColor.g * 0.4)
            diffuseColor.rgb = vCloth.rgb * (diffuseColor.r * 0.9);`);
    };
    this.mesh = new THREE.InstancedMesh(this.baked.geometry, material, max);
    this.mesh.frustumCulled = false; this.mesh.receiveShadow = true;
    this.mesh.layers.set(LAYER_DETAIL);
    this.frame = new THREE.InstancedBufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    this.cloth = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.baked.geometry.setAttribute('aFrame', this.frame);
    this.baked.geometry.setAttribute('aCloth', this.cloth);
    for (let i = 0; i < max; i++) this.mesh.setColorAt(i, new THREE.Color(1, 1, 1));
    this.colors = CLOTHES.map(h => h === null ? null : new THREE.Color().setHSL(h / 360, 0.38, 0.36));
    this.tints = TINTS.map(t => new THREE.Color(t));
    this.dummy = new THREE.Object3D();
    this.count = 0;
    game.scene.add(this.mesh);
  }
  push(p) {
    const i = this.count++, d = this.dummy;
    d.position.set(p.x, p.y + p.fall * 0.16, p.z);
    d.rotation.set(-p.fall * Math.PI / 2, p.heading, 0, 'YXZ');
    d.scale.setScalar(p.size);
    d.updateMatrix();
    this.mesh.setMatrixAt(i, d.matrix);
    const c = CLIPS.indexOf(p.clip), duration = this.baked.durations[c];
    this.frame.array[i] = c * FRAMES + Math.floor((p.cycle % duration) / duration * FRAMES);
    const cloth = this.colors[p.look];
    this.cloth.array.set(cloth ? [cloth.r, cloth.g, cloth.b, 1] : [0, 0, 0, 0], i * 4);
    this.mesh.setColorAt(i, this.tints[p.tint]);
  }
  finish() {
    this.mesh.count = this.count;
    this.mesh.instanceMatrix.needsUpdate = this.frame.needsUpdate = this.cloth.needsUpdate = this.mesh.instanceColor.needsUpdate = true;
  }
}

export class Crowd {
  constructor(game, count, rigs) {
    this.game = game;
    this.renderer = new CrowdRenderer(game, count);
    this.rigs = Array.from({ length: rigs }, (_, i) => {
      const look = i % CLOTHES.length;
      const c = new Character(game, game.assets.civilian, { tint: 0xffffff, map: game.assets.civilianLooks[look] });
      c.look = look; c.owner = null; c.hidden = true; c.sync(0);
      return c;
    });
    this.list = [];
    this.frustum = new THREE.Frustum();
    this.matrix = new THREE.Matrix4();
    this.sphere = new THREE.Sphere(new THREE.Vector3(), 1.4);
    this.hash = new Map();
    this.assignClock = 0;
    for (let i = 0; i < count; i++) {
      const p = { look: i % CLOTHES.length, tint: i % TINTS.length, rig: null };
      this.spawn(p, true);
      this.list.push(p);
    }
    for (let i = 0; i + 1 < count; i += 9) this.pair(this.list[i], this.list[i + 1]);
  }
  pair(a, b) {
    Object.assign(b, { bx: a.bx, bz: a.bz, x: a.x + 1.1, z: a.z + 0.15, mode: 'chat', timer: rand(8, 30) });
    a.mode = 'chat'; a.timer = b.timer;
    a.heading = Math.atan2(b.x - a.x, b.z - a.z); b.heading = a.heading + Math.PI;
  }
  spawn(p, initial) {
    const f = this.game.focus;
    let bx, bz, corners, leg, t, x, z;
    for (let k = 0; k < 40; k++) {
      bx = Math.floor(rand(ROADS - 1)); bz = Math.floor(rand(ROADS - 1));
      corners = cornersOf(blockRect(bx, bz));
      leg = Math.floor(rand(4)); t = rand(1);
      const a = corners[leg], b = corners[(leg + 1) % 4];
      x = a[0] + (b[0] - a[0]) * t; z = a[1] + (b[1] - a[1]) * t;
      const d = dist2(x, z, f.x, f.z);
      if (initial ? d < 120 && d > 6 : d > 60 && d < 135) break;
    }
    const dir = pick([-1, 1]);
    Object.assign(p, {
      bx, bz, x, z, y: CURB, dir, goal: dir > 0 ? (leg + 1) % 4 : leg, mode: 'walk', speed: rand(1.15, 1.75), size: rand(0.93, 1.07),
      panic: 0, fall: 0, down: 0, health: 40, vx: 0, vz: 0, heading: rand(6.28), clip: 'Walk', cycle: rand(3), timer: 0, from: null, cross: null
    });
  }
  alarm(x, z, radius) {
    for (const p of this.list) {
      if (p.down || dist2(p.x, p.z, x, z) > radius) continue;
      p.panic = rand(6, 11);
      p.from = { x, z };
      p.mode = 'flee';
    }
  }
  knock(p, vx, vz) {
    if (p.down) return;
    p.down = 0.001; p.vx = vx; p.vz = vz; p.health = 0; p.clip = 'Idle';
    p.heading = Math.atan2(vx, vz) + Math.PI;
  }
  spawnEjected(x, z, from) {
    let best = this.list[0], bd = -1;
    for (const p of this.list) { const d = dist2(p.x, p.z, x, z); if (d > bd) { bd = d; best = p; } }
    Object.assign(best, { x, z, down: 0, fall: 0, panic: 10, from, health: 40, mode: 'flee' });
  }
  rejoin(p) {
    let best = Infinity;
    for (let bx = 0; bx < ROADS - 1; bx++) for (let bz = 0; bz < ROADS - 1; bz++) {
      cornersOf(blockRect(bx, bz)).forEach(([x, z], i) => {
        const d = dist2(x, z, p.x, p.z);
        if (d < best) { best = d; p.bx = bx; p.bz = bz; p.goal = i; }
      });
    }
    p.mode = 'walk';
  }
  atCorner(p) {
    const corner = p.goal;
    const options = [
      { dx: corner === 0 || corner === 3 ? -1 : 1, dz: 0 },
      { dx: 0, dz: corner < 2 ? -1 : 1 }
    ].filter(o => p.bx + o.dx >= 0 && p.bx + o.dx < ROADS - 1 && p.bz + o.dz >= 0 && p.bz + o.dz < ROADS - 1);
    if (options.length && Math.random() < 0.4) {
      const o = pick(options);
      const mirrored = o.dx ? [1, 0, 3, 2][corner] : [3, 2, 1, 0][corner];
      const target = cornersOf(blockRect(p.bx + o.dx, p.bz + o.dz))[mirrored];
      const i = o.dx ? p.bx + (o.dx > 0 ? 1 : 0) : p.bx + (corner === 1 || corner === 2 ? 1 : 0);
      const j = o.dz ? p.bz + (o.dz > 0 ? 1 : 0) : p.bz + (corner > 1 ? 1 : 0);
      p.cross = { x: target[0], z: target[1], bx: p.bx + o.dx, bz: p.bz + o.dz, goal: mirrored, axis: o.dx ? 0 : 1, parity: (i + j) % 2 };
      p.mode = 'wait';
      return;
    }
    p.goal = (p.goal + p.dir + 4) % 4;
    if (Math.random() < 0.08) { p.mode = 'idle'; p.timer = rand(2, 8); }
  }
  separate() {
    this.hash.clear();
    for (const p of this.list) {
      const k = Math.floor(p.x / 2) * 4096 + Math.floor(p.z / 2);
      const cell = this.hash.get(k);
      if (!cell) { this.hash.set(k, [p]); continue; }
      for (const q of cell) {
        if (p.down || q.down) continue;
        const dx = p.x - q.x, dz = p.z - q.z, d = Math.hypot(dx, dz);
        if (d > 0.001 && d < 0.6) {
          const push = (0.6 - d) / d * 0.25;
          p.x += dx * push; p.z += dz * push; q.x -= dx * push; q.z -= dz * push;
        }
      }
      cell.push(p);
    }
  }
  think(p, dt, threats) {
    const g = this.game;
    let tx = p.x, tz = p.z, speed = 0;
    if (p.mode === 'flee') {
      p.panic -= dt;
      const away = Math.atan2(p.x - p.from.x, p.z - p.from.z);
      tx = p.x + Math.sin(away) * 3; tz = p.z + Math.cos(away) * 3; speed = 4.6;
      if (p.panic <= 0) this.rejoin(p);
    } else if (p.mode === 'walk') {
      [tx, tz] = cornersOf(blockRect(p.bx, p.bz))[p.goal];
      speed = p.speed;
      if (dist2(p.x, p.z, tx, tz) < 0.8) this.atCorner(p);
    } else if (p.mode === 'wait') {
      const local = g.city.lightClock(p.cross.parity, p.cross.axis);
      if (local >= 9.5 && local < 11.5) p.mode = 'cross';
      tx = p.cross.x; tz = p.cross.z;
    } else if (p.mode === 'cross') {
      tx = p.cross.x; tz = p.cross.z; speed = p.speed + 0.8;
      if (dist2(p.x, p.z, tx, tz) < 0.8) { Object.assign(p, { bx: p.cross.bx, bz: p.cross.bz, goal: p.cross.goal, mode: 'walk' }); this.atCorner(p); }
    } else {
      p.timer -= dt;
      if (p.timer <= 0) this.rejoin(p);
    }
    if (speed > 0 || p.mode === 'wait') p.heading = dampAngle(p.heading, Math.atan2(tx - p.x, tz - p.z), 7, dt);
    if (speed > 0) {
      const nx = p.x + Math.sin(p.heading) * speed * dt, nz = p.z + Math.cos(p.heading) * speed * dt;
      const r = g.colliders.resolve(nx, nz, 0.3);
      if (r.hit) {
        if (p.mode === 'flee') p.from = { x: p.x + r.nz * 3 - r.nx, z: p.z - r.nx * 3 - r.nz };
        p.x = r.x - r.nz * speed * dt * 0.7; p.z = r.z + r.nx * speed * dt * 0.7;
      } else { p.x = r.x; p.z = r.z; }
    }
    p.clip = speed > 3 ? 'Run' : speed > 0 ? 'Walk' : 'Idle';
    p.rate = speed > 3 ? speed / 4.5 : speed > 0 ? speed / 1.45 : 1;
    p.cycle += dt * p.rate;
    for (const v of threats) {
      if (Math.abs(v.x - p.x) > 8 || Math.abs(v.z - p.z) > 8) continue;
      const spd = Math.hypot(v.vx, v.vz);
      const dx = p.x - v.x, dz = p.z - v.z;
      const lz = dx * Math.sin(v.heading) + dz * Math.cos(v.heading), lx = dx * Math.cos(v.heading) - dz * Math.sin(v.heading);
      if (Math.abs(lx) < 1.35 && Math.abs(lz) < 2.6) {
        if (spd > 4) {
          this.knock(p, v.vx * 0.8, v.vz * 0.8);
          g.audio.thump(120, 0.2, 0.7, p);
          if (v === g.player.vehicle) g.onPedestrianHit(p);
        } else {
          const push = lx >= 0 ? 1.4 - lx : -1.4 - lx;
          p.x += Math.cos(v.heading) * push; p.z -= Math.sin(v.heading) * push;
        }
      } else if (spd > 9 && Math.hypot(dx, dz) < 7 && v === g.player.vehicle) { p.mode = 'flee'; p.panic = 4; p.from = { x: v.x, z: v.z }; }
    }
  }
  assign() {
    const f = this.game.focus;
    const near = this.list.map(p => ({ p, d: (p.x - f.x) ** 2 + (p.z - f.z) ** 2 })).filter(e => e.d < 34 * 34).sort((a, b) => a.d - b.d).slice(0, this.rigs.length);
    const wanted = new Set(near.map(e => e.p));
    for (const c of this.rigs) if (c.owner && !wanted.has(c.owner)) { c.owner.rig = null; c.owner = null; c.hidden = true; c.sync(0); }
    for (const { p } of near) {
      if (p.rig) continue;
      const c = this.rigs.find(r => !r.owner && r.look === p.look) ?? this.rigs.find(r => !r.owner);
      if (!c) break;
      c.owner = p; p.rig = c; c.hidden = false; p.look = c.look;
      c.model.scale.copy(this.game.assets.civilian.scene.scale).multiplyScalar(p.size);
    }
  }
  update(dt, camera) {
    const g = this.game, f = g.focus;
    const threats = g.vehicles.filter(v => Math.hypot(v.vx, v.vz) > 0.3 || v === g.player.vehicle);
    for (const p of this.list) {
      if (p.down) {
        p.down += dt;
        p.fall = Math.min(1, p.fall + dt * 3.5);
        const r = g.colliders.resolve(p.x + p.vx * dt, p.z + p.vz * dt, 0.35);
        p.x = r.x; p.z = r.z;
        p.vx = damp(p.vx, 0, 4, dt); p.vz = damp(p.vz, 0, 4, dt);
        if (p.down > 12 && dist2(p.x, p.z, f.x, f.z) > 35) this.spawn(p, false);
      } else {
        this.think(p, dt, threats);
        if (dist2(p.x, p.z, f.x, f.z) > 150) this.spawn(p, false);
      }
      p.y = groundHeight(p.x, p.z);
    }
    this.separate();
    this.assignClock -= dt;
    if (this.assignClock <= 0) { this.assignClock = 0.25; this.assign(); }
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this.renderer.count = 0;
    for (const p of this.list) {
      if (p.rig) {
        const c = p.rig;
        c.x = p.x; c.y = p.y; c.z = p.z; c.heading = p.heading; c.fall = p.fall;
        c.play(p.clip, p.rate ?? 1);
        c.sync(dt, camera);
        continue;
      }
      this.sphere.center.set(p.x, p.y + 0.9, p.z);
      if (dist2(p.x, p.z, camera.position.x, camera.position.z) < 170 && this.frustum.intersectsSphere(this.sphere)) this.renderer.push(p);
    }
    this.renderer.finish();
  }
}
