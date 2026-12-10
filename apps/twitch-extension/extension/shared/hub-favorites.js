// Hub favourites (docs/extension/HUB_FAVORIS.md): the modules and sub-modules a viewer pinned (Blackjack, Overlay
// Dragon, Soundboard…). Two places:
//   - the bar: logos only, centred under the carousel's dots, above the « Tous » button; one tap opens;
//   - the editor: a view of fixed size inside the « Tous » list (« Personnaliser les favoris »): eight slots to
//     reorder by dragging (mouse; long press then drag on touch; ← → on the keyboard), × to remove, ☆ to add,
//     « Terminer ». Its nodes are built once and patched in place: nothing moves, flashes or reopens at each action.
// Kept on the viewer's account by the Core (GET / POST /viewer/favorites, the JWT's identity only); this device keeps a
// copy — the only one when the Core cannot (identity not shared, Lab, demo, older Core).
// One controller per panel (it outlives the Hub's redraws, so does the editor's DOM); `mount` wires the Hub drawn now.
import { HUB_ICON_PATHS, hubIcon } from './hub-carousel.js';
import { readStoredIds, writeStoredIds } from './stored-ids.js';
import {
  FAVORITES_LIMIT,
  applyShownOrder,
  cleanFavorites,
  moveTo,
  resolveShortcut,
  shortcutGroups,
  slotAt,
} from './hub-shortcuts.js';

export const FAVORITES_KEY = 'raptoru-live:hub-favorites:v1';
const SAVE_DELAY_MS = 350;
/** Touch: a press this long lifts the icon (a shorter swipe is a swipe, never a drag). */
const LONG_PRESS_MS = 320;

export function createHubFavorites({ document, client }) {
  const win = document.defaultView ?? globalThis;
  let items = cleanFavorites(readStoredIds(FAVORITES_KEY));
  /** 'device' until the Core answered for this identity, then 'account'. */
  let source = 'device';
  let loadedFor;
  let saveTimer = 0;
  let editing = false;
  let ui = null; // the Hub drawn last: { bar, popover, has, open, openPopover, closePopover }
  let entry = null; // « Personnaliser les favoris », at the foot of the « Tous » grid (kept across redraws)
  let ed = null; // the editor's nodes (kept across redraws): { root, tray, cells, pins, opts, count, note, done, key }
  let drag = null;

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
  const button = (className, label) => {
    const b = el('button', className);
    b.type = 'button';
    if (label) b.setAttribute('aria-label', label);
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

  /** The favourites offered now (a module not offered now keeps its place in the list, unseen). */
  const shown = () => (ui ? items.map((id) => resolveShortcut(id, ui.has)).filter(Boolean) : []);
  const tint = (node, sc) => {
    node.style.setProperty('--m', sc.color);
    node.style.setProperty('--m2', sc.color2);
    return node;
  };
  const fullName = (sc) => {
    const parent = sc.parent ? resolveShortcut(sc.parent, ui.has)?.label : null;
    return parent ? `${sc.label} · ${parent}` : sc.label;
  };

  // --- The bar: logos only (the name on hover, PC; in the accessible name everywhere) ---------------------------
  function paintBar() {
    const list = shown();
    const pins = list.map((sc) => {
      const pin = tint(button('rh-fav', fullName(sc)), sc);
      pin.dataset.label = sc.label;
      pin.dataset.fav = sc.id;
      pin.append(hubIcon(document, sc.icon));
      pin.addEventListener('click', () => {
        ui?.closePopover();
        ui?.open(sc);
      });
      return pin;
    });
    if (!list.length) {
      const add = button('rh-fav rh-fav--add', 'Ajouter des favoris');
      add.dataset.label = 'Ajouter des favoris';
      add.append(hubIcon(document, 'star'));
      add.addEventListener('click', () => startEditing());
      pins.push(add);
    }
    ui.bar.replaceChildren(...pins);
  }

  // --- « Tous » grid → editor -------------------------------------------------------------------------------------
  function buildEntry() {
    const b = button('rh-fv-entry');
    b.append(hubIcon(document, 'starFill', 'rh-icon rh-fv-entry__star'), el('span', '', 'Personnaliser les favoris'), hubIcon(document, 'chevR', 'rh-icon rh-fv-entry__go'));
    b.addEventListener('click', () => startEditing());
    return b;
  }

  function setEditing(on) {
    editing = on;
    if (!on) endDrag(false);
    if (!ui) return;
    ui.popover.classList.toggle('is-fv-editing', on);
    if (on) {
      buildEditor();
      sync();
    }
  }
  function startEditing() {
    if (!ui) return;
    ui.openPopover();
    setEditing(true);
    ed.done.focus({ preventScroll: true });
  }

  // --- The editor ---------------------------------------------------------------------------------------------------
  function buildEditor() {
    if (!ed) {
      const root = el('section', 'rh-fe');
      root.setAttribute('aria-label', 'Personnaliser les favoris');
      const head = el('header', 'rh-fe__head');
      const title = el('span', 'rh-fe__title');
      const count = el('small', 'rh-fe__count');
      title.append(hubIcon(document, 'starFill'), el('span', '', 'Mes favoris'), count);
      const done = button('rh-fe__done');
      done.textContent = 'Terminer';
      done.addEventListener('click', () => ui?.closePopover());
      head.append(title, done);
      const tray = el('div', 'rh-fe__tray');
      tray.setAttribute('role', 'list');
      tray.setAttribute('aria-label', 'Ordre des favoris');
      const cells = Array.from({ length: FAVORITES_LIMIT }, () => tray.appendChild(el('div', 'rh-fe__cell')));
      const hint = el('p', 'rh-fe__hint');
      hint.append(
        el('span', 'rh-fe__hint--mouse', 'Glisse une icône pour la déplacer · × pour la retirer'),
        el('span', 'rh-fe__hint--touch', 'Appui long sur une icône puis glisse · × pour la retirer'),
      );
      const cat = el('div', 'rh-fe__cat');
      const note = el('p', 'rh-fe__note');
      root.append(head, tray, hint, el('div', 'rh-fe__label', 'Ajouter'), cat, note);
      tray.addEventListener('pointerdown', onPointerDown);
      tray.addEventListener('pointermove', onPointerMove);
      tray.addEventListener('pointerup', () => endDrag(true));
      tray.addEventListener('pointercancel', () => endDrag(true));
      tray.addEventListener('lostpointercapture', () => endDrag(true));
      tray.addEventListener('contextmenu', (event) => event.target.closest('.rh-fe__pin') && event.preventDefault());
      ed = { root, tray, cells, cat, count, note, done, pins: new Map(), opts: new Map(), key: '' };
    }
    if (ed.root.parentElement !== ui.popover) ui.popover.append(ed.root);
    // The catalogue: what is offered now, one line per module with its sub-modules (rebuilt only when that changes).
    const groups = shortcutGroups(ui.has);
    const key = groups.map((g) => [g.head.id, ...g.items.map((s) => s.id)].join(',')).join('|');
    if (key === ed.key) return;
    ed.key = key;
    ed.opts.clear();
    const singles = el('div', 'rh-fe__group');
    const lines = [];
    for (const group of groups) {
      const line = group.items.length ? el('div', 'rh-fe__group') : singles;
      for (const sc of [group.head, ...group.items]) {
        const opt = tint(button(`rh-fe__opt${sc === group.head ? ' rh-fe__opt--head' : ''}`), sc);
        opt.dataset.add = sc.id;
        const ic = el('span', 'rh-fe__ic');
        ic.append(hubIcon(document, sc.icon));
        const star = hubIcon(document, 'star', 'rh-icon rh-fe__star');
        opt.append(ic, el('span', 'rh-fe__name', sc.label), star);
        opt.addEventListener('click', () => toggle(sc.id));
        ed.opts.set(sc.id, { opt, star, label: sc === group.head ? sc.label : `${sc.label} (${group.head.label})` });
        line.append(opt);
      }
      if (line !== singles) lines.push(line);
    }
    if (singles.childElementCount) lines.push(singles);
    ed.cat.replaceChildren(...lines);
  }

  /**
   * A favourite in the tray, kept by id (moved between slots, never redrawn): the item that moves holds the logo (the
   * drag handle, focusable) and, beside it rather than inside, its × — a tap on the logo must never go to the ×
   * (the browser's touch adjustment prefers the innermost tap target).
   */
  function pinFor(sc) {
    let item = ed.pins.get(sc.id);
    if (item) return item;
    item = tint(el('div', 'rh-fe__item'), sc);
    item.dataset.fav = sc.id;
    item.setAttribute('role', 'listitem');
    const logo = el('div', 'rh-fe__pin');
    logo.tabIndex = 0;
    logo.title = sc.label;
    logo.append(hubIcon(document, sc.icon));
    logo.addEventListener('keydown', (event) => onPinKey(event, sc.id));
    logo.addEventListener('click', () => logo.focus({ preventScroll: true }));
    const rm = button('rh-fe__rm', `Retirer ${sc.label} des favoris`);
    rm.tabIndex = -1;
    rm.append(hubIcon(document, 'close'));
    rm.addEventListener('click', () => toggle(sc.id));
    item.append(logo, rm);
    ed.pins.set(sc.id, item);
    return item;
  }
  const logoOf = (id) => ed.pins.get(id)?.firstChild;

  /** Puts each pin of `order` in its slot (the nodes move; nothing is drawn again). */
  function place(order) {
    order.forEach((id, i) => {
      const pin = ed.pins.get(id);
      if (pin && pin.parentElement !== ed.cells[i]) ed.cells[i].append(pin);
    });
    ed.cells.forEach((cell, i) => cell.classList.toggle('is-empty', i >= order.length));
  }

  /** The editor, patched in place from the list: the tray's slots, the catalogue's stars, the count, the note. */
  function sync() {
    if (!ed || !ui) return;
    const list = shown();
    const ids = list.map((sc) => sc.id);
    list.forEach((sc, i) => pinFor(sc).firstChild.setAttribute('aria-label', `${fullName(sc)}, ${i + 1} sur ${list.length}. Flèches gauche et droite pour déplacer, Suppr pour retirer.`));
    for (const [id, pin] of ed.pins) if (!ids.includes(id)) pin.remove();
    if (!drag?.live) place(ids);
    const full = items.length >= FAVORITES_LIMIT;
    for (const [id, { opt, star, label }] of ed.opts) {
      const on = items.includes(id);
      opt.classList.toggle('is-on', on);
      opt.setAttribute('aria-pressed', String(on));
      opt.setAttribute('aria-label', `${on ? 'Retirer' : 'Ajouter'} ${label}`);
      opt.disabled = !on && full;
      star.innerHTML = HUB_ICON_PATHS[on ? 'starFill' : 'star'];
    }
    ed.count.textContent = `${items.length}/${FAVORITES_LIMIT}`;
    ed.note.textContent = full
      ? `${FAVORITES_LIMIT} au maximum : retire-en un pour en ajouter.`
      : source === 'account'
        ? 'Enregistrés sur ton compte.'
        : 'Enregistrés sur cet appareil.';
  }

  // --- Reordering: pointer (mouse: drag; touch: long press, then drag) and keyboard -------------------------------
  function onPinKey(event, id) {
    const order = shown().map((sc) => sc.id);
    const from = order.indexOf(id);
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (by) {
      event.preventDefault();
      const next = moveTo(order, from, from + by);
      if (next !== order) set(applyShownOrder(items, next));
      logoOf(id)?.focus({ preventScroll: true });
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      toggle(id);
      (logoOf(order[from + 1]) ?? logoOf(order[from - 1]) ?? ed.done).focus({ preventScroll: true });
    }
  }

  function onPointerDown(event) {
    const pin = event.target.closest('.rh-fe__pin')?.parentElement;
    if (!pin || event.button !== 0 || drag) return;
    const r = pin.getBoundingClientRect();
    drag = {
      pin,
      id: pin.dataset.fav,
      pointerId: event.pointerId,
      touch: event.pointerType === 'touch',
      x0: event.clientX,
      y0: event.clientY,
      gx: event.clientX - r.left,
      gy: event.clientY - r.top,
      live: false,
      timer: 0,
    };
    // The tray holds the pointer (it never moves; the pin does, between slots).
    try {
      ed.tray.setPointerCapture(event.pointerId);
    } catch {
      /* optional */
    }
    if (drag.touch) {
      const d = drag;
      drag.timer = win.setTimeout(() => {
        if (drag === d) lift(d.x0, d.y0);
      }, LONG_PRESS_MS);
    }
  }

  function lift(x, y) {
    drag.live = true;
    drag.order = shown().map((sc) => sc.id);
    drag.centres = drag.order.map((_, i) => {
      const r = ed.cells[i].getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    drag.pin.classList.add('is-dragging');
    ed.tray.classList.add('is-sorting');
    win.navigator?.vibrate?.(12);
    follow(x, y);
  }

  function onPointerMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!drag.live) {
      const moved = Math.hypot(event.clientX - drag.x0, event.clientY - drag.y0);
      // Touch: moving before the long press is not a drag. Mouse: a few pixels lift the icon.
      if (drag.touch) {
        if (moved > 8) endDrag(false);
        return;
      }
      if (moved < 4) return;
      lift(event.clientX, event.clientY);
      return;
    }
    event.preventDefault();
    follow(event.clientX, event.clientY);
  }

  /** The pin under the pointer; the others make room (they slide to their new slot). */
  function follow(x, y) {
    const from = drag.order.indexOf(drag.id);
    const to = slotAt({ x, y }, drag.centres);
    if (to !== from) {
      drag.order = moveTo(drag.order, from, to);
      const others = drag.order.map((id) => ed.pins.get(id)).filter((p) => p && p !== drag.pin);
      const before = new Map(others.map((p) => [p, p.getBoundingClientRect()]));
      place(drag.order);
      for (const p of others) {
        const was = before.get(p);
        const now = p.getBoundingClientRect();
        const dx = was.left - now.left;
        const dy = was.top - now.top;
        if (!dx && !dy) continue;
        p.style.transition = 'none';
        p.style.transform = `translate(${dx}px, ${dy}px)`;
        void p.offsetWidth;
        p.style.transition = '';
        p.style.transform = '';
      }
    }
    const cell = drag.pin.parentElement.getBoundingClientRect();
    drag.pin.style.transform = `translate(${x - drag.gx - cell.left}px, ${y - drag.gy - cell.top}px)`;
  }

  /** Drop (commit: the new order is saved) or cancel (a touch that was a swipe, the editor closed). */
  function endDrag(commit) {
    if (!drag) return;
    const d = drag;
    drag = null;
    win.clearTimeout(d.timer);
    try {
      ed?.tray.releasePointerCapture(d.pointerId);
    } catch {
      /* already released */
    }
    if (!d.live) return;
    d.pin.classList.remove('is-dragging');
    ed.tray.classList.remove('is-sorting');
    d.pin.style.transform = '';
    if (commit) set(applyShownOrder(items, d.order));
    else sync();
  }

  function paint() {
    if (!ui?.bar.isConnected) return;
    paintBar();
    if (editing) sync();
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
    /**
     * Wires the Hub drawn now. bar: the row under the dots (the logos); popover: the « Tous » list (its grid gets
     * « Personnaliser les favoris », the editor lives in it); has(id): offered now; open(shortcut): opens it;
     * openPopover / closePopover: the « Tous » list.
     */
    mount({ bar, popover, has, open, openPopover, closePopover }) {
      bar.setAttribute('role', 'group');
      bar.setAttribute('aria-label', 'Favoris');
      ui = { bar, popover, has, open, openPopover, closePopover };
      entry ??= buildEntry();
      popover.append(entry);
      setEditing(editing);
      paint();
    },
    /** The « Tous » list closed (« Terminer », a tap beside it, Échap): it opens again as the grid. */
    popoverClosed() {
      if (editing) setEditing(false);
    },
  };
}
