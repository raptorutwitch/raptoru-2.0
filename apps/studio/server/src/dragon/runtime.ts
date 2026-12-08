import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isAbsolute, join } from 'node:path';
import {
  NAME,
  PLACEHOLDER_CAM,
  scanAssets,
  writePlaceholders,
  type Manifest,
} from './assets.js';
import {
  cleanPatch,
  Director,
  EXTERNAL_ORIGINS,
  FACTORY,
  type Appearance,
  type Link,
  type Origin,
  type Trigger,
} from './director.js';

// Dragon Overlay in Studio (docs/DRAGON_OVERLAY.md) — local only: no Core, no Twitch, nothing public. Two transparent
// OBS browser sources (1920 × 1080, at 0,0): « avant » (head + tail, above the webcam) and « arrière » (body, below).
// Studio keeps the settings (runtimeDir/dragon/settings.json), reads the artist's folder into a manifest, decides the
// timeline (director.ts) and pushes it to the sources; a reloaded source or a restarted Studio gets the whole state
// again on (re)connection. The pages are served on `localhost:<port>`, not `127.0.0.1:<port>`: OBS's browser caps
// 6 connections per host and the other overlays' streams already hold them on 127.0.0.1 (incident of 22/11) — a
// distinct host gives the dragon its own pool, so it neither starves them nor waits behind them.

export interface DragonSettings {
  enabled: boolean;
  /** The artist's folder; null = Studio's placeholders. */
  assetsDir: string | null;
  idle: string;
  /** Frames per second per animation (default 24). */
  fps: Record<string, number>;
  appearance: Appearance;
  /** « Rétablir » goes back to these (« Enregistrer comme défaut » sets them). */
  defaults: Appearance;
  transitionMs: number;
  triggers: Trigger[];
  /** Where Studio's preview draws a stand-in webcam (canvas pixels): the real webcam's place in OBS. */
  previewCam: { x: number; y: number; w: number; h: number };
  /** Per animation: the idle frames it may start in place of, the idle frame it hands back to (director.ts Link). */
  links: Record<string, Link>;
  /** The future neon webcam frame (an After Effects export, drawn by the FRONT source; docs/DRAGON_OVERLAY.md § 7.6). */
  webcamFrame: WebcamFrame;
}

/** The webcam frame's own controls: on/off apart from the dragon, its colour (the dragon's or its own), light. */
export interface WebcamFrame {
  enabled: boolean;
  /** Follows the dragon's colour (viewer colours and rainbow included); else `color`. */
  colorSync: boolean;
  color: string;
  /** Light of the neon, % (100 = as drawn). */
  intensity: number;
  /** Opacity of the frame alone, % (independent of the dragon's). */
  opacity: number;
  /** Halo around the neon, % (0 = none). */
  halo: number;
}

const FRAME: WebcamFrame = {
  enabled: false,
  colorSync: true,
  color: '#7dede3',
  intensity: 100,
  opacity: 100,
  halo: 40,
};

/** A patch of the webcam frame's controls over `base` (null: refused). */
export function cleanFrame(v: unknown, base: WebcamFrame): WebcamFrame | null {
  const f = v as Record<string, unknown> | null;
  if (!f || typeof f !== 'object' || Array.isArray(f)) return null;
  const out = { ...base };
  for (const [k, x] of Object.entries(f)) {
    if (k === 'enabled' || k === 'colorSync') {
      if (typeof x !== 'boolean') return null;
      out[k] = x;
    } else if (k === 'color') {
      if (typeof x !== 'string' || !/^#[0-9a-f]{6}$/i.test(x)) return null;
      out.color = x.toLowerCase();
    } else if (k === 'intensity' || k === 'halo') {
      if (!int(x, 0, 200)) return null;
      out[k] = x as number;
    } else if (k === 'opacity') {
      if (!int(x, 0, 100)) return null;
      out.opacity = x as number;
    } else return null;
  }
  return out;
}

const SEED_TRIGGERS: Trigger[] = [
  {
    id: 'couleur-viewer',
    label: 'Couleur choisie par un viewer',
    kind: 'effect',
    effect: { patch: {}, durationS: 60, viewerColor: true },
    priority: 0,
    cooldownS: 30,
    enabled: false,
    origins: [],
  },
  {
    id: 'arc-en-ciel',
    label: 'Mode arc-en-ciel',
    kind: 'effect',
    effect: { patch: { rainbow: true }, durationS: 30, viewerColor: false },
    priority: 0,
    cooldownS: 120,
    enabled: false,
    origins: [],
  },
];

const fresh = (): DragonSettings => ({
  enabled: true,
  assetsDir: null,
  idle: 'idle',
  fps: {},
  appearance: { ...FACTORY },
  defaults: { ...FACTORY },
  transitionMs: 600,
  triggers: SEED_TRIGGERS.map((t) => ({ ...t })),
  previewCam: { ...PLACEHOLDER_CAM },
  links: {},
  webcamFrame: { ...FRAME },
});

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

/** A rectangle inside a 4K canvas at most. */
function cleanCam(v: unknown): DragonSettings['previewCam'] | null {
  const c = v as Record<string, unknown> | null;
  if (!c || typeof c !== 'object') return null;
  const ok =
    int(c.x, -4000, 4000) &&
    int(c.y, -4000, 4000) &&
    int(c.w, 1, 4000) &&
    int(c.h, 1, 4000);
  return ok
    ? { x: c.x as number, y: c.y as number, w: c.w as number, h: c.h as number }
    : null;
}

const ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const int = (v: unknown, min: number, max: number) =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const label = (v: unknown) =>
  typeof v === 'string'
    ? Array.from(v)
        .filter((c) => c >= ' ' && c !== '<' && c !== '>')
        .join('')
        .trim()
        .slice(0, 60)
    : '';

/** One trigger from Studio, checked (null: refused). */
export function cleanTrigger(x: unknown): Trigger | null {
  if (!x || typeof x !== 'object') return null;
  const t = x as Record<string, unknown>;
  if (typeof t.id !== 'string' || !ID.test(t.id)) return null;
  if (!label(t.label)) return null;
  if (!int(t.priority, 0, 10) || !int(t.cooldownS, 0, 86_400)) return null;
  if (typeof t.enabled !== 'boolean') return null;
  const origins = Array.isArray(t.origins) ? t.origins : [];
  if (!origins.every((o) => EXTERNAL_ORIGINS.includes(o as Origin)))
    return null;
  const base = {
    id: t.id,
    label: label(t.label),
    priority: t.priority as number,
    cooldownS: t.cooldownS as number,
    enabled: t.enabled,
    origins: [...new Set(origins)] as Origin[],
  };
  if (t.kind === 'animation') {
    if (typeof t.animation !== 'string' || !NAME.test(t.animation)) return null;
    return { ...base, kind: 'animation', animation: t.animation };
  }
  if (t.kind === 'effect') {
    const e = t.effect as Record<string, unknown> | undefined;
    const patch = cleanPatch(e?.patch ?? {});
    if (!e || !patch || !int(e.durationS, 1, 3600)) return null;
    if (typeof e.viewerColor !== 'boolean') return null;
    if (!e.viewerColor && !Object.keys(patch).length) return null;
    return {
      ...base,
      kind: 'effect',
      effect: {
        patch,
        durationS: e.durationS as number,
        viewerColor: e.viewerColor,
      },
    };
  }
  return null;
}

/** The saved settings over the defaults, field by field (a damaged field falls back, never the whole file). */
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
  if (typeof r.idle === 'string' && NAME.test(r.idle)) s.idle = r.idle;
  if (r.fps && typeof r.fps === 'object')
    for (const [k, v] of Object.entries(r.fps))
      if (NAME.test(k) && int(v, 1, 60)) s.fps[k] = v as number;
  for (const k of ['appearance', 'defaults'] as const) {
    const p = cleanPatch(r[k]);
    if (p) s[k] = { ...FACTORY, ...p };
  }
  if (int(r.transitionMs, 0, 5000)) s.transitionMs = r.transitionMs as number;
  s.previewCam = cleanCam(r.previewCam) ?? s.previewCam;
  if (r.links && typeof r.links === 'object')
    for (const [k, v] of Object.entries(r.links)) {
      const l = cleanLink(v);
      if (NAME.test(k) && l) s.links[k] = l;
    }
  s.webcamFrame = cleanFrame(r.webcamFrame, s.webcamFrame) ?? s.webcamFrame;
  if (Array.isArray(r.triggers))
    s.triggers = r.triggers
      .map(cleanTrigger)
      .filter((t): t is Trigger => t !== null);
  return s;
}

export interface DragonRuntimeDeps {
  /** Studio's own origin (http://127.0.0.1:<port>). */
  origin: string;
  /** Studio storage for this module (settings, source token, image cache, placeholders). */
  dir: string;
  /** The OBS page files (apps/studio/server/dragon-player). */
  playerDir: string;
}

type Layer = 'front' | 'back' | 'preview';
const PLAYER_FILES: Record<string, string> = {
  'player.html': 'text/html; charset=utf-8',
  'player.js': 'text/javascript; charset=utf-8',
  'model.js': 'text/javascript; charset=utf-8',
};
const MAX_BODY = 64 * 1024;

export class DragonRuntime {
  private readonly clients = new Map<ServerResponse, Layer>();
  manifest: Manifest | null = null;
  private loading: Promise<void> = Promise.resolve();
  private scanning = 0;
  private saving: Promise<void> = Promise.resolve();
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

  /** Reads the folder again (« Recharger les assets ») and hands the new manifest to the pages. */
  reload() {
    this.loading = this.loading.then(async () => {
      this.scanning++;
      try {
        let dir = this.settings.assetsDir;
        if (!dir) {
          dir = this.placeholdersDir;
          if (!(await stat(join(dir, 'idle')).catch(() => null)))
            await writePlaceholders(dir);
        }
        this.manifest = await scanAssets(
          dir,
          join(this.d.dir, 'cache'),
          this.settings.fps,
          this.settings.idle,
        );
      } catch (e) {
        this.manifest = null;
        console.error('[dragon] scan failed', (e as Error).message);
      } finally {
        this.scanning--;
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
    return {
      enabled: this.settings.enabled,
      manifest: this.manifest?.version ?? null,
      idle: this.settings.idle,
      idleEpoch: this.director.idleEpoch,
      timeline: this.director.timeline.map(
        ({ name, startAt, endAt, resumeEpoch }) => ({
          name,
          startAt,
          endAt,
          resumeEpoch,
        }),
      ),
      appearance: this.director.appearance(this.settings.appearance),
      transitionMs: this.settings.transitionMs,
      previewCam: this.settings.previewCam,
      webcamFrame: this.settings.webcamFrame,
      now: Date.now(),
    };
  }

  private broadcast() {
    const out = `event: state\ndata: ${JSON.stringify(this.pageState())}\n\n`;
    for (const c of this.clients.keys()) c.write(out);
  }

  /**
   * The one entry point of the triggers. Studio's tests pass `force` (no cooldown, even disabled); an outside source
   * (channel points, extension) must be allowed on the trigger — none is wired today.
   */
  fireTrigger(
    id: string,
    origin: Origin,
    o: { force?: boolean; color?: unknown } = {},
  ) {
    if (!this.settings.enabled) return { error: 'disabled' as const };
    const t = this.settings.triggers.find((x) => x.id === id);
    if (!t) return { error: 'unknown_trigger' as const };
    return this.director.fire(t, origin, o);
  }

  stop() {
    this.director.stop();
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
      const next = { ...s, fps: { ...s.fps } };
      let rescan = false;
      if ('enabled' in b) {
        if (typeof b.enabled !== 'boolean')
          return reply(400, { error: 'invalid_enabled' });
        next.enabled = b.enabled;
      }
      if ('idle' in b) {
        if (typeof b.idle !== 'string' || !NAME.test(b.idle))
          return reply(400, { error: 'invalid_idle' });
        next.idle = b.idle;
      }
      if ('assetsDir' in b) {
        const v = typeof b.assetsDir === 'string' ? b.assetsDir.trim() : null;
        if (v !== null && (!isAbsolute(v) || v.length > 260))
          return reply(400, { error: 'invalid_assets_dir' });
        next.assetsDir = v || null;
        rescan = true;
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
        rescan = true;
      }
      if ('appearance' in b) {
        const patch = cleanPatch(b.appearance);
        if (!patch) return reply(400, { error: 'invalid_appearance' });
        next.appearance = { ...s.appearance, ...patch };
      }
      if ('transitionMs' in b) {
        if (!int(b.transitionMs, 0, 5000))
          return reply(400, { error: 'invalid_transition' });
        next.transitionMs = b.transitionMs as number;
      }
      if ('links' in b) {
        const all = b.links as Record<string, unknown>;
        if (!all || typeof all !== 'object')
          return reply(400, { error: 'invalid_links' });
        next.links = { ...s.links };
        for (const [k, v] of Object.entries(all)) {
          if (!NAME.test(k)) return reply(400, { error: 'invalid_links' });
          if (v === null) {
            delete next.links[k];
            continue;
          }
          const l = cleanLink(v);
          if (!l) return reply(400, { error: 'invalid_links' });
          next.links[k] = l;
        }
      }
      if ('previewCam' in b) {
        const cam = cleanCam(b.previewCam);
        if (!cam) return reply(400, { error: 'invalid_preview_cam' });
        next.previewCam = cam;
      }
      if ('webcamFrame' in b) {
        const f = cleanFrame(b.webcamFrame, s.webcamFrame);
        if (!f) return reply(400, { error: 'invalid_webcam_frame' });
        next.webcamFrame = f;
      }
      this.settings = next;
      if (!next.enabled) {
        this.director.stopAnimations();
        this.director.stopEffects();
      }
      await this.save();
      if (rescan || next.idle !== s.idle) await this.reload();
      else {
        this.director.reset(this.manifest, next.idle, next.links);
        this.broadcast();
      }
      return reply(200, this.state());
    }
    if (p === '/defaults') {
      if (b.action === 'save') s.defaults = { ...s.appearance };
      else if (b.action === 'restore') s.appearance = { ...s.defaults };
      else if (b.action === 'factory') {
        s.appearance = { ...FACTORY };
        s.defaults = { ...FACTORY };
      } else return reply(400, { error: 'invalid_action' });
      await this.save();
      this.broadcast();
      return reply(200, this.state());
    }
    if (p === '/reload') {
      await this.reload();
      return reply(200, this.state());
    }
    if (p === '/play') {
      if (!s.enabled) return reply(409, { error: 'disabled' });
      const out = this.director.play(String(b.animation ?? ''), 0, 'studio');
      if ('error' in out) return reply(409, out);
      return reply(200, { ...out, state: this.state() });
    }
    if (p === '/stop') {
      if (b.what === 'finish') this.director.finishCurrent();
      if (b.what === 'animations' || b.what === 'all')
        this.director.stopAnimations();
      if (b.what === 'effects' || b.what === 'all') this.director.stopEffects();
      return reply(200, this.state());
    }
    if (p === '/triggers') {
      if (!Array.isArray(b.triggers) || b.triggers.length > 50)
        return reply(400, { error: 'invalid_triggers' });
      const list = b.triggers.map(cleanTrigger);
      const ids = new Set(list.map((t) => t?.id));
      if (list.some((t) => !t) || ids.size !== list.length)
        return reply(400, { error: 'invalid_triggers' });
      s.triggers = list as Trigger[];
      await this.save();
      return reply(200, this.state());
    }
    if (p === '/trigger') {
      const out = this.fireTrigger(String(b.id ?? ''), 'studio', {
        force: true,
        color: b.color,
      });
      if ('error' in out) return reply(409, out);
      return reply(200, { ...out, state: this.state() });
    }
    reply(404, { error: 'not_found' });
  }

  /** Studio's view: settings, the assets read, what plays, what waits, the connected sources. */
  state() {
    const m = this.manifest;
    const count = (l: Layer) =>
      [...this.clients.values()].filter((x) => x === l).length;
    const dir = this.director;
    return {
      urls: this.urls(),
      settings: this.settings,
      assets: {
        dir: this.settings.assetsDir ?? this.placeholdersDir,
        placeholders: !this.settings.assetsDir,
        scanning: this.scanning > 0,
        version: m?.version ?? null,
        canvas: m?.canvas ?? null,
        warnings: m?.warnings ?? [],
        images: m ? Object.keys(m.images).length : 0,
        animations: m
          ? Object.entries(m.animations).map(([name, a]) => ({
              name,
              frames: a.frames,
              fps: a.fps,
              durationMs: a.durationMs,
              layers: Object.keys(a.layers),
            }))
          : [],
      },
      status: {
        now: Date.now(),
        timeline: dir.timeline,
        effects: dir.active.map(({ patch, endAt, by }) => ({
          patch,
          endAt,
          by,
        })),
        pending: dir.pending.map(({ patch, durationMs, by }) => ({
          patch,
          durationMs,
          by,
        })),
        cooldowns: Object.fromEntries(dir.cooldowns),
        appearance: dir.appearance(this.settings.appearance),
      },
      sources: { front: count('front'), back: count('back') },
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
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; connect-src 'self'; frame-ancestors 'self' http://127.0.0.1:*",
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
    if (name === 'manifest') {
      const m = this.manifest;
      return reply(
        200,
        m
          ? {
              version: m.version,
              canvas: m.canvas,
              images: m.images,
              animations: m.animations,
            }
          : null,
      );
    }
    const img = /^img\/([a-f0-9]{20})\.png$/.exec(name);
    if (img && this.manifest?.images[img[1]!]) {
      try {
        const data = await readFile(join(this.d.dir, 'cache', `${img[1]}.png`));
        // Content-addressed: the same id is always the same image.
        res.writeHead(200, {
          'content-type': 'image/png',
          'cache-control': 'private, max-age=31536000, immutable',
        });
        return res.end(data);
      } catch {
        /* fall through */
      }
    }
    reply(404, { error: 'not_found' });
  }
}
