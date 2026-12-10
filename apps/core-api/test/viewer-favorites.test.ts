import { randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { CoreConfig } from '../src/config.js';
import { createPublicFrontier } from '../src/ext/public-frontier.js';
import { signExtensionJwt } from '../src/ext/twitch-jwt.js';
import { FAVORITES_MAX, favoritesBody } from '../src/ext/viewer-favorites.js';
import { createApp } from '../src/http/server.js';
import { setup } from './helpers.js';

// Hub favourites (docs/extension/HUB_FAVORIS.md) through the real viewer frontier: the JWT's identity only, the list
// validated, written whole (same list twice = same row), never reachable on HTTP outside /v1/ext.

const CHANNEL = '83603689';
const SECRET = randomBytes(32);
const token = (claims: Record<string, unknown>) =>
  signExtensionJwt(
    {
      exp: Math.floor(Date.now() / 1000) + 600,
      opaque_user_id: `U${randomUUID().slice(0, 8)}`,
      channel_id: CHANNEL,
      role: 'viewer',
      ...claims,
    },
    SECRET,
  );
const viewer = (id: string) => token({ user_id: id });

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

async function fixture() {
  const core = await setup();
  core.clock.set(new Date());
  const frontier = createPublicFrontier(core, core.db, core.clock, {
    TWITCH_CHANNEL_ID: CHANNEL,
    TWITCH_CHANNEL_LOGIN: 'raptoru_',
    TWITCH_EXTENSION_SECRET: SECRET.toString('base64'),
    CORE_ENVIRONMENT: 'staging',
  } as CoreConfig)!;
  const server = createApp({
    ...core,
    botSecret: 'bot-test-secret',
    studioSecret: 'studio-test-secret',
    labRoutes: false,
    ...frontier.deps,
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  closers.push(() => new Promise((r) => server.close(() => r())));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const send = async (path: string, jwt: string | null, body?: unknown) => {
    const res = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://abcdef123.ext-twitch.tv',
        ...(jwt ? { authorization: `Bearer ${jwt}` } : {}),
        ...(body === undefined ? {} : { 'idempotency-key': randomUUID() }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely read JSON answers
    return { status: res.status, body: (await res.json()) as any };
  };
  const favs = (jwt: string, items?: unknown) =>
    send(
      '/v1/ext/viewer/favorites',
      jwt,
      items === undefined ? undefined : { items },
    );
  return { core, send, favs };
}

describe('Hub favourites (viewer frontier)', () => {
  it('never chosen: null; saved: read back in order; emptied: []', async () => {
    const { favs } = await fixture();
    const me = viewer('4242');
    expect((await favs(me)).body).toMatchObject({ ok: true, items: null });
    const list = ['soundboard', 'random_ban_ext.casino_blackjack', 'dragon'];
    const saved = await favs(me, list);
    expect(saved.status).toBe(200);
    expect(saved.body.items).toEqual(list);
    expect((await favs(me)).body.items).toEqual(list);
    expect((await favs(me, [])).body.items).toEqual([]);
    expect((await favs(me)).body.items).toEqual([]);
  });

  it('idempotent: the same list twice is one row with the same list; concurrent writes leave one whole list', async () => {
    const { core, favs } = await fixture();
    const me = viewer('4242');
    await favs(me, ['tts', 'music']);
    await favs(me, ['tts', 'music']);
    const rows = await core.db.query<{ items: string[] }>(
      'select items from ext_viewer_favorites',
    );
    expect(rows).toEqual([{ items: ['tts', 'music'] }]);
    const a = ['soundboard'];
    const b = ['interactions.chaos', 'word_game'];
    await Promise.all([favs(me, a), favs(me, b), favs(me, a), favs(me, b)]);
    const after = await core.db.query<{ items: string[] }>(
      'select items from ext_viewer_favorites',
    );
    expect(after).toHaveLength(1);
    expect([a, b]).toContainEqual(after[0]!.items);
  });

  it('own account only: no identity is refused; another viewer never sees or changes my list', async () => {
    const { favs, send } = await fixture();
    expect((await favs(token({}))).body).toMatchObject({
      ok: false,
      error: 'identity_required',
    });
    expect((await favs(token({}), ['tts'])).status).toBe(403);
    await favs(viewer('4242'), ['tts']);
    expect((await favs(viewer('5151'))).body.items).toBeNull();
    await favs(viewer('5151'), ['music']);
    expect((await favs(viewer('4242'))).body.items).toEqual(['tts']);
    // The in-process route is never served on HTTP, even with the Studio secret.
    const lab = await send(
      '/v1/lab/viewer-favorites/4242',
      'studio-test-secret',
    );
    expect(lab.status).toBe(404);
    // An id in the body is not an identity: the list is the only field.
    expect(
      (
        await send('/v1/ext/viewer/favorites', viewer('4242'), {
          items: ['tts'],
          viewer_id: '5151',
        })
      ).body.error,
    ).toBe('invalid_payload');
  });

  it('validated input: shape, size, duplicates; a refused list changes nothing', async () => {
    const { favs } = await fixture();
    const me = viewer('4242');
    await favs(me, ['tts']);
    const tooMany = Array.from(
      { length: FAVORITES_MAX + 1 },
      (_, i) => `m${i}`,
    );
    for (const bad of [
      tooMany,
      ['tts', 'tts'],
      ['Soundboard'],
      ['a.b.c'],
      ['x'.repeat(41)],
      ['<script>'],
      [42],
      'tts',
      null,
    ]) {
      const r = await favs(me, bad);
      expect(r.status, JSON.stringify(bad)).toBe(400);
      expect(r.body.error).toBe('invalid_payload');
    }
    expect((await favs(me)).body.items).toEqual(['tts']);
    expect(
      favoritesBody({ items: tooMany.slice(0, FAVORITES_MAX) }),
    ).not.toBeNull();
  });
});
