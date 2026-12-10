import { z } from 'zod';
import type { Clock } from '../clock.js';
import type { Db } from '../db/db.js';
import { parse, type Route } from '../http/server.js';

// Hub favourites of the extension (docs/extension/HUB_FAVORIS.md): the modules and sub-modules a viewer pinned for
// direct access from the Hub, in their order. One row per viewer of the channel, the whole list written at once (the
// same list twice = the same row: idempotent by nature). Read and written by the façade for the JWT's identity only
// (never an id sent by the client); served in-process only (never on HTTP). Ids are the extension's own shortcut ids
// (`soundboard`, `random_ban_ext.casino_blackjack`…): checked for shape and size here, their meaning is the extension's
// (an id it does not know any more is simply not shown).

export const FAVORITES_MAX = 12;
const FavoriteId = z.string().regex(/^[a-z0-9_]{1,40}(?:\.[a-z0-9_]{1,40})?$/);
export const FavoritesRequest = z.strictObject({
  items: z
    .array(FavoriteId)
    .max(FAVORITES_MAX)
    .refine((ids) => new Set(ids).size === ids.length, 'duplicate'),
});

/** The validated body, or null (the façade answers 400 invalid_payload). */
export function favoritesBody(body: unknown): { items: string[] } | null {
  const r = FavoritesRequest.safeParse(body);
  return r.success ? r.data : null;
}

/** `items: null` = never chosen on this account (the extension may then offer what this device kept). */
export async function readFavorites(
  db: Db,
  channelId: string,
  viewerId: string,
): Promise<{ items: string[] | null; updated_at: string | null }> {
  const [row] = await db.query<{ items: string[]; updated_at: Date | string }>(
    'select items, updated_at from ext_viewer_favorites where channel_id = $1 and twitch_user_id = $2',
    [channelId, viewerId],
  );
  return row
    ? { items: row.items, updated_at: new Date(row.updated_at).toISOString() }
    : { items: null, updated_at: null };
}

export async function writeFavorites(
  db: Db,
  clock: Clock,
  channelId: string,
  viewerId: string,
  items: string[],
) {
  // One statement: two writes at once end with one of the two lists, never a mix or a duplicate row.
  await db.query(
    `insert into ext_viewer_favorites (channel_id, twitch_user_id, items, updated_at) values ($1, $2, $3::jsonb, $4)
     on conflict (channel_id, twitch_user_id) do update set items = excluded.items, updated_at = excluded.updated_at`,
    [channelId, viewerId, JSON.stringify(items), clock.now()],
  );
  return readFavorites(db, channelId, viewerId);
}

/** In-process only (the main Core's façade, public-frontier.ts). */
export function viewerFavoritesRoutes(
  db: Db,
  clock: Clock,
  channelId: string,
): Route[] {
  const pattern = /^\/v1\/lab\/viewer-favorites\/(\d{1,32})$/;
  return [
    {
      method: 'GET',
      pattern,
      auth: 'studio',
      handle: ({ params }) => readFavorites(db, channelId, params[0]!),
    },
    {
      method: 'POST',
      pattern,
      auth: 'studio',
      handle: ({ params, body }) =>
        writeFavorites(
          db,
          clock,
          channelId,
          params[0]!,
          parse(FavoritesRequest, body).items,
        ),
    },
  ];
}
