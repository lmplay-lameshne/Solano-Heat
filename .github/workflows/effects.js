import * as THREE from 'three';
import { rand } from '../core/utils.js';
import { LAYER_DETAIL } from '../config.js';
import { groundHeight } from '../systems/collision.js';

function puffAtlas() {
  const size = 128, c = document.createElement('canvas'); c.width = c.height = size * 2;
  const g = c.getContext('2d');
  for (let cell = 0; cell < 4; cell++) {
    const cx = (cell % 2) * size + size / 2, cy = Math.floor(cell / 2) * size + size / 2;
    for (let i = 0; i < 38; i++) {
      const a = Math.random() * 6.283, r = Math.random() * size * 0.24, rad = size * (0.08 + Math.random() * 0.16);
      const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
      const gr = g.createRadialGradient(x, y, 0, x, y, rad);
      gr.addColorStop(0, 'rgba(255,255,255,0.3)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
  }
  const t = new THREE.CanvasTexture(c); t.flipY = false;
  return t;
}

class Particles {
  constructor(scene, max, additive, atlas) {
    this.max = max; this.next = 0;
    this.data = Array.from({ length: max }, () => ({ life: 0 }));
    const g = new THREE.BufferGeometry();
    const attr = n => new THREE.BufferAttribute(new Float32Array(max * n), n).setUsage(THREE.DynamicDrawUsage);
    this.pos = attr(3); this.col = attr(4); this.size = attr(1); this.turn = attr(2);
    g.setAttribute('position', this.pos); g.setAttribute('aColor', this.col); g.setAttribute('aSize', this.size); g.setAttribute('aTurn', this.turn);
    this.material = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 500 }, uAtlas: { value: atlas } }, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: `attribute vec4 aColor; attribute float aSize; attribute vec2 aTurn; varying vec4 vColor; varying vec2 vTurn; uniform float uScale;
        void main(){ vColor = aColor; vTurn = aTurn; vec4 mv = modelViewMatrix * vec4(position,1.0);
          gl_PointSize = min(aSize * uScale / -mv.z, 512.0); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: additive
        ? `varying vec4 vColor;
          void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = smoothstep(1.0, 0.15, d);
            if (a * vColor.a < 0.01) discard; gl_FragColor = vec4(vColor.rgb, vColor.a * a);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`
        : `uniform sampler2D uAtlas; varying vec4 vColor; varying vec2 vTurn;
          void main(){ vec2 p = gl_PointCoord - 0.5; float c = cos(vTurn.x), s = sin(vTurn.x); p = mat2(c, s, -s, c) * p + 0.5;
            if (p.x < 0.0 || p.y < 0.0 || p.x > 1.0 || p.y > 1.0) discard;
            float a = texture2D(uAtlas, (p + vec2(mod(vTurn.y, 2.0), floor(vTurn.y / 2.0))) * 0.5).a * 1.6;
            a = min(a, 1.0) * vColor.a; if (a < 0.01) discard;
            gl_FragColor = vec4(vColor.rgb * (1.0 + (0.5 - gl_PointCoord.y) * 0.5), a);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`
    });
    const points = new THREE.Points(g, this.material);
    points.frustumCulled = false;
    points.layers.set(LAYER_DETAIL);
    scene.add(points);
  }
  emit(x, y, z, vx, vy, vz, life, size, grow, r, g, b, a, gravity = 0, drag = 0) {
    const p = this.data[this.next];
    this.next = (this.next + 1) % this.max;
    Object.assign(p, { x, y, z, vx, vy, vz, life, total: life, size, grow, r, g, b, a, gravity, drag, angle: rand(6.28), spin: rand(-1, 1), cell: Math.floor(rand(4)) });
  }
  update(dt) {
    for (let i = 0; i < this.max; i++) {
      const p = this.data[i];
      if (p.life <= 0) { this.size.array[i] = 0; this.col.array[i * 4 + 3] = 0; continue; }
      p.life -= dt;
      const k = Math.exp(-p.drag * dt);
      p.vx *= k; p.vz *= k; p.vy = p.vy * k - p.gravity * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < 0.03) { p.y = 0.03; p.vy *= -0.3; }
      const t = Math.max(0, p.life / p.total);
      p.angle += p.spin * dt;
      this.pos.array.set([p.x, p.y, p.z], i * 3);
      this.col.array.set([p.r, p.g, p.b, p.a * Math.min(t, (1 - t) * 8 + 0.3)], i * 4);
      this.size.array[i] = p.size + p.grow * (1 - t);
      this.turn.array[i * 2] = p.angle; this.turn.array[i * 2 + 1] = p.cell;
    }
    this.pos.needsUpdate = this.col.needsUpdate = this.size.needsUpdate = this.turn.needsUpdate = true;
  }
}

class Chunks {
  constructor(scene, max, geometry, material) {
    this.items = Array.from({ length: max }, () => ({ life: 0, p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), w: new THREE.Vector3(), s: 1 }));
    this.mesh = new THREE.InstancedMesh(geometry, material, max);
    this.mesh.frustumCulled = false; this.mesh.layers.set(LAYER_DETAIL);
    this.next = 0; this.dummy = new THREE.Object3D();
    for (let i = 0; i < max; i++) this.mesh.setColorAt(i, new THREE.Color(1, 1, 1));
    scene.add(this.mesh);
  }
  spawn(x, y, z, vx, vy, vz, life, scale, color) {
    const i = this.next, c = this.items[i];
    this.next = (i + 1) % this.items.length;
    c.life = life; c.s = scale; c.p.set(x, y, z); c.v.set(vx, vy, vz);
    c.r.set(rand(6), rand(6), rand(6)); c.w.set(rand(-12, 12), rand(-12, 12), rand(-12, 12));
    if (color) { this.mesh.setColorAt(i, color); this.mesh.instanceColor.needsUpdate = true; }
  }
  update(dt) {
    const d = this.dummy;
    this.items.forEach((c, i) => {
      if (c.life > 0) {
        c.life -= dt; c.v.y -= 16 * dt; c.p.addScaledVector(c.v, dt);
        const floor = groundHeight(c.p.x, c.p.z) + 0.03;
        if (c.p.y < floor) { c.p.y = floor; c.v.multiplyScalar(0.55); c.v.y = Math.abs(c.v.y) * 0.6; c.w.multiplyScalar(0.6); }
        c.r.x += c.w.x * dt; c.r.y += c.w.y * dt; c.r.z += c.w.z * dt;
        d.position.copy(c.p); d.rotation.copy(c.r); d.scale.setScalar(c.s * Math.min(1, c.life));
      } else d.scale.setScalar(0);
      d.updateMatrix(); this.mesh.setMatrixAt(i, d.matrix);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export class Effects {
  constructor(scene) {
    this.scene = scene;
    const atlas = puffAtlas();
    this.glow = new Particles(scene, 800, true, atlas);
    this.smokes = new Particles(scene, 800, false, atlas);
    this.tracerMax = 48; this.tracers = [];
    const tg = new THREE.BufferGeometry();
    this.tracerPos = new THREE.BufferAttribute(new Float32Array(this.tracerMax * 6), 3).setUsage(THREE.DynamicDrawUsage);
    tg.setAttribute('position', this.tracerPos);
    const lines = new THREE.LineSegments(tg, new THREE.LineBasicMaterial({ color: new THREE.Color(4, 2.6, 1), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending }));
    lines.frustumCulled = false; lines.layers.set(LAYER_DETAIL);
    scene.add(lines);

    this.skidMax = 700; this.skidNext = 0;
    const sg = new THREE.BufferGeometry();
    this.skidPos = new THREE.BufferAttribute(new Float32Array(this.skidMax * 18), 3).setUsage(THREE.DynamicDrawUsage);
    sg.setAttribute('position', this.skidPos);
    const skids = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ color: 0x050505, transparent: true, opacity: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, side: THREE.DoubleSide }));
    skids.frustumCulled = false; skids.layers.set(LAYER_DETAIL);
    scene.add(skids);

    this.shells = new Chunks(scene, 40, new THREE.CylinderGeometry(0.012, 0.012, 0.05, 6), new THREE.MeshStandardMaterial({ color: 0xc89a3c, metalness: 0.9, roughness: 0.3 }));
    this.glassBits = new Chunks(scene, 180, new THREE.TetrahedronGeometry(0.06), new THREE.MeshStandardMaterial({ color: 0xbfe4ee, metalness: 0.7, roughness: 0.05, emissive: 0x223338 }));
    this.metalBits = new Chunks(scene, 120, new THREE.BoxGeometry(0.22, 0.02, 0.13), new THREE.MeshStandardMaterial({ metalness: 0.7, roughness: 0.35 }));
    this.thrown = [];

    this.decalMax = 80; this.decalNext = 0;
    this.decals = new THREE.InstancedMesh(new THREE.CircleGeometry(0.05, 8), new THREE.MeshBasicMaterial({ color: 0x080808, polygonOffset: true, polygonOffsetFactor: -4, side: THREE.DoubleSide }), this.decalMax);
    this.decals.count = 0; this.decals.frustumCulled = false; this.decals.layers.set(LAYER_DETAIL);
    scene.add(this.decals);

    this.lights = Array.from({ length: 3 }, () => {
      const l = new THREE.PointLight(0xffaa55, 0, 18, 1.8);
      scene.add(l);
      return { l, decay: 0 };
    });
    this.lightNext = 0;
    this.dummy = new THREE.Object3D();
  }
  setScale(h, fov) {
    const s = h / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2));
    this.glow.material.uniforms.uScale.value = this.smokes.material.uniforms.uScale.value = s;
  }
  flash(pos, intensity, decay, color = 0xffaa55) {
    const s = this.lights[this.lightNext];
    this.lightNext = (this.lightNext + 1) % this.lights.length;
    s.l.position.copy(pos); s.l.intensity = intensity; s.l.color.setHex(color); s.decay = decay;
  }
  muzzle(pos, dir) {
    for (let i = 0; i < 5; i++) {
      const d = i * 0.06;
      this.glow.emit(pos.x + dir.x * d, pos.y + dir.y * d, pos.z + dir.z * d, dir.x * 2, dir.y * 2, dir.z * 2, 0.06, 0.34 - i * 0.05, 0.1, 5, 2.6, 0.8, 1);
    }
    this.flash(pos, 14, 160);
    this.smokes.emit(pos.x, pos.y, pos.z, dir.x, 0.4, dir.z, 0.5, 0.1, 0.4, 0.6, 0.6, 0.6, 0.35, 0, 2);
  }
  tracer(a, b) {
    if (this.tracers.length >= this.tracerMax) this.tracers.shift();
    this.tracers.push({ a: a.clone(), dir: b.clone().sub(a), t: 0 });
  }
  sparks(p, n = 12, scale = 1) {
    for (let i = 0; i < n; i++) this.glow.emit(p.x, p.y, p.z, rand(-4, 4) * scale, rand(0, 5) * scale, rand(-4, 4) * scale, rand(0.15, 0.5), 0.07, 0, 6, 3, 0.8, 1, 12);
  }
  dust(p, r = 0.6, g = 0.56, b = 0.5) {
    for (let i = 0; i < 5; i++) this.smokes.emit(p.x, p.y, p.z, rand(-0.8, 0.8), rand(0.2, 1.3), rand(-0.8, 0.8), rand(0.3, 0.8), 0.2, 0.8, r, g, b, 0.6, 0, 2);
  }
  splash(x, y, z, vx, vz, amount) {
    for (let i = 0; i < 3; i++) this.smokes.emit(x + rand(-0.15, 0.15), y, z + rand(-0.15, 0.15), vx * 0.25 + rand(-1.2, 1.2), rand(1.2, 3.2) * amount, vz * 0.25 + rand(-1.2, 1.2), rand(0.25, 0.5), 0.18, 0.55, 0.72, 0.8, 0.88, 0.5, 11, 0.6);
    this.glow.emit(x, y, z, vx * 0.2 + rand(-1, 1), rand(1, 2.5), vz * 0.2 + rand(-1, 1), 0.3, 0.06, 0, 0.6, 0.75, 0.9, 0.8, 12);
  }
  exhaust(x, y, z, vx, vz) {
    for (let i = 0; i < 3; i++) this.glow.emit(x, y, z, vx + rand(-0.6, 0.6), rand(-0.3, 0.3), vz + rand(-0.6, 0.6), rand(0.05, 0.13), rand(0.2, 0.42), -0.1, 4, rand(1.2, 2.4), 0.5, 0.9);
    this.glow.emit(x, y, z, vx, 0, vz, 0.07, 0.2, 0, 0.7, 1.4, 5, 0.9);
  }
  debris(x, y, z, vx, vz, count, type, color) {
    const pool = type === 'glass' ? this.glassBits : this.metalBits;
    for (let i = 0; i < count; i++) pool.spawn(x + rand(-0.4, 0.4), y + rand(-0.2, 0.3), z + rand(-0.4, 0.4), vx * 0.5 + rand(-4, 4), rand(1, 5.5), vz * 0.5 + rand(-4, 4), rand(3, 7), rand(0.6, 1.5), color);
  }
  throwPart(source, vx, vz, wheel = false) {
    source.updateWorldMatrix(true, true);
    const copy = source.clone(true);
    source.matrixWorld.decompose(copy.position, copy.quaternion, copy.scale);
    copy.traverse(o => { if (o.isMesh) o.visible = true; });
    this.scene.add(copy);
    this.thrown.push({ o: copy, v: new THREE.Vector3(vx * 0.7 + rand(-4, 4), rand(4, 8), vz * 0.7 + rand(-4, 4)), w: new THREE.Vector3(rand(-7, 7), rand(-4, 4), rand(-7, 7)), life: 9, radius: wheel ? 0.36 : 0.08 });
    if (this.thrown.length > 14) this.scene.remove(this.thrown.shift().o);
  }
  decal(p, normal) {
    this.dummy.position.copy(p).addScaledVector(normal, 0.012);
    this.dummy.lookAt(p.x + normal.x, p.y + normal.y, p.z + normal.z);
    this.dummy.updateMatrix();
    this.decals.setMatrixAt(this.decalNext, this.dummy.matrix);
    this.decalNext = (this.decalNext + 1) % this.decalMax;
    this.decals.count = Math.min(this.decalMax, this.decals.count + 1);
    this.decals.instanceMatrix.needsUpdate = true;
  }
  shell(p, side) {
    this.shells.spawn(p.x, p.y, p.z, side.x * rand(1.5, 2.6), rand(1.5, 3), side.z * rand(1.5, 2.6), 2, 1);
  }
  smoke(x, y, z, shade = 0.5, size = 0.5, alpha = 0.35, up = 0.8) {
    this.smokes.emit(x + rand(-0.2, 0.2), y, z + rand(-0.2, 0.2), rand(-0.6, 0.6), up + rand(0.4), rand(-0.6, 0.6), rand(0.9, 2.2), size * 1.4, size * 3.5, shade, shade, shade, alpha * 0.8, 0, 0.8);
  }
  fire(x, y, z) {
    this.glow.emit(x + rand(-0.4, 0.4), y, z + rand(-0.4, 0.4), rand(-0.3, 0.3), rand(1, 2.4), rand(-0.3, 0.3), rand(0.25, 0.6), rand(0.4, 0.9), -0.3, 3.5, rand(0.9, 1.7), 0.25, 0.8);
    if (Math.random() < 0.25) this.glow.emit(x, y, z, rand(-1, 1), rand(2, 4), rand(-1, 1), rand(0.6, 1.4), 0.06, 0, 5, 2, 0.4, 1, -0.5, 0.6);
  }
  explosion(p) {
    const n = this.amount ?? 1;
    for (let i = 0; i < 46 * n; i++) this.glow.emit(p.x, p.y + 0.8, p.z, rand(-9, 9), rand(-1, 11), rand(-9, 9), rand(0.25, 0.9), rand(0.6, 1.7), 1.2, 3, rand(0.6, 1.5), 0.15, 0.6, 4, 3);
    for (let i = 0; i < 44 * n; i++) this.smokes.emit(p.x + rand(-1, 1), p.y + 1, p.z + rand(-1, 1), rand(-4, 4), rand(1, 6), rand(-4, 4), rand(1, 2.2), 1.2, 2.6 + n, 0.16, 0.14, 0.12, 0.55, -0.3, 1.4);
    for (let i = 0; i < 36 * n; i++) this.smokes.emit(p.x, p.y + 0.3, p.z, Math.cos(i / 36 * 6.28) * 14, 0.3, Math.sin(i / 36 * 6.28) * 14, 0.7, 0.6, 2, 0.6, 0.55, 0.48, 0.5, 0, 3.5);
    this.sparks(p, Math.round(40 * n), 2.5);
    this.flash({ x: p.x, y: p.y + 2.5, z: p.z }, 140, 170, 0xff8830);
  }
  skid(ax, az, bx, bz, width = 0.26) {
    const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz);
    if (l < 0.02 || l > 4) return;
    const nx = -dz / l * width / 2, nz = dx / l * width / 2;
    const ya = groundHeight(ax, az) + 0.022, yb = groundHeight(bx, bz) + 0.022;
    this.skidPos.array.set([ax + nx, ya, az + nz, ax - nx, ya, az - nz, bx + nx, yb, bz + nz, bx + nx, yb, bz + nz, ax - nx, ya, az - nz, bx - nx, yb, bz - nz], this.skidNext * 18);
    this.skidNext = (this.skidNext + 1) % this.skidMax;
    this.skidPos.needsUpdate = true;
  }
  update(dt) {
    this.glow.update(dt); this.smokes.update(dt);
    const arr = this.tracerPos.array;
    arr.fill(0);
    this.tracers = this.tracers.filter(t => (t.t += dt) < 0.09);
    this.tracers.forEach((t, i) => {
      const len = t.dir.length(), head = Math.min(1, t.t * 420 / len + 0.15), tail = Math.max(0, head - 9 / len);
      arr.set([t.a.x + t.dir.x * tail, t.a.y + t.dir.y * tail, t.a.z + t.dir.z * tail, t.a.x + t.dir.x * head, t.a.y + t.dir.y * head, t.a.z + t.dir.z * head], i * 6);
    });
    this.tracerPos.needsUpdate = true;
    this.shells.update(dt); this.glassBits.update(dt); this.metalBits.update(dt);
    this.thrown = this.thrown.filter(t => {
      t.life -= dt;
      if (t.life <= 0) { this.scene.remove(t.o); return false; }
      t.v.y -= 17 * dt; t.o.position.addScaledVector(t.v, dt);
      const floor = groundHeight(t.o.position.x, t.o.position.z) + t.radius;
      if (t.o.position.y < floor) {
        if (t.v.y < -3) this.sparks(t.o.position, 4);
        t.o.position.y = floor; t.v.multiplyScalar(0.7); t.v.y = Math.abs(t.v.y) * 0.4; t.w.multiplyScalar(0.65);
      }
      t.o.rotateX(t.w.x * dt); t.o.rotateY(t.w.y * dt); t.o.rotateZ(t.w.z * dt);
      if (t.life < 1) t.o.scale.setScalar(t.life);
      return true;
    });
    for (const s of this.lights) s.l.intensity = Math.max(0, s.l.intensity - s.decay * dt);
  }
}
