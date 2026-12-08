// Dragon Overlay — the OBS page's pure model (docs/DRAGON_OVERLAY.md), kept apart from the DOM to be tested on its own.
// Which frame to show at a given time (both sources compute the same from the same timeline and the same clock), the
// common placement (dragon, frame and webcam move and scale together), the colours in OKLab.

/** The pages draw on a 30 i/s clock: both sources quantise the same wall-clock time to the same tick. */
export const TICK = 1000 / 30;
export const tickOf = (t) => Math.floor((t * 30) / 1000);

const mod = (a, n) => ((a % n) + n) % n;

/**
 * Keeps the 30 i/s ticks in step with the frames OBS really renders. OBS calls the page at its own rate (60 i/s), which
 * drifts slowly against the clock: when a callback falls on a tick's edge, ticks last 16 / 50 ms instead of 33 for a
 * while (the intermittent stutter seen in OBS on 08/12). The clock is offset so the edges stay midway between two
 * callbacks. `plan` lets another page apply the same offset from the same tick (`{ off, from }`).
 */
export function createPhaseLock() {
  let off = 0;
  let pending = null;
  let prev = 0;
  let iv = 0;
  let n = 0;
  let sx = 0;
  let sy = 0;
  const tick = (now) => {
    let t = tickOf(now + off);
    if (pending && t >= pending.from) {
      off = pending.off;
      pending = null;
      t = tickOf(now + off);
    }
    return t;
  };
  return {
    tick,
    plan(p) {
      if (Number.isFinite(p?.off) && Number.isFinite(p?.from))
        pending = p.off === off ? null : p;
    },
    /** One display callback at clock time `now`; about once a second, returns the plan to share. */
    measure(now) {
      const d = now - prev;
      prev = now;
      if (!(d > 4 && d < 60)) return null; // the first callback, or a pause
      iv = iv ? iv + (d - iv) * 0.05 : d;
      const per = TICK / Math.max(1, Math.round(TICK / iv)); // callbacks per tick: 2 in OBS at 60 i/s
      if (Math.abs(per - iv) > 1) return null; // a rate that does not divide a tick: nothing to align
      const a = (mod(now + off, per) / per) * 2 * Math.PI;
      sx += Math.cos(a);
      sy += Math.sin(a);
      if (++n < 60) return null;
      // Mean position of the callbacks between two edges (circular: it has no jump at an edge), from the middle.
      const e =
        (mod(Math.atan2(sy, sx), 2 * Math.PI) / (2 * Math.PI) - 0.5) * per;
      n = sx = sy = 0;
      let to = pending ? pending.off : off;
      if (!pending && Math.abs(e) > 2) to = off - e;
      // The offset stays within one tick: at most one tick repeated or skipped, on both sources at the same tick.
      if (to >= TICK / 2) to -= TICK;
      else if (to < -TICK / 2) to += TICK;
      const p = {
        off: to,
        from: pending ? pending.from : tickOf(now + off) + 6,
      };
      if (to !== off) pending = p;
      return p;
    },
  };
}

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

/**
 * What each page loads and draws. ONE OBS source since 08/12 (`front`, above the webcam): the whole dragon in one
 * canvas, one clock, one frame; `body` is the back pass hidden where the webcam is (the webcam covered it when the body
 * was a second source under it). Two sources could show two different frames for an instant: a crack at the neck.
 * `back` is the former second source: it draws nothing.
 */
export const LAYERS = {
  front: {
    arrays: ['fb', 'fm', 'bb', 'bm', 'ey', 'un'],
    passes: ['body', 'front'],
  },
  back: { arrays: [], passes: [] },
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
  // The colours shown now: the settings', or on the way to them from the combination they replaced (state.fade).
  const to = {
    c1: look.color1 ?? '#7dede3',
    c2:
      look.mode === 'solid'
        ? (look.color1 ?? '#7dede3')
        : (look.color2 ?? '#db93ff'),
    line: look.line ?? '#ffffff',
    f1: fr.color1 ?? look.color1 ?? '#7dede3',
    f2:
      fr.mode === 'solid'
        ? (fr.color1 ?? look.color1 ?? '#7dede3')
        : (fr.color2 ?? look.color2 ?? '#db93ff'),
  };
  const fd = state.fade;
  const k = fd ? Math.min(1, Math.max(0, (t - fd.at) / fd.ms)) : 1;
  const ease = k * k * (3 - 2 * k);
  const from =
    fd && k < 1
      ? {
          c1: fd.from.color1,
          c2: fd.from.mode === 'solid' ? fd.from.color1 : fd.from.color2,
          line: fd.from.line,
          f1: fd.from.frame1,
          f2: fd.from.frameMode === 'solid' ? fd.from.frame1 : fd.from.frame2,
        }
      : to;
  const mix3 = (a, b) => a.map((x, i) => x + (b[i] - x) * ease);
  const lab = (n) => mix3(oklab(hexRgb(from[n])), oklab(hexRgb(to[n])));
  return {
    at: f,
    rec,
    xf: [pl.tx, pl.ty, pl.k],
    cam: pl.cam,
    time,
    itime: time * ((look.speed ?? 100) / 100),
    c1: lab('c1'),
    c2: lab('c2'),
    f1: lab('f1'),
    f2: lab('f2'),
    line: mix3(hexRgb(from.line), hexRgb(to.line)),
    frame: {
      on: fr.enabled !== false,
      thickness: fr.thickness ?? 1.6,
      intensity: (fr.intensity ?? 100) / 100,
      speed: (fr.speed ?? 100) / 100,
    },
    passes: LAYERS[layer]?.passes ?? ['front'],
  };
}
