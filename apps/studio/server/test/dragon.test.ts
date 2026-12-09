import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync, gunzipSync, gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  encodePng,
  writePlaceholders,
  type Manifest,
} from '../src/dragon/assets.js';
import { AUTHORED_CAM, bakeFolder } from '../src/dragon/baked.js';
import {
  Director,
  FACTORY,
  LEAD_MS,
  parseColor,
  type Trigger,
} from '../src/dragon/director.js';
import { decodePng } from '../src/dragon/png.js';
import { buildCutMap, layoutOf, revealOf } from '../src/dragon/layout.js';
import { DragonRuntime } from '../src/dragon/runtime.js';
/* eslint-disable @typescript-eslint/no-explicit-any -- the API and SSE bodies are read loosely here */
// @ts-expect-error -- plain JS module of the OBS page
import * as model from '../dragon-player/model.js';

// Dragon Overlay (docs/DRAGON_OVERLAY.md § 10): the artist's PNG → the bake both OBS sources draw from, the timeline
// they follow (queue, priorities, links), the turns asked by Twitch alerts / the button / chance (never piled up),
// Studio's local API and the page's pure model (same frame from the same clock, common placement).

const PLAYER_DIR = join(import.meta.dirname, '..', 'dragon-player');
const LAB_DIR = join(import.meta.dirname, '..', 'dragon-lab');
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

/** The same pixels as encodePng, written Adam7-interlaced (After Effects' composites are). */
function interlacedPng(w: number, h: number, rgba: Uint8Array) {
  const rows: number[] = [];
  for (const [x0, y0, dx, dy] of [
    [0, 0, 8, 8],
    [4, 0, 8, 8],
    [0, 4, 4, 8],
    [2, 0, 4, 4],
    [0, 2, 2, 4],
    [1, 0, 2, 2],
    [0, 1, 1, 2],
  ] as const) {
    if (x0 >= w || y0 >= h) continue;
    for (let y = y0; y < h; y += dy) {
      rows.push(0);
      for (let x = x0; x < w; x += dx)
        rows.push(...rgba.subarray((y * w + x) * 4, (y * w + x) * 4 + 4));
    }
  }
  const png = Buffer.from(encodePng(w, h, rgba));
  const ihdr = png.subarray(8, 33);
  ihdr[20] = 1; // interlace: byte 12 of the IHDR data (after length and type)
  ihdr.writeUInt32BE(crc32(ihdr.subarray(4, 21)), 21);
  const idat = deflateSync(Buffer.from(rows));
  const chunk = Buffer.alloc(12 + idat.length);
  chunk.writeUInt32BE(idat.length, 0);
  chunk.write('IDAT', 4, 'latin1');
  idat.copy(chunk, 8);
  chunk.writeUInt32BE(
    crc32(chunk.subarray(4, 8 + idat.length)),
    8 + idat.length,
  );
  return Buffer.concat([
    png.subarray(0, 33),
    chunk,
    png.subarray(png.length - 12),
  ]);
}

describe('png', () => {
  it('decodes plain and Adam7-interlaced RGBA', () => {
    const w = 13;
    const h = 11;
    const px = new Uint8Array(w * h * 4).map(
      (_, i) => (i * 37 + (i >> 3)) & 255,
    );
    for (const png of [encodePng(w, h, px), interlacedPng(w, h, px)]) {
      const img = decodePng(png)!;
      expect([img.w, img.h]).toEqual([w, h]);
      expect(Buffer.from(img.data).equals(Buffer.from(px))).toBe(true);
    }
    expect(decodePng(new Uint8Array(40))).toBeNull();
  });
});

describe('bake', () => {
  it('bakes the placeholders once (Idle 4 frames, rotation 6), then reads the cache', async () => {
    const dir = await tmp();
    await writePlaceholders(join(dir, 'src'), AUTHORED_CAM);
    const steps: string[] = [];
    const meta = await bakeFolder({
      labDir: LAB_DIR,
      dir: join(dir, 'src'),
      cacheDir: join(dir, 'bake'),
      progress: (s) => steps.push(s),
    });
    expect(
      Object.fromEntries(
        Object.entries(meta.clips).map(([k, v]) => [k, v.length]),
      ),
    ).toEqual({
      idle: 4,
      rotation: 6,
    });
    expect(meta.cam).toEqual(AUTHORED_CAM);
    // Every frame draws something in front (head / tail) and behind (body), on a body layer of the grid.
    for (const f of [...meta.clips.idle!, ...meta.clips.rotation!]) {
      expect(f.f).toBeGreaterThanOrEqual(0);
      expect(f.b).toBeGreaterThanOrEqual(0);
      expect(f.u).toBeGreaterThanOrEqual(0);
    }
    expect(Object.keys(meta.files).sort()).toEqual([
      'bb',
      'bm',
      'ey',
      'fb',
      'fm',
      'un',
    ]);
    // The arrays are stored gzipped, at the size the description gives.
    const un = gunzipSync(
      await readFile(join(dir, 'bake', meta.key, 'un.bin')),
    );
    const g = meta.files.un!;
    expect(un.length).toBe(g.w * g.h! * g.n! * 4);
    expect(steps.length).toBeGreaterThan(1);
    const again = await bakeFolder({
      labDir: LAB_DIR,
      dir: join(dir, 'src'),
      cacheDir: join(dir, 'bake'),
    });
    expect(again).toEqual(meta);
  }, 120_000);
});

const fake = (idleFrames: number, anims: Record<string, number>): Manifest => {
  const a = (frames: number) => ({
    frames,
    fps: 24,
    durationMs: Math.round((frames * 1000) / 24),
  });
  return {
    version: 'v',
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
    const anims = { idle: { frames: 48, fps: 24 }, a: { frames: 24, fps: 24 } };
    expect(model.frameAt(state, anims, ea.startAt + 1)).toEqual({
      name: 'a',
      i: 0,
    });
    expect(model.frameAt(state, anims, ea.endAt + 1)).toEqual({
      name: 'idle',
      i: 10,
    });
    expect(model.frameAt(state, anims, ea.endAt - 1)).toEqual({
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

  async function start(
    dir: string,
    purchases?: {
      core: <T>(path: string, body?: unknown) => Promise<T>;
      channelId: string;
    },
  ) {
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
      labDir: LAB_DIR,
      ...(purchases ? { purchases } : {}),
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

  it('bakes the placeholders, serves the pages and the bake behind the token, keeps the settings', async () => {
    const dir = await tmp();
    const { origin, token, api } = await start(dir);
    expect(runtime!.urls().front).toMatch(
      /^http:\/\/localhost:\d+\/dragon\/player\.html\?layer=front#[a-f0-9]{32}$/,
    );
    const st = await api('/api/dragon/state');
    expect(st.body.bake.state).toBe('ready');
    expect(st.body.assets.placeholders).toBe(true);
    expect(
      st.body.bake.animations.map((a: any) => [a.name, a.frames, a.fps]),
    ).toEqual([
      ['idle', 4, 30],
      ['rotation', 6, 30],
    ]);
    expect(st.body.webcam).toEqual({ x: 456, y: 321, w: 1022, h: 575 });
    const key = st.body.bake.key as string;
    expect((await fetch(`${origin}/dragon/bake/${key}/meta.json`)).status).toBe(
      403,
    );
    const meta = await (
      await fetch(`${origin}/dragon/bake/${key}/meta.json?t=${token}`)
    ).json();
    expect(meta.key).toBe(key);
    // fetch inflates the gzip on the fly, like the OBS browser.
    const un = await fetch(`${origin}/dragon/bake/${key}/un.bin?t=${token}`);
    expect(un.headers.get('content-encoding')).toBe('gzip');
    const g = meta.files.un;
    expect((await un.arrayBuffer()).byteLength).toBe(g.w * g.h * g.n * 4);
    expect(
      (await fetch(`${origin}/dragon/bake/0123456789abcdef/un.bin?t=${token}`))
        .status,
    ).toBe(404);
    expect(
      (await fetch(`${origin}/dragon/bake/${key}/zz.bin?t=${token}`)).status,
    ).toBe(404);
    for (const f of ['player.html', 'player.js', 'model.js', 'render.js'])
      expect((await fetch(`${origin}/dragon/${f}`)).status).toBe(200);
    expect((await fetch(`${origin}/api/dragon/state`)).status).toBe(403);

    for (const bad of [
      { look: { color1: 'red' } },
      { look: { speed: 400 } },
      { look: { glow: 3 } },
      { frame: { thickness: 10 } },
      { frame: { enabled: 'yes' } },
      { place: { scale: 5 } },
      { auto: { minS: 600, maxS: 60 } },
      { auto: { events: ['follow', 'nope'] } },
      { links: { rotation: { entries: [], resume: 1 } } },
      { assetsDir: 'relatif' },
    ])
      expect(
        (await api('/api/dragon/settings', bad)).status,
        JSON.stringify(bad),
      ).toBe(400);
    await api('/api/dragon/settings', {
      look: { color1: '#FF0000', color2: '#ffffff', speed: 150 },
    });
    await api('/api/dragon/settings', {
      frame: { thickness: 2.5, intensity: 120 },
    });
    await api('/api/dragon/settings', { place: { x: 100, y: 50, scale: 80 } });
    const after = await api('/api/dragon/settings', {
      auto: { events: ['follow', 'raid'] },
    });
    expect(after.body.settings.look).toEqual({
      color1: '#ff0000',
      color2: '#ffffff',
      line: '#ffffff',
      speed: 150,
      mode: 'gradient',
    });
    expect(after.body.settings.frame).toEqual({
      enabled: true,
      thickness: 2.5,
      intensity: 120,
      speed: 100,
      color1: '#7dede3',
      color2: '#db93ff',
      mode: 'gradient',
    });

    // Presets and a whole combination applied at once: the colours change, with the fade the pages follow.
    const palette = {
      color1: '#112233',
      color2: '#445566',
      line: '#ffeedd',
      mode: 'solid',
      frame1: '#00ff00',
      frame2: '#0000ff',
      frameMode: 'gradient',
    };
    expect(
      (await api('/api/dragon/settings', { presets: [{ name: '', palette }] }))
        .status,
    ).toBe(400);
    expect(
      (
        await api('/api/dragon/settings', {
          presets: [{ name: 'Nuit', palette }],
        })
      ).body.settings.presets,
    ).toEqual([{ name: 'Nuit', palette }]);
    expect(
      (
        await api('/api/dragon/palette', {
          palette: { ...palette, line: 'red' },
        })
      ).status,
    ).toBe(400);
    const applied = await api('/api/dragon/palette', { palette });
    expect(applied.body.settings.look).toMatchObject({
      color1: '#112233',
      mode: 'solid',
      speed: 150,
    });
    expect(applied.body.settings.frame).toMatchObject({
      color1: '#00ff00',
      color2: '#0000ff',
      thickness: 2.5,
    });
    const page = runtime!.pageState();
    expect(page.fade).toMatchObject({
      from: { color1: '#ff0000', frame1: '#7dede3' },
      ms: 2000,
    });
    // Half-way through the fade the dragon is between the two colours; a solid colour is its colour 1 twice.
    const meta1 = {
      clips: { idle: [{ f: 0, b: 0, u: 0 }] },
      cam: [456, 321, 1022, 575],
    };
    const mid = model.frameState(page, meta1, page.fade!.at + 1000, 'front');
    const end = model.frameState(page, meta1, page.fade!.at + 5000, 'front');
    const lab = model.oklab(model.hexRgb('#112233'));
    expect(end.c1[0]).toBeCloseTo(lab[0], 5);
    expect(end.c2).toEqual(end.c1);
    expect(mid.c1[0]).toBeGreaterThan(end.c1[0]);
    expect(mid.line[2]).toBeCloseTo((1 + 0xdd / 255) / 2, 2);
    expect(after.body.webcam).toEqual({ x: 100, y: 50, w: 817.6, h: 460 });

    // The extension's preview kit: one frame of the bake, every part sized as its shape says.
    const kit = (await runtime!.previewKit())!;
    const kb = gunzipSync(kit.data);
    const hl = kb.readUInt32LE(0);
    const head = JSON.parse(kb.subarray(4, 4 + hl).toString()) as {
      meta: {
        files: Record<
          string,
          { fmt: string; w: number; h?: number; n?: number; heights?: number[] }
        >;
        clips: { idle: unknown[] };
        front: unknown[];
      };
      parts: { name: string; bytes: number }[];
    };
    expect(head.meta.clips.idle).toHaveLength(1);
    expect(head.meta.front).toHaveLength(1);
    const bpp: Record<string, number> = { r8: 1, rg8: 2, rgba8: 4 };
    for (const p of head.parts) {
      const f = head.meta.files[p.name]!;
      const px = f.heights
        ? f.w * f.heights.reduce((a, b) => a + b, 0)
        : f.w * f.h! * f.n!;
      expect(p.bytes).toBe(px * bpp[f.fmt]!);
    }
    expect(kb.length).toBe(
      4 + hl + head.parts.reduce((a, p) => a + p.bytes, 0),
    );
    expect(head.parts.map((p) => p.name)).toEqual(
      expect.arrayContaining(['fb', 'fm', 'un']),
    );
    // Optional fields (09/12): Studio's frame and pulse; no placement while linked.
    const kitMeta = head.meta as unknown as Record<string, unknown>;
    expect(kitMeta.style).toEqual({
      thickness: 2.5,
      intensity: 120,
      frameSpeed: 100,
      speed: 150,
    });
    expect(kitMeta.rel).toBeUndefined();
    // Dissociated: the dragon's offset and scale in webcam units; the kit is built again.
    await api('/api/dragon/settings', {
      place: { linked: false, w: 511, h: 287.5, dx: 10, dy: -5, dscale: 40 },
    });
    const kit2 = (await runtime!.previewKit())!;
    expect(kit2.data.equals(kit.data)).toBe(false);
    const kb2 = gunzipSync(kit2.data);
    const meta2 = JSON.parse(
      kb2.subarray(4, 4 + kb2.readUInt32LE(0)).toString(),
    ).meta;
    expect(meta2.rel).toEqual({ dx: 20, dy: -10, k: 0.8, ratio: 0.5626 });
    await api('/api/dragon/settings', { place: { linked: true } });

    // A restarted Studio finds everything again (same URLs, same settings, the bake from its cache).
    runtime!.stop();
    const again = await DragonRuntime.create({
      origin,
      dir,
      playerDir: PLAYER_DIR,
      labDir: LAB_DIR,
    });
    await again.reload();
    expect(again.settings.place).toMatchObject({
      x: 100,
      y: 50,
      scale: 80,
      linked: true,
    });
    expect(again.settings.auto.events).toEqual(['follow', 'raid']);
    // The presets and the last colours applied (by Studio or a viewer) survive too.
    expect(again.settings.presets).toEqual([{ name: 'Nuit', palette }]);
    expect(again.settings.look).toMatchObject({
      color1: '#112233',
      mode: 'solid',
    });
    expect(again.settings.frame).toMatchObject({
      color1: '#00ff00',
      color2: '#0000ff',
    });
    expect(again.pageState()).toMatchObject({
      look: again.settings.look,
      frame: again.settings.frame,
      bake: { key },
    });
    expect(again.urls().front).toBe(runtime!.urls().front);
    again.stop();
  }, 120_000);

  it('viewers’ paid colours: taken from the Core only while the OBS source is connected, applied, reported', async () => {
    const palette = {
      color1: '#112233',
      color2: '#445566',
      line: '#ffeedd',
      mode: 'gradient',
      frame1: '#00ff00',
      frame2: '#0000ff',
      frameMode: 'solid',
    };
    const calls: [string, any][] = [];
    const queue = [
      { activity_id: 'a1', result: { palette, by: 'Viewer A' } },
      { activity_id: 'a2', result: { palette: { color1: 'nope' } } },
    ];
    const kitParts: any[] = [];
    const core = async <T>(path: string, body?: unknown) => {
      if (path.endsWith('/viewer-state')) return { state: {} } as T;
      if (path.endsWith('/admin/kit')) {
        kitParts.push((body as { input: unknown }).input);
        return {} as T;
      }
      calls.push([path, body]);
      return (
        path.endsWith('/claim') ? { items: queue.splice(0, 1) } : {}
      ) as T;
    };
    const dir = await tmp();
    const { origin, token } = await start(dir, { core, channelId: '42' });
    // No OBS source: nothing is taken (the Core refunds a request nobody applied).
    await runtime!.takePurchases();
    expect(calls).toEqual([]);
    const ac = new AbortController();
    // The stream is read to its end: an unread response is closed by the runtime when it is collected.
    const stream = await fetch(
      `${origin}/dragon/events?t=${token}&layer=front`,
      { signal: ac.signal },
    );
    const reader = stream.body!.getReader();
    void (async () => {
      try {
        while (!(await reader.read()).done);
      } catch {
        /* aborted at the end of the test */
      }
    })();
    // (Studio's own timer may take a request too: the test waits for the reports, whoever asked.)
    await runtime!.takePurchases();
    await vi.waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(2));
    expect(calls.slice(0, 2).map((c) => c[0])).toEqual([
      '/v1/lab/modules/42/dragon/claim',
      '/v1/lab/modules/42/dragon/report',
    ]);
    expect(calls[1]![1]).toMatchObject({ activity_id: 'a1', status: 'done' });
    expect(runtime!.settings.look).toMatchObject({ color1: '#112233' });
    expect(runtime!.settings.frame).toMatchObject({ mode: 'solid' });
    expect(runtime!.lastPurchase?.by).toBe('Viewer A');
    // The extension's preview kit went to the Core first, whole, in parts of at most 40 000 characters.
    expect(kitParts.length).toBe(kitParts[0].total);
    expect(kitParts.every((k) => k.data.length <= 40_000)).toBe(true);
    expect(
      Buffer.from(kitParts.map((k) => k.data).join(''), 'base64').equals(
        (await runtime!.previewKit())!.data,
      ),
    ).toBe(true);
    // A request Studio cannot read is reported failed: the Core refunds it.
    await runtime!.takePurchases();
    await vi.waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(4));
    expect(calls[3]![1]).toMatchObject({ activity_id: 'a2', status: 'failed' });
    expect(runtime!.settings.look).toMatchObject({ color1: '#112233' });
    ac.abort();
  }, 120_000);

  it('presets: save, apply, rename, update, delete; kept after a restart', async () => {
    const dir = await tmp();
    const { origin, api } = await start(dir);
    const pal = (c: string) => ({
      color1: c,
      color2: '#000000',
      line: '#ffffff',
      mode: 'gradient',
      frame1: c,
      frame2: '#ffffff',
      frameMode: 'solid',
    });
    const put = async (presets: unknown) =>
      api('/api/dragon/settings', { presets });
    // Saved from the screen: the current combination under a name (the whole list is sent back each time).
    expect(
      (await put([{ name: 'Glace perso', palette: pal('#a0e0ff') }])).status,
    ).toBe(200);
    await put([
      { name: 'Glace perso', palette: pal('#a0e0ff') },
      { name: 'Braise', palette: pal('#ff6020') },
    ]);
    // Applied in one click: the colours glide there in 2 s.
    const applied = await api('/api/dragon/palette', {
      palette: pal('#ff6020'),
    });
    expect(applied.body.settings.look.color1).toBe('#ff6020');
    expect(runtime!.pageState().fade?.ms).toBe(2000);
    // Renamed, updated with other colours, a name taken twice refused (any case), one deleted.
    expect(
      (
        await put([
          { name: 'braise', palette: pal('#a0e0ff') },
          { name: 'Braise', palette: pal('#ff6020') },
        ])
      ).status,
    ).toBe(400);
    await put([
      { name: 'Glace douce', palette: pal('#a0e0ff') },
      { name: 'Braise', palette: pal('#ff6020') },
    ]);
    await put([
      { name: 'Glace douce', palette: pal('#a0e0ff') },
      { name: 'Braise', palette: pal('#cc2200') },
    ]);
    const last = await put([{ name: 'Braise', palette: pal('#cc2200') }]);
    expect(last.body.settings.presets).toEqual([
      { name: 'Braise', palette: pal('#cc2200') },
    ]);
    // 40 at most.
    expect(
      (
        await put(
          Array.from({ length: 41 }, (_, i) => ({
            name: `P${i}`,
            palette: pal('#ffffff'),
          })),
        )
      ).status,
    ).toBe(400);
    runtime!.stop();
    const again = await DragonRuntime.create({
      origin,
      dir,
      playerDir: PLAYER_DIR,
      labDir: LAB_DIR,
    });
    expect(again.settings.presets).toEqual([
      { name: 'Braise', palette: pal('#cc2200') },
    ]);
    expect(again.settings.look.color1).toBe('#ff6020');
    again.stop();
  }, 120_000);

  it('« bouts du corps »: only a cut end the webcam no longer hides, outside the mask, uncovered by the head', async () => {
    // A tiny bake: a body bar from the left into the drawn-for webcam, outlined on top, bottom and left, cut (no outline)
    // at its right end, inside the webcam. In the rotation, the head covers that end.
    const dir = await mkdtemp(join(tmpdir(), 'dragon-cut-'));
    try {
      const [bw, bh] = [400, 60];
      const bb = new Uint8Array(bw * bh * 2);
      for (let y = 0; y < bh; y++)
        for (let x = 0; x < bw; x++) {
          const i = (y * bw + x) * 2;
          bb[i + 1] = 255; // fill
          if (y < 2 || y >= bh - 2 || x < 2) bb[i] = 255; // outline, not on the cut end
        }
      const fb = new Uint8Array(30 * 80 * 2).map((_, i) => (i % 2 ? 255 : 0));
      await writeFile(join(dir, 'bb.bin'), gzipSync(bb));
      await writeFile(join(dir, 'fb.bin'), gzipSync(fb));
      const meta = {
        cam: AUTHORED_CAM,
        files: {
          bb: { fmt: 'rg8', w: bw, heights: [bh] },
          fb: { fmt: 'rg8', w: 30, heights: [80] },
        },
        back: [{ box: [300, 500, bw, bh], page: 0, at: [0, 0], eye: null }],
        front: [{ box: [690, 490, 30, 80], page: 0, at: [0, 0], eye: null }],
        clips: {
          idle: [{ f: -1, b: 0, u: 0, len: 0, win: 0 }],
          rotation: [{ f: 0, b: 0, u: 0, len: 0, win: 0 }],
        },
      } as unknown as Parameters<typeof buildCutMap>[0];
      const cuts = await buildCutMap(meta, dir);
      // The cut end only: the column x = 699, less the 2 px near the outlined corners; the head covers it in the rotation.
      expect(cuts.get('-1:0')!.length / 2).toBe(52);
      expect(cuts.get('0:0')!.length).toBe(0);
      const place = {
        x: 456,
        y: 321,
        scale: 100,
        linked: false,
        w: 1022,
        h: 575,
        lock: true,
        dx: 0,
        dy: 0,
        dscale: 100,
      };
      const at = (p: Partial<typeof place>) =>
        revealOf(meta, cuts, layoutOf({ ...place, ...p }, AUTHORED_CAM));
      const frames = (r: ReturnType<typeof revealOf>) =>
        r.clips.map((c) => [c.name, c.frames, c.total]);
      // Antoni's placement (456, 321, 100 %), linked or dissociated as drawn: nothing.
      for (const r of [
        at({}),
        at({ linked: true }),
        at({ dx: -10 }), // the end moves, still behind the webcam
      ]) {
        expect(frames(r)).toEqual([
          ['idle', 0, 1],
          ['rotation', 0, 1],
        ]);
        expect(r.zones).toEqual([]);
      }
      // The dragon shifted far from its frame, or a webcam too small: the cut end shows (not where the head covers it).
      for (const [r, side] of [
        [at({ dx: -400 }), 'left'],
        [at({ w: 200, h: 112.5 }), 'right'],
      ] as const) {
        expect(frames(r)).toEqual([
          ['idle', 1, 1],
          ['rotation', 0, 1],
        ]);
        expect(r.zones).toHaveLength(1);
        const [zx, , zw] = r.zones[0]!;
        const cam = layoutOf({ ...place }, AUTHORED_CAM).cam;
        if (side === 'left') expect(zx + zw).toBeLessThan(cam[0]);
        else expect(zx).toBeGreaterThan(456 + 200 - 3);
      }
      // Right at the edge of the mask (within its anti-aliased pixel): not counted.
      expect(frames(at({ w: 699.5 + 3 - 456 + 0.5 }))[0]).toEqual([
        'idle',
        0,
        1,
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('placement: older settings stay linked and draw as before; dissociated, the mask follows the real webcam', async () => {
    const dir = await tmp();
    // Settings saved before the dissociation existed (Studio 0.1.49).
    await writeFile(
      join(dir, 'settings.json'),
      JSON.stringify({ place: { x: 100, y: 50, scale: 80 } }),
    );
    const { api } = await start(dir);
    const r = runtime!;
    expect(r.settings.place).toEqual({
      x: 100,
      y: 50,
      scale: 80,
      linked: true,
      w: 1022,
      h: 575,
      lock: true,
      dx: 0,
      dy: 0,
      dscale: 100,
    });
    // Linked: exactly the page's own placement (pixel for pixel as before), the frame state unchanged by the layout.
    const page = r.pageState();
    const pl = model.placement(page.place, AUTHORED_CAM);
    expect(page.layout).toEqual({ xf: [pl.tx, pl.ty, pl.k], cam: pl.cam });
    const meta = { cam: AUTHORED_CAM, clips: { idle: [{ f: 0, b: 0, u: 0 }] } };
    const t = Date.UTC(2026, 11, 9, 12);
    const plain = model.frameState(
      { ...page, layout: undefined },
      meta,
      t,
      'front',
    );
    expect({ ...plain, ...page.layout }).toEqual(plain);
    expect((await api('/api/dragon/state')).body.reveal).toBeNull();

    // Dissociated: the webcam and its frame on their own rectangle, the dragon from the webcam's corner at its scale.
    for (const bad of [
      { linked: 'no' },
      { w: 10 },
      { dscale: 500 },
      { dx: 9000 },
    ])
      expect((await api('/api/dragon/settings', { place: bad })).status).toBe(
        400,
      );
    let st = await api('/api/dragon/settings', {
      place: {
        linked: false,
        w: 800,
        h: 450,
        dx: 10,
        dy: -5,
        dscale: 78.3,
      },
    });
    expect(st.body.webcam).toEqual({ x: 100, y: 50, w: 800, h: 450 });
    const lay = r.pageState().layout;
    expect(lay.cam).toEqual([100, 50, 800, 450]);
    expect(lay.xf[2]).toBeCloseTo(0.783, 6);
    // The drawn-for webcam's corner lands 10, -5 px from the real one.
    expect(456 * lay.xf[2] + lay.xf[0]).toBeCloseTo(110, 6);
    expect(321 * lay.xf[2] + lay.xf[1]).toBeCloseTo(45, 6);
    // What the page draws: the dragon at its own transform, the body masked by the real webcam (the frame around it).
    const fs = { ...model.frameState(page, meta, t, 'front'), ...lay };
    expect(fs.cam).toEqual([100, 50, 800, 450]);

    // Warnings, from the bake. The placeholder body continues behind the webcam near its corners, outlined all round:
    // no cut end, so no warning whatever the placement (the cut ends themselves: the test below).
    const reveal = async (place: Record<string, unknown>) =>
      (await api('/api/dragon/settings', { place })).body.reveal;
    st = await api('/api/dragon/settings', {
      place: { w: 1022, h: 575, dx: 0, dy: 0, dscale: 100 },
    });
    expect(
      st.body.reveal.clips.map((c: any) => [c.name, c.frames, c.total]),
    ).toEqual([
      ['idle', 0, 4],
      ['rotation', 0, 6],
    ]);
    expect(st.body.reveal.zones).toEqual([]);
    for (const place of [
      { dscale: 85, dx: 77, dy: 43 },
      { dscale: 125, dx: -128, dy: -72 },
      { dscale: 100, dx: 0, dy: 0, w: 800, h: 450 },
    ])
      expect((await reveal(place)).zones).toEqual([]);
    // Linked again: the placement before the dissociation, nothing to warn about.
    st = await api('/api/dragon/settings', { place: { linked: true } });
    expect(st.body.webcam).toEqual({ x: 100, y: 50, w: 817.6, h: 460 });
    expect(st.body.reveal).toBeNull();
    expect(layoutOf(r.settings.place, AUTHORED_CAM)).toEqual(
      r.pageState().layout,
    );
  }, 120_000);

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
    expect(states[0]).toMatchObject({
      enabled: true,
      idle: 'idle',
      fps: { idle: 30, rotation: 30 },
    });
    expect(states[0].bake.key).toMatch(/^[a-f0-9]{16}$/);
    expect((await api('/api/dragon/state')).body.sources).toEqual({
      front: 0,
      back: 1,
    });
    expect((await api('/api/dragon/rotate', {})).status).toBe(200);
    await next();
    expect(states.at(-1).timeline).toHaveLength(1);
    await api('/api/dragon/settings', { enabled: false });
    await next();
    expect(states.at(-1).enabled).toBe(false);
    expect((await api('/api/dragon/rotate', {})).status).toBe(409);
    ac.abort();
  }, 120_000);

  it('turns on chosen alerts, never piles up, events before chance', async () => {
    const dir = await tmp();
    await start(dir);
    const r = runtime!;
    const by = () => r.director.timeline.map((e) => e.by);
    r.onAlert('bits'); // every family by default
    expect(by()).toEqual(['twitch:bits']);
    r.director.stopAnimations();
    r.settings = {
      ...r.settings,
      auto: { ...r.settings.auto, events: ['follow'] },
    };
    r.onAlert('raid');
    r.onAlert('unknown');
    expect(by()).toEqual([]);
    // A burst of follows: one turn, plus at most one waiting once it plays.
    for (let i = 0; i < 10; i++) r.onAlert('follow');
    expect(by()).toEqual(['twitch:follow']);
    const first = r.director.timeline[0]!;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(first.startAt + 1);
    for (let i = 0; i < 10; i++) r.onAlert('follow');
    expect(by()).toEqual(['twitch:follow', 'twitch:follow']);
    vi.useRealTimers();
    r.director.stopAnimations();
    // Chance only when nothing plays; an event takes the place of a chance turn not started yet.
    expect(r.rotate('spontane', 0)).not.toHaveProperty('skipped');
    expect(r.rotate('spontane', 0)).toEqual({ skipped: true });
    r.onAlert('follow');
    expect(by()).toEqual(['twitch:follow']);
    r.director.stopAnimations();
    // Disabled: nothing.
    r.settings = { ...r.settings, enabled: false };
    r.onAlert('follow');
    expect(by()).toEqual([]);
  }, 120_000);
});

describe('page model', () => {
  const anims = { idle: { frames: 4, fps: 4 }, a: { frames: 2, fps: 4 } };
  const state = {
    enabled: true,
    idle: 'idle',
    idleEpoch: 0,
    timeline: [{ name: 'a', startAt: 5000, endAt: 5500 }],
  };

  it('derives the same frame from the time: idle loop, animation, idle again from its end', () => {
    expect(model.frameAt(state, anims, 250)).toEqual({ name: 'idle', i: 1 });
    expect(model.frameAt(state, anims, 1100)).toEqual({ name: 'idle', i: 0 });
    expect(model.frameAt(state, anims, 5260)).toEqual({ name: 'a', i: 1 });
    expect(model.frameAt(state, anims, 5500)).toEqual({ name: 'idle', i: 0 });
    expect(model.frameAt(state, anims, 5760)).toEqual({ name: 'idle', i: 1 });
    expect(model.frameAt({ ...state, enabled: false }, anims, 0)).toBeNull();
    // Both sources quantise the clock to the same 30 i/s tick.
    expect(model.tickOf(1000)).toBe(30);
    expect(model.tickOf(1000 - 1)).toBe(29);
  });

  it('phase lock: ticks keep two OBS frames each when the callbacks drift onto a tick edge, on both sources', () => {
    // 60 i/s callbacks that sit on a tick edge with ±1.5 ms of jitter, drifting slowly: the worst case seen in OBS.
    const run = (locked: boolean) => {
      const front = model.createPhaseLock();
      const back = model.createPhaseLock();
      const shown: number[] = [];
      let apart = 0;
      let seed = 7;
      const rnd = () =>
        ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 3;
      for (let k = 0; k < 60 * 120; k++) {
        const t = 1_797_000_000_000 + k * (1000 / 60) * 1.00004;
        const plan = locked ? front.measure(Math.round(t + rnd())) : null;
        if (plan) back.plan(plan);
        const a = front.tick(Math.round(t + rnd()));
        const b = back.tick(Math.round(t + rnd()));
        if (k > 300 && a !== b) apart++;
        if (k > 300) shown.push(a);
      }
      // Ticks not shown for exactly two callbacks (a skipped tick counts too).
      let uneven = 0;
      for (let i = 0, j = 0; i < shown.length; i = j) {
        while (j < shown.length && shown[j] === shown[i]) j++;
        if (j - i !== 2 || (i > 0 && shown[i]! - shown[i - 1]! !== 1)) uneven++;
      }
      return { uneven, apart };
    };
    expect(run(false).uneven).toBeGreaterThan(200);
    const locked = run(true);
    expect(locked.uneven).toBeLessThanOrEqual(4);
    expect(locked.apart).toBe(0);
  });

  it('placement: dragon, frame and webcam move and scale together', () => {
    const cam = [456, 321, 1022, 575];
    expect(model.placement({ x: 456, y: 321, scale: 100 }, cam)).toEqual({
      k: 1,
      tx: 0,
      ty: 0,
      cam,
    });
    const p = model.placement({ x: 100, y: 50, scale: 50 }, cam);
    expect(p).toEqual({
      k: 0.5,
      tx: 100 - 228,
      ty: 50 - 160.5,
      cam: [100, 50, 511, 287.5],
    });
    // The webcam's corner in the drawing lands on the OBS webcam's corner.
    expect(cam[0]! * p.k + p.tx).toBe(100);
  });

  it('frame state: the record of the frame, the colours, the waves sped up, the passes of each source', () => {
    const meta = {
      cam: [456, 321, 1022, 575],
      clips: { idle: [{ f: 0, b: 0, u: 0 }], rotation: [{ f: 1, b: 1, u: 1 }] },
    };
    const s = {
      enabled: true,
      idle: 'idle',
      idleEpoch: 0,
      timeline: [],
      fps: { idle: 30 },
      look: {
        color1: '#ffffff',
        color2: '#000000',
        line: '#ffffff',
        speed: 200,
      },
      frame: { enabled: false, thickness: 2, intensity: 50, speed: 100 },
      place: { x: 456, y: 321, scale: 100 },
    };
    const t = Date.UTC(2026, 11, 8, 10, 0, 5);
    const f = model.frameState(s, meta, t, 'back');
    expect(f.rec).toEqual({ f: 0, b: 0, u: 0 });
    expect(f.time).toBeCloseTo(5, 6);
    expect(f.itime).toBeCloseTo(10, 6);
    expect(f.c1[0]).toBeCloseTo(1, 3);
    expect(f.c2[0]).toBeCloseTo(0, 3);
    expect(f.frame).toEqual({
      on: false,
      thickness: 2,
      intensity: 0.5,
      speed: 1,
    });
    expect(f.passes).toEqual([]);
    // One OBS source: the body (hidden where the webcam is) then the head, the tail and the frame, in one canvas.
    expect(model.frameState(s, meta, t, 'front').passes).toEqual([
      'body',
      'front',
    ]);
    expect(model.frameState(s, meta, t, 'preview').passes).toEqual([
      'back',
      'cam',
      'front',
    ]);
    expect(
      model.frameState({ ...s, enabled: false }, meta, t, 'front'),
    ).toBeNull();
  });
});
