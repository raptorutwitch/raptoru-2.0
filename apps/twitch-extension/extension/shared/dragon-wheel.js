// Dragon — the colour wheel of the viewers' module (shared/dragon.js). Hue around, saturation from the white centre to
// the edge, brightness on a slider: the HSV model, so the wheel is two CSS gradients (exact: a linear blend from white to
// the pure hue) and brightness a CSS filter. Pointer events with `touch-action: none`: a finger drags the colour on the
// Twitch mobile app without scrolling the page (no <input type="color">: the mobile web view does not always open it).
// Keyboard: ← → hue, ↑ ↓ saturation.

const hex2 = (v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
/** Pure: hue 0–360, saturation and value 0–100 → `#rrggbb`. */
export function hsvHex(h, s, v) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return (v / 100) * (1 - (s / 100) * Math.max(0, Math.min(k, 4 - k, 1))) * 255;
  };
  return `#${hex2(f(5))}${hex2(f(3))}${hex2(f(1))}`;
}
/** Pure: `#rrggbb` → `[h, s, v]` (whole numbers; a grey has hue 0). */
export function hexHsv(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [Math.round((h * 60 + 360) % 360), Math.round(max ? (d / max) * 100 : 0), Math.round(max * 100)];
}
/** Pure: a point (x, y from the wheel's centre, y down) of a wheel of radius r → `[hue, saturation]` (beyond: the edge). */
export function wheelHs(x, y, r) {
  return [Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360) % 360, Math.round(Math.min(1, Math.hypot(x, y) / r) * 100)];
}

/**
 * The wheel and its brightness slider. `onInput(hsv)` on every change by the viewer; `set(hsv)` shows a colour without
 * calling it. Its own classes (rp-dragon__wheel…, modules/dragon/dragon.css).
 */
export function createDragonWheel({ document, onInput }) {
  const node = document.createElement('div');
  node.className = 'rp-dragon__picker';
  node.innerHTML = `<div class="rp-dragon__wheel"><span class="rp-dragon__disc"></span><span class="rp-dragon__thumb" role="slider" tabindex="0" aria-label="Roue des couleurs : teinte (gauche, droite) et saturation (haut, bas)" aria-valuemin="0" aria-valuemax="359"></span></div>
    <div class="rp-dragon__tune"><label class="rp-dragon__bright"><span>Saturation</span><input type="range" min="0" max="100" step="1" data-k="1" aria-label="Saturation"></label>
    <label class="rp-dragon__bright"><span>Luminosité</span><input type="range" min="8" max="100" step="1" data-k="2" aria-label="Luminosité"></label></div>`;
  const wheel = node.querySelector('.rp-dragon__wheel');
  const disc = node.querySelector('.rp-dragon__disc');
  const thumb = node.querySelector('.rp-dragon__thumb');
  const sat = node.querySelector('input[data-k="1"]');
  const bright = node.querySelector('input[data-k="2"]');
  let hsv = [0, 0, 100];

  const show = () => {
    const [h, s, v] = hsv;
    const a = (h * Math.PI) / 180;
    thumb.style.left = `${50 + Math.cos(a) * (s / 2)}%`;
    thumb.style.top = `${50 + Math.sin(a) * (s / 2)}%`;
    thumb.style.background = hsvHex(h, s, v);
    thumb.setAttribute('aria-valuenow', String(h));
    thumb.setAttribute('aria-valuetext', `teinte ${h}°, saturation ${s} %, luminosité ${v} %`);
    disc.style.filter = `brightness(${v / 100})`;
    bright.value = String(v);
    bright.style.setProperty('--rp-dragon-bright', `linear-gradient(90deg, #000, ${hsvHex(h, s, 100)})`);
    sat.value = String(s);
    sat.style.setProperty('--rp-dragon-bright', `linear-gradient(90deg, ${hsvHex(h, 0, v)}, ${hsvHex(h, 100, v)})`);
  };
  const change = (next) => {
    hsv = next;
    show();
    onInput(hsv);
  };
  const pick = (e) => {
    const r = wheel.getBoundingClientRect();
    const [h, s] = wheelHs(e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2, r.width / 2);
    change([h, s, hsv[2]]);
  };
  wheel.addEventListener('pointerdown', (e) => {
    wheel.setPointerCapture?.(e.pointerId);
    thumb.focus({ preventScroll: true });
    pick(e);
    e.preventDefault();
  });
  wheel.addEventListener('pointermove', (e) => {
    if (wheel.hasPointerCapture?.(e.pointerId)) pick(e);
  });
  thumb.addEventListener('keydown', (e) => {
    const [h, s, v] = hsv;
    const step = e.shiftKey ? 15 : 5;
    const keys = {
      ArrowLeft: [(h + 360 - step) % 360, s],
      ArrowRight: [(h + step) % 360, s],
      ArrowDown: [h, Math.max(0, s - step)],
      ArrowUp: [h, Math.min(100, s + step)],
    };
    if (!keys[e.key]) return;
    e.preventDefault();
    change([...keys[e.key], v]);
  });
  for (const input of [sat, bright])
    input.addEventListener('input', (e) => {
      e.stopPropagation();
      const next = [...hsv];
      next[Number(input.dataset.k)] = Number(input.value);
      change(next);
    });
  show();
  return {
    node,
    set(next) {
      hsv = next;
      show();
    },
  };
}
