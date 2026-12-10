import { describe, expect, it } from 'vitest';
import {
  NOTHING_IN_PLAY,
  newlyFound,
  streakLine,
  wordGameModel,
} from '../extension/modules/word-game/model.js';

// Jeu des mots in the extension (ROADMAP § 3.3 A): the view's pure model over the Core's viewer state
// (apps/core-api/src/word-game/viewer-state.ts). It shows the shuffles as they come, the found words with who and when.

const NOW = Date.parse('2026-12-10T20:10:00.000Z');
const ago = (min) => new Date(NOW - min * 60_000).toISOString();
const reply = (state, enabled = true) => ({
  ok: true,
  id: 'word_game',
  enabled,
  state,
});
const liveState = (o = {}) => ({
  live: true,
  enabled: true,
  stopped: false,
  to_find: [
    { id: 'jdm-1', shuffled: 'nilognap', golden: true, created_at: ago(0.2) },
    { id: 'jdm-2', shuffled: 'ênrca', golden: false, created_at: ago(12) },
  ],
  found: [
    {
      id: 'jdm-0',
      word: 'baleine',
      shuffled: 'enileab',
      golden: false,
      fast: true,
      points: 1800,
      found_by: 'Alice',
      found_at: ago(3),
    },
  ],
  found_count: 1,
  streak: { holder_name: 'Alice', count: 1 },
  ...o,
});

describe('Jeu des mots — the view model', () => {
  it('off live: the game’s own « Aucun mot en cours ! », no progress', () => {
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
      empty: NOTHING_IN_PLAY,
      progress: null,
      streak: null,
      toFind: [],
      found: [],
    });
    expect(NOTHING_IN_PLAY).toBe('Aucun mot en cours !');
  });

  it('live: the shuffles as letter tiles (accents kept), the golden word marked, the progress of the live', () => {
    const m = wordGameModel(reply(liveState()), NOW);
    expect(m.tone).toBe('live');
    expect(m.empty).toBeNull();
    expect(m.toFind).toEqual([
      {
        id: 'jdm-1',
        letters: ['n', 'i', 'l', 'o', 'g', 'n', 'a', 'p'],
        golden: true,
        since: 'à l’instant',
      },
      {
        id: 'jdm-2',
        letters: ['ê', 'n', 'r', 'c', 'a'],
        golden: false,
        since: 'depuis 12 min',
      },
    ]);
    expect(m.found).toEqual([
      expect.objectContaining({
        id: 'jdm-0',
        word: 'baleine',
        fast: true,
        by: 'Alice',
        points: '+1\u00a0800 Jetons',
      }),
    ]);
    expect(m.progress).toEqual({ found: 1, total: 3, pct: 33 });
    expect(m.streak).toBe('Alice : 1 mot d’affilée');
  });

  it('every active word found: « Aucun mot en cours ! » and a full progress', () => {
    const m = wordGameModel(reply(liveState({ to_find: [] })), NOW);
    expect(m.empty).toBe(NOTHING_IN_PLAY);
    expect(m.progress).toEqual({ found: 1, total: 1, pct: 100 });
  });

  it('« Arrêter », the switch, an unreadable or older Core are said as they are', () => {
    expect(wordGameModel(reply(liveState({ stopped: true })), NOW).tone).toBe(
      'stopped',
    );
    expect(wordGameModel(reply(liveState(), false), NOW).tone).toBe('off');
    expect(wordGameModel(null, NOW).tone).toBe('unavailable');
    expect(wordGameModel(reply(null), NOW).tone).toBe('unavailable'); // a Core without the viewer state
  });

  it('streak as !streakmot says it; new finds only after a first read', () => {
    expect(streakLine({ holder_name: 'Bob', count: 4 })).toBe(
      '🔥 Bob est en feu : 4 mots d’affilée',
    );
    expect(streakLine({ holder_name: null, count: 0 })).toBeNull();
    const found = liveState().found;
    expect([...newlyFound(null, found)]).toEqual([]);
    expect([...newlyFound(new Set(), found)]).toEqual(['jdm-0']);
    expect([...newlyFound(new Set(['jdm-0']), found)]).toEqual([]);
  });
});
