// Dragon Visual Lab — pure precomputation and compositing maths (docs/DRAGON_OVERLAY.md § 7). No DOM: the lab page
// and the Node tests use the same code. Everything here is "précalculable": computed once per distinct drawing,
// never per displayed frame.

/** Separable box blur of a Float32 map (w×h), `passes` times (3 passes ≈ a gaussian). */
export function blur(src, w, h, r, passes = 3) {
  let a = Float32Array.from(src);
  let b = new Float32Array(a.length);
  const n = 2 * r + 1;
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      let s = 0;
      const row = y * w;
      for (let x = -r; x <= r; x++)
        s += a[row + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        b[row + x] = s / n;
        s += a[row + Math.min(w - 1, x + r + 1)] - a[row + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++)
        s += b[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        a[y * w + x] = s / n;
        s +=
          b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x];
      }
    }
  }
  return a;
}

/**
 * Chamfer (3-4) distance, in pixels, from every pixel to the nearest "seed" pixel (seed[i] = 1). `owner` (optional,
 * Uint8) carries, for each pixel, the label of its nearest seed (the halo's front/back split).
 */
export function distance(seed, w, h, owner = null) {
  const INF = 1e9;
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = seed[i] ? 0 : INF;
  const own = owner ? owner.slice() : null; // labels (Uint8) or values (Float32): the nearest seed's
  const relax = (i, j, c) => {
    if (d[j] + c < d[i]) {
      d[i] = d[j] + c;
      if (own) own[i] = own[j];
    }
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (x > 0) relax(i, i - 1, 3);
      if (y > 0) {
        relax(i, i - w, 3);
        if (x > 0) relax(i, i - w - 1, 4);
        if (x < w - 1) relax(i, i - w + 1, 4);
      }
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (x < w - 1) relax(i, i + 1, 3);
      if (y < h - 1) {
        relax(i, i + w, 3);
        if (x < w - 1) relax(i, i + w + 1, 4);
        if (x > 0) relax(i, i + w - 1, 4);
      }
    }
  for (let i = 0; i < d.length; i++) d[i] /= 3;
  return { d, owner: own };
}

/** Half-resolution average (maps are smooth: half the memory, a quarter of the work). */
export function half(src, w, h) {
  const W = w >> 1;
  const H = h >> 1;
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = 2 * y * w + 2 * x;
      out[y * W + x] = (src[i] + src[i + 1] + src[i + w] + src[i + w + 1]) / 4;
    }
  return { map: out, w: W, h: H };
}

/** Union coverage of stacked materials (fill, then eye, then line): 1 - Π(1 - a). */
export const cover = (l, f, e) => 1 - (1 - l) * (1 - f) * (1 - e);

/**
 * The maps of one group (front or back) for one drawing, at half resolution, packed RGBA8:
 * R = silhouette blurred (r≈8 px: shading offsets), G = inside distance (px / 32), B = distance OUTSIDE this
 * source's own silhouette (px / 64: its own halo), A = line blurred (r≈4 px: line glow).
 */
export function groupMaps(L, S, w, h) {
  const s = half(S, w, h);
  const l = half(L, w, h);
  const b1 = blur(s.map, s.w, s.h, 4);
  const lb = blur(l.map, l.w, l.h, 2);
  const outside = new Uint8Array(s.map.length);
  for (let i = 0; i < outside.length; i++) outside[i] = s.map[i] < 0.5 ? 1 : 0;
  const din = distance(outside, s.w, s.h).d;
  const inside = Uint8Array.from(outside, (x) => 1 - x);
  const dout = distance(inside, s.w, s.h).d;
  const out = new Uint8Array(s.map.length * 4);
  for (let i = 0; i < s.map.length; i++) {
    out[i * 4] = b1[i] * 255;
    out[i * 4 + 1] = Math.min(255, ((din[i] * 2) / 32) * 255);
    out[i * 4 + 2] = Math.min(255, ((dout[i] * 2) / 64) * 255);
    out[i * 4 + 3] = Math.min(1, lb[i] * 1.5) * 255;
  }
  return { data: out, w: s.w, h: s.h };
}

/** Signed distance (full-resolution px, −32…96) ↔ one byte. */
export const sdByte = (sd) =>
  Math.round((Math.min(96, Math.max(-32, sd)) + 32) * (255 / 128));
export const byteSd = (v) => (v * 128) / 255 - 32;

/**
 * The maps of the WHOLE dragon (head + tail + body) for one frame, half resolution, RGBA8: R = signed distance to
 * the union silhouette (outside > 0, inside < 0; sdByte), G = how much of that halo pixel the FRONT source draws
 * (255 all, 0 none: the back draws the rest; blurred so the hand-over never shows as a line over the webcam),
 * B = union blurred (light and shade bands), A = union coverage. Every edge effect follows this one silhouette: the
 * head's inner edge against the body is never drawn as an edge (one object).
 */
export function unionMaps(Sf, Sb, w, h) {
  const f = half(Sf, w, h);
  const b = half(Sb, w, h);
  const n = f.map.length;
  const ins = new Uint8Array(n);
  const outs = new Uint8Array(n);
  const label = new Uint8Array(n);
  const u = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    u[i] = Math.max(f.map[i], b.map[i]);
    ins[i] = u[i] >= 0.5 ? 1 : 0;
    outs[i] = 1 - ins[i];
    label[i] = f.map[i] >= b.map[i] ? 1 : 0;
  }
  const { d: dout, owner } = distance(ins, f.w, f.h, label);
  const { d: din } = distance(outs, f.w, f.h);
  const ub = blur(u, f.w, f.h, 6);
  const share = blur(
    Float32Array.from(owner, (x) => x),
    f.w,
    f.h,
    4,
  );
  const out = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    out[i * 4] = sdByte((dout[i] - din[i]) * 2);
    out[i * 4 + 1] = share[i] * 255;
    out[i * 4 + 2] = ub[i] * 255;
    out[i * 4 + 3] = u[i] * 255;
  }
  return { data: out, w: f.w, h: f.h };
}

// --- Compositing (mirrored in the shader) -----------------------------------------------------------------------
// One object, two OBS sources, the real webcam between them. The dragon is first flattened OPAQUELY (head and tail
// over the body by their coverage, like After Effects at 100 %), then made transparent once by an opacity map τ (the
// global opacity × the opacity of the material on top: fill, line, eye). With Sf the front's coverage, τf / τb the
// opacity of the front's / back's material, the back source must carry
//     k = τb · (1 − Sf) / (1 − τf · Sf)
// of the body: OBS's "front over (back over background)" then equals "the flattened dragon at τ over the background"
// at every pixel and every frame. Under the head (Sf = 1) k = 0 at any opacity: a hidden line stays hidden, no
// double opacity. On the head's anti-aliased edge at 100 % k = 1: no seam.

/** The back source's factor for one pixel (corrected mode). */
export function backFactor(tauF, tauB, frontCover) {
  const den = 1 - tauF * frontCover;
  return den < 1e-4 ? 0 : (tauB * (1 - frontCover)) / den;
}

/** OBS stacking of premultiplied layers over an opaque background colour (one channel): back, then front. */
export function obsStack(bg, back, front) {
  const x = back.p + (1 - back.a) * bg;
  return front.p + (1 - front.a) * x;
}

/**
 * The reference: the opaque flattening (front coverage `sf` over back coverage `sb`, colours `cf`, `cb`) made
 * transparent by the opacity of each material (`tf`, `tb`, global opacity included), over the background.
 */
export function objectOver(bg, { cf, sf, tf, cb, sb, tb }) {
  const p = tf * sf * cf + tb * (1 - sf) * sb * cb;
  const a = tf * sf + tb * (1 - sf) * sb;
  return p + (1 - a) * bg;
}

/** The two sources' premultiplied outputs for one pixel: corrected, or naive (each part transparent on its own). */
export function sources({ cf, sf, tf, cb, sb, tb }, naive = false) {
  if (naive)
    return {
      back: { p: tb * sb * cb, a: tb * sb },
      front: { p: tf * sf * cf, a: tf * sf },
    };
  const k = backFactor(tf, tb, sf);
  return {
    back: { p: k * sb * cb, a: k * sb },
    front: { p: tf * sf * cf, a: tf * sf },
  };
}

/**
 * The halo split between the two sources for one pixel (mirrored in the shader). `hf` / `hb`: the halo each source's
 * own silhouette would give (0…1); `cf` / `cb`: their coverage; `cam`: 1 inside the webcam rectangle.
 * Over the webcam only the head and the tail are visible: their halo ignores the body hidden behind the webcam (it
 * used to cut the halo under the chin each time that hidden drawing changed). Elsewhere the dragon keeps ONE halo:
 * front then back stacked give max(hf, hb) outside both silhouettes, never doubled.
 */
export function halos({ hf, hb, cf, cb, cam }) {
  const front = hf * (1 - cf) * (cam + (1 - cam) * (1 - cb));
  const union = Math.max(hf, hb) * (1 - cf) * (1 - cb);
  const back = front >= 1 ? 0 : Math.max(0, union - front) / (1 - front);
  return { front, back };
}

// --- Look per animation (docs/DRAGON_OVERLAY.md § 9) ----------------------------------------------------------------
// The Idle keeps its look. During an animation the dragon moves progressively toward a more spectral look and is back
// to the Idle's look exactly on the first and last frames (the raccords). A pure function of (frame, frame count): the
// front and back sources draw the same frame from the same clock, so they always agree.

/** Doses whose absence means 1, not 0. */
const ONE = { opacity: 1, fillAlpha: 1, lineAlpha: 1, camHalo: 1 };
const dose = (p, k) => p[k] ?? ONE[k] ?? 0;

/** 0 on the first and last frames, rising over `rampIn` frames, falling over the last `rampOut` (smoothstep). */
export function lookWeight(j, frames, rampIn, rampOut) {
  const last = frames - 1;
  if (last <= 0 || j <= 0 || j >= last) return 0;
  const x = Math.min(
    1,
    j / Math.max(1, rampIn),
    (last - j) / Math.max(1, rampOut),
  );
  return x * x * (3 - 2 * x);
}

/** The spectral end of the evolution, from the Idle's look: more transparent (ghost), brighter line, more glow (0…1). */
export function spectralLook(p, { ghost = 0, line = 0, glow = 0 }) {
  const up = (k, by) => dose(p, k) + (1 - dose(p, k)) * by;
  return {
    ...p,
    opacity: dose(p, 'opacity') * (1 - 0.55 * ghost),
    fillAlpha: dose(p, 'fillAlpha') * (1 - 0.35 * ghost),
    fresnel: up('fresnel', 0.4 * ghost),
    lineWhite: up('lineWhite', line),
    lumLine: up('lumLine', line),
    lineGlow: up('lineGlow', 0.8 * line),
    halo: up('halo', 0.6 * glow),
    haloRadius: dose(p, 'haloRadius') + 10 * glow,
    eyeGlow: up('eyeGlow', 0.5 * glow),
    inner: up('inner', 0.3 * glow),
  };
}

/** Every dose from `a` toward `b` by `w` (0…1). */
export function mixLook(a, b, w) {
  const out = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)]))
    out[k] = dose(a, k) + (dose(b, k) - dose(a, k)) * w;
  return out;
}

/**
 * The side of the webcam of an eye exported without depth (`couleur-yeux`): the side of the line around it (the head's
 * own outline), else of the fill under it; the front on a tie. Masks are 0–255 per pixel; a missing one counts as empty.
 */
export function eyeSide(eye, lineA, lineR, fillA, fillR) {
  const over = (m) => {
    let s = 0;
    if (m)
      for (let i = 0; i < eye.length; i++)
        if (eye[i] > 8) s += Math.min(eye[i], m[i]);
    return s;
  };
  let d = over(lineA) - over(lineR);
  if (Math.abs(d) < 255) d = over(fillA) - over(fillR);
  return d >= 0 ? 'avant' : 'arriere';
}

// --- Along the body (docs/DRAGON_OVERLAY.md § 7.7) ------------------------------------------------------------------

/**
 * Geodesic distance (grid px) from `seed` over a grid whose step cost is `cost[i]` per pixel (8 neighbours, a step
 * costs the mean of its two pixels, × √2 diagonally). Inside the dragon the cost is 1; a gap (a wisp apart, the body
 * hidden behind the webcam) costs more, so the path follows the drawing and jumps only where it must.
 */
export function geodesic(cost, w, h, seed) {
  const n = w * h;
  const d = new Float32Array(n).fill(Infinity);
  let hk = new Float32Array(4096);
  let hi = new Int32Array(4096);
  let len = 0;
  const push = (k, i) => {
    if (len === hk.length) {
      const k2 = new Float32Array(len * 2);
      k2.set(hk);
      hk = k2;
      const i2 = new Int32Array(len * 2);
      i2.set(hi);
      hi = i2;
    }
    let c = len++;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (hk[p] <= k) break;
      hk[c] = hk[p];
      hi[c] = hi[p];
      c = p;
    }
    hk[c] = k;
    hi[c] = i;
  };
  const pop = () => {
    const top = hi[0];
    const k = hk[--len];
    const i = hi[len];
    let c = 0;
    for (;;) {
      let m = 2 * c + 1;
      if (m >= len) break;
      if (m + 1 < len && hk[m + 1] < hk[m]) m++;
      if (hk[m] >= k) break;
      hk[c] = hk[m];
      hi[c] = hi[m];
      c = m;
    }
    hk[c] = k;
    hi[c] = i;
    return top;
  };
  if (seed < 0 || seed >= n) return d;
  d[seed] = 0;
  push(0, seed);
  const DX = [1, -1, 0, 0, 1, 1, -1, -1];
  const DY = [0, 0, 1, -1, 1, -1, 1, -1];
  while (len) {
    const k0 = hk[0];
    const i = pop();
    if (k0 > d[i]) continue;
    const x = i % w;
    const y = (i - x) / w;
    for (let e = 0; e < 8; e++) {
      const nx = x + DX[e];
      const ny = y + DY[e];
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      const nd = d[i] + (cost[i] + cost[j]) * (e < 4 ? 0.5 : Math.SQRT1_2);
      if (nd < d[j]) {
        d[j] = nd;
        push(nd, j);
      }
    }
  }
  return d;
}

/**
 * The dragon's placement: scale `s` around the anchor (ax, ay) of the drawing, the anchor landing at
 * (ax + x, ay + y) in the scene. Returns scene = drawing × k + (tx, ty).
 */
export function placement({ scale = 1, x = 0, y = 0, ax = 0, ay = 0 }) {
  return { k: scale, tx: ax + x - ax * scale, ty: ay + y - ay * scale };
}
/** A rectangle [x, y, w, h] of the drawing placed in the scene. */
export const placeRect = ([x, y, w, h], { k, tx, ty }) => [
  x * k + tx,
  y * k + ty,
  w * k,
  h * k,
];
/** A scene rectangle seen in the drawing's own pixels. */
export const unplaceRect = ([x, y, w, h], { k, tx, ty }) => [
  (x - tx) / k,
  (y - ty) / k,
  w / k,
  h / k,
];

/**
 * How a webcam other than the one the animation was drawn for changes one frame (drawing pixels², from the BACK
 * source's coverage on a grid of `q` px starting at the crop origin): `revealed` = drawn behind the drawn-for webcam,
 * now outside the webcam (parts the artist hid, maybe unfinished, become visible); `hidden` = drawn outside it, now
 * behind the webcam (a part passing behind is cut where the drawing does not expect it).
 */
export function coherence(back, gw, gh, q, origin, drawnFor, cam) {
  const inside = (r, X, Y) =>
    X >= r[0] && Y >= r[1] && X <= r[0] + r[2] && Y <= r[1] + r[3];
  let revealed = 0;
  let hidden = 0;
  for (let gy = 0; gy < gh; gy++)
    for (let gx = 0; gx < gw; gx++) {
      if (back[gy * gw + gx] < 128) continue;
      const X = origin[0] + (gx + 0.5) * q;
      const Y = origin[1] + (gy + 0.5) * q;
      const a = inside(drawnFor, X, Y);
      const b = inside(cam, X, Y);
      if (a && !b) revealed++;
      else if (b && !a) hidden++;
    }
  return { revealed: revealed * q * q, hidden: hidden * q * q };
}
