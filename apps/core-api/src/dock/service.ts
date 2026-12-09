import { randomUUID } from 'node:crypto';
import type { Clock } from '../clock.js';
import { effectById } from '../chaos/catalog.js';
import type { Db, Queryable } from '../db/db.js';

// Dock OBS V1 (docs/OBS_DOCK.md) — a READ-ONLY projection of what Raptoru already recorded, for the OBS dock:
// - the projector reads the existing records (alert_events + their alert_items, cp_redemptions) and writes one
//   dock_activity row per source event. It never touches a module's transaction and never calls a module's handler:
//   it can be rebuilt at any time. A source that changes (alert played, redemption done) changes the row's version.
// - the change feed: every written / changed row takes the next `seq` of its channel, given under the channel row's
//   lock (dock_activity_channels … for update) held until commit — so seq order IS commit order, and a reader asking
//   « after N » never misses a row committed later with a smaller number (the trap of identity columns). Only the
//   projector writes it (one at a time per channel: the same lock).
// - the visual replay: a NEW alert item copied from the original's frozen variant and data, queued for the existing
//   alerts player. Never a new reception (no Roue du Sub, no loyalty, no economy, no chat), one replay at a time per
//   original, idempotent per click key; audited in dock_replays.

export const DOCK = {
  /** Routine scan: sources received within this window (statuses settle within minutes). */
  scanWindowMs: 24 * 3600_000,
  /** First scan of a channel by this Core: the whole history kept. */
  historyMs: 30 * 24 * 3600_000,
  /** The projector runs while someone reads the feed, and this long after the last read. */
  idleStopMs: 10 * 60_000,
  scanEveryMs: 1_500,
  /** Long-poll: the longest a feed read waits for something new. */
  maxWaitMs: 20_000,
  maxLimit: 200,
} as const;

export class DockError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

export type ActivityKind = 'alert' | 'channel_points' | 'interaction';

export interface ActivityRow {
  activity_key: string;
  kind: ActivityKind;
  type: string;
  occurred_at: string;
  data: Record<string, unknown>;
  state: Record<string, unknown>;
  seq: number;
}

interface Projected {
  activity_key: string;
  kind: ActivityKind;
  type: string;
  occurred_at: Date;
  data: Record<string, unknown>;
  state: Record<string, unknown>;
  version: string;
}

/** The display fields of an alert event (validated at reception: AlertEventInput). Never the whole payload. */
const ALERT_FIELDS = [
  'actor',
  'anonymous',
  'recipient',
  'count',
  'community_gift_id',
  'tier',
  'months',
  'bits',
  'viewers',
  'amount',
  'provider',
  'message',
] as const;

const pick = (o: Record<string, unknown>, keys: readonly string[]) =>
  Object.fromEntries(
    keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]),
  );

const iso = (d: Date | string) => new Date(d).toISOString();

/** An alert's actor with its cached picture, when there is one (the picture never replaces anything else). */
const withAvatar = (actor: unknown, avatar: string | null) =>
  actor && typeof actor === 'object' && avatar
    ? { actor: { ...(actor as Record<string, unknown>), avatar } }
    : {};

const HALLOWEEN_SOURCE = `         union all
         -- Halloween (docs/HALLOWEEN.md): a purchase exists for the dock only once its effect STARTED on the streamer's
         -- screen, plus the shop's reveal delay (dock_reveal_ms, default 5 s): nothing before (no row, so no count,
         -- filter, notification or history can tell it in advance); never one that did not play (refused, refunded
         -- before it started). Its time is its start; its seq the reveal's (the others are never held back).
         select 'ix:halloween:' || p.purchase_id, 'halloween', p.started_at, p.viewer_id, p.viewer_name, p.status,
           p.refund_status, null, p.label,
           jsonb_build_object('item_id', p.item_id, 'item_kind', p.item_kind, 'price', p.price, 'error', p.error),
           concat_ws('|', p.status, p.refund_status)
         from event_shop_purchases p
         left join event_shop_settings es on es.channel_id = p.channel_id
         where p.channel_id = $1 and p.started_at is not null and p.started_at >= $2
           and p.started_at <= $3::timestamptz
             - coalesce((es.rules->>'dock_reveal_ms')::bigint, 5000) * interval '1 millisecond'
`;

/**
 * Chaos V2 (docs/chaos/CONTRAT_LOT2.md): an effect bought from the extension — ONE row per purchase, its state following
 * the real request (waiting, playing, played, interrupted, not played), the refund on top. The engine ends a full
 * effect with the code `duration`; any other end (a breakdown, STOP ALL, moderation) is an interruption. Read only.
 */
const CHAOS_SOURCE = `         union all
         select 'ix:chaos:' || c.id, 'chaos', c.created_at, c.viewer_id, c.viewer_name,
           case
             when c.status in ('queued', 'claimed') then 'chaos_queued'
             when c.status = 'started' then 'chaos_playing'
             when c.status = 'ended' and coalesce(c.code, 'duration') = 'duration' then 'chaos_played'
             when c.status = 'ended' then 'chaos_interrupted'
             else 'chaos_unplayed' end,
           c.refund_status, null, c.effect,
           jsonb_build_object('choice', c.choice, 'duration_ms', c.duration_ms, 'price', c.price, 'payment', c.payment),
           concat_ws('|', c.status, coalesce(c.code, '-'), c.refund_status)
         from chaos_requests c where c.channel_id = $1 and c.created_at >= $2
`;

/**
 * Dragon (docs/DRAGON_OVERLAY.md): a colour change bought from the extension, ONLY once Studio applied it (`done`):
 * never a refused, waiting or failed request, never a moderator's free replay (`rejouer`). The redemption of the
 * channel-point reward is already its own row (pointsChanges). Shown as « Pseudo · Couleur Dragon »: the dock page
 * (Studio 0.1.51) has no Dragon family, so the line is drawn as a reward of that title (one stable id, hideable alone).
 */
const DRAGON_SOURCE = `         union all
         select 'ix:dragon:' || d.activity_id, 'dragon', d.created_at, d.viewer_id, d.viewer_name, 'completed',
           null, null, null, null, 'completed'
         from module_activity d where d.channel_id = $1 and d.module_id = 'dragon' and d.action = 'appliquer'
           and d.status = 'done' and d.created_at >= $2
`;
export const DOCK_DRAGON_REWARD = {
  id: 'raptoru:dragon-extension',
  title: 'Couleur Dragon',
};

export class DockActivityService {
  private readonly waiters = new Map<string, Set<() => void>>();
  private readonly loops = new Map<
    string,
    {
      timer: ReturnType<typeof setInterval>;
      lastRead: number;
      scanned: boolean;
    }
  >();
  private readonly scanning = new Map<string, Promise<number>>();
  private avatars: { ensure(ids: string[]): Promise<unknown> } | null = null;

  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly opts: { autoScan?: boolean } = {},
  ) {}

  private now() {
    return this.clock.now();
  }

  /**
   * V1.2 — the Twitch profile pictures cache (raffle-lab/avatars.ts, the one Votekick uses): after a scan, the viewers
   * projected without a picture are asked for in the background (at most 100, never awaited; the cache's own TTLs
   * bound the calls). A picture found later changes the row's version: the row comes back in the feed with it.
   */
  attachAvatars(cache: { ensure(ids: string[]): Promise<unknown> }) {
    this.avatars = cache;
  }

  // --- the projector ---------------------------------------------------------------------------------------------

  /**
   * Projects what changed since the last scan (one at a time per channel). Returns how many rows were written. The
   * first scan of a channel covers the whole kept history; the next ones the recent window.
   */
  scan(channelId: string, opts: { full?: boolean } = {}): Promise<number> {
    const running = this.scanning.get(channelId);
    if (running) return running.then(() => this.scan(channelId, opts));
    const run = this.scanOnce(channelId, opts.full ?? false).finally(() =>
      this.scanning.delete(channelId),
    );
    this.scanning.set(channelId, run);
    return run;
  }

  private async scanOnce(channelId: string, full: boolean) {
    const since = new Date(
      this.now().getTime() - (full ? DOCK.historyMs : DOCK.scanWindowMs),
    );
    let missing: string[] = [];
    const written = await this.db.tx(async (q) => {
      await q.query(
        'insert into dock_activity_channels (channel_id) values ($1) on conflict do nothing',
        [channelId],
      );
      // The channel's lock, held until commit: the seq given below follow the commit order (header).
      const seq0 = Number(
        (
          await q.query<{ seq: string }>(
            'select seq from dock_activity_channels where channel_id = $1 for update',
            [channelId],
          )
        )[0]!.seq,
      );
      const changed = [
        ...(await this.alertChanges(q, channelId, since)),
        ...(await this.pointsChanges(q, channelId, since)),
        ...(await this.interactionChanges(q, channelId, since)),
      ].sort(
        (a, b) =>
          a.occurred_at.getTime() - b.occurred_at.getTime() ||
          a.activity_key.localeCompare(b.activity_key),
      );
      let seq = seq0;
      const now = this.now();
      for (const p of changed) {
        seq += 1;
        await q.query(
          `insert into dock_activity (channel_id, activity_key, kind, type, occurred_at, data, state, version, seq,
             updated_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           on conflict (channel_id, activity_key) do update set data = excluded.data, state = excluded.state,
             version = excluded.version, seq = excluded.seq, updated_at = excluded.updated_at`,
          [
            channelId,
            p.activity_key,
            p.kind,
            p.type,
            p.occurred_at,
            JSON.stringify(p.data),
            JSON.stringify(p.state),
            p.version,
            seq,
            now,
          ],
        );
      }
      if (seq !== seq0)
        await q.query(
          'update dock_activity_channels set seq = $2 where channel_id = $1',
          [channelId, seq],
        );
      // Retention: older than the kept history, a few at a time (never a big delete in the middle of a live).
      await q.query(
        `delete from dock_activity where ctid in (select ctid from dock_activity where channel_id = $1
           and occurred_at < $2 limit 200)`,
        [channelId, new Date(this.now().getTime() - DOCK.historyMs)],
      );
      missing = [
        ...new Set(
          changed
            .map((p) => p.data.actor as { id?: unknown; avatar?: unknown })
            .filter((a) => a && typeof a.id === 'string' && a.id && !a.avatar)
            .map((a) => a.id as string),
        ),
      ].slice(0, 100);
      return changed.length;
    });
    if (written) this.wake(channelId);
    if (missing.length && this.avatars)
      void this.avatars.ensure(missing).catch(() => {});
    return written;
  }

  /** Alert events whose projection is missing or out of date (outcome, the alert's status, its replays). */
  private async alertChanges(q: Queryable, channelId: string, since: Date) {
    const rows = await q.query<{
      key: string;
      type: string;
      payload: Record<string, unknown>;
      outcome: string;
      received_at: Date;
      alert_id: string | null;
      alert_status: string | null;
      failure: { code?: string } | null;
      replay_alert_id: string | null;
      replay_status: string | null;
      replays: number;
      avatar: string | null;
      version: string;
    }>(
      `with src as (
         select 'alert:' || e.source || ':' || e.source_event_id as key, e.type, e.payload, e.outcome, e.received_at,
           e.alert_id, i.status as alert_status, i.failure,
           r.replay_alert_id, ri.status as replay_status,
           (select count(*)::int from dock_replays x where x.original_alert_id = e.alert_id) as replays,
           av.url as avatar
         from alert_events e
         left join alert_items i on i.alert_id = e.alert_id
         left join lab_viewer_avatars av on av.viewer_id = e.payload->'actor'->>'id' and av.status = 'ok'
         left join lateral (select replay_alert_id from dock_replays d where d.original_alert_id = e.alert_id
           order by requested_at desc limit 1) r on true
         left join alert_items ri on ri.alert_id = r.replay_alert_id
         where e.channel_id = $1 and e.received_at >= $2
       )
       select src.*, concat_ws('|', src.outcome, coalesce(src.alert_status, '-'), coalesce(src.replay_status, '-'),
         src.replays, coalesce(src.avatar, '-')) as version
       from src left join dock_activity a on a.channel_id = $1 and a.activity_key = src.key
       where a.version is distinct from concat_ws('|', src.outcome, coalesce(src.alert_status, '-'),
         coalesce(src.replay_status, '-'), src.replays, coalesce(src.avatar, '-'))
       order by src.received_at, src.key limit 2000`,
      [channelId, since],
    );
    return rows.map((r): Projected => ({
      activity_key: r.key,
      kind: 'alert',
      type: r.type,
      occurred_at: new Date(
        typeof r.payload.occurred_at === 'string'
          ? r.payload.occurred_at
          : r.received_at,
      ),
      data: {
        ...pick(r.payload, ALERT_FIELDS),
        ...withAvatar(r.payload.actor, r.avatar),
        source: r.payload.source,
      },
      state: {
        outcome: r.outcome,
        alert_id: r.alert_id,
        alert_status: r.alert_status,
        failure: r.failure?.code ?? null,
        replay: r.replay_alert_id
          ? {
              alert_id: r.replay_alert_id,
              status: r.replay_status,
              count: r.replays,
            }
          : null,
      },
      version: r.version,
    }));
  }

  /** Channel points redemptions whose projection is missing or out of date (Raptoru's status, Twitch's status). */
  private async pointsChanges(q: Queryable, channelId: string, since: Date) {
    const rows = await q.query<{
      key: string;
      source: string;
      reward_id: string;
      reward_title: string;
      reward_cost: number;
      user_id: string;
      user_login: string;
      user_name: string;
      user_input: string | null;
      twitch_status: string | null;
      redeemed_at: Date;
      status: string;
      reason: string | null;
      avatar: string | null;
      version: string;
    }>(
      `with src as (
         select 'cp:' || c.source || ':' || c.redemption_id as key, c.*, av.url as avatar,
           concat_ws('|', c.status, coalesce(c.twitch_status, '-'), coalesce(c.reason, '-'), md5(c.results::text),
             coalesce(av.url, '-')) as version
         from cp_redemptions c
         left join lab_viewer_avatars av on av.viewer_id = c.user_id and av.status = 'ok'
         where c.channel_id = $1 and c.received_at >= $2
       )
       select src.* from src left join dock_activity a on a.channel_id = $1 and a.activity_key = src.key
       where a.version is distinct from src.version
       order by src.received_at, src.key limit 2000`,
      [channelId, since],
    );
    return rows.map((r): Projected => ({
      activity_key: r.key,
      kind: 'channel_points',
      type: 'reward',
      occurred_at: new Date(r.redeemed_at),
      data: {
        actor: {
          id: r.user_id,
          login: r.user_login,
          name: r.user_name,
          ...(r.avatar ? { avatar: r.avatar } : {}),
        },
        reward: { id: r.reward_id, title: r.reward_title, cost: r.reward_cost },
        ...(r.user_input ? { message: r.user_input } : {}),
        source: r.source,
      },
      state: {
        status: r.status,
        reason: r.reason,
        twitch_status: r.twitch_status,
      },
      version: r.version,
    }));
  }

  /**
   * V1.1 — Raptoru's own interactions, from their canonical tables (one row per business trigger, updated in place;
   * never a second activity for a status change): Bonk (each shot of a salve is its own row, with its volley), the
   * Soundboard (the sound's name), TTS (its text, cut, and its review), Tombola entries, `!rb` Random Bans. What channel
   * points paid (a sound, a Random Ban) is already its redemption: never a second activity. Read only, like the rest of the projection.
   */
  /** A module's table exists (its migration may land just after a deploy starts): checked until it does. */
  private readonly present = new Set<string>();
  private async has(q: Queryable, table: string) {
    if (!this.present.has(table)) {
      const t = (
        await q.query<{ t: string | null }>(
          'select to_regclass($1)::text as t',
          [table],
        )
      )[0]?.t;
      if (t != null) this.present.add(table);
    }
    return this.present.has(table);
  }

  private async interactionChanges(
    q: Queryable,
    channelId: string,
    since: Date,
  ) {
    const halloween = (await this.has(q, 'event_shop_purchases'))
      ? HALLOWEEN_SOURCE
      : '';
    const chaos = (await this.has(q, 'chaos_requests')) ? CHAOS_SOURCE : '';
    const dragon = (await this.has(q, 'module_activity')) ? DRAGON_SOURCE : '';
    const rows = await q.query<{
      key: string;
      type: string;
      created_at: Date;
      viewer_id: string;
      viewer_name: string;
      status: string;
      refund_status: string | null;
      review_status: string | null;
      detail: string | null;
      extra: Record<string, unknown> | null;
      avatar: string | null;
      version: string;
    }>(
      `with src as (
         select 'ix:bonk:' || b.interaction_id as key, 'bonk' as type, b.created_at, b.viewer_id,
           b.viewer_display_name as viewer_name, b.status, b.refund_status, null::text as review_status,
           b.emote_glyph as detail,
           jsonb_build_object('emote_url', b.emote_url, 'volley_id', b.volley_id, 'volley_index', b.volley_index, 'volley_count', b.volley_count,
             'error', b.error->>'code') as extra,
           concat_ws('|', b.status, b.refund_status) as version
         from bonk_lab_interactions b where b.channel_id = $1 and b.created_at >= $2
         union all
         select 'ix:soundboard:' || s.interaction_id, 'soundboard', s.created_at, s.viewer_id, s.viewer_display_name,
           s.status, s.refund_status, null, s.sound_label, jsonb_build_object('sound_id', s.sound_id),
           concat_ws('|', s.status, s.refund_status)
         from sound_lab_interactions s where s.channel_id = $1 and s.source <> 'channel_points' and s.created_at >= $2
         union all
         select 'ix:tts:' || t.interaction_id, 'tts', t.created_at, t.viewer_id, t.viewer_display_name, t.status,
           t.refund_status, t.review_status, left(t.message, 500), null,
           concat_ws('|', t.status, t.refund_status, t.review_status)
         from tts_lab_interactions t where t.channel_id = $1 and t.created_at >= $2
         union all
         select 'ix:raffle:' || e.entry_id, 'raffle', e.created_at, e.viewer_id, e.viewer_display_name, 'completed',
           null, null, null, null, 'completed'
         from lab_raffle_entries e where e.channel_id = $1 and e.created_at >= $2
         union all
         select 'ix:random_ban:' || r.request_id, 'random_ban', r.created_at, r.buyer_id, r.buyer_name, r.status,
           r.refund, null, r.target_name,
           jsonb_build_object('streamer_mute', coalesce(r.reason like 'streamer_mute%', false)),
           concat_ws('|', r.status, r.refund, coalesce(r.target_id, '-'), coalesce(r.reason, '-'))
         from rb_requests r where r.channel_id = $1 and r.source = 'chat' and r.created_at >= $2
         union all
         -- Music Hub V2 (docs/music/MUSIC_HUB_STATE.md): a song request from the extension (paid in Jetons) — ONE row
         -- whose status follows the request (received, queued, playing, played, withdrawn, removed, skipped, failed).
         -- A request paid with channel points is already its redemption (never a second activity).
         select 'ix:music:' || m.request_id, 'music', m.received_at, m.viewer_id, m.viewer_name,
           case m.state
             when 'RECEIVED' then 'music_received' when 'SEARCHING' then 'music_received'
             when 'QUEUED' then 'music_queued' when 'PLAYING' then 'music_playing' when 'PLAYED' then 'music_played'
             when 'CANCELED' then 'music_canceled' when 'REMOVED_BY_MOD' then 'music_removed'
             when 'SKIPPED' then 'music_skipped' when 'UNKNOWN' then 'music_unknown' else 'music_failed' end,
           m.refund_status, null, m.track->>'title',
           jsonb_build_object('artists', m.track->'artists', 'price', m.price_tokens, 'reason', m.reason),
           concat_ws('|', m.state, coalesce(m.refund_status, '-'), coalesce(m.track->>'id', '-'))
         from spotify_requests m where m.channel_id = $1 and m.source = 'extension' and m.received_at >= $2
${halloween}${chaos}${dragon}       )
       select src.key, src.type, src.created_at, src.viewer_id, src.viewer_name, src.status, src.refund_status,
         src.review_status, src.detail, src.extra, av.url as avatar,
         concat_ws('|', src.version, coalesce(av.url, '-')) as version
       from src
       left join lab_viewer_avatars av on av.viewer_id = src.viewer_id and av.status = 'ok'
       left join dock_activity a on a.channel_id = $1 and a.activity_key = src.key
       where a.version is distinct from concat_ws('|', src.version, coalesce(av.url, '-'))
       order by src.created_at, src.key limit 2000`,
      [channelId, since, ...(halloween ? [this.now()] : [])],
    );
    return rows.map((r): Projected => {
      const actor = {
        id: r.viewer_id,
        name: r.viewer_name,
        ...(r.avatar ? { avatar: r.avatar } : {}),
      };
      const x = r.extra ?? {};
      const data: Record<string, unknown> =
        r.type === 'bonk'
          ? {
              actor,
              emote: { glyph: r.detail, url: x.emote_url },
              ...(x.volley_id
                ? {
                    volley: {
                      id: x.volley_id,
                      index: x.volley_index,
                      count: x.volley_count,
                    },
                  }
                : {}),
            }
          : r.type === 'soundboard'
            ? { actor, sound: { id: x.sound_id, label: r.detail } }
            : r.type === 'tts'
              ? { actor, message: r.detail }
              : r.type === 'halloween'
                ? {
                    actor,
                    effect: {
                      id: x.item_id,
                      label: r.detail,
                      kind: x.item_kind,
                      price: x.price,
                    },
                  }
                : r.type === 'random_ban'
                  ? {
                      actor,
                      ...(r.detail ? { target: r.detail } : {}),
                      streamer_mute: !!x.streamer_mute,
                    }
                  : r.type === 'chaos'
                    ? {
                        actor,
                        effect: {
                          id: r.detail,
                          label: effectById(r.detail ?? '')?.label ?? r.detail,
                        },
                        choice: x.choice ?? {},
                        duration_s: Number(x.duration_ms ?? 0) / 1000,
                        price: typeof x.price === 'number' ? x.price : null,
                        payment: x.payment ?? null,
                      }
                    : r.type === 'music'
                      ? {
                          actor,
                          track: r.detail
                            ? {
                                title: r.detail,
                                artists: Array.isArray(x.artists)
                                  ? x.artists
                                  : [],
                              }
                            : null,
                          price: typeof x.price === 'number' ? x.price : null,
                        }
                      : { actor };
      if (r.type === 'dragon')
        return {
          activity_key: r.key,
          kind: 'interaction',
          type: 'reward',
          occurred_at: new Date(r.created_at),
          data: {
            actor,
            reward: { ...DOCK_DRAGON_REWARD },
            origin: 'extension',
          },
          state: { status: r.status, refund_status: null },
          version: r.version,
        };
      return {
        activity_key: r.key,
        kind: 'interaction',
        type: r.type,
        occurred_at: new Date(r.created_at),
        data,
        state: {
          status: r.status,
          refund_status: r.refund_status,
          ...(r.review_status && r.review_status !== 'none'
            ? { review_status: r.review_status }
            : {}),
          ...(x.error ? { error: x.error } : {}),
        },
        version: r.version,
      };
    });
  }

  // --- the feed ----------------------------------------------------------------------------------------------------

  private toRow(r: {
    activity_key: string;
    kind: ActivityKind;
    type: string;
    occurred_at: Date;
    data: Record<string, unknown>;
    state: Record<string, unknown>;
    seq: string | number;
  }): ActivityRow {
    return {
      activity_key: r.activity_key,
      kind: r.kind,
      type: r.type,
      occurred_at: iso(r.occurred_at),
      data: r.data,
      state: r.state,
      seq: Number(r.seq),
    };
  }

  private async cursor(q: Queryable, channelId: string) {
    return Number(
      (
        await q.query<{ seq: string }>(
          'select seq from dock_activity_channels where channel_id = $1',
          [channelId],
        )
      )[0]?.seq ?? 0,
    );
  }

  /**
   * The most recent activities (newest first) and the cursor to follow the changes from: both read in one snapshot,
   * so « recent, then changes after cursor » leaves no gap. `before` (the last row's time and seq) pages back.
   */
  async recent(
    channelId: string,
    o: { limit?: number; before?: { at: string; seq: number } } = {},
  ) {
    this.touch(channelId);
    const limit = Math.min(Math.max(o.limit ?? 100, 1), DOCK.maxLimit);
    return this.db.tx(async (q) => {
      await q
        .query('set transaction isolation level repeatable read')
        .catch(() => {});
      const cursor = await this.cursor(q, channelId);
      const rows = await q.query<Parameters<DockActivityService['toRow']>[0]>(
        `select activity_key, kind, type, occurred_at, data, state, seq from dock_activity
         where channel_id = $1 and ($2::timestamptz is null or (occurred_at, seq) < ($2, $4))
         order by occurred_at desc, seq desc limit $3`,
        [channelId, o.before?.at ?? null, limit, o.before?.seq ?? 0],
      );
      return {
        cursor,
        activities: rows.map((r) => this.toRow(r)),
        more: rows.length === limit,
      };
    });
  }

  /**
   * The changes after `after` (commit order), waiting up to `waitMs` for one when there is none yet (long-poll).
   * `reset`: the cursor is ahead of this channel's (another database, a rebuild) — start again from recent().
   */
  async changes(
    channelId: string,
    o: { after: number; limit?: number; waitMs?: number },
  ): Promise<{ cursor: number; activities: ActivityRow[]; reset?: true }> {
    this.touch(channelId);
    const limit = Math.min(Math.max(o.limit ?? 100, 1), DOCK.maxLimit);
    const read = async () => {
      const cursor = await this.cursor(this.db, channelId);
      if (o.after > cursor)
        return { cursor, activities: [], reset: true as const };
      const rows = await this.db.query<
        Parameters<DockActivityService['toRow']>[0]
      >(
        `select activity_key, kind, type, occurred_at, data, state, seq from dock_activity
         where channel_id = $1 and seq > $2 order by seq limit $3`,
        [channelId, o.after, limit],
      );
      const activities = rows.map((r) => this.toRow(r));
      return {
        cursor: activities.length
          ? activities.at(-1)!.seq
          : Math.max(o.after, 0),
        activities,
      };
    };
    const first = await read();
    const wait = Math.min(Math.max(o.waitMs ?? 0, 0), DOCK.maxWaitMs);
    if (first.activities.length || first.reset || !wait) return first;
    await new Promise<void>((resolve) => {
      const set = this.waiters.get(channelId) ?? new Set();
      this.waiters.set(channelId, set);
      const done = () => {
        clearTimeout(timer);
        set.delete(done);
        resolve();
      };
      const timer = setTimeout(done, wait);
      timer.unref?.();
      set.add(done);
    });
    return read();
  }

  private wake(channelId: string) {
    for (const w of [...(this.waiters.get(channelId) ?? [])]) w();
  }

  /** Someone reads this channel: keep its projector running (first time: a full scan of the kept history). */
  private touch(channelId: string) {
    if (this.opts.autoScan === false) return;
    const loop = this.loops.get(channelId);
    if (loop) {
      loop.lastRead = Date.now();
      return;
    }
    const entry = {
      lastRead: Date.now(),
      scanned: false,
      timer: setInterval(() => {
        if (Date.now() - entry.lastRead > DOCK.idleStopMs) {
          clearInterval(entry.timer);
          this.loops.delete(channelId);
          return;
        }
        void this.scan(channelId, { full: !entry.scanned })
          .then(() => (entry.scanned = true))
          .catch((e) =>
            console.error(
              '[dock] scan failed',
              channelId,
              (e as Error).message,
            ),
          );
      }, DOCK.scanEveryMs),
    };
    entry.timer.unref?.();
    this.loops.set(channelId, entry);
  }

  /** Tests / shutdown. */
  stop() {
    for (const l of this.loops.values()) clearInterval(l.timer);
    this.loops.clear();
    for (const set of this.waiters.values()) for (const w of [...set]) w();
  }

  // --- the visual replay -------------------------------------------------------------------------------------------

  /**
   * Replays an alert's ANIMATION: a new item of the alerts queue with the original's frozen variant and data, played by
   * the existing player like any alert. Never a new reception: no Roue du Sub, loyalty, wallet, chat or any handler.
   * - `replayKey` (the click): the same key again returns the same replay (double click, retried request);
   * - one replay at a time per original: while one waits or plays, a new key gets that one back (`already_pending`);
   * - refused while the original itself has not played yet, and for an event with no animation (absorbed, below the
   *   threshold) — nothing to replay.
   */
  async replayAlert(channelId: string, alertId: string, replayKey: string) {
    const out = await this.db.tx(async (q) => {
      // The alerts claim lock of the channel: a replay and a claim never interleave.
      await q.query(
        'insert into alert_channels (channel_id) values ($1) on conflict do nothing',
        [channelId],
      );
      await q.query(
        'select 1 from alert_channels where channel_id = $1 for update',
        [channelId],
      );
      const done = (
        await q.query<{
          original_alert_id: string;
          replay_alert_id: string;
          channel_id: string;
        }>(
          'select original_alert_id, replay_alert_id, channel_id from dock_replays where replay_key = $1',
          [replayKey],
        )
      )[0];
      if (done) {
        if (done.original_alert_id !== alertId || done.channel_id !== channelId)
          throw new DockError(409, 'replay_key_reused');
        return { replay_alert_id: done.replay_alert_id, created: false };
      }
      const original = (
        await q.query<{
          alert_id: string;
          type: string;
          family: string;
          variant_id: string;
          variant: unknown;
          data: unknown;
          priority: number;
          status: string;
        }>(
          `select i.alert_id, i.type, i.family, i.variant_id, i.variant, i.data, i.priority, i.status
           from alert_items i join alert_events e on e.alert_id = i.alert_id
           where i.alert_id = $1 and i.channel_id = $2`,
          [alertId, channelId],
        )
      )[0];
      if (!original) throw new DockError(404, 'alert_not_replayable');
      if (['queued', 'claimed', 'playing'].includes(original.status))
        throw new DockError(409, 'original_not_played_yet');
      const pending = (
        await q.query<{ replay_alert_id: string }>(
          `select d.replay_alert_id from dock_replays d join alert_items i on i.alert_id = d.replay_alert_id
           where d.original_alert_id = $1 and i.status in ('queued', 'claimed', 'playing')
           order by d.requested_at desc limit 1`,
          [alertId],
        )
      )[0];
      if (pending)
        return {
          replay_alert_id: pending.replay_alert_id,
          created: false,
          already_pending: true,
        };
      const replayId = randomUUID();
      const now = this.now();
      await q.query(
        `insert into alert_items (alert_id, channel_id, type, family, variant_id, variant, data, priority, status,
           created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, 'queued', $9)`,
        [
          replayId,
          channelId,
          original.type,
          original.family,
          original.variant_id,
          JSON.stringify(original.variant),
          JSON.stringify(original.data),
          original.priority,
          now,
        ],
      );
      await q.query(
        `insert into dock_replays (replay_key, channel_id, original_alert_id, replay_alert_id, requested_at)
         values ($1, $2, $3, $4, $5)`,
        [replayKey, channelId, alertId, replayId, now],
      );
      return { replay_alert_id: replayId, created: true };
    });
    // The dock shows « replay queued » at once.
    await this.scan(channelId).catch(() => {});
    return out;
  }
}
