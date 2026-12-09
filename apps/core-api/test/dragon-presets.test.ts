import { describe, expect, it } from 'vitest';
import { editWallet } from '../src/lab-moderation/store.js';
import {
  PRESETS_MAX,
  PRESET_WRITES_PER_MIN,
  cleanPresetName,
} from '../src/modules/dragon-presets.js';
import { setup } from './helpers.js';

// Dragon « Mes presets »: free, outside the cooldown and the live, one viewer's own (the host's viewer, never the
// input), validated, capped, rate limited, idempotent.

const CH = '900351';
const A = { id: '900352', display_name: 'Viewer A' };
const B = { id: '900353', display_name: 'Viewer B' };
const PALETTE = {
  color1: '#112233',
  color2: '#445566',
  line: '#ffffff',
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
  await editWallet(
    core.db,
    core.clock.now(),
    CH,
    A.id,
    'set',
    { tokens: 1_000 },
    'test',
  );
  await core.moduleSettings.set(CH, 'dragon.enabled', 1, 'test');
  let n = 0;
  const act = (v: typeof A, name: string, input: unknown, key?: string) =>
    core.modules.viewer(CH, 'dragon', name, {
      viewer: v,
      idempotency_key: key ?? `preset-key-${(n += 1)}`,
      input,
    });
  const presets = async (v: typeof A | null) =>
    (
      (await core.modules.viewerState(CH, 'dragon', v)).state as {
        presets: unknown[] | null;
      }
    ).presets;
  const tokens = async () =>
    Number(
      (
        await core.db.query<{ tokens: number }>(
          'select tokens from lab_wallets where channel_id = $1 and viewer_id = $2',
          [CH, A.id],
        )
      )[0]!.tokens,
    );
  return { core, act, presets, tokens };
}

describe('dragon presets', () => {
  it('names: trimmed, no control characters, 1–24 characters', () => {
    expect(cleanPresetName('  Glace ')).toBe('Glace');
    expect(cleanPresetName('a\u0007b')).toBe('ab');
    expect(cleanPresetName('   ')).toBeNull();
    expect(cleanPresetName('x'.repeat(25))).toBeNull();
    expect(cleanPresetName(3)).toBeNull();
  });

  it('save, update, rename and delete: free, off live and during the cooldown, one viewer only', async () => {
    const { act, presets, tokens } = await lab();
    // The cooldown is running (a purchase while live is not needed: presets are free and not live-only).
    expect(await presets(A)).toEqual([]);
    expect(await presets(null)).toBeNull(); // no shared identity: no presets
    await act(A, 'preset_enregistrer', {
      id: 'preset-1',
      name: 'Glace',
      palette: PALETTE,
    });
    await act(A, 'preset_enregistrer', {
      id: 'preset-2',
      name: 'Feu',
      palette: { ...PALETTE, color1: '#ff0000' },
    });
    // Update (same id): name and colours replaced in place, never duplicated.
    await act(A, 'preset_enregistrer', {
      id: 'preset-1',
      name: 'Glace bleue',
      palette: { ...PALETTE, color2: '#0000ff' },
    });
    expect(await presets(A)).toEqual([
      {
        id: 'preset-1',
        name: 'Glace bleue',
        palette: { ...PALETTE, color2: '#0000ff' },
      },
      {
        id: 'preset-2',
        name: 'Feu',
        palette: { ...PALETTE, color1: '#ff0000' },
      },
    ]);
    // B sees none of A's, and B deleting A's id touches only B's own list.
    expect(await presets(B)).toEqual([]);
    await act(B, 'preset_supprimer', { id: 'preset-1' });
    expect(await presets(A)).toHaveLength(2);
    // An input naming another viewer is ignored: the record is the caller's.
    await act(B, 'preset_enregistrer', {
      id: 'preset-b',
      name: 'B',
      palette: PALETTE,
      viewer_id: A.id,
    });
    expect(await presets(A)).toHaveLength(2);
    expect(await presets(B)).toHaveLength(1);
    await act(A, 'preset_supprimer', { id: 'preset-2' });
    expect((await presets(A))!.map((p) => (p as { id: string }).id)).toEqual([
      'preset-1',
    ]);
    expect(await tokens()).toBe(1_000); // never paid
  });

  it('validates, replays a resent intent, caps the list and limits the rate', async () => {
    const { act, presets } = await lab();
    for (const bad of [
      { id: 'p', name: 'x', palette: PALETTE },
      { id: 'preset-x', name: '', palette: PALETTE },
      { id: 'preset-x', name: 'x', palette: { ...PALETTE, line: 'red' } },
      { id: 'preset-x', name: 'x', palette: { ...PALETTE, mode: 'rainbow' } },
    ])
      expect(await code(act(A, 'preset_enregistrer', bad))).toBe(
        'invalid_preset',
      );
    const input = { id: 'preset-r', name: 'R', palette: PALETTE };
    await act(A, 'preset_enregistrer', input, 'preset-same-key');
    await act(A, 'preset_enregistrer', input, 'preset-same-key');
    expect(await presets(A)).toHaveLength(1);
    let refused = '';
    for (let i = 0; i < PRESET_WRITES_PER_MIN + 1 && !refused; i += 1) {
      const c = await code(
        act(A, 'preset_enregistrer', {
          id: `preset-${i}-x`,
          name: `P${i}`,
          palette: PALETTE,
        }),
      );
      if (c !== 'ok') refused = c;
    }
    expect(refused).toBe('rate_limited');
  });

  it('at most 60 presets per viewer', async () => {
    const { core, act } = await lab();
    const items = Array.from({ length: PRESETS_MAX }, (_, i) => ({
      id: `preset-${i}-full`,
      name: `P${i}`,
      palette: PALETTE,
    }));
    await core.db.query(
      `insert into module_state (channel_id, module_id, key, value, updated_at) values ($1, 'dragon', $2, $3, now())`,
      [CH, `presets_${A.id}`, JSON.stringify({ items })],
    );
    expect(
      await code(
        act(A, 'preset_enregistrer', {
          id: 'preset-61',
          name: 'Un de trop',
          palette: PALETTE,
        }),
      ),
    ).toBe('presets_full');
    // Updating an existing one still works at the cap.
    expect(
      await code(
        act(A, 'preset_enregistrer', { ...items[0], name: 'Renommé' }),
      ),
    ).toBe('ok');
  });
});
