import { clamp } from '../core/utils.js';

export function setupTouch(input, onPause) {
  const layer = document.getElementById('touch');
  layer.hidden = false;
  const stick = document.getElementById('stick'), knob = stick.firstElementChild;
  let stickId = null, lookId = null, lastX = 0, lastY = 0;
  const moveStick = t => {
    const r = stick.getBoundingClientRect();
    let x = (t.clientX - r.left - r.width / 2) / (r.width / 2), y = (t.clientY - r.top - r.height / 2) / (r.height / 2);
    const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
    input.stick.x = x; input.stick.y = -y;
    knob.style.transform = `translate(${x * 34}px, ${y * 34}px)`;
    if (l > 1.15 && y < -0.7) input.keys.add('ShiftLeft'); else input.keys.delete('ShiftLeft');
  };
  const down = (e, fn) => { e.preventDefault(); fn(); };
  stick.addEventListener('pointerdown', e => down(e, () => { stickId = e.pointerId; stick.setPointerCapture(e.pointerId); moveStick(e); }));
  stick.addEventListener('pointermove', e => { if (e.pointerId === stickId) moveStick(e); });
  for (const type of ['pointerup', 'pointercancel']) stick.addEventListener(type, () => {
    stickId = null; input.stick.x = input.stick.y = 0; knob.style.transform = ''; input.keys.delete('ShiftLeft');
  });
  const look = document.getElementById('look');
  const drag = e => {
    input.dx += clamp(e.clientX - lastX, -60, 60) * 2.2; input.dy += clamp(e.clientY - lastY, -60, 60) * 2.2;
    lastX = e.clientX; lastY = e.clientY;
  };
  look.addEventListener('pointerdown', e => down(e, () => { lookId = e.pointerId; look.setPointerCapture(e.pointerId); lastX = e.clientX; lastY = e.clientY; }));
  look.addEventListener('pointermove', e => { if (e.pointerId === lookId) drag(e); });
  for (const button of layer.querySelectorAll('button')) {
    const { key, act } = button.dataset;
    let px = 0, py = 0;
    button.addEventListener('pointerdown', e => down(e, () => {
      button.setPointerCapture(e.pointerId); button.classList.add('on');
      px = e.clientX; py = e.clientY;
      if (act === 'fire') { input.fire = true; input.fireTap = true; }
      else if (act === 'aim') input.aim = !input.aim;
      else if (act === 'pause') onPause();
      else { input.keys.add(key); input.pressed.add(key); }
      button.classList.toggle('held', act === 'aim' && input.aim);
    }));
    button.addEventListener('pointermove', e => {
      if (act !== 'fire' || !input.fire) return;
      input.dx += clamp(e.clientX - px, -60, 60) * 2.2; input.dy += clamp(e.clientY - py, -60, 60) * 2.2; px = e.clientX; py = e.clientY;
    });
    for (const type of ['pointerup', 'pointercancel']) button.addEventListener(type, () => {
      button.classList.remove('on');
      if (act === 'fire') input.fire = false; else if (key) input.keys.delete(key);
    });
  }
}
