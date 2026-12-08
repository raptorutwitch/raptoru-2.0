import { randomBytes, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';
import { createLabCore } from '../../../core-api/src/bonk-lab/lab-core.js';
import { systemClock } from '../../../core-api/src/clock.js';
import { migrate } from '../../../core-api/src/db/migrate.js';
import { createPgliteDb } from '../../../core-api/test/helpers.js';
import { LabEbs, type LabRole } from '../src/extension-lab/lab-ebs.js';
import { EXTENSION_DIR } from '../src/index.js';
import { localLabCoreClient } from '../src/lab-moderation/proxy.js';

// The module host on the REAL Lab chain: the Lab Core, Studio's real Lab Core client (its route allow-list) and the
// Extension Lab EBS — the same door as the Production façade (@raptoru/schemas moduleFacade). Fictional data.

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function chain() {
  const db = createPgliteDb(
    new PGlite({
      parsers: { 1082: (v: string) => v, 20: (v: string) => Number(v) },
    }),
  );
  await migrate(db, 'lab');
  const secret = randomBytes(32).toString('hex');
  const server: Server = createLabCore({
    db,
    clock: systemClock,
    secret,
  }).server;
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  cleanups.push(async () => {
    server.close();
    await db.close();
  });
  const core = localLabCoreClient(
    `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    secret,
  );
  const lab = await LabEbs.create(EXTENSION_DIR);
  lab.connectLab(core);
  const auth = (role: LabRole) =>
    `Bearer lab.${Buffer.from(JSON.stringify({ role, identity_shared: true })).toString('base64url')}`;
  const ext = (
    role: LabRole,
    method: string,
    path: string,
    body?: Record<string, unknown>,
    key?: string,
  ) =>
    lab.handle(method, path, body, {
      authorization: auth(role),
      idempotencyKey: key,
    });
  return { core, ext };
}

describe('module host — real Lab chain (Lab Core + Studio client + Extension Lab EBS)', () => {
  it("Studio's client reaches the settings and the host; the Lab extension buys once per intent; the team moderates", async () => {
    const { core, ext } = await chain();
    // Studio's own routes through its real client (the allow-list once refused them).
    const cat = await core<{ modules: { id: string }[] }>(
      '/v1/lab/modules/900100',
    );
    expect(cat.modules.map((m) => m.id)).toEqual([
      'objectif_soiree',
      'coffre_mystere',
      'dragon',
      'mini_games',
      'votekick',
      'caution',
      'random_ban',
      'random_ban_ext', // Mini-jeux: the extension's purchase (OFF by default)
      'word_game',
      'event_shop',
    ]);
    await core('/v1/lab/module-settings/900100', {
      key: 'coffre_mystere.enabled',
      value: 1,
    });
    // The viewer buys through the Lab EBS (fictional Lab wallet, stream live gate does not apply to Lab-only demos).
    const key = randomUUID();
    const first = await ext(
      'viewer',
      'POST',
      '/modules/v3/coffre_mystere/ouvrir',
      {},
      key,
    );
    const again = await ext(
      'viewer',
      'POST',
      '/modules/v3/coffre_mystere/ouvrir',
      {},
      key,
    );
    expect(first.body).toMatchObject({
      ok: true,
      replayed: false,
      activity: { status: 'queued', amount: 100 },
    });
    expect(again.body).toMatchObject({ ok: true, replayed: true });
    expect(
      (await ext('viewer', 'GET', '/modules/v3/coffre_mystere/state')).body
        .recent,
    ).toHaveLength(1);
    // The journal is the team's; the refund is the original debit, once.
    expect(
      (
        await ext(
          'viewer',
          'GET',
          '/modules/v3/moderation/coffre_mystere/activity',
        )
      ).status,
    ).toBe(403);
    const id = (first.body.activity as { activity_id: string }).activity_id;
    const out = await ext(
      'moderator',
      'POST',
      '/modules/v3/moderation/refund',
      { activity_id: id, reason: 'test Lab' },
    );
    expect(out.body).toMatchObject({ ok: true, refunded: 100 });
    expect(
      (
        await ext('moderator', 'POST', '/modules/v3/moderation/refund', {
          activity_id: id,
          reason: 'bis',
        })
      ).body.error,
    ).toBe('already_refunded');
  });
  it('Dragon: Studio sends the preview kit, the extension reads it, one viewer changes the colours, the next waits', async () => {
    const { core, ext } = await chain();
    const base = '/v1/lab/modules/900100/dragon';
    await core('/v1/lab/module-settings/900100', {
      key: 'dragon.enabled',
      value: 1,
    });
    const actor = { id: 'studio', role: 'broadcaster', via: 'studio' };
    for (const [index, data] of ['AAAA', 'BBBB'].entries())
      await core(`${base}/admin/kit`, {
        actor,
        input: { version: 'abcdef0123', index, total: 2, data },
      });
    expect(
      (await ext('viewer', 'GET', '/modules/v3/dragon/asset/kit')).body,
    ).toMatchObject({
      ok: true,
      version: 'abcdef0123',
      parts: ['AAAA', 'BBBB'],
    });
    const palette = {
      color1: '#112233',
      color2: '#445566',
      line: '#ffffff',
      mode: 'gradient',
      frame1: '#778899',
      frame2: '#aabbcc',
      frameMode: 'solid',
    };
    const buy = () =>
      ext(
        'viewer',
        'POST',
        '/modules/v3/dragon/appliquer',
        { input: palette, expected_price: 500 },
        randomUUID(),
      );
    const first = await buy();
    expect(first.body).toMatchObject({
      ok: true,
      activity: { status: 'queued', amount: 500 },
    });
    const second = await buy();
    expect(second.status).toBe(409);
    expect(second.body.error).toBe('global_cooldown');
    expect(second.body.retry_after_ms).toBeGreaterThan(290_000);
    const state = (await ext('viewer', 'GET', '/modules/v3/dragon/state'))
      .body as {
      state: { kit_version: string; retry_after_ms: number; palette: unknown };
      recent: unknown[];
    };
    expect(state.state).toMatchObject({ kit_version: 'abcdef0123', palette });
    expect(state.recent).toHaveLength(1); // the refused request left no trace and no debit
    // Studio (the OBS source's player) takes it once.
    const taken = await core<{ items: { result: { palette: unknown } }[] }>(
      `${base}/claim`,
      { player: 'studio-dragon' },
    );
    expect(taken.items.map((i) => i.result.palette)).toEqual([palette]);
  });

  it('an OBS player’s door: the waiting actions, then ONE report — a failure refunds the original debit once', async () => {
    const { core, ext } = await chain();
    await core('/v1/lab/module-settings/900100', {
      key: 'coffre_mystere.enabled',
      value: 1,
    });
    const bought = await ext(
      'viewer',
      'POST',
      '/modules/v3/coffre_mystere/ouvrir',
      {},
      randomUUID(),
    );
    const id = (bought.body.activity as { activity_id: string }).activity_id;
    const base = '/v1/lab/modules/900100/coffre_mystere';
    const queue = await core<{
      items: { activity_id: string; amount: number }[];
    }>(`${base}/queue`);
    expect(queue.items.map((i) => i.activity_id)).toEqual([id]);
    // Two players: the first claims it (lease), the second gets nothing — never shown twice.
    const first = await core<{
      items: { activity_id: string; claimed_by: string }[];
    }>(`${base}/claim`, { player: 'obs-a' });
    expect(first.items.map((i) => [i.activity_id, i.claimed_by])).toEqual([
      [id, 'obs-a'],
    ]);
    expect(
      (await core<{ items: unknown[] }>(`${base}/claim`, { player: 'obs-b' }))
        .items,
    ).toEqual([]);
    await expect(
      core('/v1/lab/modules/900100/objectif_soiree/report', {
        activity_id: id,
        status: 'done',
      }),
    ).rejects.toMatchObject({
      status: 404, // another module's action: never settled through this door
    });
    const failed = await core<{ activity: { status: string } }>(
      `${base}/report`,
      { activity_id: id, status: 'failed', player: 'obs-a' },
    );
    expect(failed.activity.status).toBe('refunded');
    const again = await core<{ activity: { status: string } }>(
      `${base}/report`,
      { activity_id: id, status: 'done', player: 'obs-a' },
    );
    expect(again.activity.status).toBe('refunded'); // decided once
    expect((await core<{ items: unknown[] }>(`${base}/queue`)).items).toEqual(
      [],
    );
    const refunds = (
      await ext(
        'moderator',
        'GET',
        '/modules/v3/moderation/coffre_mystere/activity',
      )
    ).body.items as { status: string }[];
    expect(refunds.filter((r) => r.status === 'refunded')).toHaveLength(1);
  });
});
