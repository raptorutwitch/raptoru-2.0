import { createHash } from 'node:crypto';
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { decodePng, type Rgba } from './png.js';

// Dragon Overlay (docs/DRAGON_OVERLAY.md § 10) — the artist's After Effects export folder (read only, never written)
// becomes, ONCE per export, the data the two OBS pages draw from (dragon-lab/bake.js, the Lab's own maths). Cached in
// Studio's storage by a signature of the folder (names, sizes, dates): a restart reuses it in a fraction of a second,
// a new export is baked again (≈ 30 s, the event loop yielding between steps so the other overlays keep running).

/** The webcam the animation was drawn for (After Effects composition, canvas px). */
export const AUTHORED_CAM: [number, number, number, number] = [
  456, 321, 1022, 575,
];

export interface BakedDrawing {
  box: [number, number, number, number];
  page: number;
  at: [number, number];
  eye: {
    box: [number, number, number, number];
    page: number;
    at: [number, number];
  } | null;
}
export interface BakedFrame {
  /** Drawing index per source (-1: nothing drawn there), per-frame grid layer, body lengths (px). */
  f: number;
  b: number;
  u: number;
  len: number;
  win: number;
}
export interface BakeMeta {
  v: number;
  canvas: [number, number];
  cam: [number, number, number, number];
  crop: [number, number, number, number];
  grid: [number, number];
  Lfix: number;
  eyeColor: [number, number, number];
  front: (BakedDrawing | null)[];
  back: (BakedDrawing | null)[];
  clips: Record<string, BakedFrame[]>;
  checks: string[];
  counts: {
    front: number;
    back: number;
    grid: number;
    eyes: number;
    mb: number;
  };
  /** Added here: the cache key, the files' names served to the pages. */
  key: string;
  files: Record<
    string,
    { fmt: string; w: number; h?: number; n?: number; heights?: number[] }
  >;
}

interface BakeModule {
  BAKE_VERSION: number;
  bake(o: {
    man: unknown;
    read: (id: string) => Promise<Rgba>;
    cam: number[];
    tick: () => Promise<void>;
    log: (s: string) => void;
  }): Promise<{
    meta: Omit<BakeMeta, 'key' | 'files'>;
    arrays: Record<
      string,
      {
        fmt: string;
        w: number;
        h?: number;
        n?: number;
        heights?: number[];
        data: Uint8Array;
      }
    >;
  }>;
}
interface FolderModule {
  walk(dir: string): Promise<string[]>;
  scanFolder(
    dir: string,
  ): Promise<{ manifest: { errors?: string[] }; files: Map<string, string> }>;
}

export const ARRAY_NAMES = ['fb', 'fm', 'bb', 'bm', 'ey', 'un'] as const;

const yieldNow = () => new Promise<void>((r) => setImmediate(r));

/** The folder's signature: every PNG's path, size and date, the bake's version, the webcam it was drawn for. */
export async function signature(labDir: string, dir: string) {
  const { walk } = (await import(
    pathToFileURL(join(labDir, 'folder.js')).href
  )) as FolderModule;
  const { BAKE_VERSION } = (await import(
    pathToFileURL(join(labDir, 'bake.js')).href
  )) as BakeModule;
  const h = createHash('sha1').update(
    `${BAKE_VERSION}|${AUTHORED_CAM.join(',')}`,
  );
  const files = (await walk(dir)).sort();
  for (const p of files) {
    const s = await stat(p);
    h.update(`|${relative(dir, p)}:${s.size}:${Math.round(s.mtimeMs)}`);
  }
  return { key: h.digest('hex').slice(0, 16), count: files.length };
}

/**
 * The baked data of the folder: from the cache when the signature matches, else baked now (older bakes removed).
 * `progress` is told each step (Studio shows it).
 */
export async function bakeFolder(o: {
  labDir: string;
  dir: string;
  cacheDir: string;
  progress?: (s: string) => void;
}): Promise<BakeMeta> {
  const { key } = await signature(o.labDir, o.dir);
  const out = join(o.cacheDir, key);
  try {
    return JSON.parse(
      await readFile(join(out, 'meta.json'), 'utf8'),
    ) as BakeMeta;
  } catch {
    /* not baked yet */
  }
  const { scanFolder } = (await import(
    pathToFileURL(join(o.labDir, 'folder.js')).href
  )) as FolderModule;
  const { bake } = (await import(
    pathToFileURL(join(o.labDir, 'bake.js')).href
  )) as BakeModule;
  o.progress?.('Lecture du dossier…');
  const { manifest, files } = await scanFolder(o.dir);
  if (manifest.errors?.length) throw new Error(manifest.errors.join(' '));
  const { meta, arrays } = await bake({
    man: manifest,
    cam: AUTHORED_CAM,
    tick: yieldNow,
    log: (s) => o.progress?.(s),
    read: async (id) => {
      const p = files.get(id);
      const img = p ? decodePng(await readFile(p)) : null;
      if (!img) throw new Error(`PNG illisible : ${p ?? id}`);
      return img;
    },
  });
  o.progress?.('Écriture du cache…');
  const tmp = `${out}.tmp`;
  await rm(tmp, { recursive: true, force: true });
  await mkdir(tmp, { recursive: true });
  const filesMeta: BakeMeta['files'] = {};
  for (const [name, a] of Object.entries(arrays)) {
    // Mostly empty pixels: a light gzip (the page's browser inflates it on the fly).
    await writeFile(join(tmp, `${name}.bin`), gzipSync(a.data, { level: 3 }));
    const { data, ...shape } = a;
    void data;
    filesMeta[name] = shape;
    await yieldNow();
  }
  const full: BakeMeta = { ...meta, key, files: filesMeta };
  await writeFile(join(tmp, 'meta.json'), JSON.stringify(full));
  await rm(out, { recursive: true, force: true });
  await rename(tmp, out);
  // Only the current bake is kept (Studio's own storage: never the artist's folder).
  for (const e of await readdir(o.cacheDir).catch(() => [] as string[]))
    if (e !== key)
      await rm(join(o.cacheDir, e), { recursive: true, force: true });
  return full;
}
