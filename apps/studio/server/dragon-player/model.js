// Dragon Overlay — the OBS page's pure model (docs/DRAGON_OVERLAY.md), kept apart from the DOM to be tested on its own.
// Which frame to show at a given time (both sources compute the same from the same timeline and the same clock), the
// common placement (dragon, frame and webcam move and scale together), the colours in OKLab.

/** The pages draw on a 30 i/s clock: both sources quantise the same wall-clock time to the same tick. */
export const TICK = 1000 / 30;
export const tickOf = (t) => Math.floor((t * 30) / 1000);

const mod = (a, n) => ((a % n) + n) % n;

/**
 * The animation and frame at time `t`: the timeline entry playing, else the idle (resuming on the link frame the last
 * animation hands back to). `anims`: name → { frames, fps }. null: nothing to draw.
 */
export function frameAt(state, anims, t) {
  if (!state?.enabled || !anims) return null;
  let epoch = state.idleEpoch;
  let ended = -Infinity;
  for (const e of state.timeline ?? []) {
    const a = anims[e.name];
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
  const idle = anims[state.idle];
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
 * The time of the light effects (waves, frame), in seconds: a day starting at 10:00 UTC, so the float stays precise
 * and the daily wrap (a small jump of the waves) lands outside the streams.
 */
export const effectTime = (t) => mod(t - 10 * 3600e3, 86400e3) / 1000;

/**
 * The common placement from Studio's settings: the webcam's place in OBS (top-left x, y) and its scale (% of the
 * webcam the animation was drawn for, `cam` = [x, y, w, h]). Scene = drawing × k + (tx, ty).
 */
export function placement(place, cam) {
  const k = (place?.scale ?? 100) / 100;
  const x = place?.x ?? cam[0];
  const y = place?.y ?? cam[1];
  return {
    k,
    tx: x - cam[0] * k,
    ty: y - cam[1] * k,
    cam: [x, y, cam[2] * k, cam[3] * k],
  };
}

export const hexRgb = (hex) => {
  const n = parseInt(String(hex).slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
};

/** sRGB (≈ gamma 2.2, like the shader) → OKLab. */
export function oklab([r, g, b]) {
  const [R, G, B] = [r, g, b].map((c) => Math.max(0, c) ** 2.2);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** What each source loads and draws. The front never needs the body's full-resolution layers. */
export const LAYERS = {
  front: { arrays: ['fb', 'fm', 'bm', 'ey', 'un'], passes: ['front'] },
  back: { arrays: ['fb', 'fm', 'bb', 'bm', 'ey', 'un'], passes: ['back'] },
  preview: {
    arrays: ['fb', 'fm', 'bb', 'bm', 'ey', 'un'],
    passes: ['back', 'cam', 'front'],
  },
};

/** Everything the renderer needs for one frame, from the state, the baked description and the time (pure). */
export function frameState(state, meta, t, layer) {
  if (!state?.enabled || !meta) return null;
  const anims = {};
  for (const [name, list] of Object.entries(meta.clips))
    anims[name] = { frames: list.length, fps: state.fps?.[name] ?? 30 };
  const f = frameAt(state, anims, t);
  const rec = f ? meta.clips[f.name]?.[f.i] : null;
  if (!rec) return null;
  const pl = placement(state.place, meta.cam);
  const look = state.look ?? {};
  const fr = state.frame ?? {};
  const time = effectTime(t);
  return {
    at: f,
    rec,
    xf: [pl.tx, pl.ty, pl.k],
    cam: pl.cam,
    time,
    itime: time * ((look.speed ?? 100) / 100),
    c1: oklab(hexRgb(look.color1 ?? '#7dede3')),
    c2: oklab(hexRgb(look.color2 ?? '#db93ff')),
    line: hexRgb(look.line ?? '#ffffff'),
    frame: {
      on: fr.enabled !== false,
      thickness: fr.thickness ?? 1.6,
      intensity: (fr.intensity ?? 100) / 100,
      speed: (fr.speed ?? 100) / 100,
    },
    passes: LAYERS[layer]?.passes ?? ['front'],
  };
}
