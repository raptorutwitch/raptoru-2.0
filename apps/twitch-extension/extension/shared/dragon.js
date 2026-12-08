// Dragon — the viewers' colours (Core module `dragon`, docs/DRAGON_OVERLAY.md § 11). The viewer composes a combination
// (the dragon's two colours, its line and halo, the webcam frame's two colours, solid or animated gradient) on a
// preview drawn by the real engine, then applies it to the stream's overlay for Jetons. ONE cooldown for the whole
// channel: the time left comes from the server. Sliders, not <input type="color">: the Twitch mobile app's web view
// does not always open the system's colour dialog.

import { registerViewerModule } from './module-registry.js';
import { createPurchaseButton } from './purchase.js';

export const DEFAULT_PALETTE = {
  color1: '#7dede3',
  color2: '#db93ff',
  line: '#ffffff',
  mode: 'gradient',
  frame1: '#7dede3',
  frame2: '#db93ff',
  frameMode: 'gradient',
};
const SLOTS = [
  ['color1', 'Dragon 1'],
  ['color2', 'Dragon 2'],
  ['line', 'Trait et halo'],
  ['frame1', 'Cadre 1'],
  ['frame2', 'Cadre 2'],
];

const hex2 = (v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
/** Pure: hue 0–360, saturation and lightness 0–100 → `#rrggbb`. */
export function hslHex(h, s, l) {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return (l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255;
  };
  return `#${hex2(f(0))}${hex2(f(8))}${hex2(f(4))}`;
}
/** Pure: `#rrggbb` → `[h, s, l]` (whole numbers). */
export function hexHsl(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  return [Math.round((h * 60 + 360) % 360), Math.round(s * 100), Math.round(l * 100)];
}
/** Pure: `mm:ss` left of the shared cooldown. */
export function cooldownText(ms) {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
const HEX = /^#[0-9a-f]{6}$/;
/** Pure: a palette from the server over the defaults (anything odd falls back). */
export function cleanPalette(p) {
  const out = { ...DEFAULT_PALETTE };
  for (const [k] of SLOTS) if (typeof p?.[k] === 'string' && HEX.test(p[k])) out[k] = p[k];
  for (const k of ['mode', 'frameMode']) if (p?.[k] === 'solid' || p?.[k] === 'gradient') out[k] = p[k];
  return out;
}

export function createDragonView({ document, client, module }) {
  const node = document.createElement('section');
  node.className = 'rp-module rp-dragon';
  node.innerHTML = `<link rel="stylesheet" href="modules/dragon/dragon.css">
    <div class="rp-dragon__stage"><canvas width="640" height="360" data-slot="canvas"></canvas><p class="rp-dragon__wait" data-slot="wait">Aperçu en préparation…</p></div>
    <div class="rp-dragon__slots" data-slot="slots" role="tablist" aria-label="Couleur à régler"></div>
    <div class="rp-dragon__sliders">
      <label><span>Teinte</span><input type="range" min="0" max="359" step="1" data-hsl="0" aria-label="Teinte"></label>
      <label><span>Saturation</span><input type="range" min="0" max="100" step="1" data-hsl="1" aria-label="Saturation"></label>
      <label><span>Luminosité</span><input type="range" min="5" max="100" step="1" data-hsl="2" aria-label="Luminosité"></label>
    </div>
    <div class="rp-dragon__modes">
      <label><input type="checkbox" data-mode="mode"><span>Dragon en dégradé animé</span></label>
      <label><input type="checkbox" data-mode="frameMode"><span>Cadre en dégradé animé</span></label>
    </div>
    <div class="rp-dragon__actions"><button type="button" class="rp-dragon__reset" data-slot="reset">Réinitialiser</button><div data-slot="buy"></div></div>
    <p class="rp-feedback" data-slot="cool" role="status"></p>
    <p class="rp-feedback" data-slot="msg" role="status"></p>`;
  const $ = (s) => node.querySelector(`[data-slot="${s}"]`);
  let base = { ...DEFAULT_PALETTE }; // what « Réinitialiser » goes back to: the last combination applied on stream
  let palette = { ...base };
  let touched = false;
  let active = 'color1';
  let stopped = false;
  let timer = null;
  let preview = null;
  let kitVersion = null;
  let action = null;
  let coolUntil = 0;

  const draw = () => {
    $('slots').innerHTML = SLOTS.filter(
      ([k]) => !(k === 'color2' && palette.mode === 'solid') && !(k === 'frame2' && palette.frameMode === 'solid'),
    )
      .map(
        ([k, label]) =>
          `<button type="button" role="tab" aria-selected="${k === active}" class="rp-dragon__slot${k === active ? ' is-on' : ''}" data-color="${k}"><i style="background:${palette[k]}"></i><span>${label}</span></button>`,
      )
      .join('');
    const hsl = hexHsl(palette[active]);
    node.querySelectorAll('[data-hsl]').forEach((el) => {
      el.value = String(hsl[Number(el.dataset.hsl)]);
    });
    node.querySelectorAll('[data-mode]').forEach((el) => {
      el.checked = palette[el.dataset.mode] === 'gradient';
    });
  };
  const drawBuy = () => {
    const left = coolUntil - Date.now();
    const cooling = left > 0;
    buy.update({
      label: action?.label ?? 'Appliquer au dragon',
      price: action?.price ?? 0,
      available: !!action?.available && !cooling,
      reason: cooling ? null : (action?.unavailable_reason ?? null),
    });
    node.classList.toggle('is-cooling', cooling); // the countdown below says why: no second message under the button
    $('cool').textContent = cooling
      ? `Un changement vient d’avoir lieu : prochain possible dans ${cooldownText(left)} (pour tout le monde).`
      : '';
  };

  const loadKit = async (version) => {
    if (!version || version === kitVersion || typeof client.moduleAsset !== 'function') return;
    kitVersion = version;
    try {
      const out = await client.moduleAsset(module.id, 'kit');
      const kit = await (await import('./dragon-preview.js')).inflateKit(out.parts);
      if (stopped) return;
      preview?.stop();
      const { mountDragonPreview } = await import('./dragon-preview.js');
      preview = mountDragonPreview($('canvas'), kit, () => palette);
      $('wait').hidden = true;
    } catch {
      // No WebGL 2 here, or the kit not sent yet: the colours stay usable, said plainly.
      kitVersion = null;
      $('wait').textContent = 'Aperçu indisponible sur cet appareil : les pastilles montrent tes couleurs.';
    }
  };

  const refresh = async () => {
    try {
      const s = await client.moduleState(module.id);
      action = s.actions?.find((x) => x.name === 'appliquer') ?? null;
      coolUntil = Date.now() + (s.state?.retry_after_ms ?? 0);
      base = cleanPalette(s.state?.palette);
      if (!touched) {
        palette = { ...base };
        draw();
      }
      drawBuy();
      void loadKit(s.state?.kit_version);
    } catch {
      action = null;
      drawBuy();
    }
  };

  const buy = createPurchaseButton({
    document,
    run: (key, price) => client.moduleAct(module.id, 'appliquer', palette, key, price),
    onResult: (r) => {
      if (r.ok) {
        touched = false;
        $('msg').textContent = 'C’est parti : les couleurs changent sur le stream dans quelques secondes.';
        node.dispatchEvent(new globalThis.CustomEvent('jdm:host-refresh', { bubbles: true, composed: true }));
      } else if (r.error?.code === 'global_cooldown') {
        // Someone was faster: nothing was debited.
        coolUntil = Date.now() + (r.error.retry_after_ms ?? r.error.details?.retry_after_ms ?? 0);
        $('msg').textContent = 'Quelqu’un vient de changer les couleurs juste avant toi : rien n’a été débité.';
      } else $('msg').textContent = r.message;
      void refresh();
    },
  });
  $('buy').append(buy.node);

  node.addEventListener('click', (e) => {
    const slot = e.target.closest?.('[data-color]');
    if (slot) {
      active = slot.dataset.color;
      draw();
    } else if (e.target.closest?.('[data-slot="reset"]')) {
      palette = { ...base };
      touched = false;
      active = 'color1';
      $('msg').textContent = '';
      draw();
    }
  });
  node.addEventListener('input', (e) => {
    const el = e.target;
    if (el.dataset?.hsl !== undefined) {
      const v = [...node.querySelectorAll('[data-hsl]')].map((x) => Number(x.value));
      palette = { ...palette, [active]: hslHex(v[0], v[1], v[2]) };
      touched = true;
      const dot = node.querySelector(`[data-color="${active}"] i`);
      if (dot) dot.style.background = palette[active];
    } else if (el.dataset?.mode) {
      palette = { ...palette, [el.dataset.mode]: el.checked ? 'gradient' : 'solid' };
      touched = true;
      if (!el.checked && active === (el.dataset.mode === 'mode' ? 'color2' : 'frame2'))
        active = el.dataset.mode === 'mode' ? 'color1' : 'frame1';
      draw();
    }
  });

  draw();
  return {
    node,
    start() {
      void refresh();
      timer = setInterval(() => {
        if (stopped) return;
        drawBuy();
        if (Date.now() % 5000 < 1000) void refresh();
      }, 1000);
    },
    destroy() {
      stopped = true;
      clearInterval(timer);
      preview?.stop();
      preview = null;
    },
  };
}

registerViewerModule('dragon', createDragonView, { icon: '🐉' });
