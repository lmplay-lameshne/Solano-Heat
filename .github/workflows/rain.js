import * as THREE from 'three';
import { LAYER_DETAIL } from '../config.js';

export class Rain {
  constructor(scene, count) {
    const positions = new Float32Array(count * 6), tail = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      const x = Math.random() * 40, y = Math.random() * 22, z = Math.random() * 40;
      positions.set([x, y, z, x, y, z], i * 6);
      tail[i * 2 + 1] = 1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    g.setAttribute('aTail', new THREE.BufferAttribute(tail, 1));
    this.uniforms = { uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uAmount: { value: 0 } };
    this.lines = new THREE.LineSegments(g, new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false,
      vertexShader: `attribute float aTail; uniform float uTime; uniform vec3 uCenter; varying float vAlpha;
        void main(){
          vec3 p;
          p.x = uCenter.x + mod(position.x - uCenter.x, 40.0) - 20.0;
          p.z = uCenter.z + mod(position.z - uCenter.z, 40.0) - 20.0;
          p.y = mod(position.y - uTime * 19.0, 22.0) + aTail * 0.7;
          p.x += aTail * 0.06;
          vAlpha = 1.0 - aTail;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: 'uniform float uAmount; varying float vAlpha; void main(){ gl_FragColor = vec4(0.68, 0.76, 0.9, (0.12 + 0.3 * vAlpha) * uAmount);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}'
    }));
    this.lines.frustumCulled = false;
    this.lines.layers.set(LAYER_DETAIL);
    scene.add(this.lines);
  }
  update(dt, center, amount) {
    this.lines.visible = amount > 0.01;
    this.uniforms.uTime.value = (this.uniforms.uTime.value + dt) % 1100;
    this.uniforms.uCenter.value.copy(center);
    this.uniforms.uAmount.value = amount;
  }
}
