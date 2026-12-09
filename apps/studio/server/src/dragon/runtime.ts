import { buildPreviewKit, type KitRel, type KitStyle } from './kit.js';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isAbsolute, join } from 'node:path';
import { ALERT_FAMILIES, type AlertFamily } from '@raptoru/schemas';
import {
  DEFAULT_FPS,
  NAME,
  writePlaceholders,
  type Manifest,
} from './assets.js';
import {
  ARRAY_NAMES,
  AUTHORED_CAM,
  bakeFolder,
  type BakeMeta,
} from './baked.js';
import { Director, LEAD_MS, type Link } from './director.js';
import {
  buildCutMap,
  layoutOf,
  revealOf,
  type CutMap,
  type DragonPlace,
} from './layout.js';

// Dragon Overlay in Studio (docs/DRAGON_OVERLAY.md § 10) — local only: no Core call, nothing public. Two transparent
// OBS browser sources (1920 × 1080, at 0,0): « avant » (head + tail + the webcam frame, above the webcam) and
// « arrière » (body, below). Studio keeps the settings (runtimeDir/dragon/settings.json), bakes the artist's folder
// once per export (baked.ts), decides the timeline (director.ts) and pushes it to the sources; a reloaded source or a
// restarted Studio gets the whole state again on (re)connection. The dragon turns around the webcam when a chosen
// Twitch alert starts on stream (alerts runtime → onAlert), on the Studio button, or now and then on its own. The pages
// are served on `localhost:<port>`, not `127.0.0.1:<port>`: OBS's browser caps 6 connections per host and the other
// overlays' streams already hold them on 127.0.0.1 (incident of 22/11) — a distinct host gives the dragon its own pool.

/** Inside the body: two colours (soft gradient and colour waves along the body), the line, the waves' speed. */
export interface DragonLook {
  color1: string;
  color2: string;
  /** The line and every light around the drawing (halo, glows). */
  line: string;
  /** Speed of the colour waves (the body's pulse), % (100 = the Lab's C22). */
  speed: number;
  /** `solid`: colour 1 alone; `gradient`: the two colours and their waves. */
  mode: ColorMode;
}
export type ColorMode = 'gradient' | 'solid';
/** A combination of colours: what a preset holds and what a viewer buys (dragon, line, webcam frame). */
export interface DragonPalette {
  color1: string;
  color2: string;
  line: string;
  mode: ColorMode;
  frame1: string;
  frame2: string;
  frameMode: ColorMode;
}
export interface DragonPreset {
  name: string;
  palette: DragonPalette;
}
/** How long the colours take to reach a newly applied combination. */
export const PALETTE_FADE_MS = 2000;
const MAX_PRESETS = 40;
/** The webcam frame (front source): « néon fin diffus », the two colours turning around it. */
export interface WebcamFrame {
  enabled: boolean;
  /** Line thickness, px of the OBS canvas. */
  thickness: number;
  /** Light, % (100 = the Lab's). */
  intensity: number;
  /** Speed of the turning gradient, %. */
  speed: number;
  /** Its own two colours, apart from the dragon's. */
  color1: string;
  color2: string;
  mode: ColorMode;
}
export type { DragonPlace };
export interface DragonAuto {
  /** Alert families that turn the dragon when their alert starts on stream. */
  events: AlertFamily[];
  /** A turn now and then, between minS and maxS seconds apart (never over a turn asked by an event). */
  spontaneous: boolean;
  minS: number;
  maxS: number;
}
export interface DragonSettings {
  enabled: boolean;
  /** The artist's After Effects export folder (read only); null = Studio's placeholders. */
  assetsDir: string | null;
  idle: string;
  /** The animation an event, the button and the spontaneous turns play. */
  animation: string;
  /** Frames per second per animation (default 30, like After Effects). */
  fps: Record<string, number>;
  /** Per animation: the idle frames it may start in place of, the idle frame it hands back to (director.ts Link). */
  links: Record<string, Link>;
  look: DragonLook;
  frame: WebcamFrame;
  place: DragonPlace;
  auto: DragonAuto;
  presets: DragonPreset[];
}

const fresh = (): DragonSettings => ({
  enabled: true,
  assetsDir: null,
  idle: 'idle',
  animation: 'rotation',
  fps: {},
  // The rotation starts on the Idle's pose of frame 0 and its last frame is that pose again: the Idle resumes on 1.
  links: { rotation: { entries: [0], resume: 1 } },
  look: {
    color1: '#7dede3',
    color2: '#db93ff',
    line: '#ffffff',
    speed: 100,
    mode: 'gradient',
  },
  frame: {
    enabled: true,
    thickness: 1.6,
    intensity: 100,
    speed: 100,
    color1: '#7dede3',
    color2: '#db93ff',
    mode: 'gradient',
  },
  // Linked by default (dragon, frame and webcam together); the dissociated fields start on the same rectangle.
  place: {
    x: AUTHORED_CAM[0],
    y: AUTHORED_CAM[1],
    scale: 100,
    linked: true,
    w: AUTHORED_CAM[2],
    h: AUTHORED_CAM[3],
    lock: true,
    dx: 0,
    dy: 0,
    dscale: 100,
  },
  auto: {
    events: [...ALERT_FAMILIES],
    spontaneous: false,
    minS: 300,
    maxS: 900,
  },
  presets: [],
});

const HEX = /^#[0-9a-f]{6}$/i;
const num = (v: unknown, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const int = (v: unknown, min: number, max: number) =>
  Number.isInteger(v) && num(v, min, max);
const round = (v: number, d = 1) => Math.round(v * 10 ** d) / 10 ** d;

/** A patch of one settings section over `base`, field by field (null: an unknown field or a value out of range). */
function cleanSection<T extends object>(
  v: unknown,
  base: T,
  rules: { [K in keyof T]?: (x: unknown) => T[K] | undefined },
): T | null {
  const f = v as Record<string, unknown> | null;
  if (!f || typeof f !== 'object' || Array.isArray(f)) return null;
  const out = { ...base };
  for (const [k, x] of Object.entries(f)) {
    const val = rules[k as keyof T]?.(x);
    if (val === undefined) return null;
    out[k as keyof T] = val;
  }
  return out;
}
const color = (x: unknown) =>
  typeof x === 'string' && HEX.test(x) ? x.toLowerCase() : undefined;
const bool = (x: unknown) => (typeof x === 'boolean' ? x : undefined);
const mode = (x: unknown) =>
  x === 'gradient' || x === 'solid' ? (x as ColorMode) : undefined;
const range =
  (min: number, max: number, d = 1) =>
  (x: unknown) =>
    num(x, min, max) ? round(x as number, d) : undefined;

export const cleanLook = (v: unknown, base: DragonLook) =>
  cleanSection(v, base, {
    color1: color,
    color2: color,
    line: color,
    speed: range(0, 300, 0),
    mode,
  });
export const cleanFrame = (v: unknown, base: WebcamFrame) =>
  cleanSection(v, base, {
    enabled: bool,
    thickness: range(0.5, 6),
    intensity: range(0, 200, 0),
    speed: range(0, 400, 0),
    color1: color,
    color2: color,
    mode,
  });
/** A whole combination (null: a field is missing or invalid). */
export function cleanPalette(v: unknown): DragonPalette | null {
  const p = v as Record<string, unknown> | null;
  if (!p || typeof p !== 'object') return null;
  const out = {
    color1: color(p.color1),
    color2: color(p.color2),
    line: color(p.line),
    mode: mode(p.mode),
    frame1: color(p.frame1),
    frame2: color(p.frame2),
    frameMode: mode(p.frameMode),
  };
  return Object.values(out).every((x) => x !== undefined)
    ? (out as DragonPalette)
    : null;
}
export const paletteOf = (s: {
  look: DragonLook;
  frame: WebcamFrame;
}): DragonPalette => ({
  color1: s.look.color1,
  color2: s.look.color2,
  line: s.look.line,
  mode: s.look.mode,
  frame1: s.frame.color1,
  frame2: s.frame.color2,
  frameMode: s.frame.mode,
});
/** The presets list (null: refused): unique names of 1 to 40 characters. */
export function cleanPresets(v: unknown): DragonPreset[] | null {
  if (!Array.isArray(v) || v.length > MAX_PRESETS) return null;
  const out: DragonPreset[] = [];
  for (const x of v as { name?: unknown; palette?: unknown }[]) {
    const name = typeof x?.name === 'string' ? x.name.trim() : '';
    const palette = cleanPalette(x?.palette);
    if (!name || name.length > 40 || !palette) return null;
    if (out.some((p) => p.name.toLowerCase() === name.toLowerCase()))
      return null;
    out.push({ name, palette });
  }
  return out;
}
export const cleanPlace = (v: unknown, base: DragonPlace) =>
  cleanSection(v, base, {
    x: range(-4000, 4000),
    y: range(-4000, 4000),
    scale: range(10, 400),
    linked: bool,
    w: range(40, 7680),
    h: range(40, 4320),
    lock: bool,
    dx: range(-4000, 4000),
    dy: range(-4000, 4000),
    dscale: range(10, 400),
  });
export function cleanAuto(v: unknown, base: DragonAuto) {
  const out = cleanSection(v, base, {
    events: (x) =>
      Array.isArray(x) &&
      x.every((e) => ALERT_FAMILIES.includes(e as AlertFamily))
        ? ([...new Set(x)] as AlertFamily[])
        : undefined,
    spontaneous: bool,
    minS: (x) => (int(x, 10, 86_400) ? (x as number) : undefined),
    maxS: (x) => (int(x, 10, 86_400) ? (x as number) : undefined),
  });
  return out && out.minS <= out.maxS ? out : null;
}

/** One animation's links (null: refused). Frame numbers are the files' (_0000 = 0). */
function cleanLink(v: unknown): Link | null {
  const l = v as Record<string, unknown> | null;
  if (!l || typeof l !== 'object' || !Array.isArray(l.entries)) return null;
  const entries = [...new Set(l.entries)];
  if (!entries.length || entries.length > 64) return null;
  if (!entries.every((f) => int(f, 0, 9999)) || !int(l.resume, 0, 9999))
    return null;
  return {
    entries: (entries as number[]).sort((a, b) => a - b),
    resume: l.resume as number,
  };
}

/** The saved settings over the defaults, section by section (a damaged section falls back, never the whole file). */
function mergeSettings(raw: unknown): DragonSettings {
  const s = fresh();
  if (!raw || typeof raw !== 'object') return s;
  const r = raw as Record<string, unknown>;
  if (typeof r.enabled === 'boolean') s.enabled = r.enabled;
  if (
    r.assetsDir === null ||
    (typeof r.assetsDir === 'string' && isAbsolute(r.assetsDir))
  )
    s.assetsDir = r.assetsDir;
  for (const k of ['idle', 'animation'] as const) {
    const v = r[k];
    if (typeof v === 'string' && NAME.test(v)) s[k] = v;
  }
  if (r.fps && typeof r.fps === 'object')
    for (const [k, v] of Object.entries(r.fps))
      if (NAME.test(k) && int(v, 1, 60)) s.fps[k] = v as number;
  if (r.links && typeof r.links === 'object')
    for (const [k, v] of Object.entries(r.links)) {
      const l = cleanLink(v);
      if (NAME.test(k) && l) s.links[k] = l;
    }
  s.look = cleanLook(r.look, s.look) ?? s.look;
  // Settings saved before the frame had its own colours: it keeps the dragon's.
  s.frame =
    cleanFrame(r.frame, {
      ...s.frame,
      color1: s.look.color1,
      color2: s.look.color2,
    }) ?? s.frame;
  s.presets = cleanPresets(r.presets) ?? [];
  s.place = cleanPlace(r.place, s.place) ?? s.place;
  s.auto = cleanAuto(r.auto, s.auto) ?? s.auto;
  return s;
}

export interface DragonRuntimeDeps {
  /** Studio's own origin (http://127.0.0.1:<port>). */
  origin: string;
  /** Studio storage for this module (settings, source token, bake cache, placeholders). */
  dir: string;
  /** The OBS page files (apps/studio/server/dragon-player). */
  playerDir: string;
  /** The shared reading / bake code (apps/studio/server/dragon-lab: folder.js, bake.js, prep.js). */
  labDir: string;
  /**
   * The viewers' paid colours (Core module `dragon`): Studio takes the accepted requests of this channel from the
   * profile's Core and applies them. Absent: no Core on this profile.
   */
  purchases?: {
    core: <T>(path: string, body?: unknown) => Promise<T>;
    channelId: string;
  };
}
/** How often Studio asks the Core for an accepted request (a viewer waits at most this long, plus the fade). */
const PURCHASE_POLL_MS = 2500;
const PLAYER = 'studio-dragon';
/** Base64 characters per part of the preview kit (a multiple of 4; the Core accepts 40 000). */
const KIT_PART_CHARS = 40_000;

type Layer = 'front' | 'back' | 'preview';
const PLAYER_FILES: Record<string, string> = {
  'player.html': 'text/html; charset=utf-8',
  'player.js': 'text/javascript; charset=utf-8',
  'model.js': 'text/javascript; charset=utf-8',
  'render.js': 'text/javascript; charset=utf-8',
};
const MAX_BODY = 64 * 1024;
/** Priority of a turn asked by an event or the button: before any spontaneous one. */
const EVENT_PRIORITY = 5;

export type BakeState =
  | { state: 'baking'; step: string }
  | { state: 'ready' }
  | { state: 'error'; error: string };

export class DragonRuntime {
  private readonly clients = new Map<ServerResponse, Layer>();
  meta: BakeMeta | null = null;
  manifest: Manifest | null = null;
  bake: BakeState = { state: 'baking', step: 'Démarrage…' };
  private loading: Promise<void> = Promise.resolve();
  private saving: Promise<void> = Promise.resolve();
  private autoTimer: ReturnType<typeof setTimeout> | null = null;
  nextAutoAt: number | null = null;
  readonly director = new Director(() => this.broadcast());

  private constructor(
    private readonly d: DragonRuntimeDeps,
    private readonly token: string,
    public settings: DragonSettings,
  ) {}

  static async create(d: DragonRuntimeDeps) {
    await mkdir(d.dir, { recursive: true });
    const tokenFile = join(d.dir, 'source-token');
    let token = '';
    try {
      token = (await readFile(tokenFile, 'utf8')).trim();
    } catch {
      /* first run */
    }
    if (!/^[a-f0-9]{32}$/.test(token)) {
      token = randomBytes(16).toString('hex');
      await writeFile(tokenFile, token);
    }
    let raw: unknown = null;
    try {
      raw = JSON.parse(await readFile(join(d.dir, 'settings.json'), 'utf8'));
    } catch {
      /* first run: defaults */
    }
    const r = new DragonRuntime(d, token, mergeSettings(raw));
    r.director.idle = r.settings.idle;
    void r.reload();
    r.armAuto();
    if (d.purchases)
      r.purchaseTimer = setInterval(
        () => void r.takePurchases(),
        PURCHASE_POLL_MS,
      );
    return r;
  }

  /** The page host: same server, its own browser connection pool (see the header). */
  get pageOrigin() {
    return this.d.origin.replace('://127.0.0.1:', '://localhost:');
  }

  urls() {
    const u = (layer: Layer) =>
      `${this.pageOrigin}/dragon/player.html?layer=${layer}#${this.token}`;
    return { front: u('front'), back: u('back'), preview: u('preview') };
  }

  private get placeholdersDir() {
    return join(this.d.dir, 'placeholders');
  }

  /** Where the pages draw the dragon and mask its body: the real webcam's rectangle (layout.ts). */
  layout() {
    return layoutOf(this.settings.place, this.meta?.cam ?? AUTHORED_CAM);
  }

  /** The webcam's rectangle in OBS for the current placement (where Antoni puts his webcam source). */
  webcamRect() {
    const [x, y, w, h] = this.layout().cam;
    return { x, y, w: round(w), h: round(h) };
  }

  /** Per bake: where each body drawing continues behind the webcam (its cut ends), for the placement warning. */
  private cuts: { key: string; map: CutMap } | null = null;
  private async loadCuts(meta: BakeMeta) {
    try {
      const map = await buildCutMap(meta, join(this.d.dir, 'bake', meta.key));
      if (this.meta?.key === meta.key) this.cuts = { key: meta.key, map };
    } catch (e) {
      console.error('[dragon] cut map failed', (e as Error).message);
    }
  }
  /** The cut ends the current placement shows (null: linked, or the bake not read yet). */
  reveal() {
    const m = this.meta;
    if (this.settings.place.linked || !m || this.cuts?.key !== m.key)
      return null;
    return revealOf(m, this.cuts.map, this.layout());
  }

  /** Bakes the folder again if it changed (« Recharger ») and hands the result to the pages. */
  reload() {
    this.loading = this.loading.then(async () => {
      this.bake = { state: 'baking', step: 'Lecture du dossier…' };
      try {
        let dir = this.settings.assetsDir;
        if (!dir) {
          dir = this.placeholdersDir;
          if (
            !(await stat(join(dir, 'tete-dragon_0000.png')).catch(() => null))
          )
            await writePlaceholders(dir, AUTHORED_CAM);
        }
        this.meta = await bakeFolder({
          labDir: this.d.labDir,
          dir,
          cacheDir: join(this.d.dir, 'bake'),
          progress: (step) => (this.bake = { state: 'baking', step }),
        });
        this.manifest = this.toManifest(this.meta);
        if (this.cuts?.key !== this.meta.key) await this.loadCuts(this.meta);
        this.bake = { state: 'ready' };
      } catch (e) {
        this.meta = null;
        this.manifest = null;
        this.bake = { state: 'error', error: (e as Error).message };
        console.error('[dragon] bake failed', (e as Error).message);
      }
      this.director.reset(
        this.manifest,
        this.settings.idle,
        this.settings.links,
      );
      this.broadcast();
    });
    return this.loading;
  }

  private toManifest(meta: BakeMeta): Manifest {
    const animations: Manifest['animations'] = {};
    for (const [name, list] of Object.entries(meta.clips)) {
      const fps = this.settings.fps[name] ?? DEFAULT_FPS;
      animations[name] = {
        frames: list.length,
        fps,
        durationMs: Math.round((list.length * 1000) / fps),
      };
    }
    return { version: meta.key, animations, warnings: meta.checks };
  }

  private save() {
    const file = join(this.d.dir, 'settings.json');
    const data = JSON.stringify(this.settings, null, 1);
    this.saving = this.saving
      .then(async () => {
        await writeFile(`${file}.tmp`, data);
        await rename(`${file}.tmp`, file);
      })
      .catch((e: Error) => console.error('[dragon] save failed', e.message));
    return this.saving;
  }

  /** What every OBS page needs to draw the same frame at the same time. */
  pageState() {
    const s = this.settings;
    return {
      enabled: s.enabled,
      bake: this.meta ? { key: this.meta.key } : null,
      idle: s.idle,
      idleEpoch: this.director.idleEpoch,
      timeline: this.director.timeline.map(
        ({ name, startAt, endAt, resumeEpoch }) => ({
          name,
          startAt,
          endAt,
          resumeEpoch,
        }),
      ),
      fps: Object.fromEntries(
        Object.entries(this.manifest?.animations ?? {}).map(([n, a]) => [
          n,
          a.fps,
        ]),
      ),
      look: s.look,
      frame: s.frame,
      fade: this.fade,
      place: s.place,
      // The dragon's transform and the real webcam (the pages' placement() reads `place` only when this is absent).
      layout: this.layout(),
      now: Date.now(),
    };
  }

  private kit: { key: string; data: Buffer } | null = null;
  /**
   * The extension's preview kit (kit.ts): the Idle's first frame of the current bake, with the frame and pulse settings
   * and a dissociated placement (optional fields), built again when one of them changes.
   */
  async previewKit() {
    if (!this.meta) return null;
    const { frame, look, place } = this.settings;
    const style: KitStyle = {
      thickness: frame.thickness,
      intensity: frame.intensity,
      frameSpeed: frame.speed,
      speed: look.speed,
    };
    const kc = place.w / AUTHORED_CAM[2];
    const rel: KitRel | undefined = place.linked
      ? undefined
      : {
          dx: round(place.dx / kc, 2),
          dy: round(place.dy / kc, 2),
          k: round(place.dscale / 100 / kc, 4),
          ratio: round(place.h / place.w, 4),
        };
    const extra = rel ? { style, rel } : { style };
    const key = `${this.meta.key}-${this.settings.idle}-${JSON.stringify(extra)}`;
    if (this.kit?.key !== key) {
      const data = await buildPreviewKit(
        this.meta,
        join(this.d.dir, 'bake', this.meta.key),
        this.settings.idle,
        extra,
      );
      if (!data) return null;
      this.kit = { key, data };
    }
    return this.kit;
  }

  /** The combination the colours leave, and when: the pages fade from it to the settings' colours. */
  private fade: { from: DragonPalette; at: number; ms: number } | null = null;

  /**
   * Applies a whole combination (a preset, a viewer's purchase): the colours glide to it in about two seconds, without
   * touching what plays.
   */
  /** The OBS source (the drawing layer) is connected: a colour change would be seen. */
  get sourceConnected() {
    return [...this.clients.values()].includes('front');
  }

  async applyPalette(p: DragonPalette) {
    const s = this.settings;
    // ponytail: a combination applied during a fade starts from the previous target, not from the colour shown at that
    // instant (a small jump, only within 2 s of the previous one); interpolate here if it ever shows.
    this.fade = { from: paletteOf(s), at: Date.now(), ms: PALETTE_FADE_MS };
    this.settings = {
      ...s,
      look: {
        ...s.look,
        color1: p.color1,
        color2: p.color2,
        line: p.line,
        mode: p.mode,
      },
      frame: {
        ...s.frame,
        color1: p.frame1,
        color2: p.frame2,
        mode: p.frameMode,
      },
    };
    await this.save();
    this.broadcast();
  }

  private broadcast() {
    const out = `event: state\ndata: ${JSON.stringify(this.pageState())}\n\n`;
    for (const c of this.clients.keys()) c.write(out);
  }

  /**
   * A turn around the webcam. Never piled up: at most ONE event turn waits (a burst of follows gives one more turn,
   * not ten) and it takes the place of a spontaneous turn not started yet; a spontaneous turn only starts when nothing
   * plays or waits.
   */
  rotate(by: string, priority: number) {
    if (!this.settings.enabled) return { error: 'disabled' as const };
    const name = this.settings.animation;
    if (!this.manifest?.animations[name] || name === this.settings.idle)
      return { error: 'unknown_animation' as const };
    const tl = this.director.timeline;
    if (priority === 0) {
      if (tl.length) return { skipped: true as const };
    } else {
      // Not started yet (past the director's commit horizon): one event turn at most; a spontaneous one gives way.
      const waiting = tl.filter((e) => e.startAt > Date.now() + LEAD_MS);
      if (waiting.some((e) => e.priority > 0))
        return { skipped: true as const };
      if (waiting.length) this.director.finishCurrent();
    }
    return this.director.play(name, priority, by);
  }

  /** An alert started on stream (alerts runtime): a turn when its family is chosen. */
  onAlert(family: string) {
    if (this.settings.auto.events.includes(family as AlertFamily))
      this.rotate(`twitch:${family}`, EVENT_PRIORITY);
  }

  /** The next spontaneous turn, at a random time between the two delays (re-armed by any change of its settings). */
  private armAuto() {
    if (this.autoTimer) clearTimeout(this.autoTimer);
    this.autoTimer = null;
    this.nextAutoAt = null;
    const a = this.settings.auto;
    if (!this.settings.enabled || !a.spontaneous) return;
    const wait = (a.minS + Math.random() * (a.maxS - a.minS)) * 1000;
    this.nextAutoAt = Date.now() + wait;
    this.autoTimer = setTimeout(() => {
      this.autoTimer = null;
      this.rotate('spontane', 0);
      this.armAuto();
    }, wait);
    this.autoTimer.unref?.();
  }

  private purchaseTimer: NodeJS.Timeout | null = null;
  private taking = false;
  /** The last viewer's combination applied (shown in Studio). */
  lastPurchase: { by: string; at: number } | null = null;

  /**
   * Takes the next accepted request and applies it. Only while the dragon is on and its OBS source connected: a request
   * nobody could see is left to the Core, which refunds it after two minutes. Applying the same colours twice changes
   * nothing, so a report lost on the way is simply taken again.
   */
  async takePurchases() {
    const p = this.d.purchases;
    if (!p || this.taking || !this.settings.enabled) return;
    if (!this.sourceConnected) return;
    this.taking = true;
    const base = `/v1/lab/modules/${p.channelId}/dragon`;
    try {
      // The preview first, on its own: a refusal there never holds a paid request back.
      await this.syncKit(base).catch(() => {});
      const { items } = await p.core<{
        items: {
          activity_id: string;
          result?: { palette?: unknown; by?: unknown };
        }[];
      }>(`${base}/claim`, { player: PLAYER, limit: 1 });
      for (const it of items) {
        const palette = cleanPalette(it.result?.palette);
        if (palette) {
          await this.applyPalette(palette);
          this.lastPurchase = {
            by: typeof it.result?.by === 'string' ? it.result.by : '',
            at: Date.now(),
          };
        }
        await p.core(`${base}/report`, {
          activity_id: it.activity_id,
          status: palette ? 'done' : 'failed',
          player: PLAYER,
        });
      }
    } catch {
      /* Core unreachable or the module not there yet: the next tick tries again */
    } finally {
      this.taking = false;
    }
  }

  /** The kit version the Core is known to hold (sent or found there). */
  private kitSent: string | null = null;

  /** Sends the extension's preview kit to the Core when it changed: bake, Idle, frame or placement (in parts: a request body is small). */
  private async syncKit(base: string) {
    const p = this.d.purchases!;
    const kit = await this.previewKit();
    if (!kit) return;
    const version = createHash('sha256')
      .update(kit.data)
      .digest('hex')
      .slice(0, 16);
    if (this.kitSent === version) return;
    const held = await p.core<{ state?: { kit_version?: string | null } }>(
      `${base}/viewer-state`,
    );
    if (held.state?.kit_version !== version) {
      const b64 = kit.data.toString('base64');
      const total = Math.ceil(b64.length / KIT_PART_CHARS);
      for (let index = 0; index < total; index++)
        await p.core(`${base}/admin/kit`, {
          actor: { id: 'studio', role: 'broadcaster', via: 'studio' },
          input: {
            version,
            index,
            total,
            data: b64.slice(
              index * KIT_PART_CHARS,
              (index + 1) * KIT_PART_CHARS,
            ),
          },
        });
    }
    this.kitSent = version;
  }

  stop() {
    if (this.purchaseTimer) clearInterval(this.purchaseTimer);
    this.purchaseTimer = null;
    this.director.stop();
    if (this.autoTimer) clearTimeout(this.autoTimer);
    this.autoTimer = null;
    for (const c of this.clients.keys()) c.end();
    this.clients.clear();
  }

  async handle(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
  ): Promise<boolean> {
    const isApi = url.pathname.startsWith('/api/dragon/');
    const isPage = url.pathname.startsWith('/dragon/');
    if (!isApi && !isPage) return false;
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
      });
      res.end(JSON.stringify(body));
    };
    const studio = new URL(this.d.origin);
    const pages = new URL(this.pageOrigin);
    if (isPage) {
      // The OBS pages: either host (an older URL on 127.0.0.1 keeps working), never another site's.
      if (req.headers.host !== studio.host && req.headers.host !== pages.host) {
        reply(403, { error: 'forbidden_origin' });
        return true;
      }
      await this.page(req, res, url, reply);
      return true;
    }
    if (
      req.headers.host !== studio.host ||
      (req.headers.origin && req.headers.origin !== this.d.origin)
    )
      reply(403, { error: 'forbidden_origin' });
    else if (req.headers['x-raptoru-studio'] !== '1')
      reply(403, { error: 'forbidden' });
    else await this.api(req, url, reply);
    return true;
  }

  /** Studio's « Dragon » screen. */
  private async api(
    req: IncomingMessage,
    url: URL,
    reply: (s: number, b: unknown) => void,
  ) {
    const p = url.pathname.slice('/api/dragon'.length);
    if (req.method === 'GET' && p === '/state') return reply(200, this.state());
    if (req.method !== 'POST') return reply(404, { error: 'not_found' });
    let raw = '';
    for await (const chunk of req) {
      raw += String(chunk);
      if (raw.length > MAX_BODY) return reply(413, { error: 'body_too_large' });
    }
    let b: Record<string, unknown>;
    try {
      b = JSON.parse(raw || '{}') as Record<string, unknown>;
    } catch {
      return reply(400, { error: 'invalid_json' });
    }
    const s = this.settings;
    if (p === '/settings') {
      const next: DragonSettings = {
        ...s,
        fps: { ...s.fps },
        links: { ...s.links },
      };
      let rebake = false;
      if ('enabled' in b) {
        if (typeof b.enabled !== 'boolean')
          return reply(400, { error: 'invalid_enabled' });
        next.enabled = b.enabled;
      }
      for (const k of ['idle', 'animation'] as const)
        if (k in b) {
          const v = b[k];
          if (typeof v !== 'string' || !NAME.test(v))
            return reply(400, { error: `invalid_${k}` });
          next[k] = v;
        }
      if ('assetsDir' in b) {
        const v = typeof b.assetsDir === 'string' ? b.assetsDir.trim() : null;
        if (v !== null && (!isAbsolute(v) || v.length > 260))
          return reply(400, { error: 'invalid_assets_dir' });
        next.assetsDir = v || null;
        rebake = true;
      }
      if ('fps' in b) {
        const f = b.fps as Record<string, unknown>;
        if (!f || typeof f !== 'object')
          return reply(400, { error: 'invalid_fps' });
        for (const [k, v] of Object.entries(f)) {
          if (!NAME.test(k) || !int(v, 1, 60))
            return reply(400, { error: 'invalid_fps' });
          next.fps[k] = v as number;
        }
      }
      if ('links' in b) {
        const all = b.links as Record<string, unknown>;
        if (!all || typeof all !== 'object')
          return reply(400, { error: 'invalid_links' });
        for (const [k, v] of Object.entries(all)) {
          const l = cleanLink(v);
          if (!NAME.test(k) || !l)
            return reply(400, { error: 'invalid_links' });
          next.links[k] = l;
        }
      }
      if ('look' in b) {
        const v = cleanLook(b.look, s.look);
        if (!v) return reply(400, { error: 'invalid_look' });
        next.look = v;
      }
      if ('frame' in b) {
        const v = cleanFrame(b.frame, s.frame);
        if (!v) return reply(400, { error: 'invalid_frame' });
        next.frame = v;
      }
      if ('place' in b) {
        const v = cleanPlace(b.place, s.place);
        if (!v) return reply(400, { error: 'invalid_place' });
        next.place = v;
      }
      if ('auto' in b) {
        const v = cleanAuto(b.auto, s.auto);
        if (!v) return reply(400, { error: 'invalid_auto' });
        next.auto = v;
      }
      if ('presets' in b) {
        const v = cleanPresets(b.presets);
        if (!v) return reply(400, { error: 'invalid_presets' });
        next.presets = v;
      }
      this.settings = next;
      if (!next.enabled) this.director.stopAnimations();
      if (next.enabled !== s.enabled || next.auto !== s.auto) this.armAuto();
      await this.save();
      if (rebake) await this.reload();
      else {
        if (this.meta) this.manifest = this.toManifest(this.meta);
        this.director.reset(this.manifest, next.idle, next.links);
        this.broadcast();
      }
      return reply(200, this.state());
    }
    if (p === '/palette') {
      const v = cleanPalette(b.palette);
      if (!v) return reply(400, { error: 'invalid_palette' });
      await this.applyPalette(v);
      return reply(200, this.state());
    }
    if (p === '/reload') {
      await this.reload();
      return reply(200, this.state());
    }
    if (p === '/rotate') {
      const out = this.rotate('studio', EVENT_PRIORITY);
      if ('error' in out) return reply(409, out);
      return reply(200, { ...out, state: this.state() });
    }
    if (p === '/stop') {
      if (b.what === 'finish') this.director.finishCurrent();
      if (b.what === 'animations') this.director.stopAnimations();
      return reply(200, this.state());
    }
    reply(404, { error: 'not_found' });
  }

  /** Studio's view: settings, the bake, what plays, what waits, the connected sources, the webcam's place in OBS. */
  state() {
    const count = (l: Layer) =>
      [...this.clients.values()].filter((x) => x === l).length;
    const m = this.meta;
    return {
      urls: this.urls(),
      settings: this.settings,
      bake: {
        ...this.bake,
        key: m?.key ?? null,
        counts: m?.counts ?? null,
        checks: m?.checks ?? [],
        animations: Object.entries(this.manifest?.animations ?? {}).map(
          ([name, a]) => ({ name, ...a }),
        ),
      },
      assets: {
        dir: this.settings.assetsDir ?? this.placeholdersDir,
        placeholders: !this.settings.assetsDir,
      },
      status: {
        now: Date.now(),
        timeline: this.director.timeline,
        nextAutoAt: this.nextAutoAt,
      },
      webcam: this.webcamRect(),
      reveal: this.reveal(),
      sources: { front: count('front'), back: count('back') },
      viewers: { connected: !!this.d.purchases, last: this.lastPurchase },
    };
  }

  private async page(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    reply: (s: number, b: unknown) => void,
  ) {
    const name = url.pathname.slice('/dragon/'.length);
    if (req.method !== 'GET')
      return reply(405, { error: 'method_not_allowed' });
    if (name in PLAYER_FILES) {
      let data: Buffer;
      try {
        data = await readFile(join(this.d.playerDir, name));
      } catch {
        return reply(404, { error: 'not_found' });
      }
      res.writeHead(200, {
        'content-type': PLAYER_FILES[name]!,
        'cache-control': 'no-store',
        'content-security-policy':
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self' http://127.0.0.1:*",
      });
      return res.end(data);
    }
    if (url.searchParams.get('t') !== this.token)
      return reply(403, { error: 'forbidden' });
    if (name === 'events') {
      const l = url.searchParams.get('layer');
      const layer: Layer = l === 'front' || l === 'back' ? l : 'preview';
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
      });
      res.write(
        `retry: 2000\nevent: state\ndata: ${JSON.stringify(this.pageState())}\n\n`,
      );
      this.clients.set(res, layer);
      res.on('close', () => this.clients.delete(res));
      return;
    }
    // The baked data of the current export only (its key is in the page state).
    const bin = /^bake\/([a-f0-9]{16})\/(meta\.json|([a-z]{2})\.bin)$/.exec(
      name,
    );
    if (
      bin &&
      bin[1] === this.meta?.key &&
      (!bin[3] || (ARRAY_NAMES as readonly string[]).includes(bin[3]))
    ) {
      const file = join(this.d.dir, 'bake', bin[1]!, bin[2]!);
      const ok = await stat(file).catch(() => null);
      if (!ok) return reply(404, { error: 'not_found' });
      res.writeHead(200, {
        'content-type': bin[3]
          ? 'application/octet-stream'
          : 'application/json',
        ...(bin[3] ? { 'content-encoding': 'gzip' } : {}),
        'content-length': ok.size,
        'cache-control': 'no-store',
      });
      createReadStream(file).pipe(res);
      return;
    }
    reply(404, { error: 'not_found' });
  }
}
