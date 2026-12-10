// Hub (shell v2): each module's look (icon, colours), the carousel's order and the shortcuts a viewer can pin as
// favourites (docs/extension/HUB_FAVORIS.md). Presentation only: what is offered stays the session's and the Core's
// decision (panel.js asks `has(id)`); a favourite whose module is not offered now is simply not shown.

// Icon (hub-carousel.js HUB_ICON_PATHS) and the two colours of each module's card.
export const HUB_MODULE_STYLES = Object.freeze({
  // Interactions (Chaos, Bonk, Overlay Dragon): amber to rust — the stream's FX, far from the Mini-jeux crimson
  // (10/12, Antoni: the two cards must not look alike) and in Bonk's warm family (Bonk lives inside it).
  interactions: { icon: 'chaos', color: '#f08a1c', color2: '#7a2608' },
  bonk: { icon: 'bonk', color: '#f59e0b', color2: '#ef4444' },
  dragon: { icon: 'dragon', color: '#d946ef', color2: '#5b21b6' },
  soundboard: { icon: 'soundboard', color: '#06b6d4', color2: '#3b82f6' },
  // Mini-jeux (Casino, Tombola, Jeu des mots, Random Ban): crimson to wine — an arcade at night (its catalogue's colours).
  random_ban_ext: { icon: 'games', color: '#ff2f55', color2: '#6d0d2a' },
  raffle_join: { icon: 'raffle_join', color: '#ec4899', color2: '#a855f7' },
  // Jeu des mots: sky to indigo, letter tiles (apart from Commandes' teal and the Mini-jeux crimson).
  word_game: { icon: 'words', color: '#0ea5e9', color2: '#4338ca' },
  // Music Hub: an emerald of Raptoru's own (never a music service's brand colour).
  music: { icon: 'music', color: '#16a34a', color2: '#0f766e' },
  tts: { icon: 'tts', color: '#a855f7', color2: '#6366f1' },
  event_shop: { icon: 'bat', color: '#7a1220', color2: '#d4561a' },
  commands: { icon: 'commands', color: '#2fd8c4', color2: '#3b82f6' },
  sub_wheel: { icon: 'wheel', color: '#8b5cf6', color2: '#d946ef' },
  moderation: { icon: 'moderation', color: '#10b981', color2: '#0e7490' },
});
export const HUB_DEFAULT_STYLE = Object.freeze({ icon: 'module', color: '#8b5cf6', color2: '#6366f1' });

/**
 * The carousel's order (it loops): warm and cool cards alternate, so two neighbours never share a colour family —
 * Interactions (amber) · Soundboard (cyan) · Mini-jeux (crimson) · Musique (emerald) · Événements · TTS (violet) ·
 * Commandes · Roue du Sub · Modération. Bonk / Dragon and Tombola / Jeu des mots take their group's place when that
 * group is not offered (their own cards then). A module not listed keeps its place after these.
 */
export const HUB_ORDER = Object.freeze([
  'interactions', 'bonk', 'dragon', 'soundboard', 'random_ban_ext', 'raffle_join', 'word_game', 'music', 'event_shop',
  'tts', 'commands', 'sub_wheel', 'moderation',
]);

export function orderHubModules(list) {
  const rank = (m) => {
    const i = HUB_ORDER.indexOf(m.id);
    return i < 0 ? HUB_ORDER.length : i;
  };
  return list.map((m, i) => [m, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([m]) => m);
}

/**
 * Everything a viewer can pin, in the manager's order: a module (`id` = the module) or a sub-module of a group
 * (`parent`): an Interactions tab (`tab`) or a Mini-jeux game (`game`). Tombola and Jeu des mots are modules of their
 * own, shown under Mini-jeux. Ids are stored by the Core (viewer-favorites.ts): never rename one.
 */
export const SHORTCUTS = Object.freeze([
  { id: 'interactions', label: 'Interactions' },
  { id: 'chaos', label: 'Chaos', icon: 'chaos', parent: 'interactions', tab: 'chaos' },
  { id: 'bonk', label: 'Bonk', parent: 'interactions', tab: 'bonk' },
  { id: 'dragon', label: 'Overlay Dragon', parent: 'interactions', tab: 'dragon' },
  { id: 'random_ban_ext', label: 'Mini-jeux' },
  { id: 'random_ban_ext.casino_blackjack', label: 'Blackjack', icon: 'cards', parent: 'random_ban_ext', game: 'casino_blackjack' },
  { id: 'random_ban_ext.casino_roulette', label: 'Roulette', icon: 'roulette', parent: 'random_ban_ext', game: 'casino_roulette' },
  { id: 'random_ban_ext.casino_slot', label: 'Machine à sous', icon: 'slot', parent: 'random_ban_ext', game: 'casino_slot' },
  { id: 'random_ban_ext.casino_book', label: 'Machine à émotes', icon: 'emote', parent: 'random_ban_ext', game: 'casino_book' },
  { id: 'raffle_join', label: 'Tombola', parent: 'random_ban_ext' },
  { id: 'word_game', label: 'Jeu des mots', parent: 'random_ban_ext' },
  { id: 'random_ban_ext.random_ban', label: 'Random Ban', icon: 'games', parent: 'random_ban_ext', game: 'random_ban' },
  { id: 'soundboard', label: 'Soundboard' },
  { id: 'tts', label: 'TTS' },
  { id: 'music', label: 'Musique' },
  { id: 'event_shop', label: 'Événements' },
  { id: 'commands', label: 'Commandes' },
  { id: 'sub_wheel', label: 'Roue du Sub' },
  { id: 'moderation', label: 'Modération' },
]);
const BY_ID = new Map(SHORTCUTS.map((s) => [s.id, s]));
/** The Core keeps at most 12; the Hub's dock stays compact with 8. */
export const FAVORITES_LIMIT = 8;

/**
 * A shortcut as it opens now, or null when its module is not offered: `module` to open, `intent` for panel.js
 * navigateTo (`memory.tab`: the Interactions tab; `game`: the Mini-jeux game), its icon and colours.
 * An Interactions tab opens inside Interactions when it is offered, else its own module (Bonk, Dragon; Chaos has none).
 */
export function resolveShortcut(id, has) {
  const s = BY_ID.get(id);
  if (!s) return null;
  const own = HUB_MODULE_STYLES[s.id];
  const style = own ?? HUB_MODULE_STYLES[s.parent] ?? HUB_DEFAULT_STYLE;
  const look = { ...s, icon: s.icon ?? style.icon, color: style.color, color2: style.color2 };
  if (s.tab) {
    if (has('interactions') && (s.tab === 'chaos' || has(s.id))) return { ...look, module: 'interactions', intent: { memory: { tab: s.tab } } };
    return s.tab !== 'chaos' && has(s.id) ? { ...look, module: s.id, intent: null } : null;
  }
  if (s.game) return has('random_ban_ext') ? { ...look, module: 'random_ban_ext', intent: { game: s.game } } : null;
  return has(s.id) ? { ...look, module: s.id, intent: null } : null;
}

/** The manager's groups: each offered top-level shortcut with its offered sub-shortcuts. */
export function shortcutGroups(has) {
  const groups = [];
  for (const s of SHORTCUTS) {
    const r = resolveShortcut(s.id, has);
    if (!r) continue;
    const parent = s.parent && groups.find((g) => g.head?.id === s.parent);
    if (parent) parent.items.push(r);
    // A sub-module whose group is not offered stands alone (Bonk without Interactions).
    else groups.push({ head: r, items: [] });
  }
  return groups;
}

// --- Reordering (the favourites editor, hub-favorites.js): pure, so the drag and the keyboard share one rule ------

/** `list` with the entry at `from` moved to `to` (clamped); the same list when nothing moves. */
export function moveTo(list, from, to) {
  const target = Math.max(0, Math.min(list.length - 1, to));
  if (from < 0 || from >= list.length || from === target) return list;
  const next = list.slice();
  next.splice(target, 0, next.splice(from, 1)[0]);
  return next;
}

/**
 * The slot under the pointer while dragging: the nearest of the slots' centres `{ x, y }` (one row or two; the ends
 * catch everything beyond them).
 */
export function slotAt(point, centres) {
  const d = (c) => (point.x - c.x) ** 2 + (point.y - c.y) ** 2;
  let best = 0;
  centres.forEach((c, i) => {
    if (d(c) < d(centres[best])) best = i;
  });
  return best;
}

/**
 * The whole list once the favourites shown were put in `order`: a favourite not shown now (its module not offered)
 * keeps its place; the shown ones fill their places in the new order.
 */
export function applyShownOrder(items, order) {
  const shown = new Set(order);
  let k = 0;
  return items.map((id) => (shown.has(id) ? order[k++] : id));
}

/** A stored list, cleaned: known ids only, no duplicate, at most the limit (an old or foreign list never breaks the Hub). */
export function cleanFavorites(list) {
  const out = [];
  for (const id of Array.isArray(list) ? list : []) {
    if (BY_ID.has(id) && !out.includes(id)) out.push(id);
    if (out.length >= FAVORITES_LIMIT) break;
  }
  return out;
}
