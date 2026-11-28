import type { Manifest } from './assets.js';

// Dragon Overlay (docs/DRAGON_OVERLAY.md) — what the dragon does and when, decided ONCE here and sent to both OBS
// sources as a timeline of wall-clock times (same PC, same clock): each page derives its frame from the time, so the
// two sources always show the same frame, and an animation queued behind another starts exactly when it ends.
// Animations never cut one another (a cut would jump): priority orders the queue; only a manual stop cuts. Temporary
// effects override the appearance until they expire; two effects on the same family (colour, glow, brightness,
// opacity) never mix: the later one waits its turn. Cooldowns are per trigger. Nothing here persists: after a restart
// the dragon is back on its idle and its saved appearance.

export interface Appearance {
  /** Tint: white areas of the drawing take this colour, black stays black. #ffffff = the drawing's own colours. */
  color: string;
  /** Degrees, -180…180. */
  hue: number;
  /** %, 0…300. */
  saturation: number;
  /** %, 0…200. */
  brightness: number;
  /** %, 0…100 (the whole dragon). */
  opacity: number;
  /** 0…100. */
  glow: number;
  /** null: the tint. */
  glowColor: string | null;
  rainbow: boolean;
  /** Seconds per rainbow cycle, 1…60. */
  rainbowSeconds: number;
}

export const FACTORY: Appearance = {
  color: '#9fefff',
  hue: 0,
  saturation: 100,
  brightness: 100,
  opacity: 100,
  glow: 35,
  glowColor: null,
  rainbow: false,
  rainbowSeconds: 6,
};

const HEX = /^#[0-9a-f]{6}$/;
const RANGES: Record<string, [number, number]> = {
  hue: [-180, 180],
  saturation: [0, 300],
  brightness: [0, 200],
  opacity: [0, 100],
  glow: [0, 100],
  rainbowSeconds: [1, 60],
};

/** A partial appearance from the outside, checked field by field (null: something invalid). */
export function cleanPatch(input: unknown): Partial<Appearance> | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const out: Partial<Appearance> = {};
  for (const [k, v] of Object.entries(input)) {
    if (k === 'color') {
      if (typeof v !== 'string' || !HEX.test(v.toLowerCase())) return null;
      out.color = v.toLowerCase();
    } else if (k === 'glowColor') {
      if (v === null) out.glowColor = null;
      else if (typeof v === 'string' && HEX.test(v.toLowerCase()))
        out.glowColor = v.toLowerCase();
      else return null;
    } else if (k === 'rainbow') {
      if (typeof v !== 'boolean') return null;
      out.rainbow = v;
    } else if (k in RANGES) {
      const [min, max] = RANGES[k]!;
      if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max)
        return null;
      (out as Record<string, number>)[k] = Math.round(v * 10) / 10;
    } else return null;
  }
  return out;
}

/** A viewer's colour: #rrggbb or a French name. */
const NAMES: Record<string, string> = {
  rouge: '#ff3b3b',
  orange: '#ff9a2e',
  jaune: '#ffe14d',
  vert: '#4dff7a',
  cyan: '#4df3ff',
  bleu: '#4d7dff',
  violet: '#a35dff',
  rose: '#ff6ad5',
  blanc: '#ffffff',
  or: '#ffd36b',
};
export function parseColor(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const t = text.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  if (HEX.test(t)) return t;
  if (/^[0-9a-f]{6}$/.test(t)) return `#${t}`;
  return NAMES[t] ?? null;
}

const FAMILIES: (keyof Appearance)[][] = [
  ['color', 'hue', 'saturation', 'rainbow', 'rainbowSeconds'],
  ['glow', 'glowColor'],
  ['brightness'],
  ['opacity'],
];
const families = (p: Partial<Appearance>) =>
  new Set(
    Object.keys(p).map((k) =>
      FAMILIES.findIndex((f) => f.includes(k as keyof Appearance)),
    ),
  );
const clash = (a: Partial<Appearance>, b: Partial<Appearance>) => {
  const fa = families(a);
  return [...families(b)].some((f) => fa.has(f));
};

export type Origin = 'studio' | 'channel_points' | 'extension';
export const EXTERNAL_ORIGINS: Origin[] = ['channel_points', 'extension'];

export interface Trigger {
  id: string;
  label: string;
  kind: 'animation' | 'effect';
  animation?: string;
  effect?: {
    patch: Partial<Appearance>;
    durationS: number;
    /** The colour comes from the viewer's message (« rouge », « #ff0000 »). */
    viewerColor: boolean;
  };
  /** 0…10: a higher priority passes first in the queue (never cuts what plays). */
  priority: number;
  cooldownS: number;
  enabled: boolean;
  /** Outside sources allowed to fire it once they are wired (none is today). Studio always may. */
  origins: Origin[];
}

export interface Entry {
  name: string;
  startAt: number;
  endAt: number;
  priority: number;
  by: string;
  /** The idle's frame 0 time once this animation ended: the idle resumes on the configured frame. */
  resumeEpoch: number;
  /** The idle frame this animation replaces when it starts (its entry link). */
  entryFrame: number;
}

/**
 * How an animation joins the idle (the artist's links, never interpolated): it may only start in place of one of the
 * `entries` idle frames (file numbers, _0000 = 0), and the idle resumes on frame `resume` right after its last frame.
 */
export interface Link {
  entries: number[];
  resume: number;
}
export const DEFAULT_LINK: Link = { entries: [0], resume: 0 };
interface Effect {
  id: number;
  patch: Partial<Appearance>;
  priority: number;
  durationMs: number;
  by: string;
  startAt?: number;
  endAt?: number;
}

export const LEAD_MS = 150;
export const MAX_QUEUE = 10;

export type Refusal =
  | 'unknown_animation'
  | 'is_idle'
  | 'queue_full'
  | 'cooldown'
  | 'trigger_disabled'
  | 'origin_not_allowed'
  | 'invalid_color'
  | 'invalid_trigger';

export class Director {
  manifest: Manifest | null = null;
  idle = 'idle';
  /** The time the idle loop is on its frame 0 (before the first timeline entry). */
  idleEpoch = Date.now();
  timeline: Entry[] = [];
  active: Effect[] = [];
  pending: Effect[] = [];
  readonly cooldowns = new Map<string, number>();
  links: Record<string, Link> = {};
  private timer: ReturnType<typeof setTimeout> | null = null;
  private seq = 0;

  constructor(private readonly onChange: () => void) {}

  /** The idle's frame count and frame length. */
  private get idleClock() {
    const a = this.manifest?.animations[this.idle];
    return { n: a?.frames ?? 1, ms: 1000 / (a?.fps ?? 24) };
  }

  link(name: string): Link {
    const { n } = this.idleClock;
    const l = this.links[name] ?? DEFAULT_LINK;
    const entries = l.entries.filter((f) => f >= 0 && f < n);
    return {
      entries: entries.length ? entries : [0],
      resume: l.resume >= 0 && l.resume < n ? l.resume : 0,
    };
  }

  /**
   * The first frame boundary at or after `t` where the idle (on frame 0 at `epoch`) shows one of `entries`: the
   * animation waits there for its link. A still idle (one frame) links at once.
   */
  private nextEntry(t: number, epoch: number, entries: number[]) {
    const { n, ms } = this.idleClock;
    if (n <= 1) return { at: t, frame: 0 };
    const k0 = Math.ceil((t - epoch) / ms - 1e-6);
    for (let k = k0; k < k0 + n; k++) {
      const f = ((k % n) + n) % n;
      if (entries.includes(f)) return { at: epoch + k * ms, frame: f };
    }
    return { at: t, frame: 0 };
  }

  /** Times every waiting entry after the fixed ones: each waits for its link from the previous one's resume. */
  private schedule(fixed: Entry[], queue: Entry[], now: number) {
    const { ms } = this.idleClock;
    let t = fixed.at(-1)?.endAt ?? now + LEAD_MS;
    let epoch = fixed.at(-1)?.resumeEpoch ?? this.idleEpoch;
    for (const e of queue) {
      const l = this.link(e.name);
      const at = this.nextEntry(t, epoch, l.entries);
      e.startAt = at.at;
      e.entryFrame = at.frame;
      e.endAt = e.startAt + this.manifest!.animations[e.name]!.durationMs;
      e.resumeEpoch = e.endAt - l.resume * ms;
      epoch = e.resumeEpoch;
      t = e.endAt;
    }
  }

  /** Plays an animation once, after what plays and what waits with the same or a higher priority. */
  play(
    name: string,
    priority = 0,
    by = 'studio',
  ): { startAt: number } | { error: Refusal } {
    const anim = this.manifest?.animations[name];
    if (!anim) return { error: 'unknown_animation' };
    if (name === this.idle) return { error: 'is_idle' };
    this.settle();
    const now = Date.now();
    // Entries starting within the lead time are already on their way to the pages: never moved.
    const fixed = this.timeline.filter((e) => e.startAt <= now + LEAD_MS);
    const queue = this.timeline.filter((e) => e.startAt > now + LEAD_MS);
    if (queue.length >= MAX_QUEUE) return { error: 'queue_full' };
    const entry: Entry = {
      name,
      startAt: 0,
      endAt: 0,
      priority,
      by,
      resumeEpoch: 0,
      entryFrame: 0,
    };
    const at = queue.findIndex((e) => e.priority < priority);
    queue.splice(at < 0 ? queue.length : at, 0, entry);
    this.schedule(fixed, queue, now);
    this.timeline = [...fixed, ...queue];
    this.changed();
    return { startAt: entry.startAt };
  }

  /** Hard stop (« Couper »): back to the idle's frame 0 now, the queue emptied. */
  stopAnimations() {
    if (!this.timeline.length) return;
    this.timeline = [];
    this.idleEpoch = Date.now();
    this.changed();
  }

  /**
   * Clean stop (« Finir proprement »): what already plays (or is about to) ends normally and hands back to the idle
   * on its resume frame; the waiting ones are dropped.
   */
  finishCurrent() {
    const keep = this.timeline.filter((e) => e.startAt <= Date.now() + LEAD_MS);
    if (keep.length === this.timeline.length) return;
    this.timeline = keep;
    this.changed();
  }

  /** A temporary appearance; it waits while an effect of the same family runs. */
  addEffect(
    patch: Partial<Appearance>,
    durationMs: number,
    priority = 0,
    by = 'studio',
  ): { queued: boolean } | { error: Refusal } {
    this.settle();
    const fx: Effect = { id: ++this.seq, patch, priority, durationMs, by };
    if (
      this.active.some((a) => clash(a.patch, patch)) ||
      this.pending.some((p) => clash(p.patch, patch))
    ) {
      if (this.pending.length >= MAX_QUEUE) return { error: 'queue_full' };
      const at = this.pending.findIndex((p) => p.priority < priority);
      this.pending.splice(at < 0 ? this.pending.length : at, 0, fx);
      this.changed();
      return { queued: true };
    }
    this.start(fx, Date.now());
    this.changed();
    return { queued: false };
  }

  private start(fx: Effect, now: number) {
    fx.startAt = now;
    fx.endAt = now + fx.durationMs;
    this.active.push(fx);
  }

  stopEffects() {
    if (!this.active.length && !this.pending.length) return;
    this.active = [];
    this.pending = [];
    this.changed();
  }

  /** A trigger fired by Studio (`force`: a test, no cooldown) or, once wired, by an outside source. */
  fire(
    t: Trigger,
    origin: Origin,
    o: { force?: boolean; color?: unknown } = {},
  ):
    | { ok: true; queued: boolean; startAt?: number }
    | { error: Refusal; retryInS?: number } {
    if (origin !== 'studio' && !t.origins.includes(origin))
      return { error: 'origin_not_allowed' };
    if (!t.enabled && !o.force) return { error: 'trigger_disabled' };
    const now = Date.now();
    const until = this.cooldowns.get(t.id) ?? 0;
    if (!o.force && until > now)
      return { error: 'cooldown', retryInS: Math.ceil((until - now) / 1000) };
    const by = `${origin}:${t.id}`;
    let out: { ok: true; queued: boolean; startAt?: number };
    if (t.kind === 'animation') {
      const r = this.play(t.animation ?? '', t.priority, by);
      if ('error' in r) return r;
      out = { ok: true, queued: r.startAt > now + LEAD_MS, startAt: r.startAt };
    } else {
      const fx = t.effect;
      if (!fx) return { error: 'invalid_trigger' };
      let patch = fx.patch;
      if (fx.viewerColor) {
        const color = parseColor(o.color);
        if (!color) return { error: 'invalid_color' };
        patch = { ...patch, color, rainbow: false };
      }
      const r = this.addEffect(patch, fx.durationS * 1000, t.priority, by);
      if ('error' in r) return r;
      out = { ok: true, queued: r.queued };
    }
    if (t.cooldownS > 0) this.cooldowns.set(t.id, now + t.cooldownS * 1000);
    return out;
  }

  /** The base appearance with the running effects on top, in the order they started. */
  appearance(base: Appearance): Appearance {
    return this.active.reduce<Appearance>((a, fx) => ({ ...a, ...fx.patch }), {
      ...base,
    });
  }

  /** Drops what ended, starts the effects whose family is free; true when something changed. */
  private settle() {
    const now = Date.now();
    let moved = false;
    const done = this.timeline.filter((e) => e.endAt <= now);
    if (done.length) {
      this.idleEpoch = done.at(-1)!.resumeEpoch;
      this.timeline = this.timeline.filter((e) => e.endAt > now);
      moved = true;
    }
    const left = this.active.filter((a) => a.endAt! > now);
    if (left.length !== this.active.length) moved = true;
    this.active = left;
    for (const p of [...this.pending])
      if (!this.active.some((a) => clash(a.patch, p.patch))) {
        this.pending.splice(this.pending.indexOf(p), 1);
        this.start(p, now);
        moved = true;
      }
    return moved;
  }

  /** One timer for the next end (animation or effect), never more. */
  private arm() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const ends = [
      ...this.timeline.map((e) => e.endAt),
      ...this.active.map((a) => a.endAt!),
    ];
    if (!ends.length) return;
    const wait = Math.max(0, Math.min(...ends) - Date.now()) + 5;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.settle()) this.onChange();
      this.arm();
    }, wait);
  }

  private changed() {
    this.arm();
    this.onChange();
  }

  /** The manifest or the idle changed: what plays is dropped (its frames may be gone), the idle restarts. */
  reset(manifest: Manifest | null, idle: string, links?: Record<string, Link>) {
    if (links) this.links = links;
    const same =
      this.manifest?.version === manifest?.version && this.idle === idle;
    this.manifest = manifest;
    this.idle = idle;
    if (same) return;
    this.timeline = [];
    this.idleEpoch = Date.now();
    this.arm();
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
