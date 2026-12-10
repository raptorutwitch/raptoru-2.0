import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FAVORITES_LIMIT,
  cleanFavorites,
  orderHubModules,
  resolveShortcut,
  shortcutGroups,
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
