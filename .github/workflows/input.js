export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.pressed = new Set();
    this.dx = 0; this.dy = 0;
    this.fire = false; this.aim = false; this.fireTap = false;
    this.stick = { x: 0, y: 0 };
    this.enabled = false;
    this.dragging = false;
    this.onPause = () => {};
    addEventListener('keydown', e => {
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
      if (e.code === 'KeyP' || (e.code === 'Escape' && !document.pointerLockElement)) this.onPause();
      if (!this.enabled) return;
      if (!e.repeat) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => this.reset());
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('mousedown', e => {
      if (!this.enabled) return;
      if (!document.pointerLockElement) { this.lock(); this.dragging = true; }
      if (e.button === 0) { this.fire = true; this.fireTap = true; }
      if (e.button === 2) this.aim = true;
    });
    addEventListener('mouseup', e => {
      if (e.button === 0) this.fire = false;
      if (e.button === 2) this.aim = false;
      this.dragging = false;
    });
    addEventListener('mousemove', e => {
      if (this.enabled && (document.pointerLockElement === canvas || this.dragging)) { this.dx += e.movementX; this.dy += e.movementY; }
    });
    addEventListener('wheel', () => { if (this.enabled) this.pressed.add('KeyQ'); }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement && this.enabled && this.wasLocked) this.onPause();
      this.wasLocked = !!document.pointerLockElement;
    });
  }
  lock() {
    try {
      const p = this.canvas.requestPointerLock?.();
      p?.catch?.(() => {});
    } catch { this.dragging = true; }
  }
  reset() { this.keys.clear(); this.pressed.clear(); this.fire = this.aim = this.fireTap = false; this.stick.x = this.stick.y = 0; }
  down(...codes) { return codes.some(c => this.keys.has(c)); }
  hit(...codes) { return codes.some(c => this.pressed.has(c)); }
  axisX() { return (this.down('KeyD', 'ArrowRight') ? 1 : 0) - (this.down('KeyA', 'ArrowLeft') ? 1 : 0) + this.stick.x; }
  axisY() { return (this.down('KeyW', 'ArrowUp') ? 1 : 0) - (this.down('KeyS', 'ArrowDown') ? 1 : 0) + this.stick.y; }
  endFrame() { this.pressed.clear(); this.dx = this.dy = 0; this.fireTap = false; }
}
