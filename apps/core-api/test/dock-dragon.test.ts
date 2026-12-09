import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { DockActivityService } from '../src/dock/service.js';
import { editWallet } from '../src/lab-moderation/store.js';
import { createTestDb, setup } from './helpers.js';

// Dragon in the OBS dock (« Activité récente »): one line « Pseudo · Couleur Dragon » per colour change bought from the
// extension that Studio APPLIED — never a refused (cooldown), waiting or failed one, never twice, never a free replay.

const CH = '900810';
const A = { id: '900811', display_name: 'Ana' };
const B = { id: '900812', display_name: 'Bob' };
const P = {
  color1: '#112233',
  color2: '#445566',
  line: '#ffffff',
  mode: 'gradient',
  frame1: '#00ff00',
  frame2: '#0000ff',
  frameMode: 'solid',
};

beforeAll(() => createTestDb(), 180_000);

describe('Dock — Dragon purchases from the extension', () => {
  it('one line per applied change; refused, waiting and failed ones never shown', async () => {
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
    await core.moduleSettings.set(CH, 'dragon.cooldown_mode', 2, 'test'); // no cooldown: several buys
    const apply = (v: typeof A) =>
      core.modules.viewer(CH, 'dragon', 'appliquer', {
        viewer: v,
        idempotency_key: randomUUID(),
        input: P,
      });
    const dock = new DockActivityService(core.db, core.clock, {
      autoScan: false,
    });
    const lines = async () => {
      await dock.scan(CH);
      return (await dock.recent(CH)).activities.filter((a) =>
        a.activity_key.startsWith('ix:dragon:'),
      );
    };
    const settle = async (status: 'done' | 'failed') => {
      const { items } = await core.modules.claim(CH, 'dragon', 'studio');
      await core.modules.report(CH, 'dragon', {
        activity_id: items[0]!.activity_id,
        status,
        player: 'studio',
      });
    };

    await apply(A); // waiting: nothing yet
    expect(await lines()).toEqual([]);
    await settle('done');
    await apply(B);
    await settle('failed'); // failed (refunded): never shown
    await apply(B); // still waiting: not shown

    const shown = await lines();
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({
      kind: 'interaction',
      type: 'reward',
      data: {
        actor: { id: A.id, name: A.display_name },
        reward: { id: 'raptoru:dragon-extension', title: 'Couleur Dragon' },
      },
      state: { status: 'completed' },
    });
    // Scanned again: the same single line (no duplicate).
    expect(await lines()).toHaveLength(1);

    // Global cooldown: the refused purchase writes no line.
    await core.moduleSettings.set(CH, 'dragon.cooldown_mode', 0, 'test');
    await settle('done'); // B's waiting one applied
    await expect(apply(A)).rejects.toMatchObject({ code: 'global_cooldown' });
    const after = await lines();
    expect(
      after
        .map((a) => (a.data as { actor: { name: string } }).actor.name)
        .sort(),
    ).toEqual(['Ana', 'Bob']);
  });
});
