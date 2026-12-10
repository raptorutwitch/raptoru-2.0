// Dragon — the viewers' colours (Core module `dragon`, docs/DRAGON_OVERLAY.md § 11). The viewer composes a combination
// (the dragon's two colours, its line and halo, the webcam frame's two colours, solid or animated gradient) on a
// preview drawn by the real engine, then applies it to the stream's overlay for Jetons. ONE cooldown for the whole
// channel: the time left comes from the server. A colour wheel (dragon-wheel.js), not <input type="color">: the Twitch
// mobile app's web view does not always open the system's colour dialog.

import { registerViewerModule } from './module-registry.js';
import { createPurchaseButton } from './purchase.js';
import { createDragonWheel, hexHsv, hsvHex } from './dragon-wheel.js';
import { createDragonPresets } from './dragon-presets.js';
// The moderators' side (console section « Dragon », Dragon block of the viewer card): its own file.
import './dragon-moderation.js';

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

// The three groups of the selector: a label, its colours (compact squares), its gradient switch.
const GROUPS = [
  ['Dragon', ['color1', 'color2'], 'mode'],
  ['Trait et halo', ['line'], null],
  ['Cadre', ['frame1', 'frame2'], 'frameMode'],
];
const NAMES = { color1: 'Dragon, couleur 1', color2: 'Dragon, couleur 2', line: 'Trait et halo', frame1: 'Cadre, couleur 1', frame2: 'Cadre, couleur 2' };

/** Pure: the cooldown line for the server's mode (`cooldown_mode`, absent = 'global'); '' when nothing to say. */
export function cooldownLine(mode, ms) {
  if (mode === 'off' || !(ms > 0)) return '';
  return `Prochain changement dans ${cooldownText(ms)} · ${mode === 'individual' ? 'pour toi' : 'pour tout le monde'}`;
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
  node.innerHTML = `<link rel="stylesheet" href="modules/dragon/dragon.css"><div class="rp-dragon__body">
    <div class="rp-dragon__stage"><canvas width="640" height="360" data-slot="canvas"></canvas><p class="rp-dragon__wait" data-slot="wait">Aperçu en préparation…</p></div>
    <div class="rp-dragon__groups" data-slot="groups" aria-label="Couleur à régler"></div>
    <div class="rp-dragon__actions"><button type="button" class="rp-dragon__reset" data-slot="reset">Réinitialiser</button><div data-slot="buy"></div></div>
    <p class="rp-dragon__cool" data-slot="cool" role="status"></p>
    <p class="rp-feedback" data-slot="msg" role="status"></p></div>`;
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
  let coolMode = 'global';

  // The wheel edits the selected colour.
  const wheel = createDragonWheel({
    document,
    onInput: (hsv) => {
      palette = { ...palette, [active]: hsvHex(...hsv) };
      touched = true;
      const sw = node.querySelector(`[data-color="${active}"]`);
      if (sw) sw.style.background = palette[active];
    },
  });
  $('groups').after(wheel.node);
  // « Mes presets », under the preview: one click loads a preset into the preview (free).
  const presets = createDragonPresets({
    document,
    client,
    module,
    palette: () => ({ ...palette }),
    onLoad: (p) => {
      palette = { ...DEFAULT_PALETTE, ...p };
      touched = true;
      draw();
    },
    refresh: () => refresh(),
  });
  $('groups').before(presets.node);

  const draw = () => {
    $('groups').innerHTML = GROUPS.map(
      ([label, keys, mode]) =>
        `<div class="rp-dragon__group"><span class="rp-dragon__glabel">${label}</span><span class="rp-dragon__swatches">${keys
          .map(
            (k) =>
              `<button type="button" class="rp-dragon__sw${k === active ? ' is-on' : ''}" data-color="${k}" aria-pressed="${k === active}" aria-label="${NAMES[k]}" style="background:${palette[k]}"${(k === 'color2' && palette.mode === 'solid') || (k === 'frame2' && palette.frameMode === 'solid') ? ' hidden' : ''}></button>`,
          )
          .join('')}</span>${
          mode
            ? `<label class="rp-dragon__grad"><input type="checkbox" data-mode="${mode}"${palette[mode] === 'gradient' ? ' checked' : ''}><span>Dégradé</span></label>`
            : ''
        }</div>`,
    ).join('');
    wheel.set(hexHsv(palette[active]));
  };
  const drawBuy = () => {
    const left = coolMode === 'off' ? 0 : coolUntil - Date.now();
    const cooling = left > 0;
    buy.update({
      label: 'Appliquer',
      price: action?.price ?? 0,
      available: !!action?.available && !cooling,
      reason: cooling ? null : (action?.unavailable_reason ?? null),
    });
    node.classList.toggle('is-cooling', cooling); // the countdown below says why: no second message under the button
    $('cool').textContent = cooldownLine(coolMode, left);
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
      const mode = s.state?.cooldown_mode;
      coolMode = mode === 'individual' || mode === 'off' ? mode : 'global';
      coolUntil = Date.now() + (s.state?.retry_after_ms ?? 0);
      base = cleanPalette(s.state?.palette);
      if (!touched) {
        palette = { ...base };
        draw();
      }
      // An older Core does not send `presets`: the section says it needs the identity only when the Core says null.
      presets.set(s.state && 'presets' in s.state ? s.state.presets : []);
      drawBuy();
      void loadKit(s.state?.kit_version);
    } catch {
      action = null;
      drawBuy();
    }
  };

  const buy = createPurchaseButton({
    document,
    coin: true,
    run: (key, price) => client.moduleAct(module.id, 'appliquer', palette, key, price),
    onResult: (r) => {
      if (r.ok) {
        touched = false;
        $('msg').textContent = 'C’est parti : les couleurs changent sur le stream.';
        node.dispatchEvent(new globalThis.CustomEvent('jdm:host-refresh', { bubbles: true, composed: true }));
      } else if (r.error?.code === 'global_cooldown' || r.error?.code === 'cooldown') {
        // Someone was faster (or the viewer's own delay): nothing was debited.
        coolUntil = Date.now() + (r.error.retry_after_ms ?? r.error.details?.retry_after_ms ?? 0);
        $('msg').textContent = 'Changement trop rapproché : rien n’a été débité.';
      } else $('msg').textContent = r.message;
      void refresh();
    },
  });
  $('buy').append(buy.node);

  node.addEventListener('click', (e) => {
    const sw = e.target.closest?.('[data-color]');
    if (sw) {
      active = sw.dataset.color;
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
    if (el.dataset?.mode) {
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
