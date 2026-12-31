import { clamp } from './utils.js';

export class AudioEngine {
  constructor() { this.ctx = null; this.muted = false; this.listener = { x: 0, z: 0, yaw: 0 }; }
  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.gain.value = 0.6;
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(ctx.destination);
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    this.engineGain = this.gain(0);
    this.engineFilter = ctx.createBiquadFilter(); this.engineFilter.type = 'lowpass'; this.engineFilter.frequency.value = 600;
    this.engineFilter.connect(this.engineGain);
    this.engineOsc = [['sawtooth', 1, 0.5], ['square', 0.5, 0.35], ['triangle', 2.01, 0.25]].map(([type, mult, level]) => {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = 50 * mult;
      const g = ctx.createGain(); g.gain.value = level;
      o.connect(g).connect(this.engineFilter); o.start();
      return { o, mult };
    });

    this.screechGain = this.gain(0);
    this.loop('bandpass', 2100, 9, this.screechGain);
    this.ambGain = this.gain(0.05);
    this.loop('lowpass', 420, 0.5, this.ambGain);
    this.surfGain = this.gain(0);
    this.loop('bandpass', 700, 0.6, this.surfGain);

    this.rainGain = this.gain(0);
    this.loop('highpass', 2600, 0.4, this.rainGain);
    this.sirenGain = this.gain(0);
    this.sirenPan = ctx.createStereoPanner();
    this.sirenGain.disconnect(); this.sirenGain.connect(this.sirenPan).connect(this.master);
    const siren = ctx.createOscillator(); siren.type = 'sawtooth'; siren.frequency.value = 900;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.42;
    const depth = ctx.createGain(); depth.gain.value = 320;
    lfo.connect(depth).connect(siren.frequency);
    const tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 2200;
    siren.connect(tone).connect(this.sirenGain);
    siren.start(); lfo.start();
  }
  gain(v) { const g = this.ctx.createGain(); g.gain.value = v; g.connect(this.master); return g; }
  loop(type, freq, q, out) {
    const src = this.ctx.createBufferSource(); src.buffer = this.noise; src.loop = true;
    const f = this.ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    src.connect(f).connect(out); src.start(0, Math.random());
  }
  set(param, v, t = 0.08) { param.setTargetAtTime(v, this.ctx.currentTime, t); }
  engine(on, speed, throttle) {
    if (!this.ctx) return;
    const s = Math.abs(speed), gears = [0, 11, 20, 30, 41, 62];
    let g = 1; while (g < 5 && s > gears[g]) g++;
    const rpm = clamp((s - gears[g - 1]) / (gears[g] - gears[g - 1]), 0, 1);
    const freq = 42 + rpm * 70 + g * 7 + throttle * 8;
    for (const { o, mult } of this.engineOsc) this.set(o.frequency, freq * mult, 0.05);
    this.set(this.engineFilter.frequency, 350 + rpm * 900 + throttle * 600);
    this.set(this.engineGain.gain, on ? 0.11 + throttle * 0.08 : 0);
    return { gear: g, rpm };
  }
  screech(v) { if (this.ctx) this.set(this.screechGain.gain, clamp(v, 0, 1) * 0.16, 0.05); }
  spatial(x, z) {
    const dx = x - this.listener.x, dz = z - this.listener.z, d = Math.hypot(dx, dz);
    const right = d > 0.1 ? (-dx * Math.cos(this.listener.yaw) + dz * Math.sin(this.listener.yaw)) / d : 0;
    return { vol: 1 / (1 + d * 0.06), pan: clamp(right, -0.9, 0.9) };
  }
  siren(source) {
    if (!this.ctx) return;
    if (!source) { this.set(this.sirenGain.gain, 0, 0.2); return; }
    const s = this.spatial(source.x, source.z);
    this.set(this.sirenGain.gain, s.vol * 0.2, 0.15);
    this.set(this.sirenPan.pan, s.pan, 0.15);
  }
  ambience(night, seaNear) {
    if (!this.ctx) return;
    this.set(this.ambGain.gain, 0.07 - night * 0.03, 1);
    this.set(this.surfGain.gain, seaNear * (0.05 + 0.03 * Math.sin(this.ctx.currentTime * 0.7)), 0.5);
  }
  burst({ freq = 1200, q = 0.7, dur = 0.2, vol = 0.5, type = 'lowpass', sweep = 0.3, at }) {
    if (!this.ctx) return;
    const s = at ? this.spatial(at.x, at.z) : { vol: 1, pan: 0 };
    if (s.vol * vol < 0.015) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource(); src.buffer = this.noise;
    const f = this.ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(Math.max(60, freq * sweep), t + dur);
    const g = this.ctx.createGain(); g.gain.setValueAtTime(vol * s.vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    const p = this.ctx.createStereoPanner(); p.pan.value = s.pan;
    src.connect(f).connect(g).connect(p).connect(this.master);
    src.start(t, Math.random()); src.stop(t + dur);
  }
  thump(freq, dur, vol, at) {
    if (!this.ctx) return;
    const s = at ? this.spatial(at.x, at.z) : { vol: 1 };
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator(); o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(30, t + dur);
    const g = this.ctx.createGain(); g.gain.setValueAtTime(vol * s.vol + 0.0001, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + dur);
  }
  rain(amount) { if (this.ctx) this.set(this.rainGain.gain, amount * 0.07, 0.6); }
  horn(at) {
    if (!this.ctx) return;
    const s = at ? this.spatial(at.x, at.z) : { vol: 1, pan: 0 };
    if (s.vol < 0.12) return;
    const t = this.ctx.currentTime, g = this.ctx.createGain(), p = this.ctx.createStereoPanner(), f = this.ctx.createBiquadFilter();
    p.pan.value = s.pan; f.type = 'lowpass'; f.frequency.value = 1800;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.13 * s.vol, t + 0.02); g.gain.setValueAtTime(0.13 * s.vol, t + 0.3); g.gain.linearRampToValueAtTime(0.0001, t + 0.38);
    g.connect(f).connect(p).connect(this.master);
    for (const freq of [370, 466]) { const o = this.ctx.createOscillator(); o.type = 'square'; o.frequency.value = freq; o.connect(g); o.start(t); o.stop(t + 0.4); }
  }
  gunshot(rifle, at) { this.burst({ freq: rifle ? 3800 : 5200, dur: rifle ? 0.22 : 0.17, vol: 0.55, at }); this.thump(rifle ? 130 : 180, 0.12, 0.5, at); }
  crash(power, at) { this.burst({ freq: 2500, dur: 0.15 + power * 0.3, vol: 0.2 + power * 0.5, at }); this.thump(90, 0.25, power * 0.6, at); }
  explosion(at) { this.burst({ freq: 1800, dur: 1.6, vol: 1, sweep: 0.05, at }); this.thump(75, 0.9, 1, at); }
  beep(freq, dur = 0.12) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, o = this.ctx.createOscillator(), g = this.gain(0);
    o.frequency.value = freq; g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); o.start(t); o.stop(t + dur);
  }
  suspend() { this.ctx?.suspend(); }
}
