import { describe, expect, it } from 'vitest';
import {
  BASE_TABLES,
  closable,
  createPolicy,
  EMPTY_CLOSE_MS,
  MAX_TABLES,
  nextTableNo,
} from '../src/casino/blackjack/lobby.js';
import {
  REACTION_BURST,
  REACTION_IDS,
  REACTION_KEEP_MS,
  REACTION_KEEP_N,
  REACTION_REFILL_MS,
  SUB_REACTION_IDS,
  TableReactions,
  WATCH_KEEP_N,
  WATCH_NAME_MAX,
} from '../src/casino/blackjack/reactions.js';
import { applySnapshot, setSubscription } from '../src/loyalty/tiers.js';
import { CasinoError } from '../src/casino/service.js';
import { editWallet, setBlock } from '../src/lab-moderation/store.js';
import { setup, type TestCore } from './helpers.js';

// Blackjack tables and reactions (docs/CASINO.md § 18, Antoni's mandate of 21/11): the « new table » policy, the closing
// of durably empty tables, the players' reactions (allowed ids, pace, transmission with the table's state). PGlite; the
// two-Core races of the lobby: casino-blackjack.integration.test.ts.

const CH = '83603689';
const V = (n: number) => ({ id: String(9300 + n), display_name: `Joueur${n}` });

async function lab(n = 12) {
  const core = await setup();
  for (let i = 0; i < n; i++)
    await editWallet(
      core.db,
      core.clock.now(),
      CH,
      V(i).id,
      'set',
      { tokens: 50_000 },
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
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return e instanceof CasinoError ? e.code : `throw:${(e as Error).message}`;
  }
};
const lobby = (core: TestCore, v = V(0)) => core.blackjack.tables(CH, v);
const tokens = async (core: TestCore, v = V(0)) =>
  (await core.economy.balances(core.db, CH, v.id)).tokens;

describe('table policy (lobby.ts)', () => {
  it('5 tables, +1 per busy table (6 players or more), 8 at most; an empty table is reused', () => {
    const t = (no: number, players: number) => ({ no, players });
    expect(createPolicy([])).toMatchObject({ allowed: true, cap: BASE_TABLES });
    const five = [1, 2, 3, 4, 5].map((no) => t(no, 1));
    expect(createPolicy(five)).toMatchObject({
      allowed: false,
      reason: 'tables_cap',
      cap: 5,
      open: 5,
    });
    expect(createPolicy([...five.slice(1), t(1, 6)])).toMatchObject({
      allowed: true,
      cap: 6,
    });
    expect(createPolicy([t(1, 3), t(2, 0), t(3, 0)])).toMatchObject({
      allowed: true,
      reuse: 2,
    });
    const eight = Array.from({ length: MAX_TABLES }, (_, i) => t(i + 1, 10));
    expect(createPolicy(eight)).toMatchObject({
      allowed: false,
      reason: 'casino_full',
      cap: MAX_TABLES,
    });
  });

  it('a new table takes the smallest free number', () => {
    expect(nextTableNo([])).toBe(1);
    expect(nextTableNo([1, 2, 4])).toBe(3);
    expect(nextTableNo([2, 3])).toBe(1);
  });

  it('closes a table empty for 10 min with no pending step — never the lowest-numbered one', () => {
    const now = 1_000_000_000;
    const old = now - EMPTY_CLOSE_MS;
    const tb = (
      id: string,
      no: number,
      players: number,
      since: number,
      pending = false,
    ) => ({ id, no, players, since, pending });
    expect(
      closable(
        [
          tb('a', 1, 0, old), // the lowest: kept
          tb('b', 2, 0, old), // closed
          tb('c', 3, 0, now - EMPTY_CLOSE_MS + 1), // not yet 10 min
          tb('d', 4, 1, old), // someone (even a player who left a round in progress)
          tb('e', 5, 0, old, true), // a pending step
        ],
        now,
      ),
    ).toEqual(['b']);
  });
});

describe('reactions (reactions.ts)', () => {
  it('numbers follow the clock and never go back; a screen gets their age', () => {
    const r = new TableReactions();
    const n1 = r.push('t', 'u1', 0, 'r1', 1000);
    const n2 = r.push('t', 'u2', 3, 'r5', 1000);
    expect(n2).toBeGreaterThan(n1);
    expect(n1).toBeGreaterThanOrEqual(1000);
    expect(r.seq('t')).toBe(n2);
    expect(r.view('t', 1400)).toEqual({
      seq: n2,
      list: [
        { n: n1, seat: 0, r: 'r1', age_ms: 400 },
        { n: n2, seat: 3, r: 'r5', age_ms: 400 },
      ],
      watch: [],
    });
    expect(r.view('t', 1000 + REACTION_KEEP_MS).list).toEqual([]);
    expect(r.seq('other')).toBe(0);
  });

  it('a burst of 5 at once, then one more every 2 s; never more than 5 saved up; each viewer his own bucket', () => {
    expect([REACTION_BURST, REACTION_REFILL_MS]).toEqual([5, 2000]);
    const r = new TableReactions();
    let t = 1_000_000;
    for (let k = 0; k < 5; k++) r.push('t', 'u', 0, 'r1', t);
    let err: unknown;
    try {
      r.push('t', 'u', 0, 'r2', t + 500);
    } catch (e) {
      err = e;
    }
    expect(err).toMatchObject({
      code: 'react_rate',
      status: 429,
      details: { retry_in_ms: 1500 },
    });
    t += 2000; // one token back
    r.push('t', 'u', 0, 'r1', t);
    expect(() => r.push('t', 'u', 0, 'r1', t)).toThrow('react_rate');
    expect(() => r.push('t', 'other', 1, 'r1', t)).not.toThrow(); // another viewer: his own bucket
    t += 60_000; // a long pause: 5 again, not more
    for (let k = 0; k < 5; k++) r.push('t', 'u', 0, 'r3', t);
    expect(() => r.push('t', 'u', 0, 'r3', t)).toThrow('react_rate');
    // A table keeps up with a whole cloud of emotes (its last 32).
    for (let k = 0; k < 40; k++) r.push('busy', `v${k}`, k % 10, 'r1', t);
    expect(r.view('busy', t).list.length).toBe(REACTION_KEEP_N);
  });

  it('spectators: a list of their own with the pseudo, the same bucket as a seat, their own cap (never a player’s place)', () => {
    const r = new TableReactions();
    let t = 2_000_000;
    const n1 = r.push('t', 'p', 2, 'r1', t);
    const n2 = r.push('t', 'w', -1, 'r9', t, 'Spectatrice');
    // An older screen reads `list` only: the players' reactions, never an unknown seat.
    expect(r.view('t', t + 100)).toEqual({
      seq: n2,
      list: [{ n: n1, seat: 2, r: 'r1', age_ms: 100 }],
      watch: [{ n: n2, r: 'r9', name: 'Spectatrice', age_ms: 100 }],
    });
    // One bucket per viewer, seated or watching: 5 in all, then react_rate.
    for (let k = 0; k < 2; k++) r.push('t', 'w', -1, 'r1', t, 'Spectatrice');
    for (let k = 0; k < 2; k++) r.push('other', 'w', 4, 'r1', t);
    expect(() => r.push('t', 'w', -1, 'r1', t, 'Spectatrice')).toThrow(
      'react_rate',
    );
    // A crowd of spectators: the table keeps their last WATCH_KEEP_N, and every player's reaction.
    t += 1;
    for (let k = 0; k < 10; k++) r.push('busy', `p${k}`, k, 'r1', t);
    for (let k = 0; k < 40; k++)
      r.push('busy', `w${k}`, -1, 'r2', t, `Viewer${k}`);
    const v = r.view('busy', t);
    expect(v.list.length).toBe(10);
    expect(v.watch.length).toBe(WATCH_KEEP_N);
    expect(v.watch.at(-1)).toMatchObject({ name: 'Viewer39', r: 'r2' });
    expect(v.seq).toBe(v.watch.at(-1)!.n);
    // A long pseudo is cut; the spectators' reactions age out like the others.
    r.push('long', 'x', -1, 'r1', t, 'x'.repeat(80));
    expect(r.view('long', t).watch[0]!.name.length).toBe(WATCH_NAME_MAX);
    expect(r.view('long', t + REACTION_KEEP_MS).watch).toEqual([]);
  });
});

describe('blackjack: « new table », closing empty tables (service, PGlite)', () => {
  it('a player opens a table of his own while table 1 has free seats; the lobby says what « new table » would do', async () => {
    const core = await lab();
    const a = await core.blackjack.join(CH, V(0), {});
    expect(a).toMatchObject({ created: true, no: 1 });
    expect((await lobby(core)).create).toEqual({
      allowed: true,
      reason: null,
      cap: 5,
      open: 1,
    });
    const b = await core.blackjack.join(CH, V(1), { new_table: true });
    expect(b).toMatchObject({ created: true, no: 2 });
    const l = await lobby(core, V(2));
    expect(l.tables.map((t) => [t.no, t.players])).toEqual([
      [1, 1],
      [2, 1],
    ]);
    // Public and joinable: anyone may sit at table 2.
    expect(
      await core.blackjack.join(CH, V(2), { table_id: b.table }),
    ).toMatchObject({ table: b.table });
    // One player, one table: a seated player asking for a new table stays where he is.
    expect(
      await core.blackjack.join(CH, V(0), { new_table: true }),
    ).toMatchObject({ already: true, table: a.table });
    expect((await lobby(core)).tables).toHaveLength(2);
  });

  it('never two empty tables: asking for a new one while one is empty seats you there', async () => {
    const core = await lab();
    await core.blackjack.join(CH, V(0), {});
    const b = await core.blackjack.join(CH, V(1), { new_table: true });
    await core.blackjack.leave(CH, V(1)); // table 2 is empty now
    const c = await core.blackjack.join(CH, V(2), { new_table: true });
    expect(c).toMatchObject({
      table: b.table,
      reused: true,
      created: false,
      no: 2,
    });
    expect((await lobby(core)).tables).toHaveLength(2);
  });

  it('the ceiling: 5 tables of one player; a 6th « new table » is refused (find a seat still works); a busy table raises it', async () => {
    const core = await lab();
    for (let i = 0; i < 5; i++)
      await core.blackjack.join(CH, V(i), i ? { new_table: true } : {});
    expect(await code(core.blackjack.join(CH, V(5), { new_table: true }))).toBe(
      'tables_cap',
    );
    expect((await lobby(core, V(5))).create).toMatchObject({
      allowed: false,
      reason: 'tables_cap',
      cap: 5,
      open: 5,
    });
    const j = await core.blackjack.join(CH, V(5), {});
    expect(j.created).toBe(false);
    // Table 1 fills up to 6 players: one more table is allowed.
    const t1 = (await lobby(core)).tables.find((t) => t.no === 1)!.id;
    for (let i = 6; i < 11 && (await lobby(core)).tables[0]!.players < 6; i++)
      await core.blackjack.join(CH, V(i), { table_id: t1 });
    expect((await lobby(core, V(11))).create).toMatchObject({
      allowed: true,
      cap: 6,
    });
    expect(
      await core.blackjack.join(CH, V(11), { new_table: true }),
    ).toMatchObject({ created: true, no: 6 });
  });

  it('a table empty for 10 minutes closes (not table 1); a spectator gets « no_table »; its numbers are reused; no Jetons move', async () => {
    const core = await lab();
    const a = await core.blackjack.join(CH, V(0), {});
    const b = await core.blackjack.join(CH, V(1), { new_table: true });
    await core.blackjack.leave(CH, V(1));
    await core.blackjack.leave(CH, V(0)); // table 1 empty too: it stays (the lowest)
    const before = await tokens(core, V(1));
    core.clock.advance(EMPTY_CLOSE_MS - 1000);
    await core.blackjack.sweep();
    expect((await lobby(core)).tables).toHaveLength(2); // not yet
    core.clock.advance(61_000);
    expect(await core.blackjack.sweep()).toBe(1);
    const l = await lobby(core);
    expect(l.tables.map((t) => t.no)).toEqual([1]);
    expect(await code(core.blackjack.state(CH, b.table, null))).toBe(
      'no_table',
    );
    expect(await tokens(core, V(1))).toBe(before);
    // The freed number 2 is the next table's.
    await core.blackjack.join(CH, V(0), { table_id: a.table });
    expect(
      await core.blackjack.join(CH, V(2), { new_table: true }),
    ).toMatchObject({ created: true, no: 2 });
  });

  it('a table with a round still pending is never closed, even with every player gone', async () => {
    const core = await lab();
    await core.blackjack.join(CH, V(0), {});
    const b = await core.blackjack.join(CH, V(1), { new_table: true });
    await core.blackjack.bet(CH, V(1), { main: 100, ready: true });
    // The deal is pending (next_at set): leaving keeps the seat as « left » until the round settles.
    await core.blackjack.leave(CH, V(1));
    core.clock.advance(EMPTY_CLOSE_MS + 120_000);
    await core.blackjack.sweep();
    expect((await lobby(core)).tables.map((t) => t.id)).toContain(b.table);
  });
});

describe('blackjack: reactions (service, PGlite)', () => {
  it('a seated player reacts; every screen of the table receives it with the state; no Jetons, no database row', async () => {
    const core = await lab();
    const a = await core.blackjack.join(CH, V(0), {});
    await core.blackjack.join(CH, V(1), { table_id: a.table });
    const before = await tokens(core);
    expect(await code(core.blackjack.react(CH, V(5), { r: 'r1' }))).toBe(
      'not_seated',
    );
    expect(await code(core.blackjack.react(CH, V(0), { r: 'hello' }))).toBe(
      'bad_reaction',
    );
    expect(await code(core.blackjack.react(CH, V(0), { r: '<b>' }))).toBe(
      'bad_reaction',
    );
    const r = await core.blackjack.react(CH, V(0), { r: 'r3' });
    expect(r.ok).toBe(true);
    const spect = await core.blackjack.state(CH, a.table, null);
    expect(spect.reactions).toMatchObject({
      on: true,
      dealer: true,
      ids: [...REACTION_IDS],
      sub: null,
      seq: r.n,
      list: [
        {
          n: r.n,
          seat: spect.state.seats.findIndex((s) => s?.user === V(0).id),
          r: 'r3',
        },
      ],
    });
    // A burst: 4 more at once (5 in all) pass; the 6th waits for a token (2 s), without any other consequence.
    for (const id of ['r4', 'r5', 'r1', 'r2'])
      expect(await code(core.blackjack.react(CH, V(0), { r: id }))).toBe('ok');
    expect(await code(core.blackjack.react(CH, V(0), { r: 'r4' }))).toBe(
      'react_rate',
    );
    core.clock.advance(REACTION_REFILL_MS);
    expect(await code(core.blackjack.react(CH, V(0), { r: 'r4' }))).toBe('ok');
    // The seventh (Antoni's animated ptn): its id only — the picture is the extension's.
    expect(await code(core.blackjack.react(CH, V(1), { r: 'r7' }))).toBe('ok');
    expect(await code(core.blackjack.react(CH, V(1), { r: 'r14' }))).toBe(
      'bad_reaction',
    );
    expect(await tokens(core)).toBe(before);
    const rows = await core.db.query<{ n: number }>(
      `select count(*)::int as n from lab_wallet_ledger where channel_id = $1 and viewer_id = $2`,
      [CH, V(0).id],
    );
    expect(rows[0]!.n).toBe(1); // the test's own wallet set only
  });

  it('the subscribers’ page: a subscriber only (paid or gifted), checked by the Core at each send; unknown ≠ no', async () => {
    const core = await lab();
    const a = await core.blackjack.join(CH, V(0), {});
    for (const i of [1, 2, 3])
      await core.blackjack.join(CH, V(i), { table_id: a.table });
    const sub = async (v: ReturnType<typeof V>) =>
      (await core.blackjack.state(CH, a.table, v)).reactions;
    const tierOf = (v: ReturnType<typeof V>) => ({
      twitchUserId: v.id,
      login: v.display_name.toLowerCase(),
      displayName: v.display_name,
    });
    // No Twitch snapshot yet: nobody is known as a non-subscriber — « unknown », refused, never guessed.
    expect(await sub(V(0))).toMatchObject({
      sub: 'unknown',
      ids: [...REACTION_IDS],
    });
    expect(await code(core.blackjack.react(CH, V(0), { r: 's1' }))).toBe(
      'sub_unknown',
    );
    // A fresh complete snapshot: V(1) paid, V(2) gifted; V(0) absent → not a subscriber.
    await applySnapshot(core.db, {
      fetchedAt: core.clock.now().toISOString(),
      subscribers: [
        { viewer: tierOf(V(1)), tier: 't1', isGift: false },
        { viewer: tierOf(V(2)), tier: 't1', isGift: true },
      ],
    } as never);
    expect(await sub(V(0))).toMatchObject({
      sub: 'no',
      ids: [...REACTION_IDS],
    });
    expect(await sub(V(1))).toMatchObject({
      sub: 'yes',
      ids: [...REACTION_IDS, ...SUB_REACTION_IDS],
    });
    expect((await sub(V(2))).sub).toBe('yes');
    // A spectator without a shared identity: no status, the classic ids only.
    expect(
      (await core.blackjack.state(CH, a.table, null)).reactions,
    ).toMatchObject({
      sub: null,
      ids: [...REACTION_IDS],
    });
    // A direct call by a non-subscriber is refused, and costs no reaction (5 classic ones still pass right after).
    expect(await code(core.blackjack.react(CH, V(0), { r: 's9' }))).toBe(
      'sub_only',
    );
    // ICANT (r6, a sub emote since 22/11 evening) included.
    expect(await code(core.blackjack.react(CH, V(0), { r: 'r6' }))).toBe(
      'sub_only',
    );
    for (let i = 0; i < 5; i++)
      expect(await code(core.blackjack.react(CH, V(0), { r: 'r1' }))).toBe(
        'ok',
      );
    for (const id of ['s1', 's9', 'r6'])
      expect(await code(core.blackjack.react(CH, V(1), { r: id }))).toBe('ok');
    expect(await code(core.blackjack.react(CH, V(2), { r: 's5' }))).toBe('ok');
    // Its subscription ends (Twitch's event): refused at the next send, and the page goes away.
    await core.db.query(
      'delete from viewer_subscriptions where twitch_user_id = $1',
      [V(1).id],
    );
    expect(await code(core.blackjack.react(CH, V(1), { r: 's2' }))).toBe(
      'sub_only',
    );
    expect((await sub(V(1))).sub).toBe('no');
    // A new subscription event (no new snapshot needed).
    await setSubscription(core.db, tierOf(V(3)), 't2', false);
    expect(await code(core.blackjack.react(CH, V(3), { r: 's3' }))).toBe('ok');
    // The snapshot grows old (36 h): an absent viewer is « unknown » again, a known subscriber stays one.
    core.clock.advance(37 * 3600_000);
    expect((await sub(V(0))).sub).toBe('unknown');
    expect((await sub(V(3))).sub).toBe('yes');
  });

  it('the long-poll answers for a new reaction (rx), not only for a new state', async () => {
    const core = await lab();
    const a = await core.blackjack.join(CH, V(0), {});
    const first = await core.blackjack.state(CH, a.table, V(1));
    const seq = first.state.seq;
    const rx = first.reactions.seq;
    const t0 = Date.now();
    const waiting = core.blackjack.state(CH, a.table, V(1), seq, 5_000, rx);
    setTimeout(() => void core.blackjack.react(CH, V(0), { r: 'r5' }), 50);
    const got = await waiting;
    expect(Date.now() - t0).toBeLessThan(2_000);
    expect(got.state.seq).toBe(seq);
    expect(got.reactions.list.map((x) => x.r)).toEqual(['r5']);
  });

  it('the streamer turns them off: refused, and the screens are told (no « Réagir » button)', async () => {
    const core = await lab();
    const a = await core.blackjack.join(CH, V(0), {});
    await core.moduleSettings.set(CH, 'casino.bj_reactions', 0, 'test');
    await core.moduleSettings.set(CH, 'casino.bj_dealer_reactions', 0, 'test');
    expect(await code(core.blackjack.react(CH, V(0), { r: 'r1' }))).toBe(
      'reactions_off',
    );
    expect(
      (await core.blackjack.state(CH, a.table, null)).reactions,
    ).toMatchObject({
      on: false,
      dealer: false,
      ids: [],
    });
  });

  it('a spectator reacts at the table he watches: same ids, same rights, same pace; shown apart with his pseudo', async () => {
    const core = await lab();
    const a = await core.blackjack.join(CH, V(0), {});
    const b = await core.blackjack.join(CH, V(1), { new_table: true });
    const before = await tokens(core, V(5));
    // The screen is told: the Core relays them, and who may send (a verified identity only).
    expect(
      (await core.blackjack.state(CH, a.table, V(5))).reactions,
    ).toMatchObject({ watch_on: true, watch_can: true, watch: [] });
    expect(
      (await core.blackjack.state(CH, a.table, null)).reactions,
    ).toMatchObject({ watch_on: true, watch_can: false });
    // Without a table (an older screen): the previous contract. A wrong or unknown table: refused.
    expect(await code(core.blackjack.react(CH, V(5), { r: 'r1' }))).toBe(
      'not_seated',
    );
    expect(
      await code(core.blackjack.react(CH, V(5), { r: 'r1', table_id: 'x' })),
    ).toBe('invalid_table');
    expect(
      await code(
        core.blackjack.react(CH, V(5), {
          r: 'r1',
          table_id: '00000000-0000-4000-8000-000000000000',
        }),
      ),
    ).toBe('no_table');
    expect(
      await code(
        core.blackjack.react(CH, V(5), { r: '<b>', table_id: a.table }),
      ),
    ).toBe('bad_reaction');
    const sent = await core.blackjack.react(CH, V(5), {
      r: 'r9',
      table_id: a.table,
    });
    // A seated player naming his own table: his seat, as before. Naming another table: a spectator there.
    await core.blackjack.react(CH, V(0), { r: 'r3', table_id: a.table });
    await core.blackjack.react(CH, V(1), { r: 'r1', table_id: a.table });
    const R = (await core.blackjack.state(CH, a.table, null)).reactions;
    expect(R.seq).toBeGreaterThan(sent.n);
    expect(R.list.map((x) => [x.seat, x.r])).toEqual([[0, 'r3']]);
    expect(R.watch.map((x) => [x.name, x.r])).toEqual([
      ['Joueur5', 'r9'],
      ['Joueur1', 'r1'],
    ]);
    expect(
      (await core.blackjack.state(CH, b.table, null)).reactions,
    ).toMatchObject({ list: [], watch: [] });
    // The pace: one bucket per viewer (4 more, then refused; 2 s later one more).
    for (let k = 0; k < 4; k++)
      await core.blackjack.react(CH, V(5), { r: 'r1', table_id: a.table });
    expect(
      await code(
        core.blackjack.react(CH, V(5), { r: 'r1', table_id: a.table }),
      ),
    ).toBe('react_rate');
    core.clock.advance(2_000);
    expect(
      await code(
        core.blackjack.react(CH, V(5), { r: 'r1', table_id: a.table }),
      ),
    ).toBe('ok');
    // No Jetons, no database row; the spectator took no seat.
    expect(await tokens(core, V(5))).toBe(before);
    expect((await lobby(core, V(5))).mine).toBeNull();
  });

  it('a spectator’s subscribers’ emote: the Core’s own check (never the screen’s word); blocked viewer; the switch', async () => {
    const core = await lab();
    const a = await core.blackjack.join(CH, V(0), {});
    const at = (v: ReturnType<typeof V>, r: string) =>
      code(core.blackjack.react(CH, v, { r, table_id: a.table }));
    // No snapshot: unknown, never guessed.
    expect(await at(V(5), 's1')).toBe('sub_unknown');
    await applySnapshot(core.db, {
      fetchedAt: core.clock.now().toISOString(),
      subscribers: [
        {
          viewer: {
            twitchUserId: V(6).id,
            login: 'joueur6',
            displayName: 'Joueur6',
          },
          tier: 't1',
          isGift: false,
        },
      ],
    } as never);
    expect(await at(V(5), 's1')).toBe('sub_only');
    expect(await at(V(5), 'r6')).toBe('sub_only');
    expect(await at(V(6), 's1')).toBe('ok');
    // A refusal costs nothing: the non-subscriber still has his 5.
    for (let k = 0; k < 5; k++) expect(await at(V(5), 'r1')).toBe('ok');
    expect(
      (await core.blackjack.state(CH, a.table, null)).reactions.watch.map(
        (x) => x.r,
      ),
    ).toEqual(['s1', 'r1', 'r1', 'r1', 'r1', 'r1']);
    // A viewer blocked by the moderation never reacts, seated or not.
    await setBlock(core.db, core.clock.now(), {
      channelId: CH,
      viewerId: V(7).id,
      module: 'all',
      until: null,
      reason: 'test',
      actor: 'test',
    });
    expect(await at(V(7), 'r1')).toBe('viewer_blocked');
    // The streamer's switch for the spectators only: the players keep theirs.
    await core.moduleSettings.set(CH, 'casino.bj_watch_reactions', 0, 'test');
    expect(await at(V(6), 'r1')).toBe('reactions_off');
    expect(await at(V(0), 'r1')).toBe('ok');
    expect(
      (await core.blackjack.state(CH, a.table, V(6))).reactions,
    ).toMatchObject({ on: true, watch_on: false, watch_can: false });
  });

  it('the long-poll of a table answers for a spectator’s reaction too (rx)', async () => {
    const core = await lab();
    const a = await core.blackjack.join(CH, V(0), {});
    const first = await core.blackjack.state(CH, a.table, V(0));
    setTimeout(
      () =>
        void core.blackjack.react(CH, V(5), { r: 'r12', table_id: a.table }),
      50,
    );
    const got = await core.blackjack.state(
      CH,
      a.table,
      V(0),
      first.state.seq,
      5_000,
      first.reactions.seq,
    );
    expect(got.reactions.watch.map((x) => x.r)).toEqual(['r12']);
    expect(got.reactions.list).toEqual([]);
  });

  it('the table announcement is off by default (an explicit choice of the streamer to offer it)', async () => {
    const core = await lab();
    expect((await core.casino.limits(core.db, CH)).bj_announce).toBe(false);
  });
});
