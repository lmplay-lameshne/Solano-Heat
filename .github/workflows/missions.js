import * as THREE from 'three';
import { ROADS, ROAD_W, CURB, LAYER_DETAIL, roadCoord } from '../config.js';
import { rand, dist2 } from '../core/utils.js';

const kerbSpot = () => {
  const i = Math.floor(rand(ROADS - 1)), j = Math.floor(rand(ROADS - 1));
  return { x: roadCoord(i) + ROAD_W / 2 + 2.2, z: roadCoord(j) + rand(20, 60) };
};
const PICKUPS = { health: 0x3cff7a, armor: 0x3fa9ff, ammo: 0xffc23c };

export class Missions {
  constructor(game) {
    this.game = game; this.stage = 'pickup'; this.count = 0;
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 26, 24, 1, true).translate(0, 13, 0),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.5, 0.25), transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    beam.layers.set(LAYER_DETAIL);
    game.scene.add(beam);
    this.beam = beam;
    this.target = this.choose({ x: game.player.x, z: game.player.z });
    this.pickups = ['health', 'armor', 'ammo', 'health', 'armor', 'ammo', 'health', 'ammo'].map(type => {
      const color = PICKUPS[type];
      const mesh = new THREE.Mesh(type === 'ammo' ? new THREE.BoxGeometry(0.6, 0.42, 0.42) : type === 'armor' ? new THREE.OctahedronGeometry(0.42) : new THREE.TorusKnotGeometry(0.22, 0.09, 40, 8),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.9, metalness: 0.4, roughness: 0.3 }));
      mesh.layers.set(LAYER_DETAIL);
      const spot = kerbSpot();
      mesh.position.set(spot.x, 1, spot.z);
      game.scene.add(mesh);
      return { type, mesh, wait: 0 };
    });
  }
  choose(from) {
    let s;
    for (let i = 0; i < 40; i++) { s = kerbSpot(); if (dist2(s.x, s.z, from.x, from.z) > 110) break; }
    return s;
  }
  get text() {
    return this.stage === 'pickup' ? 'Collect the package at the gold marker' : 'Deliver the package to the drop-off';
  }
  update(dt) {
    const g = this.game, p = g.player, t = g.clock;
    this.beam.position.set(this.target.x, CURB, this.target.z);
    this.beam.material.opacity = 0.18 + Math.sin(t * 3) * 0.05;
    if (dist2(p.x, p.z, this.target.x, this.target.z) < (p.vehicle ? 5 : 2.2) && !p.deadTimer) {
      if (this.stage === 'pickup') {
        this.stage = 'deliver';
        g.wanted.crime(2, 'Package flagged');
      } else {
        this.stage = 'pickup'; this.count++;
        const pay = 1500 + this.count * 500;
        p.money += pay;
        g.hud.message(`Delivery complete  +$${pay.toLocaleString('en-US')}`);
      }
      g.audio.beep(990, 0.2);
      this.target = this.choose(p);
    }
    for (const item of this.pickups) {
      const m = item.mesh;
      if (item.wait > 0) { item.wait -= dt; m.visible = item.wait <= 0; continue; }
      m.rotation.y += dt * 2; m.position.y = 1 + Math.sin(t * 2.5 + m.position.x) * 0.15;
      if (dist2(p.x, p.z, m.position.x, m.position.z) > (p.vehicle ? 2.6 : 1.3)) continue;
      if (item.type === 'health') { if (p.health >= 100) continue; p.health = Math.min(100, p.health + 50); }
      else if (item.type === 'armor') { if (p.armor >= 100) continue; p.armor = Math.min(100, p.armor + 50); }
      else g.combat.addAmmo();
      g.hud.message({ health: 'Health restored', armor: 'Armor picked up', ammo: 'Ammo picked up' }[item.type]);
      g.audio.beep(760, 0.15);
      item.wait = 30; m.visible = false;
    }
  }
}
