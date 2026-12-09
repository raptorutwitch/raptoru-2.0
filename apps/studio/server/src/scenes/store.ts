import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  DEFAULT_SCENES,
  SCENE_CAPABILITIES,
  SceneCaps,
  sceneCaps,
  SceneEntry,
  SceneName,
  SceneRegistry,
  UNKNOWN_SCENE,
} from '@raptoru/schemas';
import type { ObsLike } from '../channel-points/obs-actions.js';

// Capacités des scènes OBS (docs/OBS_SCENES.md): Studio's registry, one JSON file shared by every profile (one OBS).
// No file → the built-in registry (today's behaviour). A saved registry is the streamer's: it is never merged with newer
// defaults. An entry saved by an older Studio that lacks a capability gets the built-in value of that scene, else the
// unknown-scene value; an unreadable entry is dropped and reported (`repaired`), the file itself is rewritten only on
// the next save. The modules read `lookup` at each decision: an edit applies to the next effect.

export type SceneLookup = (scene: string) => SceneCaps;
export const defaultSceneLookup: SceneLookup = (name) =>
  sceneCaps(DEFAULT_SCENES, name);

export class SceneCapsError extends Error {
  constructor(
    readonly code: string,
    readonly status = 400,
  ) {
    super(code);
  }
}

export class SceneCapsStore {
  private scenes: SceneEntry[] = structuredClone([...DEFAULT_SCENES]);
  /** Whether the registry comes from the file (false: built-in). */
  private saved = false;
  readonly repaired: string[] = [];
  private saving: Promise<void> = Promise.resolve();

  private constructor(private readonly file: string) {}

  static async open(file: string) {
    const s = new SceneCapsStore(file);
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(file, 'utf8'));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
        s.repaired.push('fichier illisible : registre d’origine utilisé');
      return s;
    }
    const list = (raw as { scenes?: unknown })?.scenes;
    if (!Array.isArray(list)) {
      s.repaired.push('fichier illisible : registre d’origine utilisé');
      return s;
    }
    const out: SceneEntry[] = [];
    for (const x of list) {
      const v = (x ?? {}) as Record<string, unknown>;
      const name = SceneName.safeParse(v.name);
      if (!name.success || out.some((o) => o.name === name.data)) {
        s.repaired.push(`scène ignorée (${String(v.name).slice(0, 40)})`);
        continue;
      }
      const base = defaultSceneLookup(name.data);
      const e = SceneEntry.safeParse({
        name: name.data,
        ...Object.fromEntries(
          SCENE_CAPABILITIES.map((k) => [k, v[k] ?? base[k]]),
        ),
      });
      if (e.success) out.push(e.data);
      else s.repaired.push(`scène ignorée (${name.data.slice(0, 40)})`);
    }
    s.scenes = out;
    s.saved = true;
    return s;
  }

  readonly lookup: SceneLookup = (name) => sceneCaps(this.scenes, name);

  list() {
    return structuredClone(this.scenes);
  }

  async replace(scenes: unknown) {
    const r = SceneRegistry.safeParse(scenes);
    if (!r.success)
      throw new SceneCapsError(
        r.error.issues.some((i) => i.message === 'duplicate_scene')
          ? 'duplicate_scene'
          : 'invalid_scenes',
      );
    this.scenes = r.data;
    await this.save();
  }

  async reset() {
    this.scenes = structuredClone([...DEFAULT_SCENES]);
    await this.save();
  }

  private save() {
    const write = this.saving.then(async () => {
      await mkdir(dirname(this.file), { recursive: true });
      await writeFile(
        `${this.file}.tmp`,
        JSON.stringify({ v: 1, scenes: this.scenes }, null, 2),
      );
      await rename(`${this.file}.tmp`, this.file);
      this.saved = true;
      this.repaired.length = 0;
    });
    this.saving = write.catch(() => {});
    return write;
  }

  /** The page's view: the registry, the unknown-scene value, and what OBS has (read only). */
  async view(obs: ObsLike | null) {
    let live: { scenes: string[]; program: string | null } | null = null;
    if (obs?.connected)
      try {
        const r = await obs.request('GetSceneList', {});
        live = {
          scenes: ((r.scenes ?? []) as { sceneName: string }[])
            .map((s) => s.sceneName)
            .reverse(),
          program: String(r.currentProgramSceneName ?? '') || null,
        };
      } catch {
        live = null;
      }
    return {
      scenes: this.list(),
      saved: this.saved,
      unknown: UNKNOWN_SCENE,
      defaults: DEFAULT_SCENES,
      repaired: [...this.repaired],
      obs: { connected: Boolean(obs?.connected), ...live },
    };
  }

  /** GET /api/scenes · POST /api/scenes {scenes} · POST /api/scenes/reset (the API guard is the server's). */
  async handle(
    method: string,
    path: string,
    body: () => Promise<unknown>,
    obs: ObsLike | null,
    reply: (status: number, body: unknown) => void,
  ): Promise<boolean> {
    if (path !== '/api/scenes' && path !== '/api/scenes/reset') return false;
    try {
      if (method === 'GET' && path === '/api/scenes')
        return (reply(200, await this.view(obs)), true);
      if (method !== 'POST')
        return (reply(405, { error: 'method_not_allowed' }), true);
      if (path === '/api/scenes/reset') await this.reset();
      else await this.replace(((await body()) as { scenes?: unknown })?.scenes);
      return (reply(200, await this.view(obs)), true);
    } catch (e) {
      if (e instanceof SceneCapsError)
        return (reply(e.status, { error: e.code }), true);
      throw e;
    }
  }
}
