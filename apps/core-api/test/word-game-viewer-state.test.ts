import { randomUUID } from 'node:crypto';
import type { LabChatMessage } from '@raptoru/schemas';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db/db.js';
import * as R from '../src/word-game/rules.js';
import { rewardSteps } from '../src/word-game/rules.js';
import {
  wordGameChanges,
  wordGameVersion,
  wordGameViewerState,
} from '../src/word-game/viewer-state.js';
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
  createdAt = new Date(T0.getTime() - 60_000),
) => {
  const id = `jdm-${randomUUID()}`; // opaque, like the service's (never the word)
  await db.query(
    `insert into word_game_words (occurrence_id, channel_id, session_id, word, shuffled, golden, source, status, created_at)
     values ($1, $2, $3, $4, $5, $6, 'cycle', 'active', $7)`,
    [id, CH, session, word, shuffled, golden, createdAt],
  );
  return id;
};
const view = () => wordGameViewerState(db, CH, clock.now());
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
    expect(await view()).toEqual({
      live: false,
      enabled: true,
      stopped: false,
      server_now: T0.toISOString(),
      version: expect.any(String),
      to_find: [],
      found: [],
      found_count: 0,
      streak: { holder_name: null, count: 0 },
      best_streak: null,
      leader: null,
    });
  });

  it('never contains the answer of an unfound word, only its shuffle (in the chat’s order)', async () => {
    const s = await openSession();
    const orni = await addWord(s, 'ornithorynque', 'quynorrhoinet', true);
    await addWord(
      s,
      'baleine',
      'enileab',
      false,
      new Date(T0.getTime() - 1000),
    );
    const out = await wordGameViewerState(db, CH);
    const json = JSON.stringify(out).toLowerCase();
    for (const answer of ANSWERS) expect(json).not.toContain(answer);
    // Oldest first: the order the chat received them.
    expect(out.to_find.map((w) => w.shuffled)).toEqual([
      'quynorrhoinet',
      'enileab',
    ]);
    const created = new Date(T0.getTime() - 60_000);
    const plus = (s: number) =>
      new Date(created.getTime() + s * 1000).toISOString();
    expect(out.to_find[0]).toEqual({
      id: orni,
      shuffled: 'quynorrhoinet',
      golden: true,
      created_at: created.toISOString(),
      points: expect.any(Number),
      steps: expect.any(Array),
      fast_until: plus(30),
      bonus_at: expect.any(String),
      max_at: plus(1800),
    });
    // Allow list: nothing else travels with a word to find.
    expect(Object.keys(out.to_find[0]!).sort()).toEqual([
      'bonus_at',
      'created_at',
      'fast_until',
      'golden',
      'id',
      'max_at',
      'points',
      'shuffled',
      'steps',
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
        age_bonus: false,
        points: expect.any(Number),
        combo: 0,
        breaker: 0,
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

  it('a found word carries its bonuses: speed, golden, age, the message’s combo and breaker (once)', async () => {
    const s = await openSession();
    await addWord(s, 'castor', 'rotsac', false, clock.now());
    await addWord(s, 'baleine', 'enileab', true, clock.now());
    clock.advance(10_000); // < 30 s: speed bonus
    await game.chat(say('castor et baleine'));
    clock.advance(1000);
    await addWord(
      s,
      'requin',
      'niuqer',
      false,
      new Date(clock.now().getTime() - 900_000),
    );
    await game.chat(say('requin', 'Bob', '1002'));
    const out = await view();
    const by = (w: string) => out.found.find((f) => f.word === w)!;
    expect(by('requin')).toMatchObject({
      fast: false,
      age_bonus: true,
      golden: false,
      combo: 0,
      breaker: 0,
    });
    expect(by('requin').points).toBe(R.wordReward('requin', 900, false).points);
    // The two words of one message: the combo once, never twice.
    expect(by('castor').combo + by('baleine').combo).toBe(R.comboBonus(2));
    expect([by('castor').combo, by('baleine').combo]).toContain(0);
    expect(by('baleine')).toMatchObject({
      fast: true,
      golden: true,
      age_bonus: false,
    });
    // Leader: most words (Alice 2), the best streak of the live (Alice's 2), the current one (Bob's 1).
    expect(out.leader).toEqual({
      name: 'Alice',
      words: 2,
      jetons: expect.any(Number),
    });
    expect(out.leader!.jetons).toBe(
      by('castor').points + by('baleine').points + R.comboBonus(2),
    );
    expect(out.best_streak).toEqual({ name: 'Alice', count: 2 });
    expect(out.streak).toEqual({ holder_name: 'Bob', count: 1 });
    const json = JSON.stringify(out).toLowerCase();
    expect(json).not.toContain('ornithorynque');
  });
});

describe('Jeu des mots — rewards of the words to find (the service’s own computation)', () => {
  it('the steps are the rule’s `wordReward` over the age, computed from the shuffle (same length)', () => {
    for (const [word, golden] of [
      ['angle', false],
      ['ornithorynque', true],
      ['crâne', false],
    ] as const) {
      const shuffled = [...word].reverse().join('');
      const steps = rewardSteps(shuffled, golden);
      for (let age = 0; age <= 2400; age += 7) {
        const shown = steps.findLast(([s]) => s <= age)![1];
        expect(shown).toBe(R.wordReward(word, age, golden).points);
      }
    }
  });

  it('the amount shown is exactly what the service credits for a find at that instant; the deadlines match', async () => {
    const s = await openSession();
    for (const age of [0, 29, 30, 299, 300, 345, 1000, 1799, 1800, 2500]) {
      const created = clock.now();
      await addWord(s, 'baleine', 'enileab', age % 2 === 0, created);
      clock.set(new Date(created.getTime() + age * 1000 + 400));
      const before = (await view()).to_find.find(
        (w) => w.shuffled === 'enileab',
      )!;
      await game.chat(say('baleine'));
      const found = (await view()).found[0]!;
      expect(found.word).toBe('baleine');
      expect(before.points).toBe(found.points);
      expect(found.fast).toBe(age < 30);
      // The deadlines: speed strictly before fast_until, the age bonus from bonus_at, its cap at max_at.
      const t = (iso: string) => Date.parse(iso) - created.getTime();
      expect(t(before.fast_until)).toBe(30_000);
      expect(t(before.max_at)).toBe(1_800_000);
      const normal = R.wordReward('baleine', 30, age % 2 === 0).points;
      const b = t(before.bonus_at) / 1000;
      expect(R.wordReward('baleine', b - 1, age % 2 === 0).points).toBe(normal);
      expect(R.wordReward('baleine', b, age % 2 === 0).points).toBeGreaterThan(
        normal,
      );
      clock.advance(1000);
    }
  });
});

describe('Jeu des mots — realtime (version long-poll)', () => {
  it('the version changes on a new word, a find, « Arrêter »; never carries an answer', async () => {
    const s = await openSession();
    const v0 = await wordGameVersion(db, CH);
    await addWord(s, 'castor', 'rotsac');
    const v1 = await wordGameVersion(db, CH);
    expect(v1).not.toBe(v0);
    expect(await wordGameVersion(db, CH)).toBe(v1); // stable
    await game.chat(say('castor'));
    const v2 = await wordGameVersion(db, CH);
    expect(v2).not.toBe(v1);
    await game.act(CH, { action: 'stop' });
    expect(await wordGameVersion(db, CH)).not.toBe(v2);
    expect(v2).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect((await view()).version).toBe(await wordGameVersion(db, CH));
  });

  it('answers at once on another version, wakes on a committed find, else waits for the delay', async () => {
    const s = await openSession();
    await addWord(s, 'castor', 'rotsac');
    const v = await wordGameVersion(db, CH);
    const sub = (l: (ch: string) => void) => game.onChange(l);
    expect(await wordGameChanges(db, CH, 'other', 20_000, sub)).toEqual({
      version: v,
    });
    // Nothing changes: the delay ends with the same version.
    const t0 = Date.now();
    expect(await wordGameChanges(db, CH, v, 150, sub)).toEqual({ version: v });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(140);
    // A find wakes the waiting request long before its delay.
    const t1 = Date.now();
    const waiting = wordGameChanges(db, CH, v, 20_000, sub);
    await new Promise((ok) => setTimeout(ok, 30));
    await game.chat(say('le castor'));
    const out = await waiting;
    expect(out.version).not.toBe(v);
    expect(Date.now() - t1).toBeLessThan(5_000);
    expect(JSON.stringify(out).toLowerCase()).not.toContain('castor');
  });
});
