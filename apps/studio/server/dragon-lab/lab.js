/* global window, document, fetch, performance, requestAnimationFrame, setTimeout, devicePixelRatio, addEventListener, prompt, OffscreenCanvas, createImageBitmap */
// Dragon Visual Lab — the page (docs/DRAGON_OVERLAY.md § 7). Loads the artist's layers read-only, precomputes the
// maps of each distinct drawing once, then draws every proposal on the same clock: same frame everywhere.
import { createRenderer } from './gl.js';
import {
  groupMaps,
  lookWeight,
  mixLook,
  spectralLook,
  unionMaps,
} from './prep.js';
import {
  COST,
  FRAME_PARAMS,
  FRAMES,
  MACROS,
  PARAMS,
  SWATCHES,
  VARIANTS,
} from './variants.js';

const CAM = [456, 321, 1022, 575]; // the red rectangle of the After Effects reference
// The look of an animation (§ 9): from the Idle's look toward a more spectral one, back to the Idle's on the last frame.
const ROT_PARAMS = {
  ghost: { label: 'Transparence', min: 0, max: 1, step: 0.01 },
  line: { label: 'Trait lumineux', min: 0, max: 1, step: 0.01 },
  glow: { label: 'Glow', min: 0, max: 1, step: 0.01 },
  rampIn: { label: 'Montée', min: 0, max: 30, step: 1, unit: ' fr' },
  rampOut: { label: 'Descente', min: 0, max: 30, step: 1, unit: ' fr' },
};
const SCENE = [0, 0, 1920, 1080];
const $ = (s) => document.querySelector(s);
const status = (t) => ($('#status').textContent = t);
const hexRgb = (h) =>
  [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const esc = (t) =>
  String(t).replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
  );

const S = {
  tab: 'sel',
  clip: 'idle', // 'idle', an animation, or 'seq': Idle → animation → Idle on its raccords
  rot: {
    look: 'H3',
    on: true,
    compare: false,
    ghost: 0.5,
    line: 0.8,
    glow: 0.6,
    rampIn: 16,
    rampOut: 12,
    entry: 0,
    resume: 1,
  },
  selected: null,
  compare: 'V00',
  playing: true,
  frame: 0,
  fps: 30,
  color: '#7dede3',
  eye: '#f4f4f4',
  rainbow: false,
  bg: 0,
  showCam: true,
  scene: false,
  alphaVariant: 'V00',
  frameVariant: 'V15',
  frameSel: 4,
  frameColor: '#bff6ff',
  variants: VARIANTS.map((v) => ({ ...v, params: { ...v.params } })),
  frames: FRAMES.map((f) => ({ ...f, params: { ...f.params } })),
  presets: [],
};

let R; // renderer
let D; // data: crop, frames, layers
let T = []; // the frames played, in order: { clip, j (its frame), n (its length), rec (layers) }
let panels = []; // [{rect, draw(state)}] for hit testing and labels
let t0 = performance.now();

// --- Loading ------------------------------------------------------------------------------------------------------

async function pool(items, n, fn) {
  const it = items[Symbol.iterator]();
  await Promise.all(
    Array.from({ length: n }, async () => {
      for (let x = it.next(); !x.done; x = it.next()) await fn(x.value);
    }),
  );
}

async function load() {
  const man = await (await fetch('/api/manifest')).json();
  const line = man.line ?? {};
  const fill = man.fill ?? {};
  const comp = man.comp ?? {};
  const anims = man.anims ?? {};
  const N = line.tete?.length ?? 0;
  if (!N || !line.corps || !line.queue)
    throw new Error(
      'Séquences tete / corps / queue introuvables dans ' + man.source,
    );
  // Depth-split animations: role → depth (avant / arriere) → ids.
  const animIds = (role) =>
    Object.values(anims).flatMap((a) => Object.values(a[role] ?? {}).flat());
  const ids = new Set([
    ...Object.values(line).flat(),
    ...Object.values(fill).flat(),
    ...Object.values(comp).flat(),
    ...animIds('line'),
    ...animIds('fill'),
    ...animIds('eye'),
  ]);
  const blobs = new Map();
  let done = 0;
  await pool(ids, 8, async (id) => {
    blobs.set(id, await (await fetch(`/api/img/${id}`)).blob());
    status(`Lecture des PNG… ${++done}/${ids.size}`);
  });
  // 1. The crop: union of everything visible (from a quarter-size decode), plus room for halos.
  const small = new OffscreenCanvas(480, 270);
  const sc = small.getContext('2d', { willReadFrequently: true });
  let box = [1920, 1080, 0, 0];
  done = 0;
  for (const blob of blobs.values()) {
    const bm = await createImageBitmap(blob, {
      resizeWidth: 480,
      resizeHeight: 270,
    });
    sc.clearRect(0, 0, 480, 270);
    sc.drawImage(bm, 0, 0);
    bm.close();
    const px = sc.getImageData(0, 0, 480, 270).data;
    for (let y = 0; y < 270; y++)
      for (let x = 0; x < 480; x++)
        if (px[(y * 480 + x) * 4 + 3] > 8)
          box = [
            Math.min(box[0], x * 4),
            Math.min(box[1], y * 4),
            Math.max(box[2], x * 4 + 4),
            Math.max(box[3], y * 4 + 4),
          ];
    if (++done % 20 === 0) status(`Cadrage… ${done}/${blobs.size}`);
  }
  const M = 64;
  const cx = Math.max(0, box[0] - M) & ~1;
  const cy = Math.max(0, box[1] - M) & ~1;
  const cw = (Math.min(1920, box[2] + M) - cx) & ~1;
  const ch = (Math.min(1080, box[3] + M) - cy) & ~1;
  // 2. Each distinct image decoded once at full resolution, cropped, reduced to what the renderer needs.
  const cv = new OffscreenCanvas(cw, ch);
  const cc = cv.getContext('2d', { willReadFrequently: true });
  const read = async (id) => {
    const bm = await createImageBitmap(blobs.get(id), cx, cy, cw, ch);
    cc.clearRect(0, 0, cw, ch);
    cc.drawImage(bm, 0, 0);
    bm.close();
    return cc.getImageData(0, 0, cw, ch).data;
  };
  const n = cw * ch;
  const lineMask = new Map();
  const fillMask = new Map();
  // The After Effects composites are decoded only when used (with an animation the crop is large: keeping them all
  // decoded would double the memory peak of the loading).
  const compIds = new Set(Object.values(comp).flat());
  const readComp = async (id) => new Uint8Array(await read(id));
  done = 0;
  const total = ids.size - compIds.size;
  for (const id of new Set([
    ...Object.values(line).flat(),
    ...animIds('line'),
  ])) {
    const px = await read(id);
    const m = new Uint8Array(n);
    // A line is dark: a light construction guide left in a layer is not drawn.
    for (let i = 0; i < n; i++) {
      const l =
        (0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2]) /
        255;
      m[i] = px[i * 4 + 3] * Math.min(1, Math.max(0, (0.8 - l) / 0.5));
    }
    lineMask.set(id, m);
    status(`Préparation des calques… ${++done}/${total}`);
  }
  for (const id of new Set([
    ...Object.values(fill).flat(),
    ...animIds('fill'),
  ])) {
    const px = await read(id);
    const m = new Uint8Array(n);
    // A fill is coloured: grey or black strokes in a colour layer are not fill.
    for (let i = 0; i < n; i++) {
      const r = px[i * 4],
        g = px[i * 4 + 1],
        b = px[i * 4 + 2];
      const mx = Math.max(r, g, b),
        mn = Math.min(r, g, b);
      m[i] = mx > 0 && (mx - mn) / mx > 0.15 ? px[i * 4 + 3] : 0;
    }
    fillMask.set(id, m);
    status(`Préparation des calques… ${++done}/${total}`);
  }
  // An eye exported as its own layer (white, never recoloured): its alpha.
  const eyeMask = new Map();
  for (const id of new Set(animIds('eye'))) {
    const px = await read(id);
    const m = new Uint8Array(n);
    for (let i = 0; i < n; i++) m[i] = px[i * 4 + 3];
    eyeMask.set(id, m);
    status(`Préparation des calques… ${++done}/${total}`);
  }
  for (const id of blobs.keys()) if (!compIds.has(id)) blobs.delete(id);
  // The white eye exists only in the After Effects render: taken from the composite showing the same head drawing
  // (After Effects reads the PNG at 30 i/s in a 24 i/s composition: composite frame k shows source frame ⌊1.25·k⌋).
  const headComp = comp.tete ?? [];
  const srcOf = (k) => Math.min(N - 1, Math.floor((k * 30) / 24));
  const eyeOf = new Map();
  for (const lid of new Set(line.tete)) {
    let k = headComp.findIndex((_, kk) => line.tete[srcOf(kk)] === lid);
    if (k < 0 && headComp.length)
      k = Math.min(
        headComp.length - 1,
        Math.round(line.tete.indexOf(lid) / 1.25),
      );
    const e = new Uint8Array(n);
    const px = k >= 0 ? await readComp(headComp[k]) : null;
    if (px)
      for (let i = 0; i < n; i++) {
        const mn = Math.min(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
        e[i] = px[i * 4 + 3] * Math.min(1, Math.max(0, (mn - 200) / 36));
      }
    // One pixel wider: the line covers the edge, never a gap.
    const d = new Uint8Array(n);
    for (let y = 1; y < ch - 1; y++)
      for (let x = 1; x < cw - 1; x++) {
        let m = 0;
        for (let j = -1; j <= 1; j++)
          for (let i = -1; i <= 1; i++)
            m = Math.max(m, e[(y + j) * cw + x + i]);
        d[y * cw + x] = m;
      }
    eyeOf.set(lid, d);
  }
  // 3. Distinct drawings per source, their maps, the union maps per frame (the Idle, then each depth-split animation).
  const Z = new Uint8Array(n);
  const front = new Map(); // key → layer index
  const back = new Map();
  const union = new Map();
  const F0 = [],
    FM = [],
    B0 = [],
    BM = [],
    U = [];
  const half = (cw >> 1) * (ch >> 1);
  const make = (L1, L2, F1, F2, E, minus) => {
    const t = new Uint8Array(n * 4);
    const Lf = new Float32Array(n);
    const Sf = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const l = Math.max(L1[i], L2[i]) / 255;
      // The head's colour layer also holds the tail's fill: the tail's own fill is taken out of it.
      const f1 = (F1[i] / 255) * (1 - minus[i] / 255);
      const f = Math.max(f1, F2[i] / 255);
      const e = E[i] / 255;
      const s = 1 - (1 - l) * (1 - f) * (1 - e);
      t[i * 4] = l * 255;
      t[i * 4 + 1] = f * 255;
      t[i * 4 + 2] = e * 255;
      t[i * 4 + 3] = s * 255;
      Lf[i] = l;
      Sf[i] = s;
    }
    return { t, Lf, Sf };
  };
  const toS = (t) => {
    const s = new Float32Array(n);
    for (let i = 0; i < n; i++) s[i] = t[i * 4 + 3] / 255;
    return s;
  };
  /** One frame: its FRONT and BACK drawings (built once per key by `mf` / `mb`) and their union maps. */
  const frameOf = (fk, mf, bk, mb) => {
    let fl = front.get(fk);
    let sF;
    if (fl === undefined) {
      const g = mf();
      fl = F0.length;
      front.set(fk, fl);
      F0.push(g.t);
      FM.push(groupMaps(g.Lf, g.Sf, cw, ch).data);
      sF = g.Sf;
    }
    let bl = back.get(bk);
    let sB;
    if (bl === undefined) {
      const g = mb();
      bl = B0.length;
      back.set(bk, bl);
      B0.push(g.t);
      BM.push(groupMaps(g.Lf, g.Sf, cw, ch).data);
      sB = g.Sf;
    }
    const uk = `${fk}#${bk}`;
    let ul = union.get(uk);
    if (ul === undefined) {
      ul = U.length;
      union.set(uk, ul);
      U.push(unionMaps(sF ?? toS(F0[fl]), sB ?? toS(B0[bl]), cw, ch).data);
    }
    return { front: fl, back: bl, union: ul };
  };
  const frames = [];
  for (let j = 0; j < N; j++) {
    const fk = [
      line.tete[j],
      fill.tete?.[j],
      line.queue[j],
      fill.queue?.[j],
    ].join('|');
    const bk = [line.corps[j], fill.corps?.[j]].join('|');
    const fq = fill.queue ? fillMask.get(fill.queue[j]) : Z;
    frames.push(
      frameOf(
        fk,
        () =>
          make(
            lineMask.get(line.tete[j]),
            lineMask.get(line.queue[j]),
            fill.tete ? fillMask.get(fill.tete[j]) : Z,
            fq,
            eyeOf.get(line.tete[j]) ?? Z,
            fq,
          ),
        bk,
        () =>
          make(
            lineMask.get(line.corps[j]),
            Z,
            fill.corps ? fillMask.get(fill.corps[j]) : Z,
            Z,
            Z,
            Z,
          ),
      ),
    );
    status(`Cartes (ombres, distances, halo)… ${j + 1}/${N}`);
    await new Promise((r) => setTimeout(r, 0));
  }
  // Until an animation's eye is exported as its own layer, a FRONT drawing identical to an Idle pose (its raccord
  // frames) takes that pose's eye from the After Effects render: the eye does not change at the raccord.
  const idleFronts = [
    ...new Set(line.tete.map((t, k) => `${t}|${line.queue[k]}`)),
  ].map((key) => {
    const [t, q] = key.split('|');
    const a = lineMask.get(t),
      b = lineMask.get(q);
    const mx = new Uint8Array(n);
    let sum = 0;
    for (let i = 0; i < n; i++) sum += mx[i] = Math.max(a[i], b[i]);
    return { t, mx, sum };
  });
  const eyeCache = new Map();
  const eyeFromIdle = (lid) => {
    if (!lid) return Z;
    if (eyeCache.has(lid)) return eyeCache.get(lid);
    const L = lineMask.get(lid);
    let sum = 0;
    for (let i = 0; i < n; i++) sum += L[i];
    let eye = Z;
    for (const c of idleFronts) {
      if (Math.abs(c.sum - sum) > 0.002 * Math.max(1, sum)) continue;
      let d = 0;
      for (let i = 0; i < n && d <= 50; i++)
        if (Math.abs(c.mx[i] - L[i]) > 32) d++;
      if (d <= 50) {
        eye = eyeOf.get(c.t) ?? Z;
        break;
      }
    }
    eyeCache.set(lid, eye);
    return eye;
  };
  const clips = { idle: frames };
  const checks = [];
  for (const [name, a] of Object.entries(anims)) {
    const len = (r, d) => a[r]?.[d]?.length ?? 0;
    const M = Math.max(
      ...['line', 'fill', 'eye'].flatMap((r) => [
        len(r, 'avant'),
        len(r, 'arriere'),
      ]),
    );
    const at = (r, d, j) => {
      const l = a[r]?.[d];
      return l?.length ? l[Math.min(j, l.length - 1)] : null;
    };
    const m = (id, map) => (id && map.get(id)) || Z;
    const counts = ['line', 'fill'].flatMap((r) =>
      ['avant', 'arriere'].map((d) => len(r, d)),
    );
    if (new Set(counts).size > 1)
      checks.push(
        `« ${name} » : nombres de frames différents (trait avant ${counts[0]}, arrière ${counts[1]} ; aplat avant ${counts[2]}, arrière ${counts[3]}).`,
      );
    const empty = (id, map) => !id || !(map.get(id) ?? Z).some((v) => v > 8);
    const noFill = { avant: [], arriere: [] };
    const list = [];
    for (let j = 0; j < M; j++) {
      const [la, fa, ea] = ['line', 'fill', 'eye'].map((r) =>
        at(r, 'avant', j),
      );
      const [lr, fr, er] = ['line', 'fill', 'eye'].map((r) =>
        at(r, 'arriere', j),
      );
      // A line without its fill at the same depth: over the webcam it shows as an empty outline (fill hidden behind).
      if (!empty(la, lineMask) && empty(fa, fillMask))
        noFill.avant.push(`${j}${empty(fr, fillMask) ? '' : '*'}`);
      if (!empty(lr, lineMask) && empty(fr, fillMask))
        noFill.arriere.push(`${j}${empty(fa, fillMask) ? '' : '*'}`);
      list.push(
        frameOf(
          `${name}:A|${la}|${fa}|${ea}`,
          () =>
            make(
              m(la, lineMask),
              Z,
              m(fa, fillMask),
              Z,
              ea ? m(ea, eyeMask) : eyeFromIdle(la),
              Z,
            ),
          `${name}:R|${lr}|${fr}|${er}`,
          () => make(m(lr, lineMask), Z, m(fr, fillMask), Z, m(er, eyeMask), Z),
        ),
      );
      status(`Cartes de « ${name} »… ${j + 1}/${M}`);
      await new Promise((r) => setTimeout(r, 0));
    }
    for (const d of ['avant', 'arriere'])
      if (noFill[d].length)
        checks.push(
          `« ${name} » : trait ${d === 'avant' ? 'avant' : 'arrière'} sans aplat ${d === 'avant' ? 'avant' : 'arrière'} aux frames ${noFill[d].join(', ')}${noFill[d].some((x) => x.endsWith('*')) ? ` (* : son aplat est dans ${d === 'avant' ? 'l’arrière' : 'l’avant'})` : ''}.`,
        );
    if (!len('eye', 'avant') && !len('eye', 'arriere'))
      checks.push(
        `« ${name} » : pas de calque d’œil (oeil-avant-${name} / oeil-arriere-${name}) ; œil repris de l’Idle sur les frames identiques à sa pose seulement.`,
      );
    clips[name] = list;
  }
  for (const x of man.ignored ?? []) checks.push(`Ignoré : ${x}.`);
  // The After Effects composites, as rendered (reference panel, not recolourable).
  const AF = [],
    AB = [];
  const aeFront = new Map(),
    aeBack = new Map();
  const ae = [];
  const K = Math.min(
    comp.tete?.length ?? 0,
    comp.queue?.length ?? 0,
    comp.corps?.length ?? 0,
  );
  for (let k = 0; k < K; k++) {
    const fk = `${comp.tete[k]}|${comp.queue[k]}`;
    if (!aeFront.has(fk)) {
      const a = await readComp(comp.tete[k]),
        b = await readComp(comp.queue[k]);
      const t = new Uint8Array(n * 4);
      for (let i = 0; i < n * 4; i += 4) {
        const s = a[i + 3] >= b[i + 3] ? a : b;
        t[i] = s[i];
        t[i + 1] = s[i + 1];
        t[i + 2] = s[i + 2];
        t[i + 3] = s[i + 3];
      }
      aeFront.set(fk, AF.length);
      AF.push(t);
    }
    if (!aeBack.has(comp.corps[k])) {
      aeBack.set(comp.corps[k], AB.length);
      AB.push(await readComp(comp.corps[k]));
    }
    ae.push({ front: aeFront.get(fk), back: aeBack.get(comp.corps[k]) });
  }
  blobs.clear();
  R.array('tF0', F0, cw, ch);
  R.array('tB0', B0, cw, ch);
  R.array('tFM', FM, cw >> 1, ch >> 1);
  R.array('tBM', BM, cw >> 1, ch >> 1);
  R.array('tU', U, cw >> 1, ch >> 1);
  R.array('tAF', AF.length ? AF : [new Uint8Array(n * 4)], cw, ch);
  R.array('tAB', AB.length ? AB : [new Uint8Array(n * 4)], cw, ch);
  // Debug hook (headless checks). The pixel arrays stay on the GPU only: with an animation they weigh a few hundred Mo.
  window.__labData = { crop: [cx, cy, cw, ch], frames, clips, line, fill };
  const mb =
    ((F0.length + B0.length + AF.length + AB.length) * n * 4 +
      (FM.length + BM.length + U.length) * half * 4) /
    1e6;
  return {
    N,
    crop: [cx, cy, cw, ch],
    frames,
    clips,
    checks,
    ae,
    counts: {
      front: F0.length,
      back: B0.length,
      union: U.length,
      ae: AF.length + AB.length,
    },
    mb,
    source: man.source,
  };
}

// --- Drawing ------------------------------------------------------------------------------------------------------

const variantById = (id) =>
  S.variants.find((v) => v.id === id) ?? S.presets.find((p) => p.id === id);
function currentColor(t) {
  if (!S.rainbow) return hexRgb(S.color);
  const [r, g, b] = hexRgb(S.color);
  const mx = Math.max(r, g, b),
    mn = Math.min(r, g, b);
  const s = Math.max(0.55, mx ? (mx - mn) / mx : 0),
    v = Math.max(0.85, mx);
  const h = (t * 0.08) % 1;
  const f = (n) => {
    const k = (n + h * 6) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return [f(5), f(3), f(1)];
}

const animName = () => Object.keys(D.clips).find((k) => k !== 'idle');

/** The frames played for the chosen clip; the chain waits for the Idle's entry frame and resumes on its resume frame. */
function retime() {
  const of = (name) =>
    D.clips[name].map((rec, j, a) => ({ clip: name, j, n: a.length, rec }));
  const idle = of('idle');
  const a = animName();
  const N = idle.length;
  const at = (x) => Math.min(N - 1, Math.max(0, Math.round(x)));
  T =
    !a || S.clip === 'idle'
      ? idle
      : S.clip !== 'seq'
        ? of(S.clip)
        : [
            ...idle,
            ...idle.slice(0, at(S.rot.entry)),
            ...of(a),
            ...idle.slice(at(S.rot.resume)),
          ];
  S.frame = Math.min(S.frame, T.length - 1);
  $('#scrub').max = T.length - 1;
}

/** The look drawn at this frame: during an animation, the panel's look moves toward the spectral one and back. */
function lookAt(params, tf) {
  if (tf.clip === 'idle' || !S.rot.on) return params;
  const w = lookWeight(tf.j, tf.n, S.rot.rampIn, S.rot.rampOut);
  return w > 0 ? mixLook(params, spectralLook(params, S.rot), w) : params;
}

function sceneState(base, t) {
  const tf = T[S.frame];
  const fr = tf.rec;
  const ak =
    D.ae.length && tf.clip === 'idle'
      ? D.ae[Math.min(D.ae.length - 1, Math.floor((tf.j * 24) / 30))]
      : { front: 0, back: 0 };
  return {
    view: S.scene ? SCENE : D.crop,
    crop: D.crop,
    cam: CAM,
    showCam: S.showCam,
    camKind: 0,
    bg: S.bg,
    naive: false,
    ae: false,
    time: t,
    seedF: fr.front,
    seedB: fr.back,
    layers: {
      front: fr.front,
      back: fr.back,
      union: fr.union,
      aeFront: ak.front,
      aeBack: ak.back,
    },
    color: currentColor(t),
    eye: hexRgb(S.eye),
    frame: null,
    ...base,
    params: base.fixedLook ? base.params : lookAt(base.params ?? {}, tf),
  };
}

function layout(items, aspect, area, labelH = 38) {
  const gap = 10;
  let best = null;
  for (let cols = 1; cols <= items.length; cols++) {
    const rows = Math.ceil(items.length / cols);
    const w = Math.min(
      (area.w - gap * (cols + 1)) / cols,
      ((area.h - gap * (rows + 1)) / rows - labelH) * aspect,
    );
    if (!best || w > best.w) best = { cols, w };
  }
  const w = Math.floor(best.w);
  const h = Math.floor(w / aspect);
  return items.map((it, i) => ({
    ...it,
    rect: {
      x: gap + (i % best.cols) * (w + gap),
      y: gap + Math.floor(i / best.cols) * (h + labelH + gap),
      w,
      h,
    },
  }));
}

function buildPanels() {
  dirty = true;
  const box = $('#stage').getBoundingClientRect();
  const area = { w: box.width, h: box.height };
  const aspect = S.scene ? 16 / 9 : D.crop[2] / D.crop[3];
  const vp = (id) => ({ params: variantById(id).params });
  // V7 × V8: V07 and V08 beside their hybrids (and the presets made from them).
  const item = (id) => {
    const v = variantById(id);
    const preset = S.presets.includes(v);
    return {
      id,
      name: preset ? `★ ${v.name}` : `${v.id} · ${v.name}`,
      idea: preset ? `Preset enregistré (base ${v.base})` : v.idea,
      base: { params: v.params },
    };
  };
  // Sélection: H3 and his « Hybride (ma proposition) » preset as references, then the four resserrées.
  const mine = S.presets.find((p) =>
    p.name.startsWith('Hybride (ma proposition)'),
  )?.id;
  if (S.tab === 'rot') {
    const look = variantById(S.rot.look) ?? variantById('H3');
    const lname = look.id.startsWith('P')
      ? `★ ${look.name}`
      : `${look.id} · ${look.name}`;
    panels = layout(
      [
        {
          id: 'ROT',
          name: `${S.rot.on ? 'Évolution spectrale' : 'Sans évolution'} · Idle ${lname}`,
          idea: 'Deux sources comme OBS : arrière, webcam, avant.',
          base: { params: look.params },
        },
        ...(S.rot.compare
          ? [
              {
                id: 'ROT0',
                name: `Look de l’Idle partout · ${lname}`,
                idea: 'Comparaison sans évolution.',
                base: { params: look.params, fixedLook: true },
              },
            ]
          : []),
      ],
      aspect,
      area,
    );
  } else if (S.tab === 'sel') {
    const refs = ['H3', mine].filter(Boolean);
    const ids = S.selected
      ? [...new Set([S.selected, ...refs])]
      : [
          ...refs,
          ...S.variants.filter((v) => v.family === 'SEL').map((v) => v.id),
          ...S.presets
            .filter((p) => p.id !== mine && String(p.base).startsWith('S'))
            .map((p) => p.id),
        ];
    panels = layout(
      ids.map((id) => ({
        ...item(id),
        idea:
          refs.includes(id) && id !== S.selected
            ? `Référence · ${item(id).idea}`
            : item(id).idea,
      })),
      aspect,
      area,
    );
  } else if (S.tab === 'v78') {
    const fam = S.variants.filter((v) => v.family === 'V78').map((v) => v.id);
    const ids = S.selected
      ? [...new Set([S.selected, 'V07', 'V08'])]
      : [
          'V07',
          'V08',
          ...fam,
          ...S.presets
            .filter((p) => ['V07', 'V08', ...fam].includes(p.base))
            .map((p) => p.id),
        ];
    panels = layout(ids.map(item), aspect, area);
  } else if (S.tab === 'variants' && !S.selected) {
    const items = [
      {
        id: 'AE',
        name: 'Référence After Effects',
        idea: 'Ton rendu AE tel quel (non recolorable).',
        base: { ae: true },
      },
      ...S.variants.map((v) => ({
        id: v.id,
        name: `${v.id} · ${v.name}`,
        idea: v.idea,
        base: vp(v.id),
      })),
      ...S.presets.map((p) => ({
        id: p.id,
        name: `★ ${p.name}`,
        idea: `Preset enregistré (base ${p.base})`,
        base: { params: p.params },
      })),
    ];
    panels = layout(items, aspect, area);
  } else if (S.tab === 'variants') {
    const v = variantById(S.selected);
    const cmp =
      S.compare === 'AE'
        ? { id: 'AE', name: 'Référence After Effects', base: { ae: true } }
        : {
            id: S.compare,
            name: `${S.compare} · ${variantById(S.compare)?.name ?? ''}`,
            base: vp(S.compare),
          };
    panels = layout(
      [
        {
          id: v.id,
          name: `${v.id} · ${v.name}`,
          idea: v.idea,
          base: { params: v.params },
        },
        { ...cmp, idea: 'Comparaison' },
      ],
      aspect,
      area,
    );
  } else if (S.tab === 'alpha') {
    const p = variantById(S.alphaVariant).params;
    const items = [];
    for (const naive of [true, false])
      for (const a of [1, 0.75, 0.5, 0.25])
        items.push({
          id: `${naive}${a}`,
          name: `${naive ? 'Naïve' : 'Corrigée'} · ${a * 100} %`,
          idea: naive
            ? 'Chaque calque transparent séparément'
            : 'Un seul objet transparent',
          base: { naive, camKind: 1, params: { ...p, opacity: a }, bg: 4 },
        });
    panels = layout(items, aspect, area);
  } else {
    const p = variantById(S.frameVariant).params;
    const sel = S.selected
      ? S.frames.filter((f) => f.mode === S.frameSel)
      : S.frames;
    panels = layout(
      sel.map((f) => ({
        id: `F${f.mode}`,
        name: f.name,
        idea: f.idea,
        base: {
          view: SCENE,
          params: p,
          frame: { ...f.params, mode: f.mode, color: hexRgb(S.frameColor) },
        },
      })),
      16 / 9,
      area,
    );
  }
  const labels = $('#labels');
  labels.innerHTML = panels
    .map(
      (p) =>
        `<div class="lbl${p.id === S.selected ? ' on' : ''}" data-id="${esc(p.id)}" style="left:${p.rect.x}px;top:${p.rect.y + p.rect.h}px;width:${p.rect.w}px"><b>${esc(p.name)}</b><span>${esc(p.idea ?? '')}</span></div>`,
    )
    .join('');
}

let lastDraw = 0;
let gpuMs = null;
// Paused, nothing is redrawn until something changes (frame, colour, dose, layout): no work while you look.
let dirty = true;
function draw(now) {
  requestAnimationFrame(draw);
  if (!D || now - lastDraw < 30) return;
  if (!S.playing && !dirty) return;
  dirty = false;
  lastDraw = now;
  const t = (now - t0) / 1000;
  if (S.playing) S.frame = Math.floor(((now - t0) / 1000) * S.fps) % T.length;
  const tf = T[S.frame];
  const dpr = R.dpr;
  const start = performance.now();
  R.gl.clearColor(0.05, 0.055, 0.065, 1);
  R.gl.clear(R.gl.COLOR_BUFFER_BIT);
  for (const p of panels) {
    if (p.id === 'AE' && tf.clip !== 'idle') continue; // the After Effects reference exists for the Idle only
    const base = p.id === 'AE' ? { ...p.base, params: { opacity: 1 } } : p.base;
    const st = sceneState(base, t);
    if (S.tab === 'frame' || base.view) st.view = base.view ?? st.view;
    R.panel(
      {
        x: Math.round(p.rect.x * dpr),
        y: Math.round(p.rect.y * dpr),
        w: Math.round(p.rect.w * dpr),
        h: Math.round(p.rect.h * dpr),
      },
      st,
    );
  }
  const ms = performance.now() - start;
  $('#frameno').textContent =
    T.length === tf.n
      ? `${tf.j + 1}/${tf.n}`
      : `${tf.clip === 'idle' ? 'Idle' : tf.clip} ${tf.j + 1}/${tf.n}`;
  const mark = $('#rmark');
  if (mark) {
    const on = tf.clip !== 'idle';
    mark.setAttribute('cx', on ? (tf.j / Math.max(1, tf.n - 1)) * 240 : -10);
    mark.setAttribute(
      'cy',
      38 - (on ? lookWeight(tf.j, tf.n, S.rot.rampIn, S.rot.rampOut) : 0) * 32,
    );
  }
  $('#scrub').value = S.frame;
  $('#perf').textContent =
    `${panels.length} rendus · CPU ${ms.toFixed(1)} ms${gpuMs ? ` · GPU ${gpuMs.toFixed(1)} ms` : ''}`;
}

// --- Controls -----------------------------------------------------------------------------------------------------

function resize() {
  const c = $('#gl');
  const box = $('#stage').getBoundingClientRect();
  R.dpr = Math.min(R.software ? 1 : 1.5, devicePixelRatio || 1);
  c.width = Math.round(box.width * R.dpr);
  c.height = Math.round(box.height * R.dpr);
  c.style.width = `${box.width}px`;
  c.style.height = `${box.height}px`;
  if (D) buildPanels();
}

function sliders(params, meta, onChange, prefix) {
  const fams = {};
  for (const [k, m] of Object.entries(meta))
    (fams[m.fam ?? ''] ??= []).push([k, m]);
  return Object.entries(fams)
    .map(
      ([fam, list]) =>
        `${fam ? `<h4>${esc(fam)}</h4>` : ''}${list
          .map(([k, m]) => {
            const v = params[k] ?? 0;
            return `<label class="sl${v && m.min === 0 ? ' used' : ''}"><span>${esc(m.label)}${m.cost ? `<i title="${esc(COST[m.cost])}">${m.cost === 'pre' ? 'pré' : m.cost === 'rt' ? 'rt' : m.cost === 'heavy' ? '€€' : 'lab'}</i>` : ''}</span><input type="range" data-${prefix}="${k}" min="${m.min}" max="${m.max}" step="${m.step}" value="${v}"><b>${Number(v).toFixed(m.step >= 1 ? 0 : 2)}${m.unit ?? ''}</b></label>`;
          })
          .join('')}`,
    )
    .join('');
}

/** The look weight over the animation's frames (0 = the Idle's look, 1 = the spectral end), as SVG points. */
function curve() {
  const a = D && animName();
  const n = a ? D.clips[a].length : 0;
  return Array.from(
    { length: n },
    (_, j) =>
      `${((j / Math.max(1, n - 1)) * 240).toFixed(1)},${(38 - lookWeight(j, n, S.rot.rampIn, S.rot.rampOut) * 32).toFixed(1)}`,
  ).join(' ');
}

function side() {
  const el = $('#side');
  if (S.tab === 'rot') {
    const a = D && animName();
    const N = D ? D.clips.idle.length : 1;
    const links = {
      entry: { label: 'Entrée (frame de l’Idle)', min: 0, max: N - 1, step: 1 },
      resume: {
        label: 'Reprise (frame de l’Idle)',
        min: 0,
        max: N - 1,
        step: 1,
      },
    };
    el.innerHTML = `<h3>Rotation</h3>
      ${a ? `<p class="idea">L’Idle garde son look. Pendant « ${esc(a)} », le dragon devient progressivement plus spectral (plus transparent, trait plus lumineux, glow plus présent), puis revient exactement au look de l’Idle sur la dernière frame : le raccord ne saute pas. L’évolution dépend seulement de la frame : les sources avant et arrière la calculent pareil.</p>` : '<p class="idea">Aucune animation avant / arrière dans le dossier (line-avant-…, couleur-avant-…, line-arriere-…, couleur-arriere-…).</p>'}
      <div class="row"><span>Idle</span><select id="rlook" title="Look de l’Idle">${[...S.variants, ...S.presets].map((v) => `<option value="${esc(v.id)}" ${v.id === S.rot.look ? 'selected' : ''}>${esc(S.presets.includes(v) ? `★ ${v.name}` : `${v.id} · ${v.name}`)}</option>`).join('')}</select></div>
      <div class="row"><button id="ron" class="${S.rot.on ? 'on' : ''}">Évolution spectrale</button><button id="rcmp" class="${S.rot.compare ? 'on' : ''}">Comparer sans</button></div>
      <h4>Vers le spectral (au plus fort)</h4>
      ${sliders(S.rot, ROT_PARAMS, null, 'r')}
      <svg viewBox="-4 0 248 44" width="100%" height="56" aria-label="Évolution sur l’animation"><line x1="0" y1="38" x2="240" y2="38" stroke="#3a3f4b"/><line x1="0" y1="6" x2="240" y2="6" stroke="#3a3f4b" stroke-dasharray="2 3"/><polyline id="rcurve" points="${curve()}" fill="none" stroke="#7dede3" stroke-width="1.5"/><circle id="rmark" r="3" cx="-10" cy="38" fill="#fff"/></svg>
      <p class="legend">Bas = look de l’Idle, haut = spectral, de la 1ʳᵉ à la dernière frame de l’animation.</p>
      <h4>Raccords avec l’Idle</h4>
      ${sliders(S.rot, links, null, 'r')}
      <p class="idea">La 1ʳᵉ frame de la rotation est la pose de l’Idle frame 0 (tête et queue identiques au pixel) : entrée 0. Sa dernière frame est la même pose et l’Idle tient ses frames 0 à 2 : reprise 1. Animation « Idle → rotation → Idle » en haut pour voir l’enchaînement.</p>
      <div class="row"><button id="rsave">Enregistrer ces réglages</button></div>
      <h4>Contrôle des exports</h4>${D?.checks?.length ? D.checks.map((c) => `<p class="idea">${esc(c)}</p>`).join('') : '<p class="idea">Rien à signaler.</p>'}`;
  } else if (
    (S.tab === 'variants' || S.tab === 'v78' || S.tab === 'sel') &&
    S.selected
  ) {
    const v = variantById(S.selected);
    el.innerHTML = `<h3>${esc(v.id)} · ${esc(v.name)}</h3><p class="idea">${esc(v.idea)}</p>
      ${S.tab === 'v78' ? '<p class="idea">À côté : V7 et V8. Échap = retour au panel.</p>' : ''}
      ${S.tab === 'sel' ? '<p class="idea">À côté : H3 et ton preset « Hybride (ma proposition) ». Échap = retour à la sélection.</p>' : ''}
      <div class="row"${S.tab === 'v78' || S.tab === 'sel' ? ' hidden' : ''}><span>Comparer avec</span><select id="cmp">${['V00', 'AE', ...S.variants.map((x) => x.id).filter((x) => x !== 'V00')].map((id) => `<option ${id === S.compare ? 'selected' : ''}>${id}</option>`).join('')}</select></div>
      <div class="row"><button id="reset">Remettre les doses d’origine</button><button id="save">Enregistrer comme preset</button></div>
      <h4>Entre-deux</h4>${MACROS.map((m) => {
        const x = m.get(v.params);
        return `<label class="sl used"><span>${esc(m.label)}</span><input type="range" data-m="${m.key}" min="0" max="1" step="0.01" value="${x}"><b>${x.toFixed(2)}</b></label>`;
      }).join('')}
      <p class="legend">Chaque réglage d’entre-deux bouge ensemble quelques doses détaillées ci-dessous.</p>
      ${sliders(v.params, PARAMS, null, 'p')}
      <p class="legend"><i>pré</i> calculé une fois par dessin · <i>rt</i> léger en temps réel · <i>€€</i> temps réel coûteux</p>`;
  } else if (S.tab === 'frame') {
    const f = S.frames.find((x) => x.mode === S.frameSel);
    el.innerHTML = `<h3>Cadre webcam</h3><p class="idea">Passe derrière la tête et la queue, devant la webcam. Rectangle exact de ta référence : ${CAM.join(' · ')}.</p>
      <div class="row"><span>Variante</span><select id="fsel">${S.frames.map((x) => `<option value="${x.mode}" ${x.mode === S.frameSel ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
      <div class="row"><span>Dragon</span><select id="fvar">${S.variants.map((x) => `<option ${x.id === S.frameVariant ? 'selected' : ''}>${x.id}</option>`).join('')}</select></div>
      <div class="row"><span>Couleur du cadre</span><input type="color" id="fcol" value="${S.frameColor}"></div>
      <div class="row"><button id="fone">${S.selected ? 'Voir les 7 variantes' : 'Agrandir la variante'}</button></div>
      ${sliders(f.params, FRAME_PARAMS, null, 'f')}`;
  } else if (S.tab === 'alpha') {
    el.innerHTML = `<h3>Transparence</h3><p class="idea">Rayures derrière et dans la webcam pour révéler les doubles opacités. Regarde le cou (tête sur corps, hors webcam), l’œil (le trait du corps passe dessous), les bords de la webcam. Fais défiler les frames : la correction tient sur toute l’animation.</p>
      <div class="row"><span>Variante</span><select id="avar">${S.variants.map((x) => `<option ${x.id === S.alphaVariant ? 'selected' : ''}>${x.id}</option>`).join('')}</select></div>
      <p class="idea"><b>Naïve</b> : tête, corps, queue (trait et aplat) chacun transparent : les zones superposées s’opacifient, le trait caché réapparaît.<br><b>Corrigée</b> : le dragon est composé à pleine opacité puis rendu transparent une seule fois ; la source ARRIÈRE découpe exactement ce que l’AVANT recouvre (même frame, même horloge) — la webcam réelle reste entre les deux.</p>`;
  } else {
    el.innerHTML = `${S.tab === 'sel' ? '<h3>Sélection</h3><p class="idea">Tes deux références (H3 et ton preset « Hybride (ma proposition) »), puis quatre versions : <b>S1</b> H3 nettoyé, <b>S2</b> H3 + texture intérieure, <b>S3</b> ton hybride + texture fantôme, <b>S4</b> l’équilibrée que je recommande. Toutes : trait blanc lumineux, halo fixe (plus de volutes), halo allégé sur la webcam, rien qui scintille. Clique pour agrandir à côté des deux références.</p>' : ''}${S.tab === 'v78' ? '<h3>V7 × V8</h3><p class="idea">V7 et V8, puis six hybrides : H1 proche de V7, H2 proche de V8, trois entre-deux (lumineux, fantôme, matière) et H6, ma meilleure hybride. Grain, papier et trait fixes ; seules les volutes du halo bougent ; aucun line boil. Clique pour agrandir à côté de V7 et V8, doser (réglages « Entre-deux » en haut), enregistrer.</p>' : ''}<h3>Variantes</h3><p class="idea">Toutes jouent la même frame. Clique une variante pour l’agrandir, la doser et la comparer. Espace = lecture/pause, ← → = image par image.</p>
      <p class="idea">${D ? `${D.counts.front} dessins avant · ${D.counts.back} arrière · ${D.N} frames · cartes ${D.mb.toFixed(0)} Mo GPU` : ''}</p>
      <h4>Mes presets</h4>${S.presets.length ? S.presets.map((p) => `<div class="row"><span>★ ${esc(p.name)}</span><button data-del="${esc(p.name)}">Supprimer</button></div>`).join('') : '<p class="idea">Aucun.</p>'}`;
  }
}

function refresh() {
  document
    .querySelectorAll('[data-tab]')
    .forEach((b) => b.classList.toggle('on', b.dataset.tab === S.tab));
  $('#play').textContent = S.playing ? '❚❚' : '▶';
  $('#rainbow').classList.toggle('on', S.rainbow);
  $('#cam').classList.toggle('on', S.showCam);
  $('#scene').classList.toggle('on', S.scene);
  document
    .querySelectorAll('[data-bg]')
    .forEach((b) => b.classList.toggle('on', Number(b.dataset.bg) === S.bg));
  document
    .querySelectorAll('[data-fps]')
    .forEach((b) => b.classList.toggle('on', Number(b.dataset.fps) === S.fps));
  if (D) buildPanels();
  side();
}

async function loadPresets() {
  const all = await (await fetch('/api/presets')).json();
  const rot = all.find((p) => p.data?.kind === 'rotation');
  if (rot) Object.assign(S.rot, rot.data.rot);
  const list = all.filter((p) => p.data?.kind !== 'rotation');
  S.presets = list.map((p, i) => ({
    id: `P${i}`,
    name: p.name,
    base: p.data?.base,
    params: { ...p.data?.params },
    idea: 'preset',
  }));
}

function setFrame(f) {
  S.playing = false;
  S.frame = ((f % T.length) + T.length) % T.length;
  refresh();
}

function wire() {
  $('#swatches').innerHTML = SWATCHES.map(
    ([n, c]) =>
      `<button class="sw" title="${esc(n)}" data-color="${c}" style="background:${c}"></button>`,
  ).join('');
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('button, .lbl');
    if (!b) {
      const r = $('#stage').getBoundingClientRect();
      const x = e.clientX - r.left,
        y = e.clientY - r.top;
      const hit = panels.find(
        (p) =>
          x >= p.rect.x &&
          y >= p.rect.y &&
          x <= p.rect.x + p.rect.w &&
          y <= p.rect.y + p.rect.h,
      );
      if (hit && e.target.closest('#stage')) select(hit.id);
      return;
    }
    if (b.classList.contains('lbl')) return select(b.dataset.id);
    if (b.dataset.tab) {
      S.tab = b.dataset.tab;
      S.selected = null;
      return refresh();
    }
    if (b.dataset.color) {
      S.color = b.dataset.color;
      S.rainbow = false;
      $('#pick').value = S.color;
      return refresh();
    }
    if (b.dataset.bg) {
      S.bg = Number(b.dataset.bg);
      return refresh();
    }
    if (b.dataset.fps) {
      S.fps = Number(b.dataset.fps);
      return refresh();
    }
    if (b.dataset.del) {
      await fetch('/api/presets', {
        method: 'POST',
        body: JSON.stringify({ name: b.dataset.del, delete: true }),
      });
      await loadPresets();
      return refresh();
    }
    switch (b.id) {
      case 'play':
        S.playing = !S.playing;
        if (S.playing) t0 = performance.now() - (S.frame / S.fps) * 1000;
        return refresh();
      case 'prev':
        return setFrame(S.frame - 1);
      case 'next':
        return setFrame(S.frame + 1);
      case 'rainbow':
        S.rainbow = !S.rainbow;
        return refresh();
      case 'cam':
        S.showCam = !S.showCam;
        return refresh();
      case 'scene':
        S.scene = !S.scene;
        return refresh();
      case 'back':
        S.selected = null;
        return refresh();
      case 'reset': {
        const o = VARIANTS.find((x) => x.id === S.selected);
        if (o) variantById(S.selected).params = { ...o.params };
        return refresh();
      }
      case 'save': {
        const v = variantById(S.selected);
        const name = prompt('Nom du preset', `${v.name} (moi)`);
        if (!name) return;
        await fetch('/api/presets', {
          method: 'POST',
          body: JSON.stringify({
            name,
            data: {
              base: v.id,
              params: v.params,
              color: S.color,
              eye: S.eye,
              rainbow: S.rainbow,
            },
          }),
        });
        await loadPresets();
        status(`Preset « ${name} » enregistré.`);
        return refresh();
      }
      case 'fone':
        S.selected = S.selected ? null : 'frame';
        return refresh();
      case 'ron':
        S.rot.on = !S.rot.on;
        return refresh();
      case 'rcmp':
        S.rot.compare = !S.rot.compare;
        return refresh();
      case 'rsave':
        await fetch('/api/presets', {
          method: 'POST',
          body: JSON.stringify({
            name: 'Réglages rotation',
            data: { kind: 'rotation', rot: S.rot },
          }),
        });
        status(
          'Réglages de la rotation enregistrés (rechargés à la prochaine ouverture).',
        );
        return;
    }
  });
  document.addEventListener('input', (e) => {
    const el = e.target;
    if (el.id === 'pick') {
      S.color = el.value;
      S.rainbow = false;
      return refresh();
    }
    if (el.id === 'eye') {
      S.eye = el.value;
      return;
    }
    if (el.id === 'scrub') return setFrame(Number(el.value));
    if (el.id === 'fcol') {
      S.frameColor = el.value;
      return buildPanels();
    }
    const out = el.parentElement?.querySelector('b');
    if (el.dataset.r) {
      const k = el.dataset.r;
      S.rot[k] = Number(el.value);
      if (out)
        out.textContent =
          Number(el.value).toFixed(Number(el.step) >= 1 ? 0 : 2) +
          (ROT_PARAMS[k]?.unit ?? '');
      if (k === 'entry' || k === 'resume') retime();
      $('#rcurve')?.setAttribute('points', curve());
      dirty = true;
      return;
    }
    if (el.dataset.m) {
      const v = variantById(S.selected);
      const m = MACROS.find((x) => x.key === el.dataset.m);
      m.set(v.params, Number(el.value));
      if (out) out.textContent = Number(el.value).toFixed(2);
      // The detailed sliders follow in place (the one under the hand keeps its drag).
      for (const input of document.querySelectorAll('#side [data-p]')) {
        const k = input.dataset.p;
        input.value = v.params[k] ?? 0;
        const b = input.parentElement?.querySelector('b');
        if (b)
          b.textContent =
            Number(input.value).toFixed(Number(input.step) >= 1 ? 0 : 2) +
            (PARAMS[k].unit ?? '');
      }
      return buildPanels();
    }
    if (el.dataset.p) {
      const v = variantById(S.selected);
      v.params[el.dataset.p] = Number(el.value);
      if (out)
        out.textContent =
          Number(el.value).toFixed(Number(el.step) >= 1 ? 0 : 2) +
          (PARAMS[el.dataset.p].unit ?? '');
      return buildPanels();
    }
    if (el.dataset.f) {
      const f = S.frames.find((x) => x.mode === S.frameSel);
      f.params[el.dataset.f] = Number(el.value);
      if (out)
        out.textContent =
          Number(el.value).toFixed(Number(el.step) >= 1 ? 0 : 2) +
          (FRAME_PARAMS[el.dataset.f].unit ?? '');
      return buildPanels();
    }
  });
  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el.id === 'cmp') {
      S.compare = el.value;
      return refresh();
    }
    if (el.id === 'rlook') {
      S.rot.look = el.value;
      return refresh();
    }
    if (el.id === 'clip') {
      S.clip = el.value;
      retime();
      if (S.playing) t0 = performance.now();
      else S.frame = 0;
      return refresh();
    }
    if (el.id === 'avar') {
      S.alphaVariant = el.value;
      return refresh();
    }
    if (el.id === 'fvar') {
      S.frameVariant = el.value;
      return refresh();
    }
    if (el.id === 'fsel') {
      S.frameSel = Number(el.value);
      return refresh();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input, select')) return;
    if (e.key === ' ') {
      e.preventDefault();
      $('#play').click();
    }
    if (e.key === 'ArrowLeft') setFrame(S.frame - 1);
    if (e.key === 'ArrowRight') setFrame(S.frame + 1);
    if (e.key === 'Escape') {
      S.selected = null;
      refresh();
    }
  });
  addEventListener('resize', resize);
}

function select(id) {
  if (
    (S.tab === 'variants' || S.tab === 'v78' || S.tab === 'sel') &&
    id !== 'AE' &&
    variantById(id)
  )
    S.selected = id;
  if (S.tab === 'frame') {
    S.frameSel = Number(String(id).slice(1));
    S.selected = 'frame';
  }
  refresh();
}

async function main() {
  try {
    R = createRenderer($('#gl'));
    wire();
    resize();
    refresh();
    await loadPresets();
    D = await load();
    const a = animName();
    $('#clip').innerHTML = [
      ['idle', 'Idle'],
      ...(a
        ? [
            ['seq', `Idle → ${a} → Idle`],
            [a, a],
          ]
        : []),
    ]
      .map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`)
      .join('');
    if (a) {
      S.clip = 'seq';
      S.tab = 'rot';
    }
    $('#clip').value = S.clip;
    retime();
    status(
      `Prêt · Idle ${D.N} frames${a ? ` · ${a} ${D.clips[a].length} frames` : ''} · ${D.counts.front + D.counts.back} dessins distincts · ${D.counts.union} cartes d’union · ${D.counts.ae} images AE · ${D.mb.toFixed(0)} Mo GPU · source ${D.source}`,
    );
    if (R.software)
      status(
        `⚠ Ton navigateur dessine le WebGL avec le processeur (${R.renderer}), pas avec la carte graphique : le Lab est lent, charge le CPU, et son coût n’est pas celui de l’overlay. Active l’accélération graphique (Brave : Paramètres › Système › « Utiliser l’accélération graphique si disponible », puis relancer) ou ouvre le Lab dans Edge / Chrome. ${$('#status').textContent}`,
      );
    refresh();
  } catch (e) {
    status(`Erreur : ${e.message}`);
    throw e;
  }
  requestAnimationFrame(draw);
}
void main();
window.__lab = S;
