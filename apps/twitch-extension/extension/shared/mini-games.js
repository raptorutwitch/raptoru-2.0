// Mini-jeux — the container (V3, 14/11): a small catalog of game tiles, a game screen, a « Jeux » button back to the
// catalog. A game is `{ id, label, tagline, icon (svg), create({ back }) → { node, start(), destroy() },
// peek?() → Promise<string | null> }` (a one-line live summary on its tile). Adding a game = one more entry. The catalog
// lists real games only (a game may say it is not offered here: `available() → Promise<boolean>`, its tile is hidden).
// The last screen of the session is reopened (no extra click for a returning player). A game whose view says
// `ownsHeader` (the casino) takes the extension's header: its title, and its ‹ goes back to this catalogue.
// An entry with `band: true` is not a game tile but a band under the tiles (the casino's « parties en direct »):
// `mount(el, { open(arg) })` paints and updates it while the catalogue shows (returns its cleanup).
// An entry with `go()` is a tile that opens another module of the Hub (Tombola, Jeu des mots: mini-games-links.js).

const esc = (t) =>
  String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const KEY = 'mg:screen';

export function createMiniGames({ document, games, initial = null }) {
  const win = document.defaultView ?? globalThis;
  const node = document.createElement('section');
  node.className = 'mg';
  let view = null;
  let started = false;
  let peeked = false;
  let bandsOff = []; // the bands' cleanups (while the catalogue shows)
  const tiles = games.filter((g) => !g.band);
  const bands = games.filter((g) => g.band);

  const remember = (id) => {
    try {
      win.sessionStorage.setItem(KEY, id);
    } catch {
      /* memory only */
    }
  };
  const recalled = () => {
    try {
      return win.sessionStorage.getItem(KEY);
    } catch {
      return null;
    }
  };

  /** The header follows the screen (a game that owns it, or the catalogue): the panel draws it again. */
  const headerChanged = (was) => {
    if (was !== !!view?.ownsHeader) node.dispatchEvent(new win.CustomEvent('jdm:host-redraw', { bubbles: true }));
  };

  function unmountBands() {
    for (const off of bandsOff) off?.();
    bandsOff = [];
  }
  /** The bands come alive once the catalogue is shown to someone (started), each only if its game is offered. */
  async function mountBands() {
    unmountBands();
    for (const g of bands) {
      const el = node.querySelector(`[data-band="${g.id}"]`);
      if (!el) continue;
      const ok = g.available ? await g.available().catch(() => false) : true;
      if (!ok || node.dataset.screen !== 'catalog' || !el.isConnected) continue;
      el.hidden = false;
      bandsOff.push(g.mount(el, { open: (arg) => open(g, arg) }));
    }
  }

  function catalog() {
    const was = !!view?.ownsHeader;
    view?.destroy?.();
    unmountBands();
    view = null;
    remember('catalog');
    node.dataset.screen = 'catalog';
    node.innerHTML = `<div class="mg__home">
        <header class="mg__hero"><span class="mg__mark" aria-hidden="true">${games[0]?.icon ?? ''}</span><div><b>Mini-jeux</b><small>Des parties rapides, en Jetons</small></div></header>
        <div class="mg__tiles" role="list">${tiles
          .map(
            (g) => `<button type="button" class="mg__tile" role="listitem" data-game="${esc(g.id)}">
              <span class="mg__ticon" aria-hidden="true">${g.icon}</span>
              <span class="mg__tbody"><b>${esc(g.label)}</b><small>${esc(g.tagline ?? '')}</small><em data-peek="${esc(g.id)}"></em></span>
              <span class="mg__play">${esc(g.cta ?? 'Jouer')}</span>
            </button>`,
          )
          .join('')}</div>
        ${bands.map((g) => `<div class="mg__band" data-band="${esc(g.id)}" hidden></div>`).join('')}
      </div>`;
    if (started) {
      void peek();
      void mountBands();
    }
    void offered();
    headerChanged(was);
  }

  /** Hides the tiles of the games the server does not offer to this viewer (the casino closed in Production). */
  async function offered() {
    for (const g of tiles) {
      if (!g.available) continue;
      const ok = await g.available().catch(() => false);
      const tile = node.querySelector(`[data-game="${g.id}"]`);
      if (tile) tile.hidden = !ok;
    }
  }

  async function peek() {
    if (peeked) return;
    peeked = true;
    for (const g of tiles) {
      const line = await g.peek?.().catch(() => null);
      const el = node.querySelector(`[data-peek="${g.id}"]`);
      if (el && line) el.textContent = line;
    }
    peeked = false;
  }

  function open(game, arg = {}) {
    const was = !!view?.ownsHeader;
    view?.destroy?.();
    unmountBands();
    remember(game.id);
    node.dataset.screen = game.id;
    view = game.create({ back: games.length ? catalog : null, ...arg });
    node.replaceChildren(view.node);
    if (started) view.start?.();
    headerChanged(was);
  }

  const onClick = (e) => {
    const id = e.target.closest?.('[data-game]')?.dataset.game;
    const g = id && games.find((x) => x.id === id);
    // A tile with `go` opens another module of the Hub (Tombola, Jeu des mots), not a screen of this catalogue.
    if (g?.go) g.go();
    else if (g) open(g);
  };
  node.addEventListener('click', onClick);

  // A game asked by the opening (a Hub favourite), else the last screen of the session.
  const last = games.find((g) => !g.go && g.id === (initial ?? recalled()));
  if (last) open(last);
  else catalog();

  return {
    node,
    /** The open game's animation must not be interrupted by a redraw (panel: `busy`). */
    busy: () => !!view?.busy?.(),
    /** The header's ‹: a game that owns the header goes back to the catalogue. */
    back() {
      if (!view?.ownsHeader) return false;
      if (view.back?.()) return true; // the game went back inside itself (a spectator: to the rounds in progress)
      catalog();
      return true;
    },
    headLabel: () => (view?.ownsHeader ? (view.headLabel?.() ?? null) : null),
    headIcon: () => (view?.ownsHeader ? (view.headIcon?.() ?? null) : null),
    /** The panel re-attached this node (a redraw): the open game puts its restarted one-shot animations back. */
    detaching: () => view?.detaching?.(),
    attached: () => view?.attached?.(),
    get intro() {
      return view?.ownsHeader ? false : undefined;
    },
    start() {
      started = true;
      if (view) view.start?.();
      else {
        void peek();
        void mountBands();
      }
    },
    destroy() {
      started = false;
      unmountBands();
      view?.destroy?.();
      node.removeEventListener('click', onClick);
    },
  };
}
