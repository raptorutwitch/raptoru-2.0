// Refonte H2 on a real Postgres with two Core instances (two pools): at the expiry instant, claims and history reads of
// both Cores at once → the job is claimed or expired, never both; Twitch is asked for ONE refund.
// Opt-in: TEST_DATABASE_URL=postgres://…@127.0.0.1:…/…test… npm run test:integration
// The database is wiped: only local URLs to a database whose name contains "test" are accepted. Fictional data.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ChannelPointsService,
  CP_RULES,
} from '../src/channel-points/service.js';
import { CpTwitchActions } from '../src/channel-points/twitch-actions.js';
import { createPgDb, type Db } from '../src/db/db.js';
import { migrate } from '../src/db/migrate.js';
import { FakeClock } from './helpers.js';
import { LOCK_WAIT_MS, lockDestructiveSuite } from './pg-exclusive.js';

const url = process.env.TEST_DATABASE_URL;
const isLocal =
  !!url && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[^/?]*test/.test(url);
const CH = '900778';
const REWARD = '11111111-2222-4333-8444-666666666666';

describe.skipIf(!isLocal)(
  'Points de chaîne H2 expiry on a real Postgres',
  () => {
    let a: Db;
    let b: Db;
    let unlock: (() => Promise<void>) | undefined;
    const clock = new FakeClock(new Date('2026-11-05T20:00:00Z'));
    let cpA: ChannelPointsService;
    let cpB: ChannelPointsService;
    const tw: CpTwitchActions[] = [];

    beforeAll(async () => {
      unlock = await lockDestructiveSuite(url!);
      a = createPgDb(url!);
      await a.query('drop schema public cascade; create schema public;');
      await migrate(a, 'all');
      b = createPgDb(url!);
      const mk = (db: Db) =>
        new ChannelPointsService(
          db,
          clock,
          undefined,
          undefined,
          undefined,
          undefined,
          tw[tw.push(new CpTwitchActions(db, clock)) - 1],
        );
      cpA = mk(a);
      cpB = mk(b);
      await cpA.syncRewards({
        channel_id: CH,
        rewards: [
          { id: REWARD, title: 'Fictive', cost: 100, is_enabled: true },
        ],
      });
      await a.query(
        'update cp_rewards set managed_by_raptoru = true where channel_id = $1',
        [CH],
      );
      await cpA.saveRule(CH, REWARD, {
        enabled: true,
        actions: [{ type: 'obs_scene', scene: 'Fictive' }],
      });
      await cpA.setEnabled(CH, true, 'test');
    }, LOCK_WAIT_MS);
    afterAll(async () => {
      await b?.close();
      await a?.close();
      await unlock?.();
    });

    it('20 concurrent claims and reads at the expiry instant: no job handed out, one refund per redemption', async () => {
      const ids = [randomUUID(), randomUUID(), randomUUID()];
      for (const id of ids)
        await cpA.receive({
          channel_id: CH,
          source: 'twitch',
          redemption_id: id,
          reward: { id: REWARD, title: 'Fictive', cost: 100 },
          user: { id: '9001', login: 'fictif', display_name: 'Fictif' },
          user_input: '',
          twitch_status: 'unfulfilled',
          redeemed_at: clock.now().toISOString(),
        });
      clock.advance(CP_RULES.queuedMaxMs + 1);
      const out = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          i % 3 === 0
            ? (i % 2 ? cpA : cpB).state(CH).then(() => null)
            : (i % 2 ? cpA : cpB).claim(CH, `studio-${i}`),
        ),
      );
      expect(out.filter(Boolean)).toEqual([]);
      const refunds = await a.query<{ redemption_id: string }>(
        "select payload->>'redemption_id' as redemption_id from cp_twitch_actions where kind = 'redemption_status'",
      );
      expect(refunds.map((r) => r.redemption_id).sort()).toEqual(
        [...ids].sort(),
      );
      const jobs = await a.query<{ status: string }>(
        'select status from cp_jobs where channel_id = $1',
        [CH],
      );
      expect(jobs.map((j) => j.status)).toEqual([
        'expired',
        'expired',
        'expired',
      ]);
    });

    it('Couleur Dragon on two Cores: concurrent redeliveries, expiries and Twitch answers → one refund and ONE chat line per redemption', async () => {
      await cpA.saveRule(CH, REWARD, {
        enabled: true,
        actions: [{ type: 'interaction', interaction: 'dragon_color' }],
        expected_version: 1,
      });
      for (const cp of [cpA, cpB]) cp.dragonTurn = async () => 0;
      // Studio seen by both Cores (no job queued yet: nothing handed out).
      await Promise.all([cpA.claim(CH, 'studio-a'), cpB.claim(CH, 'studio-b')]);
      const unknown = [randomUUID(), randomUUID()];
      const known = [randomUUID(), randomUUID()];
      const redeem = (cp: ChannelPointsService, id: string, text: string) =>
        cp.receive({
          channel_id: CH,
          source: 'twitch',
          redemption_id: id,
          reward: { id: REWARD, title: 'Fictive', cost: 100 },
          user: { id: '9001', login: 'fictif', display_name: 'Fictif' },
          user_input: text,
          twitch_status: 'unfulfilled',
          redeemed_at: clock.now().toISOString(),
        });
      // Each unknown colour delivered to both Cores at once (EventSub redelivery); the known ones queued for Studio.
      await Promise.all([
        ...unknown.flatMap((id) => [
          redeem(cpA, id, 'pas une couleur'),
          redeem(cpB, id, 'pas une couleur'),
        ]),
        ...known.map((id, i) => redeem(i % 2 ? cpA : cpB, id, 'glace')),
      ]);
      // Studio gone: both Cores expire the jobs at once.
      clock.advance(CP_RULES.queuedMaxMs + 1);
      await Promise.all(
        Array.from({ length: 6 }, (_, i) => (i % 2 ? cpA : cpB).state(CH)),
      );
      // The bot runs each refund; its report reaches both Cores at once (a retry).
      for (;;) {
        const { action } = await tw[0]!.claim(CH);
        if (!action) break;
        await Promise.all(
          tw.map((t) =>
            t.report(CH, action.action_id, {
              attempt_id: action.attempt_id,
              outcome: 'done',
            }),
          ),
        );
      }
      const refunds = await a.query<{ redemption_id: string }>(
        "select payload->>'redemption_id' as redemption_id from cp_twitch_actions where kind = 'redemption_status'",
      );
      for (const id of [...unknown, ...known])
        expect(refunds.filter((r) => r.redemption_id === id)).toHaveLength(1);
      const lines = await a.query<{ key: string; text: string }>(
        "select idempotency_key as key, params->>'text' as text from cmd_steps where idempotency_key like 'dragon:%'",
      );
      expect(lines.map((l) => l.key).sort()).toEqual(
        [...unknown, ...known].map((id) => `dragon:cp:${id}`).sort(),
      );
      expect(
        lines.filter(
          (l) =>
            l.text ===
            '@Fictif, couleur invalide. Tes points ont été remboursés.',
        ),
      ).toHaveLength(2);
    });
  },
);
