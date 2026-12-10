import type { Queryable } from '../db/db.js';
import { liveChannelSession } from '../stream/channel-sessions.js';

// Jeu des mots in the extension (docs/ROADMAP.md § 3.3 A): what a viewer may see of the current game. The words still to
// find come as their SHUFFLE only — exactly what `!mots` gives in the chat — and the query never even reads the answer
// of an active word (`word` is selected from the finds alone: a found word is public, LeCroupier_ announced it). Words
// found in this live session carry who found them, when, their gain (all said in the chat). Off live: nothing in play.
// Read only, cheap (three small indexed reads): the extension polls it while its view is open.

export interface WordGameViewerState {
  live: boolean;
  /** The streamer's switch (Studio): off, no new word. */
  enabled: boolean;
  /** « Arrêter » in Studio for this live: no new word, the active ones stay findable. */
  stopped: boolean;
  /** Active words of this live, newest first: the shuffle, never the answer. */
  to_find: {
    id: string;
    shuffled: string;
    golden: boolean;
    created_at: string;
  }[];
  /** Words found in this live, newest first (at most FOUND_LIMIT; `found_count` counts them all). */
  found: {
    id: string;
    word: string;
    shuffled: string;
    golden: boolean;
    fast: boolean;
    points: number;
    found_by: string;
    found_at: string;
  }[];
  found_count: number;
  streak: { holder_name: string | null; count: number };
}

const FOUND_LIMIT = 60;

export async function wordGameViewerState(
  q: Queryable,
  channelId: string,
): Promise<WordGameViewerState> {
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
  if (!live)
    return {
      live: false,
      enabled,
      stopped: false,
      to_find: [],
      found: [],
      found_count: 0,
      streak: { holder_name: null, count: 0 },
    };
  const current = row?.session_id === live.session_id;
  const [active, found, count] = await Promise.all([
    q.query<{
      occurrence_id: string;
      shuffled: string;
      golden: boolean;
      created_at: Date;
    }>(
      `select occurrence_id, shuffled, golden, created_at from word_game_words
       where channel_id = $1 and session_id = $2 and status = 'active' order by created_at desc`,
      [channelId, live.session_id],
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
    }>(
      `select f.occurrence_id, f.word, w.shuffled, f.golden, f.fast, f.points, f.viewer_display_name, f.created_at
       from word_game_finds f join word_game_words w on w.occurrence_id = f.occurrence_id
       where f.channel_id = $1 and f.session_id = $2 order by f.created_at desc, f.occurrence_id limit ${FOUND_LIMIT}`,
      [channelId, live.session_id],
    ),
    q.query<{ n: number | string }>(
      'select count(*) as n from word_game_finds where channel_id = $1 and session_id = $2',
      [channelId, live.session_id],
    ),
  ]);
  return {
    live: true,
    enabled,
    stopped: current ? row!.stopped : false,
    // Allow list: never a spread of the row (a future column must not leak by itself).
    to_find: active.map((w) => ({
      id: w.occurrence_id,
      shuffled: w.shuffled,
      golden: w.golden,
      created_at: new Date(w.created_at).toISOString(),
    })),
    found: found.map((f) => ({
      id: f.occurrence_id,
      word: f.word,
      shuffled: f.shuffled,
      golden: f.golden,
      fast: f.fast,
      points: Number(f.points),
      found_by: f.viewer_display_name,
      found_at: new Date(f.created_at).toISOString(),
    })),
    found_count: Number(count[0]?.n ?? 0),
    streak:
      current && row!.streak_holder_id
        ? { holder_name: row!.streak_holder_name, count: row!.streak_count }
        : { holder_name: null, count: 0 },
  };
}
