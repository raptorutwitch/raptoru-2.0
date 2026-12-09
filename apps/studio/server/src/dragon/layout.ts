import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gunzip as gunzipCb } from 'node:zlib';
import type { BakeMeta } from './baked.js';

// Dragon Overlay — where the dragon, its frame and the webcam sit in OBS (docs/DRAGON_OVERLAY.md § 11.1 bis). Linked (the
// default, unchanged since dragon.5): one placement, the webcam's top-left and a scale. Dissociated: the webcam and its
// frame have their own rectangle, the dragon its offset from the webcam's corner and its own scale. The body drawings
// stop behind the webcam the animation was drawn for: placed differently, those cut ends can show (`revealOf`).

const gunzip = promisify(gunzipCb);

export interface DragonPlace {
  /** The webcam's (and its frame's) top-left in OBS. */
  x: number;
  y: number;
  /** Linked: % of the webcam the animation was drawn for (1022 × 575); the OBS webcam is that size × scale. */
  scale: number;
  /** true (default): dragon, frame and webcam move and scale together. false: the fields below. */
  linked: boolean;
  /** Dissociated: the webcam's size in OBS. */
  w: number;
  h: number;
  /** Dissociated: the size keeps 16:9 (the Studio screen applies it while typing). */
  lock: boolean;
  /** Dissociated: the dragon's offset from the webcam's top-left (OBS px) and its scale (%). */
  dx: number;
  dy: number;
  dscale: number;
}

type Rect = [number, number, number, number];
/** What the OBS page draws with: the dragon's transform (scene = drawing × k + (tx, ty)) and the webcam's rectangle. */
export interface Layout {
  xf: [number, number, number];
  cam: Rect;
}

/**
 * The placement as the pages draw it. Linked: exactly the page's own `placement()` (dragon-player/model.js), so a
 * linked setting draws pixel for pixel as before. The renderer masks the body with `cam`: the mask follows the real
 * webcam in every frame (Idle and rotation alike).
 */
export function layoutOf(p: DragonPlace, drawn: Rect): Layout {
  if (p.linked) {
    const k = p.scale / 100;
    return {
      xf: [p.x - drawn[0] * k, p.y - drawn[1] * k, k],
      cam: [p.x, p.y, drawn[2] * k, drawn[3] * k],
    };
  }
  const k = p.dscale / 100;
  return {
    xf: [p.x + p.dx - drawn[0] * k, p.y + p.dy - drawn[1] * k, k],
    cam: [p.x, p.y, p.w, p.h],
  };
}

/** Cells of the coverage grid (drawing px), as the Lab's coherence study (prep.js `coherence`). */
const Q = 4;
/** Above this much drawing (px², ≈ 25 × 25), a frame counts as showing what the webcam hid (the Lab's threshold). */
export const REVEAL_LIMIT = 600;
/** The renderer hides the body from 3 drawing px inside the webcam's box (render.js, mode 0). */
const INSET = 3;

/** Per back drawing: the grid cells (x, y pairs, drawing px of their centre) of the body hidden by the drawn-for webcam. */
export type CutMap = (Float32Array | null)[];

/** Reads the bake once and keeps, for each body drawing, where it continues behind the webcam (its cut ends). */
export async function buildCutMap(
  meta: BakeMeta,
  bakeDir: string,
): Promise<CutMap> {
  const shape = meta.files.bb;
  if (!shape?.heights) return [];
  const data = await gunzip(await readFile(join(bakeDir, 'bb.bin')));
  const pw = shape.w;
  const offs = [0];
  for (const h of shape.heights) offs.push(offs.at(-1)! + h);
  const [cx, cy, cw, ch] = meta.cam;
  const hid = [cx + INSET, cy + INSET, cw - 2 * INSET, ch - 2 * INSET] as Rect;
  const map: CutMap = [];
  for (const d of meta.back) {
    map.push(d ? cutsOf(d) : null);
    await new Promise<void>((r) => setImmediate(r)); // the other overlays keep running
  }
  return map;

  function cutsOf(d: NonNullable<BakeMeta['back'][number]>) {
    const [bx, by, bw, bh] = d.box;
    const out: number[] = [];
    // Cells over the webcam the animation was drawn for (its grid starts at the webcam's corner).
    for (let gy = cy; gy < cy + ch; gy += Q)
      for (let gx = cx; gx < cx + cw; gx += Q) {
        const X = gx + Q / 2;
        const Y = gy + Q / 2;
        if (!inside(hid, X, Y)) continue;
        let m = 0;
        for (
          let y = Math.max(gy, by);
          y < Math.min(gy + Q, by + bh) && m < 128;
          y++
        ) {
          const row = (offs[d.page]! + d.at[1] + y - by) * pw;
          for (let x = Math.max(gx, bx); x < Math.min(gx + Q, bx + bw); x++) {
            const i = (row + d.at[0] + x - bx) * 2;
            m = Math.max(m, data[i]!, data[i + 1]!); // R line, G fill
          }
        }
        if (m >= 128) out.push(X, Y);
      }
    return out.length ? Float32Array.from(out) : null;
  }
}

const inside = (r: Rect, X: number, Y: number) =>
  X >= r[0] && Y >= r[1] && X <= r[0] + r[2] && Y <= r[1] + r[3];

export interface Reveal {
  /** Per animation: the frames that may show more than REVEAL_LIMIT of a cut end, out of all its frames. */
  clips: { name: string; frames: number; total: number }[];
  /** Where, OBS px: one zone per side of the webcam they show on (left, top, right, bottom), over those frames. */
  zones: Rect[];
}

/**
 * The cut ends a placement may show: body drawn behind the drawn-for webcam that falls outside the real one (the Lab's
 * coherence measure, prep.js `coherence`: it also counts body that merely continues a little before passing behind,
 * hence « may »). Each revealed cell goes to the side of the webcam it lies beyond.
 */
export function revealOf(meta: BakeMeta, cuts: CutMap, l: Layout): Reveal {
  const [tx, ty, k] = l.xf;
  // The real webcam in drawing px, less the renderer's inset.
  const cam = [
    (l.cam[0] - tx) / k + INSET,
    (l.cam[1] - ty) / k + INSET,
    l.cam[2] / k - 2 * INSET,
    l.cam[3] / k - 2 * INSET,
  ] as Rect;
  type Box = [number, number, number, number]; // x0, y0, x1, y1 (cell centres, drawing px)
  const grow = (a: Box | null, b: Box): Box =>
    a
      ? [
          Math.min(a[0], b[0]),
          Math.min(a[1], b[1]),
          Math.max(a[2], b[2]),
          Math.max(a[3], b[3]),
        ]
      : b;
  /** Drawing → its revealed cells' bounds per side, or null below the limit. */
  const per = new Map<number, (Box | null)[] | null>();
  const of = (b: number) => {
    if (!per.has(b)) {
      const c = cuts[b];
      const sides: (Box | null)[] = [null, null, null, null];
      let n = 0;
      for (let i = 0; c && i < c.length; i += 2) {
        const X = c[i]!;
        const Y = c[i + 1]!;
        if (inside(cam, X, Y)) continue;
        n++;
        // The side it lies furthest beyond: 0 left, 1 top, 2 right, 3 bottom.
        const out = [
          cam[0] - X,
          cam[1] - Y,
          X - cam[0] - cam[2],
          Y - cam[1] - cam[3],
        ];
        const s = out.indexOf(Math.max(...out));
        sides[s] = grow(sides[s]!, [X, Y, X, Y]);
      }
      per.set(b, n * Q * Q > REVEAL_LIMIT ? sides : null);
    }
    return per.get(b)!;
  };
  const all: (Box | null)[] = [null, null, null, null];
  const clips = Object.entries(meta.clips).map(([name, list]) => {
    let frames = 0;
    for (const r of list) {
      const sides = r.b >= 0 ? of(r.b) : null;
      if (!sides) continue;
      frames++;
      sides.forEach((b, i) => {
        if (b) all[i] = grow(all[i]!, b);
      });
    }
    return { name, frames, total: list.length };
  });
  const h = Q / 2;
  return {
    clips,
    zones: all
      .filter((b): b is Box => !!b)
      .map((b) => [
        (b[0] - h) * k + tx,
        (b[1] - h) * k + ty,
        (b[2] - b[0] + Q) * k,
        (b[3] - b[1] + Q) * k,
      ]),
  };
}
