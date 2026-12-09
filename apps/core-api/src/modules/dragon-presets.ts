import type { Queryable } from '../db/db.js';
import {
  type ModuleContext,
  ModuleError,
  type Viewer,
  type ViewerAction,
} from './kit.js';

// Dragon — « Mes presets » (docs/DRAGON_OVERLAY.md § 11.2): each viewer keeps named combinations of the seven values,
// free, across devices. No migration: ONE module_state key per viewer (`presets_<viewer_id>`) of the `dragon` module.
// The viewer is ALWAYS the one the host hands to the action (the verified extension token): the input never names a
// viewer, so nobody reads or writes another's presets. The host serialises one viewer's actions (its per-viewer lock)
// and replays a resent intent; a save is an upsert on the preset's own id (chosen by the extension), so a retry with a
// new key does not duplicate it either.

export const PRESETS_MAX = 60;
export const PRESET_NAME_MAX = 24;
/** Writes per viewer per minute (a basic limit: a script cannot fill the table). */
export const PRESET_WRITES_PER_MIN = 30;

export interface DragonPreset {
  id: string;
  name: string;
  palette: Record<string, string>;
}
interface Stored {
  items: DragonPreset[];
  /** Times of the last writes (rate limit). */
  w?: number[];
}

// module_state keys match ^[a-z][a-z0-9_]{0,40}$: `presets_` + the Twitch id (digits, at most 32).
const key = (viewerId: string) => `presets_${viewerId}`;
const ID = /^[A-Za-z0-9_-]{6,40}$/;

/** Pure: a preset's name, trimmed, without control characters; null when empty or too long. */
export function cleanPresetName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const name = v.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return name && name.length <= PRESET_NAME_MAX ? name : null;
}

async function read(ctx: ModuleContext, q: Queryable, ch: string, v: string) {
  return (await ctx.state.get<Stored>(q, ch, key(v))) ?? { items: [] };
}

/** The viewer's presets (viewer-state); null without a shared identity. */
export async function dragonPresets(
  ctx: ModuleContext,
  channelId: string,
  viewer: Viewer | null,
): Promise<DragonPreset[] | null> {
  if (!viewer) return null;
  return (await read(ctx, ctx.db, channelId, viewer.id)).items;
}

async function write(
  ctx: ModuleContext,
  q: Queryable,
  ch: string,
  v: string,
  now: Date,
  change: (items: DragonPreset[]) => DragonPreset[],
) {
  const s = await read(ctx, q, ch, v);
  const t = now.getTime();
  const w = (s.w ?? []).filter((x) => t - x < 60_000);
  if (w.length >= PRESET_WRITES_PER_MIN)
    throw new ModuleError(429, 'rate_limited');
  const items = change(s.items);
  await ctx.state.set(q, ch, key(v), { items, w: [...w, t] });
  return items;
}

/**
 * The free viewer actions (not live-only, outside the cooldown): save (create or update by id) and delete.
 * `cleanPalette`: the module's own validation of the seven values (dragon.ts; passed in, no import cycle).
 */
export const dragonPresetActions = (
  cleanPalette: (v: unknown) => Record<string, string> | null,
): Record<string, ViewerAction> => ({
  preset_enregistrer: {
    label: 'Enregistrer un preset',
    liveOnly: false,
    async run(ctx, q, { channelId, viewer, input, now }) {
      const i = (input ?? {}) as Record<string, unknown>;
      const id = typeof i.id === 'string' && ID.test(i.id) ? i.id : null;
      const name = cleanPresetName(i.name);
      const palette = cleanPalette(i.palette);
      if (!id || !name || !palette)
        throw new ModuleError(400, 'invalid_preset');
      const items = await write(ctx, q, channelId, viewer.id, now, (list) => {
        const at = list.findIndex((p) => p.id === id);
        if (at >= 0)
          return list.map((p, n) => (n === at ? { id, name, palette } : p));
        if (list.length >= PRESETS_MAX)
          throw new ModuleError(409, 'presets_full', { max: PRESETS_MAX });
        return [...list, { id, name, palette }];
      });
      return { status: 'done', result: { presets: items } };
    },
  },
  preset_supprimer: {
    label: 'Supprimer un preset',
    liveOnly: false,
    async run(ctx, q, { channelId, viewer, input, now }) {
      const id = (input as { id?: unknown } | null)?.id;
      if (typeof id !== 'string' || !ID.test(id))
        throw new ModuleError(400, 'invalid_preset');
      const items = await write(ctx, q, channelId, viewer.id, now, (list) =>
        list.filter((p) => p.id !== id),
      );
      return { status: 'done', result: { presets: items } };
    },
  },
});
