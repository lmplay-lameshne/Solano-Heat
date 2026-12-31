import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const box = (w, h, d, x, y, z, rx = 0) => new THREE.BoxGeometry(w, h, d).rotateX(rx).translate(x, y, z);
const rbox = (w, h, d, x, y, z, r = 0.12) => new RoundedBoxGeometry(w, h, d, 2, r).translate(x, y, z);
const flat = list => mergeGeometries(list.map(g => (g.index ? g.toNonIndexed() : g)));

function label(text, bg, fg) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, 256, 64);
  g.fillStyle = fg; g.font = 'bold 44px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 128, 34);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function buildKits() {
  const black = new THREE.MeshStandardMaterial({ color: 0x101114, metalness: 0.5, roughness: 0.4 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xc8ccd2, metalness: 1, roughness: 0.18 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x16222b, metalness: 0.9, roughness: 0.05 });
  const amber = new THREE.MeshStandardMaterial({ color: 0xffa020, emissive: 0xff8800, emissiveIntensity: 1.2 });
  const lens = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2d8, emissiveIntensity: 1.4 });
  const tail = new THREE.MeshStandardMaterial({ color: 0x700808, emissive: 0xff1208, emissiveIntensity: 1.2 });
  const taxiSign = new THREE.MeshBasicMaterial({ map: label('TAXI', '#ffd21f', '#141414') });
  const cargo = new THREE.MeshStandardMaterial({ map: label('SOLANO FREIGHT', '#e8e6e0', '#b0341c'), roughness: 0.55, metalness: 0.2 });
  const white = new THREE.MeshStandardMaterial({ color: 0xe4e2dc, roughness: 0.5, metalness: 0.25 });

  const wing = flat([box(1.75, 0.05, 0.34, 0, 1.2, -2.12, -0.12), box(0.07, 0.3, 0.16, -0.62, 1.05, -2.08), box(0.07, 0.3, 0.16, 0.62, 1.05, -2.08), box(0.05, 0.16, 0.38, -0.89, 1.22, -2.12), box(0.05, 0.16, 0.38, 0.89, 1.22, -2.12)]);
  const splitter = flat([box(1.95, 0.05, 0.4, 0, 0.2, 2.38), box(0.08, 0.12, 2.1, -1.07, 0.25, 0.1), box(0.08, 0.12, 2.1, 1.07, 0.25, 0.1)]);
  const rack = flat([box(0.06, 0.06, 1.7, -0.55, 1.36, -0.2), box(0.06, 0.06, 1.7, 0.55, 1.36, -0.2), ...[-0.9, -0.2, 0.5].map(z => box(1.2, 0.05, 0.08, 0, 1.4, z))]);
  const luggage = flat([rbox(0.95, 0.28, 0.75, 0, 1.56, -0.55, 0.08), rbox(0.7, 0.2, 0.5, 0.1, 1.52, 0.2, 0.06)]);
  const pushbar = flat([box(1.5, 0.07, 0.07, 0, 0.62, 2.55), box(1.5, 0.07, 0.07, 0, 0.36, 2.57), box(0.08, 0.48, 0.08, -0.55, 0.47, 2.52), box(0.08, 0.48, 0.08, 0.55, 0.47, 2.52)]);
  const vanShell = flat([rbox(2.16, 1.0, 1.55, 0, 1.0, 1.52, 0.28), rbox(2.12, 0.35, 4.55, 0, 0.55, -0.02, 0.1)]);
  const vanGlass = flat([box(1.88, 0.46, 0.06, 0, 1.2, 2.29, -0.06), box(2.18, 0.42, 0.85, 0, 1.22, 1.45)]);
  const vanCargo = new THREE.BoxGeometry(2.2, 1.75, 2.9).translate(0, 1.6, -0.88);
  const vanTrim = flat([box(2.2, 0.18, 0.2, 0, 0.45, 2.3), box(2.2, 0.18, 0.2, 0, 0.45, -2.34), box(0.14, 0.22, 0.1, -1.18, 1.15, 2.0), box(0.14, 0.22, 0.1, 1.18, 1.15, 2.0)]);
  const vanLamps = flat([box(0.36, 0.14, 0.05, -0.72, 0.68, 2.31), box(0.36, 0.14, 0.05, 0.72, 0.68, 2.31)]);
  const vanTail = flat([box(0.18, 0.34, 0.05, -0.95, 0.75, -2.36), box(0.18, 0.34, 0.05, 0.95, 0.75, -2.36)]);

  return {
    sedan: [],
    sport: [[wing, black], [splitter, black]],
    taxi: [[rbox(0.72, 0.22, 0.26, 0, 1.42, -0.05, 0.05), taxiSign], [box(0.5, 0.06, 0.36, 0, 1.3, -0.05), black]],
    suv: [[rack, chrome], [luggage, black]],
    van: [[vanShell, white], [vanGlass, glass], [vanCargo, cargo], [vanTrim, black], [vanLamps, lens], [vanTail, tail]],
    police: [[pushbar, black], [box(0.1, 0.16, 0.14, 1.02, 1.12, 0.85), chrome]],
    swat: [[pushbar, black], [rack, black], [box(0.55, 0.16, 0.1, 0, 1.5, 0.5), lens], [box(0.3, 0.1, 0.1, 0, 1.45, -0.9), amber]]
  };
}
