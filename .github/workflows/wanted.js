import { clamp } from '../core/utils.js';

export class Wanted {
  constructor(game) { this.game = game; this.heat = 0; this.stars = 0; this.hidden = 0; this.evading = false; }
  crime(amount, label) {
    if (!amount) return;
    const before = this.stars;
    const floor = amount >= 1 ? Math.floor(amount) : 0;
    this.heat = clamp(Math.max(this.heat + (this.stars || amount < 1 ? amount * 0.6 : 0), floor, this.stars ? this.stars : 0), 0, 5);
    this.stars = Math.floor(this.heat + 1e-6);
    this.hidden = 0; this.evading = false;
    if (this.stars > before) { this.game.hud.message(`${label}: wanted level ${this.stars}`); this.game.audio.beep(660, 0.25); }
  }
  clear() { this.heat = 0; this.stars = 0; this.hidden = 0; this.evading = false; }
  update(dt) {
    if (!this.stars) { this.heat = Math.max(0, this.heat - dt * 0.02); return; }
    if (this.game.police.seesPlayer()) { this.hidden = 0; this.evading = false; return; }
    this.hidden += dt;
    this.evading = this.hidden > 4;
    if (this.hidden > 9 + this.stars * 4) {
      this.clear();
      this.game.hud.message('You lost the police');
      this.game.audio.beep(880, 0.3);
    }
  }
}
