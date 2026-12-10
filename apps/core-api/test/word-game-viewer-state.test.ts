import { randomUUID } from 'node:crypto';
import type { LabChatMessage } from '@raptoru/schemas';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db/db.js';
import { wordGameViewerState } from '../src/word-game/viewer-state.js';
import { WordGameService } from '../src/word-game/service.js';
import { createTestDb, FakeClock } from './helpers.js';

// Jeu des mots in the extension (ROADMAP § 3.3 A): the viewer projection. The words to find come as their shuffle only
// (what `!mots` says), NEVER the answer of an unfound word; found words carry who and when; off live: nothing in play.

const CH = '900360';
const T0 = new Date('2026-12-10T20:00:00Z');

let db: Db;
let clock: FakeClock;
let game: WordGameService;

beforeEach(async () => {
  db = await createTestDb();
  clock = new FakeClock(T0);
  game = new WordGameService(db, clock, () => 0.5, ['angle', 'requin']);
});

const openSession = async () => {
  const id = randomUUID();
  await db.query(
    `insert into lab_stream_sessions (session_id, channel_id, started_at, source, started_by)
     values ($1, $2, $3, 'simulated', 'test')`,
    [id, CH, clock.now()],
  );
  await game.tick(); // aligns the game on the session, as the Lab Core tick does
  return id;
};
const addWord = async (
  session: string,
  word: string,
  shuffled: string,
  golden = false,
) => {
  const id = `jdm-${randomUUID()}`; // opaque, like the service's (never the word)
  await db.query(
    `insert into word_game_words (occurrence_id, channel_id, session_id, word, shuffled, golden, source, status, created_at)
     values ($1, $2, $3, $4, $5, $6, 'cycle', 'active', $7)`,
    [id, CH, session, word, shuffled, golden, new Date(T0.getTime() - 60_000)],
  );
  return id;
};
const say = (text: string, name = 'Alice', id = '1001'): LabChatMessage => ({
  channel_id: CH,
  message_id: `tw-${randomUUID()}`,
  text,
  chatter: {
    id,
    login: name.toLowerCase(),
    display_name: name,
    role: 'viewer',
  },
  source: 'twitch',
});
const ANSWERS = ['ornithorynque', 'baleine', 'castor'];

describe('Jeu des mots — viewer projection', () => {
  it('off live: the game’s real « nothing in play » state', async () => {
    expect(await wordGameViewerState(db, CH)).toEqual({
      live: false,
      enabled: true,
      stopped: false,
      to_find: [],
      found: [],
      found_count: 0,
      streak: { holder_name: null, count: 0 },
    });
  });

  it('never contains the answer of an unfound word, only its shuffle (newest first)', async () => {
    const s = await openSession();
    const orni = await addWord(s, 'ornithorynque', 'quynorrhoinet', true);
    clock.advance(1000);
    await addWord(s, 'baleine', 'enileab');
    const out = await wordGameViewerState(db, CH);
    const json = JSON.stringify(out).toLowerCase();
    for (const answer of ANSWERS) expect(json).not.toContain(answer);
    expect(out.to_find.map((w) => w.shuffled).sort()).toEqual([
      'enileab',
      'quynorrhoinet',
    ]);
    expect(out.to_find.find((w) => w.shuffled === 'quynorrhoinet')).toEqual({
      id: orni,
      shuffled: 'quynorrhoinet',
      golden: true,
      created_at: new Date(T0.getTime() - 60_000).toISOString(),
    });
    expect(Object.keys(out.to_find[0]!).sort()).toEqual([
      'created_at',
      'golden',
      'id',
      'shuffled',
    ]);
  });

  it('a found word moves to « found » with who and when; the others stay hidden', async () => {
    const s = await openSession();
    const orni = await addWord(s, 'ornithorynque', 'quynorrhoinet', true);
    const baleine = await addWord(s, 'baleine', 'enileab');
    const castor = await addWord(s, 'castor', 'rotsac');
    clock.advance(5000);
    expect((await game.chat(say('la baleine !'))).outcome).toBe(
      'word_game_win',
    );
    const out = await wordGameViewerState(db, CH);
    expect(out.found).toEqual([
      {
        id: baleine,
        word: 'baleine',
        shuffled: 'enileab',
        golden: false,
        fast: false,
        points: expect.any(Number),
        found_by: 'Alice',
        found_at: clock.now().toISOString(),
      },
    ]);
    expect(out.found_count).toBe(1);
    expect(out.streak).toEqual({ holder_name: 'Alice', count: 1 });
    expect(out.to_find.map((w) => w.id).sort()).toEqual([castor, orni].sort());
    const unfound = JSON.stringify(out.to_find).toLowerCase();
    for (const answer of ANSWERS) expect(unfound).not.toContain(answer);
    // Only the found answer is anywhere in the projection.
    const json = JSON.stringify(out).toLowerCase();
    expect(json).toContain('baleine');
    expect(json).not.toContain('ornithorynque');
    expect(json).not.toContain('castor');
  });

  it('the words of a previous live are not shown; a live that ended shows nothing', async () => {
    const s1 = await openSession();
    await addWord(s1, 'castor', 'rotsac');
    await db.query(
      'update lab_stream_sessions set ended_at = $2 where session_id = $1',
      [s1, clock.now()],
    );
    expect((await wordGameViewerState(db, CH)).live).toBe(false);
    clock.advance(60_000);
    await openSession();
    const out = await wordGameViewerState(db, CH);
    expect(out).toMatchObject({ live: true, to_find: [], found: [] });
  });

  it('« Arrêter » and the switch are said as they are', async () => {
    await openSession();
    await game.act(CH, { action: 'stop' });
    expect(await wordGameViewerState(db, CH)).toMatchObject({
      live: true,
      stopped: true,
      enabled: true,
    });
    await game.act(CH, { action: 'settings', enabled: false });
    expect((await wordGameViewerState(db, CH)).enabled).toBe(false);
  });
});
