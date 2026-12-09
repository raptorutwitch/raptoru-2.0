import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { editWallet } from '../src/lab-moderation/store.js';
import { DRAGON_APPLY_MS, dragon } from '../src/modules/dragon.js';
import { setup } from './helpers.js';

// Dragon — cooldown modes and moderation (docs/DRAGON_OVERLAY.md § 12): ONE decision point and ONE lock for the
// extension and the reward « Couleur Dragon » in every mode; a turn that changed nothing given back; resets, cancel,
// replay with the canonical permissions, each journaled with its operator and reason, never a double refund.

const CH = '900361';
const A = { id: '900362', display_name: 'Viewer A' };
const B = { id: '900363', display_name: 'Viewer B' };
const P = {
  color1: '#112233',
  color2: '#445566',
  line: '#ffffff',
  mode: 'gradient',
  frame1: '#00ff00',
  frame2: '#0000ff',
  frameMode: 'solid',
};
const STUDIO = {
  id: '83603689',
  display_name: 'Studio',
  role: 'broadcaster' as const,
  via: 'studio' as const,
};
const MOD = {
  id: '900370',
  display_name: 'Modo',
  role: 'moderator' as const,
  via: 'extension' as const,
};
const VIEWER = {
  id: '900371',
  display_name: 'Curieux',
  role: 'viewer' as const,
  via: 'extension' as const,
};
const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { code?: string; message: string }) =>
      e.code ?? e.message.replace(/^forbidden.*/, 'forbidden'),
  );

async function lab(mode?: number) {
  const core = await setup();
  for (const v of [A, B])
    await editWallet(
      core.db,
      core.clock.now(),
      CH,
      v.id,
      'set',
      { tokens: 5_000 },
      'test',
    );
  await core.moduleSettings.set(CH, 'dragon.enabled', 1, 'test');
  if (mode !== undefined)
    await core.moduleSettings.set(CH, 'dragon.cooldown_mode', mode, 'test');
  const tokens = async (v: typeof A) =>
    Number(
      (
        await core.db.query<{ tokens: number }>(
          'select tokens from lab_wallets where channel_id = $1 and viewer_id = $2',
          [CH, v.id],
        )
      )[0]!.tokens,
    );
  const apply = (v: typeof A, key = randomUUID()) =>
    core.modules.viewer(CH, 'dragon', 'appliquer', {
      viewer: v,
      idempotency_key: key,
      input: P,
    });
  const state = async (v: typeof A | null) =>
    (
      (await core.modules.viewerState(CH, 'dragon', v)) as {
        state: {
          retry_after_ms: number;
          cooldown_s: number;
          cooldown_mode: string;
        };
      }
    ).state;
  const admin = (name: string, input: unknown, actor: object = STUDIO) =>
    core.modules.admin(CH, 'dragon', name, { actor: actor as never, input });
  // The reward « Couleur Dragon », Raptoru's, Studio present.
  const cp = core.channelPoints;
  await cp.syncRewards({
    channel_id: CH,
    rewards: [
      {
        id: 'reward-dragon',
        title: 'Couleur Dragon',
        cost: 1000,
        is_enabled: true,
        user_input_required: true,
      },
    ],
  });
  await core.db.query(
    'update cp_rewards set managed_by_raptoru = true where channel_id = $1',
    [CH],
  );
  await cp.saveRule(CH, 'reward-dragon', {
    enabled: true,
    actions: [{ type: 'interaction', interaction: 'dragon_color' }],
  });
  await cp.setEnabled(CH, true, 'test');
  const redeem = async (v: typeof A, text = 'glace') => {
    await cp.claim(CH, 'studio-test');
    return (
      await cp.receive({
        channel_id: CH,
        source: 'twitch',
        redemption_id: randomUUID(),
        reward: { id: 'reward-dragon', title: 'Couleur Dragon', cost: 1000 },
        user: { id: v.id, login: v.id, display_name: v.display_name },
        user_input: text,
        twitch_status: 'unfulfilled',
        redeemed_at: core.clock.now().toISOString(),
      })
    ).redemption;
  };
  return { core, tokens, apply, state, admin, redeem };
}

describe('Dragon cooldown modes', () => {
  it('defaults unchanged: 500 Jetons, global, 300 s; viewer-state says global', async () => {
    const { apply, state, tokens } = await lab();
    expect(await state(A)).toMatchObject({
      cooldown_s: 300,
      cooldown_mode: 'global',
      retry_after_ms: 0,
    });
    await apply(A);
    expect(await tokens(A)).toBe(4_500);
    expect(await code(apply(B))).toBe('global_cooldown');
    expect((await state(B)).retry_after_ms).toBeGreaterThan(290_000);
    expect((await state(null)).retry_after_ms).toBeGreaterThan(290_000);
  });

  it('individual: simultaneous viewers each get a turn, the same viewer twice gets one; shared with the reward', async () => {
    const { apply, state, tokens, redeem } = await lab(1);
    const out = await Promise.all([apply(A), apply(A), apply(B)].map(code));
    expect(out.sort()).toEqual(['global_cooldown', 'ok', 'ok']);
    expect((await tokens(A)) + (await tokens(B))).toBe(9_000);
    expect(await state(A)).toMatchObject({ cooldown_mode: 'individual' });
    expect((await state(A)).retry_after_ms).toBeGreaterThan(290_000);
    expect((await state(null)).retry_after_ms).toBe(0);
    // Cross-source: A's redemption waits for A's own purchase; a third viewer's passes.
    expect((await redeem(A)).results[0]).toMatchObject({
      status: 'failed',
      error: 'dragon_cooldown',
    });
    const C = { id: '900364', display_name: 'Viewer C' };
    expect((await redeem(C)).results[0]).toMatchObject({ status: 'pending' });
    expect(await code(apply(C))).toBe('global_cooldown');
  });

  it('off: no wait at all, simultaneous requests all pass', async () => {
    const { apply, state } = await lab(2);
    const out = await Promise.all([apply(A), apply(A), apply(B)].map(code));
    expect(out).toEqual(['ok', 'ok', 'ok']);
    expect(await state(A)).toMatchObject({
      cooldown_mode: 'off',
      retry_after_ms: 0,
    });
  });

  it('individual: a purchase Studio never applied gives the viewer his turn back (and the Jetons once)', async () => {
    const { core, apply, state, tokens } = await lab(1);
    await apply(A);
    core.clock.advance(DRAGON_APPLY_MS + 1_000);
    await core.modules.expireQueued(dragon);
    expect(await tokens(A)).toBe(5_000);
    expect((await state(A)).retry_after_ms).toBe(0);
    expect(await code(apply(A))).toBe('ok');
  });
});

describe('Dragon moderation actions', () => {
  it('resets: everything, or one viewer; a reason is required; a viewer may not', async () => {
    const { apply, state, admin } = await lab(1);
    await apply(A);
    await apply(B);
    expect(await code(admin('reset_delai', { viewer_id: A.id }))).toBe(
      'reason_required',
    );
    expect(
      await code(
        admin('reset_delai', { viewer_id: A.id, reason: 'test' }, VIEWER),
      ),
    ).toBe('forbidden');
    await admin('reset_delai', { viewer_id: A.id, reason: 'geste' }, MOD);
    expect((await state(A)).retry_after_ms).toBe(0);
    expect((await state(B)).retry_after_ms).toBeGreaterThan(0);
    const seen = (await admin('delais', null, MOD)).result as {
      viewers: { viewer_id: string }[];
    };
    expect(seen.viewers.map((v) => v.viewer_id)).toEqual([B.id]);
    await admin('reset_delai', { reason: 'tout' });
    expect((await state(B)).retry_after_ms).toBe(0);
  });

  it('cancel a pending request: refunded once, the turn back; never twice, never one Studio holds; journaled', async () => {
    const { core, apply, state, tokens, admin } = await lab();
    const r = await apply(A);
    const id = r.activity.activity_id;
    expect(
      await code(admin('annuler', { activity_id: id, reason: 'x' }, VIEWER)),
    ).toBe('forbidden');
    const both = await Promise.all([
      code(admin('annuler', { activity_id: id, reason: 'doublon' }, MOD)),
      code(admin('annuler', { activity_id: id, reason: 'doublon' }, STUDIO)),
    ]);
    expect(both.sort()).toEqual(['not_pending', 'ok']);
    expect(await tokens(A)).toBe(5_000);
    expect((await state(B)).retry_after_ms).toBe(0);
    // Studio holds the next one (its lease): not cancelable.
    const r2 = await apply(B);
    await core.modules.claim(CH, 'dragon', 'studio');
    expect(
      await code(
        admin('annuler', { activity_id: r2.activity.activity_id, reason: 'x' }),
      ),
    ).toBe('being_applied');
    // The host's refund after a cancel: already refunded, never twice.
    expect(
      await code(
        core.modules.refund(CH, {
          actor: STUDIO,
          activity_id: id,
          reason: 'encore',
        }),
      ),
    ).toBe('already_refunded');
    const journal = await core.db.query<{ action: string; ended_by: string }>(
      `select action, ended_by from module_activity where channel_id = $1 and action = 'annuler'`,
      [CH],
    );
    expect(journal).toEqual([{ action: 'annuler', ended_by: 'Modo' }]);
  });

  it('replay: a free request Studio applies, nobody debited, no cooldown taken; extension purchase or redemption', async () => {
    const { core, apply, tokens, admin, redeem, state } = await lab();
    const r = await apply(A);
    const before = await tokens(A);
    expect(
      await code(
        admin(
          'rejouer',
          { activity_id: r.activity.activity_id, reason: 'x' },
          VIEWER,
        ),
      ),
    ).toBe('forbidden');
    const out = (
      await admin(
        'rejouer',
        { activity_id: r.activity.activity_id, reason: 'raté en live' },
        MOD,
      )
    ).result as { activity_id: string };
    expect(await tokens(A)).toBe(before);
    const queued = await core.modules.queue(CH, 'dragon');
    expect(
      (queued as { items: { activity_id: string }[] }).items.map(
        (x) => x.activity_id,
      ),
    ).toContain(out.activity_id);
    // A redemption replayed: its palette, free.
    core.clock.advance(301_000);
    const red = await redeem(B, 'Océan');
    const again = (
      await admin('rejouer', { redemption_id: red.redemption_id, reason: 'r' })
    ).result as { palette: { color1: string } };
    // « Océan » is the Turquoise palette since the ten official ones (09/12): the palette frozen at reception.
    expect(again.palette.color1).toBe('#43f0e2');
    // The replay took no turn: the cooldown is the redemption's own.
    expect((await state(A)).retry_after_ms).toBeGreaterThan(290_000);
  });
});

describe('Dragon history', () => {
  it('both sources, newest first, per viewer; refunds and statuses; a viewer may not read it', async () => {
    const { core, apply, admin, redeem } = await lab(1);
    await apply(A);
    core.clock.advance(1_000);
    const red = await redeem(A, 'nimporte');
    core.clock.advance(1_000);
    await apply(B);
    expect(await code(admin('historique', {}, VIEWER))).toBe('forbidden');
    type H = {
      items: {
        origin: string;
        viewer: { id: string };
        currency: string;
        amount: number;
        status: string;
        detail: string | null;
        refund: string | null;
      }[];
    };
    const all = (await admin('historique', {}, MOD)).result as H;
    expect(all.items.map((x) => [x.origin, x.viewer.id])).toEqual([
      ['extension', B.id],
      ['points', A.id],
      ['extension', A.id],
    ]);
    const mine = (await admin('historique', { viewer_id: A.id }, MOD))
      .result as H;
    expect(mine.items).toHaveLength(2);
    expect(mine.items[0]).toMatchObject({
      origin: 'points',
      currency: 'points',
      amount: 1000,
      status: 'failed',
      detail: 'dragon_color_unknown',
      refund: 'queued',
    });
    expect(red.redemption_id).toBeTruthy();
    expect(mine.items[1]).toMatchObject({
      origin: 'extension',
      currency: 'jetons',
      amount: 500,
      status: 'queued',
    });
  });
});
