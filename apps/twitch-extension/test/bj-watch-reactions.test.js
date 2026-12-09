import { afterEach, describe, expect, it, vi } from 'vitest';
import { createReactions } from '../extension/shared/casino/bj-reactions.js';
import {
  MAX_SHOWN,
  MAX_SHOWN_NARROW,
  PER_SENDER,
  PROTECTED,
  admits,
  createWatchReactions,
  pickSpot,
} from '../extension/shared/casino/bj-watch-reactions.js';

// Les émotes des spectateurs du Blackjack (docs/CASINO.md § 18.10) : le plafond d'affichage, une place toujours libre
// (jamais sur une zone protégée), et la compatibilité — l'écran des réactions des joueurs (celui d'une extension pas
// encore à jour) ignore les nouveaux champs du Core. Le placement réel (PC, téléphone) : test/responsive/bj-watch-reactions.mjs.

const overlaps = (a, b) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

describe('spectators’ emotes: display cap', () => {
  it('a few at once (fewer on a narrow table), one per spectator', () => {
    expect([MAX_SHOWN, MAX_SHOWN_NARROW, PER_SENDER]).toEqual([4, 2, 1]);
    expect(admits([], 'a', 600)).toBe(true);
    expect(admits(['a', 'b', 'c'], 'd', 600)).toBe(true);
    expect(admits(['a', 'b', 'c', 'd'], 'e', 600)).toBe(false);
    expect(admits(['a', 'b'], 'c', 360)).toBe(false);
    expect(admits(['a'], 'b', 360)).toBe(true);
    expect(admits(['a'], 'a', 600)).toBe(false); // the same spectator: his previous one first
  });
});

describe('spectators’ emotes: a free spot only', () => {
  it('never over a protected rectangle nor outside the table, whatever the draw; null when nothing is free', () => {
    const W = 560;
    const H = 300;
    const blocked = [
      { left: 180, top: 0, right: 380, bottom: 90 }, // dealer
      { left: 0, top: 190, right: 560, bottom: 300 }, // seats
      { left: 200, top: 110, right: 360, bottom: 170 }, // centre
    ];
    for (let k = 0; k < 200; k++) {
      const p = pickSpot(W, H, 120, 34, blocked, () => k / 200);
      const b = { left: p.x, top: p.y, right: p.x + 120, bottom: p.y + 34 };
      expect(blocked.some((z) => overlaps(b, z))).toBe(false);
      expect(
        b.left >= 5 && b.top >= 5 && b.right <= W - 5 && b.bottom <= H - 5,
      ).toBe(true);
    }
    // Away from the centre first: the first draw is a corner.
    const first = pickSpot(W, H, 120, 34, blocked, () => 0);
    expect(first.y).toBeLessThan(60);
    expect(first.x < 60 || first.x > W - 190).toBe(true);
    expect(
      pickSpot(W, H, 120, 34, [{ left: 0, top: 0, right: W, bottom: H }]),
    ).toBeNull();
    expect(pickSpot(100, 30, 120, 34, [])).toBeNull(); // a table smaller than a bubble
  });

  it('the protected zones: cards, scores, bets, seats, tabs', () => {
    for (const sel of [
      '.dealer',
      '.tot',
      '.cards',
      '.side',
      '.spot > *',
      '.seat',
      '.myseat',
      '.tabs > *',
      '.cart',
    ])
      expect(PROTECTED.split(', ')).toContain(sel);
  });
});

// A DOM just big enough for both screens (no layout: every rectangle is given).
function fakeDom({ W = 600, H = 320 } = {}) {
  const rect = (left, top, w, h) => ({
    left,
    top,
    width: w,
    height: h,
    right: left + w,
    bottom: top + h,
  });
  const node = (tag) => {
    const n = {
      tag,
      children: [],
      dataset: {},
      style: {},
      className: '',
      offsetWidth: 110,
      offsetHeight: 26,
      setAttribute() {},
      addEventListener() {},
      append(...xs) {
        for (const x of xs) {
          x.parent = n;
          n.children.push(x);
        }
      },
      remove() {
        if (n.parent)
          n.parent.children = n.parent.children.filter((x) => x !== n);
      },
      matches: () => false,
      querySelectorAll: () => [],
      querySelector: () => null,
      getBoundingClientRect: () =>
        n.className === 'wrx-rule'
          ? rect(0, 0, 100, 0)
          : n.className === 'wrx'
            ? rect(
                parseFloat(n.style.left) || 0,
                parseFloat(n.style.top) || 0,
                110,
                26,
              )
            : rect(0, 0, W, H),
      set innerHTML(html) {
        n.html = html;
        if (html.includes('wrx-rule')) {
          const rule = node('i');
          rule.className = 'wrx-rule';
          n.append(rule);
        }
      },
      get firstElementChild() {
        return n.children[0] ?? null;
      },
    };
    return n;
  };
  vi.stubGlobal('document', { createElement: node });
  return { felt: node('div'), root: node('div'), node };
}
const prefsOf = (muted = false) => ({ get: () => ({ muted }), save() {} });
const core = (over = {}) => ({
  on: true,
  dealer: true,
  ids: ['r1', 'r9'],
  sub: 'no',
  watch_on: true,
  watch_can: true,
  seq: 0,
  list: [],
  watch: [],
  ...over,
});
const w = (n, name, r = 'r1', age_ms = 100) => ({ n, r, name, age_ms });

describe('spectators’ emotes: what the screen shows', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('new ones only, never a past or an old one, never an unknown id, at most MAX_SHOWN, one per spectator', () => {
    vi.useFakeTimers();
    const { felt } = fakeDom();
    const x = createWatchReactions({ felt, prefs: prefsOf() });
    const layer = felt.children[0];
    const shown = () =>
      layer.children
        .filter((n) => n.className === 'wrx')
        .map((n) => n.dataset.from);
    // The first state (opening, reconnection): its reactions are past ones.
    x.receive(core({ seq: 2, watch: [w(1, 'Avant'), w(2, 'Avant2')] }));
    expect(shown()).toEqual([]);
    x.receive(
      core({
        seq: 6,
        watch: [
          w(1, 'Avant'),
          w(3, 'Ana'),
          w(4, 'Ana', 'r9'),
          w(5, 'Vieux', 'r1', 4000),
          w(6, 'Inconnu', 'zz'),
        ],
      }),
    );
    expect(shown()).toEqual(['Ana']);
    x.receive(
      core({ seq: 12, watch: [7, 8, 9, 10, 11, 12].map((n) => w(n, `V${n}`)) }),
    );
    expect(shown().length).toBe(MAX_SHOWN);
    expect(x.canSend()).toBe(true);
    // Each one disappears by itself.
    vi.advanceTimersByTime(3000);
    expect(shown()).toEqual([]);
    // Nothing is ever replayed.
    x.receive(core({ seq: 12, watch: [w(12, 'V12')] }));
    expect(shown()).toEqual([]);
    vi.useRealTimers();
  });

  it('muted by the viewer, switched off by the streamer, or a Core that does not relay them: nothing, and no button', () => {
    const { felt } = fakeDom();
    const count = () =>
      felt.children.at(-1).children.filter((n) => n.className === 'wrx').length;
    const muted = createWatchReactions({ felt, prefs: prefsOf(true) });
    muted.receive(core());
    muted.receive(core({ seq: 1, watch: [w(1, 'Ana')] }));
    expect(count()).toBe(0);
    for (const caps of [
      { watch_on: false, watch_can: false },
      { on: false },
      { watch_on: undefined, watch_can: undefined, watch: undefined },
    ]) {
      const x = createWatchReactions({ felt, prefs: prefsOf() });
      x.receive(core(caps));
      x.receive(
        core({
          ...caps,
          seq: 1,
          ...(caps.watch_on === undefined && !('on' in caps)
            ? {}
            : { watch: [w(1, 'Ana')] }),
        }),
      );
      expect(count()).toBe(0);
      expect(x.canSend()).toBe(false);
    }
    // An anonymous spectator sees them but has no button.
    const anon = createWatchReactions({ felt, prefs: prefsOf() });
    anon.receive(core({ watch_can: false }));
    anon.receive(core({ watch_can: false, seq: 1, watch: [w(1, 'Ana')] }));
    expect(count()).toBe(1);
    expect(anon.canSend()).toBe(false);
  });
});

describe('an extension not yet updated', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('the players’ reactions screen ignores the spectators’ fields: nothing shown, nothing thrown, its sequence follows', () => {
    const { felt, root, node } = fakeDom();
    const seats = new Map([[2, node('div')]]);
    const seatsEl = Object.assign(node('div'), {
      classList: { contains: () => false },
    });
    const shown = [];
    const old = createReactions({
      root,
      felt,
      seatsEl,
      seatEl: (seat) => {
        shown.push(seat);
        return seats.get(seat) ?? null;
      },
      send: async () => {},
      toast: () => {},
      prefs: prefsOf(),
    });
    old.receive(core());
    // The new Core: spectators' emotes in `watch` only — `list` never carries a seat the old screen does not know.
    expect(() =>
      old.receive(
        core({
          seq: 9,
          list: [],
          watch: [w(8, 'Ana'), w(9, 'Bo', 's1')],
          watch_extra: { any: 1 },
        }),
      ),
    ).not.toThrow();
    expect(shown).toEqual([]);
    expect(old.enabled()).toBe(true);
  });
});
