import { createHash } from 'node:crypto';
import {
  copyFile,
  mkdir,
  readdir,
  readFile,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { crc32, deflateSync, inflateSync } from 'node:zlib';

// Dragon Overlay (docs/DRAGON_OVERLAY.md) — the artist's folder becomes a manifest the OBS pages preload. One sub-folder
// per animation (its name = its name in Studio), PNG sequences per layer: `tete…_0000.png`, `corps…`, `queue…`, and
// optional `…fixe…` layers never recoloured. Every frame keeps the full common canvas (the artist's positions); here
// each distinct image is copied once into the cache (by content), identical frames (held drawings) share it, and its
// visible box is measured so the pages keep only that part in memory.

export const LAYERS = [
  'tete',
  'corps',
  'queue',
  'tete-fixe',
  'corps-fixe',
  'queue-fixe',
] as const;
export type LayerKey = (typeof LAYERS)[number];
/** The source in front of the webcam draws the head and the tail; the one behind draws the body. */
export const FRONT: readonly LayerKey[] = [
  'queue',
  'tete',
  'queue-fixe',
  'tete-fixe',
];
export const BACK: readonly LayerKey[] = ['corps', 'corps-fixe'];
export const DEFAULT_FPS = 24;
export const NAME = /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,39}$/u;

/** [x, y, w, h] of the visible pixels in the full canvas; null = an empty frame. */
export type Box = [number, number, number, number];
export interface Animation {
  frames: number;
  fps: number;
  durationMs: number;
  /** Per layer, one image id (or null) per frame. */
  layers: Partial<Record<LayerKey, (string | null)[]>>;
}
export interface Manifest {
  version: string;
  canvas: { w: number; h: number } | null;
  images: Record<string, Box>;
  animations: Record<string, Animation>;
  warnings: string[];
}

// --- PNG ------------------------------------------------------------------------------------------------------------

interface PngInfo {
  w: number;
  h: number;
  /** null: no visible pixel. A format not decoded here keeps the full frame. */
  box: Box | null;
}

/** Size and visible box of a PNG (RGBA / grey+alpha, 8 or 16 bits; other formats: the whole frame). */
export function pngInfo(buf: Buffer): PngInfo | null {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) return null;
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  const depth = buf[24]!;
  const type = buf[25]!;
  const interlace = buf[28]!;
  const full: PngInfo = { w, h, box: [0, 0, w, h] };
  const channels = type === 6 ? 4 : type === 4 ? 2 : 0;
  if (!channels || (depth !== 8 && depth !== 16) || interlace) return full;
  const parts: Buffer[] = [];
  for (let p = 8; p + 8 <= buf.length;) {
    const len = buf.readUInt32BE(p);
    const kind = buf.toString('latin1', p + 4, p + 8);
    if (kind === 'IDAT') parts.push(buf.subarray(p + 8, p + 8 + len));
    if (kind === 'IEND') break;
    p += 12 + len;
  }
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(parts));
  } catch {
    return null;
  }
  const bpp = (channels * depth) / 8;
  const stride = w * bpp;
  if (raw.length < (stride + 1) * h) return null;
  let prev = new Uint8Array(stride);
  let line = new Uint8Array(stride);
  // The alpha byte of a pixel (16 bits: its high byte is enough to tell visible from empty).
  const alpha = bpp - depth / 8;
  let x0 = w,
    y0 = h,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < h; y++) {
    const at = y * (stride + 1);
    const f = raw[at]!;
    for (let i = 0; i < stride; i++) {
      const v = raw[at + 1 + i]!;
      const a = i >= bpp ? line[i - bpp]! : 0;
      const b = prev[i]!;
      const c = i >= bpp ? prev[i - bpp]! : 0;
      let pr = 0;
      if (f === 1) pr = a;
      else if (f === 2) pr = b;
      else if (f === 3) pr = (a + b) >> 1;
      else if (f === 4) {
        const p0 = a + b - c;
        const pa = Math.abs(p0 - a);
        const pb = Math.abs(p0 - b);
        const pc = Math.abs(p0 - c);
        pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[i] = (v + pr) & 255;
    }
    for (let x = 0; x < w; x++)
      if (line[x * bpp + alpha]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
    [prev, line] = [line, prev];
  }
  return { w, h, box: x1 < 0 ? null : [x0, y0, x1 - x0 + 1, y1 - y0 + 1] };
}

/** An RGBA 8-bit PNG (placeholders and tests). */
export function encodePng(w: number, h: number, rgba: Uint8Array): Buffer {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++)
    raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'latin1');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// --- Scan -----------------------------------------------------------------------------------------------------------

/** `tete-dragon_0007.png` → layer `tete`, frame 7; `tête-fixe_0001.png` → `tete-fixe`. */
export function parseFrameName(
  file: string,
): { layer: LayerKey; n: number } | null {
  const plain = file.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const m = /^(tete|corps|queue)(.*)_(\d{1,6})\.png$/.exec(plain);
  if (!m) return null;
  const fixed = m[2]!.includes('fixe');
  return {
    layer: `${m[1]}${fixed ? '-fixe' : ''}` as LayerKey,
    n: Number(m[3]),
  };
}

type BoxCache = Record<string, { w: number; h: number; box: Box | null }>;

/**
 * Reads the artist's folder into a manifest. Each distinct image is copied into `cacheDir` (so a half-finished export
 * never reaches a page that already loaded), measured once (its box is remembered by content in the cache index).
 * The idle is read first: its canvas is the reference every other animation must share.
 */
export async function scanAssets(
  dir: string,
  cacheDir: string,
  fps: Record<string, number> = {},
  idle = 'idle',
): Promise<Manifest> {
  const warnings: string[] = [];
  const images: Record<string, Box> = {};
  const animations: Record<string, Animation> = {};
  let canvas: Manifest['canvas'] = null;
  await mkdir(cacheDir, { recursive: true });
  const indexFile = join(cacheDir, 'index.json');
  let index: BoxCache = {};
  try {
    index = JSON.parse(await readFile(indexFile, 'utf8')) as BoxCache;
  } catch {
    /* first scan */
  }
  let folders: string[] = [];
  try {
    folders = (await readdir(dir, { withFileTypes: true }))
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort(
        (a, b) => Number(b === idle) - Number(a === idle) || (a < b ? -1 : 1),
      );
  } catch {
    warnings.push(`Dossier introuvable : ${dir}`);
  }
  for (const name of folders) {
    if (!NAME.test(name)) {
      warnings.push(
        `« ${name} » ignoré : nom de dossier (lettres, chiffres, espace, - et _ ; 40 caractères).`,
      );
      continue;
    }
    const byLayer: Partial<Record<LayerKey, { n: number; file: string }[]>> =
      {};
    for (const file of await readdir(join(dir, name))) {
      const f = parseFrameName(file);
      if (f) (byLayer[f.layer] ??= []).push({ n: f.n, file });
    }
    const keys = LAYERS.filter((k) => byLayer[k]?.length);
    if (!keys.length) continue;
    const layers: Animation['layers'] = {};
    let bad = false;
    for (const k of keys) {
      const list = byLayer[k]!.sort((a, b) => a.n - b.n);
      const ids: (string | null)[] = [];
      for (const { file } of list) {
        const data = await readFile(join(dir, name, file));
        const id = createHash('sha1').update(data).digest('hex').slice(0, 20);
        let info = index[id];
        if (!info) {
          const got = pngInfo(data);
          if (!got) {
            warnings.push(`${name}/${file} : PNG illisible.`);
            bad = true;
            break;
          }
          info = index[id] = got;
          await copyFile(join(dir, name, file), join(cacheDir, `${id}.png`));
        }
        canvas ??= { w: info.w, h: info.h };
        if (info.w !== canvas.w || info.h !== canvas.h) {
          warnings.push(
            `${name}/${file} : ${info.w}×${info.h} au lieu de ${canvas.w}×${canvas.h} (même canevas pour tout).`,
          );
          bad = true;
          break;
        }
        if (info.box) images[id] = info.box;
        ids.push(info.box ? id : null);
      }
      if (bad) break;
      layers[k] = ids;
    }
    if (bad) {
      warnings.push(`Animation « ${name} » ignorée.`);
      continue;
    }
    const counts = keys.map((k) => layers[k]!.length);
    const frames = Math.max(...counts);
    if (new Set(counts).size > 1)
      warnings.push(
        `« ${name} » : nombres de frames différents (${keys.map((k, i) => `${k} ${counts[i]}`).join(', ')}) ; les calques plus courts gardent leur dernière image.`,
      );
    const rate = fps[name] ?? DEFAULT_FPS;
    animations[name] = {
      frames,
      fps: rate,
      durationMs: Math.round((frames * 1000) / rate),
      layers,
    };
  }
  await writeFile(indexFile, JSON.stringify(index));
  const version = createHash('sha1')
    .update(JSON.stringify({ canvas, images, animations }))
    .digest('hex')
    .slice(0, 12);
  return { version, canvas, images, animations, warnings };
}

// --- Placeholders ---------------------------------------------------------------------------------------------------

/** The stand-in webcam of the placeholders and of Studio's preview (1920 × 1080 canvas). */
export const PLACEHOLDER_CAM = { x: 300, y: 300, w: 640, h: 480 };

/**
 * Temporary grey shapes (never a design): a ring behind the webcam (body), a disc top-right (head) and a tail
 * bottom-left in front. `idle` is one frame, `ondulation` a 24-frame animation that starts and ends on the idle pose.
 */
export async function writePlaceholders(dir: string) {
  const W = 1920;
  const H = 1080;
  const { x, y, w, h } = PLACEHOLDER_CAM;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const frame = (layer: 'tete' | 'corps' | 'queue', t: number) => {
    const px = new Uint8Array(W * H * 4);
    const dot = (X: number, Y: number, r: number, grey: number, a: number) => {
      for (let j = Math.max(0, Math.floor(Y - r)); j < Math.min(H, Y + r); j++)
        for (
          let i = Math.max(0, Math.floor(X - r));
          i < Math.min(W, X + r);
          i++
        ) {
          const d = Math.hypot(i - X, j - Y) / r;
          if (d > 1) continue;
          const k = (j * W + i) * 4;
          const al = Math.round(a * (1 - d * d) * 255);
          if (al <= px[k + 3]!) continue;
          px[k] = px[k + 1] = px[k + 2] = grey;
          px[k + 3] = al;
        }
    };
    const wave = Math.sin(t * Math.PI * 2) * 18;
    if (layer === 'corps')
      for (let s = 0; s < 120; s++) {
        const an = (s / 120) * Math.PI * 2;
        dot(
          cx + Math.cos(an) * (w / 2 + 40),
          cy + Math.sin(an) * (h / 2 + 40) + Math.sin(an * 3) * wave,
          34,
          225,
          0.75,
        );
      }
    if (layer === 'tete') {
      dot(x + w + 30, y - 10 + wave, 90, 255, 0.85);
      dot(x + w + 60, y - 30 + wave, 16, 20, 1);
    }
    if (layer === 'queue')
      for (let s = 0; s < 30; s++)
        dot(
          x - 20 + s * 6,
          y + h + 30 + Math.sin(s / 5 + t * Math.PI * 2) * 22,
          26 - s * 0.6,
          200,
          0.8,
        );
    return encodePng(W, H, px);
  };
  for (const [anim, count] of [
    ['idle', 1],
    ['ondulation', 24],
  ] as const) {
    await mkdir(join(dir, anim), { recursive: true });
    for (let n = 0; n < count; n++)
      for (const layer of ['tete', 'corps', 'queue'] as const)
        await writeFile(
          join(dir, anim, `${layer}_${String(n).padStart(4, '0')}.png`),
          frame(layer, count === 1 ? 0 : n / count),
        );
  }
}
