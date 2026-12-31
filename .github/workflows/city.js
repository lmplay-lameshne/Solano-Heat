import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ROADS, ROAD_W, CURB, EDGE, SPACING, SEA_X, LAYER_DETAIL, LANES, roadCoord } from '../config.js';
import { RAMPS, BUMPS } from '../systems/collision.js';
import { seeded } from '../core/utils.js';
import { asphalt, paving, sand, facade, storefronts, neonSign, leaf, puddleMask } from './textures.js';
import { BuildingKit } from './buildingKit.js';
import { makeWet, wet } from './reflections.js';

const Q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), ONE = new THREE.Vector3(1, 1, 1);
const place = (x, y, z, ry = 0, s = ONE) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), Q.setFromAxisAngle(UP, ry), s);

function quad(x0, z0, x1, z1, y, tile = 4) {
  const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2).translate((x0 + x1) / 2, y, (z0 + z1) / 2);
  const p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / tile, -p.getZ(i) / tile);
  return g;
}
function walls(w, h, d, x, y, z, tileW, tileH, offset = 0) {
  const parts = [];
  for (const [len, ry, ox, oz] of [[w, 0, 0, d / 2], [w, Math.PI, 0, -d / 2], [d, Math.PI / 2, w / 2, 0], [d, -Math.PI / 2, -w / 2, 0]]) {
    const g = new THREE.PlaneGeometry(len, h), uv = g.attributes.uv;
    const reps = Math.max(1, Math.round(len / tileW));
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * reps + offset, uv.getY(i) * (tileH ? h / tileH : 1));
    g.rotateY(ry).translate(x + ox, y + h / 2, z + oz);
    parts.push(g);
  }
  return parts;
}
const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z);

export class City {
  constructor(scene, colliders, assets, destructibles) {
    this.scene = scene; this.colliders = colliders; this.assets = assets; this.destructibles = destructibles;
    this.breakable = [];
    this.nightMaterials = [];
    this.reflectionHidden = [];
    this.time = 0; this.phaseKey = '';
    this.rnd = seeded(2024);
    this.buildGround();
    this.buildBlocks();
    this.buildProps();
    this.buildCoast();
    this.buildRamps();
    this.buildStreetClutter();
    this.buildBridge();
    this.buildBackdrop();
    for (const [kind, matrix, radius, collider] of this.breakable) destructibles.add(kind, matrix, radius, collider);
    this.batch();
  }
  // The blocks are small and share materials, so one draw per material beats culling them one by one.
  batch() {
    const groups = new Map();
    for (const m of this.scene.children) {
      if (!m.isMesh || m.isInstancedMesh || m.matrixAutoUpdate || m.material.transparent || this.reflectionHidden.includes(m)) continue;
      m.geometry.computeBoundingSphere();
      const at = m.geometry.boundingSphere.center;
      const key = `${m.material.uuid}|${m.castShadow}|${m.receiveShadow}|${m.layers.mask}|${Math.floor(at.x / 200)}|${Math.floor(at.z / 200)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(m);
    }
    for (const list of groups.values()) {
      if (list.length < 2) continue;
      const merged = mergeGeometries(list.map(m => m.geometry));
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, list[0].material);
      mesh.castShadow = list[0].castShadow; mesh.receiveShadow = list[0].receiveShadow;
      mesh.layers.mask = list[0].layers.mask;
      mesh.matrixAutoUpdate = false;
      for (const m of list) { this.scene.remove(m); m.geometry.dispose(); }
      this.scene.add(mesh);
    }
  }
  // Phones skip props too far away to notice; small ones drop out sooner than tall ones.
  cull(x, z, lite) {
    this.props ??= this.scene.children.filter(o => o.isInstancedMesh && o.boundingSphere && Math.abs(o.boundingSphere.center.x) < EDGE + 12 && Math.abs(o.boundingSphere.center.z) < EDGE + 12)
      .map(mesh => {
        mesh.geometry.computeBoundingBox();
        return { mesh, range: mesh.geometry.boundingBox.max.y > 3.5 ? 150 : 60 };
      });
    for (const { mesh, range } of this.props) {
      const s = mesh.boundingSphere;
      mesh.visible = Math.hypot(s.center.x - x, s.center.z - z) - s.radius < range * (lite ? 1 : 1.9);
    }
  }
  add(geometries, material, { cast = false, receive = true, detail = false } = {}) {
    const merged = mergeGeometries(geometries);
    for (const g of geometries) g.dispose();
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = cast; mesh.receiveShadow = receive;
    mesh.matrixAutoUpdate = false;
    if (detail) mesh.layers.set(LAYER_DETAIL);
    this.scene.add(mesh);
    return mesh;
  }
  instances(geometry, material, matrices, { cast = false, detail = false } = {}) {
    const chunks = new Map();
    matrices.forEach(m => {
      const k = `${Math.floor(m.elements[12] / 110)}|${Math.floor(m.elements[14] / 110)}`;
      if (!chunks.has(k)) chunks.set(k, []);
      chunks.get(k).push(m);
    });
    return [...chunks.values()].map(list => {
      const mesh = new THREE.InstancedMesh(geometry, material, list.length);
      list.forEach((m, i) => { mesh.setMatrixAt(i, m); (m.refs ??= []).push({ mesh, index: i }); });
      mesh.computeBoundingSphere();
      mesh.castShadow = cast; mesh.receiveShadow = true;
      if (detail) mesh.layers.set(LAYER_DETAIL);
      this.scene.add(mesh);
      return mesh;
    });
  }
  buildGround() {
    const tex = asphalt();
    const mask = puddleMask(Array.from({ length: ROADS }, (_, i) => roadCoord(i)), ROAD_W, LANES);
    wet.uPuddle.value = mask.texture; wet.uDetail.value = mask.detail;
    this.puddleSample = mask.sample;
    const road = makeWet(new THREE.MeshStandardMaterial({ map: tex.map, normalMap: tex.normalMap, roughness: 0.72, metalness: 0.05 }), 1);
    this.reflectionHidden.push(this.add([quad(-EDGE - 8, -EDGE - 8, EDGE, EDGE + 8, -0.005, 7)], road));
    const white = [], yellow = [], h = ROAD_W / 2;
    for (let i = 0; i < ROADS; i++) {
      const c = roadCoord(i);
      for (let j = 0; j < ROADS - 1; j++) {
        const a = roadCoord(j) + h, b = roadCoord(j + 1) - h;
        for (const [list, off, w, dashed] of [[yellow, -0.16, 0.13, false], [yellow, 0.16, 0.13, false], [white, -4, 0.14, true], [white, 4, 0.14, true], [white, -7.5, 0.14, false], [white, 7.5, 0.14, false]]) {
          for (let s = a + 4.6; s < b - 4.6; s += dashed ? 6 : 1000) {
            const e = dashed ? Math.min(s + 3, b - 4.6) : b - 4.6;
            list.push(quad(c + off - w / 2, s, c + off + w / 2, e, 0.008), quad(s, c + off - w / 2, e, c + off + w / 2, 0.008));
          }
        }
        for (let k = -6.6; k <= 6.6; k += 1.35) for (const at of [a + 0.6, b - 3.2]) {
          white.push(quad(c + k - 0.35, at, c + k + 0.35, at + 2.6, 0.008), quad(at, c + k - 0.35, at + 2.6, c + k + 0.35, 0.008));
        }
        white.push(quad(c - 7.5, b - 4.1, c, b - 3.7, 0.008), quad(c, a + 3.7, c + 7.5, a + 4.1, 0.008));
        white.push(quad(b - 4.1, c, b - 3.7, c + 7.5, 0.008), quad(a + 3.7, c - 7.5, a + 4.1, c, 0.008));
      }
    }
    for (const [list, color] of [[white, 0xc9c9c2], [yellow, 0xd9a520]]) {
      const m = makeWet(new THREE.MeshStandardMaterial({ color, roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -2 }), 0.55);
      this.reflectionHidden.push(this.add(list, m, { detail: true }));
    }
    const pave = paving();
    this.paveMat = makeWet(new THREE.MeshStandardMaterial({ map: pave.map, normalMap: pave.normalMap, roughness: 0.8 }), 0.4);
    this.curbMat = new THREE.MeshStandardMaterial({ color: 0x9b978f, roughness: 0.75 });
  }
  buildBlocks() {
    const rnd = this.rnd, h = ROAD_W / 2;
    const styles = Array.from({ length: 5 }, (_, i) => {
      const t = facade(i, this.assets.brick);
      const m = new THREE.MeshStandardMaterial({ ...t, roughness: 1, metalness: 1, emissive: 0xffffff, emissiveIntensity: 0 });
      this.nightMaterials.push([m, 0.02, 0.85]);
      return m;
    });
    const shop = new THREE.MeshStandardMaterial({ ...storefronts(), roughness: 1, metalness: 1, emissive: 0xffffff, emissiveIntensity: 0.2 });
    this.nightMaterials.push([shop, 0.15, 0.7]);
    const roof = new THREE.MeshStandardMaterial({ color: 0x55524e, roughness: 0.9 });
    const trim = new THREE.MeshStandardMaterial({ color: 0xcfc6b6, roughness: 0.7 });
    const grass = new THREE.MeshStandardMaterial({ color: 0x4f6b2f, roughness: 0.95 });
    const signs = [['HOTEL AZUL', '#ff3d8b', true], ['NEON TIDE', '#25e6ff', false], ['BAR LUNA', '#ffb020', false], ['CINEMA', '#ff4040', true],
      ['TACOS 24H', '#7dff4a', false], ['ARCADE', '#c06bff', true], ['SOLANO BANK', '#4aa8ff', false], ['SURF CO', '#ff7a2a', false]]
      .map(([label, color, vertical]) => {
        const m = new THREE.MeshBasicMaterial({ map: neonSign(label, color, vertical), toneMapped: true });
        this.nightMaterials.push([m, 1.1, 3.2, true]);
        return { m, vertical, list: [] };
      });
    this.parks = [];
    this.kit = new BuildingKit(this);
    this.roofBoxes = [];
    let signIndex = 0;
    for (let bx = 0; bx < ROADS - 1; bx++) for (let bz = 0; bz < ROADS - 1; bz++) {
      const x0 = roadCoord(bx) + h, x1 = roadCoord(bx + 1) - h, z0 = roadCoord(bz) + h, z1 = roadCoord(bz + 1) - h;
      const slab = new THREE.BoxGeometry(x1 - x0, CURB, z1 - z0).translate((x0 + x1) / 2, CURB / 2 - 0.004, (z0 + z1) / 2);
      this.add([slab], this.curbMat);
      this.add([quad(x0 + 0.25, z0 + 0.25, x1 - 0.25, z1 - 0.25, CURB, 3)], this.paveMat);
      const park = (bx === 1 && bz === 3) || (bx === 3 && bz === 1);
      if (park) {
        this.add([quad(x0 + 7, z0 + 7, x1 - 7, z1 - 7, CURB + 0.02, 3)], grass);
        this.parks.push({ x: (x0 + x1) / 2, z: (z0 + z1) / 2 });
        continue;
      }
      const lot = 5.5, mid = (x0 + x1) / 2, midz = (z0 + z1) / 2;
      const inner = [x0 + lot, z0 + lot, x1 - lot, z1 - lot];
      const layout = Math.floor(rnd() * 3);
      const parcels = layout === 0 ? [inner]
        : layout === 1 ? [[inner[0], inner[1], mid - 1.5, inner[3]], [mid + 1.5, inner[1], inner[2], inner[3]]]
          : [[inner[0], inner[1], mid - 1.5, midz - 1.5], [mid + 1.5, inner[1], inner[2], midz - 1.5], [inner[0], midz + 1.5, mid - 1.5, inner[3]], [mid + 1.5, midz + 1.5, inner[2], inner[3]]];
      const byStyle = new Map(), shops = [], roofs = [], trims = [];
      const downtown = 1 - Math.min(1, Math.hypot(bx - (ROADS - 2) / 2, bz - (ROADS - 2) / 2) / 4);
      for (const [ax, az, cx, cz] of parcels) {
        const w = cx - ax, d = cz - az, px = (ax + cx) / 2, pz = (az + cz) / 2;
        const style = Math.floor(rnd() * 5);
        const tall = bx < ROADS - 2 ? 12 + rnd() * 20 + downtown * downtown * 55 * rnd() : 9 + rnd() * 12;
        const floors = Math.max(2, Math.round(tall / 3.5));
        const height = floors * 3.5;
        const list = byStyle.get(style) ?? byStyle.set(style, []).get(style);
        list.push(...walls(w, height, d, px, CURB + 4.2, pz, 12, 14, Math.floor(rnd() * 4) / 4));
        shops.push(...walls(w, 4.2, d, px, CURB, pz, 16, 0, Math.floor(rnd() * 4) / 4));
        const top = CURB + 4.2 + height;
        roofs.push(quad(ax, az, cx, cz, top));
        trims.push(box(w + 0.5, 0.35, d + 0.5, px, CURB + 4.05, pz));
        for (const [tw, td, ox, oz] of [[w + 0.4, 0.4, 0, d / 2], [w + 0.4, 0.4, 0, -d / 2], [0.4, d, w / 2, 0], [0.4, d, -w / 2, 0]])
          trims.push(box(tw, 0.9, td, px + ox, top - 0.1, pz + oz));
        for (let k = 0; k < 3; k++) this.roofBoxes.push(place(px + (rnd() - 0.5) * (w - 4), top, pz + (rnd() - 0.5) * (d - 4), rnd() * 3));
        this.colliders.addBox(ax, az, cx, cz, top);
        this.kit.decorate({ px, pz, w, d, height, top, style, rnd }, trims);
        if (rnd() < 0.75) {
          const sign = signs[signIndex++ % signs.length];
          const side = Math.floor(rnd() * 4);
          const [nx, nz] = [[0, 1], [0, -1], [1, 0], [-1, 0]][side];
          const along = (rnd() - 0.5) * ((nx ? d : w) - 7);
          const sw = sign.vertical ? 1.6 : 6, sh = sign.vertical ? 6.4 : 1.5;
          sign.list.push(new THREE.PlaneGeometry(sw, sh).rotateY(Math.atan2(nx, nz))
            .translate(px + nx * (w / 2 + 0.3) + (nz ? along : 0), CURB + 4.4 + sh / 2, pz + nz * (d / 2 + 0.3) + (nx ? along : 0)));
        }
      }
      for (const [style, list] of byStyle) this.add(list, styles[style], { cast: true });
      this.add(shops, shop);
      this.add(roofs, roof);
      this.add(trims, trim, { cast: true });
    }
    this.kit.build();
    for (const s of signs) if (s.list.length) this.add(s.list, s.m, { receive: false });
    this.instances(box(1.8, 1.1, 1.4, 0, 0, 0), new THREE.MeshStandardMaterial({ color: 0x8f969b, roughness: 0.45, metalness: 0.7 }), this.roofBoxes, { detail: true });
  }
  buildProps() {
    const h = ROAD_W / 2, metal = new THREE.MeshStandardMaterial({ color: 0x3a3f45, roughness: 0.4, metalness: 0.85 });
    const lamps = [], palms = [], hydrants = [], bins = [], benches = [], poles = [], heads = [];
    this.lightHeads = [];
    const rnd = this.rnd;
    for (let bx = 0; bx < ROADS - 1; bx++) for (let bz = 0; bz < ROADS - 1; bz++) {
      const x0 = roadCoord(bx) + h, x1 = roadCoord(bx + 1) - h, z0 = roadCoord(bz) + h, z1 = roadCoord(bz + 1) - h;
      for (let s = 10; s < x1 - x0 - 6; s += 22) {
        for (const [x, z, ry] of [[x0 + s, z0 + 0.7, Math.PI], [x0 + s, z1 - 0.7, 0], [x0 + 0.7, z0 + s, -Math.PI / 2], [x1 - 0.7, z0 + s, Math.PI / 2]]) {
          lamps.push(place(x, CURB, z, ry));
          this.breakable.push(['lamp', lamps.at(-1), 0.16, this.colliders.addCircle(x, z, 0.16, 6)]);
        }
        const t = s + 11;
        if (t < x1 - x0 - 6) for (const [x, z] of [[x0 + t, z0 + 1.3], [x0 + t, z1 - 1.3], [x0 + 1.3, z0 + t], [x1 - 1.3, z0 + t]]) {
          if (rnd() < 0.6) { palms.push(place(x, CURB, z, rnd() * 6.28, new THREE.Vector3(1, 0.85 + rnd() * 0.4, 1))); this.breakable.push(['palm', palms.at(-1), 0.3, this.colliders.addCircle(x, z, 0.3, 8)]); }
        }
      }
      for (let k = 0; k < 2; k++) {
        const hx = x0 + 8 + rnd() * 45, bzz = x0 + 8 + rnd() * 45;
        hydrants.push(place(hx, CURB, z0 + 1));
        bins.push(place(bzz, CURB, z1 - 1.8));
        this.breakable.push(['hydrant', hydrants.at(-1), 0.22, this.colliders.addCircle(hx, z0 + 1, 0.22, 0.8)]);
        this.breakable.push(['bin', bins.at(-1), 0.35, this.colliders.addCircle(bzz, z1 - 1.8, 0.35, 1.1)]);
      }
    }
    for (const p of this.parks) {
      for (let i = 0; i < 26; i++) {
        const x = p.x + (rnd() - 0.5) * 44, z = p.z + (rnd() - 0.5) * 44;
        palms.push(place(x, CURB, z, rnd() * 6, new THREE.Vector3(1, 0.7 + rnd() * 0.7, 1)));
        this.breakable.push(['palm', palms.at(-1), 0.3, this.colliders.addCircle(x, z, 0.3, 8)]);
      }
      for (let i = -2; i <= 2; i++) { benches.push(place(p.x + i * 7, CURB, p.z)); this.breakable.push(['bench', benches.at(-1), 1, null]); }
    }
    for (let z = -EDGE + 10; z < EDGE - 8; z += 11) {
      palms.push(place(EDGE + 6.5, CURB, z, rnd() * 6, new THREE.Vector3(1, 0.9 + rnd() * 0.45, 1)));
      this.breakable.push(['palm', palms.at(-1), 0.3, this.colliders.addCircle(EDGE + 6.5, z, 0.3, 8)]);
      if (Math.floor(z / 11) % 3 === 0) { benches.push(place(EDGE + 3.5, CURB, z + 5, -Math.PI / 2)); this.breakable.push(['bench', benches.at(-1), 1, null]); }
    }

    const pole = new THREE.CylinderGeometry(0.08, 0.13, 6.4, 8).translate(0, 3.2, 0);
    const arm = new THREE.BoxGeometry(0.1, 0.1, 1.6).translate(0, 6.35, -0.75);
    const hood = new THREE.BoxGeometry(0.42, 0.16, 0.75).translate(0, 6.32, -1.6);
    this.instances(mergeGeometries([pole, arm, hood]), metal, lamps, { cast: true });
    const bulb = new THREE.MeshStandardMaterial({ color: 0xfff1d0, emissive: 0xffd28a, emissiveIntensity: 0 });
    this.nightMaterials.push([bulb, 0, 6]);
    this.instances(new THREE.BoxGeometry(0.34, 0.06, 0.55).translate(0, 6.22, -1.6), bulb, lamps);
    const glowTex = this.radialTexture();
    const pool = new THREE.MeshBasicMaterial({ map: glowTex, color: 0xffb765, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    this.poolMaterial = pool;
    this.reflectionHidden.push(...this.instances(new THREE.PlaneGeometry(9, 9).rotateX(-Math.PI / 2).translate(0, 0.05, -2.4), pool, lamps, { detail: true }));

    const trunk = [];
    for (let i = 0; i < 9; i++) {
      const y = i * 0.82;
      trunk.push(new THREE.CylinderGeometry(0.2 - i * 0.009, 0.25 - i * 0.009, 0.86, 7, 1, true).translate(Math.pow(i / 9, 2) * 0.55, y + 0.43, 0));
    }
    this.instances(mergeGeometries(trunk), new THREE.MeshStandardMaterial({ color: 0x8a6d4f, roughness: 0.95 }), palms, { cast: true });
    const fronds = [];
    for (let i = 0; i < 11; i++) {
      const g = new THREE.PlaneGeometry(1.3, 3.9, 2, 7).translate(0, 1.95, 0);
      const p = g.attributes.position;
      for (let k = 0; k < p.count; k++) {
        const t = p.getY(k) / 3.9, x = p.getX(k);
        p.setXYZ(k, x, Math.sin(t * 2.6) * 1.1 - t * t * (1.2 + (i % 3) * 0.5) - Math.abs(x) * 0.35, t * 3.5);
      }
      g.rotateY(i / 11 * Math.PI * 2 + (i % 2) * 0.2).translate(0.55, 7.35 + (i % 3) * 0.12, 0);
      g.computeVertexNormals();
      fronds.push(g);
    }
    const leafMat = new THREE.MeshStandardMaterial({ map: leaf(), alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.75 });
    this.instances(mergeGeometries(fronds), leafMat, palms, { cast: true });

    const hydrant = mergeGeometries([new THREE.CylinderGeometry(0.16, 0.19, 0.6, 10).translate(0, 0.3, 0), new THREE.SphereGeometry(0.17, 10, 6).translate(0, 0.62, 0), new THREE.CylinderGeometry(0.08, 0.08, 0.48, 8).rotateZ(Math.PI / 2).translate(0, 0.4, 0)]);
    this.instances(hydrant, new THREE.MeshStandardMaterial({ color: 0xb8231a, roughness: 0.4, metalness: 0.4 }), hydrants, { detail: true });
    this.instances(new THREE.CylinderGeometry(0.32, 0.27, 1, 12).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0x24483a, roughness: 0.5, metalness: 0.5 }), bins, { detail: true });
    const bench = mergeGeometries([box(2, 0.08, 0.55, 0, 0.42, 0), box(2, 0.5, 0.07, 0, 0.6, 0.28), box(0.1, 0.42, 0.5, -0.85, 0, 0), box(0.1, 0.42, 0.5, 0.85, 0, 0)]);
    this.instances(bench, new THREE.MeshStandardMaterial({ color: 0x7b4f2c, roughness: 0.65 }), benches, { detail: true });

    this.lampsGroup = [[], [], []];
    const lampDefs = [[], []];
    for (let i = 0; i < ROADS; i++) for (let j = 0; j < ROADS; j++) {
      const cx = roadCoord(i), cz = roadCoord(j);
      for (const [dx, dz, axis] of [[0, 1, 0], [0, -1, 0], [1, 0, 1], [-1, 0, 1]]) {
        const rx = -dz, rz = dx;
        const x = cx + dx * 8.7 + rx * 8.7, z = cz + dz * 8.7 + rz * 8.7;
        if (Math.abs(x) > EDGE || Math.abs(z) > EDGE) continue;
        const face = Math.atan2(-dx, -dz);
        poles.push(place(x, CURB, z, face));
        const collider = this.colliders.addCircle(x, z, 0.18, 6);
        heads.push(place(x, CURB, z, face));
        this.breakable.push(['signal', poles.at(-1), 0.18, collider]);
        lampDefs[axis].push({ x, z, face, parity: (i + j) % 2 });
      }
    }
    this.instances(mergeGeometries([new THREE.CylinderGeometry(0.11, 0.14, 5.4, 8).translate(0, 2.7, 0)]), metal, poles, { cast: true });
    this.instances(box(0.42, 1.3, 0.34, 0, 4.4, 0), new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.5 }), heads);
    const bulbGeo = new THREE.SphereGeometry(0.13, 8, 5);
    this.signal = [];
    for (const axis of [0, 1]) for (const parity of [0, 1]) {
      const list = lampDefs[axis].filter(l => l.parity === parity);
      const meshes = [0, 1, 2].map(k => {
        const mat = new THREE.MeshBasicMaterial({ color: 0x222222 });
        const mesh = new THREE.InstancedMesh(bulbGeo, mat, list.length);
        list.forEach((l, i) => mesh.setMatrixAt(i, place(l.x + Math.sin(l.face) * 0.19, CURB + 5.45 - k * 0.4, l.z + Math.cos(l.face) * 0.19)));
        mesh.computeBoundingSphere();
        this.scene.add(mesh);
        return mesh;
      });
      this.signal.push({ axis, parity, meshes });
    }
  }
  radialTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }
  lightState(parity, axis) {
    const t = (this.time + parity * 10) % 20;
    const local = axis === 0 ? t : (t + 10) % 20;
    return local < 7.5 ? 2 : local < 9.5 ? 1 : 0;
  }
  buildCoast() {
    this.add([new THREE.BoxGeometry(9, CURB, EDGE * 2 + 16).translate(EDGE + 4.5, CURB / 2 - 0.004, 0)], this.curbMat);
    this.add([quad(EDGE + 0.25, -EDGE - 8, EDGE + 9, EDGE + 8, CURB, 3)], this.paveMat);
    const s = sand();
    this.add([quad(EDGE + 9, -600, SEA_X + 4, 600, -0.02, 6)], new THREE.MeshStandardMaterial({ ...s, roughness: 0.95 }));
    this.water = this.assets.water;
    this.water.repeat.set(40, 80);
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(800, 1600).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x0d4a5c, roughness: 0.12, metalness: 0.6, normalMap: this.water, normalScale: new THREE.Vector2(0.55, 0.55) }));
    sea.position.set(SEA_X + 400, 0.02, 0);
    this.scene.add(sea);
  }
  buildStreetClutter() {
    const rnd = seeded(77), h = ROAD_W / 2;
    const lists = { crate: [], cone: [], table: [], mailbox: [], sign: [] };
    const put = (kind, x, y, z, radius, ry = rnd() * 6.28) => {
      lists[kind].push(place(x, y, z, ry));
      this.breakable.push([kind, lists[kind].at(-1), radius, null]);
    };
    for (let bx = 0; bx < ROADS - 1; bx++) for (let bz = 0; bz < ROADS - 1; bz++) {
      const x0 = roadCoord(bx) + h, x1 = roadCoord(bx + 1) - h, z0 = roadCoord(bz) + h, z1 = roadCoord(bz + 1) - h;
      const span = x1 - x0 - 24;
      let x = x0 + 12 + rnd() * span;
      for (let i = 0; i < 4; i++) put('crate', x + (i % 3) * 0.75, CURB + (i === 3 ? 0.7 : 0), z0 + 3.2, 0.4, rnd() * 0.3);
      x = x0 + 12 + rnd() * span;
      for (let i = 0; i < 3; i++) put('table', x + i * 2.6, CURB, z1 - 3.4, 0.5);
      for (let i = 0; i < 4; i++) put('cone', x0 - 0.9, 0, z0 + 14 + i * 2.4 + bx * 3, 0.2);
      put('mailbox', x1 - 2.4, CURB, z0 + 10 + rnd() * span, 0.35, Math.PI / 2);
      put('sign', x0 + 2, CURB, z0 + 2, 0.1, 0);
      put('sign', x1 - 2, CURB, z1 - 2, 0.1, Math.PI);
    }
    const mat = (color, roughness = 0.6, metalness = 0.1) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
    const slats = [box(0.68, 0.68, 0.68, 0, 0, 0)];
    for (const y of [0.04, 0.58]) slats.push(box(0.74, 0.07, 0.74, 0, y, 0));
    this.instances(mergeGeometries(slats), mat(0xa9783f, 0.85), lists.crate, { cast: true, detail: true });
    this.instances(mergeGeometries([box(0.42, 0.05, 0.42, 0, 0, 0), new THREE.ConeGeometry(0.16, 0.62, 10).translate(0, 0.35, 0)]), mat(0xff6a1a), lists.cone, { detail: true });
    this.instances(mergeGeometries([new THREE.CylinderGeometry(0.45, 0.45, 0.05, 12).translate(0, 0.75, 0), new THREE.CylinderGeometry(0.04, 0.04, 2.2, 6).translate(0, 1.1, 0), new THREE.CylinderGeometry(0.25, 0.28, 0.05, 10).translate(0, 0.03, 0)]), mat(0xd9dde0, 0.35, 0.6), lists.table, { detail: true });
    this.instances(new THREE.ConeGeometry(1.15, 0.5, 8).translate(0, 2.3, 0), mat(0xc8463a, 0.8), lists.table, { cast: true });
    this.instances(mergeGeometries([box(0.55, 0.85, 0.45, 0, 0.25, 0), box(0.1, 0.25, 0.1, -0.18, 0, 0), box(0.1, 0.25, 0.1, 0.18, 0, 0)]), mat(0x2456b8, 0.4, 0.4), lists.mailbox, { detail: true });
    this.instances(mergeGeometries([new THREE.CylinderGeometry(0.035, 0.035, 2.4, 6).translate(0, 1.2, 0), box(0.6, 0.6, 0.04, 0, 2.1, 0)]), mat(0xc8ccd0, 0.3, 0.7), lists.sign, { detail: true });
  }
  // A suspension bridge across the bay, north of the city.
  buildBridge() {
    const red = new THREE.MeshStandardMaterial({ color: 0x8c4438, roughness: 0.6, metalness: 0.4 });
    const z = -EDGE - 70, from = EDGE - 120, to = EDGE + 520, deck = 20, towers = [EDGE + 70, EDGE + 300], top = 78;
    const parts = [box(to - from, 2.2, 14, (from + to) / 2, deck, z)];
    for (const x of towers) {
      for (const side of [-7, 7]) parts.push(box(4, top, 3, x, 0, z + side));
      for (const y of [38, 56, top - 4]) parts.push(box(3, 3, 14, x, y, z));
    }
    const beam = (ax, ay, bx, by, side) => {
      const len = Math.hypot(bx - ax, by - ay);
      parts.push(new THREE.BoxGeometry(len, 0.8, 0.8).rotateZ(Math.atan2(by - ay, bx - ax)).translate((ax + bx) / 2, (ay + by) / 2, z + side));
    };
    const spans = [[from, deck + 2, towers[0], top], [towers[0], top, towers[1], top], [towers[1], top, to, deck + 2]];
    for (const side of [-7, 7]) for (const [ax, ay, bx, by] of spans) {
      const sag = ay === by ? 50 : 8;
      let px = ax, py = ay;
      for (let i = 1; i <= 14; i++) {
        const t = i / 14, x = ax + (bx - ax) * t, y = ay + (by - ay) * t - sag * 4 * t * (1 - t);
        beam(px, py, x, y, side);
        parts.push(box(0.25, Math.max(0.1, y - deck), 0.25, x, deck, z + side));
        px = x; py = y;
      }
    }
    this.add(parts, red, { receive: false });
  }
  buildRamps() {
    const steel = new THREE.MeshStandardMaterial({ color: 0xc7772a, roughness: 0.55, metalness: 0.6 });
    const list = RAMPS.map(r => {
      const w = r.width / 2, l = r.length / 2, h = r.height;
      const v = [[-w, 0, -l], [w, 0, -l], [w, h, l], [-w, h, l], [-w, 0, l], [w, 0, l]];
      const faces = [0, 3, 2, 0, 2, 1, 3, 4, 5, 3, 5, 2, 0, 4, 3, 1, 2, 5];
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(faces.flatMap(i => v[i]), 3));
      g.computeVertexNormals();
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(faces.length * 2), 2));
      return g.rotateY(r.heading).translate(r.x, 0, r.z);
    });
    this.add(list, steel, { cast: true });
    const bumps = BUMPS.map(b => {
      const g = new THREE.CylinderGeometry(0.75, 0.75, ROAD_W - 1, 14, 1, true, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).scale(1, 0.15, 1);
      if (b.alongX) g.rotateY(Math.PI / 2);
      return g.translate(b.x, 0, b.z);
    });
    this.add(bumps, new THREE.MeshStandardMaterial({ color: 0xd9a520, roughness: 0.6, side: THREE.DoubleSide }), { detail: true });
  }
  lightClock(parity, axis) {
    const t = (this.time + parity * 10) % 20;
    return axis === 0 ? t : (t + 10) % 20;
  }
  buildBackdrop() {
    const rnd = this.rnd, lists = [];
    for (let i = 0; i < 230; i++) {
      const side = i % 3;
      const t = (rnd() - 0.5) * 760, d = EDGE + 14 + rnd() * 170;
      const x = side === 0 ? -d : Math.min(t, EDGE), z = side === 0 ? t : side === 1 ? d : -d;
      lists.push(place(x, 0, z, 0, new THREE.Vector3(10 + rnd() * 18, 12 + rnd() * rnd() * 75, 10 + rnd() * 18)));
    }
    const t = facade(0);
    const mat = new THREE.MeshStandardMaterial({ map: t.map, emissiveMap: t.emissiveMap, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.3, metalness: 0.5 });
    this.nightMaterials.push([mat, 0, 0.9]);
    const geo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2, uv.getY(i) * 3);
    this.instances(geo, mat, lists);
    const groundMat = new THREE.MeshStandardMaterial({ color: 0x57544e, roughness: 1 });
    this.add([quad(-700, -700, -EDGE - 8, 700, -0.03), quad(-EDGE - 8, -700, EDGE + 9, -EDGE - 8, -0.03), quad(-EDGE - 8, EDGE + 8, EDGE + 9, 700, -0.03)], groundMat);
    const barrier = [];
    for (let z = -EDGE - 4; z < EDGE + 4; z += 4) barrier.push(box(0.6, 0.9, 3.6, -EDGE - 6, 0, z));
    for (let x = -EDGE - 4; x < EDGE; x += 4) barrier.push(box(3.6, 0.9, 0.6, x, 0, -EDGE - 6), box(3.6, 0.9, 0.6, x, 0, EDGE + 6));
    this.add(barrier, new THREE.MeshStandardMaterial({ color: 0xb9b4aa, roughness: 0.8 }), { cast: true });
  }
  update(dt, night) {
    this.time += dt;
    this.water.offset.x += dt * 0.006; this.water.offset.y += dt * 0.011;
    for (const [m, day, dark, basic] of this.nightMaterials) {
      const v = day + (dark - day) * night;
      if (basic) m.color.setScalar(v); else m.emissiveIntensity = v;
    }
    this.poolMaterial.opacity = night * 0.42;
    const key = [0, 1].map(p => `${this.lightState(p, 0)}${this.lightState(p, 1)}`).join();
    if (key === this.phaseKey) return;
    this.phaseKey = key;
    for (const s of this.signal) {
      const state = this.lightState(s.parity, s.axis);
      s.meshes.forEach((mesh, k) => mesh.material.color.setHex([0xff2a1a, 0xffb300, 0x22ff66][k]).multiplyScalar(k === state ? 4 : 0.06));
    }
  }
}
export const blockRect = (bx, bz) => ({
  x0: roadCoord(bx) + ROAD_W / 2, x1: roadCoord(bx) + SPACING - ROAD_W / 2,
  z0: roadCoord(bz) + ROAD_W / 2, z1: roadCoord(bz) + SPACING - ROAD_W / 2
});
