-- Extension Hub favourites (docs/extension/HUB_FAVORIS.md). PRODUCTION schema, main Core only: the façade of the viewer
-- frontier (/v1/ext/viewer/favorites) is its only reader and writer. No Lab twin: the Extension Lab is served by
-- Studio's Lab EBS, which does not have the route (the extension keeps its favourites on the device there).
-- Additive and re-runnable: one new table. No existing row is changed.
-- - ext_viewer_favorites: the shortcuts a viewer pinned in the Hub, in their order (the extension's own ids, at most
--   12, unique, shape checked by the Core); one row per viewer of the channel, the whole list written at once.
-- Rollback: redeploy the previous Core (it never reads the table: the extension falls back to the device's copy).
-- To remove:
--   drop table if exists ext_viewer_favorites;
--   delete from schema_migrations where name = '20261210130000_ext_viewer_favorites.sql';

create table if not exists ext_viewer_favorites (
  channel_id text not null,
  twitch_user_id text not null check (twitch_user_id ~ '^[0-9]{1,32}$'),
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 12),
  updated_at timestamptz not null,
  primary key (channel_id, twitch_user_id)
);
