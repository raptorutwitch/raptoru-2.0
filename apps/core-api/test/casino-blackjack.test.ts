import { describe, expect, it } from 'vitest';
// @ts-expect-error -- the validated prototype is plain JavaScript (the reference the port is compared with)
import * as P from '../../../prototypes/casino-blackjack/src/rules.js';
// @ts-expect-error -- the validated prototype is plain JavaScript (the reference the port is compared with)
import * as PB from '../../../prototypes/casino-emotes/src/engine.js';
import * as B from '../src/casino/book.js';
import { BlackjackService } from '../src/casino/blackjack/service.js';
import * as R from '../src/casino/blackjack/rules.js';
import { seededRng, type IntRng } from '../src/casino/rng.js';
import { bookMaxBet, CasinoError } from '../src/casino/service.js';
import { editWallet } from '../src/lab-moderation/store.js';
import { setup, type TestCore } from './helpers.js';

// Casino V1 (docs/CASINO.md § 12–13) — the Core's blackjack tables and emote machine. The rules are the validated
// prototypes' (parity below); the service pays once, keeps the hole card and the shoe secret, survives a restart, and
// opens tables atomically. PGlite (one connection); the two-pool races: casino-blackjack.integration.test.ts.

const CH = '83603689';
const V = (n: number) => ({ id: String(9100 + n), display_name: `Joueur${n}` });
const [A, Bo, C] = [V(1), V(2), V(3)];

async function lab(players = [A, Bo, C], tokens = 100_000) {
  const core = await setup();
  for (const v of players)
    await editWallet(
      core.db,
      core.clock.now(),
      CH,
      v.id,
      'set',
      { tokens },
      'test',
    );
  await core.moduleSettings.set(CH, 'casino.open', 1, 'test');
  await core.db.query(
    `insert into lab_stream_sessions (session_id, channel_id, started_at, source, started_by)
     values (gen_random_uuid(), $1, $2, 'simulated', 'test')`,
    [CH, core.clock.now()],
  );
  return core;
}
const tokens = async (core: TestCore, v = A) =>
  (await core.economy.balances(core.db, CH, v.id)).tokens;
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return e instanceof CasinoError ? e.code : `throw:${(e as Error).message}`;
  }
};
/** Time passes: the players' screens poll (presence), the Core's ticker runs the due steps. */
async function run(
  core: TestCore,
  ms: number,
  players: { id: string; display_name: string }[],
  tableId: string,
) {
  for (let t = 0; t < ms; t += 100) {
    for (const p of players) await core.blackjack.state(CH, tableId, p);
    await core.blackjack.tick();
    core.clock.advance(100);
  }
}
async function until(
  core: TestCore,
  players: { id: string; display_name: string }[],
  tableId: string,
  pred: (s: Awaited<ReturnType<BlackjackService['state']>>['state']) => boolean,
  max = 120_000,
) {
  for (let t = 0; t < max; t += 100) {
    const s = (await core.blackjack.state(CH, tableId, players[0] ?? null))
      .state;
    if (pred(s)) return s;
    await run(core, 100, players, tableId);
  }
  throw new Error('never reached');
}
/** Everyone seated stands until the round settles. */
async function standAll(
  core: TestCore,
  players: { id: string; display_name: string }[],
  tableId: string,
) {
  for (;;) {
    const s = await until(
      core,
      players,
      tableId,
      (x) => x.phase === 'settled' || !!x.turn,
    );
    if (s.phase === 'settled') return s;
    const who = players.find((p) => p.id === s.seats[s.turn!.seat]!.user);
    if (!who) {
      await run(core, 600, players, tableId); // a player who left: the Core stands for them
      continue;
    }
    await core.blackjack.act(CH, who, {
      type: 'stand',
      token: s.turn!.token,
      action_id: s.turn!.token,
    });
  }
}
const wallOps = async (core: TestCore, v = A) =>
  (
    await core.db.query<{ n: number }>(
      `select count(*)::int as n from lab_wallet_ledger where channel_id = $1 and viewer_id = $2 and reason like 'casino:bj:%'`,
      [CH, v.id],
    )
  )[0]?.n ?? 0;

describe('blackjack rules — identical to the validated prototype', () => {
  it('totals, actions, settlement, insurance on 20 000 random hands', () => {
    const rng = seededRng(7);
    for (let k = 0; k < 20_000; k++) {
      const n = 2 + rng.int(3);
      const hand = Array.from({ length: n }, () => rng.int(416));
      const dealer = Array.from({ length: 2 + rng.int(3) }, () => rng.int(416));
      const opts = { fromSplit: rng.int(4) === 0, splitAces: false };
      expect(R.total(hand)).toEqual(P.total(hand));
      expect(R.dealerOutcome(dealer)).toEqual(P.dealerOutcome(dealer));
      const h = R.newHand(hand, 100, opts);
      expect(R.settleHand(h, dealer)).toEqual(
        P.settleHand(P.newHand(hand, 100, opts), dealer),
      );
      const hc = 1 + rng.int(4);
      const bal = rng.int(300);
      expect(R.actions(h, { handsCount: hc, balance: bal })).toEqual(
        P.actions(P.newHand(hand, 100, opts), { handsCount: hc, balance: bal }),
      );
      expect(R.insurancePayout(50, dealer)).toBe(P.insurancePayout(50, dealer));
    }
  });
});

describe('blackjack settlement — natural vs ordinary 21 (viewer report, 11/12)', () => {
  // Card ids: rank = id % 13 + 1 (0 = A♠, 9 = 10♠, 12 = K♠, 6 = 7♠; +13 = another suit).
  const hand = (cards: number[], fromSplit = false) =>
    R.newHand(cards, 100, { fromSplit });
  const NAT = [0, 12]; // A K
  const D21_3 = [12, 4, 5]; // K 5 6 = 21 in three cards
  const P21_3 = [6, 19, 32]; // 7 7 7
  it('a natural is exactly two cards on the deal; three cards to 21 is an ordinary 21 for both sides', () => {
    expect(R.isNatural(NAT)).toBe(true);
    expect(R.isNatural(P21_3)).toBe(false);
    expect(R.dealerOutcome(D21_3)).toBe(21);
    expect(R.dealerOutcome(NAT)).toBe('BJ');
  });
  it('two ordinary 21s push (stake back)', () => {
    expect(R.settleHand(hand(P21_3), D21_3)).toEqual({
      verdict: 'push',
      payout: 100,
    });
  });
  it('a natural beats an ordinary 21 (3:2); an ordinary 21 loses to a natural', () => {
    expect(R.settleHand(hand(NAT), D21_3)).toEqual({
      verdict: 'blackjack',
      payout: 250,
    });
    expect(R.settleHand(hand(P21_3), NAT)).toEqual({
      verdict: 'lose',
      payout: 0,
    });
  });
  it('two naturals push', () => {
    expect(R.settleHand(hand(NAT), [13, 25])).toEqual({
      verdict: 'push',
      payout: 100,
    });
  });
  it('21 in two cards after a split is an ordinary 21: 1:1 against 20, a push against a three-card 21', () => {
    expect(R.isNatural(NAT, true)).toBe(false);
    expect(R.settleHand(hand(NAT, true), [12, 9])).toEqual({
      verdict: 'win',
      payout: 200,
    });
    expect(R.settleHand(hand(NAT, true), D21_3)).toEqual({
      verdict: 'push',
      payout: 100,
    });
  });
});

describe('emote machine — identical to the validated prototype (RTP 95.23 %)', () => {
  it('the same draws give the same rounds (base, feature, free spins, expansion)', () => {
    for (let seed = 1; seed <= 3000; seed++) {
      const a = seededRng(seed);
      const b = seededRng(seed);
      const core = B.playRound(a, 100);
      const proto = PB.playRound(
        {
          int: (n: number) => b.int(n),
          float: () => b.int(1 << 30) / (1 << 30),
        } as never,
        100,
      );
      expect(core).toEqual(proto);
    }
  });
  it('a forced feature (Lab scenario) uses real strip positions', () => {
    const r = B.playRound(seededRng(5), 100, {
      bonus: 3,
      symbol: 'p1',
      expand: 3,
    });
    expect(r.base.eval.scatter.count).toBeGreaterThanOrEqual(3);
    expect(r.feature?.symbol).toBe('p1');
    expect(r.feature?.spins[0]?.expansion?.n).toBe(3);
  });
});

describe('blackjack service — tables, money, secrets', () => {
  it('the first player opens table n°1; a full table (10) opens n°2; one table per player', async () => {
    const players = Array.from({ length: 11 }, (_, i) => V(10 + i));
    const core = await lab(players);
    const [j1, j2] = await Promise.all([
      core.blackjack.join(CH, players[0]!, {}),
      core.blackjack.join(CH, players[1]!, {}),
    ]);
    expect(j1.table).toBe(j2.table);
    expect([j1.created, j2.created].filter(Boolean)).toHaveLength(1);
    for (const p of players.slice(2, 10))
      expect((await core.blackjack.join(CH, p, {})).table).toBe(j1.table);
    const eleventh = await core.blackjack.join(CH, players[10]!, {});
    expect(eleventh.table).not.toBe(j1.table);
    expect(eleventh.created).toBe(true);
    const again = await core.blackjack.join(CH, players[0]!, {});
    expect(again).toMatchObject({ table: j1.table, already: true });
    const lobby = await core.blackjack.tables(CH, players[0]!);
    expect(lobby.tables.map((t) => [t.no, t.players])).toEqual([
      [1, 10],
      [2, 1],
    ]);
    expect(
      await code(core.blackjack.join(CH, V(99), { table_id: j1.table })),
    ).not.toBe('ok');
  });

  it('a chosen seat already taken is refused (never another seat silently)', async () => {
    const core = await lab();
    const t = (await core.blackjack.join(CH, A, { seat: 4 })).table;
    expect(
      await code(core.blackjack.join(CH, Bo, { table_id: t, seat: 4 })),
    ).toBe('seat_taken');
    expect(
      (await core.blackjack.join(CH, Bo, { table_id: t, seat: 5 })).seat,
    ).toBe(5);
  });

  it('bets: one reservation adjusted, PRÊT locks, a dealer bust pays every live hand once; history rows', async () => {
    const core = await lab();
    const t = (await core.blackjack.join(CH, A, {})).table;
    await core.blackjack.join(CH, Bo, {});
    const b0 = await tokens(core);
    await core.blackjack.bet(CH, A, { main: 300, side: { BUST: 10 } });
    await core.blackjack.bet(CH, A, { main: 100, side: { BUST: 10 } });
    expect(b0 - (await tokens(core))).toBe(110);
    await core.blackjack.rig(CH, A, {
      seats: { '0': [10, 2], '1': [10, 5] },
      dealer: [6, 10],
      then: [10, 10, 10],
    });
    await core.blackjack.bet(CH, A, {
      main: 100,
      side: { BUST: 10 },
      ready: true,
    });
    expect(
      await code(core.blackjack.bet(CH, A, { main: 200, ready: true })),
    ).toBe('bets_locked');
    await core.blackjack.bet(CH, Bo, { main: 200, ready: true });
    // Hidden information: the hole card and the shoe's order never leave the Core.
    const mid = await until(core, [A, Bo], t, (x) => !!x.turn);
    expect(mid.dealer.cards[1]).toMatchObject({ hidden: true });
    expect(JSON.stringify(mid.shoe)).not.toContain('cards');
    const spect = (await core.blackjack.state(CH, t, null)).state;
    expect(spect.seats.every((s) => !s || !s.me)).toBe(true);
    expect(spect.seats[0]!.side).toBeNull();
    // A hits to 22 (bust), B stands on 15; the dealer busts (26).
    let s: typeof mid;
    for (;;) {
      s = await until(
        core,
        [A, Bo],
        t,
        (x) => x.phase === 'settled' || !!x.turn,
      );
      if (s.phase === 'settled') break;
      const who = s.seats[s.turn!.seat]!.user === A.id ? A : Bo;
      await core.blackjack.act(CH, who, {
        type: who === A ? 'hit' : 'stand',
        token: s.turn!.token,
        action_id: s.turn!.token,
      });
      // A resent action: the same reply, never a second card.
      await core.blackjack.act(CH, who, {
        type: who === A ? 'hit' : 'stand',
        token: s.turn!.token,
        action_id: s.turn!.token,
      });
    }
    expect(s.outcome).toBe('BUST');
    expect(s.seats[0]!.hands[0]!.verdict).toBe('bust');
    expect(s.seats[1]!.hands[0]!.verdict).toBe('win');
    expect(
      s.seats.every((p) => !p || p.hands.every((h) => h.verdict !== 'push')),
    ).toBe(true);
    expect((await tokens(core)) - b0).toBe(-100 + 24);
    expect((await tokens(core, Bo)) - 100_000).toBe(200);
    // Replaying the settlement pays nothing more (keys).
    const ops = await wallOps(core);
    await run(core, 2000, [A, Bo], t);
    expect(await wallOps(core)).toBe(ops);
    const rows = await core.db.query<{
      viewer_id: string;
      bet: number;
      payout: number;
      game: string;
    }>(
      "select viewer_id, bet, payout, game from casino_rounds where game = 'blackjack' order by viewer_id",
    );
    expect(rows.map((r) => [r.viewer_id, r.bet, r.payout])).toEqual([
      [A.id, 110, 34],
      [Bo.id, 200, 400],
    ]);
    const h = (await core.casino.history(CH, A, {
      game: 'blackjack',
    })) as unknown as { rounds: unknown[] };
    expect(JSON.stringify(h)).toContain('blackjack');
    // The real cards are kept with the round (the « Voir les cartes » history view, 11/12): the dealer's and each hand's.
    const [mine] = await core.db.query<{
      outcome: {
        dealer_cards: number[];
        player: { hands: { cards: number[]; total: number }[] };
      };
    }>(
      "select outcome from casino_rounds where game = 'blackjack' and viewer_id = $1",
      [A.id],
    );
    expect(mine!.outcome.dealer_cards.map(R.valueOf)).toEqual([6, 10, 10]);
    expect(mine!.outcome.player.hands[0]!.cards.map(R.valueOf)).toEqual([
      10, 2, 10,
    ]);
    expect(s.history.at(-1)!.dealerCards).toEqual(mine!.outcome.dealer_cards);
  });

  it('split: two hands, two stakes, settled independently; a resent split never debits twice (post-live audit BJ-01/BJ-07)', async () => {
    const core = await lab([A]);
    const t = (await core.blackjack.join(CH, A, {})).table;
    const b0 = await tokens(core);
    await core.blackjack.rig(CH, A, {
      seats: { '0': [8, 8] },
      dealer: [6, 10],
      then: [10, 3, 10, 4],
    });
    await core.blackjack.bet(CH, A, { main: 100, ready: true });
    let s = await until(core, [A], t, (x) => !!x.turn);
    expect(s.seats[0]!.hands).toHaveLength(1);
    const splitToken = s.turn!.token;
    await core.blackjack.act(CH, A, {
      type: 'split',
      token: splitToken,
      action_id: 'split1',
    });
    // A resent split (double-click, or a lost reply): the same reply, never a second stake taken.
    await core.blackjack.act(CH, A, {
      type: 'split',
      token: splitToken,
      action_id: 'split1',
    });
    expect(b0 - (await tokens(core))).toBe(200); // one extra stake (the split), never two
    s = await until(core, [A], t, (x) => !!x.turn);
    expect(s.seats[0]!.hands.map((h) => h.cards.length)).toEqual([2, 1]); // hand 2 waits for its own card
    await core.blackjack.act(CH, A, {
      type: 'stand',
      token: s.turn!.token,
      action_id: s.turn!.token,
    });
    s = await until(core, [A], t, (x) => !!x.turn);
    expect(s.seats[0]!.hands[1]!.cards).toHaveLength(2); // dealt automatically once it became active
    await core.blackjack.act(CH, A, {
      type: 'hit',
      token: s.turn!.token,
      action_id: s.turn!.token,
    });
    s = await until(core, [A], t, (x) => x.phase === 'settled');
    expect(s.outcome).toBe(20);
    expect(s.seats[0]!.hands.map((h) => [h.total, h.verdict])).toEqual([
      [18, 'lose'],
      [21, 'win'],
    ]);
    // Hand 1 lost its 100, hand 2 won +100 (1:1, not a natural once split): net zero, never a "push" (BJ-07).
    expect((await tokens(core)) - b0).toBe(0);
    const rows = await core.db.query<{ bet: number; payout: number }>(
      "select bet, payout from casino_rounds where game = 'blackjack' and viewer_id = $1",
      [A.id],
    );
    expect(rows).toEqual([{ bet: 200, payout: 200 }]);
    // Replaying the whole settlement pays nothing more (each hand keyed by its own index).
    const ops = await wallOps(core);
    await run(core, 2000, [A], t);
    expect(await wallOps(core)).toBe(ops);
  });

  it('split, hand by hand: Tirer / Doubler only touch the active hand; the next hand gets ONE card when its turn comes (Antoni 21/11)', async () => {
    const core = await lab([A]);
    const t = (await core.blackjack.join(CH, A, {})).table;
    // 8/8 against a 6: after the split, hand 1 draws 2, then 3, 2, 10 (25: bust); hand 2 receives 3 (11), doubles on 10.
    await core.blackjack.rig(CH, A, {
      seats: { '0': [8, 8] },
      dealer: [6, 10],
      then: [2, 3, 2, 10, 3, 10],
    });
    await core.blackjack.bet(CH, A, { main: 100, ready: true });
    const act = async (type: string) => {
      const s = await until(core, [A], t, (x) => !!x.turn);
      await core.blackjack.act(CH, A, {
        type,
        token: s.turn!.token,
        action_id: s.turn!.token,
      });
      return s.turn!.hand;
    };
    const next = () =>
      until(core, [A], t, (x) => !!x.turn || x.phase !== 'players');
    const counts = async () =>
      (await next()).seats[0]!.hands.map((h) => h.cards.length);
    expect(await act('split')).toBe(0);
    expect(await counts()).toEqual([2, 1]); // hand 1 gets its 2nd card at once; hand 2 waits for its own turn
    expect(await act('hit')).toBe(0);
    expect(await counts()).toEqual([3, 1]); // ONE card, on hand 1 only
    expect(await act('hit')).toBe(0);
    expect(await counts()).toEqual([4, 1]);
    expect(await act('hit')).toBe(0); // 8 + 2 + 3 + 2 + 10 = 25: hand 1 is over
    let s = await next();
    expect(s.turn!.hand).toBe(1);
    expect(s.seats[0]!.hands.map((h) => [h.cards.length, h.total])).toEqual([
      [5, 25],
      [2, 11], // exactly one card, dealt by the engine (no click), when hand 2 became active
    ]);
    expect(await act('double')).toBe(1);
    s = await until(core, [A], t, (x) => x.phase === 'settled');
    // The double doubled hand 2's stake only; hand 1 kept its cards and its stake.
    expect(
      s.seats[0]!.hands.map((h) => [h.cards.length, h.stake, h.doubled]),
    ).toEqual([
      [5, 100, false],
      [3, 200, true],
    ]);
    expect(s.seats[0]!.hands.map((h) => h.verdict)[0]).toBe('bust');
  });

  it('insurance: offered on an Ace, at most half; paid 2:1 on a dealer blackjack', async () => {
    const core = await lab();
    const t = (await core.blackjack.join(CH, A, {})).table;
    await core.blackjack.join(CH, Bo, {});
    await core.blackjack.rig(CH, A, {
      seats: { '0': [10, 9], '1': [10, 8] },
      dealer: [1, 10],
    });
    await core.blackjack.bet(CH, A, { main: 100, ready: true });
    await core.blackjack.bet(CH, Bo, { main: 200, ready: true });
    const s = await until(core, [A, Bo], t, (x) => x.phase === 'insurance');
    expect(s.dealer.cards[1]).toMatchObject({ hidden: true });
    expect(await code(core.blackjack.insure(CH, A, { stake: 60 }))).toBe(
      'bad_insurance',
    );
    await core.blackjack.insure(CH, A, { stake: 50, action_id: 'ins1' });
    await core.blackjack.insure(CH, A, { stake: 50, action_id: 'ins1' });
    await core.blackjack.insure(CH, Bo, { stake: 0 });
    const end = await until(core, [A, Bo], t, (x) => x.phase === 'settled');
    expect(end.seats[0]!.result!.insurance).toEqual({ stake: 50, payout: 150 });
    expect(await tokens(core)).toBe(100_000);
    expect(await tokens(core, Bo)).toBe(100_000 - 200);
  });

  it('a Core restart in the middle of a decision: the saved step runs late (STAND), paid once', async () => {
    const core = await lab();
    const t = (await core.blackjack.join(CH, A, {})).table;
    await core.blackjack.rig(CH, A, {
      seats: { '0': [10, 9] },
      dealer: [9, 8],
    });
    await core.blackjack.bet(CH, A, { main: 100, ready: true });
    await until(core, [A], t, (x) => !!x.turn);
    // The process dies: a new service on the same database, its memory empty (no presence, no waiter).
    const reborn = new BlackjackService(
      core.db,
      core.clock,
      core.economy,
      core.casino,
    );
    core.clock.advance(60_000);
    for (let k = 0; k < 200; k++) {
      await reborn.tick();
      core.clock.advance(250);
    }
    const s = (await reborn.state(CH, t, A)).state;
    expect(s.history.at(-1)?.players[0]?.hands[0]?.verdict).toBe('win'); // 19 against 17, played by STAND
    expect(await tokens(core)).toBe(100_000 + 100);
  });

  it('a player who leaves mid-round: the hand stands and is paid; back = the same seat and hand', async () => {
    const core = await lab();
    const t = (await core.blackjack.join(CH, A, {})).table;
    await core.blackjack.join(CH, Bo, {});
    await core.blackjack.rig(CH, A, {
      seats: { '0': [10, 9], '1': [10, 7] },
      dealer: [9, 8],
    });
    await core.blackjack.bet(CH, A, { main: 100, ready: true });
    await core.blackjack.bet(CH, Bo, { main: 100, ready: true });
    await until(core, [A, Bo], t, (x) => !!x.turn);
    expect(await core.blackjack.leave(CH, A)).toMatchObject({ engaged: true });
    expect(await core.blackjack.join(CH, A, {})).toMatchObject({
      table: t,
      seat: 0,
      resumed: true,
    });
    await core.blackjack.leave(CH, A);
    await standAll(core, [Bo], t);
    expect(await tokens(core)).toBe(100_000 + 100);
  });

  it('refused before the deal: too big a bet (the largest possible given), closed game, spectators never act', async () => {
    const core = await lab();
    await core.moduleSettings.set(CH, 'casino.bj_max_win', 100_000, 'test');
    await core.blackjack.join(CH, A, {});
    let e: unknown = null;
    await core.blackjack.bet(CH, A, { main: 20_000 }).catch((x) => (e = x));
    expect(e).toBeInstanceOf(CasinoError);
    expect((e as CasinoError).code).toBe('max_win');
    expect((e as CasinoError).details.max).toBe(12_500);
    expect(await tokens(core)).toBe(100_000);
    await core.moduleSettings.set(CH, 'casino.blackjack_open', 0, 'test');
    expect(await code(core.blackjack.bet(CH, A, { main: 100 }))).toBe(
      'game_closed',
    );
    expect(await code(core.blackjack.join(CH, Bo, {}))).toBe('game_closed');
    expect(await code(core.blackjack.bet(CH, C, { main: 100 }))).toBe(
      'not_seated',
    );
  });

  it('the chat announcement: the creator only, on click, once; then a channel cooldown', async () => {
    const core = await lab();
    // Off by default since tables open freely (§ 18): the streamer offers it explicitly.
    expect(
      await code(
        core.blackjack.announce(CH, A, '00000000-0000-4000-8000-000000000001'),
      ),
    ).toBe('announce_off');
    await core.moduleSettings.set(CH, 'casino.bj_announce', 1, 'test');
    const j = await core.blackjack.join(CH, A, {});
    expect(j.created).toBe(true);
    await core.blackjack.join(CH, Bo, {});
    expect(await code(core.blackjack.announce(CH, Bo, j.table))).toBe(
      'not_creator',
    );
    expect(await core.blackjack.announce(CH, A, j.table)).toMatchObject({
      announced: true,
    });
    expect(await core.blackjack.announce(CH, A, j.table)).toMatchObject({
      already: true,
    });
    const steps = await core.db.query<{ n: number }>(
      "select count(*)::int as n from cmd_steps where origin = 'module:casino'",
    );
    expect(steps[0]!.n).toBe(1);
  });
});

describe('emote machine service — one intent, one round, paid once', () => {
  it('spin, replay, bounds, Lab scenario refused outside the Lab', async () => {
    const core = await lab([A]);
    core.casino.rng = seededRng(11) as IntRng;
    const r1 = (await core.casino.spinBook(CH, A, {
      key: 'book-key-0001',
      bet: 100,
    })) as { round: { payout: number }; replayed: boolean };
    const r2 = (await core.casino.spinBook(CH, A, {
      key: 'book-key-0001',
      bet: 100,
    })) as { replayed: boolean };
    expect(r2.replayed).toBe(true);
    expect(await tokens(core)).toBe(100_000 - 100 + r1.round.payout);
    expect(
      await code(
        core.casino.spinBook(CH, A, { key: 'book-key-0002', bet: 5_000 }),
      ),
    ).toBe('above_max');
    expect(
      await code(
        core.casino.spinBook(CH, A, { key: 'book-key-0003', bet: 15 }),
      ),
    ).toBe('invalid_bet');
    const forced = (await core.casino.spinBook(CH, A, {
      key: 'book-key-0004',
      bet: 100,
      test: { bonus: 3 },
    })) as {
      round: { outcome: { feature: unknown } };
    };
    expect(forced.round.outcome.feature).not.toBeNull();
  });
});

// 11/12 (Antoni): the emote machine's bet follows the balance — 1 % of it, from 1 000 to 10 000, never above the
// balance — and a round's win is capped at ×500 the bet (RTP ≈ 94.9 % at every bet, docs/CASINO.md § 13).
describe('emote machine — the bet allowed follows the balance; the win is capped per bet', () => {
  const L = {
    book_min_bet: 20,
    book_max_bet: 10_000,
    book_max_bet_base: 1_000,
    book_max_bet_pct: 1,
  };
  it('1 % of the balance, rounded down to 10, between the guaranteed 1 000 and the 10 000 ceiling', () => {
    expect(
      [0, 50_000, 123_456, 345_678, 500_000, 1_000_000, 8_000_000].map((b) =>
        bookMaxBet(L, b),
      ),
    ).toEqual([1_000, 1_000, 1_230, 3_450, 5_000, 10_000, 10_000]);
    expect(bookMaxBet({ ...L, book_max_bet_pct: 0 }, 9_000_000)).toBe(1_000);
  });
  it('the Core refuses above the viewer’s own maximum (with it), takes it at the maximum; the screen gets it', async () => {
    const core = await lab([A, Bo], 345_678);
    await editWallet(
      core.db,
      core.clock.now(),
      CH,
      Bo.id,
      'set',
      { tokens: 2_000_000 },
      'test',
    );
    const refused = await core.casino
      .spinBook(CH, A, { key: 'book-max-0001', bet: 3_460 })
      .catch((e: CasinoError) => e);
    expect(refused).toMatchObject({
      code: 'above_max',
      details: { max: 3_450 },
    });
    expect(await tokens(core)).toBe(345_678);
    await core.casino.spinBook(CH, A, { key: 'book-max-0002', bet: 3_450 });
    // The whale: 10 000, not more (the ceiling, before the wallet is even read).
    await core.casino.spinBook(CH, Bo, { key: 'book-max-0003', bet: 10_000 });
    expect(
      await code(
        core.casino.spinBook(CH, Bo, { key: 'book-max-0004', bet: 10_010 }),
      ),
    ).toBe('above_max');
    const st = (await core.casino.viewerState(CH, Bo)) as unknown as {
      limits: Record<string, number>;
    };
    expect(st.limits).toMatchObject({
      book_max_bet_ceiling: 10_000,
      book_max_bet_base: 1_000,
      book_max_bet_pct: 1,
      book_max_win_x: 500,
    });
    expect(st.limits.book_max_bet).toBe(
      bookMaxBet(st.limits as typeof L, await tokens(core, Bo)),
    );
  });
  it('a round (free spins included) is paid up to ×book_max_win_x the bet, marked « plafonné »; not the global cap', async () => {
    const core = await lab([A], 1_000_000);
    core.casino.rng = seededRng(5) as IntRng;
    await core.moduleSettings.set(CH, 'casino.book_max_win_x', 50, 'test');
    let capped: { payout: number; raw_payout: number; capped: boolean } | null =
      null;
    for (let i = 0; i < 40 && !capped; i++) {
      const r = (await core.casino.spinBook(CH, A, {
        key: `book-cap-${String(i).padStart(4, '0')}`,
        bet: 1_000,
        test: { bonus: 5, big: true },
      })) as { round: { payout: number; raw_payout: number; capped: boolean } };
      if (r.round.capped) capped = r.round;
    }
    expect(capped).toMatchObject({ payout: 50_000, capped: true });
    expect(capped!.raw_payout).toBeGreaterThan(50_000);
  });
});

// 09/12 (Antoni): split Aces are played like any hand (several hits, a stand, a bust; Ace + 10 stays a plain 21; no
// re-split and no double, as before), and the dealer draws nothing when no hand and no bank bet waits for its total.
describe('blackjack — split Aces play on; the dealer stops when nobody is left to beat', () => {
  type Viewer = typeof A;
  interface Rig {
    seats: Record<string, number[]>;
    dealer: number[];
    then?: number[];
  }
  async function seat(players: Viewer[]) {
    const core = await lab(players);
    let t = '';
    for (const p of players) t = (await core.blackjack.join(CH, p, {})).table;
    return { core, t };
  }
  /** One rigged round (Lab): everyone bets 100 (+ the first player's bank bets) and says PRÊT. `net()` = each
   * player's Jetons won or lost since. */
  async function round(
    core: TestCore,
    t: string,
    players: Viewer[],
    rig: Rig,
    side?: Record<string, number>,
  ) {
    const open = await until(core, players, t, (x) => x.phase === 'betting');
    const before = await Promise.all(players.map((p) => tokens(core, p)));
    await core.blackjack.rig(CH, players[0]!, rig);
    for (const [k, p] of players.entries())
      await core.blackjack.bet(CH, p, {
        main: 100,
        ...(k === 0 && side ? { side } : {}),
        ready: true,
      });
    return {
      dealt: open.shoe.dealt,
      net: () =>
        Promise.all(
          players.map(async (p, k) => (await tokens(core, p)) - before[k]!),
        ),
    };
  }
  const turnOrEnd = (core: TestCore, players: Viewer[], t: string) =>
    until(core, players, t, (x) => x.phase === 'settled' || !!x.turn);
  /** Plays the round to its settlement: `decide` answers every turn. */
  async function play(
    core: TestCore,
    players: Viewer[],
    t: string,
    decide: (seat: number, hand: number) => string,
  ) {
    for (;;) {
      const s = await turnOrEnd(core, players, t);
      if (s.phase === 'settled') return s;
      const who = players.find((p) => p.id === s.seats[s.turn!.seat]!.user)!;
      await core.blackjack.act(CH, who, {
        type: decide(s.turn!.seat, s.turn!.hand),
        token: s.turn!.token,
        action_id: s.turn!.token,
      });
    }
  }
  const hands = (s: Awaited<ReturnType<typeof play>>, i: number) =>
    s.seats[i]!.hands.map((h) => [h.cards.length, h.total, h.verdict]);

  it('split Aces: several hits and a stand; no re-split, no double; Ace + 10 is a plain 21 paid 1:1; resent and concurrent hits draw ONE card', async () => {
    const { core, t } = await seat([A]);
    // A/A against 10 + 7 (17). Hand 1: A, then 2, 10, 4 (18, stands). Hand 2 receives a 10: 21, not a blackjack.
    const r = await round(core, t, [A], {
      seats: { '0': [1, 1] },
      dealer: [10, 7],
      then: [1, 2, 10, 4, 10],
    });
    const send = async (type: string, id: string) => {
      const s = await turnOrEnd(core, [A], t);
      return core.blackjack.act(CH, A, {
        type,
        token: s.turn!.token,
        action_id: id,
      });
    };
    await send('split', 'split');
    let s = await turnOrEnd(core, [A], t);
    // The hand is NOT closed by its second card any more: it is the player's turn on it.
    expect(s.turn).toMatchObject({ seat: 0, hand: 0 });
    expect(
      s.seats[0]!.hands.map((h) => [h.cards.length, h.total, h.splitAces]),
    ).toEqual([
      [2, 12, true],
      [1, 11, true],
    ]);
    expect(s.seats[0]!.hands.every((h) => !h.done)).toBe(true);
    // Unchanged rules: Aces are split once and a split Ace is never doubled — refused, nothing debited.
    expect(await code(send('split', 'resplit'))).toBe('not_allowed');
    expect(await code(send('double', 'double'))).toBe('not_allowed');
    expect(await r.net()).toEqual([-200]);
    // A resent hit (same intent): the same reply, never a second card.
    const hit1 = { type: 'hit', token: s.turn!.token, action_id: 'hit1' };
    await core.blackjack.act(CH, A, hit1);
    await core.blackjack.act(CH, A, hit1);
    s = await turnOrEnd(core, [A], t);
    expect(s.turn).toMatchObject({ seat: 0, hand: 0 });
    expect(hands(s, 0)[0]).toEqual([3, 14, null]);
    // Five different clicks on the same turn at once: ONE card, the others refused.
    const token = s.turn!.token;
    const clicks = await Promise.all(
      Array.from({ length: 5 }, (_, k) =>
        code(
          core.blackjack.act(CH, A, {
            type: 'hit',
            token,
            action_id: `hit2-${k}`,
          }),
        ),
      ),
    );
    expect(clicks.filter((c) => c === 'ok')).toHaveLength(1);
    s = await turnOrEnd(core, [A], t);
    expect(hands(s, 0)[0]).toEqual([4, 14, null]);
    await send('hit', 'hit3');
    s = await turnOrEnd(core, [A], t);
    expect(s.turn).toMatchObject({ seat: 0, hand: 0 });
    expect(hands(s, 0)[0]).toEqual([5, 18, null]);
    await send('stand', 'stand');
    s = await until(core, [A], t, (x) => x.phase === 'settled');
    expect(
      s.seats[0]!.hands.map((h) => [h.total, h.natural, h.verdict, h.payout]),
    ).toEqual([
      [18, false, 'win', 200],
      [21, false, 'win', 200], // Ace + 10 after a split: 1:1, never 3:2
    ]);
    expect(s.seats[0]!.hands[1]!.cards).toHaveLength(2);
    expect(s.outcome).toBe(17);
    expect(await r.net()).toEqual([200]);
    expect(s.history.at(-1)!.players[0]).toMatchObject({ bj: false, net: 200 });
    // The history labels this split Ace + 10 « 21 », never « BJ » (audit of 11/12): no natural recorded.
    expect(
      s.history.at(-1)!.players[0]!.hands.map((h) => [h.total, h.natural]),
    ).toEqual([
      [18, false],
      [21, false],
    ]);
    const rows = await core.db.query<{ bet: number; payout: number }>(
      "select bet, payout from casino_rounds where game = 'blackjack' and viewer_id = $1",
      [A.id],
    );
    expect(rows).toEqual([{ bet: 200, payout: 400 }]);
    const ops = await wallOps(core);
    await run(core, 2000, [A], t);
    expect(await wallOps(core)).toBe(ops);
  });

  it('alone at the table: a bust ends the round at once (no dealer card), a bank bet keeps the dealer playing, a natural is paid without a draw, split Aces may both bust', async () => {
    const { core, t } = await seat([A]);
    // 1. 16 against 10 + 6: a hit (10) busts. The dealer shows its 16 and draws nothing.
    let r = await round(core, t, [A], {
      seats: { '0': [10, 6] },
      dealer: [10, 6],
      then: [10],
    });
    let s = await turnOrEnd(core, [A], t);
    const bust = { type: 'hit', token: s.turn!.token, action_id: 'bust' };
    await core.blackjack.act(CH, A, bust);
    const at = core.clock.now().getTime();
    await core.blackjack.act(CH, A, bust); // resent: nothing more
    s = await until(core, [A], t, (x) => x.phase === 'settled');
    // The card, the hole card turned, the settlement: no dealer draw in between.
    expect(core.clock.now().getTime() - at).toBeLessThan(1500);
    expect(hands(s, 0)).toEqual([[3, 26, 'bust']]);
    expect(s.dealer.cards).toHaveLength(2);
    expect(s.dealer.cards[1]).not.toMatchObject({ hidden: true });
    expect([s.dealer.total, s.outcome]).toEqual([16, 16]);
    expect(s.shoe.dealt - r.dealt).toBe(5);
    expect(s.seats[0]!.result).toMatchObject({ staked: 100, paid: 0 });
    expect(await r.net()).toEqual([-100]);
    const ops = await wallOps(core);
    await run(core, 2000, [A], t);
    expect(await wallOps(core)).toBe(ops);
    expect(
      await core.db.query<{ bet: number; payout: number }>(
        "select bet, payout from casino_rounds where game = 'blackjack' and viewer_id = $1",
        [A.id],
      ),
    ).toEqual([{ bet: 100, payout: 0 }]);
    // 2. The same bust with a bank bet: the dealer completes its hand (26), « Bust » pays 12:5 (10 → 34).
    r = await round(
      core,
      t,
      [A],
      { seats: { '0': [10, 6] }, dealer: [10, 6], then: [10, 10] },
      { BUST: 10 },
    );
    s = await play(core, [A], t, () => 'hit');
    expect(s.round).toBe(2); // the next round opened as usual after the early end
    expect(hands(s, 0)).toEqual([[3, 26, 'bust']]);
    expect(s.dealer.cards).toHaveLength(3);
    expect(s.outcome).toBe('BUST');
    expect(await r.net()).toEqual([-100 - 10 + 34]);
    // 3. A natural against a 9: already won 3:2 (the dealer cannot have a blackjack), no dealer card.
    r = await round(core, t, [A], {
      seats: { '0': [1, 10] },
      dealer: [9, 7],
    });
    s = await play(core, [A], t, () => 'stand');
    expect(hands(s, 0)).toEqual([[2, 21, 'blackjack']]);
    expect(s.dealer.cards).toHaveLength(2);
    expect(s.shoe.dealt - r.dealt).toBe(4);
    expect(await r.net()).toEqual([150]);
    // 4. Split Aces, both hands bust (A 5 10 10, A 6 10 9): nothing left to beat, the dealer keeps its 16.
    r = await round(core, t, [A], {
      seats: { '0': [1, 1] },
      dealer: [10, 6],
      then: [5, 10, 10, 6, 10, 9],
    });
    const script = ['split', 'hit', 'hit', 'hit', 'hit'];
    s = await play(core, [A], t, () => script.shift()!);
    expect(script).toHaveLength(0);
    expect(hands(s, 0)).toEqual([
      [4, 26, 'bust'],
      [4, 26, 'bust'],
    ]);
    expect(s.dealer.cards).toHaveLength(2);
    expect(s.shoe.dealt - r.dealt).toBe(10);
    expect(await r.net()).toEqual([-200]);
  });

  it('two players: the round ends when the LAST hand busts; a live hand or a 21 keeps the dealer playing; a natural or even money needs no draw', async () => {
    const { core, t } = await seat([A, Bo]);
    const P2 = [A, Bo];
    // 1. Both bust (16 + 10, 15 + 10) against 9 + 7: the round goes on after the first bust, ends at the second.
    let r = await round(core, t, P2, {
      seats: { '0': [10, 6], '1': [10, 5] },
      dealer: [9, 7],
      then: [10, 10],
    });
    let s = await turnOrEnd(core, P2, t);
    await core.blackjack.act(CH, A, {
      type: 'hit',
      token: s.turn!.token,
      action_id: 'a',
    });
    s = await turnOrEnd(core, P2, t);
    expect(s.phase).toBe('players');
    expect(s.turn).toMatchObject({ seat: 1, hand: 0 });
    expect(s.dealer.cards[1]).toMatchObject({ hidden: true });
    await core.blackjack.act(CH, Bo, {
      type: 'hit',
      token: s.turn!.token,
      action_id: 'b',
    });
    s = await until(core, P2, t, (x) => x.phase === 'settled');
    expect([hands(s, 0), hands(s, 1)]).toEqual([
      [[3, 26, 'bust']],
      [[3, 25, 'bust']],
    ]);
    expect(s.dealer.cards).toHaveLength(2);
    expect(s.outcome).toBe(16);
    expect(await r.net()).toEqual([-100, -100]);
    // 2. A busts, B stands on 15: the dealer plays normally (16 + 2 = 18) and beats B.
    r = await round(core, t, P2, {
      seats: { '0': [10, 6], '1': [10, 5] },
      dealer: [9, 7],
      then: [10, 2],
    });
    s = await play(core, P2, t, (i) => (i === 0 ? 'hit' : 'stand'));
    expect([hands(s, 0), hands(s, 1)]).toEqual([
      [[3, 26, 'bust']],
      [[2, 15, 'lose']],
    ]);
    expect(s.dealer.cards).toHaveLength(3);
    expect(s.outcome).toBe(18);
    expect(await r.net()).toEqual([-100, -100]);
    // 3. A busts, B draws to 21 (5 + 6 + 10): a 21 still has to be compared — the dealer draws to 21, a push.
    r = await round(core, t, P2, {
      seats: { '0': [10, 6], '1': [5, 6] },
      dealer: [9, 7],
      then: [10, 10, 5],
    });
    s = await play(core, P2, t, () => 'hit');
    expect([hands(s, 0), hands(s, 1)]).toEqual([
      [[3, 26, 'bust']],
      [[3, 21, 'push']],
    ]);
    expect(s.dealer.cards).toHaveLength(3);
    expect(s.outcome).toBe(21);
    expect(await r.net()).toEqual([-100, 0]);
    // 4. A has a natural (paid 3:2 whatever the dealer draws), B busts: no dealer card.
    r = await round(core, t, P2, {
      seats: { '0': [1, 10], '1': [10, 6] },
      dealer: [9, 7],
      then: [10],
    });
    s = await play(core, P2, t, () => 'hit');
    expect([hands(s, 0), hands(s, 1)]).toEqual([
      [[2, 21, 'blackjack']],
      [[3, 26, 'bust']],
    ]);
    expect(s.dealer.cards).toHaveLength(2);
    expect(s.shoe.dealt - r.dealt).toBe(7);
    expect(await r.net()).toEqual([150, -100]);
    // 5. An Ace up (A + 5, no blackjack): A takes even money on its natural, B insures 50 then busts. No dealer
    //    card; even money stays paid 1:1, the insurance stays lost.
    r = await round(core, t, P2, {
      seats: { '0': [1, 10], '1': [10, 6] },
      dealer: [1, 5],
      then: [10],
    });
    await until(core, P2, t, (x) => x.phase === 'insurance');
    await core.blackjack.insure(CH, A, { even: true, action_id: 'even' });
    await core.blackjack.insure(CH, Bo, { stake: 50, action_id: 'ins' });
    s = await play(core, P2, t, () => 'hit');
    expect([hands(s, 0), hands(s, 1)]).toEqual([
      [[2, 21, 'even']],
      [[3, 26, 'bust']],
    ]);
    expect(s.dealer.cards).toHaveLength(2);
    expect(s.seats[1]!.result!.insurance).toEqual({ stake: 50, payout: 0 });
    expect(await r.net()).toEqual([100, -150]);
    // Every credit of these five rounds has its own key: none paid twice.
    const dup = await core.db.query(
      "select reason from lab_wallet_ledger where reason like 'casino:bj:%' group by reason having count(*) > 1",
    );
    expect(dup).toHaveLength(0);
  });
});
