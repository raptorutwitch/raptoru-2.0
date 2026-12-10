// Hub favourites (docs/extension/HUB_FAVORIS.md): the modules and sub-modules a viewer pinned (Blackjack, Overlay
// Dragon, Soundboard…), opened in one tap from the Hub's bottom bar, managed in the « Tous » list (add, remove,
// reorder). Kept on the viewer's account by the Core (GET / POST /viewer/favorites, the JWT's identity only); this
// device keeps a copy — the only one when the Core cannot (identity not shared, Lab, demo, older Core).
// One controller per panel (it outlives the Hub's redraws); `mount` paints into the Hub drawn this time.
import { hubIcon } from './hub-carousel.js';
import { readStoredIds, writeStoredIds } from './stored-ids.js';
import { FAVORITES_LIMIT, cleanFavorites, resolveShortcut, shortcutGroups } from './hub-shortcuts.js';

export const FAVORITES_KEY = 'raptoru-live:hub-favorites:v1';
const SAVE_DELAY_MS = 350;

export function createHubFavorites({ document, client }) {
  const win = document.defaultView ?? globalThis;
  let items = cleanFavorites(readStoredIds(FAVORITES_KEY));
  /** 'device' until the Core answered for this identity, then 'account'. */
  let source = 'device';
  let loadedFor;
  let saveTimer = 0;
  let editing = false;
  let ui = null; // the Hub drawn last: { dock, section, popover, has, open, closePopover, openPopover }

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
  const button = (className, label) => {
    const b = el('button', className);
    b.type = 'button';
    if (label) {
      b.setAttribute('aria-label', label);
      b.title = label;
    }
    return b;
  };

  /** Reads the account's list once per identity; an account that never chose takes this device's list. */
  async function load(identity) {
    if (loadedFor === identity) return;
    loadedFor = identity;
    source = 'device';
    if (!identity || typeof client?.getHubFavorites !== 'function') return;
    try {
      const out = await client.getHubFavorites();
      if (loadedFor !== identity) return;
      source = 'account';
      if (Array.isArray(out?.items)) {
        items = cleanFavorites(out.items);
        writeStoredIds(FAVORITES_KEY, items);
      } else if (items.length) save();
      paint();
    } catch {
      // Older Core, Lab, demo, network: this device's list (never written to the account blindly).
    }
  }

  /** The whole list, once the edits settle (the same list twice is the same row on the Core). */
  function save() {
    if (source !== 'account' || typeof client?.setHubFavorites !== 'function') return;
    win.clearTimeout(saveTimer);
    saveTimer = win.setTimeout(() => {
      client.setHubFavorites(items.slice()).catch(() => {
        /* kept on this device; the next change tries again */
      });
    }, SAVE_DELAY_MS);
  }

  function set(next) {
    items = cleanFavorites(next);
    writeStoredIds(FAVORITES_KEY, items);
    paint();
    save();
  }
  const toggle = (id) => set(items.includes(id) ? items.filter((x) => x !== id) : [...items, id]);
  const move = (id, by) => {
    const from = items.indexOf(id);
    const to = from + by;
    if (from < 0 || to < 0 || to >= items.length) return;
    const next = items.slice();
    next.splice(to, 0, next.splice(from, 1)[0]);
    set(next);
  };

  /** The favourites offered now (a module not offered now keeps its place in the list, unseen). */
  const shown = () => (ui ? items.map((id) => resolveShortcut(id, ui.has)).filter(Boolean) : []);
  const icon = (sc, className = 'rh-icon') => hubIcon(document, sc.icon, className);
  const tint = (node, sc) => {
    node.style.setProperty('--m', sc.color);
    node.style.setProperty('--m2', sc.color2);
    return node;
  };
  const go = (sc) => {
    ui?.closePopover?.();
    ui?.open(sc);
  };
  const parentLabel = (sc) => (sc.parent ? resolveShortcut(sc.parent, ui.has)?.label ?? null : null);

  // --- The dock: icons only, the name on hover (PC) and in the « Tous » list (every surface) --------------------
  /** A favourite as a named chip (the « Tous » list, the phone's shelf): its icon in its colours, its name. */
  function chip(sc, editable = false) {
    const node = tint(el('div', 'rh-fv__chip'), sc);
    node.setAttribute('role', 'listitem');
    const openBtn = button('rh-fv__open');
    const ic = el('span', 'rh-fv__ic');
    ic.append(icon(sc));
    openBtn.append(ic, el('span', 'rh-fv__name', sc.label));
    if (editable) openBtn.disabled = true;
    else openBtn.addEventListener('click', () => go(sc));
    node.append(openBtn);
    return { node, openBtn };
  }

  function paintDock() {
    const { dock, shelf } = ui;
    dock.replaceChildren();
    const list = shown();
    // Phone held upright (favorites.css): the same favourites, named, in a row above the dots — the room is there.
    shelf.replaceChildren(...list.map((sc) => chip(sc).node));
    shelf.hidden = !list.length;
    dock.classList.toggle('has-shelf', list.length > 0);
    if (!list.length) {
      const add = button('rh-fav rh-fav--add', 'Ajouter des favoris');
      add.dataset.label = 'Favoris';
      add.append(hubIcon(document, 'star'));
      add.addEventListener('click', () => {
        editing = true;
        ui.openPopover();
        paintSection();
      });
      dock.append(add);
      return;
    }
    for (const sc of list) {
      const parent = parentLabel(sc);
      const pin = tint(button('rh-fav', parent ? `${sc.label} · ${parent}` : sc.label), sc);
      pin.dataset.label = sc.label;
      pin.dataset.fav = sc.id;
      pin.append(icon(sc));
      pin.addEventListener('click', () => go(sc));
      dock.append(pin);
    }
    const more = button('rh-fav rh-fav--more');
    more.hidden = true;
    more.addEventListener('click', () => ui.openPopover());
    dock.append(more);
    win.requestAnimationFrame?.(fit);
  }

  /**
   * Keeps the bottom bar on one line: the pins that do not fit in the bar's right half go behind « +n »; when not even
   * « +n » fits, the dock steps aside (the « Tous » list, next to it, shows every favourite).
   */
  function fit() {
    const dock = ui?.dock;
    const host = dock?.parentElement;
    if (!host || !dock.isConnected) return;
    const pins = [...dock.querySelectorAll('.rh-fav[data-fav]')];
    const more = dock.querySelector('.rh-fav--more');
    dock.hidden = false;
    pins.forEach((p) => (p.hidden = false));
    if (more) more.hidden = true;
    const room = host.clientWidth;
    let visible = pins.length;
    while (visible > 0 && dock.offsetWidth > room) {
      visible -= 1;
      pins[visible].hidden = true;
      const n = pins.length - visible;
      more.hidden = false;
      more.textContent = `+${n}`;
      more.setAttribute('aria-label', `${n} autre${n > 1 ? 's' : ''} favori${n > 1 ? 's' : ''}`);
    }
    if (dock.offsetWidth > room) dock.hidden = true;
  }

  // --- The manager, at the top of the « Tous » list ----------------------------------------------------------
  function paintSection() {
    const { section, popover } = ui;
    popover.classList.toggle('is-fv-editing', editing);
    section.classList.toggle('is-editing', editing);
    section.replaceChildren();
    const list = shown();
    const head = el('header', 'rh-fv__head');
    const title = el('span', 'rh-fv__title');
    title.append(hubIcon(document, 'starFill'), el('span', '', 'Favoris'));
    if (editing) title.append(el('small', 'rh-fv__count', `${items.length}/${FAVORITES_LIMIT}`));
    const edit = button('rh-fv__edit');
    edit.textContent = editing ? 'Terminé' : list.length ? 'Modifier' : 'Ajouter';
    edit.setAttribute('aria-pressed', String(editing));
    edit.addEventListener('click', () => {
      editing = !editing;
      paintSection();
    });
    head.append(title, edit);
    section.append(head);

    const row = el('div', 'rh-fv__row');
    row.setAttribute('role', 'list');
    if (!list.length && !editing) {
      section.append(el('p', 'rh-fv__empty', 'Épingle tes modules et tes jeux préférés : ils restent en bas du Hub.'));
    }
    list.forEach((sc, i) => {
      const { node, openBtn } = chip(sc, editing);
      if (editing) {
        const prev = button('rh-fv__mini', `Déplacer ${sc.label} vers la gauche`);
        prev.append(hubIcon(document, 'chevL'));
        const next = button('rh-fv__mini', `Déplacer ${sc.label} vers la droite`);
        next.append(hubIcon(document, 'chevR'));
        prev.disabled = i === 0;
        next.disabled = i === list.length - 1;
        // One step among the favourites shown (a hidden one keeps its place in the list).
        const stepTo = (j) => move(sc.id, items.indexOf(list[j].id) - items.indexOf(sc.id));
        prev.addEventListener('click', () => stepTo(i - 1));
        next.addEventListener('click', () => stepTo(i + 1));
        const remove = button('rh-fv__mini rh-fv__mini--rm', `Retirer ${sc.label} des favoris`);
        remove.append(hubIcon(document, 'close'));
        remove.addEventListener('click', () => toggle(sc.id));
        node.append(prev, openBtn, next, remove);
      }
      row.append(node);
    });
    if (list.length) section.append(row);

    if (editing) {
      const add = el('div', 'rh-fv__add');
      const full = items.length >= FAVORITES_LIMIT;
      // A module with sub-modules: its own line (Interactions › Chaos, Bonk…); the others share one wrapping line.
      const groups = shortcutGroups(ui.has);
      const singles = el('div', 'rh-fv__group');
      for (const group of groups) {
        const line = group.items.length ? el('div', 'rh-fv__group') : singles;
        for (const sc of [group.head, ...group.items]) {
          const on = items.includes(sc.id);
          const opt = tint(button(`rh-fv__opt${sc === group.head ? ' rh-fv__opt--head' : ''}${on ? ' is-on' : ''}`), sc);
          opt.setAttribute('aria-pressed', String(on));
          opt.setAttribute('aria-label', `${on ? 'Retirer' : 'Ajouter'} ${sc.label}${sc === group.head ? '' : ` (${group.head.label})`}`);
          opt.disabled = !on && full;
          const ic = el('span', 'rh-fv__ic');
          ic.append(icon(sc));
          opt.append(ic, el('span', 'rh-fv__name', sc.label), hubIcon(document, on ? 'starFill' : 'star', 'rh-icon rh-fv__star'));
          opt.addEventListener('click', () => toggle(sc.id));
          line.append(opt);
        }
        if (line !== singles) add.append(line);
      }
      if (singles.childElementCount) add.append(singles);
      section.append(add);
      section.append(
        el('p', 'rh-fv__note', full ? `${FAVORITES_LIMIT} favoris au maximum.` : source === 'account' ? 'Enregistrés sur ton compte.' : 'Enregistrés sur cet appareil.'),
      );
    } else {
      section.append(el('div', 'rh-fv__label', 'Tous les modules'));
    }
  }

  // The bar's width changes with the surface (theatre mode, a rotated phone): fit again. One observer, on the bar of
  // the Hub drawn last.
  const resize = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(() => fit()) : null;
  function watch(host) {
    resize?.disconnect();
    resize?.observe(host);
  }

  function paint() {
    if (!ui?.dock.isConnected) return;
    paintDock();
    paintSection();
  }

  return {
    load,
    /** The whole list (cleaned), kept here and sent to the account once the edits settle. */
    set,
    get items() {
      return items.slice();
    },
    get source() {
      return source;
    },
    /** Tests and the « Tous » list's closing: back to the plain list. */
    stopEditing() {
      editing = false;
    },
    /**
     * Paints into the Hub drawn now. dockHost: the bottom bar's right half (after the « Tous » button); shelfHost: the
     * bottom block (the phone's named row goes first, above the dots); popover: the
     * « Tous » list; has(id): offered now; open(shortcut): opens it; openPopover / closePopover: the « Tous » list.
     */
    mount({ dockHost, shelfHost, popover, has, open, openPopover, closePopover }) {
      const dock = el('div', 'rh-favs');
      dock.setAttribute('role', 'group');
      dock.setAttribute('aria-label', 'Favoris');
      dockHost.append(dock);
      const shelf = el('div', 'rh-favshelf');
      shelf.setAttribute('role', 'list');
      shelf.setAttribute('aria-label', 'Favoris');
      shelfHost.prepend(shelf);
      const section = el('section', 'rh-fv');
      section.setAttribute('aria-label', 'Favoris');
      popover.prepend(section);
      ui = { dock, shelf, section, popover, has, open, openPopover, closePopover };
      paint();
      watch(dockHost);
    },
    /** The « Tous » list closed: it opens again as the plain list. */
    popoverClosed() {
      if (!editing) return;
      editing = false;
      if (ui) paintSection();
    },
    refit: () => fit(),
  };
}
