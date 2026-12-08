import { Buffer } from 'node:buffer';
import { inflateSync } from 'node:zlib';

// Dragon Overlay — a full PNG decoder without dependency (the bake reads the artist's exports in Node). 8 and 16 bits,
// grey, RGB, palette, grey + alpha, RGBA, plain or Adam7-interlaced (After Effects renders its composites interlaced).

export interface Rgba {
  w: number;
  h: number;
  /** w × h × 4 bytes, straight (not premultiplied) alpha. */
  data: Uint8Array;
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
/** Adam7 passes: x0, y0, dx, dy. */
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;

function unfilter(
  raw: Uint8Array,
  at: number,
  w: number,
  h: number,
  bpp: number,
  row: (y: number, line: Uint8Array) => void,
) {
  const bytes = w * bpp;
  const step = bpp;
  let prev = new Uint8Array(bytes);
  let line = new Uint8Array(bytes);
  for (let y = 0; y < h; y++) {
    const f = raw[at]!;
    at++;
    for (let i = 0; i < bytes; i++) {
      const v = raw[at + i]!;
      const a = i >= step ? line[i - step]! : 0;
      const b = prev[i]!;
      let pr = 0;
      if (f === 1) pr = a;
      else if (f === 2) pr = b;
      else if (f === 3) pr = (a + b) >> 1;
      else if (f === 4) {
        const c = i >= step ? prev[i - step]! : 0;
        const p0 = a + b - c;
        const pa = Math.abs(p0 - a);
        const pb = Math.abs(p0 - b);
        const pc = Math.abs(p0 - c);
        pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[i] = (v + pr) & 255;
    }
    at += bytes;
    row(y, line);
    [prev, line] = [line, prev];
  }
  return at;
}

/** Decodes a PNG to RGBA 8 bits (null: not a PNG or a format not handled: < 8 bits per channel except palette). */
export function decodePng(buf: Uint8Array): Rgba | null {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf.length < 33 || v.getUint32(0) !== 0x89504e47) return null;
  const w = v.getUint32(16);
  const h = v.getUint32(20);
  const depth = buf[24]!;
  const type = buf[25]!;
  const interlace = buf[28]!;
  const ch = CHANNELS[type];
  if (!ch || !w || !h) return null;
  if (type === 3 ? depth !== 8 : depth !== 8 && depth !== 16) return null;
  const parts: Uint8Array[] = [];
  let pal: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  for (let p = 8; p + 8 <= buf.length;) {
    const len = v.getUint32(p);
    const kind = String.fromCharCode(...buf.subarray(p + 4, p + 8));
    const body = buf.subarray(p + 8, p + 8 + len);
    if (kind === 'IDAT') parts.push(body);
    else if (kind === 'PLTE') pal = body;
    else if (kind === 'tRNS') trns = body;
    else if (kind === 'IEND') break;
    p += 12 + len;
  }
  let raw: Uint8Array;
  try {
    raw = inflateSync(Buffer.concat(parts));
  } catch {
    return null;
  }
  const bpp = (ch * depth) / 8;
  const hi = depth / 8; // 16 bits: the high byte of each sample
  const out = new Uint8Array(w * h * 4);
  const put = (X: number, Y: number, line: Uint8Array, x: number) => {
    const o = (Y * w + X) * 4;
    const s = x * bpp;
    if (type === 6) {
      out[o] = line[s]!;
      out[o + 1] = line[s + hi]!;
      out[o + 2] = line[s + 2 * hi]!;
      out[o + 3] = line[s + 3 * hi]!;
    } else if (type === 2) {
      out[o] = line[s]!;
      out[o + 1] = line[s + hi]!;
      out[o + 2] = line[s + 2 * hi]!;
      out[o + 3] = 255;
    } else if (type === 4) {
      out[o] = out[o + 1] = out[o + 2] = line[s]!;
      out[o + 3] = line[s + hi]!;
    } else if (type === 0) {
      out[o] = out[o + 1] = out[o + 2] = line[s]!;
      out[o + 3] = 255;
    } else {
      const i = line[s]!;
      out[o] = pal?.[i * 3] ?? 0;
      out[o + 1] = pal?.[i * 3 + 1] ?? 0;
      out[o + 2] = pal?.[i * 3 + 2] ?? 0;
      out[o + 3] = trns && i < trns.length ? trns[i]! : 255;
    }
  };
  try {
    if (!interlace) {
      if (raw.length < (w * bpp + 1) * h) return null;
      unfilter(raw, 0, w, h, bpp, (y, line) => {
        if (type === 6 && depth === 8) out.set(line, y * w * 4);
        else for (let x = 0; x < w; x++) put(x, y, line, x);
      });
    } else {
      let at = 0;
      for (const [x0, y0, dx, dy] of ADAM7) {
        const pw = Math.ceil((w - x0) / dx);
        const ph = Math.ceil((h - y0) / dy);
        if (pw <= 0 || ph <= 0) continue;
        at = unfilter(raw, at, pw, ph, bpp, (y, line) => {
          for (let x = 0; x < pw; x++) put(x0 + x * dx, y0 + y * dy, line, x);
        });
      }
    }
  } catch {
    return null;
  }
  return { w, h, data: out };
}
