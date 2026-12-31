import * as THREE from 'three';
import { seeded } from '../core/utils.js';

function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
function texture(c, srgb = false) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function speckle(g, w, h, n, rnd, min, max, size = 2, alpha = 0.5) {
  for (let i = 0; i < n; i++) {
    const v = Math.floor(min + rnd() * (max - min));
    g.fillStyle = `rgba(${v},${v},${v},${alpha})`;
    g.fillRect(rnd() * w, rnd() * h, size * rnd() + 0.5, size * rnd() + 0.5);
  }
}
export function normalFromHeight(c, strength = 2) {
  const w = c.width, h = c.height, src = c.getContext('2d').getImageData(0, 0, w, h).data;
  const [out, g] = canvas(w, h), img = g.createImageData(w, h);
  const at = (x, y) => src[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = (at(x - 1, y) - at(x + 1, y)) * strength, dy = (at(x, y + 1) - at(x, y - 1)) * strength;
    const l = Math.hypot(dx, dy, 1), i = (y * w + x) * 4;
    img.data[i] = (dx / l * 0.5 + 0.5) * 255; img.data[i + 1] = (dy / l * 0.5 + 0.5) * 255;
    img.data[i + 2] = (1 / l * 0.5 + 0.5) * 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return texture(out);
}

export function asphalt() {
  const rnd = seeded(7), [a, g] = canvas(512, 512), [h, hg] = canvas(512, 512);
  g.fillStyle = '#404246'; g.fillRect(0, 0, 512, 512);
  hg.fillStyle = '#808080'; hg.fillRect(0, 0, 512, 512);
  speckle(g, 512, 512, 16000, rnd, 30, 130, 2.5, 0.45);
  speckle(hg, 512, 512, 12000, rnd, 40, 220, 3, 0.6);
  g.strokeStyle = 'rgba(12,12,14,0.55)'; g.lineWidth = 1.2;
  for (let i = 0; i < 9; i++) {
    let x = rnd() * 512, y = rnd() * 512; g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < 9; k++) { x += rnd() * 34 - 17; y += rnd() * 34 - 17; g.lineTo(x, y); }
    g.stroke();
  }
  return { map: texture(a, true), normalMap: normalFromHeight(h, 1.6) };
}

function valueNoise(rnd, n) {
  const v = Array.from({ length: n * n }, () => rnd());
  const at = (i, j) => v[(((i % n) + n) % n) * n + (((j % n) + n) % n)], ease = t => t * t * (3 - 2 * t);
  return (x, y) => {
    const fx = x * n, fy = y * n, i = Math.floor(fx), j = Math.floor(fy), u = ease(fx - i), w = ease(fy - j);
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - w) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * w;
  };
}

export function puddleMask(roads, roadW, lanes) {
  const size = 1024, span = 640, rnd = seeded(91);
  const big = valueNoise(rnd, 34), mid = valueNoise(rnd, 90), fine = valueNoise(rnd, 16);
  const data = new Uint8Array(size * size * 4);
  const nearest = p => roads.reduce((best, c) => Math.abs(p - c) < Math.abs(best) ? p - c : best, 1e9);
  const offsets = Float32Array.from({ length: size }, (_, i) => nearest((i + 0.5) / size * span - span / 2));
  const band = (d, at, width) => Math.max(0, 1 - Math.abs(Math.abs(d) - at) / width);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const u = i / size, v = j / size, dx = offsets[i], dz = offsets[j];
    let value = big(u, v) * 0.6 + mid(u, v) * 0.4;
    for (const [d, other] of [[dx, dz], [dz, dx]]) {
      if (Math.abs(d) > roadW / 2 || Math.abs(other) < roadW / 2) continue;
      value += band(d, roadW / 2 - 0.5, 1.3) * 0.3;
      for (const lane of lanes) value += band(Math.abs(d) - lane, 0.85, 0.45) * 0.14 * fine(u, v);
    }
    const k = (j * size + i) * 4;
    data[k] = data[k + 1] = data[k + 2] = Math.max(0, Math.min(255, (value - 0.12) * 255));
    data[k + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  const sample = (x, z) => {
    const i = Math.floor((x + span / 2) / span * size), j = Math.floor((z + span / 2) / span * size);
    return i < 0 || j < 0 || i >= size || j >= size ? 0 : data[(j * size + i) * 4] / 255;
  };
  const dn = 128, detail = new Uint8Array(dn * dn * 4), n1 = valueNoise(rnd, 9), n2 = valueNoise(rnd, 31);
  for (let j = 0; j < dn; j++) for (let i = 0; i < dn; i++) {
    const k = (j * dn + i) * 4;
    detail[k] = detail[k + 1] = detail[k + 2] = (n1(i / dn, j / dn) * 0.6 + n2(i / dn, j / dn) * 0.4) * 255; detail[k + 3] = 255;
  }
  const d = new THREE.DataTexture(detail, dn, dn);
  d.wrapS = d.wrapT = THREE.RepeatWrapping; d.magFilter = THREE.LinearFilter; d.minFilter = THREE.LinearMipmapLinearFilter; d.generateMipmaps = true; d.needsUpdate = true;
  return { texture: t, detail: d, sample };
}

export function billboard(title, subtitle, from, to) {
  const [c, g] = canvas(512, 256);
  const gr = g.createLinearGradient(0, 0, 512, 256); gr.addColorStop(0, from); gr.addColorStop(1, to);
  g.fillStyle = gr; g.fillRect(0, 0, 512, 256);
  g.fillStyle = 'rgba(255,255,255,0.18)'; g.beginPath(); g.arc(420, 70, 110, 0, 7); g.fill();
  g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.font = 'italic 900 76px system-ui'; g.fillText(title, 30, 108, 450);
  g.font = '600 32px system-ui'; g.fillText(subtitle, 34, 184, 440);
  return texture(c, true);
}

export function paving() {
  const rnd = seeded(11), [a, g] = canvas(256, 256), [h, hg] = canvas(256, 256);
  hg.fillStyle = '#222'; hg.fillRect(0, 0, 256, 256);
  g.fillStyle = '#5c5a57'; g.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) {
    const v = 140 + Math.floor(rnd() * 26);
    g.fillStyle = `rgb(${v},${v - 4},${v - 11})`; g.fillRect(x * 64 + 1, y * 64 + 1, 62, 62);
    hg.fillStyle = '#bbb'; hg.fillRect(x * 64 + 2, y * 64 + 2, 60, 60);
  }
  speckle(g, 256, 256, 3500, rnd, 60, 200, 2, 0.3);
  return { map: texture(a, true), normalMap: normalFromHeight(h, 2.5) };
}

export function sand() {
  const rnd = seeded(5), [a, g] = canvas(256, 256);
  g.fillStyle = '#cdb388'; g.fillRect(0, 0, 256, 256);
  speckle(g, 256, 256, 9000, rnd, 90, 240, 2, 0.25);
  return { map: texture(a, true), normalMap: normalFromHeight(a, 1.2) };
}

const STYLES = [
  { wall: '#22303b', glass: ['#3d5f7a', '#86a7bd'], frame: 3, pad: 0.04, metal: 0.85, rough: 0.07 },
  { wall: '#3a2f25', glass: ['#8a6a43', '#c8ab7a'], frame: 4, pad: 0.06, metal: 0.8, rough: 0.1 },
  { wall: '#b7ac9c', glass: ['#1d2a36', '#4b6275'], frame: 5, pad: 0.22, metal: 0.55, rough: 0.12 },
  { wall: '#d99f8c', glass: ['#203a44', '#5d8791'], frame: 6, pad: 0.24, metal: 0.45, rough: 0.14 },
  { wall: '#e8e2d5', glass: ['#284652', '#76a7ad'], frame: 4, pad: 0.16, metal: 0.55, rough: 0.12 }
];

export function facade(index, brick) {
  const s = STYLES[index % STYLES.length], rnd = seeded(100 + index), W = 512;
  const [a, g] = canvas(W, W), [r, rg] = canvas(W, W), [e, eg] = canvas(W, W), [h, hg] = canvas(W, W);
  g.fillStyle = s.wall; g.fillRect(0, 0, W, W);
  if (index === 2 && brick) { g.drawImage(brick.image, 0, 0, W / 2, W / 2); g.drawImage(brick.image, W / 2, 0, W / 2, W / 2); g.drawImage(brick.image, 0, W / 2, W / 2, W / 2); g.drawImage(brick.image, W / 2, W / 2, W / 2, W / 2); }
  speckle(g, W, W, 2500, rnd, 40, 210, 2, 0.15);
  rg.fillStyle = 'rgb(0,215,0)'; rg.fillRect(0, 0, W, W);
  eg.fillStyle = '#000'; eg.fillRect(0, 0, W, W);
  hg.fillStyle = '#c8c8c8'; hg.fillRect(0, 0, W, W);
  const cell = W / 4;
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    const px = i * cell + cell * s.pad, py = j * cell + cell * s.pad, w = cell * (1 - 2 * s.pad), hh = cell * (1 - 2 * s.pad);
    const grad = g.createLinearGradient(px, py, px + w * 0.4, py + hh);
    grad.addColorStop(0, s.glass[1]); grad.addColorStop(1, s.glass[0]);
    g.fillStyle = grad; g.fillRect(px, py, w, hh);
    if (rnd() < 0.3) { g.fillStyle = 'rgba(225,215,195,0.35)'; g.fillRect(px, py, w, hh * (0.2 + rnd() * 0.4)); }
    g.strokeStyle = s.wall; g.lineWidth = s.frame; g.strokeRect(px, py, w, hh);
    g.fillStyle = s.wall; g.fillRect(px + w / 2 - 1.5, py, 3, hh);
    rg.fillStyle = `rgb(0,${Math.round(s.rough * 255)},${Math.round(s.metal * 255)})`; rg.fillRect(px, py, w, hh);
    hg.fillStyle = '#404040'; hg.fillRect(px, py, w, hh);
    if (rnd() < 0.24) {
      eg.fillStyle = rnd() < 0.75 ? `rgba(255,${190 + rnd() * 40 | 0},${110 + rnd() * 50 | 0},${0.45 + rnd() * 0.55})` : 'rgba(190,220,255,0.7)';
      eg.fillRect(px + 2, py + 2, w - 4, hh - 4);
    }
  }
  const rm = texture(r);
  return { map: texture(a, true), roughnessMap: rm, metalnessMap: rm, emissiveMap: texture(e, true), normalMap: normalFromHeight(h, 2) };
}

export function storefronts() {
  const rnd = seeded(31), [a, g] = canvas(1024, 256), [e, eg] = canvas(1024, 256), [r, rg] = canvas(1024, 256);
  g.fillStyle = '#35302c'; g.fillRect(0, 0, 1024, 256);
  eg.fillStyle = '#000'; eg.fillRect(0, 0, 1024, 256);
  rg.fillStyle = 'rgb(0,200,0)'; rg.fillRect(0, 0, 1024, 256);
  const names = ['CAFÉ MAREA', 'VOLT RECORDS', 'PALMA DELI', 'SOL PHARMACY'];
  const awn = ['#8d1f2b', '#146a67', '#c2702a', '#24365f'];
  for (let i = 0; i < 4; i++) {
    const x = i * 256;
    g.fillStyle = '#d8cfc0'; g.fillRect(x, 0, 14, 256);
    const gr = g.createLinearGradient(0, 80, 0, 240); gr.addColorStop(0, '#20303a'); gr.addColorStop(1, '#58707c');
    g.fillStyle = gr; g.fillRect(x + 22, 92, 156, 150); g.fillRect(x + 188, 92, 58, 164);
    rg.fillStyle = 'rgb(0,20,160)'; rg.fillRect(x + 22, 92, 156, 150); rg.fillRect(x + 188, 92, 58, 164);
    eg.fillStyle = 'rgba(255,200,130,0.55)'; eg.fillRect(x + 22, 92, 156, 150); eg.fillRect(x + 192, 96, 50, 156);
    for (let row = 0; row < 3; row++) {
      const sy = 132 + row * 40;
      for (const c of [g, eg]) { c.fillStyle = 'rgba(40,26,18,0.7)'; c.fillRect(x + 26, sy, 148, 3); }
      for (let px = x + 30; px < x + 164; px += 9 + rnd() * 12) {
        const h = 7 + rnd() * 17, w = 5 + rnd() * 8;
        g.fillStyle = `hsl(${rnd() * 360 | 0},45%,${35 + rnd() * 30 | 0}%)`; g.fillRect(px, sy - h, w, h);
        eg.fillStyle = 'rgba(30,18,10,0.55)'; eg.fillRect(px, sy - h, w, h);
      }
    }
    g.fillStyle = '#2a211c'; eg.fillStyle = '#000';
    for (const c of [g, eg]) { c.fillRect(x + 99, 92, 4, 150); c.fillRect(x + 215, 96, 3, 160); }
    g.fillStyle = awn[i];
    g.beginPath(); g.moveTo(x + 16, 66); g.lineTo(x + 250, 66); g.lineTo(x + 256, 100); g.lineTo(x + 10, 100); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.16)'; for (let k = 0; k < 6; k++) g.fillRect(x + 24 + k * 40, 68, 18, 30);
    for (const c of [g, eg]) {
      c.fillStyle = c === g ? '#f4ead6' : '#ffe2b0';
      c.font = 'bold 28px "Trebuchet MS", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(names[i], x + 134, 40);
    }
  }
  const rm = texture(r);
  return { map: texture(a, true), emissiveMap: texture(e, true), roughnessMap: rm, metalnessMap: rm };
}

export function neonSign(label, color, vertical) {
  const [c, g] = canvas(vertical ? 128 : 512, vertical ? 512 : 128);
  g.fillStyle = '#0b0a10'; g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = color; g.lineWidth = 5; g.shadowColor = color; g.shadowBlur = 18;
  g.strokeRect(10, 10, c.width - 20, c.height - 20);
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  const chars = vertical ? [...label] : [label];
  g.font = `bold ${vertical ? Math.min(72, 440 / chars.length) : 68}px "Trebuchet MS", sans-serif`;
  chars.forEach((ch, i) => {
    const x = c.width / 2, y = vertical ? 36 + (440 / chars.length) * (i + 0.5) : c.height / 2;
    for (let k = 0; k < 2; k++) { g.shadowBlur = 22; g.fillStyle = color; g.fillText(ch, x, y, c.width - 50); }
    g.shadowBlur = 0; g.fillStyle = 'rgba(255,255,255,0.75)'; g.fillText(ch, x, y, c.width - 50);
  });
  return texture(c, true);
}

export function leaf() {
  const [c, g] = canvas(128, 512);
  g.strokeStyle = '#6d7a2c'; g.lineWidth = 6; g.beginPath(); g.moveTo(64, 512); g.lineTo(64, 20); g.stroke();
  const rnd = seeded(3);
  for (let y = 20; y < 480; y += 11) {
    const len = 58 * Math.sin(Math.PI * (y / 520) * 0.85 + 0.25);
    for (const side of [-1, 1]) {
      g.strokeStyle = `rgb(${50 + rnd() * 40 | 0},${100 + rnd() * 50 | 0},${38 + rnd() * 20 | 0})`;
      g.lineWidth = 8; g.beginPath(); g.moveTo(64, y + 24); g.lineTo(64 + side * len, y - 6 + rnd() * 10); g.stroke();
    }
  }
  return texture(c, true);
}
