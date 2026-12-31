import { ROADS, ROAD_W, EDGE, SEA_X, roadCoord } from '../config.js';
import { WEAPONS } from '../systems/combat.js';
import { blockRect } from '../world/city.js';
import { clamp } from '../core/utils.js';

const $ = id => document.getElementById(id);
const ICONS = {
  pistol: '<path d="M6 8h44v9H36l-3 4h-6l-4 15H11l4-16-6-3z"/>',
  rifle: '<path d="M2 17l12-4h8V8h16v5h24v4H46v4h-7l4 13h-7l-6-13h-6l-3 10h-7l2-10-14 6z"/>'
};

export class Hud {
  constructor(game) {
    this.game = game;
    this.map = $('minimap').getContext('2d');
    this.speedo = $('speedo').getContext('2d');
    this.cache = {};
    this.messageTimer = 0; this.hurt = 0; this.marker = 0; this.mapClock = 0;
  }
  set(id, value, prop = 'textContent') {
    const key = id + prop;
    if (this.cache[key] === value) return;
    this.cache[key] = value;
    if (prop === 'width') $(id).style.width = value;
    else $(id)[prop] = value;
  }
  message(text) { this.set('message', text); this.messageTimer = 3.2; $('message').classList.add('show'); }
  damage() { this.hurt = 1; }
  hitMarker() { this.marker = 0.15; }
  banner(text) { this.set('banner', text); $('banner').classList.toggle('show', !!text); }
  update(dt) {
    const g = this.game, p = g.player, c = g.combat;
    this.set('healthBar', `${Math.round(p.health)}%`, 'width');
    this.set('armorBar', `${Math.round(p.armor)}%`, 'width');
    this.set('money', `$${p.money.toLocaleString('en-US')}`);
    this.set('weaponName', WEAPONS[c.current].name);
    this.set('weaponIcon', ICONS[c.current], 'innerHTML');
    this.set('ammo', c.reloading ? 'Reloading' : `${c.ammo[c.current].mag} / ${c.ammo[c.current].reserve}`);
    const stars = g.wanted.stars, blink = g.wanted.evading && Math.floor(g.clock * 4) % 2;
    this.set('stars', Array.from({ length: 5 }, (_, i) => `<span class="${i < stars && !blink ? 'on' : ''}">★</span>`).join(''), 'innerHTML');
    this.set('objective', g.missions.text);
    const hh = Math.floor(g.sky.hour), mm = Math.floor((g.sky.hour % 1) * 6) * 10;
    this.set('clock', `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`);
    let prompt = '';
    if (!p.vehicle && !p.deadTimer && p.nearestVehicle()) prompt = g.touch ? 'Tap CAR to get in' : 'Press F to get in';
    this.set('prompt', prompt);
    this.messageTimer -= dt;
    if (this.messageTimer <= 0) $('message').classList.remove('show');
    this.hurt = Math.max(0, this.hurt - dt * 1.8);
    this.marker = Math.max(0, this.marker - dt);
    $('vignette').style.opacity = Math.max(this.hurt * 0.9, p.health < 30 ? 0.45 : 0);
    const cross = $('crosshair');
    cross.style.display = p.vehicle || p.deadTimer ? 'none' : 'block';
    cross.style.setProperty('--gap', `${(g.input.aim ? 3 : 6) + c.bloom * 9}px`);
    cross.classList.toggle('hit', this.marker > 0);
    $('speedWrap').style.display = p.vehicle ? 'block' : 'none';
    if (p.vehicle) this.drawSpeedo(p.vehicle);
    this.mapClock -= dt;
    if (this.mapClock <= 0) { this.mapClock = 0.05; this.drawMap(); }
  }
  drawSpeedo(v) {
    const g = this.speedo, mph = Math.abs(v.speed) * 2.237, info = this.game.engineInfo ?? { gear: 1, rpm: 0 };
    g.clearRect(0, 0, 220, 220);
    g.save(); g.translate(110, 110);
    g.fillStyle = 'rgba(8,10,16,0.55)'; g.beginPath(); g.arc(0, 0, 100, 0, 7); g.fill();
    const a0 = Math.PI * 0.75, span = Math.PI * 1.5;
    g.lineWidth = 7; g.lineCap = 'round';
    g.strokeStyle = 'rgba(255,255,255,0.14)'; g.beginPath(); g.arc(0, 0, 88, a0, a0 + span); g.stroke();
    const k = clamp(mph / 110, 0, 1);
    g.strokeStyle = k > 0.8 ? '#ff4d5e' : '#35e6d0'; g.beginPath(); g.arc(0, 0, 88, a0, a0 + span * k + 0.001); g.stroke();
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = 'bold 52px system-ui';
    g.fillText(Math.round(mph), 0, 10);
    g.font = '13px system-ui'; g.fillStyle = '#a9b4c2'; g.fillText('MPH', 0, 30);
    g.fillText(v.speed < -0.5 ? 'GEAR R' : `GEAR ${info.gear}`, 0, 52);
    g.fillStyle = 'rgba(255,255,255,0.15)'; g.fillRect(-40, 66, 80, 7);
    g.fillStyle = v.health > 50 ? '#7dff9a' : v.health > 25 ? '#ffc23c' : '#ff4d5e';
    g.fillRect(-40, 66, 80 * clamp(v.health / 100, 0, 1), 7);
    g.restore();
  }
  drawMap() {
    const g = this.map, game = this.game, p = game.player, S = 220, scale = 1.15;
    const heading = game.camYaw;
    g.save();
    g.clearRect(0, 0, S, S);
    g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 3, 0, 7); g.clip();
    g.fillStyle = '#1b222c'; g.fillRect(0, 0, S, S);
    g.translate(S / 2, S / 2);
    g.rotate(heading - Math.PI);
    g.scale(scale, scale);
    g.translate(-p.x, -p.z);
    g.fillStyle = '#17536b'; g.fillRect(SEA_X, -500, 500, 1000);
    g.fillStyle = '#8b7a58'; g.fillRect(EDGE + 9, -500, SEA_X - EDGE - 9, 1000);
    g.fillStyle = '#596373';
    for (let i = 0; i < ROADS; i++) {
      const c = roadCoord(i) - ROAD_W / 2;
      g.fillRect(c, -EDGE, ROAD_W, EDGE * 2); g.fillRect(-EDGE, c, EDGE * 2, ROAD_W);
    }
    g.fillStyle = '#2a3340';
    for (let i = 0; i < ROADS - 1; i++) for (let j = 0; j < ROADS - 1; j++) {
      const r = blockRect(i, j);
      g.fillRect(r.x0 + 4, r.z0 + 4, r.x1 - r.x0 - 8, r.z1 - r.z0 - 8);
    }
    g.fillStyle = 'rgba(255,255,255,0.45)';
    for (const q of game.pedestrians.list) if (!q.down) g.fillRect(q.x - 0.7, q.z - 0.7, 1.4, 1.4);
    for (const car of game.police.cars) {
      if (car.dead || !game.wanted.stars) continue;
      g.fillStyle = 'rgba(80,140,255,0.22)';
      g.beginPath(); g.moveTo(car.x, car.z);
      g.arc(car.x, car.z, 30, Math.PI / 2 - car.heading - 0.55, Math.PI / 2 - car.heading + 0.55);
      g.fill();
      g.fillStyle = Math.floor(game.clock * 5) % 2 ? '#ff3b4e' : '#3b7bff';
      g.beginPath(); g.arc(car.x, car.z, 3.6, 0, 7); g.fill();
    }
    for (const o of game.police.pool) if (o.active && !o.down) { g.fillStyle = '#5c8dff'; g.beginPath(); g.arc(o.x, o.z, 2.2, 0, 7); g.fill(); }
    for (const item of game.missions.pickups) if (item.wait <= 0) {
      g.fillStyle = { health: '#3cff7a', armor: '#3fa9ff', ammo: '#ffc23c' }[item.type];
      g.fillRect(item.mesh.position.x - 2, item.mesh.position.z - 2, 4, 4);
    }
    g.restore();
    const dot = (wx, wz, color, r) => {
      const dx = (wx - p.x) * scale, dz = (wz - p.z) * scale, a = heading - Math.PI;
      let x = dx * Math.cos(a) - dz * Math.sin(a), y = dx * Math.sin(a) + dz * Math.cos(a);
      const d = Math.hypot(x, y), max = S / 2 - 12;
      if (d > max) { x *= max / d; y *= max / d; }
      g.fillStyle = color; g.strokeStyle = '#000'; g.lineWidth = 2;
      g.beginPath(); g.arc(S / 2 + x, S / 2 + y, r, 0, 7); g.stroke(); g.fill();
    };
    dot(game.missions.target.x, game.missions.target.z, '#ffc933', 6.5);
    dot(p.x, p.z - 10000, '#fff', 4);
    const face = p.vehicle ? p.vehicle.heading : p.heading;
    g.save(); g.translate(S / 2, S / 2); g.rotate(heading - face);
    g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, -10); g.lineTo(7, 8); g.lineTo(0, 4); g.lineTo(-7, 8); g.closePath(); g.stroke(); g.fill();
    g.restore();
  }
}
