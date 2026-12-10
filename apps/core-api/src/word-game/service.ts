import { randomUUID } from 'node:crypto';
import type {
  LabChatMessage,
  WordGameAction,
  WordGameActiveWord,
  WordGameRecentWin,
  WordGameState,
  WordGameWinEvent,
} from '@raptoru/schemas';
import type { Clock } from '../clock.js';
import {
  insertWordGameSteps,
  type WordGameStepDraft,
} from '../commands/steps.js';
import type { Db, Queryable } from '../db/db.js';
import { type EconomyPort, labEconomy } from '../economy/economy.js';
import { CurrencyCreditError } from '../raffle-lab/currencies.js';
import {
  type ChannelSession,
  liveChannelSession,
} from '../stream/channel-sessions.js';
import { loadWordBank } from './bank.js';
import * as R from './rules.js';

// Jeu des mots V1 (Lab) — the canonical service (docs/WORD_GAME_PARITY.md). Pure rules: rules.ts (Lot 1);
// chat output: cmd_steps origin word_game (Lot 2); live session: the single reader liveChannelSession
// (read only: the session is opened / closed by the stream events and the Studio simulation, whatever
// the Tombola configuration); winnings: the Lab test wallet (Jetons).
//
// - The game runs only while a session is open. A new session starts with zero active word, an empty
//   streak and the cycle on (first word 5–15 min later); the active words of other sessions are
//   abandoned. A restart (Core / Studio) or a reconnection within the SAME session restores everything.
// - One winning message = one transaction under the channel row lock: words found, streak / breaker /
//   announcer, ONE Wallet credit (key jdm:<channel>:<message_id>), finds, chat messages. A replayed
//   message_id changes nothing; a plain message offline or without an active word writes nothing.

export class WordGameError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    detail?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code);
  }
}

interface ChannelRow {
  channel_id: string;
  session_id: string | null;
  stopped: boolean;
  next_word_at: Date | null;
  streak_holder_id: string | null;
  streak_holder_name: string | null;
  streak_count: number;
  announced_streak: number;
  announced_user_id: string | null;
  mots_at: Date | null;
  /** Refonte H8 (columns added by 20261121140000_word_game_settings_lab.sql). */
  enabled: boolean;
  interval_min_s: number;
  interval_max_s: number;
}

interface WordRow {
  occurrence_id: string;
  word: string;
  shuffled: string;
  golden: boolean;
  source: 'cycle' | 'manual';
  created_at: Date;
}

const toActive = (w: WordRow): R.ActiveWord => ({
  occurrenceId: w.occurrence_id,
  word: w.word,
  shuffled: w.shuffled,
  golden: w.golden,
  createdAt: new Date(w.created_at).getTime(),
});

const streakOf = (row: ChannelRow | undefined, live: ChannelSession | null) =>
  row && live && row.session_id === live.session_id && row.streak_holder_id
    ? {
        holderId: row.streak_holder_id,
        holderName: row.streak_holder_name,
        count: row.streak_count,
      }
    : R.EMPTY_STREAK;

export type WordGameChatOutcome =
  'ignored' | 'word_game_win' | 'word_game_command';

export class WordGameService {
  private readonly bank: readonly string[];
  /** Committed wins listeners (the OBS sound events stream). */
  private readonly winListeners = new Set<(w: WordGameWinEvent) => void>();
  /** Committed changes a viewer can see (the extension's long-poll). */
  private readonly changeListeners = new Set<(channelId: string) => void>();
  /** The last streak phrase announced per channel (its tier and variant): the next one differs. Memory only. */
  private readonly lastStreakPhrase = new Map<
    string,
    { tier: number; variant: number }
  >();

  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly rng: R.Rng = Math.random,
    bank?: readonly string[],
    /** Winnings (Lab wallet by default; the canonical Wallet once P1-001 lot 2 wires it). */
    private readonly economy: EconomyPort = labEconomy,
  ) {
    this.bank = bank ?? loadWordBank();
  }

  /**
   * Called after a committed change a viewer can see (a word found, a new word, a Studio action) with the channel id;
   * returns the unsubscribe. A bare « changed »: the extension's long-poll (viewer-state.ts) re-reads the projection.
   */
  onChange(listener: (channelId: string) => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  private changed(channelId: string) {
    for (const listener of this.changeListeners)
      try {
        listener(channelId);
      } catch {
        /* a broken listener never fails the game */
      }
  }

  /** Called once per committed winning message (never for a replay or a rollback); returns the unsubscribe. */
  onWin(listener: (w: WordGameWinEvent) => void): () => void {
    this.winListeners.add(listener);
    return () => this.winListeners.delete(listener);
  }

  // --- chat (§§ 11, 17, 21, 22) ---------------------------------------------------------------------

  /** One chat message (plain or command). Never sends to Twitch: chat answers become cmd_steps. */
  async chat(
    msg: LabChatMessage,
  ): Promise<{ outcome: WordGameChatOutcome; replayed?: boolean }> {
    const command = msg.text.trim().toLowerCase();
    const isMots = command === '!mots';
    const isStreak = command === '!streakmot';
    // Cheap read path: a plain message offline or without any active word writes nothing.
    if (!isMots && !isStreak) {
      const live = await liveChannelSession(this.db, msg.channel_id);
      if (!live) return { outcome: 'ignored' };
      if (await this.won(this.db, msg))
        return { outcome: 'word_game_win', replayed: true };
      const active = await this.activeWords(
        this.db,
        msg.channel_id,
        live.session_id,
      );
      if (!R.matchWords(msg.text, active.map(toActive)).length)
        return { outcome: 'ignored' };
    }
    let wonAt = null as Date | null; // set inside the transaction when this message wins
    const result = await this.db.tx(async (q) => {
      const now = this.clock.now();
      if (await this.won(q, msg))
        return { outcome: 'word_game_win' as const, replayed: true };
      const { row, live } = await this.enter(q, msg.channel_id, now);
      let outcome: WordGameChatOutcome = 'ignored';
      if (live && (await this.win(q, row, live, msg, now))) {
        outcome = 'word_game_win';
        wonAt = now;
      }
      if (isMots && (await this.mots(q, row, live, msg, now)))
        outcome = outcome === 'ignored' ? 'word_game_command' : outcome;
      if (isStreak) {
        const fresh = (await this.channelRow(q, msg.channel_id))!;
        await insertWordGameSteps(q, {
          channelId: msg.channel_id,
          now,
          drafts: [
            {
              idempotencyKey: `jdm:cmd:${msg.message_id}`,
              mode: 'announce',
              text: R.streakmotText(streakOf(fresh, live)),
            },
          ],
        });
        if (outcome === 'ignored') outcome = 'word_game_command';
      }
      return { outcome };
    });
    // After the commit only: a rolled back message (refused credit…) has thrown before this point.
    if (wonAt) {
      this.changed(msg.channel_id);
      const event: WordGameWinEvent = {
        channel_id: msg.channel_id,
        message_id: msg.message_id,
        created_at: wonAt.toISOString(),
      };
      for (const listener of this.winListeners)
        try {
          listener(event);
        } catch {
          /* a broken listener never fails the chat message */
        }
    }
    return result;
  }

  /** Words found by this message, if any: everything in one go (§§ 4–10, 12.3–12.6, 21, 22). */
  private async win(
    q: Queryable,
    row: ChannelRow,
    live: ChannelSession,
    msg: LabChatMessage,
    now: Date,
  ): Promise<boolean> {
    const words = await this.activeWords(
      q,
      msg.channel_id,
      live.session_id,
      true,
    );
    const chatter = {
      id: msg.chatter.id,
      displayName: msg.chatter.display_name,
    };
    const out = R.evaluateMessage({
      message: msg.text,
      chatter,
      now: now.getTime(),
      active: words.map(toActive),
      streak: streakOf(row, live),
    });
    if (!out) return false;
    for (const f of out.finds)
      await q.query(
        `update word_game_words set status = 'found', found_at = $2, ended_at = $2, found_by_viewer_id = $3,
           found_message_id = $4 where occurrence_id = $1 and status = 'active'`,
        [f.occurrenceId, now, chatter.id, msg.message_id],
      );
    // ONE Wallet credit for the whole message (Lab test wallet, Jetons). A refused credit (balance cap,
    // currency unavailable) fails the whole message: the transaction rolls back (words still active,
    // streak, finds and chat untouched, no gain announced) and the message can be processed again.
    // Through the economy port, in this transaction (key = ledger reason, unique per message).
    const key = `jdm:${msg.channel_id}:${msg.message_id}`;
    let ledger: number;
    try {
      ledger = (
        await this.economy.move(q, now, {
          channelId: msg.channel_id,
          viewerId: chatter.id,
          currency: 'tokens',
          amount: out.total,
          kind: 'word_game',
          key,
        })
      ).ledgerId;
    } catch (e) {
      if (e instanceof CurrencyCreditError)
        throw new WordGameError(
          503,
          'credit_failed',
          `${e.code}: ${e.message}`,
        );
      throw e;
    }
    const pointsOfWords = out.finds.reduce((s, f) => s + f.points, 0);
    await q.query(
      `insert into word_game_messages (channel_id, message_id, session_id, viewer_id, viewer_display_name,
         words_points, combo, breaker, broken_viewer_id, broken_count, total, ledger_id, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        msg.channel_id,
        msg.message_id,
        live.session_id,
        chatter.id,
        chatter.displayName,
        pointsOfWords,
        out.combo,
        out.breaker?.bonus ?? 0,
        out.breaker?.brokenId ?? null,
        out.breaker?.brokenCount ?? null,
        out.total,
        ledger,
        now,
      ],
    );
    for (const f of out.finds)
      await q.query(
        `insert into word_game_finds (occurrence_id, channel_id, message_id, session_id, viewer_id,
           viewer_display_name, word, points, fast, golden, streak_after, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          f.occurrenceId,
          msg.channel_id,
          msg.message_id,
          live.session_id,
          chatter.id,
          chatter.displayName,
          f.word,
          f.points,
          f.fast,
          f.golden,
          f.streakAfter,
          now,
        ],
      );
    const ann = R.streakAnnouncement(
      { lastAnnounced: row.announced_streak, userId: row.announced_user_id },
      out.streak,
    );
    await q.query(
      `update word_game_channels set streak_holder_id = $2, streak_holder_name = $3, streak_count = $4,
         announced_streak = $5, announced_user_id = $6, updated_at = $7 where channel_id = $1`,
      [
        msg.channel_id,
        out.streak.holderId,
        out.streak.holderName,
        out.streak.count,
        ann.state.lastAnnounced,
        ann.state.userId,
        now,
      ],
    );
    const drafts: WordGameStepDraft[] = [
      {
        idempotencyKey: `jdm:msg:${msg.message_id}:find`,
        mode: 'announce',
        text: R.findAnnouncementText(chatter.displayName, out),
      },
    ];
    if (ann.announce) {
      // Never the same phrase twice in a row (the same tier: the previous variant is left out).
      const tier = R.streakTier(out.streak.count);
      const last = this.lastStreakPhrase.get(msg.channel_id);
      const variant = R.pickVariant(
        this.rng,
        last?.tier === tier ? last.variant : null,
      );
      this.lastStreakPhrase.set(msg.channel_id, { tier, variant });
      drafts.push({
        idempotencyKey: `jdm:msg:${msg.message_id}:streak`,
        mode: 'announce',
        text: R.streakAnnouncementText(
          chatter.displayName,
          out.streak.count,
          variant,
        ),
        delayMs: R.STREAK_ANNOUNCE_DELAY_MS,
      });
    }
    await insertWordGameSteps(q, { channelId: msg.channel_id, now, drafts });
    return true;
  }

  /** !mots: the shuffled active words, 1 s for the whole channel (§§ 11, 12.7). */
  private async mots(
    q: Queryable,
    row: ChannelRow,
    live: ChannelSession | null,
    msg: LabChatMessage,
    now: Date,
  ): Promise<boolean> {
    if (
      row.mots_at &&
      now.getTime() - new Date(row.mots_at).getTime() < R.MOTS_COOLDOWN_MS
    )
      return false;
    await q.query(
      'update word_game_channels set mots_at = $2 where channel_id = $1',
      [msg.channel_id, now],
    );
    const active = live
      ? (await this.activeWords(q, msg.channel_id, live.session_id)).map(
          toActive,
        )
      : [];
    await insertWordGameSteps(q, {
      channelId: msg.channel_id,
      now,
      drafts: [
        {
          idempotencyKey: `jdm:cmd:${msg.message_id}`,
          mode: 'announce',
          text: R.motsText(active),
        },
      ],
    });
    return true;
  }

  // --- cycle (§§ 13–16) ------------------------------------------------------------------------------

  /** Lab Core tick: every live channel advances its cycle (one transaction per channel). */
  async tick(): Promise<number> {
    const channels = await this.db.query<{ channel_id: string }>(
      'select channel_id from lab_stream_sessions where ended_at is null',
    );
    for (const { channel_id } of channels)
      if (await this.db.tx((q) => this.advance(q, channel_id)))
        this.changed(channel_id);
    return channels.length;
  }

  /** Due (or overdue after a restart): exactly ONE word, then the next one 5–15 min from now. True: a new word. */
  private async advance(q: Queryable, channelId: string): Promise<boolean> {
    const now = this.clock.now();
    const { row, live } = await this.enter(q, channelId, now);
    if (!live || !row.enabled || row.stopped || !row.next_word_at) return false;
    if (new Date(row.next_word_at) > now) return false;
    await this.generate(
      q,
      channelId,
      live.session_id,
      now,
      'cycle',
      `jdm-${randomUUID()}`,
    );
    await q.query(
      'update word_game_channels set next_word_at = $2, updated_at = $3 where channel_id = $1',
      [channelId, this.nextAt(row, now), now],
    );
    return true;
  }

  /** The next cycle word from now, with this channel's interval (refonte H8). */
  private nextAt(row: ChannelRow, now: Date) {
    return new Date(
      now.getTime() +
        R.nextWordDelayMs(this.rng, {
          min: row.interval_min_s * 1000,
          max: row.interval_max_s * 1000,
        }),
    );
  }

  /** A new word, never one already active; cycle words come with the announcement (+500 ms). */
  private async generate(
    q: Queryable,
    channelId: string,
    sessionId: string,
    now: Date,
    source: 'cycle' | 'manual',
    occurrenceId: string,
  ): Promise<string | null> {
    const active = await q.query<{ word: string }>(
      `select word from word_game_words where channel_id = $1 and status = 'active'`,
      [channelId],
    );
    const word = R.pickWord(
      this.bank,
      active.map((w) => w.word),
      this.rng,
    );
    if (!word) return null;
    const shuffled = R.shuffleLetters(word, this.rng);
    const golden = R.rollGolden(this.rng);
    await q.query(
      `insert into word_game_words (occurrence_id, channel_id, session_id, word, shuffled, golden, source, status, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, 'active', $8)`,
      [occurrenceId, channelId, sessionId, word, shuffled, golden, source, now],
    );
    const publish: WordGameStepDraft = {
      idempotencyKey: `jdm:word:${occurrenceId}:publish`,
      mode: 'normal',
      text: R.publishText(shuffled, golden),
    };
    await insertWordGameSteps(q, {
      channelId,
      now,
      drafts:
        source === 'cycle'
          ? [
              {
                idempotencyKey: `jdm:word:${occurrenceId}:cycle`,
                mode: 'announce',
                text: R.CYCLE_ANNOUNCEMENT,
              },
              { ...publish, delayMs: R.CYCLE_TO_WORD_MS },
            ]
          : [publish],
    });
    return occurrenceId;
  }

  // --- Studio (§ 14) ---------------------------------------------------------------------------------

  async act(channelId: string, a: WordGameAction): Promise<WordGameState> {
    await this.db.tx(async (q) => {
      const now = this.clock.now();
      const { row, live } = await this.enter(q, channelId, now);
      if (a.action === 'settings') {
        // Refonte H8: allowed off live too; durable. Bounds: schema (60–3600 s) and min ≤ max here, with what is stored.
        const next = {
          enabled: a.enabled ?? row.enabled,
          min: a.interval_min_s ?? row.interval_min_s,
          max: a.interval_max_s ?? row.interval_max_s,
        };
        if (next.min > next.max)
          throw new WordGameError(400, 'invalid_interval');
        const running = !!live && next.enabled && !row.stopped;
        const keep =
          running &&
          row.enabled &&
          row.next_word_at &&
          next.min === row.interval_min_s &&
          next.max === row.interval_max_s;
        await q.query(
          `update word_game_channels set enabled = $2, interval_min_s = $3, interval_max_s = $4, next_word_at = $5,
             updated_at = $6 where channel_id = $1`,
          [
            channelId,
            next.enabled,
            next.min,
            next.max,
            !running
              ? null
              : keep
                ? row.next_word_at
                : this.nextAt(
                    {
                      ...row,
                      interval_min_s: next.min,
                      interval_max_s: next.max,
                    },
                    now,
                  ),
            now,
          ],
        );
        return;
      }
      if (!live) throw new WordGameError(409, 'offline');
      if (a.action === 'stop' && !row.stopped)
        await q.query(
          'update word_game_channels set stopped = true, next_word_at = null, updated_at = $2 where channel_id = $1',
          [channelId, now],
        );
      if (a.action === 'start' && row.stopped)
        await q.query(
          'update word_game_channels set stopped = false, next_word_at = $2, updated_at = $3 where channel_id = $1',
          [channelId, row.enabled ? this.nextAt(row, now) : null, now],
        );
      if (a.action === 'new_word') {
        // Like the legacy click on ShuffleWord: now, no announcement, the cycle is not shifted.
        const occurrenceId = `jdm-m-${a.request_id}`;
        const exists = await q.query(
          'select 1 from word_game_words where occurrence_id = $1',
          [occurrenceId],
        );
        if (!exists.length)
          await this.generate(
            q,
            channelId,
            live.session_id,
            now,
            'manual',
            occurrenceId,
          );
      }
    });
    this.changed(channelId);
    return this.state(channelId);
  }

  /** Read only: what Studio shows (status, active words and their age, streak, recent wins). */
  async state(channelId: string): Promise<WordGameState> {
    const now = this.clock.now();
    const live = await liveChannelSession(this.db, channelId);
    const row = await this.channelRow(this.db, channelId);
    const current = !!live && row?.session_id === live.session_id;
    const active = live
      ? await this.activeWords(this.db, channelId, live.session_id)
      : [];
    const recent = await this.db.query<{
      message_id: string;
      viewer_id: string;
      viewer_display_name: string;
      combo: number;
      breaker: number;
      total: number;
      created_at: Date;
      words: { word: string; points: number; fast: boolean; golden: boolean }[];
    }>(
      `select m.message_id, m.viewer_id, m.viewer_display_name, m.combo, m.breaker, m.total,
         m.created_at,
         (select coalesce(json_agg(json_build_object('word', f.word, 'points', f.points, 'fast', f.fast,
             'golden', f.golden) order by f.occurrence_id), '[]'::json)
            from word_game_finds f where f.channel_id = m.channel_id and f.message_id = m.message_id) as words
       from word_game_messages m where m.channel_id = $1 order by m.created_at desc limit 10`,
      [channelId],
    );
    const streak = streakOf(row, live);
    const stopped = current ? row!.stopped : false;
    const enabled = row?.enabled ?? true;
    return {
      channel_id: channelId,
      live: !!live,
      session_id: live?.session_id ?? null,
      running: !!live && enabled && !stopped,
      stopped,
      enabled,
      interval: {
        min_s: row?.interval_min_s ?? R.WORD_INTERVAL_MS.min / 1000,
        max_s: row?.interval_max_s ?? R.WORD_INTERVAL_MS.max / 1000,
      },
      next_word_at:
        current && row!.next_word_at
          ? new Date(row!.next_word_at).toISOString()
          : null,
      active: active
        .slice()
        .sort(
          (a, b) =>
            new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
        )
        .map((w): WordGameActiveWord => ({
          occurrence_id: w.occurrence_id,
          word: w.word,
          shuffled: w.shuffled,
          golden: w.golden,
          source: w.source,
          created_at: new Date(w.created_at).toISOString(),
          age_seconds: R.ageSeconds(
            new Date(w.created_at).getTime(),
            now.getTime(),
          ),
        })),
      streak: {
        holder_id: streak.holderId,
        holder_name: streak.holderName,
        count: streak.count,
      },
      recent: recent.map((r): WordGameRecentWin => ({
        message_id: r.message_id,
        viewer_id: r.viewer_id,
        viewer_display_name: r.viewer_display_name,
        words: r.words.map((w) => ({ ...w, points: Number(w.points) })),
        combo: Number(r.combo),
        breaker: Number(r.breaker),
        total: Number(r.total),
        created_at: new Date(r.created_at).toISOString(),
      })),
    };
  }

  // --- helpers ---------------------------------------------------------------------------------------

  /**
   * Locks the channel row (created if missing) and aligns it with the open session: a new session
   * abandons the active words of the others and resets the streak, the announcer, « Arrêter » and the
   * cycle (first word 5–15 min later). Same session: nothing changes (restart / reconnection restore).
   */
  private async enter(
    q: Queryable,
    channelId: string,
    now: Date,
  ): Promise<{ row: ChannelRow; live: ChannelSession | null }> {
    await q.query(
      'insert into word_game_channels (channel_id, updated_at) values ($1, $2) on conflict (channel_id) do nothing',
      [channelId, now],
    );
    let row = (
      await q.query<ChannelRow>(
        'select * from word_game_channels where channel_id = $1 for update',
        [channelId],
      )
    )[0]!;
    const live = await liveChannelSession(q, channelId);
    if (live && row.session_id !== live.session_id) {
      await q.query(
        `update word_game_words set status = 'abandoned', ended_at = $2
         where channel_id = $1 and status = 'active' and session_id <> $3`,
        [channelId, now, live.session_id],
      );
      row = (
        await q.query<ChannelRow>(
          `update word_game_channels set session_id = $2, stopped = false, next_word_at = $3,
             streak_holder_id = null, streak_holder_name = null, streak_count = 0, announced_streak = 0,
             announced_user_id = null, mots_at = null, updated_at = $4
           where channel_id = $1 returning *`,
          [
            channelId,
            live.session_id,
            row.enabled ? this.nextAt(row, now) : null,
            now,
          ],
        )
      )[0]!;
    }
    return { row, live };
  }

  private async channelRow(q: Queryable, channelId: string) {
    return (
      await q.query<ChannelRow>(
        'select * from word_game_channels where channel_id = $1',
        [channelId],
      )
    )[0];
  }

  private async activeWords(
    q: Queryable,
    channelId: string,
    sessionId: string,
    lock = false,
  ) {
    return q.query<WordRow>(
      `select occurrence_id, word, shuffled, golden, source, created_at from word_game_words
       where channel_id = $1 and session_id = $2 and status = 'active'
       order by created_at${lock ? ' for update' : ''}`,
      [channelId, sessionId],
    );
  }

  private async won(q: Queryable, msg: LabChatMessage) {
    return (
      (
        await q.query(
          'select 1 from word_game_messages where channel_id = $1 and message_id = $2',
          [msg.channel_id, msg.message_id],
        )
      ).length > 0
    );
  }
}
