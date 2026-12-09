import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EmoteCatalog } from '../src/chatbox/emotes.js';
import { ChatboxHost } from '../src/chatbox/host.js';
import { ChatboxStore } from '../src/chatbox/store.js';

// Chatbox Raptoru — the real chat's stability in Studio (docs/CHATBOX.md § 5.1): the Core's stream opened for the live
// pages, resumed after a cut from Studio's cursor, reset when the Core restarted (also what a restarted Studio gets:
// the Core's chat as it stands), never a message twice, the command catalogue read from the Core.

let dir: string;
let server: Server;
let host: ChatboxHost;
let store: ChatboxStore;
let base: string;
const opened: {
  path: string;
  push: (block: string) => void;
  end: () => void;
}[] = [];

const message = (id: string) => ({
  id,
  at: 1,
  user: {
    id: '42',
    login: 'mimi',
    name: 'Mimi',
    color: null,
    badges: [],
    staff: null,
  },
  fragments: [{ t: 'text', text: `message ${id}` }],
});

beforeEach(async () => {
  opened.length = 0;
  dir = await mkdtemp(join(tmpdir(), 'raptoru-chatbox-up-'));
  store = await ChatboxStore.open(dir);
  host = new ChatboxHost({
    store,
    emotes: { emotes: [], version: 1, status: {} } as unknown as EmoteCatalog,
    dir: join(import.meta.dirname, '..', 'chatbox-player'),
    origin: 'http://127.0.0.1:1',
    build: 'b',
    guard: () => null,
    core: {
      channelId: '900100',
      call: (async () => ({
        commands: [
          {
            key: 'module:rb',
            label: 'Random Ban',
            module: 'Random Ban',
            words: ['rb'],
            source: 'module',
            enabled: true,
          },
        ],
      })) as never,
      events: async (path, signal) => {
        const enc = new TextEncoder();
        let ctl!: ReadableStreamDefaultController<Uint8Array>;
        const body = new ReadableStream<Uint8Array>({
          start: (c) => void (ctl = c),
        });
        signal.addEventListener('abort', () => ctl.close());
        opened.push({
          path,
          push: (b) => ctl.enqueue(enc.encode(`${b}\n\n`)),
          end: () => ctl.close(),
        });
        return new Response(body);
      },
    },
  });
  server = createServer(async (req, res) => {
    if (
      !(await host.handle(
        req,
        res,
        new URL(req.url ?? '/', 'http://127.0.0.1'),
      ))
    )
      res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  host.stop();
  await new Promise((r) => server.close(r));
  await rm(dir, { recursive: true, force: true });
});

function page() {
  const ac = new AbortController();
  const events: {
    event: string;
    data: { messages?: { id: string }[]; message?: { id: string } };
  }[] = [];
  void (async () => {
    const r = await fetch(
      `${base}/chatbox/events?t=${store.token}&profile=react`,
      { signal: ac.signal },
    );
    const reader = r.body!.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader
        .read()
        .catch(() => ({ value: undefined, done: true }));
      if (done) return;
      buf += dec.decode(value, { stream: true });
      for (let i; (i = buf.indexOf('\n\n')) >= 0;) {
        const chunk = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const ev = /^event: (.+)$/m.exec(chunk)?.[1];
        const data = /^data: (.+)$/m.exec(chunk)?.[1];
        if (ev && data) events.push({ event: ev, data: JSON.parse(data) });
      }
    }
  })();
  return { events, close: () => ac.abort() };
}

const until = async (fn: () => boolean, ms = 4000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
};

describe('chatbox: the real chat from the Core', () => {
  it('opens for a live page, resets from the Core, never shows a message twice, resumes after a cut, resets after a Core restart', async () => {
    const p = page();
    await until(() => opened.length === 1);
    expect(opened[0]!.path).toBe(
      '/v1/lab/chatbox/900100/events?boot=&after=-1',
    );
    // A restarted Studio (or a first start): the Core's chat as it stands.
    opened[0]!.push(
      `event: hello\ndata: ${JSON.stringify({ boot: 'core-1', cursor: 5 })}`,
    );
    opened[0]!.push(
      `event: reset\ndata: ${JSON.stringify({ cursor: 5, messages: [message('m1')] })}`,
    );
    await until(() =>
      p.events.some(
        (e) => e.event === 'history' && e.data.messages?.[0]?.id === 'm1',
      ),
    );
    // The same event twice (a redelivery): shown once.
    const ev = `event: chatbox\ndata: ${JSON.stringify({ seq: 6, type: 'msg', message: message('m2') })}`;
    opened[0]!.push(ev);
    opened[0]!.push(ev);
    await until(() => p.events.some((e) => e.event === 'msg'));
    await new Promise((r) => setTimeout(r, 100));
    expect(
      p.events.filter((e) => e.event === 'msg').map((e) => e.data.message!.id),
    ).toEqual(['m2']);
    // A cut: Studio comes back where it stopped (boot + cursor).
    opened[0]!.end();
    await until(() => opened.length === 2);
    expect(opened[1]!.path).toBe(
      '/v1/lab/chatbox/900100/events?boot=core-1&after=6',
    );
    // The Core restarted meanwhile: a reset replaces the live history.
    opened[1]!.push(
      `event: hello\ndata: ${JSON.stringify({ boot: 'core-2', cursor: 0 })}`,
    );
    opened[1]!.push(
      `event: reset\ndata: ${JSON.stringify({ cursor: 0, messages: [message('m3')] })}`,
    );
    await until(
      () =>
        p.events.filter((e) => e.event === 'history').at(-1)?.data.messages?.[0]
          ?.id === 'm3',
    );
    p.close();
  });

  it('closes the Core stream when the last live page leaves; the demo preview never opens it', async () => {
    const demo = new AbortController();
    void fetch(
      `${base}/chatbox/events?t=${store.token}&profile=react&feed=demo`,
      { signal: demo.signal },
    ).catch(() => {});
    await new Promise((r) => setTimeout(r, 150));
    expect(opened).toHaveLength(0);
    const p = page();
    await until(() => opened.length === 1);
    p.close();
    await until(
      () => !host.upstream!.connected && host.view().live.pages === 0,
    );
    demo.abort();
  });

  it('reads the command catalogue from the Core (Studio shows it, the rules use it)', async () => {
    await host.refreshCatalog(true);
    expect(host.view().commands.map((c) => c.key)).toEqual(['module:rb']);
  });
});

// « Vider la Chatbox » (docs/CHATBOX.md § 6.6). Cause of the old messages seen again: the Core keeps the last 200
// messages in memory for days (no time bound) and hands them to every Studio that starts (`reset`); Studio keeps its
// own copy while it runs and replays it to every OBS source that (re)loads (« shutdown when hidden »).
const at = (id: string, t: number) => ({ ...message(id), at: t });
const lastHistory = (p: ReturnType<typeof page>) =>
  p.events
    .filter((e) => e.event === 'history')
    .at(-1)
    ?.data.messages?.map((m) => m.id);
const HOUR = 3600_000;

async function openWith(messages: ReturnType<typeof at>[]) {
  const p = page();
  await until(() => opened.length === 1);
  opened[0]!.push(
    `event: hello\ndata: ${JSON.stringify({ boot: 'core-1', cursor: 5 })}`,
  );
  opened[0]!.push(
    `event: reset\ndata: ${JSON.stringify({ cursor: 5, messages })}`,
  );
  await until(() => lastHistory(p)?.length === messages.length);
  return p;
}

describe('chatbox: clearing the display', () => {
  it('reproduces the report: a reloaded OBS source gets the previous live from the Core again (no clear, no live info)', async () => {
    const p = await openWith([at('yesterday', Date.now() - 20 * HOUR)]);
    p.close();
    await until(() => host.view().live.pages === 0);
    const again = page();
    await until(() => lastHistory(again) !== undefined);
    expect(lastHistory(again)).toEqual(['yesterday']);
    again.close();
  });

  it('a new live clears what was sent before its start, once; a reloaded source and a restarted Studio never show it again', async () => {
    const start = Date.now() - 60_000;
    const p = await openWith([
      at('yesterday', Date.now() - 20 * HOUR),
      at('now', Date.now() - 1000),
    ]);
    const live = { streamId: 's-1', startedAt: new Date(start).toISOString() };
    opened[0]!.push(`event: live\ndata: ${JSON.stringify(live)}`);
    await until(() => lastHistory(p)?.join() === 'now');
    expect(store.state.display).toMatchObject({
      clearedAt: start,
      stream: 's-1',
    });
    // The same live said again (every check, a reconnection): never a second clear.
    await store.clearDisplay(0);
    opened[0]!.push(`event: live\ndata: ${JSON.stringify(live)}`);
    const before = p.events.length;
    await new Promise((r) => setTimeout(r, 100));
    expect(p.events.slice(before).some((e) => e.event === 'history')).toBe(
      false,
    );
    // A new message of the live is shown normally.
    opened[0]!.push(
      `event: chatbox\ndata: ${JSON.stringify({ seq: 6, type: 'msg', message: at('m-new', Date.now()) })}`,
    );
    await until(() => p.events.some((e) => e.event === 'msg'));
    // The OBS source reloads: only this live.
    const again = page();
    await until(() => lastHistory(again) !== undefined);
    expect(lastHistory(again)).toEqual(['now', 'm-new']);
    again.close();
    p.close();
    // Studio restarts mid-live: the same live is not cleared again (the mark is on disk).
    const reopened = await ChatboxStore.open(dir);
    expect(reopened.state.display).toMatchObject({ stream: 's-1' });
    expect(await reopened.liveStarted('s-1', Date.now())).toBe(false);
    expect(await reopened.liveStarted('s-2', Date.now())).toBe(true);
  });

  it('option off: a new live is noted but nothing is cleared (switching it on mid-live waits for the next live)', async () => {
    await host.setAutoClear(false);
    const p = await openWith([at('yesterday', Date.now() - 20 * HOUR)]);
    opened[0]!.push(
      `event: live\ndata: ${JSON.stringify({ streamId: 's-9', startedAt: new Date().toISOString() })}`,
    );
    await until(() => store.state.display.stream === 's-9');
    expect(store.state.display.clearedAt).toBe(0);
    expect(lastHistory(p)).toEqual(['yesterday']);
    expect(host.view().live.session).toMatchObject({ streamId: 's-9' });
    p.close();
  });

  it('« Vider la Chatbox »: every live page empties, nothing comes back (reload, Core reset), new messages show; the chat history elsewhere is untouched', async () => {
    const calls: string[] = [];
    const call = host.upstream!['d'].core.call;
    host.upstream!['d'].core.call = ((path: string, ...rest: unknown[]) => {
      calls.push(path);
      return (call as (...a: unknown[]) => unknown)(path, ...rest);
    }) as never;
    const p = await openWith([at('a', Date.now() - 2000), at('b', Date.now())]);
    const res = await fetch(`${base}/api/chatbox/live/clear`, {
      method: 'POST',
    });
    expect(res.status).toBe(200);
    await until(() => p.events.some((e) => e.event === 'clear'));
    // A reloaded OBS source: empty.
    const again = page();
    await until(() => lastHistory(again) !== undefined);
    expect(lastHistory(again)).toEqual([]);
    // The Core resets (Studio or Core restarted): the same messages stay away.
    opened[0]!.push(
      `event: reset\ndata: ${JSON.stringify({ cursor: 9, messages: [at('a', Date.now() - 2000)] })}`,
    );
    await new Promise((r) => setTimeout(r, 100));
    expect(lastHistory(again)).toEqual([]);
    // A new message: shown at once.
    opened[0]!.push(
      `event: chatbox\ndata: ${JSON.stringify({ seq: 10, type: 'msg', message: at('c', Date.now() + 10) })}`,
    );
    await until(() =>
      again.events.some((e) => e.event === 'msg' && e.data.message?.id === 'c'),
    );
    // Display only: nothing asked of the Core (its relay, the chat logs and the modules keep everything) and the
    // accounts seen stay listed.
    expect(calls.every((c) => c.endsWith('/catalog'))).toBe(true);
    expect(host.view().accounts.map((a) => a.login)).toContain('mimi');
    // The demonstration feed is never cleared by it.
    host.ingest('demo', { type: 'msg', message: at('demo-1', 1) as never });
    expect(host['history'].demo.map((m) => m.id)).toEqual(['demo-1']);
    again.close();
    p.close();
  });

  it('« Rafraîchir »: every live page reloads, the Core stream starts again from scratch', async () => {
    const p = await openWith([at('a', Date.now())]);
    const res = await fetch(`${base}/api/chatbox/live/refresh`, {
      method: 'POST',
    });
    expect(res.status).toBe(200);
    await until(() => p.events.some((e) => e.event === 'reload'));
    await until(() => opened.length === 2);
    expect(opened[1]!.path).toBe(
      '/v1/lab/chatbox/900100/events?boot=&after=-1',
    );
    p.close();
  });

  it('the option is saved; an invalid value is refused', async () => {
    const bad = await fetch(`${base}/api/chatbox/live/auto-clear`, {
      method: 'POST',
      body: JSON.stringify({ on: 'yes' }),
    });
    expect(bad.status).toBe(400);
    const ok = await fetch(`${base}/api/chatbox/live/auto-clear`, {
      method: 'POST',
      body: JSON.stringify({ on: false }),
    });
    expect(
      ((await ok.json()) as { live: { autoClear: boolean } }).live.autoClear,
    ).toBe(false);
    expect((await ChatboxStore.open(dir)).state.display.autoClear).toBe(false);
  });
});
