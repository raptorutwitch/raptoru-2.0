// Dragon Overlay — the bake (docs/DRAGON_OVERLAY.md § 10): everything the OBS pages need that does not change from one
// frame to the next, computed ONCE per export of the artist's folder (Studio caches it on disk). Same maths as the
// Dragon Visual Lab (lab.js load(), prep.js), but every drawing is cropped to its own box plus the halo's reach: the
// pages keep only useful pixels on the GPU. Pure JS (no DOM, no fs): `read(id)` hands the decoded PNGs.
//
// Per distinct drawing (front = in front of the webcam, back = behind): R line / G fill at full resolution, the eye
// apart (small), and its maps at half resolution (prep.js groupMaps). Per frame: the whole dragon's maps (signed
// distance, front share of the halo, blurred silhouette) and the coordinate along the body, at quarter resolution.

import { distance, eyeSide, geodesic, groupMaps, unionMaps } from './prep.js';

/** Raise when the baked data changes meaning (the cache is keyed by it). */
export const BAKE_VERSION = 1;
/** The halo's reach around a drawing (px): its box grows by this much, the halo never clips. */
export const MARGIN = 64;
/** Grid step of the per-frame maps and of the coordinate along the body. */
export const Q = 4;
/** Atlas page of the full-resolution layers, width and largest height (the maps' pages are half this). */
export const PAGE = 4096;
export const EYE_PAGE = 1024;
const W = 1920;
const H = 1080;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** A mask cropped to its visible box: { x, y, w, h, m } (Uint8 0…255), or null when nothing is visible. */
function maskOf(img, f) {
  const { w: iw, h: ih, data } = img;
  let x0 = iw,
    y0 = ih,
    x1 = -1,
    y1 = -1;
  const full = new Uint8Array(iw * ih);
  for (let y = 0; y < ih; y++)
    for (let x = 0; x < iw; x++) {
      const i = y * iw + x;
      const o = i * 4;
      if (!data[o + 3]) continue;
      const v = f(data[o], data[o + 1], data[o + 2], data[o + 3]);
      if (v <= 0) continue;
      full[i] = v;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  if (x1 < 0) return null;
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const m = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    m.set(full.subarray((y0 + y) * iw + x0, (y0 + y) * iw + x0 + w), y * w);
  return { x: x0, y: y0, w, h, m };
}

/** The value of a cropped mask at canvas pixel (x, y). */
const at = (k, x, y) =>
  k && x >= k.x && y >= k.y && x < k.x + k.w && y < k.y + k.h
    ? k.m[(y - k.y) * k.w + (x - k.x)]
    : 0;

/** Copies a cropped mask into a box-sized plane (for prep.js functions that take whole arrays). */
function plane(k, box) {
  const [bx, by, bw, bh] = box;
  const out = new Uint8Array(bw * bh);
  if (!k) return out;
  for (let y = Math.max(by, k.y); y < Math.min(by + bh, k.y + k.h); y++)
    for (let x = Math.max(bx, k.x); x < Math.min(bx + bw, k.x + k.w); x++)
      out[(y - by) * bw + (x - bx)] = k.m[(y - k.y) * k.w + (x - k.x)];
  return out;
}

/** Union of visible boxes, grown by `m`, clamped to the canvas, on even pixels (half resolution stays aligned). */
function boxAround(masks, m = MARGIN, cw = W, ch = H) {
  let b = null;
  for (const k of masks)
    if (k)
      b = b
        ? [
            Math.min(b[0], k.x),
            Math.min(b[1], k.y),
            Math.max(b[2], k.x + k.w),
            Math.max(b[3], k.y + k.h),
          ]
        : [k.x, k.y, k.x + k.w, k.y + k.h];
  if (!b) return null;
  const x0 = Math.max(0, b[0] - m) & ~1;
  const y0 = Math.max(0, b[1] - m) & ~1;
  const x1 = Math.min(cw, (b[2] + m + 1) & ~1);
  const y1 = Math.min(ch, (b[3] + m + 1) & ~1);
  return [x0, y0, x1 - x0, y1 - y0];
}

/**
 * Shelf packing of boxes ([w, h], even) into pages `side` wide and at most `side` high: per box { page, x, y }, and
 * each page's used height (the last one is only as high as needed: separate textures, not an array).
 */
export function pack(sizes, side) {
  const order = sizes
    .map((_, i) => i)
    .sort((a, b) => sizes[b][1] - sizes[a][1]);
  const out = new Array(sizes.length);
  const heights = [];
  let page = 0,
    x = 0,
    y = 0,
    shelf = 0;
  for (const i of order) {
    const [w, h] = sizes[i];
    if (w > side || h > side) throw new Error(`dessin trop grand (${w}×${h})`);
    if (x + w > side) {
      y += shelf;
      x = 0;
      shelf = 0;
    }
    if (y + h > side) {
      heights.push(y);
      page++;
      x = 0;
      y = 0;
      shelf = 0;
    }
    out[i] = { page, x, y };
    x += w;
    shelf = Math.max(shelf, h);
  }
  heights.push(Math.max(2, (y + shelf + 1) & ~1));
  return { at: out, heights };
}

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

/**
 * Bakes the Idle and every depth-split animation of a folder (folder.js manifest). `read(id)` → { w, h, data RGBA },
 * `tick()` is awaited between heavy steps (Studio keeps serving), `cam` = the webcam the animation was drawn for
 * [x, y, w, h]. Returns the description (`meta`) and the texture arrays.
 */
export async function bake({
  man,
  read,
  cam,
  tick = async () => {},
  log = () => {},
}) {
  const line = man.line ?? {};
  const fill = man.fill ?? {};
  const comp = man.comp ?? {};
  const anims = man.anims ?? {};
  const idleEye = man.eye?.idle ?? null;
  const N = line.tete?.length ?? 0;
  if (!N || !line.corps || !line.queue)
    throw new Error('Séquences tete / corps / queue introuvables.');
  if (man.errors?.length) throw new Error(man.errors.join(' '));
  const animIds = (role) =>
    Object.values(anims).flatMap((a) => Object.values(a[role] ?? {}).flat());

  // 1. Every layer image, decoded once, reduced to the mask the renderer needs (cropped to its visible box).
  const lineMask = new Map();
  const fillMask = new Map();
  const eyeMask = new Map();
  const eyeSum = [0, 0, 0, 0];
  const todo = [
    ...new Set([...Object.values(line).flat(), ...animIds('line')]),
  ].map((id) => [id, 'line']);
  todo.push(
    ...[...new Set([...Object.values(fill).flat(), ...animIds('fill')])].map(
      (id) => [id, 'fill'],
    ),
    ...[...new Set([...animIds('eye'), ...(idleEye ?? [])])].map((id) => [
      id,
      'eye',
    ]),
  );
  let done = 0;
  for (const [id, role] of todo) {
    const img = await read(id);
    if (img.w !== W || img.h !== H)
      throw new Error(
        `PNG ${img.w}×${img.h} : le canevas doit faire 1920×1080.`,
      );
    if (role === 'line')
      // A line is dark: a light construction guide left in a layer is not drawn.
      lineMask.set(
        id,
        maskOf(img, (r, g, b, a) => {
          const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
          return a * clamp01((0.8 - l) / 0.5);
        }),
      );
    else if (role === 'fill')
      // A fill is coloured: grey or black strokes in a colour layer are not fill.
      fillMask.set(
        id,
        maskOf(img, (r, g, b, a) => {
          const mx = Math.max(r, g, b);
          return mx > 0 && (mx - Math.min(r, g, b)) / mx > 0.15 ? a : 0;
        }),
      );
    else
      eyeMask.set(
        id,
        maskOf(img, (r, g, b, a) => {
          eyeSum[0] += r * a;
          eyeSum[1] += g * a;
          eyeSum[2] += b * a;
          eyeSum[3] += a;
          return a;
        }),
      );
    if (++done % 8 === 0) {
      log(`Lecture des calques… ${done}/${todo.length}`);
      await tick();
    }
  }
  // The Idle's white eye without its own layer: from the After Effects composite showing the same head drawing
  // (After Effects reads the PNG at 30 i/s in a 24 i/s composition: composite frame k shows source frame ⌊1.25·k⌋).
  const eyeOf = new Map();
  const headComp = comp.tete ?? [];
  const srcOf = (k) => Math.min(N - 1, Math.floor((k * 30) / 24));
  for (const lid of idleEye ? [] : new Set(line.tete)) {
    let k = headComp.findIndex((_, kk) => line.tete[srcOf(kk)] === lid);
    if (k < 0 && headComp.length)
      k = Math.min(
        headComp.length - 1,
        Math.round(line.tete.indexOf(lid) / 1.25),
      );
    let e = null;
    if (k >= 0) {
      const img = await read(headComp[k]);
      const raw = maskOf(img, (r, g, b, a) => {
        const v = a * clamp01((Math.min(r, g, b) - 200) / 36);
        if (v > 0) {
          eyeSum[0] += r * v;
          eyeSum[1] += g * v;
          eyeSum[2] += b * v;
          eyeSum[3] += v;
        }
        return v;
      });
      // One pixel wider: the line covers the edge, never a gap.
      if (raw) {
        e = { x: raw.x - 1, y: raw.y - 1, w: raw.w + 2, h: raw.h + 2 };
        e.m = new Uint8Array(e.w * e.h);
        for (let y = 0; y < e.h; y++)
          for (let x = 0; x < e.w; x++) {
            let v = 0;
            for (let j = -1; j <= 1; j++)
              for (let i = -1; i <= 1; i++)
                v = Math.max(v, at(raw, e.x + x + i, e.y + y + j));
            e.m[y * e.w + x] = v;
          }
      }
      await tick();
    }
    eyeOf.set(lid, e);
  }

  // 2. Distinct drawings per source (front / back): cropped layers, maps, eye.
  const sides = { front: [], back: [] };
  const keys = { front: new Map(), back: new Map() };
  /** A drawing from its masks: line(s), fill(s), eye, and `minus` (the tail's own fill taken out of the head's). */
  const build = (L1, L2, F1, F2, E, minus) => {
    const box = boxAround([L1, L2, F1, F2, E]);
    if (!box) return { box: null };
    const [, , bw, bh] = box;
    const n = bw * bh;
    const [l1, l2, f1, f2, e, mi] = [L1, L2, F1, F2, E, minus].map((k) =>
      plane(k, box),
    );
    const rg = new Uint8Array(n * 2);
    const Lf = new Float32Array(n);
    const Sf = new Float32Array(n);
    const cover = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const l = Math.max(l1[i], l2[i]) / 255;
      const f = Math.max((f1[i] / 255) * (1 - mi[i] / 255), f2[i] / 255);
      const s = 1 - (1 - l) * (1 - f) * (1 - e[i] / 255);
      rg[i * 2] = Math.round(l * 255);
      rg[i * 2 + 1] = Math.round(f * 255);
      Lf[i] = l;
      Sf[i] = s;
      cover[i] = Math.round(s * 255);
    }
    const maps = groupMaps(Lf, Sf, bw, bh).data;
    let eye = null;
    if (E) {
      // The eye apart (a few hundred pixels): its own small box, inside the drawing's.
      const x0 = Math.max(box[0], E.x - 2) & ~1;
      const y0 = Math.max(box[1], E.y - 2) & ~1;
      const x1 = Math.min(box[0] + bw, E.x + E.w + 2);
      const y1 = Math.min(box[1] + bh, E.y + E.h + 2);
      const eb = [x0, y0, x1 - x0, y1 - y0];
      eye = { box: eb, m: plane(E, eb) };
    }
    return { box, rg, maps, cover, eye };
  };
  const drawing = (side, key, make) => {
    let i = keys[side].get(key);
    if (i === undefined) {
      i = sides[side].length;
      keys[side].set(key, i);
      sides[side].push(make());
    }
    return i;
  };
  const m = (id, map) => (id ? (map.get(id) ?? null) : null);
  const clips = {};
  const checks = [];
  const idle = [];
  for (let j = 0; j < N; j++) {
    const fq = m(fill.queue?.[j], fillMask);
    const f = drawing(
      'front',
      [
        line.tete[j],
        fill.tete?.[j],
        line.queue[j],
        fill.queue?.[j],
        idleEye?.[j],
      ].join('|'),
      () =>
        build(
          m(line.tete[j], lineMask),
          m(line.queue[j], lineMask),
          m(fill.tete?.[j], fillMask),
          fq,
          idleEye ? m(idleEye[j], eyeMask) : (eyeOf.get(line.tete[j]) ?? null),
          fq,
        ),
    );
    const b = drawing('back', [line.corps[j], fill.corps?.[j]].join('|'), () =>
      build(
        m(line.corps[j], lineMask),
        null,
        m(fill.corps?.[j], fillMask),
        null,
        null,
        null,
      ),
    );
    idle.push({ f, b });
    log(`Dessins de l’Idle… ${j + 1}/${N}`);
    await tick();
  }
  clips.idle = idle;
  checks.push(
    idleEye
      ? 'Idle : œil lu dans son calque dédié.'
      : 'Idle : pas de calque d’œil dédié (couleur-yeux-idle), l’œil est tiré des rendus After Effects.',
  );
  for (const [name, a] of Object.entries(anims)) {
    const len = (r, d) => a[r]?.[d]?.length ?? 0;
    const n = Math.max(
      ...['line', 'fill', 'eye'].flatMap((r) => [
        len(r, 'avant'),
        len(r, 'arriere'),
      ]),
    );
    const pick = (r, d, j) => {
      const l = a[r]?.[d];
      return l?.length ? l[Math.min(j, l.length - 1)] : null;
    };
    const counts = ['line', 'fill'].flatMap((r) =>
      ['avant', 'arriere'].map((d) => len(r, d)),
    );
    if (new Set(counts).size > 1)
      checks.push(
        `« ${name} » : nombres de frames différents (trait avant ${counts[0]}, arrière ${counts[1]} ; aplat avant ${counts[2]}, arrière ${counts[3]}).`,
      );
    const eyeAt = { avant: [], arriere: [], none: [] };
    const list = [];
    for (let j = 0; j < n; j++) {
      const [la, fa] = ['line', 'fill'].map((r) => pick(r, 'avant', j));
      const [lr, fr] = ['line', 'fill'].map((r) => pick(r, 'arriere', j));
      let ea = pick('eye', 'avant', j);
      let er = pick('eye', 'arriere', j);
      // Eyes without a depth: with the line around them (the head's own outline), else inside the fill; front on a tie.
      const eid = a.eye?.auto?.length
        ? a.eye.auto[Math.min(j, a.eye.auto.length - 1)]
        : null;
      if (eid && !ea && !er) {
        const e = eyeMask.get(eid);
        if (!e) eyeAt.none.push(j);
        else {
          const box = [e.x, e.y, e.w, e.h];
          const side = eyeSide(
            e.m,
            plane(m(la, lineMask), box),
            plane(m(lr, lineMask), box),
            plane(m(fa, fillMask), box),
            plane(m(fr, fillMask), box),
          );
          if (side === 'avant') ea = eid;
          else er = eid;
          eyeAt[side].push(j);
        }
      }
      const f = drawing('front', `${name}:A|${la}|${fa}|${ea}`, () =>
        build(
          m(la, lineMask),
          null,
          m(fa, fillMask),
          null,
          m(ea, eyeMask),
          null,
        ),
      );
      const b = drawing('back', `${name}:R|${lr}|${fr}|${er}`, () =>
        build(
          m(lr, lineMask),
          null,
          m(fr, fillMask),
          null,
          m(er, eyeMask),
          null,
        ),
      );
      list.push({ f, b });
      log(`Dessins de « ${name} »… ${j + 1}/${n}`);
      await tick();
    }
    if (a.eye?.auto)
      checks.push(
        `« ${name} » : yeux devant la webcam aux frames ${ranges(eyeAt.avant) || '–'}, derrière aux frames ${ranges(eyeAt.arriere) || '–'}${eyeAt.none.length ? ` ; aucun œil aux frames ${ranges(eyeAt.none)}` : ''}.`,
      );
    clips[name] = list;
  }

  // 3. The whole dragon per frame, on the crop of everything (quarter resolution): signed distance to the union, the
  // front's share of the halo, the blurred union (prep.js unionMaps), and the coordinate along the body.
  const all = [...sides.front, ...sides.back].filter((d) => d.box);
  const crop = boxAround(
    all.map((d) => ({ x: d.box[0], y: d.box[1], w: d.box[2], h: d.box[3] })),
    0,
  ) ?? [0, 0, W, H];
  // Multiple of the grid step on every side (the quarter grid matches the half-resolution maps).
  const cx = crop[0] - (crop[0] % Q);
  const cy = crop[1] - (crop[1] % Q);
  const cw = Math.ceil((crop[0] + crop[2] - cx) / Q) * Q;
  const ch = Math.ceil((crop[1] + crop[3] - cy) / Q) * Q;
  const gw = cw / Q;
  const gh = ch / Q;
  const toCrop = (d) => {
    const s = new Float32Array(cw * ch);
    if (!d.box) return s;
    const [bx, by, bw, bh] = d.box;
    for (let y = 0; y < bh; y++) {
      const Y = by + y - cy;
      if (Y < 0 || Y >= ch) continue;
      for (let x = 0; x < bw; x++) {
        const X = bx + x - cx;
        if (X >= 0 && X < cw) s[Y * cw + X] = d.cover[y * bw + x] / 255;
      }
    }
    return s;
  };
  /** Coverage on the grid (max per cell) of one drawing, cached. */
  const lows = new Map();
  const low = (side, i) => {
    const k = `${side}${i}`;
    if (lows.has(k)) return lows.get(k);
    const d = sides[side][i];
    const g = new Uint8Array(gw * gh);
    if (d.box) {
      const [bx, by, bw, bh] = d.box;
      for (let y = 0; y < bh; y++)
        for (let x = 0; x < bw; x++) {
          const X = bx + x - cx;
          const Y = by + y - cy;
          if (X < 0 || Y < 0 || X >= cw || Y >= ch) continue;
          const c = ((Y / Q) | 0) * gw + ((X / Q) | 0);
          const v = d.cover[y * bw + x];
          if (v > g[c]) g[c] = v;
        }
    }
    lows.set(k, g);
    return g;
  };
  /** The eyes' centre (canvas px, weighted) of one drawing, null without eyes. */
  const eyeCentre = (d) => {
    if (!d.eye) return null;
    const [ex, ey, ew, eh] = d.eye.box;
    let sx = 0,
      sy = 0,
      sw = 0;
    for (let y = 0; y < eh; y += 2)
      for (let x = 0; x < ew; x += 2) {
        const e = d.eye.m[y * ew + x];
        if (e > 32) {
          sx += (ex + x) * e;
          sy += (ey + y) * e;
          sw += e;
        }
      }
    return sw > 2000 ? [sx, sy, sw] : null;
  };
  const unions = new Map(); // `${f}#${b}` → { sd, share, blur } on the grid
  const unionOf = async (f, b) => {
    const k = `${f}#${b}`;
    if (!unions.has(k)) {
      const u = unionMaps(
        toCrop(sides.front[f]),
        toCrop(sides.back[b]),
        cw,
        ch,
      ).data;
      // Half → quarter resolution (2×2 average).
      const hw = cw >> 1;
      const q = new Uint8Array(gw * gh * 3);
      for (let y = 0; y < gh; y++)
        for (let x = 0; x < gw; x++)
          for (let c = 0; c < 3; c++) {
            const i = (2 * y * hw + 2 * x) * 4 + c;
            q[(y * gw + x) * 3 + c] = Math.round(
              (u[i] + u[i + 4] + u[i + hw * 4] + u[i + hw * 4 + 4]) / 4,
            );
          }
      unions.set(k, q);
      await tick();
    }
    return unions.get(k);
  };
  const camG = [(cam[0] - cx) / Q, (cam[1] - cy) / Q, cam[2] / Q, cam[3] / Q];
  const layers = []; // per-frame grid layers (RGBA: sd, share, blur, s)
  const layerKeys = new Map();
  const WIN = 8; // frames on each side: the length mapped to 1 changes slowly when the tail hides
  for (const [name, list] of Object.entries(clips)) {
    const n = list.length;
    const loop = name === 'idle';
    const seen = list.map((r) => {
      const sum = [0, 0, 0];
      for (const e of [eyeCentre(sides.front[r.f]), eyeCentre(sides.back[r.b])])
        if (e) for (let i = 0; i < 3; i++) sum[i] += e[i];
      return sum[2] ? [sum[0] / sum[2] - cx, sum[1] / sum[2] - cy] : null;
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
    for (let j = 0; j < n; j++) {
      const r = list[j];
      const gx = Math.min(gw - 1, Math.max(0, Math.round(head[j][0] / Q)));
      const gy = Math.min(gh - 1, Math.max(0, Math.round(head[j][1] / Q)));
      const key = `${r.f}#${r.b}|${gx},${gy}`;
      let li = layerKeys.get(key);
      if (li === undefined) {
        const fl = low('front', r.f);
        const bl = low('back', r.b);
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
        const s = distance(
          valid,
          gw,
          gh,
          Float32Array.from(d, (v) => v),
        ).owner;
        const u = await unionOf(r.f, r.b);
        const t = new Uint8Array(gw * gh * 4);
        const k = dmax > 0 ? 255 / dmax : 0;
        for (let i = 0; i < gw * gh; i++) {
          t[i * 4] = u[i * 3];
          t[i * 4 + 1] = u[i * 3 + 1];
          t[i * 4 + 2] = u[i * 3 + 2];
          t[i * 4 + 3] = Math.min(
            255,
            Math.round((Number.isFinite(s[i]) ? s[i] : dmax) * k),
          );
        }
        li = layers.length;
        layerKeys.set(key, li);
        layers.push({ t, len: dmax * Q });
        await tick();
      }
      r.u = li;
      r.len = layers[li].len;
    }
    for (let j = 0; j < n; j++) {
      let mx = 0;
      for (let k = -WIN; k <= WIN; k++)
        mx = Math.max(
          mx,
          list[
            loop ? (((j + k) % n) + n) % n : Math.min(n - 1, Math.max(0, j + k))
          ].len,
        );
      list[j].win = mx;
    }
    log(`Repère le long du corps… ${name}`);
  }
  const lens = Object.values(clips)
    .flat()
    .map((r) => r.len)
    .sort((a, b) => a - b);
  const Lfix = lens[Math.floor(lens.length * 0.95)] ?? 1;

  // 4. Atlases: each source's drawings packed on pages (full resolution R line / G fill; maps at half), the eyes apart.
  const arrays = {};
  const meta = {
    v: BAKE_VERSION,
    canvas: [W, H],
    cam,
    crop: [cx, cy, cw, ch],
    grid: [gw, gh],
    q: Q,
    page: PAGE,
    eyePage: EYE_PAGE,
    margin: MARGIN,
    Lfix,
    eyeColor: eyeSum[3]
      ? eyeSum.slice(0, 3).map((v) => v / eyeSum[3] / 255)
      : [1, 1, 1],
    front: [],
    back: [],
    clips: {},
    checks,
  };
  const eyes = [];
  for (const side of ['front', 'back']) {
    const list = sides[side];
    const p = pack(
      list.map((d) => (d.box ? [d.box[2], d.box[3]] : [0, 0])),
      PAGE,
    );
    // Pages one after the other in one buffer (the page cuts them into textures by `heights`).
    const offs = [0];
    for (const h of p.heights) offs.push(offs.at(-1) + h);
    const HP = PAGE / 2;
    const base = new Uint8Array(PAGE * offs.at(-1) * 2);
    const maps = new Uint8Array(HP * (offs.at(-1) / 2) * 4);
    list.forEach((d, i) => {
      if (!d.box) {
        meta[side].push(null);
        return;
      }
      const [, , bw, bh] = d.box;
      const { page, x, y } = p.at[i];
      const y0 = offs[page] + y;
      for (let r = 0; r < bh; r++)
        base.set(
          d.rg.subarray(r * bw * 2, (r + 1) * bw * 2),
          ((y0 + r) * PAGE + x) * 2,
        );
      const hw = bw >> 1;
      for (let r = 0; r < bh >> 1; r++)
        maps.set(
          d.maps.subarray(r * hw * 4, (r + 1) * hw * 4),
          (((y0 >> 1) + r) * HP + (x >> 1)) * 4,
        );
      const entry = { box: d.box, page, at: [x, y], eye: null };
      if (d.eye) {
        entry.eye = { box: d.eye.box };
        eyes.push([entry.eye, d.eye.m]);
      }
      meta[side].push(entry);
    });
    const k = side === 'front' ? 'f' : 'b';
    arrays[`${k}b`] = { fmt: 'rg8', w: PAGE, heights: p.heights, data: base };
    arrays[`${k}m`] = {
      fmt: 'rgba8',
      w: HP,
      heights: p.heights.map((h) => h / 2),
      data: maps,
    };
  }
  const ep = pack(
    eyes.map(([e]) => [e.box[2] + (e.box[2] & 1), e.box[3] + (e.box[3] & 1)]),
    EYE_PAGE,
  );
  const eoffs = [0];
  for (const h of ep.heights) eoffs.push(eoffs.at(-1) + h);
  const ey = new Uint8Array(EYE_PAGE * eoffs.at(-1));
  eyes.forEach(([e, mm], i) => {
    const { page, x, y } = ep.at[i];
    e.page = page;
    e.at = [x, y];
    const [, , ew, eh] = e.box;
    for (let r = 0; r < eh; r++)
      ey.set(
        mm.subarray(r * ew, (r + 1) * ew),
        (eoffs[page] + y + r) * EYE_PAGE + x,
      );
  });
  arrays.ey = { fmt: 'r8', w: EYE_PAGE, heights: ep.heights, data: ey };
  const un = new Uint8Array(gw * gh * 4 * Math.max(1, layers.length));
  layers.forEach((l, i) => un.set(l.t, i * gw * gh * 4));
  arrays.un = {
    fmt: 'rgba8',
    w: gw,
    h: gh,
    n: Math.max(1, layers.length),
    data: un,
  };
  for (const [name, list] of Object.entries(clips))
    meta.clips[name] = list.map(({ f, b, u, len, win }) => ({
      f: meta.front[f] ? f : -1,
      b: meta.back[b] ? b : -1,
      u,
      len: Math.round(len),
      win: Math.round(win),
    }));
  meta.counts = {
    front: sides.front.length,
    back: sides.back.length,
    grid: layers.length,
    eyes: eyes.length,
    mb: Math.round(
      Object.values(arrays).reduce((s, a) => s + a.data.length, 0) / 1e6,
    ),
  };
  return { meta, arrays };
}
