import { BOUNDS, ROADS, ROAD_W, CURB, EDGE, roadCoord } from '../config.js';
import { clamp } from '../core/utils.js';

export class Colliders {
  constructor() { this.boxes = []; this.circles = []; this.cells = new Map(); }
  addBox(minX, minZ, maxX, maxZ, height) { return this.insert({ minX, minZ, maxX, maxZ, height }, this.boxes); }
  addCircle(x, z, r, height) { return this.insert({ x, z, r, height, minX: x - r, maxX: x + r, minZ: z - r, maxZ: z + r }, this.circles); }
  insert(s, list) {
    list.push(s);
    for (let i = Math.floor(s.minX / 20); i <= Math.floor(s.maxX / 20); i++)
      for (let j = Math.floor(s.minZ / 20); j <= Math.floor(s.maxZ / 20); j++) {
        const k = i * 1000 + j;
        if (!this.cells.has(k)) this.cells.set(k, []);
        this.cells.get(k).push(s);
      }
    return s;
  }
  resolve(x, z, r) {
    let nx = 0, nz = 0, hit = false;
    for (let i = Math.floor((x - r) / 20); i <= Math.floor((x + r) / 20); i++)
      for (let j = Math.floor((z - r) / 20); j <= Math.floor((z + r) / 20); j++) {
        const list = this.cells.get(i * 1000 + j);
        if (!list) continue;
        for (const s of list) {
          if (s.gone) continue;
          let px, pz, rad = r;
          if (s.r !== undefined) { px = s.x; pz = s.z; rad = r + s.r; }
          else { px = clamp(x, s.minX, s.maxX); pz = clamp(z, s.minZ, s.maxZ); }
          let dx = x - px, dz = z - pz, d = Math.hypot(dx, dz);
          if (d >= rad) continue;
          if (d < 1e-4) {
            const opts = [[x - s.minX + r, -1, 0], [s.maxX - x + r, 1, 0], [z - s.minZ + r, 0, -1], [s.maxZ - z + r, 0, 1]].sort((a, b) => a[0] - b[0])[0];
            x += opts[1] * opts[0]; z += opts[2] * opts[0]; nx = opts[1]; nz = opts[2];
          } else {
            dx /= d; dz /= d; x += dx * (rad - d); z += dz * (rad - d); nx = dx; nz = dz;
          }
          hit = true;
        }
      }
    if (x < BOUNDS.minX + r) { x = BOUNDS.minX + r; nx = 1; nz = 0; hit = true; }
    if (x > BOUNDS.maxX - r) { x = BOUNDS.maxX - r; nx = -1; nz = 0; hit = true; }
    if (z < BOUNDS.minZ + r) { z = BOUNDS.minZ + r; nx = 0; nz = 1; hit = true; }
    if (z > BOUNDS.maxZ - r) { z = BOUNDS.maxZ - r; nx = 0; nz = -1; hit = true; }
    return { x, z, nx, nz, hit };
  }
  rayDistance(o, d, max) {
    let best = max;
    for (const b of this.boxes) {
      let t0 = 0, t1 = best;
      let miss = false;
      for (const [p, v, lo, hi] of [[o.x, d.x, b.minX, b.maxX], [o.y, d.y, 0, b.height], [o.z, d.z, b.minZ, b.maxZ]]) {
        if (Math.abs(v) < 1e-8) { if (p < lo || p > hi) { miss = true; break; } continue; }
        let a = (lo - p) / v, c = (hi - p) / v;
        if (a > c) [a, c] = [c, a];
        if (a > t0) t0 = a;
        if (c < t1) t1 = c;
        if (t0 > t1) { miss = true; break; }
      }
      if (!miss && t0 < best) best = t0;
    }
    if (d.y < -1e-5) { const t = -o.y / d.y; if (t > 0 && t < best) best = t; }
    return best;
  }
  clear(ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
    if (len < 0.5) return true;
    return this.rayDistance({ x: ax, y: 1.3, z: az }, { x: dx / len, y: 0, z: dz / len }, len) >= len - 0.1;
  }
}

export const RAMPS = [
  { x: EDGE + 16, z: -110, heading: 0, length: 9, width: 6, height: 1.7 },
  { x: EDGE + 16, z: 70, heading: Math.PI, length: 9, width: 6, height: 1.7 },
  { x: EDGE + 16, z: 150, heading: 0, length: 7, width: 6, height: 1.1 }
];
export const BUMPS = [
  { x: roadCoord(1), z: -80, alongX: false }, { x: roadCoord(3), z: 80, alongX: false },
  { x: -80, z: roadCoord(2), alongX: true }, { x: 80, z: roadCoord(4), alongX: true }
];
const BUMP_HALF = 0.75, BUMP_HEIGHT = 0.11;

// Upward speed a ramp gives to a point moving at (vx, vz) across it, or 0 off the ramps.
export function rampClimb(x, z, vx, vz) {
  for (const r of RAMPS) {
    const s = Math.sin(r.heading), c = Math.cos(r.heading), dx = x - r.x, dz = z - r.z;
    const along = dx * s + dz * c, side = dx * c - dz * s;
    if (Math.abs(side) <= r.width / 2 && Math.abs(along) <= r.length / 2) return (vx * s + vz * c) * r.height / r.length;
  }
  return 0;
}
export function groundHeight(x, z) {
  return Math.max(baseHeight(x, z), raised(x, z));
}
function raised(x, z) {
  for (const r of RAMPS) {
    const s = Math.sin(r.heading), c = Math.cos(r.heading), dx = x - r.x, dz = z - r.z;
    const along = dx * s + dz * c, side = dx * c - dz * s;
    if (Math.abs(side) <= r.width / 2 && along >= -r.length / 2 && along <= r.length / 2) return (along / r.length + 0.5) * r.height;
  }
  for (const b of BUMPS) {
    const along = b.alongX ? x - b.x : z - b.z, side = b.alongX ? z - b.z : x - b.x;
    if (Math.abs(along) < BUMP_HALF && Math.abs(side) < ROAD_W / 2) return BUMP_HEIGHT * Math.cos(along / BUMP_HALF * Math.PI / 2);
  }
  return 0;
}
function baseHeight(x, z) {
  if (Math.abs(z) > EDGE) return 0;
  if (x > EDGE) return x < EDGE + 9 ? CURB : 0;
  if (x < -EDGE) return 0;
  for (let i = 0; i < ROADS; i++) {
    const c = roadCoord(i);
    if (Math.abs(x - c) <= ROAD_W / 2 || Math.abs(z - c) <= ROAD_W / 2) return 0;
  }
  return CURB;
}
