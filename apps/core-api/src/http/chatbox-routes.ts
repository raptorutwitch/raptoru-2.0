import { buildCatalog } from '../chatbox/catalog.js';
import {
  ChatboxBatch,
  type ChatboxEvent,
  type ChatboxRelay,
} from '../chatbox/relay.js';
import type { ReservedWord } from '../commands/service.js';
import type { Queryable } from '../db/db.js';
import { activeSession } from '../stream/stream-sessions.js';
import { HttpError, parse, type Route, STREAMED } from './server.js';

// Chatbox Raptoru (docs/CHATBOX.md § 5.1): the bot's door (its chat events, bot secret) and Studio's (the relay's
// stream and the command catalogue, installation credential), on the Core's channel only. Mounted before the cockpit's
// catch-all GET. In the Lab environment the same routes serve the Lab's Studio (its cockpit), fed by the simulator.

export const CHATBOX_KEEPALIVE_MS = 25_000;
/** How often Studio's stream checks which live is on air (« clear at a new live »). */
export const CHATBOX_LIVE_CHECK_MS = 5_000;

export function chatboxRoutes(o: {
  relay: ChatboxRelay;
  channelId: string;
  db: Queryable;
  reserved: (q: Queryable, channelId: string) => Promise<ReservedWord[]>;
  /** Studio's routes need the cockpit (installation credential). */
  studio: boolean;
}): Route[] {
  const own = (id: string) => {
    if (id !== o.channelId)
      throw new HttpError(403, { error: 'wrong_channel' });
  };
  const routes: Route[] = [
    {
      method: 'POST',
      pattern: /^\/v1\/bot\/chatbox$/,
      auth: 'bot',
      maxBody: 512 * 1024,
      handle: async ({ body }) => {
        const b = parse(ChatboxBatch, body);
        if (b.channel_id !== o.channelId)
          throw new HttpError(409, {
            error: 'wrong_channel',
            expected_channel_id: o.channelId,
          });
        await o.relay.ingest(b);
        return { ok: true, cursor: o.relay.cursor };
      },
    },
  ];
  if (!o.studio) return routes;
  routes.push(
    {
      method: 'GET',
      pattern: /^\/v1\/studio\/cockpit\/chatbox\/(\d{1,32})\/catalog$/,
      auth: 'studio_installation',
      handle: async ({ params }) => {
        own(params[0]!);
        return {
          commands: await buildCatalog({
            db: o.db,
            channelId: o.channelId,
            reserved: o.reserved,
            discovered: o.relay.discovered,
          }),
        };
      },
    },
    {
      method: 'GET',
      pattern: /^\/v1\/studio\/cockpit\/chatbox\/(\d{1,32})\/events$/,
      auth: 'studio_installation',
      handle: async ({ params, res, url }) => {
        own(params[0]!);
        const r = res!;
        r.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-store',
          connection: 'keep-alive',
        });
        const send = (event: string, data: unknown) => {
          if (!r.writableEnded)
            r.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        };
        // The live on air (the stream session the bot opened at stream.online): `live` at the start and at every
        // change, so Studio clears its display once per new live. Older Studios ignore this event.
        let liveKey: string | undefined;
        const checkLive = async () => {
          const s = await activeSession(o.db).catch(() => undefined);
          if (s === undefined) return; // the database hesitates: said at the next check
          const live = s
            ? { streamId: s.streamId, startedAt: s.startedAt.toISOString() }
            : null;
          const key = JSON.stringify(live);
          if (key === liveKey) return;
          liveKey = key;
          send('live', live);
        };
        // First (Studio applies its watermark to the replay that follows); the replay and the listener are then
        // attached without any await between them (never an event lost).
        await checkLive();
        if (r.destroyed) return STREAMED; // Studio left meanwhile: nothing to attach
        // Studio says what it last saw: only the newer events, or a reset (another boot of this Core, or too old).
        const missed = o.relay.since(
          url.searchParams.get('boot') ?? '',
          Number(url.searchParams.get('after') ?? -1),
        );
        send('hello', { boot: o.relay.boot, cursor: o.relay.cursor });
        if (missed) for (const e of missed) send('chatbox', e);
        else
          send('reset', {
            cursor: o.relay.cursor,
            messages: o.relay.snapshot(),
          });
        const off = o.relay.listen((e: ChatboxEvent) => send('chatbox', e));
        const keepalive = setInterval(
          () => r.write(': ping\n\n'),
          CHATBOX_KEEPALIVE_MS,
        );
        const liveCheck = setInterval(
          () => void checkLive(),
          CHATBOX_LIVE_CHECK_MS,
        );
        r.on('close', () => {
          off();
          clearInterval(keepalive);
          clearInterval(liveCheck);
        });
        return STREAMED;
      },
    },
  );
  return routes;
}
