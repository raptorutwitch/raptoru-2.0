import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import {
  NOTHING_IN_PLAY,
  clock,
  newlyFound,
  pointsAt,
  wordGameModel,
  wordNow,
} from '../extension/modules/word-game/model.js';

// Jeu des mots in the extension (docs/WORD_GAME_EXTENSION.md): the view's pure model over the Core's viewer state
// (apps/core-api/src/word-game/viewer-state.ts). It shows the shuffles in the chat's order, the Core's amount of each
// word at its age (no rule of its own), the countdowns of its bonuses from the Core's dates, the live's board and the
// history with each find's bonuses.

const NOW = Date.parse('2026-12-10T20:10:00.000Z');
const ago = (min) => new Date(NOW - min * 60_000).toISOString();
const reply = (state, enabled = true) => ({
  ok: true,
  id: 'word_game',
  enabled,
  state,
});
const at = (s) => new Date(NOW + s * 1000).toISOString();
// The Core's shape for a 5-letter word created 10 s ago: speed bonus until +20 s, age bonus from +285 s, cap +1790 s.
const word = (o = {}) => ({
  id: 'jdm-1',
  shuffled: 'nilognap',
  golden: false,
  created_at: at(-10),
  points: 1500,
  steps: [
    [0, 1500],
    [30, 500],
    [315, 510],
    [1800, 1000],
  ],
  fast_until: at(20),
  bonus_at: at(305),
  max_at: at(1790),
  ...o,
});
const liveState = (o = {}) => ({
  live: true,
  enabled: true,
  stopped: false,
  server_now: at(0),
  version: 'v1',
  to_find: [
    word(),
    word({
      id: 'jdm-2',
      shuffled: 'ênrca',
      golden: true,
      created_at: at(-720),
    }),
  ],
  found: [
    {
      id: 'jdm-0',
      word: 'baleine',
      shuffled: 'enileab',
      golden: true,
      fast: true,
      age_bonus: false,
      points: 1800,
      combo: 500,
      breaker: 1000,
      found_by: 'Alice',
      found_at: ago(3),
    },
  ],
  found_count: 1,
  streak: { holder_name: 'Alice', count: 1 },
  best_streak: { name: 'Bob', count: 4 },
  leader: { name: 'Alice', words: 3, jetons: 6750 },
  ...o,
});

describe('Jeu des mots — the view model', () => {
  it('off live: the game’s own « Aucun mot en cours ! », no board', () => {
    const m = wordGameModel(
      reply({
        live: false,
        enabled: true,
        stopped: false,
        to_find: [],
        found: [],
        found_count: 0,
        streak: { holder_name: null, count: 0 },
      }),
      NOW,
    );
    expect(m).toMatchObject({
      tone: 'off',
      pill: 'Hors live',
      empty: NOTHING_IN_PLAY,
      board: null,
      toFind: [],
      found: [],
    });
    expect(NOTHING_IN_PLAY).toBe('Aucun mot en cours !');
  });

  it('live: the shuffles in the chat’s order as tiles (accents kept), numbered, golden marked', () => {
    const m = wordGameModel(reply(liveState()), NOW);
    expect(m.tone).toBe('live');
    expect(m.empty).toBeNull();
    expect(m.toFind.map((w) => [w.n, w.id, w.golden])).toEqual([
      [1, 'jdm-1', false],
      [2, 'jdm-2', true],
    ]);
    expect(m.toFind[1].letters).toEqual(['ê', 'n', 'r', 'c', 'a']);
  });

  it('the amount is the Core’s steps entry at the word’s age; the phases and countdowns follow the Core’s dates', () => {
    const w = word();
    const t = (s) => NOW + s * 1000;
    expect(wordNow(w, t(0))).toMatchObject({
      points: '1 500',
      age: '0:10',
      phase: { phase: 'fast', left: '0:20' },
    });
    expect(wordNow(w, t(20))).toMatchObject({
      points: '500',
      phase: { phase: 'wait', left: '4:45' },
    });
    expect(wordNow(w, t(305))).toMatchObject({
      points: '510',
      phase: { phase: 'grow', left: '24:45' },
    });
    expect(wordNow(w, t(1790))).toMatchObject({
      points: '1 000',
      phase: { phase: 'max', left: null },
    });
    // Ages floor to the second, like the Core's ageSeconds.
    expect(pointsAt(w.steps, w.created_at, t(19.999))).toBe(1500);
    expect(pointsAt(w.steps, w.created_at, t(20))).toBe(500);
    // An older Core (no steps, no deadlines): no amount, no phase, the age still shown.
    expect(
      wordNow({ id: 'x', shuffled: 'abc', created_at: at(-75) }, NOW),
    ).toEqual({ points: null, age: '1:15', phase: null });
    expect(clock(3_900_000)).toBe('1 h 05');
  });

  it('the board: the live’s leader, current streak, best streak', () => {
    expect(wordGameModel(reply(liveState()), NOW).board).toEqual({
      leader: { name: 'Alice', words: 3, jetons: '6 750' },
      streak: { name: 'Alice', count: 1 },
      best: { name: 'Bob', count: 4 },
    });
    expect(
      wordGameModel(
        reply(
          liveState({
            leader: null,
            best_streak: null,
            streak: { holder_name: null, count: 0 },
          }),
        ),
        NOW,
      ).board,
    ).toEqual({
      leader: null,
      streak: null,
      best: null,
    });
  });

  it('the history: word, who, when, Jetons and every bonus', () => {
    const [f] = wordGameModel(reply(liveState()), NOW).found;
    expect(f).toMatchObject({ word: 'baleine', by: 'Alice', points: '+1 800' });
    expect(f.bonuses.map((b) => b.k)).toEqual([
      'fast',
      'golden',
      'combo',
      'breaker',
    ]);
    expect(f.bonuses.find((b) => b.k === 'breaker').t).toBe(
      '💥 Breaker +1 000',
    );
  });

  it('every active word found: « Aucun mot en cours ! »', () => {
    expect(wordGameModel(reply(liveState({ to_find: [] })), NOW).empty).toBe(
      NOTHING_IN_PLAY,
    );
  });

  it('« Arrêter », the switch, an unreadable or older Core are said as they are', () => {
    expect(wordGameModel(reply(liveState({ stopped: true })), NOW).tone).toBe(
      'stopped',
    );
    expect(wordGameModel(reply(liveState(), false), NOW).tone).toBe('off');
    expect(wordGameModel(null, NOW).tone).toBe('unavailable');
    expect(wordGameModel(reply(null), NOW).tone).toBe('unavailable'); // a Core without the viewer state
  });

  it('new finds only after a first read', () => {
    const found = liveState().found;
    expect([...newlyFound(null, found)]).toEqual([]);
    expect([...newlyFound(new Set(), found)]).toEqual(['jdm-0']);
    expect([...newlyFound(new Set(['jdm-0']), found)]).toEqual([]);
  });

  it('never an answer of a word to find: the view reads the shuffle only, and follows the version long-poll', () => {
    const src = readFileSync(
      new URL('../extension/modules/word-game/view.js', import.meta.url),
      'utf8',
    );
    const model = readFileSync(
      new URL('../extension/modules/word-game/model.js', import.meta.url),
      'utf8',
    );
    // The words to find are drawn from `shuffled` only; `word` is read from the found list alone.
    expect(model).toMatch(/to_find[\s\S]*shuffled/);
    expect(model.match(/w\.word\b/g)).toHaveLength(1);
    expect(model).toMatch(
      /st\.found \?\? \[\]\)\.map\(\(w\) => \(\{\s*id: String\(w\.id\),\s*word: String\(w\.word/,
    );
    expect(src).toContain(
      "client.moduleChanges('word_game', version, WAIT_MS)",
    );
    expect(src).not.toMatch(/setInterval/);
  });
});
