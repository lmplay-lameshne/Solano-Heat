import * as THREE from 'three';

export const wet = {
  uReflect: { value: null }, uReflectMatrix: { value: new THREE.Matrix4() },
  uPuddle: { value: null }, uDetail: { value: null }, uWetness: { value: 0.8 }, uReflectOn: { value: 1 },
  uRain: { value: 0 }, uTime: { value: 0 }
};

export function makeWet(material, amount) {
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, wet, { uAmount: { value: amount } });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWetPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWetPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWetPos;
        uniform sampler2D uReflect, uPuddle, uDetail; uniform mat4 uReflectMatrix;
        uniform float uWetness, uReflectOn, uAmount, uRain, uTime;
        vec2 ripples(vec2 p){
          vec2 sum = vec2(0.0);
          for (int k = 0; k < 2; k++) {
            vec2 q = p * (1.6 + float(k) * 0.7) + float(k) * 7.3, cell = floor(q);
            float h = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
            vec2 d = fract(q) - 0.5 - (vec2(h, fract(h * 17.0)) - 0.5) * 0.4;
            float age = fract(uTime * 1.4 + h), r = length(d);
            float ring = sin((r - age * 0.45) * 55.0) * smoothstep(0.07, 0.0, abs(r - age * 0.45)) * (1.0 - age);
            sum += d / max(r, 0.001) * ring;
          }
          return sum;
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float pm = texture2D(uPuddle, (vWetPos.xz + 320.0) / 640.0).r + (texture2D(uDetail, vWetPos.xz / 9.0).r - 0.5) * 0.45;
        float puddle = smoothstep(0.42 - 0.14 * uRain, 0.68 - 0.14 * uRain, pm) * uWetness * uAmount;
        roughnessFactor = mix(roughnessFactor, 0.06, puddle);
        diffuseColor.rgb *= 1.0 - 0.45 * puddle - 0.18 * uWetness * uAmount;`)
      .replace('#include <opaque_fragment>', `
        vec3 toEye = normalize(cameraPosition - vWetPos);
        float fres = 0.04 + 0.96 * pow(1.0 - clamp(toEye.y, 0.0, 1.0), 4.0);
        vec4 rc = uReflectMatrix * vec4(vWetPos, 1.0);
        vec2 ruv = rc.xy / rc.w + (normal.xy - vec2(0.0, normal.y)) * 0.012;
        ruv += ripples(vWetPos.xz) * 0.018 * uRain * puddle;
        vec3 refl = textureLod(uReflect, ruv, mix(4.0, 0.3, puddle)).rgb;
        float k = uReflectOn * uWetness * uAmount * fres * (0.08 + 0.46 * puddle);
        outgoingLight = mix(outgoingLight, refl, clamp(k, 0.0, 0.7));
        #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => 'wet';
  return material;
}

export class PlanarReflection {
  constructor(renderer, scene) {
    this.renderer = renderer; this.scene = scene;
    this.target = new THREE.WebGLRenderTarget(512, 288, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    this.camera = new THREE.PerspectiveCamera();
    this.camera.layers.set(0);
    wet.uReflect.value = this.target.texture;
    this.dir = new THREE.Vector3();
  }
  setSize(w, h) { this.target.setSize(Math.max(2, w >> 1), Math.max(2, h >> 1)); }
  render(main, hidden) {
    const cam = this.camera;
    main.getWorldDirection(this.dir);
    cam.position.set(main.position.x, -main.position.y, main.position.z);
    cam.lookAt(cam.position.x + this.dir.x, cam.position.y - this.dir.y, cam.position.z + this.dir.z);
    cam.projectionMatrix.copy(main.projectionMatrix);
    cam.projectionMatrixInverse.copy(main.projectionMatrixInverse);
    cam.updateMatrixWorld();
    wet.uReflectMatrix.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    const r = this.renderer, shadows = r.shadowMap.autoUpdate;
    for (const o of hidden) o.visible = false;
    r.shadowMap.autoUpdate = false;
    wet.uReflect.value = null;
    r.setRenderTarget(this.target);
    r.clear();
    r.render(this.scene, cam);
    r.setRenderTarget(null);
    wet.uReflect.value = this.target.texture;
    r.shadowMap.autoUpdate = shadows;
    for (const o of hidden) o.visible = true;
  }
}
