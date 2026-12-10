import { randomUUID } from 'node:crypto';
import { dragonColorPalette, DragonColorId } from '@raptoru/schemas';
import { CpTwitchActions } from '../channel-points/twitch-actions.js';
import type { Queryable } from '../db/db.js';
import type { Actor } from '../lab-moderation/store.js';
import { type AdminAction, ModuleError } from './kit.js';

// Dragon — the cooldown and the moderation (docs/DRAGON_OVERLAY.md § 12). ONE lock and ONE decision point for both
// sources (the extension's Jetons purchase `appliquer` and the channel-points reward « Couleur Dragon »):
// - mode (`dragon.cooldown_mode`): 0 global (one change at a time for the whole channel — the default, as before),
//   1 individual (each viewer waits for his own previous change), 2 off (no wait);
// - a turn that changed nothing (refused, failed, expired, canceled) is given back: the cooldown(s) and the « current »
//   combination are those of before, only if no other turn was taken since;
// - moderators reset the cooldowns (all, or one viewer), cancel a pending request (refunded once, its turn back) and
//   replay a personalisation without debiting anyone. Every action is a journal row with its operator (module host:
//   history + audit) and its reason.

export type DragonCooldownMode = 'global' | 'individual' | 'off';
const MODES: DragonCooldownMode[] = ['global', 'individual', 'off'];

interface Settings {
  get(q: Queryable, channelId: string, key: string): Promise<number>;
}

const LOCK = (channelId: string) => `module:${channelId}:dragon:lock:cooldown`;
const lock = (q: Queryable, channelId: string) =>
  q.query('select pg_advisory_xact_lock(hashtext($1))', [LOCK(channelId)]);
/** A viewer's own last change (individual mode), and the one it replaced (for a release). */
const VKEY = (viewerId: string) => `cd_${viewerId}`;

export async function dragonCooldownMode(
  q: Queryable,
  settings: Settings,
  channelId: string,
): Promise<DragonCooldownMode> {
  return (
    MODES[await settings.get(q, channelId, 'dragon.cooldown_mode')] ?? 'global'
  );
}

async function get<T>(q: Queryable, channelId: string, key: string) {
  const r = await q.query<{ value: T }>(
    `select value from module_state where channel_id = $1 and module_id = 'dragon' and key = $2`,
    [channelId, key],
  );
  return r[0]?.value ?? null;
}

export async function writeDragonState(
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

type ViewerTurn = { at: number; name?: string; prev?: number | null };

/** Milliseconds left before this viewer (or anyone, without a viewer) may change the colours. */
export async function dragonWait(
  q: Queryable,
  settings: Settings,
  channelId: string,
  now: Date,
  viewerId?: string | null,
) {
  const mode = await dragonCooldownMode(q, settings, channelId);
  if (mode === 'off') return { mode, wait: 0 };
  const cooldown =
    (await settings.get(q, channelId, 'dragon.cooldown_s')) * 1000;
  const last =
    mode === 'global'
      ? await get<number>(q, channelId, 'last_at')
      : viewerId
        ? ((await get<ViewerTurn>(q, channelId, VKEY(viewerId)))?.at ?? null)
        : null;
  return {
    mode,
    wait:
      last === null ? 0 : Math.max(0, Number(last) + cooldown - now.getTime()),
  };
}

/** A turn taken (under the lock): its time and combination, and what they replace (for a release). */
export async function saveDragonTurn(
  q: Queryable,
  channelId: string,
  now: Date,
  palette: Record<string, string>,
  viewer?: { id: string; name?: string } | null,
) {
  await writeDragonState(
    q,
    channelId,
    'prev',
    {
      last_at: await get<number>(q, channelId, 'last_at'),
      palette: await get(q, channelId, 'palette'),
    },
    now,
  );
  await writeDragonState(q, channelId, 'last_at', now.getTime(), now);
  await writeDragonState(q, channelId, 'palette', palette, now);
  if (viewer?.id) {
    const old = await get<ViewerTurn>(q, channelId, VKEY(viewer.id));
    await writeDragonState(
      q,
      channelId,
      VKEY(viewer.id),
      { at: now.getTime(), name: viewer.name, prev: old?.at ?? null },
      now,
    );
  }
}

/**
 * THE decision point (both sources, one lock): 0 = the turn is taken (time, combination, the viewer's own time
 * recorded), or the milliseconds left in the current mode. Two simultaneous requests: exactly one is taken.
 */
export async function takeDragonTurn(
  q: Queryable,
  settings: Settings,
  channelId: string,
  now: Date,
  palette: Record<string, string>,
  viewer?: { id: string; name?: string } | string | null,
): Promise<number> {
  const v = typeof viewer === 'string' ? { id: viewer } : (viewer ?? null);
  await lock(q, channelId);
  const { wait } = await dragonWait(q, settings, channelId, now, v?.id);
  if (wait > 0) return wait;
  await saveDragonTurn(q, channelId, now, palette, v);
  return 0;
}

/**
 * A turn that changed nothing gives it back: the channel's (global) time and « current » combination if no other turn
 * was taken since, and the viewer's own time if his last turn is still this one. Never for a change that was, or may
 * have been, applied.
 */
export async function releaseDragonTurn(
  q: Queryable,
  channelId: string,
  takenAt: number,
  viewerId?: string | null,
): Promise<boolean> {
  await lock(q, channelId);
  const now = new Date();
  let released = false;
  if (viewerId) {
    const t = await get<ViewerTurn>(q, channelId, VKEY(viewerId));
    if (t && Number(t.at) === takenAt) {
      await writeDragonState(
        q,
        channelId,
        VKEY(viewerId),
        t.prev ? { at: t.prev, name: t.name, prev: null } : null,
        now,
      );
      released = true;
    }
  }
  const last = await get<number>(q, channelId, 'last_at');
  if (last === null || Number(last) !== takenAt) return released;
  const prev = await get<{ last_at?: unknown; palette?: unknown }>(
    q,
    channelId,
    'prev',
  );
  await writeDragonState(q, channelId, 'last_at', prev?.last_at, now);
  await writeDragonState(q, channelId, 'palette', prev?.palette, now);
  await writeDragonState(q, channelId, 'prev', null, now);
  return true;
}

/** Every viewer still inside his own cooldown (individual mode), the longest wait first. */
export async function dragonViewerCooldowns(
  q: Queryable,
  settings: Settings,
  channelId: string,
  now: Date,
) {
  const cooldown =
    (await settings.get(q, channelId, 'dragon.cooldown_s')) * 1000;
  const rows = await q.query<{ key: string; value: ViewerTurn }>(
    `select key, value from module_state where channel_id = $1 and module_id = 'dragon' and key ~ '^cd_[0-9]+$'`,
    [channelId],
  );
  return rows
    .map((r) => ({
      viewer_id: r.key.slice(3),
      viewer_name: r.value.name ?? r.key.slice(3),
      retry_after_ms: Math.max(
        0,
        Number(r.value.at) + cooldown - now.getTime(),
      ),
    }))
    .filter((r) => r.retry_after_ms > 0)
    .sort((a, b) => b.retry_after_ms - a.retry_after_ms);
}

const reasonOf = (input: Record<string, unknown>) => {
  const r = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (!r) throw new ModuleError(400, 'reason_required');
  return r.slice(0, 200);
};
const objectOf = (input: unknown) =>
  input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
const VIEWER_ID = /^\d{1,32}$/;
/** From the extension, nobody moderates their own personalisation (same rule as the host's `self_refund`). */
const notSelf = (actor: Actor, viewerId: string | null | undefined) => {
  if (actor.via === 'extension' && viewerId && viewerId === actor.id)
    throw new ModuleError(403, 'self_moderation');
};

/** The moderators' actions (module host `admin`: permission checked, journal row with the operator, audit). */
export const dragonModerationActions: Record<string, AdminAction> = {
  // The history of both sources (extension purchases in Jetons, « Couleur Dragon » redemptions in channel points),
  // newest first, for the whole channel or one viewer. A read: not journaled (the moderation screen polls it).
  historique: {
    label: 'Historique des personnalisations',
    permission: 'viewer.read',
    read: true,
    async run(_ctx, q, { channelId, input }) {
      const i = objectOf(input);
      const viewerId = i.viewer_id === undefined ? null : String(i.viewer_id);
      if (viewerId !== null && !VIEWER_ID.test(viewerId))
        throw new ModuleError(400, 'invalid_viewer');
      const limit = Math.min(Math.max(Number(i.limit) || 50, 1), 200);
      const ext = await q.query<{
        activity_id: string;
        action: string;
        viewer_id: string | null;
        viewer_name: string | null;
        amount: number;
        status: string;
        result: { palette?: unknown; replay?: boolean } | null;
        reason: string | null;
        ended_by: string | null;
        created_at: Date;
      }>(
        `select activity_id, action, viewer_id, viewer_name, amount, status, result, reason, ended_by, created_at
           from module_activity where channel_id = $1 and module_id = 'dragon'
           and (action = 'appliquer' or (action = 'rejouer' and input->>'replay_of' is not null))
           and ($2::text is null or viewer_id = $2) order by created_at desc limit $3`,
        [channelId, viewerId, limit],
      );
      const cp = await q.query<{
        redemption_id: string;
        user_id: string;
        user_name: string;
        user_input: string | null;
        reward_cost: number;
        status: string;
        twitch_status: string | null;
        actions: { interaction?: string; dragon?: string }[];
        results: { status: string; error?: string }[];
        received_at: Date;
      }>(
        `select redemption_id, user_id, user_name, user_input, reward_cost, status, twitch_status, actions, results,
           received_at from cp_redemptions
          where channel_id = $1 and source = 'twitch' and actions @> '[{"interaction":"dragon_color"}]'::jsonb
            and ($2::text is null or user_id = $2) order by received_at desc limit $3`,
        [channelId, viewerId, limit],
      );
      // Each redemption's status action (Twitch accepts ONE change: a refund, or a fulfilment).
      const settled = await q.query<{
        redemption_id: string;
        status: string;
        asked: string;
      }>(
        `select payload->>'redemption_id' as redemption_id, status, payload->>'status' as asked from cp_twitch_actions
          where channel_id = $1 and kind = 'redemption_status' and payload->>'redemption_id' = any($2::text[])`,
        [channelId, cp.map((r) => r.redemption_id)],
      );
      const refunds = new Map(
        settled
          .filter((r) => r.asked === 'CANCELED')
          .map((r) => [r.redemption_id, r.status]),
      );
      const changed = new Set(settled.map((r) => r.redemption_id));
      const items = [
        ...ext.map((r) => ({
          origin: r.action === 'rejouer' ? 'rejeu' : 'extension',
          id: r.activity_id,
          at: new Date(r.created_at).toISOString(),
          viewer: { id: r.viewer_id, name: r.viewer_name },
          palette: r.result?.palette ?? null,
          amount: Number(r.amount),
          currency: 'jetons',
          // queued · done · failed · refunded (failure or moderator) · canceled
          status: r.status,
          detail: r.reason,
          by: r.ended_by,
          // Annulable while waiting for Studio; refundable once by the host's refund (paid, not refunded yet).
          cancelable: r.status === 'queued',
          refundable:
            r.action === 'appliquer' &&
            Number(r.amount) > 0 &&
            r.status !== 'refunded',
          replayable: !!r.result?.palette,
        })),
        ...cp.map((r) => {
          const res = r.results[0];
          return {
            origin: 'points',
            id: r.redemption_id,
            at: new Date(r.received_at).toISOString(),
            viewer: { id: r.user_id, name: r.user_name },
            palette:
              r.actions.find((a) => a.interaction === 'dragon_color')?.dragon ??
              null,
            text: r.user_input,
            amount: Number(r.reward_cost),
            currency: 'points',
            status: res?.status ?? r.status,
            detail: res?.error ?? null,
            // The Twitch refund (CANCELED): asked · done · failed · unknown (absent: none).
            refund: refunds.get(r.redemption_id) ?? null,
            cancelable: false,
            refundable:
              r.twitch_status !== 'canceled' && !changed.has(r.redemption_id),
            replayable: !!r.actions.find(
              (a) => a.interaction === 'dragon_color',
            )?.dragon,
          };
        }),
      ]
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, limit);
      return { items };
    },
  },
  // What is waiting now: the global cooldown, the viewers' own ones. A read, like the history.
  delais: {
    label: 'Voir les délais en cours',
    permission: 'viewer.read',
    read: true,
    async run(ctx, q, { channelId, now }) {
      const { mode, wait } = await dragonWait(q, ctx.settings, channelId, now);
      return {
        mode,
        cooldown_s: await ctx.setting(q, channelId, 'cooldown_s'),
        prix: await ctx.setting(q, channelId, 'prix'),
        global_retry_after_ms: mode === 'global' ? wait : 0,
        viewers:
          mode === 'individual'
            ? await dragonViewerCooldowns(q, ctx.settings, channelId, now)
            : [],
      };
    },
  },
  // Global reset: the channel's cooldown and every viewer's own; one viewer: his own only.
  reset_delai: {
    label: 'Remettre le délai à zéro',
    permission: 'viewer.cooldown',
    async run(_ctx, q, { channelId, input, actor, now }) {
      const i = objectOf(input);
      const reason = reasonOf(i);
      const viewerId = i.viewer_id === undefined ? null : String(i.viewer_id);
      if (viewerId !== null && !VIEWER_ID.test(viewerId))
        throw new ModuleError(400, 'invalid_viewer');
      notSelf(actor, viewerId);
      await lock(q, channelId);
      if (viewerId) {
        const had = await get(q, channelId, VKEY(viewerId));
        await writeDragonState(q, channelId, VKEY(viewerId), null, now);
        return { scope: 'viewer', viewer_id: viewerId, cleared: !!had, reason };
      }
      const cleared = await q.query<{ key: string }>(
        `delete from module_state where channel_id = $1 and module_id = 'dragon'
           and (key in ('last_at', 'prev') or key ~ '^cd_[0-9]+$') returning key`,
        [channelId],
      );
      return { scope: 'all', cleared: cleared.length, reason };
    },
  },
  // A pending request (not yet taken by Studio): failed → its Jetons back once, its turn back.
  annuler: {
    label: 'Annuler une demande en attente',
    permission: 'queue.cancel',
    async run(ctx, q, { channelId, input, actor, now }) {
      const i = objectOf(input);
      const reason = reasonOf(i);
      const row = (
        await q.query<{
          status: string;
          claimed_at: Date | null;
          module_id: string;
        }>(
          `select status, claimed_at, module_id from module_activity
            where activity_id = $1 and channel_id = $2 for update`,
          [String(i.activity_id ?? ''), channelId],
        )
      )[0];
      if (!row || row.module_id !== 'dragon')
        throw new ModuleError(404, 'activity_not_found');
      if (row.status !== 'queued') throw new ModuleError(409, 'not_pending');
      // Studio holds it (its lease): it may be applying it right now — never canceled AND applied.
      if (
        row.claimed_at &&
        now.getTime() - new Date(row.claimed_at).getTime() < 30_000
      )
        throw new ModuleError(409, 'being_applied');
      const out = await ctx.settle(
        q,
        String(i.activity_id),
        { status: 'failed', result: { canceled: true, reason } },
        (actor.display_name ?? actor.id).slice(0, 64),
      );
      return { activity_id: String(i.activity_id), status: out.status, reason };
    },
  },
  // Apply again a personalisation already paid (an extension purchase or a channel-points redemption): nobody is
  // debited, no cooldown taken; Studio applies it like any request (expired after 2 min, never refunded: free).
  rejouer: {
    label: 'Rejouer une personnalisation (sans débit)',
    permission: 'refund',
    async run(_ctx, q, { channelId, input, actor, now }) {
      const i = objectOf(input);
      const reason = reasonOf(i);
      // The client's intent key (the extension's dialog): a resent click replays the first answer, never a second
      // free application. Checked under the Dragon's lock, so two simultaneous sends make one replay.
      const key =
        typeof i.key === 'string' && /^[A-Za-z0-9_:-]{8,128}$/.test(i.key)
          ? i.key
          : null;
      if (key) {
        await lock(q, channelId);
        const prior = (
          await q.query<{
            activity_id: string;
            result: { palette?: unknown } | null;
            reason: string | null;
          }>(
            `select activity_id, result, reason from module_activity where channel_id = $1 and module_id = 'dragon'
               and action = 'rejouer' and input->>'replay_key' = $2`,
            [channelId, key],
          )
        )[0];
        if (prior)
          return {
            activity_id: prior.activity_id,
            palette: prior.result?.palette ?? null,
            reason: prior.reason,
            replayed: true,
          };
      }
      let palette: Record<string, string> | null = null;
      let viewer: { id: string | null; name: string | null } = {
        id: null,
        name: null,
      };
      if (typeof i.activity_id === 'string') {
        const row = (
          await q.query<{
            module_id: string;
            action: string;
            result: { palette?: Record<string, string> } | null;
            viewer_id: string | null;
            viewer_name: string | null;
          }>(
            `select module_id, action, result, viewer_id, viewer_name from module_activity
              where activity_id = $1 and channel_id = $2`,
            [i.activity_id, channelId],
          )
        )[0];
        if (!row || row.module_id !== 'dragon')
          throw new ModuleError(404, 'activity_not_found');
        palette = row.result?.palette ?? null;
        viewer = { id: row.viewer_id, name: row.viewer_name };
      } else if (typeof i.redemption_id === 'string') {
        const row = (
          await q.query<{
            actions: {
              interaction?: string;
              dragon?: string;
              palette?: Record<string, string>;
            }[];
            user_id: string;
            user_name: string;
          }>(
            `select actions, user_id, user_name from cp_redemptions
              where channel_id = $1 and source = 'twitch' and redemption_id = $2`,
            [channelId, i.redemption_id],
          )
        )[0];
        const act = row?.actions.find((a) => a.interaction === 'dragon_color');
        if (!row || !act?.dragon)
          throw new ModuleError(404, 'redemption_not_found');
        // The palette as the Core held it at reception (edited in Studio); an older redemption has only its name.
        const id = DragonColorId.safeParse(act.dragon);
        if (!act.palette && !id.success)
          throw new ModuleError(409, 'unknown_palette');
        palette = { ...(act.palette ?? dragonColorPalette(id.data!)) };
        viewer = { id: row.user_id, name: row.user_name };
      }
      if (!palette) throw new ModuleError(409, 'nothing_to_replay');
      notSelf(actor, viewer.id);
      const by = (actor.display_name ?? actor.id).slice(0, 64);
      const activityId = randomUUID();
      // A free queued request: Studio takes it like a purchase (module host claim/report), never debited.
      await q.query(
        `insert into module_activity (activity_id, channel_id, module_id, action, viewer_id, viewer_name, amount,
           status, input, result, created_at, updated_at, reason)
         values ($1, $2, 'dragon', 'rejouer', $3, $4, 0, 'queued', $5, $6, $7, $7, $8)`,
        [
          activityId,
          channelId,
          viewer.id,
          viewer.name,
          JSON.stringify({
            replay_of: i.activity_id ?? i.redemption_id,
            by,
            ...(key ? { replay_key: key } : {}),
          }),
          JSON.stringify({ palette, by: viewer.name ?? by, replay: true }),
          now,
          reason,
        ],
      );
      return { activity_id: activityId, palette, reason };
    },
  },
  // The channel points of a « Couleur Dragon » redemption back to the viewer, by Twitch (CANCELED): the moderators'
  // side of Studio's « Rembourser » (channel-points refundRedemption), with the permission of a Jetons refund. Once per
  // redemption (the status action's unique key: never a second refund, never after a fulfilment), only for a reward
  // Raptoru created (Twitch lets only its creator change its redemptions).
  rembourser_points: {
    label: 'Rembourser les points d’un rachat « Couleur Dragon »',
    permission: 'refund',
    async run(ctx, q, { channelId, input, actor }) {
      const i = objectOf(input);
      const reason = reasonOf(i);
      const id = typeof i.redemption_id === 'string' ? i.redemption_id : '';
      if (!/^[A-Za-z0-9-]{1,128}$/.test(id))
        throw new ModuleError(400, 'invalid_redemption');
      const row = (
        await q.query<{
          reward_id: string | null;
          user_id: string;
          twitch_status: string | null;
          actions: { interaction?: string }[];
        }>(
          `select reward_id, user_id, twitch_status, actions from cp_redemptions
            where channel_id = $1 and source = 'twitch' and redemption_id = $2 for update`,
          [channelId, id],
        )
      )[0];
      if (!row?.actions.some((a) => a.interaction === 'dragon_color'))
        throw new ModuleError(404, 'redemption_not_found');
      if (actor.via === 'extension' && row.user_id === actor.id)
        throw new ModuleError(403, 'self_refund');
      if (row.twitch_status === 'canceled')
        throw new ModuleError(409, 'already_refunded');
      const twitch = new CpTwitchActions(ctx.db, ctx.clock);
      if (!(await twitch.managed(q, channelId, row.reward_id)))
        throw new ModuleError(409, 'reward_not_managed');
      if (
        (await twitch.redemptionStatus(q, {
          channel_id: channelId,
          reward_id: row.reward_id!,
          redemption_id: id,
          status: 'CANCELED',
        })) === 'exists'
      ) {
        const asked = await twitch.ofRedemption(q, channelId, id);
        throw new ModuleError(
          409,
          asked?.payload.status === 'FULFILLED'
            ? 'already_fulfilled'
            : 'already_refunded',
        );
      }
      return { redemption_id: id, refund: 'queued', reason };
    },
  },
};
