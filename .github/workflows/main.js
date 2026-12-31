import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { LAYER_DETAIL, SEA_X, ROADS, ROAD_W, roadCoord } from './config.js';
import { clamp, damp, dampAngle, dist2 } from './core/utils.js';
import { Input } from './core/input.js';
import { AudioEngine } from './core/audio.js';
import { loadAssets } from './core/assets.js';
import { Colliders } from './systems/collision.js';
import { Sky } from './world/sky.js';
import { City } from './world/city.js';
import { Destructibles } from './world/destructibles.js';
import { Effects } from './world/effects.js';
import { PlanarReflection, wet } from './world/reflections.js';
import { prepareVehicles, nightLights, collideVehicles, Vehicle } from './entities/vehicle.js';
import { Traffic } from './entities/traffic.js';
import { Crowd } from './entities/crowd.js';
import { Rain } from './world/rain.js';
import { Police } from './entities/police.js';
import { Player } from './entities/player.js';
import { Combat } from './systems/combat.js';
import { Wanted } from './systems/wanted.js';
import { Missions } from './systems/missions.js';
import { Hud } from './ui/hud.js';
import { setupTouch } from './ui/touch.js';

const $ = id => document.getElementById(id);
const SunShader = {
  uniforms: { tDiffuse: { value: null }, uSun: { value: new THREE.Vector2() }, uStrength: { value: 0 }, uColor: { value: new THREE.Color() }, uGold: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec2 uSun; uniform float uStrength, uGold; uniform vec3 uColor; varying vec2 vUv;
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      if (uStrength > 0.001) {
        vec2 step_ = (uSun - vUv) / 24.0; vec2 p = vUv; float acc = 0.0, w = 1.0;
        for (int i = 0; i < 24; i++) { p += step_; vec3 s = texture2D(tDiffuse, clamp(p, 0.0, 1.0)).rgb;
          acc += max(dot(s, vec3(0.3333)) - 1.1, 0.0) * w; w *= 0.93; }
        c.rgb += uColor * min(acc / 24.0, 1.5) * uStrength;
      }
      float lum = dot(c.rgb, vec3(0.299, 0.587, 0.114));
      vec3 graded = c.rgb * mix(vec3(0.9, 1.0, 1.14), vec3(1.16, 1.0, 0.82), smoothstep(0.02, 0.7, lum));
      c.rgb = mix(c.rgb, max(mix(vec3(lum), graded, 1.1), 0.0), uGold);
      vec2 q = vUv - 0.5; c.rgb *= 1.0 - dot(q, q) * 0.45;
      gl_FragColor = c;
    }`
};

class Game {
  constructor() {
    this.canvas = $('game');
    this.touch = matchMedia('(pointer: coarse)').matches;
    this.clock = 0; this.slow = 0; this.shake = 0; this.recoil = 0; this.arrest = 0;
    this.camYaw = 0; this.camPitch = -0.05;
    this.running = false; this.vehicles = [];
    this.frameTimes = []; this.errors = 0;
  }
  async init() {
    const renderer = this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: this.touch, powerPreference: 'high-performance' });
    this.canvas.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      this.running = false;
      try { sessionStorage.setItem('solano-lite', '1'); } catch {}
      this.fail('The graphics driver ran out of resources.');
    });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.15, 1500);
    this.camera.layers.enable(LAYER_DETAIL);
    this.assets = await loadAssets(renderer, v => { $('loadBar').style.width = `${Math.round(v * 80)}%`; });
    prepareVehicles(this.assets);
    this.input = new Input(this.canvas);
    this.audio = new AudioEngine();
    this.colliders = new Colliders();
    this.sky = new Sky(this.scene, renderer, this.assets);
    this.sky.sun.shadow.camera.layers.enable(LAYER_DETAIL);
    this.destructibles = new Destructibles(this);
    this.city = new City(this.scene, this.colliders, this.assets, this.destructibles);
    this.effects = new Effects(this.scene);
    this.player = new Player(this);
    this.focus = new THREE.Vector3(this.player.x, 0, this.player.z);
    this.hero = this.createHero();
    this.hero.owned = false;
    this.hero.place(-125.8, -82, 0);
    this.vehicles.push(this.hero);
    const low = this.touch;
    this.traffic = new Traffic(this, low ? 14 : 30);
    this.pedestrians = new Crowd(this, low ? 80 : 220, low ? 4 : 22);
    this.rain = new Rain(this.scene, low ? 900 : 2200);
    this.police = new Police(this);
    this.combat = new Combat(this);
    this.wanted = new Wanted(this);
    this.missions = new Missions(this);
    this.hud = new Hud(this);
    this.headlights = [0, 1].map(() => {
      const l = new THREE.SpotLight(0xfff0d8, 0, 55, 0.48, 0.6, 1.2);
      this.scene.add(l, l.target);
      return l;
    });
    this.reflection = new PlanarReflection(renderer, this.scene);
    this.composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: low ? 0 : 4 }));
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.45, 1.2);
    this.composer.addPass(this.bloom);
    this.sunPass = new ShaderPass(SunShader);
    this.composer.addPass(this.sunPass);
    this.composer.addPass(new OutputPass());
    let lite = false;
    try { lite = sessionStorage.getItem('solano-lite') === '1'; } catch {}
    this.setQuality(low || lite ? 'low' : 'high');
    addEventListener('resize', () => this.resize());
    this.camPos = new THREE.Vector3(); this.camLook = new THREE.Vector3(); this.blend = 1;
    this.camFrom = new THREE.Vector3(); this.quatFrom = new THREE.Quaternion(); this.camOrbit = 0; this.orbitIdle = 9;
    this.aimDir = new THREE.Vector3(0, 0, 1);
    addEventListener('keydown', e => {
      if (!this.running || e.repeat) return;
      if (e.code === 'KeyG') this.togglePaths();
      if (e.code === 'KeyV') this.toggleRain();
      if (e.code === 'KeyT') this.goldenHour();
      if (e.code === 'KeyH') this.honk();
    });
    this.restore(window.claude?.hot?.data);
    window.claude?.hot?.snapshot(() => ({ money: this.player.money, hour: this.sky.hour, quality: this.quality }));
    this.updateCamera(1);
    this.step(0.016);
    $('loadBar').style.width = '90%';
    await Promise.race([renderer.compileAsync(this.scene, this.camera), new Promise(r => setTimeout(r, 12000))]);
    this.render();
    $('loadBar').style.width = '100%';
    this.bindMenu();
    this.last = performance.now();
    renderer.setAnimationLoop(now => this.frame(now));
  }
  fail(reason) {
    const menu = $('menu'), box = $('loading');
    menu.hidden = false; box.hidden = false;
    document.body.classList.remove('playing');
    box.textContent = `${reason} `;
    const retry = document.createElement('button');
    retry.textContent = 'Reload';
    retry.addEventListener('click', () => location.reload());
    box.append(retry);
    $('play').hidden = true;
  }
  createHero() { return new Vehicle(this, { color: 0x9c0f16, color2: 0x101013, style: 'sport', finish: 'pearl' }); }
  puddleAt(x, z) {
    const onRoad = Array.from({ length: ROADS }, (_, i) => roadCoord(i)).some(c => Math.abs(x - c) < ROAD_W / 2 || Math.abs(z - c) < ROAD_W / 2);
    if (!onRoad) return 0;
    const rain = this.sky.rain, v = this.city.puddleSample(x, z);
    return clamp((v - 0.42 + 0.14 * rain) / 0.26, 0, 1);
  }
  slowMotion(seconds) { this.slow = Math.max(this.slow, seconds); }
  honk() {
    const v = this.player.vehicle;
    if (!v) return;
    this.audio.horn(v);
    this.pedestrians.alarm(v.x + Math.sin(v.heading) * 6, v.z + Math.cos(v.heading) * 6, 5);
  }
  togglePaths() {
    const on = this.traffic.toggleOverlay();
    this.hud.message(on ? 'Traffic paths shown' : 'Traffic paths hidden');
    for (const b of document.querySelectorAll('[data-toggle="paths"]')) b.classList.toggle('active', on);
  }
  toggleRain() {
    this.sky.raining = !this.sky.raining;
    this.hud.message(this.sky.raining ? 'Rain moving in' : 'Rain clearing');
    for (const b of document.querySelectorAll('[data-toggle="rain"]')) b.classList.toggle('active', this.sky.raining);
  }
  goldenHour() {
    this.sky.hold = !this.sky.hold;
    if (this.sky.hold) { this.sky.hour = 18.05; this.sky.raining = false; this.sky.rain = 0; }
    this.hud.message(this.sky.hold ? 'Golden hour held' : 'Time is moving again');
    for (const b of document.querySelectorAll('[data-toggle="golden"]')) b.classList.toggle('active', this.sky.hold);
  }
  restore(data) {
    if (!data) return;
    this.player.money = data.money ?? this.player.money;
    this.sky.hour = data.hour ?? this.sky.hour;
    if (data.quality) this.setQuality(data.quality);
  }
  setQuality(q) {
    this.quality = q;
    const high = q === 'high', medium = q === 'medium';
    this.pixelRatio = Math.min(devicePixelRatio, high ? 1.5 : medium ? 1.1 : 1);
    this.reflectOn = high || medium;
    wet.uReflectOn.value = this.reflectOn ? 1 : 0;
    this.bloom.enabled = q !== 'low';
    // Low drops what costs most on a phone: extra lights, sun shadows, far detail and post-processing.
    const lite = this.lite = q === 'low';
    for (const l of [...this.headlights, ...this.police.lights, ...this.effects.lights.map(s => s.l)]) l.visible = !lite;
    this.sky.sun.castShadow = !lite;
    this.effects.amount = lite ? 0.3 : 1;
    const size = high ? 2048 : 1024;
    const shadow = this.sky.sun.shadow;
    if (shadow.mapSize.x !== size) { shadow.mapSize.set(size, size); shadow.map?.dispose(); shadow.map = null; }
    for (const b of document.querySelectorAll('[data-quality]')) b.classList.toggle('active', b.dataset.quality === q);
    this.resize();
  }
  resize() {
    const w = Math.max(1, innerWidth), h = Math.max(1, innerHeight);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.pixelRatio);
    this.composer.setSize(w, h);
    this.reflection.setSize(w * this.pixelRatio * (this.quality === 'high' ? 1 : 0.7), h * this.pixelRatio * (this.quality === 'high' ? 1 : 0.7));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
  bindMenu() {
    const menu = $('menu'), play = $('play');
    play.disabled = false;
    play.textContent = 'Play';
    $('loading').hidden = true;
    const resume = () => {
      menu.hidden = true; document.body.classList.add('playing');
      this.running = true; this.input.enabled = true;
      this.audio.start();
      if (!this.touch) this.input.lock();
      this.canvas.focus();
    };
    const pause = () => {
      if (!this.running) return;
      this.running = false; this.input.enabled = false; this.input.reset();
      menu.hidden = false; document.body.classList.remove('playing');
      play.textContent = 'Resume';
      this.audio.suspend();
      document.exitPointerLock?.();
    };
    this.pause = pause;
    this.input.onPause = () => this.running ? pause() : resume();
    play.addEventListener('click', resume);
    document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
    for (const b of document.querySelectorAll('[data-quality]')) b.addEventListener('click', () => this.setQuality(b.dataset.quality));
    const preview = () => { this.step(0.001); this.render(); };
    $('timeButton').addEventListener('click', () => { this.sky.hour = (this.sky.hour + 4) % 24; preview(); });
    const actions = { golden: () => this.goldenHour(), rain: () => this.toggleRain(), paths: () => this.togglePaths() };
    for (const b of document.querySelectorAll('[data-toggle]')) b.addEventListener('click', () => { actions[b.dataset.toggle](); preview(); });
    if (this.touch) setupTouch(this.input, pause);
  }
  startTransition() {
    this.camFrom.copy(this.camera.position); this.quatFrom.copy(this.camera.quaternion); this.blend = 0;
    this.camOrbit = 0;
    if (this.player.vehicle) this.camYaw = this.player.vehicle.heading;
    else this.camPitch = -0.05;
  }
  onExplosion(car) {
    this.shake = Math.min(1, this.shake + clamp(1 - dist2(car.x, car.z, this.focus.x, this.focus.z) / 45, 0, 1));
    this.pedestrians.alarm(car.x, car.z, 50);
    for (const v of this.vehicles) {
      if (v === car) continue;
      const d = dist2(v.x, v.z, car.x, car.z);
      if (d < 9) { v.damage(60 * (1 - d / 9)); v.vx += (v.x - car.x) / d * 8; v.vz += (v.z - car.z) / d * 8; v.bumped = true; }
    }
    const p = this.player, d = dist2(p.x, p.z, car.x, car.z);
    if (d < 9 && p.vehicle !== car) p.hurt(70 * (1 - d / 9));
    for (const q of this.pedestrians.list) if (dist2(q.x, q.z, car.x, car.z) < 7) this.pedestrians.knock(q, (q.x - car.x) * 2, (q.z - car.z) * 2);
    if (car.kind !== 'civilian') this.wanted.crime(1, 'Police vehicle destroyed');
  }
  onCrash(a, b, speed) {
    const v = this.player.vehicle;
    if (!v || (a !== v && b !== v)) return;
    const other = a === v ? b : a;
    if (other.kind !== 'civilian' && other.driver === 'cop' && speed > 6) this.wanted.crime(this.wanted.stars ? 0.1 : 1, 'Rammed police');
    this.pedestrians.alarm(v.x, v.z, 22);
  }
  onPedestrianHit() { this.wanted.crime(1, 'Hit and run'); this.pedestrians.alarm(this.focus.x, this.focus.z, 30); }
  respawn(reason) {
    const p = this.player;
    if (p.deadTimer) return;
    p.deadTimer = 3.5;
    this.hud.banner(reason);
    this.audio.thump(60, 1.2, 0.8);
  }
  finishRespawn() {
    const p = this.player;
    if (p.vehicle) { p.vehicle.driver = null; p.vehicle = null; }
    this.police.clear(); this.wanted.clear();
    Object.assign(p, { x: -129.8, z: -88, y: 0.16, vy: 0, health: 100, armor: 0, deadTimer: 0, money: Math.max(0, p.money - 500) });
    p.character.hidden = false; p.character.fall = 0;
    if (this.hero.dead || this.hero.deformed || this.hero.hi.wheels.some(w => w.lost)) {
      this.vehicles.splice(this.vehicles.indexOf(this.hero), 1);
      this.hero.dispose();
      this.hero = this.createHero();
      this.vehicles.push(this.hero);
    }
    this.hero.health = 100; this.hero.fuse = 0; this.hero.driver = null;
    this.hero.place(-125.8, -82, 0);
    this.combat.refill();
    this.camYaw = 0; this.camPitch = -0.05; this.blend = 1; this.arrest = 0;
    this.hud.banner('');
  }
  updateCamera(dt) {
    const p = this.player, input = this.input, cam = this.camera;
    const sens = input.aim ? 0.0013 : 0.0023;
    const v = p.vehicle;
    this.recoil = damp(this.recoil, 0, 12, dt);
    let fov = 62;
    if (v) {
      this.camOrbit -= input.dx * sens;
      this.camPitch = clamp(this.camPitch - input.dy * sens, -0.6, 0.35);
      this.orbitIdle = input.dx || input.dy ? 0 : this.orbitIdle + dt;
      if (this.orbitIdle > 1.6 && Math.abs(v.speed) > 2) { this.camOrbit = damp(this.camOrbit, 0, 2.5, dt); this.camPitch = damp(this.camPitch, -0.07, 2, dt); }
      const spd = Math.hypot(v.vx, v.vz);
      let base = v.heading;
      if (spd > 4 && v.speed > 0) base = v.heading + Math.atan2(Math.sin(Math.atan2(v.vx, v.vz) - v.heading), Math.cos(Math.atan2(v.vx, v.vz) - v.heading)) * 0.35;
      this.camYaw = dampAngle(this.camYaw, base + this.camOrbit, 5.5, dt);
      const dist = 6.6 + spd * 0.035;
      const fx = Math.sin(this.camYaw), fz = Math.cos(this.camYaw);
      this.camLook.set(v.x, v.y + 1.25, v.z);
      this.camPos.set(-fx * Math.cos(this.camPitch), -Math.sin(this.camPitch) + 0.17, -fz * Math.cos(this.camPitch)).normalize();
      const clear = this.colliders.rayDistance(this.camLook, this.camPos, dist);
      this.camPos.multiplyScalar(Math.max(1.5, clear - 0.3)).add(this.camLook);
      fov = 64 + clamp(spd - 12, 0, 30) * 0.45;
    } else {
      this.camYaw -= input.dx * sens;
      this.camPitch = clamp(this.camPitch - input.dy * sens, -1.1, 1.2);
      const aim = input.aim && !p.deadTimer;
      const fx = Math.sin(this.camYaw), fz = Math.cos(this.camYaw), cp = Math.cos(this.camPitch), sp = Math.sin(this.camPitch);
      const side = aim ? 0.62 : 0.55, back = aim ? 1.9 : 3.7;
      const head = new THREE.Vector3(p.x, p.y + 1.62, p.z);
      const shoulder = new THREE.Vector3(-fz * side, 0.08, fx * side);
      const sLen = shoulder.length();
      const sDir = shoulder.clone().divideScalar(sLen);
      shoulder.copy(sDir).multiplyScalar(Math.max(0, Math.min(sLen, this.colliders.rayDistance(head, sDir, sLen + 0.3) - 0.3))).add(head);
      const dir = new THREE.Vector3(-fx * cp, -sp, -fz * cp);
      const clear = this.colliders.rayDistance(shoulder, dir, back + 0.3);
      this.camPos.copy(shoulder).addScaledVector(dir, Math.max(0.3, clear - 0.3));
      this.camPos.y = Math.max(0.3, this.camPos.y);
      this.camLook.copy(this.camPos).add(new THREE.Vector3(fx * cp, sp, fz * cp));
      fov = aim ? 42 : input.down('ShiftLeft') && p.moving ? 68 : 62;
    }
    cam.position.copy(this.camPos);
    if (this.shake > 0.001) {
      cam.position.x += (Math.random() - 0.5) * this.shake * 0.35;
      cam.position.y += (Math.random() - 0.5) * this.shake * 0.35;
      this.shake = damp(this.shake, 0, 5, dt);
    }
    cam.lookAt(this.camLook);
    if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + dt * 1.8);
      const t = this.blend * this.blend * (3 - 2 * this.blend);
      const to = cam.quaternion.clone();
      cam.position.lerpVectors(this.camFrom, cam.position.clone(), t);
      cam.quaternion.slerpQuaternions(this.quatFrom, to, t);
    }
    cam.fov = damp(cam.fov, fov + this.recoil * 1.5, 10, dt);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    cam.getWorldDirection(this.aimDir);
  }
  step(dt) {
    this.clock += dt;
    const p = this.player;
    if (p.deadTimer) { p.deadTimer -= dt; if (p.deadTimer <= 0) { p.deadTimer = 0.001; this.finishRespawn(); } }
    this.updateCamera(dt);
    p.update(dt);
    this.focus.set(p.x, 0, p.z);
    this.traffic.update(dt);
    const arrestBefore = this.arrest;
    this.police.update(dt, this.camera);
    if (this.arrest === arrestBefore) this.arrest = 0;
    else if (this.arrest > 1.5) { this.arrest = 0; this.respawn('BUSTED'); }
    for (const v of this.vehicles) if (!v.driver && v !== p.vehicle && !this.traffic.cars.includes(v) && !this.police.cars.includes(v)) { v.input = { throttle: 0, steer: 0, handbrake: true }; v.drive(dt); }
    collideVehicles(this.vehicles, this);
    let screech = 0;
    for (const v of this.vehicles) {
      v.tickFuse(dt);
      v.sync(dt, this.camera);
      v.updateDamage(dt);
      if (v === p.vehicle || dist2(v.x, v.z, p.x, p.z) < 45) {
        const s = v.trackEffects(dt);
        if (v === p.vehicle || v.driver === 'cop') screech = Math.max(screech, s);
      }
    }
    this.pedestrians.update(dt, this.camera);
    this.combat.update(dt);
    p.pose(dt, this.camera, this.aimDir, this.combat.current);
    this.wanted.update(dt);
    this.missions.update(dt);
    this.effects.update(dt);
    this.sky.update(dt, this.focus);
    this.rain.update(dt, this.camera.position, this.sky.rain);
    this.audio.rain(this.sky.rain);
    this.destructibles.update(dt);
    this.city.update(dt, this.sky.night);
    this.city.cull(this.camera.position.x, this.camera.position.z, this.lite);
    nightLights(this.sky.night);
    const car = p.vehicle;
    this.headlights.forEach((l, i) => {
      l.intensity = car && !car.dead ? 15 + this.sky.night * 600 : 0;
      if (!car) return;
      const a = car.local(i ? -0.7 : 0.7, 2.3), b = car.local(i ? -1.1 : 1.1, 18);
      l.position.set(a.x, car.y + 1.5, a.z); l.target.position.set(b.x, 0, b.z);
    });
    this.engineInfo = this.audio.engine(!!car && !car.dead, car ? car.speed : 0, car ? Math.abs(car.input.throttle) : 0);
    this.audio.screech(screech);
    this.audio.ambience(this.sky.night, clamp(1 - (SEA_X - p.x) / 70, 0, 1));
    this.audio.listener = { x: p.x, z: p.z, yaw: this.camYaw };
    this.hud.update(dt);
    this.input.endFrame();
  }
  render() {
    const cam = this.camera;
    if (this.lite) {
      this.effects.setScale(innerHeight * this.pixelRatio, cam.fov);
      this.renderer.render(this.scene, cam);
      return;
    }
    if (this.reflectOn) this.reflection.render(cam, this.city.reflectionHidden);
    this.effects.setScale(innerHeight * this.pixelRatio, cam.fov);
    const sun = this.sky.sunDir.clone().multiplyScalar(500).add(cam.position).project(cam);
    const facing = clamp((this.sky.sunDir.dot(this.aimDir) - 0.35) * 2, 0, 1);
    this.sunPass.uniforms.uSun.value.set(sun.x * 0.5 + 0.5, sun.y * 0.5 + 0.5);
    this.sunPass.uniforms.uStrength.value = this.quality === 'low' ? 0 : facing * (1 - this.sky.night) * (1 - this.sky.rain) * (0.4 + this.sky.golden * 0.3);
    this.sunPass.uniforms.uColor.value.copy(this.sky.uniforms.uSunColor.value);
    this.sunPass.uniforms.uGold.value = this.sky.golden;
    this.composer.render();
  }
  adapt(dt) {
    this.frameTimes.push(dt);
    const total = this.frameTimes.reduce((a, b) => a + b, 0);
    if (total < 3 || this.frameTimes.length < 8) return;
    const avg = total / this.frameTimes.length;
    this.frameTimes.length = 0;
    $('fps').textContent = `${Math.round(1 / avg)} fps`;
    if (avg > 1 / 50 && this.quality === 'low' && this.pixelRatio > 0.7) { this.pixelRatio = Math.max(0.7, this.pixelRatio - 0.15); this.resize(); }
    else if (avg > 1 / 42 && this.quality !== 'low') this.setQuality(this.quality === 'high' ? 'medium' : 'low');
  }
  frame(now) {
    const raw = (now - this.last) / 1000;
    this.last = now;
    if (!this.running) return;
    let dt = Math.min(raw, 0.05);
    if (this.slow > 0) { this.slow -= dt; dt *= 0.35; }
    try {
      this.step(dt);
      this.render();
    } catch (err) {
      this.input.endFrame();
      if (++this.errors === 1) { console.error(err); this.hud.message('Recovered from a glitch'); }
    }
    if (raw < 1) this.adapt(raw);
  }
}

const game = new Game();
window.game = game;
game.init().catch(err => {
  console.error(err);
  game.fail(`The game could not start: ${err.message}.`);
});
