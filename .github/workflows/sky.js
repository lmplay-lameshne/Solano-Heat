import * as THREE from 'three';
import { wet } from './reflections.js';
import { DAY_LENGTH } from '../config.js';
import { clamp, lerp } from '../core/utils.js';

const col = h => new THREE.Color(h);
const KEYS = [
  { h: 0, top: col(0x040814), hor: col(0x1a2142), sun: col(0x8fa8e8), si: 0.5, hemi: 0.45, env: 0.55, exp: 1.05 },
  { h: 5, top: col(0x0a1330), hor: col(0x2a2a52), sun: col(0x8fa8e8), si: 0.4, hemi: 0.45, env: 0.55, exp: 1.05 },
  { h: 6.8, top: col(0x3b5a96), hor: col(0xf2a36e), sun: col(0xffb27a), si: 1.9, hemi: 0.6, env: 0.7, exp: 1.0 },
  { h: 9, top: col(0x3f7ccc), hor: col(0xbcd4ea), sun: col(0xfff0da), si: 3.0, hemi: 0.75, env: 0.85, exp: 0.95 },
  { h: 15.5, top: col(0x3f7ccc), hor: col(0xc4d6e8), sun: col(0xffecd0), si: 3.0, hemi: 0.75, env: 0.85, exp: 0.95 },
  { h: 17.4, top: col(0x4a6fb5), hor: col(0xffc58a), sun: col(0xffb063), si: 3.0, hemi: 0.6, env: 0.75, exp: 1.0 },
  { h: 18.3, top: col(0x45579c), hor: col(0xff9a5c), sun: col(0xff8a3a), si: 3.3, hemi: 0.55, env: 0.72, exp: 1.02 },
  { h: 19.5, top: col(0x1a2350), hor: col(0xa4506a), sun: col(0xff7a55), si: 0.7, hemi: 0.5, env: 0.65, exp: 1.08 },
  { h: 21, top: col(0x040814), hor: col(0x1a2142), sun: col(0x8fa8e8), si: 0.5, hemi: 0.45, env: 0.55, exp: 1.05 },
  { h: 24, top: col(0x040814), hor: col(0x1a2142), sun: col(0x8fa8e8), si: 0.5, hemi: 0.45, env: 0.55, exp: 1.05 }
];

export class Sky {
  constructor(scene, renderer, assets) {
    this.scene = scene; this.renderer = renderer; this.assets = assets;
    this.hour = 17.7; this.night = 0; this.golden = 0; this.hold = false; this.rain = 0; this.raining = false;
    this.sunDir = new THREE.Vector3(); this.lightDir = new THREE.Vector3();
    this.uniforms = {
      uTop: { value: new THREE.Color() }, uHor: { value: new THREE.Color() }, uSunColor: { value: new THREE.Color() },
      uSun: { value: new THREE.Vector3() }, uNight: { value: 0 }, uTime: { value: 0 }, uCloud: { value: 0 }
    };
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), new THREE.ShaderMaterial({
      uniforms: this.uniforms, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `
        varying vec3 vDir; uniform vec3 uTop, uHor, uSunColor, uSun; uniform float uNight, uTime, uCloud;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
        float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
        float fbm(vec2 p){ float v = 0.0, a = 0.5; for(int i=0;i<5;i++){ v += a*noise(p); p *= 2.03; a *= 0.5; } return v; }
        void main(){
          vec3 d = normalize(vDir);
          float y = max(d.y, 0.0);
          vec3 c = mix(uHor, uTop, pow(y, 0.55));
          float s = max(dot(d, uSun), 0.0);
          c += uSunColor * (pow(s, 8.0) * 0.28 + pow(s, 80.0) * 0.6) * (1.0 - uNight);
          c += uSunColor * smoothstep(0.9993, 0.9997, s) * mix(18.0, 1.6, uNight) * (1.0 - uCloud);
          if (d.y > 0.01) {
            vec2 uv = d.xz / (d.y + 0.12) * 1.4 + vec2(uTime * 0.004, 0.0);
            float cl = smoothstep(0.48 - 0.4 * uCloud, 0.82 - 0.3 * uCloud, fbm(uv));
            vec3 cc = mix(uHor * 1.25 + uSunColor * pow(s, 3.0) * 0.6, vec3(1.0), 0.22 * (1.0 - uNight));
            c = mix(c, cc * mix(1.0, 0.35, uNight), cl * smoothstep(0.01, 0.2, d.y) * 0.75);
            vec2 sp = d.xz / (d.y + 0.4) * 240.0;
            c += step(0.9965, hash(floor(sp))) * uNight * (1.0 - cl) * 0.9 * smoothstep(0.05, 0.3, d.y);
          }
          gl_FragColor = vec4(c, 1.0);
#include <tonemapping_fragment>
#include <colorspace_fragment>

        }`
    }));
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -1;
    scene.add(this.dome);
    scene.fog = new THREE.FogExp2(0xffffff, 0.0032);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x554a40, 0.6);
    this.sun = new THREE.DirectionalLight(0xffffff, 2.5);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = -65; sc.right = 65; sc.top = 65; sc.bottom = -65; sc.near = 10; sc.far = 320;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0003; this.sun.shadow.normalBias = 0.05;
    scene.add(this.hemi, this.sun, this.sun.target);
    this.a = new THREE.Color();
    this.update(0, new THREE.Vector3());
  }
  update(dt, focus) {
    const pace = this.hold ? 0 : this.hour > 17 && this.hour < 19 ? 0.3 : 1;
    this.hour = (this.hour + dt * pace * 24 / DAY_LENGTH) % 24;
    this.rain = clamp(this.rain + (this.raining ? dt : -dt) * 0.35, 0, 1);
    this.golden = Math.max(0, 1 - Math.abs(this.hour - 18) / 1.4, 1 - Math.abs(this.hour - 6.8) / 1.2) * (1 - this.rain);
    this.uniforms.uTime.value += dt;
    let i = 0; while (KEYS[i + 1].h <= this.hour) i++;
    const a = KEYS[i], b = KEYS[i + 1], t = (this.hour - a.h) / (b.h - a.h);
    const u = this.uniforms;
    u.uTop.value.copy(a.top).lerp(b.top, t);
    u.uHor.value.copy(a.hor).lerp(b.hor, t);
    u.uSunColor.value.copy(a.sun).lerp(b.sun, t);
    this.night = this.hour < 5.5 || this.hour > 20.2 ? 1 : this.hour < 7.2 ? 1 - (this.hour - 5.5) / 1.7 : this.hour > 18.6 ? (this.hour - 18.6) / 1.6 : 0;
    u.uNight.value = this.night;
    const ang = (this.hour - 6) / 13.5 * Math.PI;
    if (this.night < 0.95) this.sunDir.set(Math.cos(ang) * 0.85, Math.max(0.04, Math.sin(ang)) * 0.8, -0.5).normalize();
    else this.sunDir.set(-0.35, 0.55, -0.6).normalize();
    u.uSun.value.copy(this.sunDir);
    this.lightDir.copy(this.sunDir); this.lightDir.y = Math.max(this.lightDir.y, 0.24); this.lightDir.normalize();
    this.sun.color.copy(u.uSunColor.value);
    this.sun.intensity = lerp(a.si, b.si, t);
    const texel = 130 / this.sun.shadow.mapSize.x;
    const fx = Math.round(focus.x / texel) * texel, fz = Math.round(focus.z / texel) * texel;
    this.sun.target.position.set(fx, 0, fz);
    this.sun.position.set(fx, 0, fz).addScaledVector(this.lightDir, 160);
    const grey = u.uHor.value.r * 0.25 + u.uHor.value.g * 0.55 + u.uHor.value.b * 0.2;
    const overcast = this.a.setRGB(grey * 0.55, grey * 0.6, grey * 0.68);
    u.uHor.value.lerp(overcast, this.rain * 0.8); u.uTop.value.lerp(overcast, this.rain * 0.7);
    this.sun.intensity *= 1 - this.rain * 0.75;
    u.uCloud.value = this.rain;
    this.hemi.intensity = lerp(a.hemi, b.hemi, t);
    this.hemi.color.copy(u.uTop.value).lerp(u.uHor.value, 0.6);
    this.scene.fog.color.copy(u.uHor.value).multiplyScalar(0.92);
    this.scene.fog.density = 0.0028 + 0.0012 * clamp(1 - Math.abs(this.hour - 7) / 2, 0, 1);
    const env = this.night > 0.6 ? this.assets.night : this.hour > 8.5 && this.hour < 16.5 ? this.assets.day : this.assets.sunset;
    if (this.scene.environment !== env) this.scene.environment = env;
    this.scene.environmentIntensity = lerp(a.env, b.env, t) * (this.night > 0.6 ? 1.3 : 1);
    this.renderer.toneMappingExposure = lerp(a.exp, b.exp, t);
    wet.uWetness.value = 0.78 + this.rain * 0.22;
    wet.uRain.value = this.rain;
    wet.uTime.value = u.uTime.value % 600;
    this.dome.position.set(focus.x, 0, focus.z);
  }
}
