import { describe, expect, it } from 'vitest';
import { editWallet } from '../src/lab-moderation/store.js';
import {
  DRAGON_APPLY_MS,
  cleanDragonPalette,
  dragon,
} from '../src/modules/dragon.js';
import { setup } from './helpers.js';

// Dragon — the viewers' colours on the module host: one cooldown for the whole channel, a refused request never
// debited, one accepted of two simultaneous ones, the claim Studio takes, the refund of a request never applied.

const CH = '900341';
const A = { id: '900342', display_name: 'Viewer A' };
const B = { id: '900343', display_name: 'Viewer B' };
const PALETTE = {
  color1: '#112233',
  color2: '#445566',
  line: '#FFEEDD',
  mode: 'gradient',
  frame1: '#00ff00',
  frame2: '#0000ff',
  frameMode: 'solid',
};
const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { code?: string; message: string }) => e.code ?? e.message,
  );

async function lab() {
  const core = await setup();
  for (const v of [A, B])
    await editWallet(
      core.db,
      core.clock.now(),
      CH,
      v.id,
      'set',
      { tokens: 1_000 },
      'test',
    );
  await core.moduleSettings.set(CH, 'dragon.enabled', 1, 'test');
  const tokens = async (v: typeof A) =>
    Number(
      (
        await core.db.query<{ tokens: number }>(
          'select tokens from lab_wallets where channel_id = $1 and viewer_id = $2',
          [CH, v.id],
        )
      )[0]!.tokens,
    );
  const apply = (v: typeof A, key: string, input: unknown = PALETTE) =>
    core.modules.viewer(CH, 'dragon', 'appliquer', {
      viewer: v,
      idempotency_key: key,
      input,
    });
  return { core, tokens, apply };
}

describe('dragon module', () => {
  it('validates a whole combination', () => {
    expect(cleanDragonPalette(PALETTE)).toMatchObject({
      line: '#ffeedd',
      frameMode: 'solid',
    });
    expect(cleanDragonPalette({ ...PALETTE, color2: 'red' })).toBeNull();
    expect(cleanDragonPalette({ ...PALETTE, mode: 'rainbow' })).toBeNull();
    expect(cleanDragonPalette(null)).toBeNull();
  });

  it('closed by default; 500 Jetons; an invalid combination or the cooldown refuses without debit', async () => {
    const { core, tokens, apply } = await lab();
    await core.moduleSettings.set(CH, 'dragon.enabled', 0, 'test');
    expect(await code(apply(A, 'dragon-key-a0'))).toBe('module_disabled');
    await core.moduleSettings.set(CH, 'dragon.enabled', 1, 'test');
    expect(
      await code(apply(A, 'dragon-key-a1', { ...PALETTE, line: 'x' })),
    ).toBe('invalid_palette');
    expect(await tokens(A)).toBe(1_000);

    await apply(A, 'dragon-key-a2');
    expect(await tokens(A)).toBe(500);
    // The same request again (a retry) is the same purchase; another one meets the shared cooldown, for everyone.
    await apply(A, 'dragon-key-a2');
    expect(await tokens(A)).toBe(500);
    expect(await code(apply(A, 'dragon-key-a3'))).toBe('global_cooldown');
    expect(await code(apply(B, 'dragon-key-b4'))).toBe('global_cooldown');
    expect(await tokens(B)).toBe(1_000);
    const state = (await core.modules.viewerState(CH, 'dragon', B)) as {
      state: { retry_after_ms: number; cooldown_s: number };
    };
    expect(state.state.cooldown_s).toBe(300);
    expect(state.state.retry_after_ms).toBeGreaterThan(299_000);

    // Studio takes the request with its colours, applies it and reports.
    const { items } = await core.modules.claim(CH, 'dragon', 'studio', 1);
    expect(items[0]!.result).toEqual({
      palette: cleanDragonPalette(PALETTE),
      by: 'Viewer A',
    });
    await core.modules.report(CH, 'dragon', {
      activity_id: items[0]!.activity_id,
      status: 'done',
      player: 'studio',
    });

    // After the cooldown the next viewer may buy.
    core.clock.advance(300_000);
    await apply(B, 'dragon-key-b5');
    expect(await tokens(B)).toBe(500);
  });

  it('preview kit: sent in parts by Studio, read back whole by the extension once complete', async () => {
    const { core } = await lab();
    const studio = {
      id: 'studio',
      role: 'broadcaster',
      via: 'studio',
    } as const;
    const send = (input: unknown) =>
      core.modules.admin(CH, 'dragon', 'kit', { actor: studio, input });
    expect(await code(core.modules.asset(CH, 'dragon', 'kit'))).toBe(
      'asset_not_found',
    );
    expect(
      await code(send({ version: 'abc', index: 0, total: 1, data: 'AAAA' })),
    ).toBe('invalid_kit');
    await send({ version: 'abcdef0123', index: 0, total: 2, data: 'AAAA' });
    expect(await code(core.modules.asset(CH, 'dragon', 'kit'))).toBe(
      'asset_not_found',
    );
    await send({ version: 'abcdef0123', index: 1, total: 2, data: 'BBBB' });
    expect(await core.modules.asset(CH, 'dragon', 'kit')).toEqual({
      version: 'abcdef0123',
      parts: ['AAAA', 'BBBB'],
    });
    const state = (await core.modules.viewerState(CH, 'dragon', null)) as {
      state: { kit_version: string };
    };
    expect(state.state.kit_version).toBe('abcdef0123');
  });

  it('two simultaneous requests: exactly one accepted, the other keeps its Jetons', async () => {
    const { tokens, apply } = await lab();
    const out = await Promise.all([
      code(apply(A, 'dragon-key-a1')),
      code(apply(B, 'dragon-key-b1')),
    ]);
    expect(out.sort()).toEqual(['global_cooldown', 'ok']);
    expect((await tokens(A)) + (await tokens(B))).toBe(1_500);
  });

  it('a request Studio never applied is refunded once', async () => {
    const { core, tokens, apply } = await lab();
    await apply(A, 'dragon-key-a1');
    core.clock.advance(DRAGON_APPLY_MS + 1_000);
    await core.modules.expireQueued(dragon);
    expect(await tokens(A)).toBe(1_000);
  });
});
