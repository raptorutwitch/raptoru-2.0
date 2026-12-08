/* global window, document, fetch, performance, requestAnimationFrame, setTimeout, devicePixelRatio, addEventListener, prompt, OffscreenCanvas, createImageBitmap */
// Dragon Visual Lab — the page (docs/DRAGON_OVERLAY.md § 7). Loads the artist's layers read-only, precomputes the
// maps of each distinct drawing once, then draws every proposal on the same clock: same frame everywhere.
import {
  bodyLength,
  CHROMA_PARAMS,
  CHROMAS,
  chromaLive,
  packChroma,
  rgbHex,
  SLOTS,
} from './chroma.js';
import { createRenderer } from './gl.js';
import {
  coherence,
  distance,
  eyeSide,
  geodesic,
  groupMaps,
  placeRect,
  placement,
  unionMaps,
  unplaceRect,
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
const LAB_VERSION = 5; // must match scripts/dragon-lab.mjs: a Lab window started before an update is refused
const SCENE = [0, 0, 1920, 1080];
const $ = (s) => document.querySelector(s);
const status = (t) => ($('#status').textContent = t);
const hexRgb = (h) =>
  [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const clone = (o) => JSON.parse(JSON.stringify(o));
const HOME = {
  scale: 1,
  x: 0,
  y: 0,
  ax: CAM[0] + CAM[2] / 2,
  ay: CAM[1] + CAM[3] / 2,
};
// Frames listed as ranges: 0–13, 29–35.
const ranges = (js) =>
  js
    .reduce((r, j) => {
      const last = r.at(-1);
      if (last && j === last[1] + 1) last[1] = j;
      else r.push([j, j]);
      return r;
    }, [])
    .map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`))
    .join(', ');
const esc = (t) =>
  String(t).replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
  );

const S = {
  tab: 'atelier',
  // The combination being built (Atelier): a render (look), a colour treatment, a webcam frame; the placement below.
  combo: {
    look: 'F1',
    chroma: clone(CHROMAS.find((c) => c.id === 'C22')),
    frameOn: false,
    view: 'one',
  },
  xf: { ...HOME }, // the dragon's placement: scale around an anchor of the drawing, position of that anchor
  camLinked: true, // the webcam follows the dragon (the animation's own proportions)
  cam: [...CAM], // the webcam when it is placed on its own (scene px)
  cam169: true,
  diag: false, // coherence view: what a different webcam reveals or hides
  chromas: CHROMAS.map(clone),
  chromaSel: null,
  chromaSet: 'int', // « Couleurs » grid: the inside-the-body set (C15–C22) or the earlier one (C01–C14)
  open: { pos: true, col: true, frame: false, look: false },
  clip: 'idle', // 'idle', an animation alone, or 'seq': Idle → animation → Idle on its raccords
  // Rotation preview: look of the panel (H3, the chosen DA), depth shown, raccords with the Idle.
  rot: { depth: 'both', entry: 0, resume: 1 },
  selected: null,
  compare: 'V00',
  playing: true,
  frame: 0,
  fps: 30,
  color: '#7dede3',
  rainbow: false,
  bg: 0,
  showCam: true,
  scene: false,
  alphaVariant: 'V00',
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
  if (man.labVersion !== LAB_VERSION)
    throw new Error(
      'la fenêtre noire « Dragon Visual Lab » tourne avec une ancienne version (lancée avant la mise à jour) : ferme-la et relance Dragon Visual Lab.cmd.',
    );
  if (man.errors?.length) throw new Error(man.errors.join(' '));
  const line = man.line ?? {};
  const fill = man.fill ?? {};
  const comp = man.comp ?? {};
  const anims = man.anims ?? {};
  const idleEye = man.eye?.idle ?? null; // the Idle's own eye layer (else the eye is taken from the AE composites)
  const cadre = man.cadre?.webcam ?? []; // his webcam frame (After Effects), one PNG or a loop
  const N = line.tete?.length ?? 0;
  if (!N || !line.corps || !line.queue)
    throw new Error(
      'Séquences tete / corps / queue introuvables dans ' + man.source,
    );
  // Every layer of one animation has the same number of frames: otherwise frame j would mix drawings of two exports.
  const lengths = (name, groups) => {
    const all = groups.flatMap(([role, o]) =>
      Object.entries(o ?? {}).map(([k, l]) => [`${role} ${k}`, l.length]),
    );
    if (new Set(all.map(([, n]) => n)).size > 1)
      throw new Error(
        `${name} : nombres de frames différents (${all.map(([k, n]) => `${k} ${n}`).join(', ')}).`,
      );
  };
  lengths('Idle', [
    ['trait', line],
    ['aplat', fill],
  ]);
  for (const [name, a] of Object.entries(man.anims ?? {}))
    lengths(name, [
      ['trait', a.line],
      ['aplat', a.fill],
      ['œil', a.eye],
    ]);
  if (idleEye && idleEye.length !== N)
    throw new Error(
      `Œil de l’Idle : ${idleEye.length} frames pour ${N} frames d’Idle.`,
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
    ...(idleEye ?? []),
    ...cadre,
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
  // An eye exported as its own layer: its alpha, and its own colour (never recoloured): the average of its pixels.
  const eyeMask = new Map();
  const eyeSum = [0, 0, 0, 0];
  for (const id of new Set([...animIds('eye'), ...(idleEye ?? [])])) {
    const px = await read(id);
    const m = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const a = px[i * 4 + 3];
      m[i] = a;
      if (a) for (let c = 0; c < 3; c++) eyeSum[c] += px[i * 4 + c] * a;
      eyeSum[3] += a;
    }
    eyeMask.set(id, m);
    status(`Préparation des calques… ${++done}/${total}`);
  }
  // The webcam frame: r = the neon (alpha × light), g / b = its halo near and wide (two blurs, computed once).
  const blur = (src, r) => {
    let a = Float32Array.from(src);
    const b = new Float32Array(n);
    for (let pass = 0; pass < 3; pass++) {
      for (let y = 0; y < ch; y++) {
        let acc = 0;
        for (let x = -r; x < cw; x++) {
          if (x + r < cw) acc += a[y * cw + x + r];
          if (x - r - 1 >= 0) acc -= a[y * cw + x - r - 1];
          if (x >= 0) b[y * cw + x] = acc / (2 * r + 1);
        }
      }
      for (let x = 0; x < cw; x++) {
        let acc = 0;
        for (let y = -r; y < ch; y++) {
          if (y + r < ch) acc += b[(y + r) * cw + x];
          if (y - r - 1 >= 0) acc -= b[(y - r - 1) * cw + x];
          if (y >= 0) a[y * cw + x] = acc / (2 * r + 1);
        }
      }
    }
    return a;
  };
  const CF = [];
  for (const id of new Set(cadre)) {
    const px = await read(id);
    const m = new Float32Array(n);
    for (let i = 0; i < n; i++)
      m[i] =
        (px[i * 4 + 3] / 255) *
        Math.max(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]) *
        (1 / 255);
    const near = blur(m, 3);
    const wide = blur(m, 9);
    const t = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      t[i * 4] = m[i] * 255;
      t[i * 4 + 1] = Math.min(255, near[i] * 255 * 3);
      t[i * 4 + 2] = Math.min(255, wide[i] * 255 * 6);
      t[i * 4 + 3] = 255;
    }
    CF.push(t);
    status(`Cadre webcam… ${CF.length}/${new Set(cadre).size}`);
  }
  const cadreOf = cadre.map((id) => [...new Set(cadre)].indexOf(id));
  for (const id of blobs.keys()) if (!compIds.has(id)) blobs.delete(id);
  // The white eye exists only in the After Effects render: taken from the composite showing the same head drawing
  // (After Effects reads the PNG at 30 i/s in a 24 i/s composition: composite frame k shows source frame ⌊1.25·k⌋).
  const headComp = comp.tete ?? [];
  const srcOf = (k) => Math.min(N - 1, Math.floor((k * 30) / 24));
  const eyeOf = new Map();
  for (const lid of idleEye ? [] : new Set(line.tete)) {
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
        if (e[i]) for (let c = 0; c < 3; c++) eyeSum[c] += px[i * 4 + c] * e[i];
        eyeSum[3] += e[i];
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
  /** A drawing of one source, built once per key: its layer index (and its coverage when just built). */
  const drawing = (map, L0, LM, key, build) => {
    const l = map.get(key);
    if (l !== undefined) return [l, undefined];
    const g = build();
    map.set(key, L0.length);
    L0.push(g.t);
    LM.push(groupMaps(g.Lf, g.Sf, cw, ch).data);
    return [L0.length - 1, g.Sf];
  };
  /** The union maps of one FRONT drawing with one BACK drawing (the whole dragon at that frame). */
  const unionOf = (fl, bl, sF, sB) => {
    const k = `${fl}#${bl}`;
    let ul = union.get(k);
    if (ul === undefined) {
      ul = U.length;
      union.set(k, ul);
      U.push(unionMaps(sF ?? toS(F0[fl]), sB ?? toS(B0[bl]), cw, ch).data);
    }
    return ul;
  };
  /** One frame = ONE front drawing + ONE back drawing of the same animation and the same frame number. */
  const frameOf = (fk, mf, bk, mb) => {
    const [fl, sF] = drawing(front, F0, FM, fk, mf);
    const [bl, sB] = drawing(back, B0, BM, bk, mb);
    return { front: fl, back: bl, union: unionOf(fl, bl, sF, sB) };
  };
  const frames = [];
  for (let j = 0; j < N; j++) {
    const fk = [
      line.tete[j],
      fill.tete?.[j],
      line.queue[j],
      fill.queue?.[j],
      idleEye?.[j],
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
            (idleEye ? eyeMask.get(idleEye[j]) : eyeOf.get(line.tete[j])) ?? Z,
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
  const clips = { idle: frames };
  const checks = [
    idleEye
      ? 'Idle : œil lu dans son calque dédié (plus rien n’est tiré des composites After Effects).'
      : 'Idle : pas de calque d’œil dédié (couleur-yeux-idle), l’œil est tiré des composites After Effects.',
  ];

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
    const eyeAt = { avant: [], arriere: [], none: [] };
    const list = [];
    for (let j = 0; j < M; j++) {
      const [la, fa] = ['line', 'fill'].map((r) => at(r, 'avant', j));
      const [lr, fr] = ['line', 'fill'].map((r) => at(r, 'arriere', j));
      let ea = at('eye', 'avant', j);
      let er = at('eye', 'arriere', j);
      // Eyes without a depth: with the line around them (the head's own outline), else inside the fill; front on a tie.
      const eid = a.eye?.auto?.length
        ? a.eye.auto[Math.min(j, a.eye.auto.length - 1)]
        : null;
      if (eid && !ea && !er) {
        const e = eyeMask.get(eid);
        if (!e.some((v) => v > 8)) eyeAt.none.push(j);
        else {
          const side = eyeSide(
            e,
            lineMask.get(la),
            lineMask.get(lr),
            fillMask.get(fa),
            fillMask.get(fr),
          );
          if (side === 'avant') ea = eid;
          else er = eid;
          eyeAt[side].push(j);
        }
      }
      // A line without its fill at the same depth: over the webcam it shows as an empty outline (fill hidden behind).
      if (!empty(la, lineMask) && empty(fa, fillMask))
        noFill.avant.push(`${j}${empty(fr, fillMask) ? '' : '*'}`);
      if (!empty(lr, lineMask) && empty(fr, fillMask))
        noFill.arriere.push(`${j}${empty(fa, fillMask) ? '' : '*'}`);
      list.push(
        frameOf(
          `${name}:A|${la}|${fa}|${ea}`,
          () => make(m(la, lineMask), Z, m(fa, fillMask), Z, m(ea, eyeMask), Z),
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
    if (a.eye?.auto)
      checks.push(
        `« ${name} » : yeux (calque sans profondeur) placés devant la webcam aux frames ${ranges(eyeAt.avant) || '–'}, derrière aux frames ${ranges(eyeAt.arriere) || '–'}${eyeAt.none.length ? ` ; aucun œil dessiné aux frames ${ranges(eyeAt.none)}` : ''}. Couleur : celle du PNG.`,
      );
    else if (!len('eye', 'avant') && !len('eye', 'arriere'))
      checks.push(
        `« ${name} » : pas de calque d’œil (oeil-avant-${name} / oeil-arriere-${name}) : pendant l’animation, l’œil a la couleur du dragon (rien n’est repris de l’Idle).`,
      );
    clips[name] = list;
  }
  // 4. Along the body (colour treatments): per frame, the geodesic distance from the eyes through the whole dragon
  // (front + back) on a quarter-size grid. A gap costs more than the drawing — 1.5 behind the webcam (the body hidden
  // there), 4 elsewhere (a wisp apart) — so the path follows the drawing and jumps only where it must.
  const Q = 4;
  const gw = Math.ceil(cw / Q);
  const gh = Math.ceil(ch / Q);
  const low = (t) => {
    const m = new Uint8Array(gw * gh);
    for (let y = 0; y < ch; y++) {
      const row = ((y / Q) | 0) * gw;
      for (let x = 0; x < cw; x++) {
        const a = t[(y * cw + x) * 4 + 3];
        const k = row + ((x / Q) | 0);
        if (a > m[k]) m[k] = a;
      }
    }
    return m;
  };
  const frontLow = new Map();
  const backLow = new Map();
  const lowOf = (map, L0, l) => {
    let m = map.get(l);
    if (!m) map.set(l, (m = low(L0[l])));
    return m;
  };
  const eyes = new Map();
  /** The eyes' centre in one drawing (weighted sums), null without eyes. */
  const eyeCentre = (L0, l, side) => {
    const k = `${side}${l}`;
    if (!eyes.has(k)) {
      const t = L0[l];
      let sx = 0,
        sy = 0,
        sw = 0;
      for (let y = 0; y < ch; y += 2)
        for (let x = 0; x < cw; x += 2) {
          const e = t[(y * cw + x) * 4 + 2];
          if (e > 32) {
            sx += x * e;
            sy += y * e;
            sw += e;
          }
        }
      eyes.set(k, sw > 2000 ? [sx, sy, sw] : null);
    }
    return eyes.get(k);
  };
  const camG = [(CAM[0] - cx) / Q, (CAM[1] - cy) / Q, CAM[2] / Q, CAM[3] / Q];
  const SF = [];
  const fields = new Map();
  const WIN = 8; // frames on each side: the length mapped to 1 changes slowly when the tail hides
  for (const [name, list] of Object.entries(clips)) {
    const n = list.length;
    const loop = name === 'idle';
    const seen = list.map((r) => {
      const sum = [0, 0, 0];
      for (const e of [eyeCentre(F0, r.front, 'F'), eyeCentre(B0, r.back, 'B')])
        if (e) for (let i = 0; i < 3; i++) sum[i] += e[i];
      return sum[2] ? [sum[0] / sum[2], sum[1] / sum[2]] : null;
    });
    // Where the head is hidden (no eye drawn): between the neighbouring frames' eyes (around the loop for the Idle).
    const head = seen.map((e, j) => {
      if (e) return e;
      let a = -1,
        b = -1;
      for (let k = 1; k < n && (a < 0 || b < 0); k++) {
        const pa = loop ? (j - k + n) % n : j - k;
        const pb = loop ? (j + k) % n : j + k;
        if (a < 0 && pa >= 0 && seen[pa]) a = pa;
        if (b < 0 && pb < n && seen[pb]) b = pb;
      }
      if (a < 0 && b < 0) return [cw / 2, ch / 2];
      if (a < 0) return seen[b];
      if (b < 0) return seen[a];
      const da = loop ? (j - a + n) % n : j - a;
      const db = loop ? (b - j + n) % n : b - j;
      const w = da / (da + db);
      return [0, 1].map((i) => seen[a][i] + (seen[b][i] - seen[a][i]) * w);
    });
    list.forEach((r, j) => {
      const gx = Math.min(gw - 1, Math.max(0, Math.round(head[j][0] / Q)));
      const gy = Math.min(gh - 1, Math.max(0, Math.round(head[j][1] / Q)));
      const key = `${r.union}|${gx},${gy}`;
      let f = fields.get(key);
      if (!f) {
        const fl = lowOf(frontLow, F0, r.front);
        const bl = lowOf(backLow, B0, r.back);
        const cost = new Float32Array(gw * gh);
        const valid = new Uint8Array(gw * gh);
        for (let i = 0; i < gw * gh; i++) {
          const x = i % gw;
          const y = (i - x) / gw;
          if (Math.max(fl[i], bl[i]) > 64) {
            cost[i] = 1;
            valid[i] = 1;
          } else
            cost[i] =
              x >= camG[0] &&
              y >= camG[1] &&
              x <= camG[0] + camG[2] &&
              y <= camG[1] + camG[3]
                ? 1.5
                : 4;
        }
        const d = geodesic(cost, gw, gh, gy * gw + gx);
        let dmax = 0;
        for (let i = 0; i < d.length; i++)
          if (valid[i] && d[i] > dmax) dmax = d[i];
        // Outside the drawing (halo, soft edges): the value of the nearest drawn pixel.
        SF.push(
          distance(
            valid,
            gw,
            gh,
            Float32Array.from(d, (v) => v * Q),
          ).owner,
        );
        f = { layer: SF.length - 1, len: dmax * Q };
        fields.set(key, f);
      }
      r.sl = f.layer;
      r.len = f.len;
      r.head = [head[j][0] + cx, head[j][1] + cy];
    });
    list.forEach((r, j) => {
      let m = 0;
      for (let k = -WIN; k <= WIN; k++)
        m = Math.max(
          m,
          list[loop ? (j + k + n) % n : Math.min(n - 1, Math.max(0, j + k))]
            .len,
        );
      r.win = m;
    });
    status(`Repère le long du corps… ${name} (${fields.size} cartes)`);
    await new Promise((r) => setTimeout(r, 0));
  }
  const lens = Object.values(clips)
    .flat()
    .map((r) => r.len)
    .sort((a, b) => a - b);
  const Lfix = lens[Math.floor(lens.length * 0.95)] ?? 1;
  // Each depth alone (diagnosis): the other source is an empty drawing, and the union maps are those of this depth only
  // (no halo or edge of the hidden depth).
  const [EF] = drawing(front, F0, FM, 'vide', () => make(Z, Z, Z, Z, Z, Z));
  const [EB] = drawing(back, B0, BM, 'vide', () => make(Z, Z, Z, Z, Z, Z));
  for (const list of Object.values(clips))
    for (const r of list) {
      r.onlyFront = { front: r.front, back: EB, union: unionOf(r.front, EB) };
      r.onlyBack = { front: EF, back: r.back, union: unionOf(EF, r.back) };
    }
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
  R.array('tCF', CF.length ? CF : [new Uint8Array(n * 4)], cw, ch);
  R.array16('tS', SF, gw, gh);
  // Debug hook (headless checks). The pixel arrays stay on the GPU only: with an animation they weigh a few hundred Mo.
  // `frontKeys[i]` / `backKeys[i]`: which PNG (content ids) layer i of each source was built from.
  window.__labData = {
    crop: [cx, cy, cw, ch],
    frames,
    clips,
    line,
    fill,
    anims,
    frontKeys: [...front.keys()],
    backKeys: [...back.keys()],
    checks,
    bodyFields: SF.length,
    Lfix,
  };
  const mb =
    ((F0.length + B0.length + AF.length + AB.length) * n * 4 +
      (FM.length + BM.length + U.length) * half * 4 +
      SF.length * gw * gh * 2) /
    1e6;
  return {
    N,
    crop: [cx, cy, cw, ch],
    frames,
    clips,
    checks,
    sequences: man.sequences ?? [],
    ae,
    counts: {
      front: F0.length,
      back: B0.length,
      union: U.length,
      ae: AF.length + AB.length,
    },
    mb,
    source: man.source,
    ids, // the PNG contents read (a reload counts the new ones)
    // Along the body: the dragon's fixed length (px), the BACK coverage per drawing on the grid (coherence count).
    Lfix,
    backLow,
    grid: { q: Q, gw, gh },
    head: clips.idle[0].head,
    cadre: cadreOf, // the webcam frame's layer per frame of its loop (empty: no frame exported)
    // The eyes' own colour (average of their pixels, alpha-weighted); white without any eye.
    eyeColor: eyeSum[3]
      ? eyeSum.slice(0, 3).map((v) => v / eyeSum[3] / 255)
      : [1, 1, 1],
  };
}

// --- Drawing ------------------------------------------------------------------------------------------------------

const variantById = (id) =>
  S.variants.find((v) => v.id === id) ?? S.presets.find((p) => p.id === id);
/** The proposal the sliders change: the combination's look (Atelier, Rotation), else the one enlarged. */
const editedId = () =>
  S.tab === 'rot' || S.tab === 'atelier' ? S.combo.look : S.selected;
const lookName = (v) =>
  S.presets.includes(v) ? `★ ${v.name}` : `${v.id} · ${v.name}`;
/** The colour treatment the colour controls change: the one enlarged in « Couleurs », else the combination's. */
const editedChroma = () =>
  (S.tab === 'couleurs' && S.chromas.find((c) => c.id === S.chromaSel)) ||
  S.combo.chroma;
/** The dragon's placement and the webcam (scene px), and the webcam the animation was drawn for, placed. */
function placed() {
  const pl = placement(S.xf);
  const camA = placeRect(CAM, pl);
  return { pl, camA, cam: S.camLinked ? camA : S.cam };
}
const unionBox = (a, b) => {
  const x = Math.min(a[0], b[0]);
  const y = Math.min(a[1], b[1]);
  return [
    x,
    y,
    Math.max(a[0] + a[2], b[0] + b[2]) - x,
    Math.max(a[1] + a[3], b[1] + b[3]) - y,
  ];
};
/** A box widened to the panels' proportions (centred). */
const fitView = ([x, y, w, h], aspect) =>
  w / h > aspect
    ? [x, y - (w / aspect - h) / 2, w, w / aspect]
    : [x - (h * aspect - w) / 2, y, h * aspect, h];
/** One clip's frame on the common clock (a panel showing the Idle beside the rotation). */
function clipFrame(clip, t) {
  const list = D.clips[clip] ?? D.clips.idle;
  const n = list.length;
  const j = S.playing ? Math.floor(t * S.fps) % n : S.frame % n;
  return { clip, j, n, rec: list[j] };
}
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

function sceneState(base, t) {
  const tf = base.clip ? clipFrame(base.clip, t) : T[S.frame];
  // The frame's two drawings, or one depth alone (the other source draws nothing).
  const fr =
    base.depth === 'front'
      ? tf.rec.onlyFront
      : base.depth === 'back'
        ? tf.rec.onlyBack
        : tf.rec;
  const ak =
    D.ae.length && tf.clip === 'idle'
      ? D.ae[Math.min(D.ae.length - 1, Math.floor((tf.j * 24) / 30))]
      : { front: 0, back: 0 };
  const { pl, camA, cam } = placed();
  const tr = base.treat ?? S.combo.chroma;
  const pk = packChroma(tr, currentColor(t));
  return {
    view: S.scene
      ? SCENE
      : fitView(unionBox(placeRect(D.crop, pl), cam), D.crop[2] / D.crop[3]),
    crop: D.crop,
    cam,
    camA,
    xf: [pl.tx, pl.ty, pl.k],
    diag: S.diag,
    chroma: pk,
    bodyLength: bodyLength(tf.rec.win, D.Lfix, tr.params.attach),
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
      // His frame's loop on the same clock as the dragon.
      cadre: D.cadre.length
        ? D.cadre[Math.floor(Math.max(0, t) * S.fps) % D.cadre.length]
        : 0,
      s: tf.rec.sl,
    },
    color: pk.c1, // the frame's « couleur du dragon » (a fixed palette brings its own)
    eye: D.eyeColor,
    frame: null,
    params: {},
    ...base,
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
  const comboLook = variantById(S.combo.look) ?? variantById('F1');
  const comboBase = {
    params: comboLook.params,
    frame: S.combo.frameOn ? frameState() : null,
  };
  if (S.tab === 'atelier') {
    const a = animName();
    const idea = comboLine();
    panels = layout(
      S.combo.view === 'duo' && a
        ? [
            {
              id: 'AT-idle',
              name: 'Idle',
              idea,
              base: { ...comboBase, clip: 'idle' },
            },
            { id: 'AT-anim', name: a, idea, base: { ...comboBase, clip: a } },
          ]
        : [{ id: 'AT', name: 'Ta combinaison', idea, base: comboBase }],
      aspect,
      area,
    );
  } else if (S.tab === 'couleurs') {
    const ids = S.chromaSel
      ? [S.chromaSel, 'ATELIER']
      : S.chromas
          .filter(
            (c) =>
              c.id === 'C00' || (S.chromaSet === 'int') === (c.set === 'int'),
          )
          .map((c) => c.id);
    panels = layout(
      ids.map((id) => {
        if (id === 'ATELIER')
          return {
            id,
            name: `Atelier · ${S.combo.chroma.name}`,
            idea: comboLine(),
            base: comboBase,
          };
        const c = S.chromas.find((x) => x.id === id);
        return {
          id,
          name: `${c.id} · ${c.name}`,
          idea: c.idea,
          base: { ...comboBase, treat: c },
        };
      }),
      aspect,
      area,
    );
  } else if (S.tab === 'rot') {
    const look = comboLook;
    const lname = lookName(look);
    // Diagnosis views: a depth alone is drawn without the webcam (its rectangle outlined in grey).
    const views = {
      both: [
        'Les deux profondeurs',
        'Comme OBS : ARRIÈRE (trait + aplat arrière), puis la webcam, puis AVANT (trait + aplat avant).',
        {},
      ],
      front: [
        'AVANT seul',
        'line-avant + couleur-avant, sans webcam (rectangle de la webcam en gris).',
        { showCam: false, camLine: true },
      ],
      back: [
        'ARRIÈRE seul',
        'line-arrière + couleur-arrière, sans webcam (rectangle de la webcam en gris).',
        { showCam: false, camLine: true },
      ],
    };
    const ids =
      S.rot.depth === 'all' ? ['both', 'front', 'back'] : [S.rot.depth];
    panels = layout(
      ids.map((d) => ({
        id: `ROT-${d}`,
        name: `${views[d][0]} · ${lname}`,
        idea: views[d][1],
        base: {
          params: look.params,
          depth: d,
          ...views[d][2],
          // The webcam frame (FRONT source), on or off on its own; settings of the « Cadre webcam » tab.
          frame: S.combo.frameOn && d !== 'back' ? frameState() : null,
        },
      })),
      aspect,
      area,
    );
  } else if (S.tab === 'sel' || S.tab === 'fin') {
    // DA finale: his latest preset as the reference, then F1–F3 (and the presets he makes from them).
    const fin = S.tab === 'fin';
    const refs = (fin ? [latestPreset()] : ['H3', mine]).filter(Boolean);
    const ids = S.selected
      ? [...new Set([S.selected, ...refs])]
      : [
          ...refs,
          ...S.variants
            .filter((v) => v.family === (fin ? 'FIN' : 'SEL'))
            .map((v) => v.id),
          ...S.presets
            .filter(
              (p) =>
                !refs.includes(p.id) &&
                p.id !== mine &&
                String(p.base).startsWith(fin ? 'F' : 'S'),
            )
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
    const p = comboLook.params;
    const sel = S.selected
      ? S.frames.filter((f) => f.mode === S.frameSel)
      : frameList();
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
let shown = -1; // the frame on screen
const ticks = []; // [time, frame] of each frame shown while playing (last 3 s): the cadence really played
const vsync = []; // the screen's refresh intervals (last 2 s)
let lastRaf = 0;
/** What is really played: frames per second, regularity of their intervals, frames skipped, screen refresh. */
function cadence() {
  if (!S.playing || ticks.length < 8) return '';
  const dt = ticks.slice(1).map(([t], i) => t - ticks[i][0]);
  const mean = dt.reduce((a, b) => a + b, 0) / dt.length;
  const sd = Math.sqrt(dt.reduce((a, b) => a + (b - mean) ** 2, 0) / dt.length);
  const skipped = ticks
    .slice(1)
    .reduce(
      (k, [, f], i) => k + ((f - ticks[i][1] + T.length) % T.length) - 1,
      0,
    );
  const hz = [...vsync].sort((a, b) => a - b)[vsync.length >> 1];
  return ` · lu ${(1000 / mean).toFixed(1)} i/s (visé ${S.fps}) · écart ${sd.toFixed(1)} ms · ${skipped} sautée(s) en 3 s · écran ${hz ? (1000 / hz).toFixed(0) : '?'} Hz`;
}
function draw(now) {
  requestAnimationFrame(draw);
  if (lastRaf) vsync.push(now - lastRaf);
  if (vsync.length > 120) vsync.shift();
  lastRaf = now;
  if (!D) return;
  // The frame's timestamp can precede a clock restarted by a click in the same frame: never a negative time.
  const t = Math.max(0, (now - t0) / 1000);
  if (S.playing) S.frame = Math.floor(t * S.fps) % T.length;
  // A new frame is drawn at the very next screen refresh; time effects (halo wisps, rainbow) between frames at most
  // every 33 ms; nothing otherwise.
  const live =
    S.playing &&
    (S.rainbow ||
      panels.some(
        (p) =>
          p.base.frame ||
          p.base.params?.wisps > 0 ||
          p.base.params?.flow > 0 ||
          p.base.params?.dissipate > 0 ||
          chromaLive((p.base.treat ?? S.combo.chroma).params),
      ));
  const changed = S.frame !== shown;
  if (!dirty && !changed && !(live && now - lastDraw >= 33)) return;
  if (changed && S.playing) {
    ticks.push([now, S.frame]);
    while (now - ticks[0][0] > 3000) ticks.shift();
  }
  shown = S.frame;
  dirty = false;
  lastDraw = now;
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
  // The frame shown, and its file number (the sequences start at _0000 without gaps: checked in « Fichiers lus »).
  $('#frameno').textContent =
    `${tf.clip === 'idle' ? 'Idle' : tf.clip} ${tf.j + 1}/${tf.n} · _${String(tf.j).padStart(4, '0')}`;
  $('#scrub').value = S.frame;
  $('#perf').textContent =
    `${panels.length} rendus · CPU ${ms.toFixed(1)} ms${gpuMs ? ` · GPU ${gpuMs.toFixed(1)} ms` : ''}${cadence()}`;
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

/** Sliders of one proposal (entre-deux, then every dose), with reset and save. */
function tuning(v) {
  return `<div class="row"><button id="reset"${VARIANTS.some((x) => x.id === v.id) ? '' : ' hidden'}>Remettre les doses d’origine</button><button id="save">Enregistrer comme preset</button></div>
      <h4>Entre-deux</h4>${MACROS.map((m) => {
        const x = m.get(v.params);
        return `<label class="sl used"><span>${esc(m.label)}</span><input type="range" data-m="${m.key}" min="0" max="1" step="0.01" value="${x}"><b>${x.toFixed(2)}</b></label>`;
      }).join('')}
      <p class="legend">Chaque réglage d’entre-deux bouge ensemble quelques doses détaillées ci-dessous.</p>
      ${sliders(v.params, PARAMS, null, 'p')}
      <p class="legend"><i>pré</i> calculé une fois par dessin · <i>rt</i> léger en temps réel · <i>€€</i> temps réel coûteux</p>`;
}

/** Colour controls of one treatment: palette slots, then every dose by family (choices as buttons). */
function chromaControls(tr) {
  const pk = packChroma(tr, hexRgb(S.color));
  const orig = CHROMAS.find((c) => c.id === tr.id);
  const slots = SLOTS.map(([k, label], i) => {
    const spec = tr.colors[k];
    const kind =
      spec == null
        ? i
          ? '= principale'
          : 'en-tête'
        : typeof spec === 'string'
          ? 'fixe'
          : 'liée à la principale';
    const back =
      orig && JSON.stringify(orig.colors[k]) !== JSON.stringify(spec)
        ? `<button data-slotreset="${k}" title="Revenir à la couleur de la proposition">↺</button>`
        : '';
    return `<div class="row"><span>${esc(label)}${i ? '' : ' <i class="tier">point de chaîne</i>'}</span><span class="grp"><small>${kind}</small><input type="color" data-slot="${k}" value="${rgbHex(pk.rgb[i])}">${back}</span></div>`;
  }).join('');
  const fams = {};
  for (const [k, m] of Object.entries(CHROMA_PARAMS))
    (fams[m.fam] ??= []).push([k, m]);
  const body = Object.entries(fams)
    .map(
      ([fam, list]) =>
        `<h4>${esc(fam)}</h4>${list
          .map(([k, m]) => {
            const v = tr.params[k] ?? 0;
            const tag =
              m.tier === 'ext'
                ? '<i title="Plus tard : réglable par les viewers dans l’extension">ext</i>'
                : '';
            if (m.opts)
              return `<div class="row"><span>${esc(m.label)} ${tag}</span><span class="grp">${m.opts.map(([x, l]) => `<button data-copt="${k}:${x}"${x === v ? ' class="on"' : ''}>${esc(l)}</button>`).join('')}</span></div>`;
            return `<label class="sl${v && m.min === 0 ? ' used' : ''}"><span>${esc(m.label)}${tag}</span><input type="range" data-c="${k}" min="${m.min}" max="${m.max}" step="${m.step}" value="${v}"><b>${Number(v).toFixed(m.step >= 1 ? 0 : 2)}${m.unit ?? ''}</b></label>`;
          })
          .join('')}`,
    )
    .join('');
  return `<h4>Palette</h4>${slots}<p class="legend">« Liée » : la teinte suit ta couleur principale (boutons de couleur en haut). Les yeux gardent toujours leur couleur.</p>${body}
    <p class="legend"><i>ext</i> : réglage qu’on pourra ouvrir aux viewers dans l’extension ; le point de chaîne ne changera que la couleur principale (parmi les tiennes).</p>`;
}

/** What a webcam placed differently from the one the animation was drawn for changes, frame by frame. */
function coherenceLines() {
  if (!D) return [];
  if (S.camLinked)
    return [
      'Webcam liée au dragon : même rapport de taille et de position que dans ton animation, les passages devant et derrière restent exactement ceux que tu as dessinés.',
    ];
  const { pl, cam } = placed();
  const camD = unplaceRect(cam, pl);
  const LIM = 600; // px² of drawing (≈ 25 × 25 px)
  return Object.entries(D.clips).map(([name, list]) => {
    const rev = [];
    const hid = [];
    list.forEach((r, j) => {
      const c = coherence(
        D.backLow.get(r.back),
        D.grid.gw,
        D.grid.gh,
        D.grid.q,
        D.crop,
        CAM,
        camD,
      );
      if (c.revealed > LIM) rev.push(j);
      if (c.hidden > LIM) hid.push(j);
    });
    return `${name === 'idle' ? 'Idle' : `« ${name} »`} : ${rev.length ? `<b class="bad">parties que la webcam d’origine cachait, visibles ici</b> aux frames ${ranges(rev)}` : 'rien de caché ne devient visible'} ; ${hid.length ? `<b class="warn">parties visibles dans ton dessin, cachées ici</b> aux frames ${ranges(hid)}` : 'rien de visible n’est caché'}.`;
  });
}

/** Placement of the dragon and of the webcam, with the coherence report. */
function placementControls() {
  const meta = {
    scale: {
      label: 'Échelle du dragon (1 = taille d’origine)',
      min: 0.3,
      max: 2,
      step: 0.01,
    },
    x: {
      label: 'Position horizontale',
      min: -1200,
      max: 1200,
      step: 1,
      unit: ' px',
    },
    y: {
      label: 'Position verticale',
      min: -700,
      max: 700,
      step: 1,
      unit: ' px',
    },
    ax: {
      label: 'Point d’ancrage X (dans ton dessin)',
      min: 0,
      max: 1920,
      step: 1,
      unit: ' px',
    },
    ay: {
      label: 'Point d’ancrage Y (dans ton dessin)',
      min: 0,
      max: 1080,
      step: 1,
      unit: ' px',
    },
  };
  const camMeta = {
    0: { label: 'Webcam X', min: -400, max: 1920, step: 1, unit: ' px' },
    1: { label: 'Webcam Y', min: -300, max: 1080, step: 1, unit: ' px' },
    2: { label: 'Largeur', min: 160, max: 1920, step: 1, unit: ' px' },
    3: { label: 'Hauteur', min: 90, max: 1080, step: 1, unit: ' px' },
  };
  const on = (x) => (x ? ' class="on"' : '');
  return `${sliders(S.xf, meta, null, 'x')}
    <div class="row"><span>Ancrage</span><span class="grp"><button data-anchor="cam">Webcam</button><button data-anchor="dragon">Dragon</button><button data-anchor="head">Tête</button><button data-anchor="origin">Coin 0, 0</button></span></div>
    <p class="legend">L’échelle tourne autour du point d’ancrage ; changer d’ancrage ne déplace pas le dragon. Trait, aplats, yeux, textures, halos et repère du corps suivent la même transformation.</p>
    <h4>Webcam</h4>
    <div class="row"><button id="camlink"${on(S.camLinked)}>Liée au dragon</button><button id="camfree"${on(!S.camLinked)}>Indépendante</button>${S.camLinked ? '' : `<button id="cam169"${on(S.cam169)}>16:9</button>`}</div>
    ${S.camLinked ? '' : sliders(Object.assign({}, S.cam), camMeta, null, 'cam')}
    <div class="row"><button id="diag"${on(S.diag)}>Montrer les écarts</button><button id="xfreset">Réinitialiser</button></div>
    <div id="coh">${coherenceLines()
      .map((l) => `<p class="idea">${l}</p>`)
      .join('')}</div>
    ${S.diag ? '<p class="legend">Écarts : pointillé jaune = la webcam de ton animation ; rouge = caché dans ton dessin, visible ici ; orange = visible dans ton dessin, caché ici (la webcam devient transparente là où elle déborde).</p>' : ''}`;
}

function presetsBlock() {
  const combos = S.presets.filter((p) => p.combo);
  const looks = S.presets.filter((p) => !p.combo);
  const row = (p, load) =>
    `<div class="row"><span>★ ${esc(p.name)}</span><span class="grp"><button data-load="${esc(p.id)}">${load}</button><button data-del="${esc(p.name)}">Supprimer</button></span></div>`;
  return `<div class="row"><button id="savecombo">Enregistrer la combinaison</button></div>
    <h4>Mes combinaisons</h4>${combos.length ? combos.map((p) => row(p, 'Charger')).join('') : '<p class="idea">Aucune.</p>'}
    <h4>Mes rendus (anciens presets)</h4>${looks.length ? looks.map((p) => row(p, 'Utiliser ce rendu')).join('') : '<p class="idea">Aucun.</p>'}`;
}

/** A collapsible section that stays open or closed across redraws. */
const section = (key, title, html) =>
  `<details data-open="${key}"${S.open[key] ? ' open' : ''}><summary>${title}</summary>${html}</details>`;

function atelierSide() {
  const look = variantById(S.combo.look);
  const f = S.frames.find((x) => x.mode === S.frameSel);
  const on = (x, y) => (x === y ? ' class="on"' : '');
  return `<h3>Atelier</h3>
    <p class="idea">${esc(comboLine())}. Tout se règle ici en direct ; les onglets « Couleurs » et « Cadre webcam » comparent les propositions avec cette combinaison.</p>
    <div class="row"><button data-atview="one"${on(S.combo.view, 'one')}>Une vue (animation choisie en haut)</button><button data-atview="duo"${on(S.combo.view, 'duo')}>Idle + rotation</button></div>
    ${section('pos', 'Position et taille', placementControls())}
    ${section('col', `Couleurs · ${esc(S.combo.chroma.name)}`, `<div class="row"><span>Traitement</span><select id="achroma">${S.chromas.map((c) => `<option value="${c.id}"${c.id === S.combo.chroma.id ? ' selected' : ''}>${esc(`${c.id} · ${c.name}`)}</option>`).join('')}</select></div><p class="idea">${esc(S.combo.chroma.idea)} Comparer toutes les propositions : onglet « Couleurs ».</p>${chromaControls(S.combo.chroma)}`)}
    ${section(
      'frame',
      `Cadre webcam · ${S.combo.frameOn ? esc(f?.name ?? '') : 'masqué'}`,
      `<div class="row"><button id="rframe"${S.combo.frameOn ? ' class="on"' : ''}>${S.combo.frameOn ? 'Cadre affiché' : 'Cadre masqué'}</button><select id="fsel">${frameList()
        .filter((x) => x.mode)
        .map(
          (x) =>
            `<option value="${x.mode}" ${x.mode === S.frameSel ? 'selected' : ''}>${esc(x.name)}</option>`,
        )
        .join('')}</select></div>
      <div class="row"><span>Couleur du cadre (si « couleur du dragon » à 0)</span><input type="color" id="fcol" value="${S.frameColor}"></div>
      ${f ? sliders(f.params, FRAME_PARAMS, null, 'f') : ''}`,
    )}
    ${section(
      'look',
      `Rendu · ${look ? esc(lookName(look)) : ''}`,
      `<div class="row"><span>Rendu</span><select id="rlook">${[...S.variants, ...S.presets].map((v) => `<option value="${esc(v.id)}" ${v.id === S.combo.look ? 'selected' : ''}>${esc(lookName(v))}</option>`).join('')}</select></div>${look ? tuning(look) : ''}`,
    )}
    <h4>Presets</h4>${presetsBlock()}`;
}

function couleursSide() {
  const c = S.chromas.find((x) => x.id === S.chromaSel);
  const sets = `<div class="row"><button data-cset="int"${S.chromaSet === 'int' ? ' class="on"' : ''}>Intérieur (C15–C22)</button><button data-cset="old"${S.chromaSet === 'old' ? ' class="on"' : ''}>Précédentes (C01–C14)</button></div>`;
  if (!c && S.chromaSet === 'int')
    return `<h3>Couleurs · intérieur</h3>${sets}<p class="idea">Huit traitements centrés sur l’intérieur du dragon : <b>trait blanc uni</b>, halo de la couleur du trait (change la « couleur du trait », le halo suit), couleurs intérieures plus profondes sur toute la surface, <b>vagues de couleur</b> qui glissent le long du corps comme un masque animé (la texture et les ombres du dessin restent). <b>C22</b> est ma proposition.</p>
      <p class="idea">Réglages des vagues : intensité, couleur, fréquence, largeur, douceur, vitesse, sens, contraste intérieur, nappes. Clique une proposition pour l’agrandir à côté de ta combinaison ; « Utiliser dans l’Atelier » pour la voir en Idle et en rotation (ou choisis-la directement dans l’Atelier).</p>
      <p class="idea">Les yeux gardent toujours leur couleur.</p>`;
  if (!c)
    return `<h3>Couleurs · précédentes</h3>${sets}<p class="idea">${S.chromas.filter((x) => !x.set).length - 1} traitements de couleur sur ton vrai dragon animé, avec le rendu, le cadre et la position de l’Atelier. Les teintes 2 et 3 sont liées à ta couleur principale (boutons en haut) : change-la, toutes les propositions suivent. Clique une proposition pour l’agrandir à côté de ta combinaison et la régler.</p>
      <p class="idea">Les traitements « le long du corps » utilisent un repère calculé sur chaque frame : 0 à l’œil, 1 au bout de la queue, en suivant le dessin (même pendant la rotation). <b>C00</b> le montre (une teinte par position, une ligne tous les 10 %).</p>
      <p class="idea">Les yeux gardent toujours leur couleur.</p>`;
  return `<h3>${esc(c.id)} · ${esc(c.name)}</h3><p class="idea">${esc(c.idea)}</p>
    <p class="idea">À côté : ta combinaison actuelle (Atelier). Échap = retour aux propositions.</p>
    <div class="row"><button id="usechroma">Utiliser dans l’Atelier</button><button id="chromareset">Réglages d’origine</button></div>
    ${chromaControls(c)}`;
}

function side() {
  const el = $('#side');
  if (S.tab === 'atelier') el.innerHTML = atelierSide();
  else if (S.tab === 'couleurs') el.innerHTML = couleursSide();
  else if (S.tab === 'rot') {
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
    const on = (x, y) => (x === y ? ' class="on"' : '');
    el.innerHTML = `<h3>Rotation</h3>
      ${a ? `<p class="idea">Une frame de « ${esc(a)} » = <b>line-avant + couleur-avant</b> devant la webcam et <b>line-arrière + couleur-arrière</b> derrière, au <b>même numéro de fichier</b>. Pendant la rotation, rien de l’Idle n’est affiché.</p>` : '<p class="idea">Aucune animation avant / arrière dans le dossier (line-avant-…, couleur-avant-…, line-arriere-…, couleur-arriere-…).</p>'}
      <h4>Lecture</h4>
      <div class="row">${a ? `<button data-clip="${esc(a)}"${on(S.clip, a)}>Rotation seule</button><button data-clip="seq"${on(S.clip, 'seq')}>Idle → Rotation → Idle</button>` : ''}<button data-clip="idle"${on(S.clip, 'idle')}>Idle seul</button></div>
      <p class="legend">Espace : lecture / pause · ← → : image par image · en haut : frame et numéro de fichier.</p>
      <h4>Cadre webcam</h4>
      <div class="row"><button id="rframe"${S.combo.frameOn ? ' class="on"' : ''}>${S.combo.frameOn ? 'Cadre affiché' : 'Cadre masqué'}</button><span class="legend">${esc(S.frames.find((x) => x.mode === S.frameSel)?.name ?? '')} · réglages dans l’onglet « Cadre webcam »</span></div>
      <h4>Webcam et dragon</h4>
      <div class="row"><button id="diag"${S.diag ? ' class="on"' : ''}>Montrer les écarts</button><span class="legend">Position, taille, webcam : onglet Atelier</span></div>
      ${coherenceLines()
        .map((l) => `<p class="idea">${l}</p>`)
        .join('')}
      <h4>Profondeur</h4>
      <div class="row"><button data-depth="both"${on(S.rot.depth, 'both')}>Les deux</button><button data-depth="front"${on(S.rot.depth, 'front')}>Avant seul</button><button data-depth="back"${on(S.rot.depth, 'back')}>Arrière seul</button><button data-depth="all"${on(S.rot.depth, 'all')}>Les trois</button></div>
      <div class="row"><span>Rendu</span><select id="rlook">${[...S.variants, ...S.presets].map((v) => `<option value="${esc(v.id)}" ${v.id === S.combo.look ? 'selected' : ''}>${esc(lookName(v))}</option>`).join('')}</select></div>
      <p class="legend">F1 = proposition de DA finale (ton preset « Hybride + texture fantôme » affiné) ; V00 = tes calques sans traitement. Les curseurs en bas règlent ce rendu ici même, sur la rotation.</p>
      <h4>Raccords (lecture Idle → Rotation → Idle)</h4>
      ${sliders(S.rot, links, null, 'r')}
      <p class="idea">Une frame montre soit l’Idle, soit la rotation, jamais les deux : l’Idle joue jusqu’à sa frame d’entrée, la rotation la remplace de sa 1ʳᵉ à sa dernière frame, puis l’Idle reprend sur la frame de reprise. La 1ʳᵉ et la dernière frame de la rotation sont la pose de l’Idle frame 0 : entrée 0, reprise 1.</p>
      <h4>Contrôle des exports</h4>${D?.checks?.length ? D.checks.map((c) => `<p class="idea">${esc(c)}</p>`).join('') : '<p class="idea">Rien à signaler.</p>'}
      <h4>Fichiers lus</h4>${(D?.sequences ?? []).map((q) => `<p class="idea"><b>${esc(q.name)}</b> · ${q.frames} fichiers (_${String(q.first).padStart(4, '0')} → _${String(q.last).padStart(4, '0')}${q.gaps ? `, ${q.gaps} trou(s)` : ''}) · ${esc(q.use)}</p>`).join('')}
      <h3 style="margin-top:18px">Régler « ${esc(variantById(S.combo.look)?.name ?? '')} »</h3>${variantById(S.combo.look) ? tuning(variantById(S.combo.look)) : ''}`;
  } else if (['variants', 'v78', 'sel', 'fin'].includes(S.tab) && S.selected) {
    const v = variantById(S.selected);
    el.innerHTML = `<h3>${esc(S.presets.includes(v) ? `★ ${v.name}` : `${v.id} · ${v.name}`)}</h3><p class="idea">${esc(v.idea)}</p>
      ${S.tab === 'v78' ? '<p class="idea">À côté : V7 et V8. Échap = retour au panel.</p>' : ''}
      ${S.tab === 'sel' ? '<p class="idea">À côté : H3 et ton preset « Hybride (ma proposition) ». Échap = retour à la sélection.</p>' : ''}
      ${S.tab === 'fin' ? '<p class="idea">À côté : ton dernier preset. Échap = retour à la DA finale. Le même réglage s’applique dans l’onglet Rotation.</p>' : ''}
      <div class="row"${S.tab === 'variants' ? '' : ' hidden'}><span>Comparer avec</span><select id="cmp">${['V00', 'AE', ...S.variants.map((x) => x.id).filter((x) => x !== 'V00')].map((id) => `<option ${id === S.compare ? 'selected' : ''}>${id}</option>`).join('')}</select></div>
      ${tuning(v)}`;
  } else if (S.tab === 'frame') {
    const f = S.frames.find((x) => x.mode === S.frameSel);
    el.innerHTML = `<h3>Cadre webcam</h3><p class="idea">Passe derrière la tête et la queue, devant la webcam. Rectangle exact de ta référence : ${CAM.join(' · ')}.</p>
      <p class="idea">${D?.cadre.length ? `Ton cadre After Effects est lu (${D.cadre.length} image${D.cadre.length > 1 ? 's' : ''}) : variante 7.` : 'Ton futur cadre After Effects : PNG 1920 × 1080 calé sur la webcam, néon en niveaux de gris sur fond transparent, nommé <b>cadre-webcam_0000.png</b> (une image ou une boucle), dans le dossier du dragon ; puis « Recharger les assets » : il devient la variante 7. En attendant, les variantes 1 à 6 servent de doublure.'}</p>
      <p class="idea">Ses réglages : <b>affiché / masqué</b> sans toucher au dragon (onglet Rotation), <b>couleur du dragon</b> (curseur à 1) ou la sienne (couleur du cadre), <b>intensité lumineuse</b>, <b>opacité</b> à part, <b>halo</b> (glow = force, diffusion = taille). Les mêmes existent dans Studio (réglages du module Dragon, à brancher sur l’OBS avec le rendu final).</p>
      <div class="row"><span>Variante</span><select id="fsel">${frameList()
        .map(
          (x) =>
            `<option value="${x.mode}" ${x.mode === S.frameSel ? 'selected' : ''}>${esc(x.name)}</option>`,
        )
        .join('')}</select></div>
      <div class="row"><span>Couleur du cadre</span><input type="color" id="fcol" value="${S.frameColor}"></div>
      <div class="row"><button id="fone">${S.selected ? `Voir les ${frameList().length} variantes` : 'Agrandir la variante'}</button><button id="rframe"${S.combo.frameOn ? ' class="on"' : ''}>${S.combo.frameOn ? 'Affiché dans l’Atelier' : 'Masqué dans l’Atelier'}</button></div>
      <p class="legend">La variante choisie ici est celle de l’Atelier. Le dragon : rendu, couleurs et position de l’Atelier.</p>
      ${sliders(f.params, FRAME_PARAMS, null, 'f')}`;
  } else if (S.tab === 'alpha') {
    el.innerHTML = `<h3>Transparence</h3><p class="idea">Rayures derrière et dans la webcam pour révéler les doubles opacités. Regarde le cou (tête sur corps, hors webcam), l’œil (le trait du corps passe dessous), les bords de la webcam. Fais défiler les frames : la correction tient sur toute l’animation.</p>
      <div class="row"><span>Variante</span><select id="avar">${S.variants.map((x) => `<option ${x.id === S.alphaVariant ? 'selected' : ''}>${x.id}</option>`).join('')}</select></div>
      <p class="idea"><b>Naïve</b> : tête, corps, queue (trait et aplat) chacun transparent : les zones superposées s’opacifient, le trait caché réapparaît.<br><b>Corrigée</b> : le dragon est composé à pleine opacité puis rendu transparent une seule fois ; la source ARRIÈRE découpe exactement ce que l’AVANT recouvre (même frame, même horloge) — la webcam réelle reste entre les deux.</p>`;
  } else {
    el.innerHTML = `${S.tab === 'fin' ? `<h3>DA finale</h3><p class="idea">Entre V07 et V08 : trait blanc lumineux légèrement brillant, aspect fantomatique et translucide, texture légère qui donne du relief, halo subtil, couleurs lisibles sur un jeu chargé. Référence : ton dernier preset${latestPreset() ? ` « ${esc(variantById(latestPreset()).name)} »` : ''}. <b>F1</b> ton preset affiné (ma recommandation), <b>F2</b> plus fantôme (côté V07), <b>F3</b> plus lisible (côté V08). Essaie le fond « Jeu ». Clique pour agrandir et régler ; « Enregistrer comme preset » garde ton réglage.</p>` : ''}${S.tab === 'sel' ? '<h3>Sélection</h3><p class="idea">Tes deux références (H3 et ton preset « Hybride (ma proposition) »), puis quatre versions : <b>S1</b> H3 nettoyé, <b>S2</b> H3 + texture intérieure, <b>S3</b> ton hybride + texture fantôme, <b>S4</b> l’équilibrée que je recommande. Toutes : trait blanc lumineux, halo fixe (plus de volutes), halo allégé sur la webcam, rien qui scintille. Clique pour agrandir à côté des deux références.</p>' : ''}${S.tab === 'v78' ? '<h3>V7 × V8</h3><p class="idea">V7 et V8, puis six hybrides : H1 proche de V7, H2 proche de V8, trois entre-deux (lumineux, fantôme, matière) et H6, ma meilleure hybride. Grain, papier et trait fixes ; seules les volutes du halo bougent ; aucun line boil. Clique pour agrandir à côté de V7 et V8, doser (réglages « Entre-deux » en haut), enregistrer.</p>' : ''}<h3>Variantes</h3><p class="idea">Toutes jouent la même frame. Clique une variante pour l’agrandir, la doser et la comparer. Espace = lecture/pause, ← → = image par image.</p>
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
  const list = all.filter((p) => p.data?.kind !== 'rotation');
  S.presets = list.map((p, i) => ({
    id: `P${i}`,
    name: p.name,
    savedAt: p.savedAt ?? '',
    base: p.data?.base,
    params: { ...p.data?.params },
    idea: 'preset',
    combo: p.data?.kind === 'combo' ? p.data : null, // a whole combination (Atelier)
  }));
}

/** One line: what the combination is made of. */
function comboLine() {
  const v = variantById(S.combo.look);
  const f = S.frames.find((x) => x.mode === S.frameSel);
  return `${v ? lookName(v) : ''} · ${S.combo.chroma.name} · ${S.combo.frameOn && f ? f.name : 'sans cadre'} · ${Math.round(S.xf.scale * 100)} %${S.camLinked ? '' : ' · webcam indépendante'}`;
}

/** The frames offered: « Ton cadre After Effects » only once he has exported one (cadre-webcam…png). */
const frameList = () => S.frames.filter((f) => !f.asset || D?.cadre.length);
/** The webcam frame chosen in the « Cadre webcam » tab, as the renderer takes it. */
function frameState() {
  const f = S.frames.find((x) => x.mode === S.frameSel);
  return f?.mode
    ? { ...f.params, mode: f.mode, color: hexRgb(S.frameColor) }
    : null;
}

/** His most recently saved preset (the DA finale's reference). */
const latestPreset = () =>
  [...S.presets].sort((a, b) => a.savedAt.localeCompare(b.savedAt)).at(-1)?.id;

/** Plays a clip from its first frame. */
function playClip(clip) {
  S.clip = clip;
  S.frame = 0;
  t0 = performance.now();
  ticks.length = 0;
  retime();
  $('#clip').value = clip;
  refresh();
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
      S.chromaSel = null;
      return refresh();
    }
    if (b.dataset.cset) {
      S.chromaSet = b.dataset.cset;
      S.chromaSel = null;
      return refresh();
    }
    if (b.dataset.atview) {
      S.combo.view = b.dataset.atview;
      return refresh();
    }
    if (b.dataset.anchor) {
      // A new pivot that does not move the dragon: the position compensates.
      const { pl } = placed();
      const [ax, ay] =
        b.dataset.anchor === 'cam'
          ? [HOME.ax, HOME.ay]
          : b.dataset.anchor === 'dragon'
            ? [D.crop[0] + D.crop[2] / 2, D.crop[1] + D.crop[3] / 2]
            : b.dataset.anchor === 'head'
              ? D.head
              : [0, 0];
      Object.assign(S.xf, {
        ax: Math.round(ax),
        ay: Math.round(ay),
        x: pl.tx - Math.round(ax) * (1 - pl.k),
        y: pl.ty - Math.round(ay) * (1 - pl.k),
      });
      return refresh();
    }
    if (b.dataset.copt) {
      const [k, v] = b.dataset.copt.split(':');
      editedChroma().params[k] = Number(v);
      return refresh();
    }
    if (b.dataset.slotreset) {
      const tr = editedChroma();
      const k = b.dataset.slotreset;
      tr.colors[k] = clone(
        CHROMAS.find((c) => c.id === tr.id)?.colors[k] ?? null,
      );
      return refresh();
    }
    if (b.dataset.load) {
      const pr = variantById(b.dataset.load);
      S.combo.look = pr.id;
      const c = pr.combo;
      if (c) {
        S.color = c.color ?? S.color;
        S.rainbow = !!c.rainbow;
        $('#pick').value = S.color;
        if (c.chroma) S.combo.chroma = clone(c.chroma);
        if (c.frame) {
          S.combo.frameOn = !!c.frame.on;
          S.frameSel = c.frame.mode ?? S.frameSel;
          S.frameColor = c.frame.color ?? S.frameColor;
          const f = S.frames.find((x) => x.mode === S.frameSel);
          if (f && c.frame.params)
            f.params = { ...f.params, ...c.frame.params };
        }
        if (c.xf) S.xf = { ...HOME, ...c.xf };
        if (c.cam) {
          S.camLinked = c.cam.linked !== false;
          if (c.cam.rect) S.cam = [...c.cam.rect];
        }
      }
      status(`« ${pr.name} » chargé.`);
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
      // Same frame on screen at the new cadence (the clock restarts from it), fresh measure.
      S.fps = Number(b.dataset.fps);
      t0 = performance.now() - (S.frame / S.fps) * 1000;
      ticks.length = 0;
      return refresh();
    }
    if (b.dataset.clip) return playClip(b.dataset.clip);
    if (b.dataset.depth) {
      S.rot.depth = b.dataset.depth;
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
        ticks.length = 0;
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
      case 'reload':
        return reload();
      case 'reset': {
        const o = VARIANTS.find((x) => x.id === editedId());
        if (o) variantById(editedId()).params = { ...o.params };
        return refresh();
      }
      case 'save': {
        const v = variantById(editedId());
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
              rainbow: S.rainbow,
            },
          }),
        });
        await loadPresets();
        status(`Preset « ${name} » enregistré.`);
        return refresh();
      }
      case 'rframe':
        S.combo.frameOn = !S.combo.frameOn;
        return refresh();
      case 'camlink':
        S.camLinked = true;
        return refresh();
      case 'camfree':
        if (S.camLinked) S.cam = placed().cam.map(Math.round);
        S.camLinked = false;
        return refresh();
      case 'cam169':
        S.cam169 = !S.cam169;
        if (S.cam169) S.cam[3] = Math.round((S.cam[2] * 9) / 16);
        return refresh();
      case 'diag':
        S.diag = !S.diag;
        return refresh();
      case 'xfreset':
        S.xf = { ...HOME };
        S.camLinked = true;
        S.cam = [...CAM];
        return refresh();
      case 'usechroma': {
        const c = S.chromas.find((x) => x.id === S.chromaSel);
        if (c) S.combo.chroma = clone(c);
        status(`« ${c?.name} » utilisé dans l’Atelier.`);
        return refresh();
      }
      case 'chromareset': {
        const i = S.chromas.findIndex((x) => x.id === S.chromaSel);
        if (i >= 0)
          S.chromas[i] = clone(CHROMAS.find((x) => x.id === S.chromaSel));
        return refresh();
      }
      case 'savecombo': {
        const v = variantById(S.combo.look);
        const name = prompt(
          'Nom de la combinaison',
          `${S.combo.chroma.name} · ${v?.name ?? ''}`,
        );
        if (!name) return;
        const f = S.frames.find((x) => x.mode === S.frameSel);
        await fetch('/api/presets', {
          method: 'POST',
          body: JSON.stringify({
            name,
            data: {
              kind: 'combo',
              base: v?.base ?? v?.id,
              params: v?.params ?? {},
              color: S.color,
              rainbow: S.rainbow,
              chroma: S.combo.chroma,
              frame: {
                on: S.combo.frameOn,
                mode: S.frameSel,
                params: f?.params,
                color: S.frameColor,
              },
              xf: S.xf,
              cam: { linked: S.camLinked, rect: S.cam },
            },
          }),
        });
        await loadPresets();
        S.combo.look =
          S.presets.find((p) => p.name === name)?.id ?? S.combo.look;
        status(`Combinaison « ${name} » enregistrée.`);
        return refresh();
      }
      case 'fone':
        S.selected = S.selected ? null : 'frame';
        return refresh();
    }
  });
  document.addEventListener('input', (e) => {
    const el = e.target;
    if (el.id === 'pick') {
      S.color = el.value;
      S.rainbow = false;
      return refresh();
    }
    if (el.id === 'scrub') return setFrame(Number(el.value));
    if (el.dataset.slot) {
      const tr = editedChroma();
      // The main colour that follows the header stays the header's: it changes for every proposal.
      if (el.dataset.slot === 'c1' && tr.colors.c1 == null) {
        S.color = el.value;
        S.rainbow = false;
        $('#pick').value = S.color;
      } else tr.colors[el.dataset.slot] = el.value;
      return buildPanels();
    }
    if (el.dataset.x || el.dataset.cam || el.dataset.c) {
      const v = Number(el.value);
      const out = el.parentElement?.querySelector('b');
      if (el.dataset.x) S.xf[el.dataset.x] = v;
      else if (el.dataset.c) editedChroma().params[el.dataset.c] = v;
      else {
        const i = Number(el.dataset.cam);
        S.cam[i] = v;
        // 16:9 kept: the other side follows (and its slider with it).
        if (S.cam169 && (i === 2 || i === 3)) {
          const o = i === 2 ? 3 : 2;
          S.cam[o] = Math.round(i === 2 ? (v * 9) / 16 : (v * 16) / 9);
          const other = document.querySelector(`[data-cam="${o}"]`);
          if (other) {
            other.value = S.cam[o];
            other.parentElement.querySelector('b').textContent =
              `${S.cam[o]} px`;
          }
        }
      }
      if (out)
        out.textContent =
          Number(el.value).toFixed(Number(el.step) >= 1 ? 0 : 2) +
          (el.dataset.c
            ? (CHROMA_PARAMS[el.dataset.c].unit ?? '')
            : Number(el.step) >= 1
              ? ' px'
              : '');
      return buildPanels();
    }
    if (el.id === 'fcol') {
      S.frameColor = el.value;
      return buildPanels();
    }
    const out = el.parentElement?.querySelector('b');
    if (el.dataset.r) {
      S.rot[el.dataset.r] = Number(el.value);
      if (out) out.textContent = el.value;
      retime();
      dirty = true;
      return;
    }
    if (el.dataset.m) {
      const v = variantById(editedId());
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
      const v = variantById(editedId());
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
  document.addEventListener(
    'toggle',
    (e) => {
      if (e.target.dataset?.open) S.open[e.target.dataset.open] = e.target.open;
    },
    true,
  );
  document.addEventListener('change', (e) => {
    const el = e.target;
    // The coherence report follows the placement once the slider is released (it reads every frame).
    if (el.dataset.x || el.dataset.cam) {
      const box = $('#coh');
      if (box)
        box.innerHTML = coherenceLines()
          .map((l) => `<p class="idea">${l}</p>`)
          .join('');
      return;
    }
    if (el.id === 'cmp') {
      S.compare = el.value;
      return refresh();
    }
    if (el.id === 'rlook') {
      S.combo.look = el.value;
      return refresh();
    }
    if (el.id === 'achroma') {
      // The treatment as it is in « Couleurs » (with the doses changed there).
      S.combo.chroma = clone(S.chromas.find((c) => c.id === el.value));
      return refresh();
    }
    if (el.id === 'clip') return playClip(el.value);
    if (el.id === 'avar') {
      S.alphaVariant = el.value;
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
      S.chromaSel = null;
      refresh();
    }
  });
  addEventListener('resize', resize);
}

function select(id) {
  if (S.tab === 'couleurs' && S.chromas.some((c) => c.id === id))
    S.chromaSel = S.chromaSel === id ? null : id;
  if (
    ['variants', 'v78', 'sel', 'fin'].includes(S.tab) &&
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

/** After a load or a reload: the clip list, the frames played, the status line. Settings and presets are untouched. */
function ready(note = '') {
  const a = animName();
  $('#clip').innerHTML = [
    ...(a
      ? [
          [a, `${a} seule`],
          ['seq', `Idle → ${a} → Idle`],
        ]
      : []),
    ['idle', 'Idle seul'],
  ]
    .map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`)
    .join('');
  // The clip watched stays (and its frame, clamped by retime) unless the folder no longer has it.
  if (S.clip === 'seq' ? !a : !D.clips[S.clip]) S.clip = a ?? 'idle';
  $('#clip').value = S.clip;
  retime();
  status(
    `${note}Prêt · Idle ${D.N} frames${a ? ` · ${a} ${D.clips[a].length} frames` : ''} · ${D.counts.front + D.counts.back} dessins distincts · ${D.counts.union} cartes d’union · ${D.counts.ae} images AE · ${D.mb.toFixed(0)} Mo GPU · source ${D.source}`,
  );
  if (R.software)
    status(
      `⚠ Ton navigateur dessine le WebGL avec le processeur (${R.renderer}), pas avec la carte graphique : le Lab est lent, charge le CPU, et son coût n’est pas celui de l’overlay. Active l’accélération graphique (Brave : Paramètres › Système › « Utiliser l’accélération graphique si disponible », puis relancer) ou ouvre le Lab dans Edge / Chrome. ${$('#status').textContent}`,
    );
  refresh();
}

/**
 * « Recharger les assets »: the server re-reads the folder (manifest), the page decodes the PNG again (unchanged ones
 * come from the browser cache: they are served by content id) and replaces its layers. Settings, clip, frame and
 * presets are kept (presets are not even read). On an error (export in progress, missing frames) the previous assets
 * stay on screen.
 */
async function reload() {
  const b = $('#reload');
  if (b.disabled || !D) return;
  b.disabled = true;
  const before = D.ids;
  try {
    D = await load();
    const fresh = [...D.ids].filter((id) => !before.has(id)).length;
    ready(
      `Assets rechargés à ${new Date().toLocaleTimeString('fr-FR')} (${fresh ? `${fresh} image${fresh > 1 ? 's' : ''} nouvelle${fresh > 1 ? 's' : ''} ou modifiée${fresh > 1 ? 's' : ''}` : 'aucune image modifiée'}) · `,
    );
  } catch (e) {
    status(
      `Rechargement impossible : ${e.message} Les assets précédents restent affichés.`,
    );
  } finally {
    b.disabled = false;
  }
}

async function main() {
  try {
    R = createRenderer($('#gl'));
    wire();
    resize();
    refresh();
    await loadPresets();
    D = await load();
    // With an animation, the Lab opens on it alone (no Idle on screen).
    // The Lab opens on the Atelier, playing Idle → animation → Idle (both, on their raccords).
    if (animName()) S.clip = 'seq';
    ready();
  } catch (e) {
    status(`Erreur : ${e.message}`);
    throw e;
  }
  requestAnimationFrame(draw);
}
void main();
window.__lab = S;
// Headless checks: put the effects' clock at a given second (time-driven treatments captured at chosen moments).
window.__labT0 = (sec) => {
  t0 = performance.now() - sec * 1000;
  dirty = true;
};
window.__labT = () => T; // the frames played (headless checks)
