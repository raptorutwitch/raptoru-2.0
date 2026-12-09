import {
  DRAGON_PALETTES,
  DragonColorId,
  CpAction as CpActionSchema,
  cleanDragonPalettes,
  dragonColorPalette,
  resolveDragonPalette,
} from '@raptoru/schemas';
import { describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

// « Couleur Dragon » v2 (docs/DRAGON_OVERLAY.md § 11.4): ten official palettes kept by the Core (module_state
// `palettes`), edited in Studio; the reward resolves against the CURRENT names and sends the whole palette.

const CH = '900361';
const VIEWER = { id: '900362', login: 'kiwi', display_name: 'Kiwi' };
const studio = { id: 'studio', role: 'broadcaster', via: 'studio' } as const;
const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { code?: string; details?: { message?: string } }) =>
      e.details?.message ?? e.code,
  );
type Res = {
  result: { palettes: typeof DRAGON_PALETTES; defaults: unknown };
};

describe('Couleur Dragon v2 — the palettes', () => {
  it('ten palettes, each a whole combination; the old ids still parse and lead to a v2 palette', () => {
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
    // Not always a white line, not always the frame in the dragon's colours.
    expect(new Set(DRAGON_PALETTES.map((p) => p.line)).size).toBe(10);
    expect(DRAGON_PALETTES.some((p) => p.frameMode === 'solid')).toBe(true);
    for (const old of [
      'enfer',
      'spectre',
      'poison',
      'or',
      'sakura',
      'ocean',
      'turquoise',
      'glace',
      'bleu',
    ]) {
      expect(DragonColorId.safeParse(old).success, old).toBe(true);
      expect(dragonColorPalette(old).color1).toMatch(/^#[0-9a-f]{6}$/);
    }
    // An old redemption row (no `palette`) still parses; a new one carries the whole palette.
    expect(
      CpActionSchema.safeParse({
        type: 'interaction',
        interaction: 'dragon_color',
        dragon: 'enfer',
      }).success,
    ).toBe(true);
    expect(
      CpActionSchema.safeParse({
        type: 'interaction',
        interaction: 'dragon_color',
        dragon: 'pourpre',
        palette: dragonColorPalette('pourpre'),
      }).success,
    ).toBe(true);
    const r = (t: string, rnd?: () => number) =>
      resolveDragonPalette(t, undefined, rnd)?.id ?? null;
    expect(r('Émeraude')).toBe('emeraude');
    expect(r('EBENE')).toBe('ebene');
    expect(r('enfer')).toBe('pourpre');
    expect(r('Sakura')).toBe('rose');
    expect(r('or')).toBe('ocre');
    expect(r('Océan')).toBe('turquoise');
    expect(r('spectre')).toBe('aurore');
    expect(r('poison')).toBe('emeraude');
    expect(r('noir')).toBe('ebene');
    expect(r('bleu')).toBe('bleu');
    expect(r('aléatoire', () => 0)).toBe('emeraude');
    expect(r('random', () => 0.9999)).toBe('glace');
  });

  it('validation: names and other names unique, no simple colour, no « aléatoire », hex colours', () => {
    const base = () => DRAGON_PALETTES.map((p) => ({ ...p }));
    expect('palettes' in cleanDragonPalettes(base())).toBe(true);
    expect(cleanDragonPalettes(base().slice(1))).toHaveProperty('error');
    const dup = base();
    dup[1]!.aliases = ['Émeraude'];
    expect(cleanDragonPalettes(dup)).toHaveProperty('error');
    const simple = base();
    simple[0]!.label = 'Bleu';
    expect(cleanDragonPalettes(simple)).toHaveProperty('error');
    const rnd = base();
    rnd[0]!.aliases = ['au hasard'];
    expect(cleanDragonPalettes(rnd)).toHaveProperty('error');
    const hex = base();
    hex[0]!.line = 'white';
    expect(cleanDragonPalettes(hex)).toHaveProperty('error');
    const empty = base();
    empty[0]!.label = '  ';
    expect(cleanDragonPalettes(empty)).toHaveProperty('error');
  });

  it('Studio reads, edits and resets them; the reward resolves against the CURRENT names and sends the whole palette', async () => {
    const core = await setup();
    const admin = (input: unknown) =>
      core.modules.admin(CH, 'dragon', 'palettes', {
        actor: studio,
        input,
      }) as Promise<Res>;
    const read = await admin(null);
    expect(read.result.palettes.map((p) => p.name)).toEqual(
      DRAGON_PALETTES.map((p) => p.name),
    );
    // Invalid: refused with a French reason, nothing saved.
    const bad = read.result.palettes.map((p) => ({ ...p }));
    bad[0]!.label = 'Rouge';
    expect(await code(admin({ palettes: bad }))).toMatch(/réservé/);
    // Émeraude renamed « Jade » with the alias « menthe », its colours changed.
    const edited = read.result.palettes.map((p) => ({ ...p }));
    edited[0] = {
      ...edited[0]!,
      label: 'Jade',
      aliases: ['menthe'],
      color1: '#00a86b',
      line: '#123456',
    };
    const saved = await admin({ palettes: edited });
    expect(saved.result.palettes[0]).toMatchObject({
      name: 'emeraude',
      label: 'Jade',
      color1: '#00a86b',
    });

    const cp = core.channelPoints;
    await cp.claim(CH, 'studio-test');
    await core.moduleSettings.set(CH, 'dragon.enabled', 1, 'test');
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
    await cp.saveRule(CH, 'reward-dragon', {
      enabled: true,
      actions: [{ type: 'interaction', interaction: 'dragon_color' }],
    });
    await cp.setEnabled(CH, true, 'test');
    let n = 0;
    const redeem = async (text: string) =>
      (
        await cp.receive({
          channel_id: CH,
          source: 'twitch' as const,
          redemption_id: `00000000-0000-4000-8000-0000000001${String(++n).padStart(2, '0')}`,
          reward: { id: 'reward-dragon', title: 'Couleur Dragon', cost: 1000 },
          user: VIEWER,
          user_input: text,
          twitch_status: 'unfulfilled' as const,
          redeemed_at: core.clock.now().toISOString(),
        })
      ).redemption;
    const r = await redeem('  menthe !');
    expect(r.results[0]).toMatchObject({ status: 'pending' });
    expect(r.actions[0]).toMatchObject({
      interaction: 'dragon_color',
      dragon: 'emeraude',
      palette: { color1: '#00a86b', line: '#123456' },
    });
    // The shared turn records the SAME whole palette (the extension shows it).
    const state = (
      (await core.modules.viewerState(CH, 'dragon', null)) as {
        state: { palette: Record<string, string> | null };
      }
    ).state;
    expect(state.palette).toMatchObject({
      color1: '#00a86b',
      line: '#123456',
    });

    // « Valeurs par défaut »: back to the schemas' values.
    const reset = await admin({ reset: true });
    expect(reset.result.palettes[0]).toMatchObject({
      label: 'Émeraude',
      color1: DRAGON_PALETTES[0]!.color1,
    });
  }, 120_000);
});
