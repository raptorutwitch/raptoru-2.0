import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_SCENES,
  DOFUS_SCENE,
  sceneAllows,
  sceneCaps,
  type SceneUse,
  UNKNOWN_SCENE,
} from '@raptoru/schemas';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ObsActionError,
  type ObsActions,
} from '../src/channel-points/obs-actions.js';
import { Brb } from '../src/interactions/brb.js';
import { ColorCam } from '../src/interactions/color-cam.js';
import { Interactions } from '../src/interactions/creepy.js';
import { FxCam } from '../src/interactions/fx-cam.js';
import {
  defaultSceneLookup,
  type SceneLookup,
  SceneCapsStore,
} from '../src/scenes/store.js';

// Capacités des scènes OBS (docs/OBS_SCENES.md): the built-in registry gives back EXACTLY the old name lists of the native
// interactions; each module decides through the registry (a custom lookup changes the decision); the store migrates.

/** The lists hard-coded before the registry (creepy.ts, brb.ts, fx-cam.ts, color-cam.ts at f91a78ae). */
const LEGACY: Record<SceneUse, string[]> = {
  creepy: ['Scène Fullscreen', 'Just Chatting', 'Scène PS5', 'Scène Dessin'],
  brb: ['Scène Dessin', 'Scène Fullscreen', 'Scène PS5'],
  fxCam: ['Scène Dessin', 'Scène Fullscreen'],
  colorCam: ['Scène Dessin', 'Scène Fullscreen'],
};
/** The real scenes of the OBS collection (Studio's read-only scene list, 09/12/2026), plus odd names. */
const REAL = [
  'Scène Fullscreen',
  'Scène Dessin',
  'Just Chatting',
  'Scène PS5',
  'Waiting screen',
  'overlay cam shushu',
  'Creepy Effect',
  'Camera',
  'Alerte complète',
  '',
  'scène fullscreen',
  'Scène Fullscreen ',
];
const USES = Object.keys(LEGACY) as SceneUse[];

const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

describe('scene capabilities — built-in registry = the old lists', () => {
  it('every real scene: each interaction allowed exactly where its old list allowed it', () => {
    for (const use of USES)
      for (const scene of REAL)
        expect(
          sceneAllows(defaultSceneLookup(scene), use),
          `${use} @ « ${scene} »`,
        ).toBe(LEGACY[use].includes(scene));
  });

  it('an unknown scene allows nothing; « Hors gameplay » cuts every effect', () => {
    expect(defaultSceneLookup('Nouvelle scène')).toEqual(UNKNOWN_SCENE);
    const all = {
      webcam: true,
      capture: true,
      alerts: true,
      webcamEffects: true,
      screenEffects: true,
    };
    for (const use of USES) {
      expect(sceneAllows(UNKNOWN_SCENE, use)).toBe(false);
      expect(sceneAllows({ ...all, offGameplay: false }, use)).toBe(true);
      expect(sceneAllows({ ...all, offGameplay: true }, use)).toBe(false);
    }
  });

  it('the Dofus scene is declared as PC gameplay (every effect) and inactive while OBS has no such scene', () => {
    const d = sceneCaps(DEFAULT_SCENES, DOFUS_SCENE);
    expect(d).toEqual({
      webcam: true,
      capture: true,
      alerts: true,
      webcamEffects: true,
      screenEffects: true,
      offGameplay: false,
    });
    expect(REAL).not.toContain(DOFUS_SCENE);
  });

  it('effects need their support: webcam effects without webcam, BRB without capture → refused', () => {
    const base = defaultSceneLookup('Scène Fullscreen');
    expect(sceneAllows({ ...base, webcam: false }, 'fxCam')).toBe(false);
    expect(sceneAllows({ ...base, webcam: false }, 'colorCam')).toBe(false);
    expect(sceneAllows({ ...base, capture: false }, 'brb')).toBe(false);
    expect(sceneAllows({ ...base, capture: false }, 'creepy')).toBe(true);
  });
});

/** OBS as the interactions see it: the program scene; any other call stops the effect with « suite » (allowed). */
const stubObs = (scene: string) =>
  new Proxy(
    {},
    {
      get: (_, k) =>
        k === 'currentScene'
          ? async () => scene
          : async () => {
              throw new ObsActionError('suite');
            },
    },
  ) as ObsActions;

/** Each module's real decision for a program scene: allowed (went past the scene check) or refused. */
async function decides(use: SceneUse, scene: string, scenes?: SceneLookup) {
  const obs = stubObs(scene);
  const end =
    use === 'creepy'
      ? new Interactions({ obs, effects: null, scenes }).start('creepy').end
      : use === 'brb'
        ? new Brb({ obs, effects: null, scenes }).start().end
        : use === 'fxCam'
          ? new FxCam({ obs, scenes }).start('pixel').end
          : new ColorCam({ obs, scenes }).start('rouge').end;
  const r = await end;
  const error = (r.event === 'failed' && r.error) || '';
  return !/scène « .* » non prévue|pas de caméra sur la scène/.test(error);
}

describe('scene capabilities — each module decides through the registry', () => {
  it('without a registry (built-in): the old lists, module by module', async () => {
    for (const use of USES)
      for (const scene of REAL)
        expect(await decides(use, scene), `${use} @ « ${scene} »`).toBe(
          LEGACY[use].includes(scene),
        );
  });

  it('with the store: a new scene added with its capabilities is allowed, a scene switched off is refused', async () => {
    const store = await SceneCapsStore.open(await tmpFile());
    for (const use of USES)
      expect(await decides(use, DOFUS_SCENE, store.lookup)).toBe(true);
    await store.replace([
      ...store
        .list()
        .map((s) =>
          s.name === 'Scène Fullscreen' ? { ...s, offGameplay: true } : s,
        ),
      {
        ...UNKNOWN_SCENE,
        name: 'Scène Jeu',
        webcam: true,
        webcamEffects: true,
      },
    ]);
    for (const use of USES)
      expect(await decides(use, 'Scène Fullscreen', store.lookup)).toBe(false);
    expect(await decides('fxCam', 'Scène Jeu', store.lookup)).toBe(true);
    expect(await decides('colorCam', 'Scène Jeu', store.lookup)).toBe(true);
    expect(await decides('creepy', 'Scène Jeu', store.lookup)).toBe(false);
    expect(await decides('brb', 'Scène Jeu', store.lookup)).toBe(false);
  });
});

async function tmpFile(content?: string) {
  const dir = await mkdtemp(join(tmpdir(), 'raptoru-scenes-'));
  dirs.push(dir);
  const file = join(dir, 'scenes', 'scene-capabilities.json');
  if (content !== undefined) {
    await mkdir(join(dir, 'scenes'));
    await writeFile(file, content);
  }
  return file;
}

describe('scene capabilities — store and migration', () => {
  it('no file: the built-in registry, nothing written until a save', async () => {
    const file = await tmpFile();
    const s = await SceneCapsStore.open(file);
    expect(s.list()).toEqual(DEFAULT_SCENES);
    expect(s.repaired).toEqual([]);
    await expect(readFile(file)).rejects.toThrow();
  });

  it('save then reopen: the same registry; reset gives back the built-in one', async () => {
    const file = await tmpFile();
    const s = await SceneCapsStore.open(file);
    const edited = s
      .list()
      .filter((x) => x.name !== 'Scène PS5')
      .concat({ ...UNKNOWN_SCENE, name: 'Pause', offGameplay: true });
    await s.replace(edited);
    const again = await SceneCapsStore.open(file);
    expect(again.list()).toEqual(edited);
    expect(again.lookup('Scène PS5')).toEqual(UNKNOWN_SCENE);
    await again.reset();
    expect((await SceneCapsStore.open(file)).list()).toEqual(DEFAULT_SCENES);
  });

  it('an entry without a capability gets the built-in value (else unknown); bad entries dropped and reported', async () => {
    const file = await tmpFile(
      JSON.stringify({
        v: 1,
        scenes: [
          { name: 'Scène Dessin', webcam: true },
          { name: 'Inventée', webcam: true },
          { name: '' },
          { name: 'Scène PS5', capture: 'oui' },
          { name: 'Inventée', capture: true },
        ],
      }),
    );
    const s = await SceneCapsStore.open(file);
    expect(s.lookup('Scène Dessin')).toEqual(
      defaultSceneLookup('Scène Dessin'),
    );
    expect(s.lookup('Inventée')).toEqual({ ...UNKNOWN_SCENE, webcam: true });
    expect(s.list().map((x) => x.name)).toEqual(['Scène Dessin', 'Inventée']);
    expect(s.repaired).toHaveLength(3);
  });

  it('an unreadable file: the built-in registry, reported, the file left as is until a save', async () => {
    const file = await tmpFile('{ pas du json');
    const s = await SceneCapsStore.open(file);
    expect(s.list()).toEqual(DEFAULT_SCENES);
    expect(s.repaired).toHaveLength(1);
    expect(await readFile(file, 'utf8')).toBe('{ pas du json');
  });

  it('refuses duplicates and invalid entries (nothing changed)', async () => {
    const s = await SceneCapsStore.open(await tmpFile());
    const one = { ...UNKNOWN_SCENE, name: 'A' };
    await expect(s.replace([one, one])).rejects.toThrow('duplicate_scene');
    await expect(s.replace([{ ...one, webcam: 'oui' }])).rejects.toThrow(
      'invalid_scenes',
    );
    await expect(s.replace([{ ...one, extra: true }])).rejects.toThrow(
      'invalid_scenes',
    );
    expect(s.list()).toEqual(DEFAULT_SCENES);
  });

  it('API: GET lists the registry and OBS scenes (read only); POST saves; reset; bad body → 400', async () => {
    const s = await SceneCapsStore.open(await tmpFile());
    const calls: string[] = [];
    const obs = {
      connected: true,
      async request(type: string) {
        calls.push(type);
        return {
          scenes: [{ sceneName: 'B' }, { sceneName: 'Scène Dofus' }],
          currentProgramSceneName: 'B',
        };
      },
    };
    let out: { status: number; body: Record<string, unknown> } | null = null;
    const reply = (status: number, body: unknown) =>
      (out = { status, body: body as Record<string, unknown> });
    const call = (method: string, path: string, body?: unknown) =>
      s.handle(method, path, async () => body, obs, reply);

    expect(await call('GET', '/api/other')).toBe(false);
    expect(await call('GET', '/api/scenes')).toBe(true);
    expect(out!.status).toBe(200);
    expect(out!.body.obs).toEqual({
      connected: true,
      scenes: ['Scène Dofus', 'B'],
      program: 'B',
    });
    expect(calls).toEqual(['GetSceneList']);
    await call('POST', '/api/scenes', {
      scenes: [{ ...UNKNOWN_SCENE, name: 'B' }],
    });
    expect(out!.status).toBe(200);
    expect(s.list().map((x) => x.name)).toEqual(['B']);
    await call('POST', '/api/scenes', { scenes: 'x' });
    expect(out).toMatchObject({
      status: 400,
      body: { error: 'invalid_scenes' },
    });
    await call('POST', '/api/scenes/reset');
    expect(s.list()).toEqual(DEFAULT_SCENES);
    await call('DELETE', '/api/scenes');
    expect(out!.status).toBe(405);
  });
});
