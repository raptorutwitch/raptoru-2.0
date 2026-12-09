import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { BakeMeta, BakedDrawing } from './baked.js';

// Dragon Overlay — the « preview kit »: ONE frame of the bake (the Idle's first), cut out of the baked pages, in one
// small file. The Twitch extension draws its preview from it with the very engine of the OBS source (render.js,
// model.js), without the rotation and without the artist's files ever leaving Studio's storage in another form.
// Layout: uint32 LE (header bytes) · header JSON `{ meta, parts: [{ name, bytes }] }` · the parts' raw bytes; gzipped.
// Optional in `meta` (09/12; an older kit has neither, the extension keeps its own values): `style` (Studio's frame and
// pulse, see KitStyle) and `rel` (a dragon dissociated from its webcam, see KitRel).

/** Studio's frame and pulse: frame thickness (OBS px), intensity (%), frame gradient speed (%), the body's pulse (%). */
export interface KitStyle {
  thickness: number;
  intensity: number;
  frameSpeed: number;
  speed: number;
}
/**
 * Only when the dragon is dissociated from its webcam: its offset from the webcam's top-left (dx, dy) and its scale (k),
 * in webcam units (1 = the webcam drawn for, 1022 px wide, at the webcam's real scale); ratio = webcam height ÷ width.
 */
export interface KitRel {
  dx: number;
  dy: number;
  k: number;
  ratio: number;
}

const BPP: Record<string, number> = { r8: 1, rg8: 2, rgba8: 4 };
const PAD = 2; // texels kept around a drawing (linear filtering at its edges)

type Shape = BakeMeta['files'][string];
interface Page {
  w: number;
  h: number;
  data: Buffer;
}

/** One atlas page of a paged array, as raw bytes. */
function page(shape: Shape, data: Buffer, index: number): Page {
  const bpp = BPP[shape.fmt]!;
  const heights = shape.heights ?? [];
  let off = 0;
  for (let i = 0; i < index; i++) off += shape.w * heights[i]! * bpp;
  const h = heights[index]!;
  return { w: shape.w, h, data: data.subarray(off, off + shape.w * h * bpp) };
}

/** A rectangle of a page (texels), copied row by row. */
function cut(p: Page, bpp: number, x: number, y: number, w: number, h: number) {
  const out = Buffer.alloc(w * h * bpp);
  for (let r = 0; r < h; r++)
    p.data.copy(
      out,
      r * w * bpp,
      ((y + r) * p.w + x) * bpp,
      ((y + r) * p.w + x + w) * bpp,
    );
  return out;
}

export async function buildPreviewKit(
  meta: BakeMeta,
  bakeDir: string,
  idle: string,
  extra: { style?: KitStyle; rel?: KitRel } = {},
): Promise<Buffer | null> {
  const rec = meta.clips[idle]?.[0];
  if (!rec) return null;
  const raw = async (name: string) =>
    gunzipSync(await readFile(join(bakeDir, `${name}.bin`)));
  const parts: { name: string; shape: Shape; data: Buffer }[] = [];
  const eyes: { d: NonNullable<BakedDrawing['eye']>; data: Buffer }[] = [];
  const eyShape = meta.files.ey;
  const eyData = eyShape ? await raw('ey') : null;

  /** One drawing alone in its own small pages (base at full resolution, maps at half). */
  const side = async (
    d: BakedDrawing | null | undefined,
    base: string,
    maps: string,
  ): Promise<BakedDrawing | null> => {
    const bs = meta.files[base];
    const ms = meta.files[maps];
    if (!d || !bs || !ms) return null;
    const bp = page(bs, await raw(base), d.page);
    const mp = page(ms, await raw(maps), d.page);
    // Even bounds: the maps' pages are exactly half of the base's.
    const x0 = Math.max(0, Math.floor((d.at[0] - PAD) / 2) * 2);
    const y0 = Math.max(0, Math.floor((d.at[1] - PAD) / 2) * 2);
    const x1 = Math.min(
      bp.w,
      mp.w * 2,
      Math.ceil((d.at[0] + d.box[2] + PAD) / 2) * 2,
    );
    const y1 = Math.min(
      bp.h,
      mp.h * 2,
      Math.ceil((d.at[1] + d.box[3] + PAD) / 2) * 2,
    );
    const w = x1 - x0;
    const h = y1 - y0;
    parts.push({
      name: base,
      shape: { fmt: bs.fmt, w, heights: [h] },
      data: cut(bp, BPP[bs.fmt]!, x0, y0, w, h),
    });
    parts.push({
      name: maps,
      shape: { fmt: ms.fmt, w: w / 2, heights: [h / 2] },
      data: cut(mp, BPP[ms.fmt]!, x0 / 2, y0 / 2, w / 2, h / 2),
    });
    let eye: BakedDrawing['eye'] = null;
    if (d.eye && eyShape && eyData) {
      const ep = page(eyShape, eyData, d.eye.page);
      const ex = Math.max(0, d.eye.at[0] - PAD);
      const ey = Math.max(0, d.eye.at[1] - PAD);
      const ew = Math.min(ep.w, d.eye.at[0] + d.eye.box[2] + PAD) - ex;
      const eh = Math.min(ep.h, d.eye.at[1] + d.eye.box[3] + PAD) - ey;
      eye = {
        box: d.eye.box,
        page: 0,
        at: [d.eye.at[0] - ex, d.eye.at[1] - ey],
      };
      eyes.push({ d: eye, data: cut(ep, 1, ex, ey, ew, eh) });
      (eye as { w?: number; h?: number }).w = ew;
      (eye as { w?: number; h?: number }).h = eh;
    }
    return { box: d.box, page: 0, at: [d.at[0] - x0, d.at[1] - y0], eye };
  };

  const front = await side(rec.f >= 0 ? meta.front[rec.f] : null, 'fb', 'fm');
  const back = await side(rec.b >= 0 ? meta.back[rec.b] : null, 'bb', 'bm');
  // The eyes share one page: stacked, the widest gives the width.
  if (eyes.length) {
    const sized = eyes.map((e) => e.d as typeof e.d & { w: number; h: number });
    const w = Math.max(...sized.map((e) => e.w));
    const h = sized.reduce((s, e) => s + e.h, 0);
    const data = Buffer.alloc(w * h);
    let y = 0;
    eyes.forEach((e, i) => {
      const s = sized[i]!;
      for (let r = 0; r < s.h; r++)
        e.data.copy(data, (y + r) * w, r * s.w, (r + 1) * s.w);
      e.d.at = [e.d.at[0], e.d.at[1] + y];
      y += s.h;
      delete (s as { w?: number }).w;
      delete (s as { h?: number }).h;
    });
    parts.push({ name: 'ey', shape: { fmt: 'r8', w, heights: [h] }, data });
  }
  const un = meta.files.un;
  if (un?.h && un.n && rec.u >= 0 && rec.u < un.n) {
    const size = un.w * un.h * BPP[un.fmt]!;
    parts.push({
      name: 'un',
      shape: { fmt: un.fmt, w: un.w, h: un.h, n: 1 },
      data: (await raw('un')).subarray(rec.u * size, (rec.u + 1) * size),
    });
  }
  const mini = {
    v: meta.v,
    canvas: meta.canvas,
    cam: meta.cam,
    crop: meta.crop,
    grid: meta.grid,
    Lfix: meta.Lfix,
    eyeColor: meta.eyeColor,
    front: [front],
    back: [back],
    clips: { idle: [{ ...rec, f: front ? 0 : -1, b: back ? 0 : -1, u: 0 }] },
    key: `${meta.key}-kit`,
    ...extra,
    files: Object.fromEntries(parts.map((p) => [p.name, p.shape])),
  };
  const header = Buffer.from(
    JSON.stringify({
      meta: mini,
      parts: parts.map((p) => ({ name: p.name, bytes: p.data.length })),
    }),
  );
  const len = Buffer.alloc(4);
  len.writeUInt32LE(header.length);
  return gzipSync(Buffer.concat([len, header, ...parts.map((p) => p.data)]), {
    level: 9,
  });
}
