import { Buffer } from 'node:buffer';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

// Dragon Overlay (docs/DRAGON_OVERLAY.md) — what the director needs to know of the animations (frames, cadence), and
// Studio's placeholders: temporary grey-and-teal shapes in the artist's After Effects naming (never a design), so the
// module works end to end before his folder is chosen.

export const DEFAULT_FPS = 30;
export const NAME = /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,39}$/u;

export interface Animation {
  frames: number;
  fps: number;
  durationMs: number;
}
export interface Manifest {
  /** The bake's key: a new export is a new version. */
  version: string;
  animations: Record<string, Animation>;
  warnings: string[];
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

/**
 * Placeholders in the artist's naming (dragon-lab/folder.js): an Idle of 4 frames (`tete-dragon`, `corps-dragon`,
 * `queue-dragon` and their `couleur-…` fills) around the webcam `cam`, and a 6-frame `rotation` split by depth
 * (`line-avant-rotation`, `couleur-avant-rotation`, `line-arriere-rotation`, `couleur-arriere-rotation`) that starts and
 * ends on the Idle's pose. Discs: a black ring (line) around a teal disc (fill).
 */
export async function writePlaceholders(
  dir: string,
  cam: readonly [number, number, number, number],
) {
  const W = 1920;
  const H = 1080;
  const [x, y, w, h] = cam;
  const cx = x + w / 2;
  const cy = y + h / 2;
  type Disc = [number, number, number];
  const draw = (discs: Disc[], kind: 'line' | 'fill') => {
    const px = new Uint8Array(W * H * 4);
    for (const [X, Y, r] of discs)
      for (let j = Math.max(0, Math.floor(Y - r)); j < Math.min(H, Y + r); j++)
        for (
          let i = Math.max(0, Math.floor(X - r));
          i < Math.min(W, X + r);
          i++
        ) {
          const d = Math.hypot(i + 0.5 - X, j + 0.5 - Y);
          const k = (j * W + i) * 4;
          const a =
            kind === 'line'
              ? Math.max(0, Math.min(1, r - d)) *
                Math.max(0, Math.min(1, d - (r - 4)))
              : Math.max(0, Math.min(1, r - 2 - d));
          const al = Math.round(a * 255);
          if (al <= px[k + 3]!) continue;
          if (kind === 'fill') [px[k], px[k + 1], px[k + 2]] = [126, 237, 227];
          px[k + 3] = al;
        }
    return encodePng(W, H, px);
  };
  /** The body around the webcam (behind), turned by `t` of a lap. */
  const body = (t: number): Disc[] =>
    Array.from({ length: 28 }, (_, s) => {
      const an = (s / 28 + t) * Math.PI * 2;
      return [
        cx + Math.cos(an) * (w / 2 + 50),
        cy + Math.sin(an) * (h / 2 + 50),
        30,
      ] as Disc;
    });
  const head = (t: number): Disc[] => [[x + w + 40 - t * 200, y - 20, 80]];
  const tail = (t: number): Disc[] =>
    Array.from(
      { length: 6 },
      (_, s) => [x - 30 + s * 26 + t * 120, y + h + 30, 26 - s * 2] as Disc,
    );
  await mkdir(dir, { recursive: true });
  const put = (name: string, n: number, png: Buffer) =>
    writeFile(join(dir, `${name}_${String(n).padStart(4, '0')}.png`), png);
  for (let n = 0; n < 4; n++) {
    const wob = Math.sin((n / 4) * Math.PI * 2) * 0.01;
    await put('tete-dragon', n, draw(head(0), 'line'));
    await put('couleur-tete', n, draw(head(0), 'fill'));
    await put('queue-dragon', n, draw(tail(0), 'line'));
    await put('couleur-queue', n, draw(tail(0), 'fill'));
    await put('corps-dragon', n, draw(body(wob), 'line'));
    await put('couleur-corps', n, draw(body(wob), 'fill'));
  }
  for (let n = 0; n < 6; n++) {
    const t = n === 0 || n === 5 ? 0 : Math.sin((n / 5) * Math.PI);
    const front = [...head(t), ...tail(t)];
    await put('line-avant-rotation', n, draw(front, 'line'));
    await put('couleur-avant-rotation', n, draw(front, 'fill'));
    await put('line-arriere-rotation', n, draw(body(t * 0.5), 'line'));
    await put('couleur-arriere-rotation', n, draw(body(t * 0.5), 'fill'));
  }
}
