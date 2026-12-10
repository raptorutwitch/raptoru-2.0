import { randomBytes, randomUUID } from 'node:crypto';
import { CosmeticItemInput, CosmeticOfferInput } from '@raptoru/schemas';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { CoreConfig } from '../src/config.js';
import { createPublicFrontier } from '../src/ext/public-frontier.js';
import { RateLimiter } from '../src/ext/rate-limit.js';
import {
  ExtAuthError,
  signExtensionJwt,
  verifyExtensionJwt,
} from '../src/ext/twitch-jwt.js';
import { createApp } from '../src/http/server.js';
import { editWallet } from '../src/lab-moderation/store.js';
import { sha256, STUDIO_PROTOCOL_HEADER } from '../src/studio/installations.js';
import { setup } from './helpers.js';

// ASTRA-P1-006 (minimal public frontier) + ASTRA-P1-019 cockpit: the Core behind a real Twitch
// Extension JWT, the Lab routes never served, the Studio cockpit over the installation credential.

const CHANNEL = '83603689';
const SECRET = randomBytes(32);
const nowS = () => Math.floor(Date.now() / 1000);
const token = (claims: Record<string, unknown>, secret = SECRET) =>
  signExtensionJwt(
    {
      exp: nowS() + 600,
      opaque_user_id: `U${randomUUID().slice(0, 8)}`,
      channel_id: CHANNEL,
      role: 'viewer',
      ...claims,
    },
    secret,
  );

describe('Twitch Extension JWT', () => {
  const verify = (t: string) =>
    verifyExtensionJwt(`Bearer ${t}`, { secret: SECRET, channelId: CHANNEL });

  it('accepts a signed token; the user id only when shared', () => {
    expect(verify(token({ user_id: '4242' }))).toMatchObject({
      role: 'viewer',
      userId: '4242',
      channelId: CHANNEL,
    });
    expect(verify(token({})).userId).toBeNull();
  });

  it.each([
    ['another secret', () => token({}, randomBytes(32)), 'invalid_token'],
    ['expired', () => token({ exp: nowS() - 120 }), 'token_expired'],
    ['another channel', () => token({ channel_id: '1' }), 'wrong_channel'],
    ['unknown role', () => token({ role: 'admin' }), 'invalid_token'],
    [
      'alg none',
      () => {
        const [, p] = token({}).split('.');
        const h = Buffer.from(JSON.stringify({ alg: 'none' })).toString(
          'base64url',
        );
        return `${h}.${p}.x`;
      },
      'invalid_token',
    ],
  ])('refuses a token: %s', (_, make, code) => {
    expect(() => verify(make())).toThrow(new ExtAuthError(code));
  });

  it('refuses a missing or non-JWT authorization', () => {
    expect(() =>
      verifyExtensionJwt(undefined, { secret: SECRET, channelId: CHANNEL }),
    ).toThrow(new ExtAuthError('unauthorized'));
    expect(() =>
      verifyExtensionJwt('Bearer lab.eyJyb2xlIjoidmlld2VyIn0', {
        secret: SECRET,
        channelId: CHANNEL,
      }),
    ).toThrow(new ExtAuthError('unauthorized'));
  });
});

describe('rate limiter', () => {
  it('allows the burst, refuses beyond, refills with time', () => {
    let t = 0;
    const limit = new RateLimiter({ capacity: 3, refillPerS: 1 }, () => t);
    expect([1, 2, 3].map(() => limit.take('a'))).toEqual([true, true, true]);
    expect(limit.take('a')).toBe(false);
    expect(limit.take('b')).toBe(true); // another key keeps its own bucket
    t += 1000;
    expect(limit.take('a')).toBe(true);
    expect(limit.take('a', 2)).toBe(false);
  });
});

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

async function fixture(
  viewerLimit?: { capacity: number; refillPerS: number },
  extra: Partial<CoreConfig> = {},
  o: Parameters<typeof createPublicFrontier>[4] = {},
) {
  const core = await setup();
  core.clock.set(new Date());
  const frontier = createPublicFrontier(
    core,
    core.db,
    core.clock,
    {
      TWITCH_CHANNEL_ID: CHANNEL,
      TWITCH_CHANNEL_LOGIN: 'raptoru_',
      TWITCH_EXTENSION_SECRET: SECRET.toString('base64'),
      CORE_ENVIRONMENT: 'staging',
      ...extra,
    } as CoreConfig,
    o,
  )!;
  const server = createApp({
    ...core,
    botSecret: 'bot-test-secret',
    studioSecret: 'studio-test-secret',
    labRoutes: false,
    ...frontier.deps,
    ext: {
      ...frontier.deps.ext!,
      ...(viewerLimit
        ? {
            limits: {
              ip: { capacity: 1000, refillPerS: 100 },
              viewer: viewerLimit,
            },
          }
        : {}),
    },
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  closers.push(() => new Promise((r) => server.close(() => r())));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const send = async (
    path: string,
    init: {
      body?: unknown;
      headers?: Record<string, string>;
      method?: string;
    } = {},
  ) => {
    const res = await fetch(base + path, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers: { 'content-type': 'application/json', ...init.headers },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const text = await res.text();
    return {
      status: res.status,
      headers: res.headers,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely read JSON answers
      body: (text ? JSON.parse(text) : null) as any,
    };
  };
  const ext = (
    path: string,
    jwt: string,
    body?: unknown,
    key: string = randomUUID(),
  ) =>
    send(`/v1/ext${path}`, {
      body,
      headers: {
        authorization: `Bearer ${jwt}`,
        origin: 'https://abcdef123.ext-twitch.tv',
        ...(body === undefined ? {} : { 'idempotency-key': key }),
      },
    });
  // A paired Studio (installation credential) for the cockpit.
  const id = randomUUID();
  const secret = randomBytes(32).toString('base64url');
  await core.studioInstallations.register(`${id}.${sha256(secret)}`, 'PC test');
  const studio = (path: string, body?: unknown) =>
    send(path, {
      body,
      headers: {
        authorization: `Bearer rsi_${id}.${secret}`,
        [STUDIO_PROTOCOL_HEADER]: '1',
      },
    });
  return { core, send, ext, studio, installation: id };
}

const viewer = (id = '4242', role = 'viewer') => token({ user_id: id, role });
const bonk = (glyph = '😀') => ({
  module_id: 'bonk',
  payload: {
    emote_source: 'unicode',
    emotes: ['unicode:1f600'],
    emote_glyph: glyph,
  },
});

describe('public Core: viewer frontier /v1/ext', () => {
  it('serves no /v1/lab route, even with the Studio secret', async () => {
    const { send } = await fixture();
    const r = await send(`/v1/lab/wallet/${CHANNEL}/4242`, {
      headers: { authorization: 'Bearer studio-test-secret' },
    });
    expect(r.status).toBe(404);
  });

  it('answers the CORS preflight of an extension page only', async () => {
    const { send } = await fixture();
    const ok = await send('/v1/ext/session', {
      method: 'OPTIONS',
      headers: { origin: 'https://abcdef123.ext-twitch.tv' },
    });
    expect(ok.status).toBe(204);
    expect(ok.headers.get('access-control-allow-origin')).toBe(
      'https://abcdef123.ext-twitch.tv',
    );
    expect(ok.headers.get('access-control-allow-headers')).toContain(
      'idempotency-key',
    );
    const other = await send('/v1/ext/session', {
      method: 'OPTIONS',
      headers: { origin: 'https://evil.example' },
    });
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('refuses a missing, forged or other-channel token', async () => {
    const { send, ext } = await fixture();
    expect((await send('/v1/ext/session')).body.error).toBe('unauthorized');
    expect((await ext('/session', token({}, randomBytes(32)))).body).toEqual({
      ok: false,
      error: 'invalid_token',
    });
    expect((await ext('/session', token({ channel_id: '1' }))).status).toBe(
      401,
    );
  });

  it('builds the session from the JWT: test wallet, simulated payment, staging', async () => {
    const { ext } = await fixture();
    const r = await ext('/session', viewer());
    expect(r.status).toBe(200);
    expect(r.headers.get('access-control-allow-origin')).toBe(
      'https://abcdef123.ext-twitch.tv',
    );
    expect(r.body).toMatchObject({
      ok: true,
      environment: 'staging',
      test_mode: true,
      payment_mode: 'simulated',
      demo_mode: false,
      identity_shared: true,
      twitch_user_id: '4242',
      viewer_login: 'Viewer 4242',
      channel_id: CHANNEL,
      wallet: { available: 12_000 },
      // The test wallet's credits as Core holds them (never a fictitious 0), in the extension's shapes.
      credits: { tts: 1, soundboard: 3 },
      pending_actions: [
        { module_id: 'tts' },
        { module_id: 'soundboard', credits_remaining: 3 },
      ],
    });
    // Audit 09/11 (P1): the TTS view polls /tts/state for its credits — the same as the session, never 0.
    const tts = await ext('/tts/state', viewer());
    expect(tts.body.pending_actions).toEqual(r.body.pending_actions);
    expect(r.body.modules.map((m: { id: string }) => m.id)).toEqual([
      'tts',
      'soundboard',
      'bonk',
      'raffle_join',
    ]);
    // Never a Channel Points payment offered.
    for (const m of r.body.modules) expect(m.kinds).not.toContain('redemption');
    expect(
      r.body.modules.find((m: { id: string }) => m.id === 'soundboard').sounds
        .length,
    ).toBeGreaterThan(0);
  });

  it('mini-profile: the JWT viewer’s Twitch picture (Twitch CDN only), its own restrictions (no moderator named), its level with its Loyalty status', async () => {
    const picture =
      'https://static-cdn.jtvnw.net/jtv_user_pictures/x-profile_image-300x300.png';
    const { core, ext } = await fixture(
      undefined,
      {},
      {
        userLookup: async (ids) =>
          ids.map((id) => ({
            id,
            login: `v${id}`,
            display_name: `V${id}`,
            profile_image_url:
              id === '4242' ? picture : 'https://evil.example/x.png',
          })),
      },
    );
    const at = new Date(core.clock.now().getTime() + 600_000);
    for (const [who, actor] of [
      ['4242', '777'],
      ['77', 'studio:inst'],
    ])
      await core.db.query(
        `insert into lab_viewer_blocks (channel_id, viewer_id, module_id, until, reason, actor, created_at)
         values ($1, $2, 'tts', $3, 'spam', $4, $5)`,
        [CHANNEL, who, at, actor, core.clock.now()],
      );
    const s = await ext('/session', viewer());
    expect(s.body).toMatchObject({
      viewer_login: 'V4242',
      viewer_avatar: picture,
    });
    expect(s.body.restrictions).toEqual([
      expect.objectContaining({
        kind: 'block',
        module: 'tts',
        reason: 'spam',
        actor: 'Modération',
      }),
    ]);
    expect((await ext('/state', viewer())).body.restrictions).toHaveLength(1);
    // Another viewer: its own block only, and never a picture outside Twitch's CDN.
    const other = await ext('/session', viewer('77'));
    expect(other.body.viewer_avatar).toBeNull();
    expect(other.body.restrictions).toEqual([
      expect.objectContaining({ actor: 'studio' }),
    ]);
    const p = await ext('/viewer/progression', viewer());
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({
      level: 1,
      rank: null,
      loyalty: {
        subscription: { tier: 'unknown', subscribed: false },
        presence: { multiplier: 1, source: 'unknown' },
      },
    });
    expect((await ext('/viewer/progression', token({}))).status).toBe(403);
    expect((await ext('/session', token({}))).body.restrictions).toEqual([]);
  });

  it('an unshared identity reads but never spends', async () => {
    const { ext } = await fixture();
    const jwt = token({});
    const s = await ext('/session', jwt);
    expect(s.body).toMatchObject({
      identity_shared: false,
      wallet: { unavailable: true },
    });
    const r = await ext('/actions/tokens', jwt, bonk());
    expect(r.status).toBe(403);
    expect(r.body.error).toBe('identity_required');
  });

  it('Bonk: refused without a ready Studio, then admitted and paid once (simulated)', async () => {
    const { core, ext } = await fixture();
    const jwt = viewer();
    const off = await ext('/actions/tokens', jwt, bonk());
    expect(off.status).toBe(503);
    expect(off.body.error).toBe('studio_offline');

    await core.bonkLab.heartbeat({
      studio_instance_id: 'studio-1',
      obs: 'connected',
      source_ready: true,
      overlay_ready: true,
    });
    const key = randomUUID();
    const r = await ext('/actions/tokens', jwt, bonk(), key);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      module_id: 'bonk',
      payment_mode: 'simulated',
      charged: false,
      cost: 200,
    });
    // Same intention retried: the same interaction, debited once.
    const again = await ext('/actions/tokens', jwt, bonk(), key);
    expect(again.body.reference_id).toBe(r.body.reference_id);
    const s = await ext('/session', jwt);
    expect(s.body.wallet.available).toBe(12_000 - 200);
    expect(s.body.action_receipts[0]).toMatchObject({ action: 'bonk' });
    // The viewer is the JWT's: another viewer keeps a full test wallet.
    expect((await ext('/session', viewer('77'))).body.wallet.available).toBe(
      12_000,
    );
  });

  it('Halloween « Titres »: the shop’s titles in Bonbons, bought once by the JWT viewer, kept after the event', async () => {
    const { core, ext } = await fixture();
    const jwt = viewer('4260');
    const title = (reward_id: string, label: string) =>
      core.cosmetics.upsertItem(
        CHANNEL,
        CosmeticItemInput.parse({
          reward_id,
          kind: 'title',
          label,
          rarity: 'epic',
          status: 'published',
          style: { color: '#ff8a00' },
        }),
      );
    await title('roi-citrouille', 'Roi Citrouille');
    await title('vampire', 'Vampire');
    await core.cosmetics.upsertOffer(
      CHANNEL,
      CosmeticOfferInput.parse({
        offer_id: 'roi-bonbons',
        reward_id: 'roi-citrouille',
        currency: 'bonbons',
        price: 30,
        enabled: true,
      }),
    );
    // A Jetons offer is never shown nor sold here.
    await core.cosmetics.upsertOffer(
      CHANNEL,
      CosmeticOfferInput.parse({
        offer_id: 'vampire-jetons',
        reward_id: 'vampire',
        currency: 'main',
        price: 100,
        enabled: true,
      }),
    );
    // Event closed: nothing shown, nothing sold.
    expect((await ext('/events/titles', jwt)).body).toMatchObject({
      enabled: false,
    });
    const closed = await ext('/actions/events/titles/purchase', jwt, {
      offer_id: 'roi-bonbons',
    });
    expect([closed.status, closed.body.error]).toEqual([409, 'event_closed']);

    await core.eventShop.updateSettings(CHANNEL, { enabled: true });
    await core.eventShop.grant(
      {
        idempotency_key: randomUUID(),
        channel_id: CHANNEL,
        viewer: '4260',
        amount: 50,
        reason: 'grant',
      },
      'test',
    );
    const t = (await ext('/events/titles', jwt)).body;
    expect(t).toMatchObject({ enabled: true, open: true, balance: 50 });
    expect(t.items).toEqual([
      expect.objectContaining({
        id: 'roi-citrouille',
        label: 'Roi Citrouille',
        rarity: 'epic',
        offer_id: 'roi-bonbons',
        price: 30,
        owned: false,
      }),
    ]);
    // Anonymous: the list, no balance; no purchase.
    expect((await ext('/events/titles', token({}))).body.balance).toBeNull();
    expect(
      (
        await ext('/actions/events/titles/purchase', token({}), {
          offer_id: 'roi-bonbons',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await ext('/actions/events/titles/purchase', jwt, {
          offer_id: 'vampire-jetons',
        })
      ).body.error,
    ).toBe('offer_unavailable');

    // The JWT's viewer pays (a body viewer is ignored); the same key is the same purchase.
    const key = randomUUID();
    const r = await ext(
      '/actions/events/titles/purchase',
      jwt,
      { offer_id: 'roi-bonbons', viewer: '1' },
      key,
    );
    expect(r.status).toBe(200);
    expect(r.body.titles.balance).toBe(20);
    expect(r.body.titles.items[0].owned).toBe(true);
    expect(r.body.event_shop.balance).toBe(20);
    const again = await ext(
      '/actions/events/titles/purchase',
      jwt,
      { offer_id: 'roi-bonbons' },
      key,
    );
    expect(again.body.purchase.purchase_id).toBe(r.body.purchase.purchase_id);
    const twice = await ext('/actions/events/titles/purchase', jwt, {
      offer_id: 'roi-bonbons',
    });
    expect(twice.body.error).toBe('already_owned');
    expect((await ext('/events/titles', jwt)).body.balance).toBe(20);

    // Closing the event: the title stays in the viewer's inventory (the same one raptoru.fr reads).
    await core.eventShop.updateSettings(CHANNEL, { enabled: false });
    const owned = await core.db.query<{ reward_id: string; source: string }>(
      `select reward_id, source from progression_grants where channel_id = $1 and twitch_user_id = '4260' and revoked_at is null`,
      [CHANNEL],
    );
    expect(owned).toEqual([
      { reward_id: 'roi-citrouille', source: 'purchase' },
    ]);
    // raptoru.fr reads the viewer's profile (GET /v1/progression/viewers/:id) and equips through the Core: both
    // already see the purchased title (no site change needed for that; its look needs the site's shop page).
    const profile = await core.progression.viewer(CHANNEL, '4260');
    expect(JSON.stringify(profile)).toContain('roi-citrouille');
    await expect(
      core.progression.equip(CHANNEL, {
        viewer: '4260',
        title_id: 'roi-citrouille',
        badge_ids: [],
      }),
    ).resolves.toBeTruthy();
  });

  it('Halloween shop: closed in the session, then sold to the JWT viewer only, once per Idempotency-Key', async () => {
    const { core, ext, send } = await fixture();
    const jwt = viewer('4243');
    const closed = (await ext('/session', jwt)).body;
    expect(closed.event_shop).toMatchObject({ enabled: false });
    // An older extension never sees an unknown module: the shop is a key of its own.
    expect(
      closed.modules.some((m: { id: string }) => m.id === 'event_shop'),
    ).toBe(false);

    await core.eventShop.updateSettings(CHANNEL, {
      enabled: true,
      rules: { viewer_gap_ms: 0 },
    });
    await core.eventShop.heartbeat({
      studio_instance_id: 'studio-1',
      channel_id: CHANNEL,
      engine_ready: true,
      media: [],
    });
    await core.eventShop.grant(
      {
        idempotency_key: randomUUID(),
        channel_id: CHANNEL,
        viewer: '4243',
        amount: 10,
        reason: 'grant',
      },
      'test',
    );
    const state = (await ext('/events/state', jwt)).body;
    expect(state).toMatchObject({ enabled: true, balance: 10 });

    // Unshared identity: nothing bought. No Idempotency-Key: refused.
    const anon = await ext('/actions/events/purchase', token({}), {
      item_id: 'blink',
    });
    expect(anon.status).toBe(403);
    const noKey = await send('/v1/ext/actions/events/purchase', {
      body: { item_id: 'blink' },
      headers: {
        authorization: `Bearer ${jwt}`,
        origin: 'https://abcdef123.ext-twitch.tv',
      },
    });
    expect(noKey.status).toBe(400);

    // A viewer field in the body is ignored: the JWT's viewer pays.
    const key = randomUUID();
    const r = await ext(
      '/actions/events/purchase',
      jwt,
      { item_id: 'blink', viewer: { id: '1' } },
      key,
    );
    expect(r.status).toBe(200);
    expect(r.body.event_shop.balance).toBe(10 - r.body.purchase.price);
    const again = await ext(
      '/actions/events/purchase',
      jwt,
      { item_id: 'blink' },
      key,
    );
    expect(again.body.purchase.purchase_id).toBe(r.body.purchase.purchase_id);
    expect((await ext('/events/state', jwt)).body.balance).toBe(
      10 - r.body.purchase.price,
    );
    // Refusals carry the Core's code (one play at a time).
    const busy = await ext('/actions/events/purchase', jwt, { item_id: 'fog' });
    expect(busy.body.error).toBe('busy');
  });

  it('Halloween for the Extension testers only: a non-tester gets no module and cannot buy; a tester can', async () => {
    const { core, ext } = await fixture();
    await core.eventShop.updateSettings(CHANNEL, {
      enabled: true,
      rules: {
        viewer_gap_ms: 0,
        extension_audience: 'testers',
        extension_testers: ['4250'],
      },
    });
    await core.eventShop.heartbeat({
      studio_instance_id: 'studio-1',
      channel_id: CHANNEL,
      engine_ready: true,
      media: [],
    });
    for (const id of ['4250', '4251'])
      await core.eventShop.grant(
        {
          idempotency_key: randomUUID(),
          channel_id: CHANNEL,
          viewer: id,
          amount: 10,
          reason: 'grant',
        },
        'test',
      );
    const outsider = viewer('4251');
    expect((await ext('/session', outsider)).body.event_shop).toEqual({
      enabled: false,
    });
    const hidden = (await ext('/events/state', outsider)).body;
    expect(hidden).toMatchObject({ enabled: false });
    expect(hidden.items).toBeUndefined();
    expect(hidden.balance).toBeUndefined();
    const refused = await ext('/actions/events/purchase', outsider, {
      item_id: 'blink',
    });
    expect(refused.body.error).toBe('not_invited');
    const tester = viewer('4250');
    expect((await ext('/session', tester)).body.event_shop).toMatchObject({
      enabled: true,
    });
    expect(
      (await ext('/actions/events/purchase', tester, { item_id: 'blink' }))
        .status,
    ).toBe(200);
  });

  it('Bonk salve (lot 5, Auto): Core bounds in the session, N shots paid at once, replay-safe, all or nothing', async () => {
    const { core, ext } = await fixture();
    const jwt = viewer();
    const s0 = await ext('/session', jwt);
    expect(
      s0.body.modules.find((m: { id: string }) => m.id === 'bonk').volley,
    ).toEqual({ max_shots: 10, cadence_min_ms: 90, cadence_max_ms: 600 });
    await core.bonkLab.heartbeat({
      studio_instance_id: 'studio-1',
      obs: 'connected',
      source_ready: true,
      overlay_ready: true,
    });
    const shot = (id: string, glyph: string) => ({
      emote_source: 'unicode',
      emote: id,
      emote_glyph: glyph,
    });
    const salve = (shots: unknown[], cadence_ms = 160) => ({
      module_id: 'bonk',
      payload: { shots, cadence_ms },
    });
    const key = randomUUID();
    const body = salve([
      shot('unicode:1f600', '😀'),
      shot('unicode:1f525', '🔥'),
      shot('unicode:1f600', '😀'),
    ]);
    const r = await ext('/actions/tokens', jwt, body, key);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      module_id: 'bonk',
      payment_mode: 'simulated',
      charged: false,
      cost: 600,
      replayed: false,
    });
    expect(r.body.interactions).toHaveLength(3);
    const again = await ext('/actions/tokens', jwt, body, key);
    expect(again.body).toMatchObject({
      volley_id: r.body.volley_id,
      replayed: true,
    });
    expect((await ext('/session', jwt)).body.wallet.available).toBe(
      12_000 - 600,
    );
    // Over the Core bound, or a malformed shot: refused, nothing paid.
    const tooMany = await ext(
      '/actions/tokens',
      jwt,
      salve(Array.from({ length: 11 }, () => shot('unicode:1f600', '😀'))),
    );
    expect(tooMany.body.error).toBe('volley_too_large');
    const bad = await ext('/actions/tokens', jwt, salve([{ emote: 1 }]));
    expect(bad.status).toBe(400);
    expect((await ext('/session', jwt)).body.wallet.available).toBe(
      12_000 - 600,
    );
  });

  it('credits pay TTS in Crédits TTS only (Jetons untouched); never Bonk; an action needs its Idempotency-Key', async () => {
    const { core, ext, send } = await fixture();
    await core.ttsLab.heartbeat({
      studio_instance_id: 'studio-1',
      player_ready: true,
    });
    const jwt = viewer();
    const r = await ext('/actions/redemption', jwt, {
      module_id: 'tts',
      redemption_id: 'credit-tts-1',
      payload: { text: 'Salut' },
    });
    expect(r.status).toBe(200);
    const s = (await ext('/session', jwt)).body;
    expect(s.credits).toEqual({ tts: 0, soundboard: 3 });
    expect(s.wallet.available).toBe(12_000);
    expect(s.action_receipts[0]).toMatchObject({
      action: 'tts',
      currency: 'credits_tts',
    });
    const bonkCredits = await ext('/actions/redemption', jwt, bonk());
    expect(bonkCredits.body.error).toBe('unsupported_payment');
    const noKey = await send('/v1/ext/actions/tokens', {
      body: bonk(),
      headers: { authorization: `Bearer ${viewer()}` },
    });
    expect(noKey.status).toBe(400);
    expect(noKey.body.error).toBe('idempotency_key_required');
  });

  it('moderation: viewers refused, the team reaches the D4 console as itself', async () => {
    const { ext } = await fixture();
    expect((await ext('/moderation/v2/whoami', viewer())).status).toBe(403);
    const mod = await ext('/moderation/v2/whoami', viewer('5555', 'moderator'));
    expect(mod.status).toBe(200);
    expect(mod.body.actor).toMatchObject({
      id: '5555',
      role: 'moderator',
      via: 'extension',
    });
  });

  it('« Mes commandes » where the public list is closed (Production): the named editor, on / off and expressions only', async () => {
    const { ext, studio } = await fixture();
    const STUDIO_ACTOR = { id: 'studio', role: 'broadcaster', via: 'studio' };
    const created = await studio(`/v1/studio/cockpit/commands/${CHANNEL}`, {
      actor: STUDIO_ACTOR,
      config: {
        name: 'ao',
        reply: { mode: 'normal', text: 'ao !', to: 'none' },
        audience: {
          groups: [],
          allow: [],
          allow_ids: [{ id: '4242', name: 'Aouh' }],
          deny: [],
        },
        trigger: { mode: 'keywords', keywords: ['ao'], match: 'word' },
        editors: [{ id: '4242', name: 'Aouh' }],
      },
    });
    expect(created.status).toBe(200);
    const id = created.body.command_id as string;
    const aouh = viewer('4242');
    const session = await ext('/session', aouh);
    expect(session.body).toMatchObject({
      commands_public: false,
      commands_editable: true,
    });
    expect((await ext('/session', viewer('5151'))).body.commands_editable).toBe(
      false,
    );
    const mine = await ext('/commands/mine', aouh);
    expect(mine.body.commands).toMatchObject([
      {
        command_id: id,
        name: 'ao',
        trigger: { keywords: ['ao'] },
        editable: ['enabled', 'keywords'],
      },
    ]);
    // The public list and the team's screens stay closed here.
    expect((await ext('/commands/public', aouh)).status).not.toBe(200);
    // Only expected_version, enabled and keywords reach Core: the reply, the audience… asked here change nothing.
    const saved = await ext(`/commands/mine/${id}`, aouh, {
      expected_version: created.body.version,
      keywords: ['ouaf'],
      reply: { mode: 'normal', text: 'pwned', to: 'none' },
      audience: { groups: ['everyone'], allow: [], deny: [] },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.command).toMatchObject({
      trigger: { keywords: ['ouaf'] },
    });
    const cur = await studio(`/v1/studio/cockpit/commands/${CHANNEL}/${id}`);
    expect(cur.body.config.reply.text).toBe('ao !');
    expect(cur.body.config.audience.groups).toEqual([]);
    // Another viewer, or an unshared identity: refused.
    const bob = await ext(`/commands/mine/${id}`, viewer('5151'), {
      expected_version: saved.body.command.version,
      enabled: false,
    });
    expect([bob.status, bob.body.error]).toEqual([404, 'not_found']);
    expect((await ext('/commands/mine', token({}))).status).toBe(403);
  });

  it('rate limits a viewer flooding the frontier', async () => {
    const { ext } = await fixture({ capacity: 5, refillPerS: 0.001 });
    const jwt = viewer('999');
    const statuses: number[] = [];
    for (let i = 0; i < 8; i++)
      statuses.push((await ext('/emotes', jwt)).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429, 429, 429]);
  });
});

describe('Studio cockpit over the installation credential', () => {
  it('relays the Lab cockpit for the Core channel only, as the broadcaster Studio', async () => {
    const { studio, send } = await fixture();
    const overview = await studio(
      `/v1/studio/cockpit/moderation/${CHANNEL}/overview`,
    );
    expect(overview.status).toBe(200);
    expect(overview.body).toHaveProperty('tts');
    const other = await studio('/v1/studio/cockpit/moderation/900100/overview');
    expect(other.status).toBe(403);
    expect((await studio('/v1/studio/cockpit/chat')).status).toBe(404);
    expect((await studio('/v1/studio/cockpit/raffle/entries', {})).status).toBe(
      404,
    );
    // Never with the Studio secret alone.
    const secretOnly = await send(
      `/v1/studio/cockpit/moderation/${CHANNEL}/overview`,
      {
        headers: {
          authorization: 'Bearer studio-test-secret',
          [STUDIO_PROTOCOL_HEADER]: '1',
        },
      },
    );
    expect(secretOnly.status).toBe(401);
  });

  it('Tombola: the Studio starts a stream and a round, a viewer joins from the extension', async () => {
    const { studio, ext } = await fixture();
    const act = (command: Record<string, unknown>) =>
      studio(`/v1/studio/cockpit/raffle/${CHANNEL}/actions`, {
        actor: { id: 'studio', role: 'broadcaster', via: 'studio' },
        command,
      });
    expect((await act({ action: 'stream_start' })).status).toBe(200);
    const launched = await act({ action: 'launch', kind: 'auto' });
    expect(launched.status).toBe(200);
    const jwt = viewer();
    const join = await ext('/actions/raffle', jwt, {});
    expect(join.status).toBe(200);
    expect(join.body).toMatchObject({ joined: true, duplicate: false });
    const state = await ext('/raffle/state', jwt);
    expect(state.status).toBe(200);
    expect(state.body.me).toMatchObject({
      viewer_id: '4242',
      display_name: 'Viewer 4242',
    });
  });

  it('Soundboard config and TTS rules: read and edited by the Studio, seen by the viewers', async () => {
    const { studio, ext } = await fixture();
    const config = await studio('/v1/studio/cockpit/sound/config');
    expect(config.status).toBe(200);
    const sound = config.body.sounds[0];
    const updated = await studio(
      `/v1/studio/cockpit/sound/sounds/${sound.id}`,
      { token_cost: 777, cooldown_ms: 5000, playback_mode: 'queue' },
    );
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({
      token_cost: 777,
      playback_mode: 'queue',
    });
    const settings = await studio('/v1/studio/cockpit/sound/settings', {
      volume_protection: 'off',
    });
    expect(settings.status).toBe(200);
    // The extension's catalog follows the streamer's prices.
    const s = await ext('/session', viewer());
    expect(
      s.body.modules
        .find((m: { id: string }) => m.id === 'soundboard')
        .sounds.find((x: { id: string }) => x.id === sound.id),
    ).toMatchObject({
      token_cost: 777,
      cooldown_ms: 5000,
      playback_mode: 'queue',
    });
    expect((await studio('/v1/studio/cockpit/tts/rules')).status).toBe(200);
    // Never the Soundboard admission or history through the cockpit.
    expect(
      (await studio('/v1/studio/cockpit/sound/interactions', {})).status,
    ).toBe(404);
  });

  it('the Studio credits a tester (test wallet) whatever actor it claims', async () => {
    const { studio, ext } = await fixture();
    const r = await studio(`/v1/studio/cockpit/moderation/${CHANNEL}/actions`, {
      actor: { id: '1', role: 'viewer', via: 'extension' },
      command: {
        action: 'wallet_adjust',
        viewer_id: '4242',
        currency: 'tokens',
        delta: 5000,
        reason: 'test staging',
      },
      idempotency_key: 'test-intent-staging-01',
    });
    expect(r.status).toBe(200);
    expect((await ext('/session', viewer())).body.wallet.available).toBe(
      17_000,
    );
  });
});

describe('operator: Studio installations over HTTPS (Studio secret)', () => {
  it('pairs, lists and revokes without a shell in the container', async () => {
    const { send } = await fixture();
    const op = { authorization: 'Bearer studio-test-secret' };
    const id = randomUUID();
    const code = `${id}.${sha256(randomBytes(32).toString('base64url'))}`;
    const paired = await send('/v1/admin/studio/installations/pair', {
      body: { pairing_code: code, label: 'PC Antoni' },
      headers: op,
    });
    expect(paired.status).toBe(200);
    expect(paired.body).toMatchObject({
      installation_id: id,
      label: 'PC Antoni',
    });
    const again = await send('/v1/admin/studio/installations/pair', {
      body: { pairing_code: code, label: 'PC Antoni' },
      headers: op,
    });
    expect(again.status).toBe(409);
    const list = await send('/v1/admin/studio/installations', { headers: op });
    expect(
      list.body.installations.map(
        (i: { installation_id: string }) => i.installation_id,
      ),
    ).toContain(id);
    const revoked = await send(`/v1/admin/studio/installations/${id}/revoke`, {
      body: {},
      headers: op,
    });
    expect(revoked.body).toEqual({ revoked: id });
    // Never without the operator secret.
    const anonymous = await send('/v1/admin/studio/installations');
    expect(anonymous.status).toBe(401);
  });
});

describe('module host through the real Production doors (architecture socle)', () => {
  it('cockpit sets and reads, the extension buys once per intent (replay = same answer), moderation refunds once', async () => {
    const { core, ext, studio } = await fixture();
    const jwt = viewer('4244');
    // OFF by default: not offered to viewers, and not buyable.
    const list = (await ext('/modules/v3', jwt)).body;
    expect(
      list.modules.find((m: { id: string }) => m.id === 'coffre_mystere'),
    ).toBeUndefined();
    expect(
      (await ext('/modules/v3/coffre_mystere/ouvrir', jwt, {})).body.error,
    ).toBe('module_disabled');
    // Studio (paired installation) switches it ON through the cockpit, as the broadcaster.
    expect(
      (
        await studio(`/v1/studio/cockpit/module-settings/${CHANNEL}`, {
          key: 'coffre_mystere.enabled',
          value: 1,
        })
      ).status,
    ).toBe(200);
    const before = (await ext('/session', jwt)).body.wallet.available;
    const key = randomUUID();
    const first = await ext('/modules/v3/coffre_mystere/ouvrir', jwt, {}, key);
    const again = await ext('/modules/v3/coffre_mystere/ouvrir', jwt, {}, key);
    expect(first.body).toMatchObject({
      ok: true,
      replayed: false,
      activity: { status: 'queued', amount: 100 },
    });
    expect(again.body).toMatchObject({ ok: true, replayed: true });
    expect((await ext('/session', jwt)).body.wallet.available).toBe(
      before - 100,
    );
    // The viewer's own state; anonymous viewers cannot buy.
    const state = (await ext('/modules/v3/coffre_mystere/state', jwt)).body;
    expect(state.recent).toHaveLength(1);
    expect(
      (
        await ext(
          '/modules/v3/coffre_mystere/ouvrir',
          token({ role: 'viewer' }),
          {},
        )
      ).body.error,
    ).toBe('identity_required');
    // Studio sees it in the shared journal and refunds the ORIGINAL debit once.
    const cat = (await studio(`/v1/studio/cockpit/modules/${CHANNEL}`)).body;
    expect(cat.modules.map((m: { id: string }) => m.id)).toEqual([
      'objectif_soiree',
      'coffre_mystere',
      'dragon',
      'mini_games',
      'votekick', // adapters added once their service exists (architecture/MIGRATIONS.md)
      'caution',
      'random_ban',
      'random_ban_ext', // Mini-jeux: the extension's purchase (OFF by default)
      'word_game',
      'event_shop',
      'casino', // docs/CASINO.md (closed by default)
    ]);
    const refund = await studio(
      `/v1/studio/cockpit/modules/${CHANNEL}/refund`,
      {
        actor: { id: 'evil', role: 'viewer', via: 'extension' }, // replaced by the cockpit (broadcaster)
        activity_id: first.body.activity.activity_id,
        reason: 'test',
      },
    );
    expect(refund.body).toMatchObject({ refunded: 100 });
    expect((await ext('/session', jwt)).body.wallet.available).toBe(before);
    void core;
  });
  it('the team moderates from the extension: the journal is team only, a moderator refunds the original debit once', async () => {
    const { ext, studio } = await fixture();
    await studio(`/v1/studio/cockpit/module-settings/${CHANNEL}`, {
      key: 'coffre_mystere.enabled',
      value: 1,
    });
    const jwt = viewer('4245');
    const bought = await ext(
      '/modules/v3/coffre_mystere/ouvrir',
      jwt,
      {},
      randomUUID(),
    );
    expect(bought.body.ok).toBe(true);
    const id = bought.body.activity.activity_id;
    // The policy travels with the catalog (what the team's panel may show).
    const entry = (await ext('/modules/v3', jwt)).body.modules.find(
      (m: { id: string }) => m.id === 'coffre_mystere',
    );
    expect(entry.moderation).toEqual({ visible: true, refund: 'moderator' });
    // A viewer: neither the journal nor a refund (even of their own purchase).
    expect(
      (await ext('/modules/v3/moderation/coffre_mystere/activity', jwt)).status,
    ).toBe(403);
    expect(
      (
        await ext('/modules/v3/moderation/refund', jwt, {
          activity_id: id,
          reason: 'x',
        })
      ).status,
    ).toBe(403);
    const mod = viewer('9001', 'moderator');
    const journal = (
      await ext('/modules/v3/moderation/coffre_mystere/activity', mod)
    ).body;
    // The team's list (D4 « Autres modules »): moderable modules, switched off ones too; never for a viewer.
    expect((await ext('/modules/v3/moderation', jwt)).status).toBe(403);
    expect((await ext('/modules/v3/moderation', mod)).body.modules).toEqual([
      {
        id: 'coffre_mystere',
        label: 'Coffre mystère',
        enabled: true,
        moderation: { visible: true, refund: 'moderator' },
      },
      {
        id: 'dragon',
        label: 'Dragon',
        enabled: false,
        moderation: { visible: true, refund: 'moderator' },
      },
      // Mini-jeux: moderated in Studio › Modération › Random Ban, never under the game (refonte 13/11).
    ]);
    // A module the policy hides from the team (or an unknown one): no journal.
    expect(
      (await ext('/modules/v3/moderation/objectif_soiree/activity', mod))
        .status,
    ).toBe(404);
    expect(
      journal.items.some((r: { activity_id: string }) => r.activity_id === id),
    ).toBe(true);
    expect(
      (await ext('/modules/v3/moderation/refund', mod, { activity_id: id }))
        .status,
    ).toBe(400); // no reason
    const before = (await ext('/session', jwt)).body.wallet.available;
    const out = await ext('/modules/v3/moderation/refund', mod, {
      activity_id: id,
      reason: 'coffre jamais affiché',
    });
    expect(out.body).toMatchObject({
      ok: true,
      refunded: 100,
      activity: { status: 'refunded', reason: 'coffre jamais affiché' },
    });
    expect(
      (
        await ext('/modules/v3/moderation/refund', mod, {
          activity_id: id,
          reason: 'encore',
        })
      ).body.error,
    ).toBe('already_refunded');
    expect((await ext('/session', jwt)).body.wallet.available).toBe(
      before + 100,
    );
    // A moderator never refunds their own purchase.
    const own = await ext(
      '/modules/v3/coffre_mystere/ouvrir',
      mod,
      {},
      randomUUID(),
    );
    expect(
      (
        await ext('/modules/v3/moderation/refund', mod, {
          activity_id: own.body.activity.activity_id,
          reason: 'moi',
        })
      ).body.error,
    ).toBe('self_refund');
  });

  it('the team moderates the Dragon from the extension: the Core checks every action, never a viewer, never the configuration', async () => {
    const { ext, studio } = await fixture();
    await studio(`/v1/studio/cockpit/module-settings/${CHANNEL}`, {
      key: 'dragon.enabled',
      value: 1,
    });
    const jwt = viewer('4247');
    const palette = {
      color1: '#112233',
      color2: '#445566',
      line: '#ffffff',
      mode: 'gradient',
      frame1: '#00ff00',
      frame2: '#0000ff',
      frameMode: 'solid',
    };
    const before = (await ext('/session', jwt)).body.wallet.available;
    const bought = await ext('/modules/v3/dragon/appliquer', jwt, {
      input: palette,
    });
    expect(bought.body.ok).toBe(true);
    const id = bought.body.activity.activity_id;
    const admin = (name: string, who: string, input: unknown) =>
      ext(`/modules/v3/moderation/dragon/admin/${name}`, who, { input });
    // A viewer (even the buyer): refused before the Core, for reads and actions alike.
    for (const name of ['historique', 'delais', 'annuler', 'reset_delai'])
      expect(
        (await admin(name, jwt, { activity_id: id, reason: 'x' })).status,
      ).toBe(403);
    const mod = viewer('9002', 'moderator');
    const hist = (await admin('historique', mod, { limit: 10 })).body;
    expect(hist.result.items[0]).toMatchObject({
      id,
      origin: 'extension',
      status: 'queued',
      cancelable: true,
    });
    expect((await admin('delais', mod, null)).body.result.mode).toBe('global');
    // The streamer's configuration (palettes, preview kit) is Studio's: refused from the extension, even to him.
    expect((await admin('palettes', mod, null)).status).toBe(403);
    expect(
      (await admin('palettes', viewer('77', 'broadcaster'), null)).status,
    ).toBe(403);
    // Unknown module or action: nothing reached.
    expect(
      (await ext('/modules/v3/moderation/objectif_soiree/admin/x', mod, {}))
        .status,
    ).toBe(404);
    // Cancel: the Jetons back once, a second cancel refused.
    expect((await admin('annuler', mod, { activity_id: id })).body.error).toBe(
      'reason_required',
    );
    expect(
      (await admin('annuler', mod, { activity_id: id, reason: 'doublon' }))
        .body,
    ).toMatchObject({ ok: true, result: { status: 'refunded' } });
    expect(
      (await admin('annuler', mod, { activity_id: id, reason: 'encore' })).body
        .error,
    ).toBe('not_pending');
    expect((await ext('/session', jwt)).body.wallet.available).toBe(before);
    // A moderator never replays nor resets their own personalisation.
    const own = await ext('/modules/v3/dragon/appliquer', mod, {
      input: palette,
    });
    expect(
      (
        await admin('rejouer', mod, {
          activity_id: own.body.activity.activity_id,
          reason: 'moi',
        })
      ).body.error,
    ).toBe('self_moderation');
    expect(
      (await admin('reset_delai', mod, { viewer_id: '9002', reason: 'moi' }))
        .body.error,
    ).toBe('self_moderation');
  });

  it('the cockpit never buys for a viewer; a purchase at a price the viewer did not confirm is refused before any debit', async () => {
    const { ext, studio } = await fixture();
    await studio(`/v1/studio/cockpit/module-settings/${CHANNEL}`, {
      key: 'coffre_mystere.enabled',
      value: 1,
    });
    // P0 (review 05/11): the body names the viewer — through the cockpit a Studio installation could spend anyone's Jetons.
    const forged = await studio(
      `/v1/studio/cockpit/modules/${CHANNEL}/coffre_mystere/viewer/ouvrir`,
      {
        viewer: { id: '4246', display_name: 'Victime' },
        idempotency_key: randomUUID(),
      },
    );
    expect(forged.status).toBe(404);
    const jwt = viewer('4246');
    const before = (await ext('/session', jwt)).body.wallet.available;
    await studio(`/v1/studio/cockpit/module-settings/${CHANNEL}`, {
      key: 'coffre_mystere.prix',
      value: 500,
    });
    const stale = await ext(
      '/modules/v3/coffre_mystere/ouvrir',
      jwt,
      { expected_price: 100 },
      randomUUID(),
    );
    expect(stale.body).toMatchObject({
      ok: false,
      error: 'price_changed',
      price: 500,
    });
    expect((await ext('/session', jwt)).body.wallet.available).toBe(before);
    const ok = await ext(
      '/modules/v3/coffre_mystere/ouvrir',
      jwt,
      { expected_price: 500 },
      randomUUID(),
    );
    expect(ok.body).toMatchObject({ ok: true, activity: { amount: 500 } });
  });

  it('Jeu des mots (ROADMAP § 3.3 A): the viewer reads the shuffles, never the answer of an active word', async () => {
    const { core, ext } = await fixture();
    const jwt = viewer('4245');
    // Off live: the game's « nothing in play », for an anonymous viewer too.
    const off = (await ext('/modules/v3/word_game/state', token({}))).body;
    expect(off).toMatchObject({
      ok: true,
      id: 'word_game',
      enabled: true,
      state: { live: false, to_find: [], found: [] },
    });
    const session = randomUUID();
    await core.db.query(
      `insert into lab_stream_sessions (session_id, channel_id, started_at, source, started_by)
       values ($1, $2, $3, 'simulated', 'test')`,
      [session, CHANNEL, core.clock.now()],
    );
    await core.db.query(
      `insert into word_game_words (occurrence_id, channel_id, session_id, word, shuffled, golden, source, status, created_at)
       values ($1, $2, $3, 'pangolin', 'nilognap', true, 'cycle', 'active', $4)`,
      [`jdm-${randomUUID()}`, CHANNEL, session, core.clock.now()],
    );
    const on = await ext('/modules/v3/word_game/state', jwt);
    expect(on.status).toBe(200);
    expect(on.body.state).toMatchObject({
      live: true,
      to_find: [{ shuffled: 'nilognap', golden: true }],
      found: [],
    });
    expect(JSON.stringify(on.body).toLowerCase()).not.toContain('pangolin');
    // Realtime: the version by long-poll (a bare version, at once when it differs), the same as the state's.
    const ch = await ext(
      '/modules/v3/word_game/changes?after=old&wait_ms=20000',
      jwt,
    );
    expect(ch.status).toBe(200);
    expect(ch.body).toEqual({ ok: true, version: on.body.state.version });
    const bad = await ext('/modules/v3/word_game/changes?after=%3Cx%3E', jwt);
    expect(bad.status).toBe(400);
    // A module without realtime says so.
    expect((await ext('/modules/v3/dragon/changes', jwt)).status).toBe(404);
  });
});

describe('Music Hub in Production (MUSIC_HUB_EXTENSION, release 10/11)', () => {
  const tester = viewer('4242');
  const other = viewer('5555');
  const broadcaster = viewer(CHANNEL, 'broadcaster');

  it('off (default): closed to everyone, the broadcaster included — no music in the session, no /music route', async () => {
    const { ext } = await fixture();
    for (const jwt of [tester, broadcaster]) {
      expect((await ext('/session', jwt)).body.music ?? null).toBeNull();
      expect((await ext('/music/state', jwt)).status).toBe(404);
    }
  });

  it('testers: the broadcaster and the listed ids only; an unshared identity never', async () => {
    const { ext, core } = await fixture(undefined, {
      MUSIC_HUB_EXTENSION: 'testers:4242',
    });
    // Studio's « Demandes depuis l'extension » (the immediate switch) still OFF: present but not offered.
    for (const jwt of [tester, broadcaster]) {
      expect((await ext('/session', jwt)).body.music).toEqual({
        offered: false,
      });
      expect((await ext('/music/state', jwt)).status).toBe(200);
    }
    for (const jwt of [other, token({})]) {
      expect((await ext('/session', jwt)).body.music ?? null).toBeNull();
      expect((await ext('/music/state', jwt)).status).toBe(404);
    }
    // Studio turns the extension's requests ON: offered to the tester, still nothing for the others.
    await core.spotify.saveSettings(
      CHANNEL,
      { extension_enabled: true },
      'test',
    );
    expect((await ext('/session', tester)).body.music).toMatchObject({
      offered: true,
    });
    expect((await ext('/session', other)).body.music ?? null).toBeNull();
    // And OFF again (the immediate kill switch): hidden at once.
    await core.spotify.saveSettings(
      CHANNEL,
      { extension_enabled: false },
      'test',
    );
    expect((await ext('/session', tester)).body.music).toEqual({
      offered: false,
    });
  });

  it('on: every identified viewer', async () => {
    const { ext } = await fixture(undefined, { MUSIC_HUB_EXTENSION: 'on' });
    expect((await ext('/music/state', other)).status).toBe(200);
  });
});

describe('Chaos V2 in Production (CHAOS_EXTENSION + chaos.enabled, lot 2)', () => {
  const tester = viewer('4242');
  const other = viewer('5555');
  const ready = (core: Awaited<ReturnType<typeof fixture>>['core']) =>
    core.chaos.heartbeat(CHANNEL, {
      studio_instance_id: 'studio-x',
      engine_ready: true,
      safety_max_ms: 30_000,
      safe_mode: false,
      effects: { color: { enabled: true } },
      inflight: [],
    });

  it('off (default): the Hub has no Interactions, the state says closed, nothing can be bought', async () => {
    const { ext, core } = await fixture();
    await core.moduleSettings.set(CHANNEL, 'chaos.enabled', 1, 'test');
    expect((await ext('/session', tester)).body.chaos).toEqual({
      enabled: false,
      cap_s: null,
    });
    expect((await ext('/chaos/state', tester)).body).toEqual({
      ok: true,
      enabled: false,
    });
    expect(
      (
        await ext('/chaos/buy', tester, {
          effect: 'color',
          choice: {},
          expected_price: 8000,
        })
      ).status,
    ).toBe(404);
  });

  it('testers + chaos.enabled: the tester buys through the JWT door (identity and Idempotency-Key required), the Core prices', async () => {
    const { ext, core } = await fixture(undefined, {
      CHAOS_EXTENSION: 'testers:4242',
    });
    // Studio's switch still at 0: the tester sees the module closed.
    expect((await ext('/session', tester)).body.chaos).toMatchObject({
      enabled: false,
    });
    await core.moduleSettings.set(CHANNEL, 'chaos.enabled', 1, 'test');
    await ready(core);
    expect((await ext('/session', tester)).body.chaos).toEqual({
      enabled: true,
      cap_s: 30,
    });
    expect((await ext('/session', other)).body.chaos).toEqual({
      enabled: false,
      cap_s: null,
    });
    expect((await ext('/chaos/state', other)).body.enabled).toBe(false);
    const q = await ext('/chaos/quote', tester, {
      effect: 'color',
      choice: { style: 'sepia' },
    });
    expect(q.status).toBe(200);
    await editWallet(
      core.db,
      core.clock.now(),
      CHANNEL,
      '4242',
      'set',
      { tokens: 100_000 },
      'test',
    );
    const body = {
      effect: 'color',
      choice: { style: 'sepia' },
      expected_price: q.body.price,
      viewer: { id: '1', display_name: 'spoof' },
    };
    // An unshared identity is never a tester: the door stays closed to it.
    expect(
      (await ext('/chaos/buy', token({ role: 'viewer' }), body)).status,
    ).toBe(404);
    // A stale price is refused before anything is debited.
    const changed = await ext(
      '/chaos/buy',
      tester,
      { ...body, expected_price: 1 },
      randomUUID(),
    );
    expect([changed.status, changed.body.code]).toEqual([409, 'price_changed']);
    const key = randomUUID();
    const a = await ext('/chaos/buy', tester, body, key);
    expect(a.status).toBe(200);
    expect(a.body.request).toMatchObject({
      effect: 'color',
      price: q.body.price,
      mine: true,
    });
    const again = await ext('/chaos/buy', tester, body, key);
    expect(again.body).toMatchObject({
      duplicate: true,
      request: { id: a.body.request.id },
    });
    const state = await ext('/chaos/state', tester);
    expect(state.body.mine[0]).toMatchObject({ id: a.body.request.id });
  });

  it('« Autoriser les achats Chaos »: the paired Studio reads who may buy and turns chaos.enabled on / off through the module settings; testers only; never CHAOS_EXTENSION; no one else', async () => {
    const { ext, send, studio, core } = await fixture(undefined, {
      CHAOS_EXTENSION: 'testers:4242',
    });
    await ready(core);
    const access = `/v1/studio/cockpit/chaos/${CHANNEL}/access`;
    const settings = `/v1/studio/cockpit/module-settings/${CHANNEL}`;
    // Off by default: the switch reads 0, purchases closed, testers only at the Core (a count, never the ids).
    const before = await studio(access);
    expect(before.status).toBe(200);
    expect(before.body).toEqual({
      setting: 0,
      open: false,
      audience: 'testers',
      testers: 1,
    });
    expect(JSON.stringify(before.body)).not.toContain('4242');
    expect((await ext('/session', tester)).body.chaos).toMatchObject({
      enabled: false,
    });
    // On, through the existing module-settings door of the paired installation.
    expect(
      (await studio(settings, { key: 'chaos.enabled', value: 1 })).status,
    ).toBe(200);
    expect((await studio(access)).body).toMatchObject({
      setting: 1,
      open: true,
      audience: 'testers',
    });
    expect((await ext('/session', tester)).body.chaos).toMatchObject({
      enabled: true,
    });
    expect((await ext('/session', other)).body.chaos).toEqual({
      enabled: false,
      cap_s: null,
    });
    // Off again at once: nothing can be bought.
    expect(
      (await studio(settings, { key: 'chaos.enabled', value: 0 })).status,
    ).toBe(200);
    expect((await studio(access)).body).toMatchObject({
      setting: 0,
      open: false,
    });
    expect((await ext('/session', tester)).body.chaos).toMatchObject({
      enabled: false,
    });
    // Read only, own channel, paired installation only; the viewer door never sees it.
    expect((await studio(access, {})).status).toBe(404);
    expect(
      (await studio('/v1/studio/cockpit/chaos/900100/access')).status,
    ).toBe(403);
    const headers = {
      authorization: 'Bearer studio-test-secret',
      [STUDIO_PROTOCOL_HEADER]: '1',
    };
    expect((await send(access, { headers })).status).toBe(401);
    expect(
      (
        await send(settings, {
          headers,
          body: { key: 'chaos.enabled', value: 1 },
        })
      ).status,
    ).toBe(401);
    expect((await ext('/chaos/access', tester)).status).toBe(404);
    // Out of bounds refused (0 / 1 only).
    expect(
      (await studio(settings, { key: 'chaos.enabled', value: 2 })).body,
    ).toMatchObject({ error: 'out_of_bounds' });
  });

  it('« Autoriser les achats Chaos » with CHAOS_EXTENSION off: the switch can be on, the Core keeps purchases closed and says so', async () => {
    const { studio, core } = await fixture();
    await ready(core);
    await studio(`/v1/studio/cockpit/module-settings/${CHANNEL}`, {
      key: 'chaos.enabled',
      value: 1,
    });
    expect(
      (await studio(`/v1/studio/cockpit/chaos/${CHANNEL}/access`)).body,
    ).toEqual({ setting: 1, open: false, audience: 'off', testers: 0 });
  });

  it('Tarifs: the paired Studio reads and sets a range through its cockpit (its channel only), the extension follows; no one else reaches it', async () => {
    const { ext, send, studio, core } = await fixture(undefined, {
      CHAOS_EXTENSION: 'testers:4242',
    });
    await core.moduleSettings.set(CHANNEL, 'chaos.enabled', 1, 'test');
    await ready(core);
    const path = `/v1/studio/cockpit/chaos/${CHANNEL}/prices`;
    const read = await studio(path);
    expect(read.status).toBe(200);
    expect(read.body.effects).toHaveLength(13);
    const old = await ext('/chaos/quote', tester, {
      effect: 'color',
      choice: { style: 'sepia' },
    });
    const set = await studio(path, {
      effect: 'color',
      min: 10_000,
      max: 30_000,
    });
    expect(set.status).toBe(200);
    expect(
      set.body.effects.find((e: { id: string }) => e.id === 'color'),
    ).toMatchObject({ min: 10_000, max: 30_000, custom: true });
    expect(
      (await studio(path, { effect: 'color', min: 30_000, max: 10_000 })).body,
    ).toMatchObject({ code: 'min_above_max' });
    expect((await studio(path, { effect: 'color', min: 'x' })).status).toBe(
      400,
    );
    // The extension: the new range in the state, quoted by the Core; the old quote is refused, nothing debited.
    expect((await ext('/chaos/state', tester)).body.prices.color).toEqual([
      10_000, 30_000,
    ]);
    const q = await ext('/chaos/quote', tester, {
      effect: 'color',
      choice: { style: 'sepia' },
    });
    expect(q.body.price).toBeGreaterThan(old.body.price);
    await editWallet(
      core.db,
      core.clock.now(),
      CHANNEL,
      '4242',
      'set',
      { tokens: 100_000 },
      'test',
    );
    const stale = await ext('/chaos/buy', tester, {
      effect: 'color',
      choice: { style: 'sepia' },
      expected_price: old.body.price,
    });
    expect([stale.status, stale.body.code, stale.body.price]).toEqual([
      409,
      'price_changed',
      q.body.price,
    ]);
    // Nobody else: another channel, the other chaos routes, the Studio secret alone, no credential, the viewer door,
    // the Lab route on the public server.
    expect(
      (await studio('/v1/studio/cockpit/chaos/900100/prices')).status,
    ).toBe(403);
    for (const tail of ['state', 'quote', 'summary', 'moderation'])
      expect(
        (await studio(`/v1/studio/cockpit/chaos/${CHANNEL}/${tail}`)).status,
        tail,
      ).toBe(404);
    expect(
      (
        await studio(`/v1/studio/cockpit/chaos/${CHANNEL}/heartbeat`, {
          studio_instance_id: 'x',
        })
      ).status,
    ).toBe(404);
    const headers = {
      authorization: 'Bearer studio-test-secret',
      [STUDIO_PROTOCOL_HEADER]: '1',
    };
    expect((await send(path, { headers })).status).toBe(401);
    expect(
      (await send(path, { headers, body: { effect: 'color', reset: true } }))
        .status,
    ).toBe(401);
    expect(
      (await send(path, { headers: { [STUDIO_PROTOCOL_HEADER]: '1' } })).status,
    ).toBe(401);
    expect((await send(path)).status).toBe(426);
    expect((await ext('/chaos/prices', tester)).status).toBe(404);
    expect(
      (
        await ext('/chaos/prices', tester, {
          effect: 'color',
          min: 50,
          max: 50,
        })
      ).status,
    ).toBe(404);
    expect(
      (await send(`/v1/lab/chaos/${CHANNEL}/prices`, { headers })).status,
    ).toBe(404);
    expect(
      (await studio(path)).body.effects.find(
        (e: { id: string }) => e.id === 'color',
      ),
    ).toMatchObject({ min: 10_000, max: 30_000 });
  });

  it('on: an anonymous viewer reads but cannot buy; a purchase needs its Idempotency-Key', async () => {
    const { ext, send, core } = await fixture(undefined, {
      CHAOS_EXTENSION: 'on',
    });
    await core.moduleSettings.set(CHANNEL, 'chaos.enabled', 1, 'test');
    const anonymous = token({ role: 'viewer' });
    expect((await ext('/chaos/state', anonymous)).body.enabled).toBe(true);
    const body = { effect: 'color', choice: {}, expected_price: 8000 };
    expect((await ext('/chaos/buy', anonymous, body)).body).toMatchObject({
      code: 'identity_required',
    });
    const noKey = await send('/v1/ext/chaos/buy', {
      body,
      headers: {
        authorization: `Bearer ${tester}`,
        origin: 'https://abcdef123.ext-twitch.tv',
      },
    });
    expect(noKey.body).toMatchObject({ code: 'idempotency_key_required' });
  });

  it('public opening (CHAOS_EXTENSION=on): any viewer with a shared identity buys once Studio allows it; switch off: nobody buys, the Hub hides Interactions', async () => {
    const { ext, core } = await fixture(undefined, {
      CHAOS_EXTENSION: 'on',
    });
    await ready(core);
    // « other » is in no tester list: in public mode only Studio's switch and the Core's usual rules decide.
    await editWallet(
      core.db,
      core.clock.now(),
      CHANNEL,
      '5555',
      'set',
      { tokens: 100_000 },
      'test',
    );
    const quote = async () =>
      (
        await ext('/chaos/quote', other, {
          effect: 'color',
          choice: { style: 'sepia' },
        })
      ).body;
    const buy = async (price: number) =>
      ext(
        '/chaos/buy',
        other,
        { effect: 'color', choice: { style: 'sepia' }, expected_price: price },
        randomUUID(),
      );
    // Switch off (the default): the Hub offers nothing and the Core refuses, before any debit.
    expect((await ext('/session', other)).body.chaos).toMatchObject({
      enabled: false,
    });
    const closed = await buy(8000);
    expect([closed.status, closed.body.code]).toEqual([409, 'disabled']);
    expect(closed.body.request).toBeUndefined();
    // Studio's « Autoriser les achats Chaos »: the same viewer, no tester, buys with its own Jetons.
    await core.moduleSettings.set(CHANNEL, 'chaos.enabled', 1, 'test');
    expect((await ext('/session', other)).body.chaos).toEqual({
      enabled: true,
      cap_s: 30,
    });
    const q = await quote();
    const bought = await buy(q.price);
    expect(bought.status).toBe(200);
    expect(bought.body.request).toMatchObject({
      effect: 'color',
      price: q.price,
      mine: true,
    });
    // Switch off again: closed for everyone at once, the session says so.
    await core.moduleSettings.set(CHANNEL, 'chaos.enabled', 0, 'test');
    expect((await ext('/session', other)).body.chaos).toMatchObject({
      enabled: false,
    });
    const again = await buy(q.price);
    expect([again.status, again.body.code]).toEqual([409, 'disabled']);
    expect(again.body.request).toBeUndefined();
  });

  it('the paired Studio plays through /v1/studio/chaos/* with its own installation only', async () => {
    const { studio, core, installation } = await fixture();
    await core.moduleSettings.set(CHANNEL, 'chaos.enabled', 1, 'test');
    const hb = {
      studio_instance_id: installation,
      engine_ready: true,
      safety_max_ms: 30_000,
      safe_mode: false,
      effects: { color: { enabled: true } },
      inflight: [],
    };
    expect((await studio('/v1/studio/chaos/heartbeat', hb)).body).toEqual({
      ok: true,
      stop: [],
      enabled: true,
    });
    expect(
      (
        await studio('/v1/studio/chaos/heartbeat', {
          ...hb,
          studio_instance_id: 'other',
        })
      ).status,
    ).toBe(403);
    expect(
      (await studio('/v1/studio/chaos/heartbeat', { ...hb, channel_id: '1' }))
        .status,
    ).toBe(409);
    await editWallet(
      core.db,
      core.clock.now(),
      CHANNEL,
      '4242',
      'set',
      { tokens: 100_000 },
      'test',
    );
    const price = (
      await core.chaos.quote(CHANNEL, null, { effect: 'color', choice: {} })
    ).price;
    const bought = await core.chaos.buy(CHANNEL, {
      viewer: { id: '4242', display_name: 'V' },
      idempotency_key: randomUUID(),
      effect: 'color',
      choice: {},
      expected_price: price,
    });
    const claim = await studio('/v1/studio/chaos/claim', {
      studio_instance_id: installation,
      startable: ['color'],
    });
    expect(claim.body.item).toMatchObject({
      id: bought.request.id,
      engine_request: { effect: 'color' },
    });
    const ack = await studio(
      `/v1/studio/chaos/requests/${bought.request.id}/ack`,
      {
        studio_instance_id: installation,
        attempt_id: claim.body.item.attempt_id,
        event: 'failed',
        code: 'no_frame',
      },
    );
    expect(ack.body).toMatchObject({
      status: 'failed',
      refund_status: 'refunded',
    });
    expect(
      (
        await studio('/v1/studio/chaos/stop-all', {
          studio_instance_id: installation,
        })
      ).body,
    ).toMatchObject({ ok: true });
    // The viewer's purchase never goes through the cockpit (it belongs to the JWT door).
    expect(
      (await studio(`/v1/studio/cockpit/chaos/${CHANNEL}/state`)).status,
    ).toBe(404);
  });
});
