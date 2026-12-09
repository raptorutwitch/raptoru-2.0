import { randomUUID } from 'node:crypto';
import {
  DRAGON_ALIASES,
  DRAGON_COLORS,
  DRAGON_PALETTES,
  resolveDragonColor,
} from '@raptoru/schemas';
import { describe, expect, it } from 'vitest';
import { dragonLine } from '../src/channel-points/dragon-chat.js';
import { setup } from './helpers.js';

// « Couleur Dragon » (docs/DRAGON_OVERLAY.md § 11.4): the names viewers write (aliases), and the ONE chat line of a
// redemption that did not change the dragon — « remboursés » only after Twitch accepted the refund, never twice.

const CH = '900351';
const KIWI = { id: '900352', login: 'kiwi', display_name: 'Kiwi' };
const BOB = { id: '900353', login: 'bob', display_name: 'Bob' };

describe('Couleur Dragon — the names', () => {
  it('every canonical name, label and alias resolves; the 10 palettes v2', () => {
    expect(DRAGON_PALETTES.map((p) => p.name)).toEqual([
      'emeraude',
      'turquoise',
      'pourpre',
      'ivoire',
      'ebene',
      'ocre',
      'cosmos',
      'aurore',
      'fantome',
      'glace',
    ]);
    for (const c of DRAGON_COLORS) {
      expect(resolveDragonColor(c.name)).toBe(c.name);
      expect(resolveDragonColor(c.label)).toBe(c.name);
      expect(resolveDragonColor(` ${c.label.toUpperCase()} !`)).toBe(c.name);
    }
    for (const [alias, name] of Object.entries(DRAGON_ALIASES)) {
      expect(DRAGON_COLORS.some((c) => c.name === name)).toBe(true);
      expect(resolveDragonColor(alias)).toBe(name);
    }
  });

  it('accents, case, punctuation, spaces, filler words and the asked variants', () => {
    const cases: [string, string][] = [
      ['Océan', 'turquoise'],
      ['ocean', 'turquoise'],
      ['OCÉAN', 'turquoise'],
      ['Fantôme', 'fantome'],
      ['fantome', 'fantome'],
      ['Aurore', 'aurore'],
      ['aura', 'aurore'],
      ['Aurore boréale', 'aurore'],
      ['  glace   ', 'glace'],
      ['Glace!!!', 'glace'],
      ['« Enfer »', 'pourpre'],
      ['le bleu', 'bleu'],
      ['couleur glace stp', 'glace'],
      ['Rouges', 'rouge'],
      ['verte', 'vert'],
      ['Bleue', 'bleu'],
      ['violette', 'violet'],
      ['blanche', 'blanc'],
      ['gold', 'ocre'],
      ['doré', 'ocre'],
      ['Or', 'ocre'],
      ['orange', 'orange'],
      ['raptoru', 'raptoru'],
    ];
    for (const [text, name] of cases)
      expect(resolveDragonColor(text), text).toBe(name);
    for (const text of [
      'Aléatoire',
      'aleatoire',
      'Random',
      'au hasard',
      'HASARD',
    ])
      expect(
        resolveDragonColor(text, () => 0),
        text,
      ).toBe('emeraude');
    expect(resolveDragonColor('aléatoire', () => 0.9999)).toBe('glace');
    for (const text of ['', '  ', 'le', 'fuchsia fluo', 'gl ace', 'bleu rouge'])
      expect(resolveDragonColor(text), text).toBeNull();
  });

  it('the lines: the exact invalid-colour line, the real cause, never « remboursés » without Twitch', () => {
    expect(dragonLine('Kiwi', 'dragon_color_unknown', 'done')).toBe(
      '@Kiwi, couleur invalide. Tes points ont été remboursés.',
    );
    expect(dragonLine('Kiwi', 'dragon_color_unknown', 'failed')).toBe(
      '@Kiwi, couleur invalide. Le remboursement automatique a échoué : un modérateur va te rembourser.',
    );
    expect(dragonLine('Kiwi', 'dragon_cooldown', 'done', 200_000)).toBe(
      '@Kiwi, la couleur du dragon vient de changer, prochain changement possible dans 3 min 20 s. Tes points ont été remboursés.',
    );
    expect(dragonLine('Kiwi', 'execution_unknown', 'done')).toBeNull();
  });
});

async function fixture(o: { managed?: boolean } = {}) {
  const core = await setup();
  await core.moduleSettings.set(CH, 'dragon.enabled', 1, 'test');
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
  if (o.managed !== false)
    await core.db.query(
      'update cp_rewards set managed_by_raptoru = true where channel_id = $1',
      [CH],
    );
  await cp.saveRule(CH, 'reward-dragon', {
    enabled: true,
    actions: [{ type: 'interaction', interaction: 'dragon_color' }],
  });
  await cp.setEnabled(CH, true, 'test');
  const studio = () => cp.claim(CH, 'studio-test');
  const redeem = (
    text: string,
    user = KIWI,
    id: string = randomUUID(),
    source: 'twitch' | 'simulation' = 'twitch',
  ) =>
    cp.receive({
      channel_id: CH,
      source,
      redemption_id: id,
      reward: { id: 'reward-dragon', title: 'Couleur Dragon', cost: 1000 },
      user,
      user_input: text,
      twitch_status: 'unfulfilled',
      redeemed_at: core.clock.now().toISOString(),
    });
  const chat = async () =>
    (
      await core.db.query<{ params: { text: string } }>(
        `select params from cmd_steps where idempotency_key like 'dragon:%' order by seq_global`,
      )
    ).map((r) => r.params.text);
  /** The bot runs the next Twitch action and reports Twitch's answer. */
  const twitch = async (outcome: 'done' | 'failed' = 'done') => {
    const { action } = await core.cpTwitch.claim(CH);
    expect(action?.kind).toBe('redemption_status');
    return core.cpTwitch.report(CH, action!.action_id, {
      attempt_id: action!.attempt_id,
      outcome,
      ...(outcome === 'failed' ? { http_status: 400 } : {}),
    });
  };
  return { core, cp, studio, redeem, chat, twitch };
}

describe('Couleur Dragon — the chat', () => {
  it('unknown colour: nothing before Twitch, then the exact line once (a second report or a redelivery: nothing more)', async () => {
    const f = await fixture();
    await f.studio();
    const id = randomUUID();
    await f.redeem('fuchsia fluo', KIWI, id);
    expect(await f.chat()).toEqual([]);
    const done = await f.twitch('done');
    expect(await f.chat()).toEqual([
      '@Kiwi, couleur invalide. Tes points ont été remboursés.',
    ]);
    // The same report again (bot retry), the redelivered redemption: one line only.
    await expect(
      f.core.cpTwitch.report(CH, done.action_id, {
        attempt_id: randomUUID(),
        outcome: 'done',
      }),
    ).rejects.toThrow();
    expect((await f.redeem('fuchsia fluo', KIWI, id)).outcome).toBe(
      'duplicate',
    );
    expect(await f.chat()).toHaveLength(1);
  });

  it('Twitch refuses the refund: the line says so, never « remboursés »', async () => {
    const f = await fixture();
    await f.studio();
    await f.redeem('pas une couleur');
    await f.twitch('failed');
    expect(await f.chat()).toEqual([
      '@Kiwi, couleur invalide. Le remboursement automatique a échoué : un modérateur va te rembourser.',
    ]);
  });

  it('the bot never reports: « unknown » after the lease, the line says it is not confirmed', async () => {
    const f = await fixture();
    await f.studio();
    await f.redeem('zzz');
    await f.core.cpTwitch.claim(CH);
    f.core.clock.advance(31_000);
    await f.core.cpTwitch.claim(CH);
    expect(await f.chat()).toEqual([
      '@Kiwi, couleur invalide. Remboursement non confirmé par Twitch : un modérateur va vérifier.',
    ]);
  });

  it('shared cooldown: the time left; Studio absent; an applied colour says nothing', async () => {
    const f = await fixture();
    // Studio absent at reception.
    await f.redeem('rouge', BOB);
    await f.twitch();
    // Applied by Studio: no line.
    await f.studio();
    await f.redeem('Océan');
    const job = (await f.studio())!;
    for (const event of ['started', 'completed'] as const)
      await f.cp.ack(job.job_id, {
        consumer_id: 'studio-test',
        attempt_id: job.attempt_id,
        event,
        ...(event === 'completed' ? { results: [{ index: 0, ok: true }] } : {}),
      } as never);
    // Inside the shared cooldown (5 min by default), 100 s later.
    f.core.clock.advance(100_000);
    await f.studio();
    await f.redeem('verte');
    await f.twitch();
    expect(await f.chat()).toEqual([
      '@Bob, le dragon ne peut pas changer de couleur pour le moment (Studio du streamer absent). Tes points ont été remboursés.',
      '@Kiwi, la couleur du dragon vient de changer, prochain changement possible dans 3 min 20 s. Tes points ont été remboursés.',
    ]);
  });

  it('Studio reports the overlay missing (twice): one refund, one line', async () => {
    const f = await fixture();
    await f.studio();
    await f.redeem('glace');
    const job = (await f.studio())!;
    const ack = (event: string, extra: object = {}) =>
      f.cp.ack(job.job_id, {
        consumer_id: 'studio-test',
        attempt_id: job.attempt_id,
        event,
        ...extra,
      } as never);
    await ack('started');
    const failed = {
      results: [
        {
          index: 0,
          ok: false,
          error: 'Dragon indisponible (source OBS non connectée)',
        },
      ],
    };
    await ack('completed', failed);
    await ack('completed', failed).catch(() => {});
    expect(await f.chat()).toEqual([]);
    await f.twitch();
    expect(await f.chat()).toEqual([
      '@Kiwi, le dragon n’a pas pu changer de couleur (overlay du dragon non connecté dans OBS). Tes points ont été remboursés.',
    ]);
  });

  it('expired in the queue (Studio gone): refunded, one line', async () => {
    const f = await fixture();
    await f.studio();
    await f.redeem('sakura');
    f.core.clock.advance(121_000);
    await f.cp.state(CH);
    await f.cp.state(CH);
    await f.twitch();
    expect(await f.chat()).toEqual([
      '@Kiwi, le dragon ne peut pas changer de couleur pour le moment (Studio du streamer absent). Tes points ont été remboursés.',
    ]);
  });

  it('a reward Raptoru did not create: the real outcome at once; a Studio test writes nothing', async () => {
    const f = await fixture({ managed: false });
    await f.studio();
    await f.redeem('nope');
    await f.redeem('nope', KIWI, randomUUID(), 'simulation');
    expect(await f.chat()).toEqual([
      '@Kiwi, couleur invalide. Un modérateur peut te rembourser tes points.',
    ]);
  });

  it('simultaneous redemptions and Twitch answers: one line per redemption, never two', async () => {
    const f = await fixture();
    await f.studio();
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    await Promise.all([
      ...ids.map((id) => f.redeem('???', KIWI, id)),
      ...ids.map((id) => f.redeem('???', KIWI, id)),
    ]);
    const claims = await Promise.all(ids.map(() => f.core.cpTwitch.claim(CH)));
    await Promise.all(
      claims.flatMap(({ action }) => [
        f.core.cpTwitch.report(CH, action!.action_id, {
          attempt_id: action!.attempt_id,
          outcome: 'done',
        }),
        f.core.cpTwitch.report(CH, action!.action_id, {
          attempt_id: action!.attempt_id,
          outcome: 'done',
        }),
      ]),
    );
    expect(await f.chat()).toEqual(
      ids.map(() => '@Kiwi, couleur invalide. Tes points ont été remboursés.'),
    );
  });
});
