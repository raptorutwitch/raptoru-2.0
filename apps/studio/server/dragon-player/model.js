// Dragon Overlay — the OBS page's pure model (docs/DRAGON_OVERLAY.md), kept apart from the DOM to be tested on its own.
// Which frame to show at a given time (both sources compute the same from the same timeline and the same clock), and
// the colour maths (one SVG colour matrix: tint, hue, saturation, brightness).

/** Layers drawn by each source, bottom to top; the `-fixe` ones are never recoloured. */
export const STAGES = {
  back: { tint: ['corps'], fixed: ['corps-fixe'] },
  front: { tint: ['queue', 'tete'], fixed: ['queue-fixe', 'tete-fixe'] },
};

const mod = (a, n) => ((a % n) + n) % n;

/**
 * The animation and frame at time `t`: the timeline entry playing, else the idle (resuming on the link frame the last
 * animation hands back to). null: nothing to draw.
 */
export function frameAt(state, manifest, t) {
  if (!state?.enabled || !manifest) return null;
  let epoch = state.idleEpoch;
  let ended = -Infinity;
  for (const e of state.timeline ?? []) {
    const a = manifest.animations[e.name];
    if (a && t >= e.startAt && t < e.endAt)
      return {
        name: e.name,
        i: Math.min(a.frames - 1, Math.floor(((t - e.startAt) * a.fps) / 1000)),
      };
    // After an animation the idle resumes on its link frame (resumeEpoch: the idle's frame 0 time from then on).
    if (e.endAt <= t && e.endAt > ended) {
      ended = e.endAt;
      epoch = e.resumeEpoch ?? e.endAt;
    }
  }
  const idle = manifest.animations[state.idle];
  if (!idle) return null;
  return {
    name: state.idle,
    i:
      idle.frames > 1
        ? mod(Math.floor(((t - epoch) * idle.fps) / 1000), idle.frames)
        : 0,
  };
}

/**
 * The image of one layer at that frame. A layer shorter than the others keeps its last image; a layer missing from an
 * animation shows the idle's frame 0 (the pose every animation starts and ends on).
 */
export function layerImage(manifest, idleName, f, layer) {
  const own = manifest.animations[f.name]?.layers[layer];
  if (own) return own[Math.min(f.i, own.length - 1)] ?? null;
  if (f.name === idleName) return null;
  return manifest.animations[idleName]?.layers[layer]?.[0] ?? null;
}

/** Whether the page must keep redrawing (an animation playing or waiting, an animated idle). */
export function moving(state, manifest, t) {
  if (!state?.enabled || !manifest) return false;
  if ((state.timeline ?? []).some((e) => e.endAt > t)) return true;
  return (manifest.animations[state.idle]?.frames ?? 0) > 1;
}

export const hexRgb = (hex) => {
  const n = parseInt(String(hex).slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
};
export const rgbHex = (rgb) =>
  `#${rgb
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

/** A rainbow needs colour to turn: a grey or white tint becomes a vivid one first. */
export function rainbowBase(hex) {
  const [r, g, b] = hexRgb(hex);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return max === 0 || (max - min) / max < 0.25 ? '#ff6a6a' : hex;
}

const mul = (a, b) =>
  a.map((row, i) =>
    row.map((_, j) => row.reduce((s, _, k) => s + a[i][k] * b[k][j], 0)),
  );

/** 3×3 RGB matrix: brightness · saturation · hue-rotate · tint (the CSS filter formulas, applied right to left). */
export function colorMatrix(p) {
  const [cr, cg, cb] = hexRgb(p.color);
  const tint = [
    [cr, 0, 0],
    [0, cg, 0],
    [0, 0, cb],
  ];
  const a = (p.hue * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const hue = [
    [
      0.213 + c * 0.787 - s * 0.213,
      0.715 - c * 0.715 - s * 0.715,
      0.072 - c * 0.072 + s * 0.928,
    ],
    [
      0.213 - c * 0.213 + s * 0.143,
      0.715 + c * 0.285 + s * 0.14,
      0.072 - c * 0.072 - s * 0.283,
    ],
    [
      0.213 - c * 0.213 - s * 0.787,
      0.715 - c * 0.715 + s * 0.715,
      0.072 + c * 0.928 + s * 0.072,
    ],
  ];
  const k = p.saturation / 100;
  const sat = [
    [0.213 + 0.787 * k, 0.715 - 0.715 * k, 0.072 - 0.072 * k],
    [0.213 - 0.213 * k, 0.715 + 0.285 * k, 0.072 - 0.072 * k],
    [0.213 - 0.213 * k, 0.715 - 0.715 * k, 0.072 + 0.928 * k],
  ];
  const v = p.brightness / 100;
  const bri = [
    [v, 0, 0],
    [0, v, 0],
    [0, 0, v],
  ];
  return mul(bri, mul(sat, mul(hue, tint)));
}

/** The feColorMatrix `values` (alpha untouched). */
export const matrixValues = (m) =>
  `${m.map((r) => `${r.map((x) => x.toFixed(4)).join(' ')} 0`).join('  ')}  0 0 0 1 0`;

/** The glow's colour: its own, or what white becomes through the matrix (the dragon's colour). */
export function glowHex(p, m) {
  if (p.glowColor) return p.glowColor;
  return rgbHex(m.map((r) => r[0] + r[1] + r[2]));
}

/** The canvas CSS filter: the colour matrix, then the glow (two soft shadows; none at 0). */
export function canvasFilter(p, m) {
  if (p.glow <= 0) return 'url(#m)';
  const g = glowHex(p, m);
  return `url(#m) drop-shadow(0 0 ${(p.glow * 0.12).toFixed(1)}px ${g}) drop-shadow(0 0 ${(p.glow * 0.4).toFixed(1)}px ${g})`;
}

const NUM = ['hue', 'saturation', 'brightness', 'opacity', 'glow'];

/** A step of the transition from `a` to `b` (k from 0 to 1): colours and numbers glide, switches flip at once. */
export function blend(a, b, k) {
  const out = { ...b };
  for (const n of NUM) out[n] = a[n] + (b[n] - a[n]) * k;
  const mix = (x, y) =>
    rgbHex(hexRgb(x).map((v, i) => v + (hexRgb(y)[i] - v) * k));
  out.color = mix(a.color, b.color);
  if (a.glowColor || b.glowColor)
    out.glowColor = mix(a.glowColor ?? a.color, b.glowColor ?? b.color);
  return out;
}
