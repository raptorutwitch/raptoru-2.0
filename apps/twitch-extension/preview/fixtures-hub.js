// Hub of the whole-extension preview (docs/extension/HUB_FAVORIS.md): the fake viewer's favourites, pre-filled and kept
// in this page's memory (add, remove, reorder work; a reload starts again from these), and `?previewEnv=production`:
// the Hub as Production's Core builds the session today (ext-facade.ts) — Commandes only for a delegated editor, Roue
// du Sub hidden (Lab only), Événements only while an event is open (none now). Wired by fake-ebs.js (two hooks).

let favorites = [
  'random_ban_ext.casino_blackjack',
  'dragon',
  'soundboard',
  'raffle_join',
];
const ID = /^[a-z0-9_]{1,40}(?:\.[a-z0-9_]{1,40})?$/;

/** /viewer/favorites as the Core answers it (same checks: at most 12 unique ids), or null for another route. */
export function hubRoute(method, path, body) {
  if (path !== '/viewer/favorites') return null;
  if (method === 'POST') {
    const items = body?.items;
    const valid =
      Array.isArray(items) &&
      items.length <= 12 &&
      new Set(items).size === items.length &&
      items.every((id) => typeof id === 'string' && ID.test(id));
    if (!valid)
      return Promise.reject(
        Object.assign(new Error('invalid_payload'), {
          code: 'invalid_payload',
          status: 400,
        }),
      );
    favorites = items.slice();
  }
  return Promise.resolve({
    ok: true,
    items: favorites.slice(),
    updated_at: new Date().toISOString(),
  });
}

/** The session's Hub flags for `?previewEnv=production` (the Lab's, i.e. everything offered, otherwise). */
export function hubSession(out, query) {
  if (query.get('previewEnv') !== 'production') return out;
  return Object.assign(out, {
    commands_public: false,
    commands_editable: false,
    sub_wheel: false,
    event_shop: { enabled: false },
  });
}
