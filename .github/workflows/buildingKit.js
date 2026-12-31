import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CURB } from '../config.js';
import { billboard } from './textures.js';

const Q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0);
const place = (x, y, z, ry = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), Q.setFromAxisAngle(UP, ry), new THREE.Vector3(1, 1, 1));
const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const AWNINGS = [0x9e2330, 0x17706a, 0xc9772c, 0x2a3f6e, 0xe0d6c2];
const ADS = [['SOLANO COLA', 'Taste the coast', '#c8102e', '#ff7a3d'], ['MAREA AIR', 'Fly somewhere warmer', '#0b4fa8', '#25c9e6'], ['VOLT MOBILE', 'Faster than the chase', '#4a167a', '#e0479e'], ['PALMA BANK', 'Money that keeps up', '#0f5e3a', '#8fd16a']];

export class BuildingKit {
  constructor(city) {
    this.city = city;
    this.lists = { balcony: [], ac: [], escape: [], awning: [], tank: [], antenna: [], vent: [] };
    this.awningColors = [];
    this.ads = ADS.map(() => []);
  }
  decorate({ px, pz, w, d, height, top, style, rnd }, trims) {
    const floors = Math.round(height / 3.5), base = CURB + 4.2;
    const faces = [[0, 1, w, d / 2], [0, -1, w, d / 2], [1, 0, d, w / 2], [-1, 0, d, w / 2]];
    const at = (face, along, y, out) => {
      const [nx, nz, , half] = face;
      return place(px + nx * (half + out) + nz * along, y, pz + nz * (half + out) - nx * along, Math.atan2(nx, nz));
    };
    for (let f = 4; f < floors; f += 4) trims.push(box(w + 0.34, 0.22, d + 0.34, px, base + f * 3.5, pz));
    if (style >= 2) for (const [ox, oz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) trims.push(box(0.55, height, 0.55, px + ox * w / 2, base + height / 2, pz + oz * d / 2));
    faces.forEach((face, index) => {
      const len = face[2], cells = Math.max(1, Math.round(len / 12)) * 4, cell = len / cells;
      const shownFloors = Math.min(floors, 10);
      if (style >= 3) {
        for (let f = 0; f < shownFloors; f++) for (let c = 0; c < cells; c++) if ((c + index) % 3 === 0) this.lists.balcony.push(at(face, -len / 2 + (c + 0.5) * cell, base + f * 3.5 + 0.75, 0));
      } else if (style === 2) {
        for (let f = 0; f < shownFloors; f++) for (let c = 0; c < cells; c++) if (rnd() < 0.14) this.lists.ac.push(at(face, -len / 2 + (c + 0.5) * cell, base + f * 3.5 + 0.7, 0));
        if (index < 2) for (let f = 0; f < shownFloors; f++) this.lists.escape.push(at(face, len / 4, base + f * 3.5 + 0.15, 0));
      }
      const bays = Math.floor(len / 4);
      const color = AWNINGS[Math.floor(rnd() * AWNINGS.length)];
      for (let b = 0; b < bays; b++) if ((b + index) % 2 === 0) {
        this.lists.awning.push(at(face, -len / 2 + (b + 0.5) * (len / bays), CURB + 2.95, 0));
        this.awningColors.push(color);
      }
    });
    const spot = () => [px + (rnd() - 0.5) * (w - 5), pz + (rnd() - 0.5) * (d - 5)];
    if (rnd() < 0.55) { const [x, z] = spot(); this.lists.tank.push(place(x, top, z, rnd() * 6)); }
    if (rnd() < 0.5) { const [x, z] = spot(); this.lists.antenna.push(place(x, top, z, rnd() * 6)); }
    for (let k = 0; k < 3; k++) { const [x, z] = spot(); this.lists.vent.push(place(x, top, z, rnd() * 6)); }
    if (height < 40 && rnd() < 0.6) {
      const face = faces[Math.floor(rnd() * 4)];
      const g = new THREE.PlaneGeometry(8, 4).translate(0, 3.2, -0.6);
      g.applyMatrix4(at(face, 0, top, 0));
      this.ads[Math.floor(rnd() * ADS.length)].push(g);
      for (const x of [-3, 3]) trims.push(box(0.18, 1.6, 0.18, 0, 0.8, -0.72).translate(x, 0, 0).applyMatrix4(at(face, 0, top, 0)));
    }
  }
  build() {
    const city = this.city;
    const iron = new THREE.MeshStandardMaterial({ color: 0x24272b, roughness: 0.45, metalness: 0.85 });
    const stone = new THREE.MeshStandardMaterial({ color: 0xd8d0c0, roughness: 0.75 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.4, metalness: 0.75 });
    const rail = [box(2.3, 0.07, 0.07, 0, 0.95, 0.88), box(0.07, 0.07, 0.9, -1.12, 0.95, 0.45), box(0.07, 0.07, 0.9, 1.12, 0.95, 0.45)];
    for (let x = -1.1; x <= 1.11; x += 0.275) rail.push(box(0.035, 0.9, 0.035, x, 0.5, 0.88));
    city.instances(box(2.4, 0.14, 0.95, 0, 0, 0.47), stone, this.lists.balcony, { cast: true, detail: true });
    city.instances(mergeGeometries(rail), iron, this.lists.balcony, { detail: true });
    city.instances(mergeGeometries([box(0.95, 0.55, 0.42, 0, 0, 0.21), box(0.7, 0.4, 0.04, 0, 0, 0.44)]), metal, this.lists.ac, { detail: true });
    const stairs = box(2.9, 0.07, 0.6, 0, 0, 0).rotateZ(0.86).translate(0.1, 1.75, 0.45);
    city.instances(mergeGeometries([box(3.2, 0.09, 0.95, 0, 0, 0.47), stairs, box(3.2, 0.06, 0.06, 0, 1, 0.92), box(0.06, 1, 0.06, -1.55, 0.5, 0.92), box(0.06, 1, 0.06, 1.55, 0.5, 0.92)]), iron, this.lists.escape, { cast: true, detail: true });
    const awning = new THREE.BoxGeometry(2.9, 0.07, 1.25).rotateX(0.34).translate(0, 0, 0.6);
    const valance = box(2.9, 0.24, 0.05, 0, -0.33, 1.19);
    const list = this.lists.awning, cloth = new THREE.MeshStandardMaterial({ roughness: 0.8 });
    const mesh = new THREE.InstancedMesh(mergeGeometries([awning, valance]), cloth, list.length);
    list.forEach((m, i) => { mesh.setMatrixAt(i, m); mesh.setColorAt(i, new THREE.Color(this.awningColors[i])); });
    mesh.castShadow = true; mesh.receiveShadow = true; mesh.layers.set(1);
    city.scene.add(mesh);
    const legs = [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]].map(([x, z]) => box(0.12, 1.4, 0.12, x, 0.7, z));
    const barrel = new THREE.CylinderGeometry(1.2, 1.2, 2, 12).translate(0, 2.4, 0);
    const lid = new THREE.ConeGeometry(1.35, 0.7, 12).translate(0, 3.75, 0);
    city.instances(mergeGeometries([...legs, barrel, lid]), new THREE.MeshStandardMaterial({ color: 0x8a5a38, roughness: 0.85 }), this.lists.tank, { cast: true });
    city.instances(mergeGeometries([box(0.1, 6, 0.1, 0, 3, 0), box(1.6, 0.06, 0.06, 0, 4.6, 0), box(1.1, 0.06, 0.06, 0, 5.3, 0)]), iron, this.lists.antenna);
    city.instances(mergeGeometries([new THREE.CylinderGeometry(0.28, 0.28, 0.7, 10).translate(0, 0.35, 0), new THREE.CylinderGeometry(0.42, 0.42, 0.12, 10).translate(0, 0.76, 0)]), metal, this.lists.vent, { detail: true });
    this.ads.forEach((geometries, i) => {
      if (!geometries.length) return;
      const material = new THREE.MeshBasicMaterial({ map: billboard(...ADS[i]), side: THREE.DoubleSide });
      city.nightMaterials.push([material, 0.75, 1.3, true]);
      city.add(geometries, material, { receive: false });
    });
  }
}
