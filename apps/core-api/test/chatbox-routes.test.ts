import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatboxRelay } from '../src/chatbox/relay.js';
import {
  CHATBOX_LIVE_CHECK_MS,
  chatboxRoutes,
} from '../src/http/chatbox-routes.js';

// Chatbox Raptoru — Studio's stream says which live is on air (docs/CHATBOX.md § 6.6): `live` first (before the
// replay, so Studio's « clear at a new live » applies to it), then at every change only. Older Studios ignore it.

afterEach(() => vi.useRealTimers());

function stream(sessions: () => unknown[]) {
  const db = {
    query: vi.fn(async (sql: string) =>
      sql.includes('stream_sessions') ? sessions() : [],
    ),
  };
  const relay = new ChatboxRelay({
    db: db as never,
    clock: { now: () => new Date() },
    channelId: '83603689',
  });
  const route = chatboxRoutes({
    relay,
    channelId: '83603689',
    db: db as never,
    reserved: async () => [],
    studio: true,
  }).find((r) => r.pattern.source.includes('events'))!;
  const res = Object.assign(new EventEmitter(), {
    written: [] as string[],
    writableEnded: false,
    destroyed: false,
    writeHead: () => {},
    write(s: string) {
      this.written.push(s);
    },
  });
  const events = () =>
    res.written
      .map((b) => /^event: (.+)\ndata: (.*)$/m.exec(b))
      .filter((m) => m)
      .map((m) => ({ event: m![1], data: JSON.parse(m![2]!) }));
  const open = () =>
    route.handle({
      params: ['83603689'],
      res: res as never,
      url: new URL('http://core/x?boot=&after=-1'),
      body: undefined,
    } as never);
  return { res, events, open, relay };
}

describe('chatbox stream: the live on air', () => {
  it('says the live first, then only its changes; a database hiccup says nothing', async () => {
    vi.useFakeTimers();
    let rows: unknown[] = [];
    let fail = false;
    const s = stream(() => {
      if (fail) throw new Error('db');
      return rows;
    });
    await s.open();
    expect(s.events().map((e) => e.event)).toEqual(['live', 'hello', 'reset']);
    expect(s.events()[0]!.data).toBeNull();
    await vi.advanceTimersByTimeAsync(CHATBOX_LIVE_CHECK_MS * 2);
    expect(s.events().filter((e) => e.event === 'live')).toHaveLength(1);
    rows = [
      {
        stream_id: 'st-1',
        stream_day: '2026-12-09',
        started_at: new Date('2026-12-09T18:00:00Z'),
      },
    ];
    fail = true;
    await vi.advanceTimersByTimeAsync(CHATBOX_LIVE_CHECK_MS);
    expect(s.events().filter((e) => e.event === 'live')).toHaveLength(1);
    fail = false;
    await vi.advanceTimersByTimeAsync(CHATBOX_LIVE_CHECK_MS);
    expect(
      s
        .events()
        .filter((e) => e.event === 'live')
        .at(-1)!.data,
    ).toEqual({ streamId: 'st-1', startedAt: '2026-12-09T18:00:00.000Z' });
    await vi.advanceTimersByTimeAsync(CHATBOX_LIVE_CHECK_MS * 3);
    expect(s.events().filter((e) => e.event === 'live')).toHaveLength(2);
    // Studio leaves: the checks stop.
    s.res.emit('close');
    const n = s.res.written.length;
    await vi.advanceTimersByTimeAsync(CHATBOX_LIVE_CHECK_MS * 3);
    expect(s.res.written.length).toBe(n);
  });
});
