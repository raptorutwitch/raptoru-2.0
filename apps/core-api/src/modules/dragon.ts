import type { Queryable } from '../db/db.js';
import {
  dragonModerationActions,
  dragonViewerCooldowns,
  dragonWait,
  releaseDragonTurn,
  saveDragonTurn,
  takeDragonTurn,
} from './dragon-moderation.js';
import { dragonPalettesAction } from './dragon-palettes.js';
import { type ModuleDefinition, ModuleError } from './kit.js';
import { dragonPresetActions, dragonPresets } from './dragon-presets.js';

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

// The turn (cooldown modes, release, resets) and the moderation live in dragon-moderation.ts: ONE lock and ONE decision
// point for the extension's purchase and the channel-points reward « Couleur Dragon ».
export { releaseDragonTurn, takeDragonTurn } from './dragon-moderation.js';

/** A turn taken under the cooldown lock (kept for the module's own actions): see saveDragonTurn. */
export const saveTurn = (
  q: Queryable,
  channelId: string,
  now: Date,
  palette: Record<string, string>,
  viewer?: { id: string; name?: string } | null,
) => saveDragonTurn(q, channelId, now, palette, viewer);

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
    const v = (
      await q.query<{ viewer_id: string | null }>(
        'select viewer_id from module_activity where activity_id = $1',
        [a.activityId],
      )
    )[0];
    await releaseDragonTurn(q, channelId, a.createdAt.getTime(), v?.viewer_id);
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
    // 0 global (as before), 1 individual (per viewer), 2 off — the extension and the reward alike.
    cooldown_mode: {
      label: 'Mode du délai (0 : toute la chaîne, 1 : par viewer, 2 : aucun)',
      unit: '',
      default: 0,
      min: 0,
      max: 2,
    },
  },
  moderation: {
    visible: true,
    refund: 'moderator',
    note: 'Une personnalisation payée peut être remboursée par un modérateur (le débit d’origine, une fois), avec un motif ; une demande en attente peut être annulée (remboursée une fois), une personnalisation rejouée sans débit, les délais remis à zéro.',
  },
  admin: {
    ...dragonModerationActions,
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
        // The cooldown (its mode), decided under THE lock shared with the reward: the second of two simultaneous
        // requests waits here, then reads the first one's time and is refused — before any debit is kept. The code
        // stays « global_cooldown » in every mode (the published extension reads only retry_after_ms).
        const wait = await takeDragonTurn(
          q,
          ctx.settings,
          channelId,
          now,
          palette,
          {
            id: viewer.id,
            name: viewer.display_name,
          },
        );
        if (wait > 0)
          throw new ModuleError(409, 'global_cooldown', {
            retry_after_ms: wait,
          });
        return {
          status: 'queued',
          result: { palette, by: viewer.display_name },
        };
      },
    },
    // « Mes presets » (dragon-presets.ts): free, outside the cooldown, the verified viewer's own.
    ...dragonPresetActions(cleanDragonPalette),
  },
  async viewerState(ctx, channelId, viewer) {
    const cooldown = await ctx.setting(ctx.db, channelId, 'cooldown_s');
    // The wait of THIS viewer in the current mode (anonymous: the channel's, none in individual mode).
    const { mode, wait } = await dragonWait(
      ctx.db,
      ctx.settings,
      channelId,
      ctx.clock.now(),
      viewer?.id,
    );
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
      cooldown_s: cooldown,
      cooldown_mode: mode,
      retry_after_ms: wait,
      presets: await dragonPresets(ctx, channelId, viewer),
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
    const now = ctx.clock.now();
    const { mode, wait } = await dragonWait(
      ctx.db,
      ctx.settings,
      channelId,
      now,
    );
    const viewers =
      mode === 'individual'
        ? await dragonViewerCooldowns(ctx.db, ctx.settings, channelId, now)
        : [];
    const cooling =
      mode === 'off'
        ? 'délai désactivé'
        : mode === 'global'
          ? wait > 0
            ? `délai de la chaîne : encore ${Math.ceil(wait / 1000)} s`
            : 'délai de la chaîne écoulé'
          : `délai par viewer : ${viewers.length} viewer(s) en attente${
              viewers.length
                ? ` (${viewers
                    .slice(0, 5)
                    .map(
                      (v) =>
                        `${v.viewer_name} ${Math.ceil(v.retry_after_ms / 1000)} s`,
                    )
                    .join(', ')})`
                : ''
            }`;
    return {
      intention: 'on',
      observed: late ? 'waiting' : 'ready',
      summary: w.length
        ? `${w.length} personnalisation(s) à appliquer · ${cooling}`
        : `Aucune personnalisation en attente · ${cooling}`,
      reasons: late
        ? [
            'Raptoru Studio n’applique pas les personnalisations (plus de 30 s d’attente) : Studio fermé ou dragon désactivé. Elles sont remboursées après 2 minutes.',
          ]
        : [],
      activity: w.length ? `${w.length} en attente` : null,
    };
  },
};
