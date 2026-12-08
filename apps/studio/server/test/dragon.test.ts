import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  encodePng,
  parseFrameName,
  pngInfo,
  scanAssets,
  type Manifest,
} from '../src/dragon/assets.js';
import {
  Director,
  FACTORY,
  LEAD_MS,
  parseColor,
  type Trigger,
} from '../src/dragon/director.js';
import { DragonRuntime } from '../src/dragon/runtime.js';
/* eslint-disable @typescript-eslint/no-explicit-any -- the API and SSE bodies are read loosely here */
// @ts-expect-error -- plain JS module of the OBS page
import * as model from '../dragon-player/model.js';

// Dragon Overlay (docs/DRAGON_OVERLAY.md): the artist's folder → manifest (visible boxes, identical frames shared),
// the timeline both OBS sources follow (queue, priorities, idle alignment, effects, cooldowns), Studio's local API
// and the page's frame / colour maths.

const PLAYER_DIR = join(import.meta.dirname, '..', 'dragon-player');
const dirs: string[] = [];
const tmp = async () => {
  const d = await mkdtemp(join(tmpdir(), 'dragon-'));
  dirs.push(d);
  return d;
};
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(
    dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })),
  );
});

/** A W×H frame with one opaque square at (x, y). */
const square = (W: number, H: number, x = -1, y = -1, s = 3) => {
  const px = new Uint8Array(W * H * 4);
  if (x >= 0)
    for (let j = y; j < y + s; j++)
      for (let i = x; i < x + s; i++)
        px.set([200, 200, 200, 255], (j * W + i) * 4);
  return encodePng(W, H, px);
};

describe('assets', () => {
  it('measures the visible box of a frame (null when empty)', () => {
    expect(pngInfo(square(40, 20, 5, 7, 4))).toEqual({
      w: 40,
      h: 20,
      box: [5, 7, 4, 4],
    });
    expect(pngInfo(square(40, 20))?.box).toBeNull();
    expect(pngInfo(Buffer.from('nope'))).toBeNull();
  });

  it('reads the layer and frame from the artist names', () => {
    expect(parseFrameName('tete-dragon_0007.png')).toEqual({
      layer: 'tete',
      n: 7,
    });
    expect(parseFrameName('Tête-fixe_0001.png')).toEqual({
      layer: 'tete-fixe',
      n: 1,
    });
    expect(parseFrameName('corps_12.png')?.layer).toBe('corps');
    expect(parseFrameName('ailes_0001.png')).toBeNull();
    expect(parseFrameName('queue_0001.webp')).toBeNull();
  });

  it('builds the manifest: one image per distinct drawing, held frames shared, a wrong canvas refused', async () => {
    const dir = await tmp();
    const put = async (anim: string, file: string, png: Buffer) => {
      await mkdir(join(dir, anim), { recursive: true });
      await writeFile(join(dir, anim, file), png);
    };
    await put('idle', 'tete_0000.png', square(32, 18, 2, 2));
    await put('idle', 'corps_0000.png', square(32, 18, 10, 10));
    const a = square(32, 18, 4, 4);
    await put('salut', 'tete-dragon_0000.png', a);
    await put('salut', 'tete-dragon_0001.png', a);
    await put('salut', 'tete-dragon_0002.png', square(32, 18, 6, 4));
    await put('salut', 'tete-dragon_0003.png', square(32, 18));
    await put('salut', 'corps-dragon_0000.png', square(32, 18, 10, 10));
    await put('grand', 'tete_0000.png', square(64, 36, 1, 1));
    await put('mauvais nom!', 'tete_0000.png', a);
    const m = await scanAssets(dir, join(dir, '..', 'cache-x'), { salut: 12 });
    dirs.push(join(dir, '..', 'cache-x'));
    expect(m.canvas).toEqual({ w: 32, h: 18 });
    expect(Object.keys(m.animations).sort()).toEqual(['idle', 'salut']);
    const salut = m.animations.salut!;
    expect(salut).toMatchObject({ frames: 4, fps: 12, durationMs: 333 });
    const t = salut.layers.tete!;
    expect(t[0]).toBe(t[1]);
    expect(t[2]).not.toBe(t[1]);
    expect(t[3]).toBeNull();
    // The body is the same drawing as the idle's: one image.
    expect(salut.layers.corps![0]).toBe(m.animations.idle!.layers.corps![0]);
    expect(m.images[t[0]!]).toEqual([4, 4, 3, 3]);
    expect(m.warnings.join(' ')).toMatch(/grand.*64×36/);
    expect(m.warnings.join(' ')).toMatch(/mauvais nom!/);
    expect(m.warnings.join(' ')).toMatch(/nombres de frames différents/);
    // Same files, same manifest (the pages keep what they loaded).
    const again = await scanAssets(dir, join(dir, '..', 'cache-x'), {
      salut: 12,
    });
    expect(again.version).toBe(m.version);
  });
});

/** A manifest with an idle of `idleFrames` and animations of the given durations (24 fps). */
const fake = (idleFrames: number, anims: Record<string, number>): Manifest => {
  const a = (frames: number) => ({
    frames,
    fps: 24,
    durationMs: Math.round((frames * 1000) / 24),
    layers: { tete: Array<string | null>(frames).fill('x') },
  });
  return {
    version: 'v',
    canvas: { w: 1920, h: 1080 },
    images: { x: [0, 0, 1, 1] },
    animations: {
      idle: a(idleFrames),
      ...Object.fromEntries(Object.entries(anims).map(([k, n]) => [k, a(n)])),
    },
    warnings: [],
  };
};

describe('director', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });

  it('plays after a lead time, queues back to back, orders by priority, never cuts', () => {
    const changes: number[] = [];
    const d = new Director(() => changes.push(Date.now()));
    d.reset(fake(1, { a: 48, b: 24, c: 24 }), 'idle');
    const now = Date.now();
    expect(d.play('a')).toEqual({ startAt: now + LEAD_MS });
    const aEnd = now + LEAD_MS + 2000;
    expect(d.play('b')).toEqual({ startAt: aEnd });
    // c has a higher priority: it passes before b, after a (which is playing).
    expect(d.play('c', 5)).toEqual({ startAt: aEnd });
    expect(d.timeline.map((e) => [e.name, e.startAt])).toEqual([
      ['a', now + LEAD_MS],
      ['c', aEnd],
      ['b', aEnd + 1000],
    ]);
    expect(d.play('idle')).toEqual({ error: 'is_idle' });
    expect(d.play('nope')).toEqual({ error: 'unknown_animation' });
    vi.advanceTimersByTime(LEAD_MS + 2000 + 1000 + 1000 + 20);
    expect(d.timeline).toEqual([]);
    // Back on the idle from the last end.
    expect(d.idleEpoch).toBe(aEnd + 2000);
    d.stop();
  });

  it('starts on the animated idle loop frame 0', () => {
    const d = new Director(() => {});
    d.reset(fake(48, { a: 24 }), 'idle');
    const epoch = d.idleEpoch;
    vi.advanceTimersByTime(500);
    const out = d.play('a') as { startAt: number };
    expect(out.startAt).toBe(epoch + 2000);
    d.stopAnimations();
    expect(d.timeline).toEqual([]);
    expect(d.idleEpoch).toBe(Date.now());
    d.stop();
  });

  it('effects of the same family wait their turn; other families mix; all expire', () => {
    const d = new Director(() => {});
    d.reset(fake(1, {}), 'idle');
    expect(d.addEffect({ color: '#ff0000' }, 1000)).toEqual({ queued: false });
    expect(d.addEffect({ glow: 90 }, 3000)).toEqual({ queued: false });
    expect(d.addEffect({ rainbow: true }, 1000)).toEqual({ queued: true });
    expect(d.appearance(FACTORY)).toMatchObject({
      color: '#ff0000',
      glow: 90,
      rainbow: false,
    });
    vi.advanceTimersByTime(1010);
    expect(d.appearance(FACTORY)).toMatchObject({
      color: FACTORY.color,
      glow: 90,
      rainbow: true,
    });
    vi.advanceTimersByTime(3000);
    expect(d.appearance(FACTORY)).toEqual(FACTORY);
    expect(d.active).toEqual([]);
    d.stop();
  });

  it('links: waits for the next entry frame, hands back to the idle on its resume frame, chains, finishes cleanly', () => {
    const d = new Director(() => {});
    // The artist's example: a 48-frame idle at 24 i/s, asked while on frame 17, may only start on frame 1.
    d.reset(fake(48, { a: 24, b: 12, c: 12 }), 'idle', {
      a: { entries: [1], resume: 10 },
      b: { entries: [10, 30], resume: 0 },
      c: { entries: [5], resume: 0 },
    });
    const ms = 1000 / 24;
    const epoch = d.idleEpoch;
    vi.setSystemTime(epoch + 17 * ms + 5);
    const a = d.play('a') as { startAt: number };
    expect(a.startAt).toBeCloseTo(epoch + 49 * ms, 6);
    const ea = d.timeline[0]!;
    expect(ea.entryFrame).toBe(1);
    // b links on a's resume frame (10): it starts the very frame a ends. c waits for frame 5 after b hands back on 0.
    const b = d.play('b') as { startAt: number };
    expect(b.startAt).toBeCloseTo(ea.endAt, 6);
    const c = d.play('c') as { startAt: number };
    const eb = d.timeline[1]!;
    expect(eb.resumeEpoch).toBeCloseTo(eb.endAt, 6);
    expect(c.startAt).toBeCloseTo(eb.endAt + 5 * ms, 6);
    // The page shows the idle's frame 10 right after a (model.frameAt with the same timeline).
    const state = {
      enabled: true,
      idle: 'idle',
      idleEpoch: epoch,
      timeline: [
        {
          name: 'a',
          startAt: ea.startAt,
          endAt: ea.endAt,
          resumeEpoch: ea.resumeEpoch,
        },
      ],
    };
    const man = {
      animations: {
        idle: { frames: 48, fps: 24, layers: {} },
        a: { frames: 24, fps: 24, layers: {} },
      },
    };
    expect(model.frameAt(state, man, ea.startAt + 1)).toEqual({
      name: 'a',
      i: 0,
    });
    expect(model.frameAt(state, man, ea.endAt + 1)).toEqual({
      name: 'idle',
      i: 10,
    });
    expect(model.frameAt(state, man, ea.endAt - 1)).toEqual({
      name: 'a',
      i: 23,
    });
    // « Finir proprement » while a plays: a ends normally and hands back on frame 10; b and c (waiting) are dropped.
    vi.setSystemTime(ea.startAt + 10);
    d.finishCurrent();
    expect(d.timeline.map((e) => e.name)).toEqual(['a']);
    vi.advanceTimersByTime(ea.endAt - Date.now() + 20);
    expect(d.timeline).toEqual([]);
    expect(d.idleEpoch).toBeCloseTo(ea.resumeEpoch, 6);
    d.stop();
  });

  it('triggers: cooldown, disabled, outside sources only when allowed, viewer colour', () => {
    const d = new Director(() => {});
    d.reset(fake(1, { a: 24 }), 'idle');
    const t: Trigger = {
      id: 'couleur',
      label: 'Couleur',
      kind: 'effect',
      effect: { patch: {}, durationS: 10, viewerColor: true },
      priority: 0,
      cooldownS: 30,
      enabled: true,
      origins: [],
    };
    expect(d.fire(t, 'channel_points', { color: 'rouge' })).toEqual({
      error: 'origin_not_allowed',
    });
    expect(d.fire(t, 'studio', { color: 'pas une couleur' })).toEqual({
      error: 'invalid_color',
    });
    expect(d.fire(t, 'studio', { color: 'Rouge' })).toEqual({
      ok: true,
      queued: false,
    });
    expect(d.appearance(FACTORY).color).toBe('#ff3b3b');
    expect(d.fire(t, 'studio', { color: 'bleu' })).toEqual({
      error: 'cooldown',
      retryInS: 30,
    });
    // A Studio test passes the cooldown and a disabled trigger.
    const off = { ...t, enabled: false, origins: ['extension' as const] };
    expect(d.fire(off, 'extension', { color: 'vert' })).toEqual({
      error: 'trigger_disabled',
    });
    expect(d.fire(off, 'studio', { color: 'vert', force: true })).toMatchObject(
      { ok: true, queued: true },
    );
    expect(parseColor('A1B2C3')).toBe('#a1b2c3');
    d.stop();
  });
});

describe('runtime', () => {
  let server: Server | null = null;
  let runtime: DragonRuntime | null = null;
  afterEach(async () => {
    runtime?.stop();
    server?.closeAllConnections();
    await new Promise((r) => (server ? server.close(r) : r(null)));
    server = runtime = null;
  });

  async function start(dir: string) {
    server = createServer(async (req, res) => {
      const url = new URL(req.url!, 'http://studio');
      if (!(await runtime!.handle(req, res, url))) res.writeHead(404).end();
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
    runtime = await DragonRuntime.create({
      origin,
      dir,
      playerDir: PLAYER_DIR,
    });
    await runtime.reload();
    const token = runtime.urls().front.split('#')[1]!;
    const api = (path: string, body?: unknown) =>
      fetch(origin + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          'x-raptoru-studio': '1',
          'content-type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }).then(async (r) => ({
        status: r.status,
        body: (await r.json()) as Record<string, any>,
      }));
    return { origin, token, api };
  }

  it('serves placeholders, guards the pages and the API, keeps the settings', async () => {
    const dir = await tmp();
    const { origin, token, api } = await start(dir);
    expect(runtime!.urls().front).toMatch(
      /^http:\/\/localhost:\d+\/dragon\/player\.html\?layer=front#[a-f0-9]{32}$/,
    );
    const st = await api('/api/dragon/state');
    expect(st.body.assets.placeholders).toBe(true);
    expect(st.body.assets.animations.map((a: any) => a.name)).toEqual([
      'idle',
      'ondulation',
    ]);
    expect((await fetch(`${origin}/dragon/manifest`)).status).toBe(403);
    const m = await (
      await fetch(`${origin}/dragon/manifest?t=${token}`)
    ).json();
    const id = Object.keys(m.images)[0];
    const img = await fetch(`${origin}/dragon/img/${id}.png?t=${token}`);
    expect(img.headers.get('content-type')).toBe('image/png');
    expect((await fetch(`${origin}/dragon/player.html`)).status).toBe(200);
    expect((await fetch(`${origin}/api/dragon/state`)).status).toBe(403);

    expect(
      (await api('/api/dragon/settings', { appearance: { glow: 500 } })).status,
    ).toBe(400);
    await api('/api/dragon/settings', {
      appearance: { color: '#FF00AA', glow: 80 },
      transitionMs: 300,
    });
    await api('/api/dragon/defaults', { action: 'save' });
    await api('/api/dragon/settings', { appearance: { color: '#00ff00' } });
    // The future webcam frame: its own controls, checked field by field, merged over the current ones.
    expect(st.body.settings.webcamFrame).toEqual({
      enabled: false,
      colorSync: true,
      color: '#7dede3',
      intensity: 100,
      opacity: 100,
      halo: 40,
    });
    for (const bad of [
      { opacity: 101 },
      { halo: -1 },
      { color: 'red' },
      { enabled: 'yes' },
      { blur: 3 },
      [],
    ])
      expect(
        (await api('/api/dragon/settings', { webcamFrame: bad })).status,
      ).toBe(400);
    await api('/api/dragon/settings', {
      webcamFrame: { enabled: true, colorSync: false, color: '#FFAA00' },
    });
    await api('/api/dragon/settings', {
      webcamFrame: { intensity: 150, opacity: 60, halo: 0 },
    });
    const played = await api('/api/dragon/play', { animation: 'ondulation' });
    expect(played.status).toBe(200);
    expect(played.body.state.status.timeline).toHaveLength(1);
    await api('/api/dragon/stop', { what: 'all' });
    await api('/api/dragon/defaults', { action: 'restore' });

    // A restarted Studio finds everything again.
    runtime!.stop();
    const again = await DragonRuntime.create({
      origin,
      dir,
      playerDir: PLAYER_DIR,
    });
    expect(again.settings.appearance).toMatchObject({
      color: '#ff00aa',
      glow: 80,
    });
    expect(again.settings.transitionMs).toBe(300);
    expect(again.settings.webcamFrame).toEqual({
      enabled: true,
      colorSync: false,
      color: '#ffaa00',
      intensity: 150,
      opacity: 60,
      halo: 0,
    });
    expect(again.pageState().webcamFrame).toEqual(again.settings.webcamFrame);
    expect(again.urls().front).toBe(runtime!.urls().front);
    again.stop();
    const saved = JSON.parse(
      await readFile(join(dir, 'settings.json'), 'utf8'),
    );
    expect(saved.triggers.map((t: Trigger) => t.id)).toEqual([
      'couleur-viewer',
      'arc-en-ciel',
    ]);
  }, 60_000);

  it('sends the whole state to a page on connection, then every change', async () => {
    const dir = await tmp();
    const { origin, token, api } = await start(dir);
    const ac = new AbortController();
    const res = await fetch(`${origin}/dragon/events?t=${token}&layer=back`, {
      signal: ac.signal,
    });
    const reader = res.body!.getReader();
    const states: any[] = [];
    let buf = '';
    const next = async () => {
      while (!/\n\n/.test(buf))
        buf += new TextDecoder().decode((await reader.read()).value);
      const [msg, ...rest] = buf.split('\n\n');
      buf = rest.join('\n\n');
      const data = /data: (.*)/.exec(msg!)?.[1];
      if (data) states.push(JSON.parse(data));
    };
    await next();
    expect(states[0]).toMatchObject({ enabled: true, idle: 'idle' });
    expect((await api('/api/dragon/state')).body.sources).toEqual({
      front: 0,
      back: 1,
    });
    await api('/api/dragon/settings', { enabled: false });
    await next();
    expect(states.at(-1).enabled).toBe(false);
    expect(
      (await api('/api/dragon/play', { animation: 'ondulation' })).status,
    ).toBe(409);
    ac.abort();
  }, 60_000);

  it('refuses an invalid trigger list as a whole', async () => {
    const dir = await tmp();
    const { api } = await start(dir);
    const ok = {
      id: 'souffle',
      label: 'Souffle',
      kind: 'animation',
      animation: 'ondulation',
      priority: 2,
      cooldownS: 60,
      enabled: true,
      origins: ['channel_points'],
    };
    expect(
      (
        await api('/api/dragon/triggers', {
          triggers: [ok, { ...ok, id: 'X Y' }],
        })
      ).status,
    ).toBe(400);
    expect((await api('/api/dragon/triggers', { triggers: [ok] })).status).toBe(
      200,
    );
    expect(runtime!.fireTrigger('souffle', 'extension')).toEqual({
      error: 'origin_not_allowed',
    });
    expect((await api('/api/dragon/trigger', { id: 'souffle' })).status).toBe(
      200,
    );
  }, 60_000);
});

describe('page model', () => {
  const m = {
    animations: {
      idle: {
        frames: 4,
        fps: 4,
        layers: {
          tete: ['i0', 'i1', 'i2', 'i3'],
          corps: ['c0', 'c0', 'c0', 'c0'],
        },
      },
      a: { frames: 2, fps: 4, layers: { tete: ['a0', 'a1'] } },
    },
  };
  const state = {
    enabled: true,
    idle: 'idle',
    idleEpoch: 0,
    timeline: [{ name: 'a', startAt: 5000, endAt: 5500 }],
  };

  it('derives the same frame from the time: idle loop, animation, idle again from its end', () => {
    expect(model.frameAt(state, m, 250)).toEqual({ name: 'idle', i: 1 });
    expect(model.frameAt(state, m, 1100)).toEqual({ name: 'idle', i: 0 });
    expect(model.frameAt(state, m, 5260)).toEqual({ name: 'a', i: 1 });
    expect(model.frameAt(state, m, 5500)).toEqual({ name: 'idle', i: 0 });
    expect(model.frameAt(state, m, 5760)).toEqual({ name: 'idle', i: 1 });
    expect(model.frameAt({ ...state, enabled: false }, m, 0)).toBeNull();
    // A layer missing from the animation keeps the idle's pose.
    expect(model.layerImage(m, 'idle', { name: 'a', i: 1 }, 'corps')).toBe(
      'c0',
    );
    expect(
      model.layerImage(m, 'idle', { name: 'a', i: 1 }, 'queue'),
    ).toBeNull();
    expect(model.moving({ ...state, timeline: [] }, m, 0)).toBe(true);
  });

  it('colour: a white tint at neutral settings changes nothing; the glow follows the tint', () => {
    const id = model.colorMatrix({ ...FACTORY, color: '#ffffff' });
    id.forEach((row: number[], i: number) =>
      row.forEach((v, j) => expect(v).toBeCloseTo(i === j ? 1 : 0, 3)),
    );
    const red = model.colorMatrix({ ...FACTORY, color: '#ff0000' });
    expect(model.glowHex({ ...FACTORY, color: '#ff0000' }, red)).toBe(
      '#ff0000',
    );
    expect(model.canvasFilter({ ...FACTORY, glow: 0 }, red)).toBe('url(#m)');
    expect(model.rainbowBase('#ffffff')).toBe('#ff6a6a');
    expect(
      model.blend(
        { ...FACTORY, color: '#000000', glow: 0 },
        { ...FACTORY, color: '#ffffff', glow: 100 },
        0.5,
      ),
    ).toMatchObject({
      color: '#808080',
      glow: 50,
    });
  });
});
