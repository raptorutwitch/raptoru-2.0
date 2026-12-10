import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FAVORITES_LIMIT,
  applyShownOrder,
  cleanFavorites,
  moveTo,
  orderHubModules,
  resolveShortcut,
  shortcutGroups,
  slotAt,
} from '../extension/shared/hub-shortcuts.js';
import {
  FAVORITES_KEY,
  createHubFavorites,
} from '../extension/shared/hub-favorites.js';

// Hub favourites (docs/extension/HUB_FAVORIS.md): what a shortcut opens, the carousel's order, and where the list lives
// (the account through the Core when it answers, this device otherwise — never the device's list written blindly).

const offered =
  (...ids) =>
  (id) =>
    ids.includes(id);

describe('shortcuts', () => {
  it('an Interactions tab opens inside Interactions when it is offered, else its own module; Chaos has none', () => {
    expect(
      resolveShortcut('bonk', offered('interactions', 'bonk')),
    ).toMatchObject({
      module: 'interactions',
      intent: { memory: { tab: 'bonk' } },
    });
    expect(resolveShortcut('dragon', offered('dragon'))).toMatchObject({
      module: 'dragon',
      intent: null,
    });
    expect(resolveShortcut('chaos', offered('interactions'))).toMatchObject({
      module: 'interactions',
      intent: { memory: { tab: 'chaos' } },
    });
    expect(resolveShortcut('chaos', offered('bonk'))).toBeNull();
    expect(resolveShortcut('bonk', offered('interactions'))).toBeNull(); // Bonk not offered: no Bonk tab either
  });

  it('a Mini-jeux game opens Mini-jeux on that game; Tombola and Jeu des mots are their own modules', () => {
    expect(
      resolveShortcut(
        'random_ban_ext.casino_blackjack',
        offered('random_ban_ext'),
      ),
    ).toMatchObject({
      module: 'random_ban_ext',
      intent: { game: 'casino_blackjack' },
      color: '#ff2f55',
    });
    expect(
      resolveShortcut('random_ban_ext.casino_blackjack', offered('soundboard')),
    ).toBeNull();
    expect(
      resolveShortcut('raffle_join', offered('raffle_join')),
    ).toMatchObject({
      module: 'raffle_join',
      intent: null,
      icon: 'raffle_join',
    });
    expect(resolveShortcut('unknown', () => true)).toBeNull();
  });

  it('the manager groups sub-modules under their module; one whose group is not offered stands alone', () => {
    const groups = shortcutGroups(
      offered('random_ban_ext', 'raffle_join', 'bonk', 'soundboard'),
    );
    expect(groups.map((g) => [g.head.id, g.items.map((s) => s.id)])).toEqual([
      ['bonk', []],
      [
        'random_ban_ext',
        [
          'random_ban_ext.casino_blackjack',
          'random_ban_ext.casino_roulette',
          'random_ban_ext.casino_slot',
          'random_ban_ext.casino_book',
          'raffle_join',
          'random_ban_ext.random_ban',
        ],
      ],
      ['soundboard', []],
    ]);
  });

  it('a stored list is cleaned: known ids, no duplicate, at most the limit', () => {
    const many = [
      'tts',
      'tts',
      'nope',
      'soundboard',
      'music',
      'chaos',
      'bonk',
      'dragon',
      'raffle_join',
      'word_game',
      'commands',
      'sub_wheel',
    ];
    expect(cleanFavorites(many)).toEqual([
      'tts',
      'soundboard',
      'music',
      'chaos',
      'bonk',
      'dragon',
      'raffle_join',
      'word_game',
    ]);
    expect(cleanFavorites(many)).toHaveLength(FAVORITES_LIMIT);
    expect(cleanFavorites('tts')).toEqual([]);
  });

  it('the carousel order alternates warm and cool cards; an unknown module keeps its place after them', () => {
    const ids = [
      'tts',
      'x_new',
      'random_ban_ext',
      'music',
      'soundboard',
      'moderation',
      'interactions',
      'event_shop',
    ];
    expect(orderHubModules(ids.map((id) => ({ id }))).map((m) => m.id)).toEqual(
      [
        'interactions',
        'soundboard',
        'random_ban_ext',
        'music',
        'event_shop',
        'tts',
        'moderation',
        'x_new',
      ],
    );
  });
});

describe('reordering (the editor: drag, long press then drag, ← →)', () => {
  it('moves one entry to a slot, clamped; the same list when nothing moves', () => {
    const list = ['a', 'b', 'c', 'd'];
    expect(moveTo(list, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveTo(list, 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveTo(list, 1, 99)).toEqual(['a', 'c', 'd', 'b']);
    expect(moveTo(list, 0, -1)).toBe(list);
    expect(moveTo(list, 2, 2)).toBe(list);
    expect(moveTo(list, -1, 1)).toBe(list);
    expect(list).toEqual(['a', 'b', 'c', 'd']); // never changed in place
  });

  it('the slot under the pointer is the nearest centre, on one row or two', () => {
    const row = [10, 50, 90, 130].map((x) => ({ x, y: 20 }));
    expect(slotAt({ x: 52, y: 25 }, row)).toBe(1);
    expect(slotAt({ x: 71, y: 20 }, row)).toBe(2);
    expect(slotAt({ x: -40, y: 0 }, row)).toBe(0); // beyond the ends
    expect(slotAt({ x: 400, y: 90 }, row)).toBe(3);
    // Narrow tray: two rows of four.
    const grid = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({
      x: 20 + (i % 4) * 46,
      y: 20 + Math.floor(i / 4) * 42,
    }));
    expect(slotAt({ x: 66, y: 60 }, grid)).toBe(5);
    expect(slotAt({ x: 158, y: 18 }, grid)).toBe(3);
  });

  it('a favourite not shown now keeps its place; the shown ones take the new order', () => {
    // `music` is pinned but not offered now: the viewer reorders the three others around it.
    const items = ['tts', 'music', 'soundboard', 'dragon'];
    const shown = ['tts', 'soundboard', 'dragon'];
    const dragged = moveTo(shown, 0, 2); // tts dropped on the third slot
    expect(applyShownOrder(items, dragged)).toEqual([
      'soundboard',
      'music',
      'dragon',
      'tts',
    ]);
    expect(applyShownOrder(items, shown)).toEqual(items);
  });
});

describe('where the favourites live', () => {
  let store;
  const doc = {
    defaultView: {
      setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
      clearTimeout: (t) => globalThis.clearTimeout(t),
      requestAnimationFrame: () => 0,
    },
    createElement: () => ({}),
  };
  beforeEach(() => {
    store = new Map();
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    };
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    delete globalThis.localStorage;
  });

  it('the account’s list wins over this device’s (cleaned), and becomes this device’s copy', async () => {
    store.set(FAVORITES_KEY, JSON.stringify(['tts']));
    const client = {
      getHubFavorites: vi.fn(async () => ({
        items: ['soundboard', 'nope', 'dragon'],
      })),
      setHubFavorites: vi.fn(),
    };
    const favs = createHubFavorites({ document: doc, client });
    await favs.load('4242');
    expect(favs.items).toEqual(['soundboard', 'dragon']);
    expect(favs.source).toBe('account');
    expect(JSON.parse(store.get(FAVORITES_KEY))).toEqual([
      'soundboard',
      'dragon',
    ]);
    await favs.load('4242'); // once per identity
    expect(client.getHubFavorites).toHaveBeenCalledTimes(1);
    expect(client.setHubFavorites).not.toHaveBeenCalled();
  });

  it('an account that never chose takes this device’s list; edits are sent once settled, the whole list', async () => {
    store.set(FAVORITES_KEY, JSON.stringify(['tts', 'music']));
    const client = {
      getHubFavorites: vi.fn(async () => ({ items: null })),
      setHubFavorites: vi.fn(async () => ({})),
    };
    const favs = createHubFavorites({ document: doc, client });
    await favs.load('4242');
    await vi.runAllTimersAsync();
    expect(client.setHubFavorites).toHaveBeenLastCalledWith(['tts', 'music']);
    favs.set(['music']);
    favs.set(['music', 'chaos']);
    favs.set(['chaos', 'music', 'chaos']);
    await vi.runAllTimersAsync();
    expect(client.setHubFavorites).toHaveBeenCalledTimes(2);
    expect(client.setHubFavorites).toHaveBeenLastCalledWith(['chaos', 'music']);
  });

  it('a Core that cannot (Lab, demo, older Core, no identity): this device only, never written to an account', async () => {
    const client = {
      getHubFavorites: vi.fn(async () => {
        throw Object.assign(new Error('not_found'), { code: 'not_found' });
      }),
      setHubFavorites: vi.fn(),
    };
    const favs = createHubFavorites({ document: doc, client });
    await favs.load('4242');
    favs.set(['soundboard']);
    await vi.runAllTimersAsync();
    expect(favs.source).toBe('device');
    expect(client.setHubFavorites).not.toHaveBeenCalled();
    expect(JSON.parse(store.get(FAVORITES_KEY))).toEqual(['soundboard']);
    const anonymous = { getHubFavorites: vi.fn(), setHubFavorites: vi.fn() };
    await createHubFavorites({ document: doc, client: anonymous }).load(null);
    expect(anonymous.getHubFavorites).not.toHaveBeenCalled();
  });
});
