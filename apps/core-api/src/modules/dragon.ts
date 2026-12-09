import type { Queryable } from '../db/db.js';
import { dragonPalettesAction } from './dragon-palettes.js';
import { type ModuleDefinition, ModuleError } from './kit.js';

// Dragon Overlay — the viewers' colours (docs/DRAGON_OVERLAY.md § 11). A viewer pays Jetons in the extension to apply a
// whole combination of colours (dragon, line, webcam frame) to the real overlay; Raptoru Studio, on the streamer's PC,
// takes the accepted request (claim) and applies it with a soft fade (report). ONE cooldown shared by every viewer:
// under the module's lock, so of two simultaneous requests exactly one is accepted; a refused one is never debited
// (the refusal is thrown inside the debit's transaction). Payment, idempotency, live rule, pause, blocks, journal and
// the refund of a request Studio never applied come from the host.

/** A request Studio has not applied after this delay fails and is refunded once (Studio closed, overlay off). */
export const DRAGON_APPLY_MS = 120_000;

/** The preview kit comes in base64 parts (each a whole number of bytes), a request body being limited to 64 Ko. */
export const KIT_PART_CHARS = 40_000;
const KIT_MAX_PARTS = 32;

const HEX = /^#[0-9a-f]{6}$/;
const MODES = ['gradient', 'solid'];
const COLORS = ['color1', 'color2', 'line', 'frame1', 'frame2'] as const;

/** The combination as Studio applies it (null: a field is missing or invalid). The same shape as Studio's presets. */
export function cleanDragonPalette(v: unknown): Record<string, string> | null {
  const p = v as Record<string, unknown> | null;
  if (!p || typeof p !== 'object') return null;
  const out: Record<string, string> = {};
  for (const k of COLORS) {
    const c = typeof p[k] === 'string' ? (p[k] as string).toLowerCase() : '';
    if (!HEX.test(c)) return null;
    out[k] = c;
  }
  for (const k of ['mode', 'frameMode']) {
    if (!MODES.includes(p[k] as string)) return null;
    out[k] = p[k] as string;
  }
  return out;
}

/**
 * The channel-points reward « Couleur Dragon » takes the SAME turn as an extension purchase: one
 * cooldown for the whole channel, under the same lock. Returns 0 (taken: the time and the combination are recorded)
 * or the milliseconds left. The keys are the module's own (host.ts `lock` and `state`).
 */
export async function takeDragonTurn(
  q: Queryable,
  settings: {
    get(q: Queryable, channelId: string, key: string): Promise<number>;
  },
  channelId: string,
  now: Date,
  palette: Record<string, string>,
): Promise<number> {
  await q.query('select pg_advisory_xact_lock(hashtext($1))', [
    `module:${channelId}:dragon:lock:cooldown`,
  ]);
  const cooldown =
    (await settings.get(q, channelId, 'dragon.cooldown_s')) * 1000;
  const last = (
    await q.query<{ value: number }>(
      `select value from module_state where channel_id = $1 and module_id = 'dragon' and key = 'last_at'`,
      [channelId],
    )
  )[0];
  const wait = last ? Number(last.value) + cooldown - now.getTime() : 0;
  if (wait > 0) return wait;
  await saveTurn(q, channelId, now, palette);
  return 0;
}

async function readState(q: Queryable, channelId: string) {
  const rows = await q.query<{ key: string; value: unknown }>(
    `select key, value from module_state where channel_id = $1 and module_id = 'dragon'
        and key in ('last_at', 'palette', 'prev')`,
    [channelId],
  );
  return Object.fromEntries(rows.map((r) => [r.key, r.value])) as {
    last_at?: number;
    palette?: unknown;
    prev?: { last_at?: unknown; palette?: unknown };
  };
}

async function writeState(
  q: Queryable,
  channelId: string,
  key: string,
  value: unknown,
  now: Date,
) {
  if (value === null || value === undefined)
    await q.query(
      `delete from module_state where channel_id = $1 and module_id = 'dragon' and key = $2`,
      [channelId, key],
    );
  else
    await q.query(
      `insert into module_state (channel_id, module_id, key, value, updated_at) values ($1, 'dragon', $2, $3, $4)
       on conflict (channel_id, module_id, key) do update set value = $3, updated_at = $4`,
      [channelId, key, JSON.stringify(value), now],
    );
}

/** A turn taken (under the cooldown lock): its time and combination, and what they replace (`prev`, for a release). */
async function saveTurn(
  q: Queryable,
  channelId: string,
  now: Date,
  palette: Record<string, string>,
) {
  const old = await readState(q, channelId);
  await writeState(
    q,
    channelId,
    'prev',
    { last_at: old.last_at ?? null, palette: old.palette ?? null },
    now,
  );
  await writeState(q, channelId, 'last_at', now.getTime(), now);
  await writeState(q, channelId, 'palette', palette, now);
}

/**
 * A turn that changed nothing (Studio absent or the overlay off: failed, expired, never started) gives the channel its
 * turn back: the cooldown and the « current » combination are those of before — only if no other turn was taken since
 * (`last_at` still this one's time). Never for a change that was, or may have been, applied.
 */
export async function releaseDragonTurn(
  q: Queryable,
  channelId: string,
  takenAt: number,
): Promise<boolean> {
  await q.query('select pg_advisory_xact_lock(hashtext($1))', [
    `module:${channelId}:dragon:lock:cooldown`,
  ]);
  const s = await readState(q, channelId);
  if (s.last_at === undefined || Number(s.last_at) !== takenAt) return false;
  const now = new Date();
  await writeState(q, channelId, 'last_at', s.prev?.last_at, now);
  await writeState(q, channelId, 'palette', s.prev?.palette, now);
  await writeState(q, channelId, 'prev', null, now);
  return true;
}

export const dragon: ModuleDefinition = {
  id: 'dragon',
  label: 'Dragon',
  description:
    'Les viewers changent les couleurs du dragon et du cadre de la webcam depuis l’extension, avec des Jetons. Un seul changement à la fois pour toute la chaîne.',
  category: 'interactions',
  capabilities: [
    'settings',
    'admin',
    'viewer',
    'wallet',
    'live',
    'history',
    'moderation',
    'supervision',
  ],
  expireQueuedMs: DRAGON_APPLY_MS,
  // A purchase Studio did not apply (expired, failed): refunded by the host, and the channel gets its turn back.
  onFailed: async (_ctx, q, channelId, a) => {
    await releaseDragonTurn(q, channelId, a.createdAt.getTime());
  },
  settings: {
    prix: {
      label: 'Prix d’une personnalisation',
      unit: 'Jetons',
      default: 500,
      min: 0,
      max: 100_000,
    },
    cooldown_s: {
      label: 'Délai entre deux personnalisations (toute la chaîne)',
      unit: 's',
      default: 300,
      min: 0,
      max: 86_400,
    },
  },
  moderation: {
    visible: true,
    refund: 'moderator',
    note: 'Une personnalisation payée peut être remboursée par un modérateur (le débit d’origine, une fois), avec un motif.',
  },
  admin: {
    // The ten official palettes of « Couleur Dragon », edited in Studio (dragon-palettes.ts).
    palettes: {
      label: 'Palettes officielles du dragon',
      run: (ctx, q, { channelId, input }) =>
        dragonPalettesAction(ctx, q, channelId, input),
    },
    // Raptoru Studio sends the extension's preview (one frame of the baked dragon, kit.ts in Studio) in parts: a
    // request body is small. The parts are read back only once the last one is there, under their version.
    kit: {
      label: 'Envoyer l’aperçu du dragon',
      async run(ctx, q, { channelId, input }) {
        const k = input as Record<string, unknown> | null;
        const ok =
          !!k &&
          typeof k.version === 'string' &&
          /^[a-f0-9]{8,40}$/.test(k.version) &&
          Number.isInteger(k.total) &&
          (k.total as number) >= 1 &&
          (k.total as number) <= KIT_MAX_PARTS &&
          Number.isInteger(k.index) &&
          (k.index as number) >= 0 &&
          (k.index as number) < (k.total as number) &&
          typeof k.data === 'string' &&
          k.data.length <= KIT_PART_CHARS &&
          /^[A-Za-z0-9+/]*={0,2}$/.test(k.data);
        if (!ok) throw new ModuleError(400, 'invalid_kit');
        const { version, total, index, data } = k as {
          version: string;
          total: number;
          index: number;
          data: string;
        };
        // ponytail: the parts of a replaced version stay in module_state (≈ 200 Ko per new export of the dragon);
        // delete them here if exports ever become frequent.
        await ctx.state.set(q, channelId, `kit_${version}_${index}`, data);
        if (index === total - 1)
          await ctx.state.set(q, channelId, 'kit', { version, total });
        return { version, index, total };
      },
    },
  },
  async asset(ctx, channelId, name) {
    if (name !== 'kit') return null;
    const k = await ctx.state.get<{ version: string; total: number }>(
      ctx.db,
      channelId,
      'kit',
    );
    if (!k) return null;
    const parts: string[] = [];
    for (let i = 0; i < k.total; i++) {
      const p = await ctx.state.get<string>(
        ctx.db,
        channelId,
        `kit_${k.version}_${i}`,
      );
      if (typeof p !== 'string') return null;
      parts.push(p);
    }
    return { version: k.version, parts };
  },
  viewer: {
    appliquer: {
      label: 'Appliquer au dragon',
      price: (ctx, q, channelId) => ctx.setting(q, channelId, 'prix'),
      async run(ctx, q, { channelId, viewer, input, now }) {
        const palette = cleanDragonPalette(input);
        if (!palette) throw new ModuleError(400, 'invalid_palette');
        // The shared cooldown, decided under the lock: the second of two simultaneous requests waits here, then reads
        // the first one's time and is refused — before any debit is kept.
        await ctx.lock(q, channelId, 'cooldown');
        const cooldown = (await ctx.setting(q, channelId, 'cooldown_s')) * 1000;
        const last = await ctx.state.get<number>(q, channelId, 'last_at');
        const wait = last === null ? 0 : last + cooldown - now.getTime();
        if (wait > 0)
          throw new ModuleError(409, 'global_cooldown', {
            retry_after_ms: wait,
          });
        // The last combination bought: where the extension's preview starts from.
        await saveTurn(q, channelId, now, palette);
        return {
          status: 'queued',
          result: { palette, by: viewer.display_name },
        };
      },
    },
  },
  async viewerState(ctx, channelId) {
    const cooldown =
      (await ctx.setting(ctx.db, channelId, 'cooldown_s')) * 1000;
    const last = await ctx.state.get<number>(ctx.db, channelId, 'last_at');
    const now = ctx.clock.now().getTime();
    const kit = await ctx.state.get<{ version: string }>(
      ctx.db,
      channelId,
      'kit',
    );
    return {
      kit_version: kit?.version ?? null,
      palette: await ctx.state.get<Record<string, string>>(
        ctx.db,
        channelId,
        'palette',
      ),
      cooldown_s: cooldown / 1000,
      retry_after_ms: last === null ? 0 : Math.max(0, last + cooldown - now),
    };
  },
  async status(ctx, channelId) {
    const w = await ctx.db.query<{ created_at: Date }>(
      `select created_at from module_activity
        where channel_id = $1 and module_id = 'dragon' and status = 'queued' order by created_at`,
      [channelId],
    );
    const late = w.some(
      (r) =>
        ctx.clock.now().getTime() - new Date(r.created_at).getTime() > 30_000,
    );
    return {
      intention: 'on',
      observed: late ? 'waiting' : 'ready',
      summary: w.length
        ? `${w.length} personnalisation(s) à appliquer`
        : 'Aucune personnalisation en attente',
      reasons: late
        ? [
            'Raptoru Studio n’applique pas les personnalisations (plus de 30 s d’attente) : Studio fermé ou dragon désactivé. Elles sont remboursées après 2 minutes.',
          ]
        : [],
      activity: w.length ? `${w.length} en attente` : null,
    };
  },
};
