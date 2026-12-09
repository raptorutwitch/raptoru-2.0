import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gunzip as gunzipCb } from 'node:zlib';
import type { BakeMeta } from './baked.js';

// Dragon Overlay — where the dragon, its frame and the webcam sit in OBS (docs/DRAGON_OVERLAY.md § 11.1 bis). Linked (the
// default, unchanged since dragon.5): one placement, the webcam's top-left and a scale. Dissociated: the webcam and its
// frame have their own rectangle, the dragon its offset from the webcam's corner and its own scale. Some body drawings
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

/** The renderer hides the body from 3 drawing px inside the webcam's box (render.js, mode 0). */
const INSET = 3;
/** A frame shows a cut end from this many of its edge pixels outside the real webcam's mask (a stub a few px long). */
export const CUT_MIN = 6;
/** Beyond the mask's edge by more than this (OBS px): its anti-aliased border hides a pixel or two anyway. */
const CUT_TOL = 1;
/** Around the pixels found, so a zone reads on the preview (drawing px). */
const PAD = 8;

/**
 * Per frame (`f:b`: its front and back drawings): the body's cut ends, drawing px (x, y pairs of pixel centres). A cut
 * end is where the body drawn behind the drawn-for webcam stops without an outline, its own or the front's (the artist
 * cut it there); the pixels the head and the tail cover in that frame are left out (nothing of the body shows there).
 */
export type CutMap = Map<string, Float32Array>;

type Drawing = NonNullable<BakeMeta['back'][number]>;
type Shape = NonNullable<BakeMeta['files'][string]>;

/** A reader of one baked array (rg8 pages: R line, G fill): value of channel c at the drawing pixel (X, Y), 0 outside. */
function reader(data: Uint8Array, shape: Shape) {
  const offs = [0];
  for (const h of shape.heights ?? []) offs.push(offs.at(-1)! + h);
  return (d: Drawing, X: number, Y: number, c: 0 | 1) => {
    const x = X - d.box[0];
    const y = Y - d.box[1];
    if (x < 0 || y < 0 || x >= d.box[2] || y >= d.box[3]) return 0;
    return data[
      ((offs[d.page]! + d.at[1] + y) * shape.w + d.at[0] + x) * 2 + c
    ]!;
  };
}

/** Reads the bake once: for each frame, the body's cut ends the head and tail do not cover. */
export async function buildCutMap(
  meta: BakeMeta,
  bakeDir: string,
): Promise<CutMap> {
  const map: CutMap = new Map();
  const bs = meta.files.bb;
  if (!bs?.heights) return map;
  const B = reader(await gunzip(await readFile(join(bakeDir, 'bb.bin'))), bs);
  const fs = meta.files.fb;
  const F = fs?.heights
    ? reader(await gunzip(await readFile(join(bakeDir, 'fb.bin'))), fs)
    : null;
  const [cx, cy, cw, ch] = meta.cam;
  const edges = new Map<number, number[]>();
  /** The back drawing's cut ends: fill against nothing, no outline within 2 px, inside the drawn-for webcam's mask. */
  const edgesOf = (b: number) => {
    const d = meta.back[b]!;
    const out: number[] = [];
    const empty = (X: number, Y: number) =>
      B(d, X, Y, 0) < 64 && B(d, X, Y, 1) < 64;
    const x0 = Math.max(d.box[0], Math.ceil(cx + INSET));
    const y0 = Math.max(d.box[1], Math.ceil(cy + INSET));
    const x1 = Math.min(d.box[0] + d.box[2], Math.floor(cx + cw - INSET));
    const y1 = Math.min(d.box[1] + d.box[3], Math.floor(cy + ch - INSET));
    for (let Y = y0; Y < y1; Y++)
      for (let X = x0; X < x1; X++) {
        if (B(d, X, Y, 1) < 128) continue;
        if (
          !empty(X + 1, Y) &&
          !empty(X - 1, Y) &&
          !empty(X, Y + 1) &&
          !empty(X, Y - 1)
        )
          continue;
        let line = false;
        for (let v = -2; v <= 2 && !line; v++)
          for (let u = -2; u <= 2 && !line; u++)
            line = B(d, X + u, Y + v, 0) >= 96;
        if (!line) out.push(X + 0.5, Y + 0.5);
      }
    return out;
  };
  for (const list of Object.values(meta.clips))
    for (const r of list) {
      const key = `${r.f}:${r.b}`;
      if (r.b < 0 || !meta.back[r.b] || map.has(key)) continue;
      if (!edges.has(r.b)) edges.set(r.b, edgesOf(r.b));
      const e = edges.get(r.b)!;
      const fd = r.f >= 0 ? meta.front[r.f] : null;
      const out: number[] = [];
      // Covered by the head or the tail, or outlined by their line within 2 px (the rotation draws some outlines on
      // the front): not a cut.
      const front = (X: number, Y: number) => {
        if (!fd || !F) return false;
        if (F(fd, X, Y, 1) >= 64) return true;
        for (let v = -2; v <= 2; v++)
          for (let u = -2; u <= 2; u++)
            if (F(fd, X + u, Y + v, 0) >= 96) return true;
        return false;
      };
      for (let i = 0; i < e.length; i += 2)
        if (!front(Math.floor(e[i]!), Math.floor(e[i + 1]!)))
          out.push(e[i]!, e[i + 1]!);
      map.set(key, Float32Array.from(out));
      await new Promise<void>((res) => setImmediate(res)); // the other overlays keep running
    }
  return map;
}

export interface Reveal {
  /** Per animation: the frames that show a cut end of the body, out of all its frames. */
  clips: { name: string; frames: number; total: number }[];
  /** Where, OBS px: one zone per side of the webcam they show on (left, top, right, bottom), over those frames. */
  zones: Rect[];
}

/**
 * The cut ends a placement shows: the pixels where the body stops behind the drawn-for webcam (buildCutMap) that fall
 * outside the real webcam's mask by more than CUT_TOL, at least CUT_MIN of them in a frame. Body that merely continues
 * a little before passing behind the webcam is not a cut: it has its outline. Each pixel goes to the side it lies beyond.
 */
export function revealOf(meta: BakeMeta, cuts: CutMap, l: Layout): Reveal {
  const [tx, ty, k] = l.xf;
  // The real webcam's mask in drawing px (the renderer's inset is 3 drawing px).
  const m = [
    (l.cam[0] - tx) / k + INSET,
    (l.cam[1] - ty) / k + INSET,
    l.cam[2] / k - 2 * INSET,
    l.cam[3] / k - 2 * INSET,
  ];
  const tol = CUT_TOL / k;
  type Box = [number, number, number, number]; // x0, y0, x1, y1 (drawing px)
  const grow = (a: Box | null, b: Box): Box =>
    a
      ? [
          Math.min(a[0], b[0]),
          Math.min(a[1], b[1]),
          Math.max(a[2], b[2]),
          Math.max(a[3], b[3]),
        ]
      : b;
  /** Frame (`f:b`) → its visible cut pixels' bounds per side, or null below CUT_MIN. */
  const per = new Map<string, (Box | null)[] | null>();
  const of = (key: string) => {
    if (!per.has(key)) {
      const c = cuts.get(key);
      const sides: (Box | null)[] = [null, null, null, null];
      let n = 0;
      for (let i = 0; c && i < c.length; i += 2) {
        const X = c[i]!;
        const Y = c[i + 1]!;
        // How far beyond each side: 0 left, 1 top, 2 right, 3 bottom.
        const out = [
          m[0]! - X,
          m[1]! - Y,
          X - m[0]! - m[2]!,
          Y - m[1]! - m[3]!,
        ];
        const most = Math.max(...out);
        if (most <= tol) continue;
        n++;
        const s = out.indexOf(most);
        sides[s] = grow(sides[s]!, [X, Y, X, Y]);
      }
      per.set(key, n >= CUT_MIN ? sides : null);
    }
    return per.get(key)!;
  };
  const all: (Box | null)[] = [null, null, null, null];
  const clips = Object.entries(meta.clips).map(([name, list]) => {
    let frames = 0;
    for (const r of list) {
      const sides = r.b >= 0 ? of(`${r.f}:${r.b}`) : null;
      if (!sides) continue;
      frames++;
      sides.forEach((b, i) => {
        if (b) all[i] = grow(all[i]!, b);
      });
    }
    return { name, frames, total: list.length };
  });
  return {
    clips,
    zones: all
      .filter((b): b is Box => !!b)
      .map((b) => [
        (b[0] - PAD) * k + tx,
        (b[1] - PAD) * k + ty,
        (b[2] - b[0] + 2 * PAD) * k,
        (b[3] - b[1] + 2 * PAD) * k,
      ]),
  };
}
