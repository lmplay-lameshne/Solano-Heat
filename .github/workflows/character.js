import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { LAYER_DETAIL } from '../config.js';

const tinted = new Map();
const a = new THREE.Vector3(), b = new THREE.Vector3(), q = new THREE.Quaternion(), pq = new THREE.Quaternion(), wq = new THREE.Quaternion();

export class Character {
  constructor(game, gltf, { tint = 0xffffff, faceFlip = false, map = null } = {}) {
    this.game = game;
    this.root = new THREE.Group();
    this.model = SkeletonUtils.clone(gltf.scene);
    if (faceFlip) this.model.rotation.y = Math.PI;
    this.model.traverse(o => {
      if (!o.isMesh) return;
      const key = o.material.uuid + tint + (map?.uuid ?? '');
      if (!tinted.has(key)) {
        const m = o.material.clone();
        if (map) m.map = map;
        m.color.multiply(new THREE.Color(tint));
        m.metalness = Math.min(m.metalness, 0.1); m.roughness = Math.max(m.roughness, 0.7);
        tinted.set(key, m);
      }
      o.material = tinted.get(key);
      o.castShadow = true; o.receiveShadow = true;
      o.frustumCulled = true;
      o.geometry.computeBoundingSphere();
      o.boundingSphere = new THREE.Sphere(o.geometry.boundingSphere.center.clone(), o.geometry.boundingSphere.radius * 1.8);
      o.layers.set(LAYER_DETAIL);
    });
    this.root.add(this.model);
    game.scene.add(this.root);
    this.mixer = new THREE.AnimationMixer(this.model);
    this.actions = {};
    for (const clip of gltf.animations) {
      if (clip.name === 'TPose') continue;
      this.actions[clip.name] = this.mixer.clipAction(clip);
    }
    this.current = this.actions.Idle;
    this.current.play();
    this.mixer.update(Math.random() * 2);
    this.bones = {};
    this.model.traverse(o => { if (o.isBone) this.bones[o.name.replace(/^mixamorig:?/, '')] = o; });
    this.x = 0; this.y = 0; this.z = 0; this.heading = 0; this.fall = 0; this.pending = 0;
  }
  play(name, timeScale = 1) {
    const next = this.actions[name];
    next.timeScale = timeScale;
    if (next === this.current) return;
    next.reset().fadeIn(0.18).play();
    this.current.fadeOut(0.18);
    this.current = next;
  }
  sync(dt, camera) {
    this.root.position.set(this.x, this.y, this.z);
    this.root.rotation.set(0, this.heading, 0, 'YXZ');
    this.root.rotation.x = -this.fall * Math.PI / 2;
    if (this.fall > 0) this.root.position.y += this.fall * 0.16;
    const d = camera ? Math.hypot(camera.position.x - this.x, camera.position.z - this.z) : 0;
    this.root.visible = !this.hidden && d < 110;
    if (!this.root.visible) return;
    this.pending += dt;
    if (d > 45 && this.pending < 0.066) return;
    this.mixer.update(this.fall > 0 ? 0 : this.pending);
    this.pending = 0;
  }
  pointBone(name, child, dir, weight = 1) {
    const bone = this.bones[name], end = this.bones[child];
    if (!bone || !end) return;
    bone.updateWorldMatrix(true, true);
    bone.getWorldPosition(a); end.getWorldPosition(b);
    b.sub(a).normalize();
    q.setFromUnitVectors(b, dir);
    bone.getWorldQuaternion(wq);
    bone.parent.getWorldQuaternion(pq).invert();
    bone.quaternion.slerp(pq.multiply(q.multiply(wq)), weight);
  }
  aimArms(dir, twoHanded) {
    this.root.updateMatrixWorld(true);
    const right = new THREE.Vector3(-Math.cos(this.heading), 0, Math.sin(this.heading));
    const upper = dir.clone().addScaledVector(right, 0.12).add(new THREE.Vector3(0, -0.08, 0)).normalize();
    this.pointBone('RightArm', 'RightForeArm', upper);
    this.pointBone('RightForeArm', 'RightHand', dir);
    const left = dir.clone().addScaledVector(right, twoHanded ? 0.55 : 0.75).add(new THREE.Vector3(0, -0.2, 0)).normalize();
    this.pointBone('LeftArm', 'LeftForeArm', left);
    this.pointBone('LeftForeArm', 'LeftHand', dir.clone().addScaledVector(right, twoHanded ? 0.35 : 0.6).normalize());
  }
  handPosition(out) {
    const h = this.bones.RightHand;
    h.updateWorldMatrix(true, false);
    return h.getWorldPosition(out);
  }
  dispose() {
    this.mixer.stopAllAction();
    this.game.scene.remove(this.root);
  }
}

export function makeGun(rifle) {
  const g = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: 0x1b1d20, metalness: 0.85, roughness: 0.35 });
  const polymer = new THREE.MeshStandardMaterial({ color: rifle ? 0x2c2a25 : 0x111113, roughness: 0.7 });
  const part = (w, h, d, x, y, z, m, rx = 0) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z); mesh.rotation.x = rx; mesh.layers.set(LAYER_DETAIL); g.add(mesh);
  };
  if (rifle) {
    part(0.055, 0.1, 0.42, 0, 0.04, 0.12, metal); part(0.05, 0.075, 0.24, 0, 0.035, 0.45, polymer);
    part(0.022, 0.022, 0.24, 0, 0.05, 0.66, metal); part(0.045, 0.11, 0.22, 0, 0.01, -0.2, polymer, -0.12);
    part(0.04, 0.17, 0.07, 0, -0.08, 0.2, metal, 0.25); part(0.04, 0.12, 0.05, 0, -0.06, 0, polymer, -0.3);
    part(0.03, 0.045, 0.12, 0, 0.115, 0.14, metal);
    g.userData.muzzle = 0.8;
  } else {
    part(0.04, 0.06, 0.23, 0, 0.05, 0.08, metal); part(0.036, 0.04, 0.16, 0, 0.005, 0.07, polymer);
    part(0.035, 0.13, 0.055, 0, -0.05, -0.005, polymer, -0.25);
    g.userData.muzzle = 0.22;
  }
  return g;
}
