/* global window, document, fetch, performance, requestAnimationFrame, setTimeout, devicePixelRatio, addEventListener, prompt, OffscreenCanvas, createImageBitmap */
// Dragon Visual Lab — the page (docs/DRAGON_OVERLAY.md § 7). Loads the artist's layers read-only, precomputes the
// maps of each distinct drawing once, then draws every proposal on the same clock: same frame everywhere.
import { createRenderer } from './gl.js';
import { eyeSide, groupMaps, unionMaps } from './prep.js';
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
const LAB_VERSION = 4; // must match scripts/dragon-lab.mjs: a Lab window started before an update is refused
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
  clip: 'idle', // 'idle', an animation alone, or 'seq': Idle → animation → Idle on its raccords
  // Rotation preview: look of the panel (H3, the chosen DA), depth shown, raccords with the Idle.
  rot: { look: 'F1', depth: 'both', entry: 0, resume: 1, frame: false },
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
  frameVariant: 'F1',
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
  };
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
/** The proposal the sliders change: the Rotation tab's look, else the one enlarged. */
const editedId = () => (S.tab === 'rot' ? S.rot.look : S.selected);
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
  const tf = T[S.frame];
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
      // His frame's loop on the same clock as the dragon.
      cadre: D.cadre.length
        ? D.cadre[Math.floor(Math.max(0, t) * S.fps) % D.cadre.length]
        : 0,
    },
    color: currentColor(t),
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
  if (S.tab === 'rot') {
    const look = variantById(S.rot.look) ?? variantById('H3');
    const lname = S.presets.includes(look)
      ? `★ ${look.name}`
      : `${look.id} · ${look.name}`;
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
          frame: S.rot.frame && d !== 'back' ? frameState() : null,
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
    const p = variantById(S.frameVariant).params;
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
  if (S.playing) S.frame = Math.floor(((now - t0) / 1000) * S.fps) % T.length;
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
          p.base.params?.dissipate > 0,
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
  const t = (now - t0) / 1000;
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
    const on = (x, y) => (x === y ? ' class="on"' : '');
    el.innerHTML = `<h3>Rotation</h3>
      ${a ? `<p class="idea">Une frame de « ${esc(a)} » = <b>line-avant + couleur-avant</b> devant la webcam et <b>line-arrière + couleur-arrière</b> derrière, au <b>même numéro de fichier</b>. Pendant la rotation, rien de l’Idle n’est affiché.</p>` : '<p class="idea">Aucune animation avant / arrière dans le dossier (line-avant-…, couleur-avant-…, line-arriere-…, couleur-arriere-…).</p>'}
      <h4>Lecture</h4>
      <div class="row">${a ? `<button data-clip="${esc(a)}"${on(S.clip, a)}>Rotation seule</button><button data-clip="seq"${on(S.clip, 'seq')}>Idle → Rotation → Idle</button>` : ''}<button data-clip="idle"${on(S.clip, 'idle')}>Idle seul</button></div>
      <p class="legend">Espace : lecture / pause · ← → : image par image · en haut : frame et numéro de fichier.</p>
      <h4>Cadre webcam</h4>
      <div class="row"><button id="rframe"${S.rot.frame ? ' class="on"' : ''}>${S.rot.frame ? 'Cadre affiché' : 'Cadre masqué'}</button><span class="legend">${esc(S.frames.find((x) => x.mode === S.frameSel)?.name ?? '')} · réglages dans l’onglet « Cadre webcam »</span></div>
      <h4>Profondeur</h4>
      <div class="row"><button data-depth="both"${on(S.rot.depth, 'both')}>Les deux</button><button data-depth="front"${on(S.rot.depth, 'front')}>Avant seul</button><button data-depth="back"${on(S.rot.depth, 'back')}>Arrière seul</button><button data-depth="all"${on(S.rot.depth, 'all')}>Les trois</button></div>
      <div class="row"><span>Rendu</span><select id="rlook">${[...S.variants, ...S.presets].map((v) => `<option value="${esc(v.id)}" ${v.id === S.rot.look ? 'selected' : ''}>${esc(S.presets.includes(v) ? `★ ${v.name}` : `${v.id} · ${v.name}`)}</option>`).join('')}</select></div>
      <p class="legend">F1 = proposition de DA finale (ton preset « Hybride + texture fantôme » affiné) ; V00 = tes calques sans traitement. Les curseurs en bas règlent ce rendu ici même, sur la rotation.</p>
      <h4>Raccords (lecture Idle → Rotation → Idle)</h4>
      ${sliders(S.rot, links, null, 'r')}
      <p class="idea">Une frame montre soit l’Idle, soit la rotation, jamais les deux : l’Idle joue jusqu’à sa frame d’entrée, la rotation la remplace de sa 1ʳᵉ à sa dernière frame, puis l’Idle reprend sur la frame de reprise. La 1ʳᵉ et la dernière frame de la rotation sont la pose de l’Idle frame 0 : entrée 0, reprise 1.</p>
      <h4>Contrôle des exports</h4>${D?.checks?.length ? D.checks.map((c) => `<p class="idea">${esc(c)}</p>`).join('') : '<p class="idea">Rien à signaler.</p>'}
      <h4>Fichiers lus</h4>${(D?.sequences ?? []).map((q) => `<p class="idea"><b>${esc(q.name)}</b> · ${q.frames} fichiers (_${String(q.first).padStart(4, '0')} → _${String(q.last).padStart(4, '0')}${q.gaps ? `, ${q.gaps} trou(s)` : ''}) · ${esc(q.use)}</p>`).join('')}
      <h3 style="margin-top:18px">Régler « ${esc(variantById(S.rot.look)?.name ?? '')} »</h3>${variantById(S.rot.look) ? tuning(variantById(S.rot.look)) : ''}`;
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
      <div class="row"><span>Dragon</span><select id="fvar">${S.variants.map((x) => `<option ${x.id === S.frameVariant ? 'selected' : ''}>${x.id}</option>`).join('')}</select></div>
      <div class="row"><span>Couleur du cadre</span><input type="color" id="fcol" value="${S.frameColor}"></div>
      <div class="row"><button id="fone">${S.selected ? 'Voir les 7 variantes' : 'Agrandir la variante'}</button></div>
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
  }));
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
        S.rot.frame = !S.rot.frame;
        return refresh();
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
    if (el.id === 'clip') return playClip(el.value);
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
    const a = animName();
    if (a) {
      S.clip = a;
      S.tab = 'rot';
    }
    ready();
  } catch (e) {
    status(`Erreur : ${e.message}`);
    throw e;
  }
  requestAnimationFrame(draw);
}
void main();
window.__lab = S;
window.__labT = () => T; // the frames played (headless checks)
