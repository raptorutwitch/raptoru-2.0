import {
  DRAGON_PALETTES,
  cleanDragonPalettes,
  type DragonPaletteDef,
} from '@raptoru/schemas';
import type { Queryable } from '../db/db.js';
import { type ModuleContext, ModuleError } from './kit.js';

// Dragon Overlay — the ten official palettes of « Couleur Dragon » (docs/DRAGON_OVERLAY.md § 11.4). The Core is their
// source of truth: Studio edits them (admin action `palettes` of the module `dragon`), the reward resolves the viewer's
// text against them at reception and sends the whole palette with the job. Absent or unreadable: the defaults of
// @raptoru/schemas (dragon-colors.ts).

const KEY = 'palettes';

/** The channel's palettes (the defaults when never edited). */
export async function readDragonPalettes(
  q: Queryable,
  channelId: string,
): Promise<DragonPaletteDef[]> {
  const row = (
    await q.query<{ value: unknown }>(
      `select value from module_state where channel_id = $1 and module_id = 'dragon' and key = '${KEY}'`,
      [channelId],
    )
  )[0];
  const c = row ? cleanDragonPalettes(row.value) : null;
  return c && 'palettes' in c
    ? c.palettes
    : DRAGON_PALETTES.map((p) => ({ ...p }));
}

/**
 * Admin action `palettes`: input null → the current list; `{ palettes }` → checked (cleanDragonPalettes) and saved;
 * `{ reset: true }` → back to the defaults. Returns `{ palettes, defaults }` (Studio's « Valeurs par défaut »).
 */
export async function dragonPalettesAction(
  ctx: ModuleContext,
  q: Queryable,
  channelId: string,
  input: unknown,
) {
  const i = (input ?? {}) as { palettes?: unknown; reset?: unknown };
  if (i.reset === true) await ctx.state.set(q, channelId, KEY, null);
  else if (i.palettes !== undefined) {
    const c = cleanDragonPalettes(i.palettes);
    if ('error' in c)
      throw new ModuleError(400, 'invalid_palettes', { message: c.error });
    await ctx.state.set(q, channelId, KEY, c.palettes);
  }
  return {
    palettes: await readDragonPalettes(q, channelId),
    defaults: DRAGON_PALETTES,
  };
}
