import { createHash } from 'node:crypto';
import type { Queryable } from '../db/db.js';
import { liveChannelSession } from '../stream/channel-sessions.js';
import * as R from './rules.js';

// Jeu des mots in the extension (docs/ROADMAP.md § 3.3 A, docs/WORD_GAME_EXTENSION.md): what a viewer may see of the
// current game. The words still to find come as their SHUFFLE only — exactly what `!mots` gives in the chat — and the
// query never even reads the answer of an active word (`word` is selected from the finds alone: a found word is public,
// LeCroupier_ announced it). The reward of a word to find is the game's own rule (rules.ts `wordReward`) computed on its
// shuffle: the reward depends on the number of letters only, and the shuffle has exactly the word's letters. Words found
// in this live carry who found them, when, their gain and bonuses (all said in the chat). Off live: nothing in play.
// Read only, cheap: the extension reads it once, then again each time `wordGameChanges` says the game changed.

export interface WordGameViewerWord {
  id: string;
  shuffled: string;
  golden: boolean;
  created_at: string;
  /** Jetons if found at `server_now` (speed and golden included, combo and breaker excluded). */
  points: number;
  /**
   * The reward over the word's age, computed by the game's rule: `[age in s since created_at, Jetons]` at each change
   * (the first at 0 s, the last at the cap). The client shows the entry of its age: no rule on its side.
   */
  steps: [number, number][];
  /** The speed bonus (× 3) holds strictly before this instant. */
  fast_until: string;
  /** The age bonus (old unfound word) starts adding Jetons at this instant. */
  bonus_at: string;
  /** The age bonus reaches its cap (× 2) at this instant. */
  max_at: string;
}

export interface WordGameViewerState {
  live: boolean;
  /** The streamer's switch (Studio): off, no new word. */
  enabled: boolean;
  /** « Arrêter » in Studio for this live: no new word, the active ones stay findable. */
  stopped: boolean;
  /** The server's clock at the read: the client's countdowns run on its offset to it. */
  server_now: string;
  /** Opaque: changes when what a viewer sees changes (`wordGameChanges`). */
  version: string;
  /** Active words of this live, in the order the chat received them (oldest first): the shuffle, never the answer. */
  to_find: WordGameViewerWord[];
  /** Words found in this live, newest first (at most FOUND_LIMIT; `found_count` counts them all). */
  found: {
    id: string;
    word: string;
    shuffled: string;
    golden: boolean;
    fast: boolean;
    /** Found after the age bonus started (more than the normal reward, speed excluded). */
    age_bonus: boolean;
    points: number;
    /** The winning message's combo and breaker bonuses (carried by its first word only, never twice). */
    combo: number;
    breaker: number;
    found_by: string;
    found_at: string;
  }[];
  found_count: number;
  streak: { holder_name: string | null; count: number };
  /** This live's best streak (the first to reach it). */
  best_streak: { name: string; count: number } | null;
  /** This live's leading viewer: most words found, then most Jetons won (combo and breaker included). */
  leader: { name: string; words: number; jetons: number } | null;
}

const FOUND_LIMIT = 60;
/** Speed bonus below this age, age bonus capped from this age (rules.ts `speedMultiplier`). */
const FAST_S = 30;
const CAP_S = 1800;

/** The reward of a word of these letters over its age, by the game's own `wordReward`: each change, `[age s, Jetons]`. */
export function rewardSteps(
  letters: string,
  golden: boolean,
): [number, number][] {
  const steps: [number, number][] = [];
  try {
    for (let age = 0; age <= CAP_S; age++) {
      const { points } = R.wordReward(letters, age, golden);
      if (steps.at(-1)?.[1] !== points) steps.push([age, points]);
    }
  } catch {
    return []; // no reward for this length (never in the bank)
  }
  return steps;
}

const at = (created: Date, s: number) =>
  new Date(created.getTime() + s * 1000).toISOString();

export async function wordGameViewerState(
  q: Queryable,
  channelId: string,
  now: Date = new Date(),
): Promise<WordGameViewerState> {
  // First: a change between this version and the reads below only costs the client one more read, never a missed one.
  const version = await wordGameVersion(q, channelId);
  const live = await liveChannelSession(q, channelId);
  const row = (
    await q.query<{
      session_id: string | null;
      enabled: boolean;
      stopped: boolean;
      streak_holder_id: string | null;
      streak_holder_name: string | null;
      streak_count: number;
    }>(
      `select session_id, enabled, stopped, streak_holder_id, streak_holder_name, streak_count
       from word_game_channels where channel_id = $1`,
      [channelId],
    )
  )[0];
  const enabled = row?.enabled ?? true;
  const base = { enabled, server_now: now.toISOString(), version };
  if (!live)
    return {
      live: false,
      ...base,
      stopped: false,
      to_find: [],
      found: [],
      found_count: 0,
      streak: { holder_name: null, count: 0 },
      best_streak: null,
      leader: null,
    };
  const current = row?.session_id === live.session_id;
  const S = [channelId, live.session_id];
  const [active, found, count, best, leader] = await Promise.all([
    q.query<{
      occurrence_id: string;
      shuffled: string;
      golden: boolean;
      created_at: Date;
    }>(
      `select occurrence_id, shuffled, golden, created_at from word_game_words
       where channel_id = $1 and session_id = $2 and status = 'active' order by created_at, occurrence_id`,
      S,
    ),
    q.query<{
      occurrence_id: string;
      word: string;
      shuffled: string;
      golden: boolean;
      fast: boolean;
      points: number | string;
      viewer_display_name: string;
      created_at: Date;
      first: boolean;
      combo: number | string;
      breaker: number | string;
    }>(
      `select f.occurrence_id, f.word, w.shuffled, f.golden, f.fast, f.points, f.viewer_display_name, f.created_at,
         f.occurrence_id = (select min(o.occurrence_id) from word_game_finds o
                            where o.channel_id = f.channel_id and o.message_id = f.message_id) as first,
         m.combo, m.breaker
       from word_game_finds f
       join word_game_words w on w.occurrence_id = f.occurrence_id
       join word_game_messages m on m.channel_id = f.channel_id and m.message_id = f.message_id
       where f.channel_id = $1 and f.session_id = $2 order by f.created_at desc, f.occurrence_id limit ${FOUND_LIMIT}`,
      S,
    ),
    q.query<{ n: number | string }>(
      'select count(*) as n from word_game_finds where channel_id = $1 and session_id = $2',
      S,
    ),
    q.query<{ name: string; count: number | string }>(
      `select viewer_display_name as name, streak_after as count from word_game_finds
       where channel_id = $1 and session_id = $2 order by streak_after desc, created_at, occurrence_id limit 1`,
      S,
    ),
    q.query<{
      name: string;
      words: number | string;
      jetons: number | string;
    }>(
      `select (array_agg(m.viewer_display_name order by m.created_at desc))[1] as name, sum(m.total) as jetons,
         (select count(*) from word_game_finds f
          where f.channel_id = $1 and f.session_id = $2 and f.viewer_id = m.viewer_id) as words
       from word_game_messages m where m.channel_id = $1 and m.session_id = $2
       group by m.viewer_id order by words desc, jetons desc, min(m.created_at) limit 1`,
      S,
    ),
  ]);
  const age = (created: Date) => R.ageSeconds(created.getTime(), now.getTime());
  return {
    live: true,
    ...base,
    stopped: current ? row!.stopped : false,
    // Allow list: never a spread of the row (a future column must not leak by itself).
    to_find: active.map((w) => {
      const created = new Date(w.created_at);
      const steps = rewardSteps(w.shuffled, w.golden);
      const a = age(created);
      const normal = steps.findLast(([s]) => s <= FAST_S)?.[1] ?? 0;
      const bonus = steps.find(([s, p]) => s > FAST_S && p > normal)?.[0];
      return {
        id: w.occurrence_id,
        shuffled: w.shuffled,
        golden: w.golden,
        created_at: created.toISOString(),
        points: steps.findLast(([s]) => s <= a)?.[1] ?? 0,
        steps,
        fast_until: at(created, FAST_S),
        bonus_at: at(created, bonus ?? CAP_S),
        max_at: at(created, CAP_S),
      };
    }),
    found: found.map((f) => {
      const points = Number(f.points);
      let ageBonus = false;
      try {
        ageBonus =
          !f.fast && points > R.wordReward(f.word, FAST_S, f.golden).points;
      } catch {
        /* no reward for this length */
      }
      return {
        id: f.occurrence_id,
        word: f.word,
        shuffled: f.shuffled,
        golden: f.golden,
        fast: f.fast,
        age_bonus: ageBonus,
        points,
        combo: f.first ? Number(f.combo) : 0,
        breaker: f.first ? Number(f.breaker) : 0,
        found_by: f.viewer_display_name,
        found_at: new Date(f.created_at).toISOString(),
      };
    }),
    found_count: Number(count[0]?.n ?? 0),
    streak:
      current && row!.streak_holder_id
        ? { holder_name: row!.streak_holder_name, count: row!.streak_count }
        : { holder_name: null, count: 0 },
    best_streak: best[0]
      ? { name: best[0].name, count: Number(best[0].count) }
      : null,
    leader: leader[0]
      ? {
          name: leader[0].name,
          words: Number(leader[0].words),
          jetons: Number(leader[0].jetons),
        }
      : null,
  };
}

// --- realtime: the extension's long-poll (docs/WORD_GAME_EXTENSION.md « Temps réel ») ----------------------------------

/**
 * Opaque version of what a viewer sees: the live, the switch, « Arrêter », the words of the live (a new one, a found
 * one). Counts only, hashed: it says that something changed, never what (no answer can travel in it).
 */
export async function wordGameVersion(
  q: Queryable,
  channelId: string,
): Promise<string> {
  const live = await liveChannelSession(q, channelId);
  const sid = live?.session_id ?? null;
  const r = (
    await q.query<{
      enabled: boolean | null;
      stopped: boolean | null;
      session_id: string | null;
      n: number | string;
      active: number | string;
    }>(
      `select c.enabled, c.stopped, c.session_id,
         (select count(*) from word_game_words w where w.channel_id = $1 and w.session_id = $2) as n,
         (select count(*) from word_game_words w
          where w.channel_id = $1 and w.session_id = $2 and w.status = 'active') as active
       from (select 1) one left join word_game_channels c on c.channel_id = $1`,
      [channelId, sid],
    )
  )[0];
  return createHash('sha256')
    .update(
      JSON.stringify([
        sid,
        r?.enabled ?? true,
        !!sid && r?.session_id === sid && !!r?.stopped,
        Number(r?.n ?? 0),
        Number(r?.active ?? 0),
      ]),
    )
    .digest('base64url')
    .slice(0, 16);
}

/** A long-poll answers within this delay at most (the casino feed's, under the proxies' idle timeouts). */
export const WAIT_MAX_MS = 25_000;
/** A waiting request re-reads the version this often: a change made outside this process (a live opened…) is seen. */
const RECHECK_MS = 10_000;

/**
 * Long-poll: the version as soon as it differs from `after` (at once when it already does, or `after` is null), else
 * when `waitMs` ends. Woken by the game's own committed changes (`onChange`), re-checked every RECHECK_MS.
 */
export async function wordGameChanges(
  q: Queryable,
  channelId: string,
  after: string | null,
  waitMs: number,
  onChange: (listener: (channelId: string) => void) => () => void,
): Promise<{ version: string }> {
  const deadline = Date.now() + Math.min(Math.max(waitMs || 0, 0), WAIT_MAX_MS);
  for (;;) {
    const version = await wordGameVersion(q, channelId);
    const left = deadline - Date.now();
    if (version !== after || left <= 0) return { version };
    await new Promise<void>((resolve) => {
      let off = () => {};
      const done = () => {
        clearTimeout(timer);
        off();
        resolve();
      };
      const timer = setTimeout(done, Math.min(left, RECHECK_MS));
      timer.unref?.();
      off = onChange((ch) => {
        if (ch === channelId) done();
      });
    });
  }
}
