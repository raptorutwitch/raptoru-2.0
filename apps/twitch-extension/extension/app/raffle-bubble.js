// Onglet « Tombola » du socle v2 (app/panel.js) : tant qu'une tombola est ouverte et que le viewer n'y est pas inscrit,
// un petit onglet descend du bord haut de l'extension, centré, de la taille de son contenu, sur le Hub et dans chaque
// module (styles : modules/tombola/tombola.css). Il se superpose à l'interface sans jamais en changer les dimensions.
// Il accroche le bord haut ; s'il y cacherait un contrôle d'un en-tête (retour, Wallet, cloche, onglets Interactions…),
// il descend sous cet en-tête (tabTop). « Tombola » ouvre sa page (le retour ramène au module d'où l'on vient) ;
// « Join », dessous, inscrit tout de suite par la même action que la page Tombola (client.joinRaffle, le Core décide :
// fermée, en pause, bloqué, déjà inscrit…), sans quitter le module. Jamais sans l'identité Twitch partagée : « Voir »
// mène alors à la page Tombola, dont le parcours reste le seul. Après l'inscription : « Inscrit » quelques secondes,
// puis l'onglet disparaît. La flèche le replie (retenu sur cet appareil pour CETTE tombola) : seule une languette
// fléchée reste en haut, qui le redéploie ; la tombola suivante se déploie de nouveau.

export const JOINED_SHOWN_MS = 3000;
/** The raffle whose tab the viewer folded (one value: a new raffle unfolds again). */
export const FOLDED_KEY = 'raptoru-live:raffle-tab-folded';
const PULSE_MS = 2600; // tombola.css: rl-tab-pulse

/** Refus du Core, en deux mots dans l'onglet (la phrase complète en infobulle). `retry` : un nouvel essai a un sens. */
const REFUSAL = {
  raffle_closed: { short: 'Fermée', long: 'Inscriptions fermées', retry: false },
  raffle_paused: { short: 'En pause', long: 'Inscriptions en pause par la modération', retry: true },
  round_paused: { short: 'En pause', long: 'En pause · reprise bientôt', retry: true },
  global_pause: { short: 'En pause', long: 'Raptoru est en pause · inscriptions suspendues', retry: true },
  module_disabled: { short: 'Indisponible', long: 'Inscriptions désactivées', retry: false },
  extension_join_disabled: { short: 'Par le chat', long: 'Inscription depuis le chat uniquement', retry: false },
  viewer_blocked: { short: 'Indisponible', long: 'Inscription indisponible pour ton compte', retry: false },
  entry_removed: { short: 'Retiré', long: 'Retiré par la modération', retry: false },
  identity_required: { short: 'Identité', long: 'Partage ton identité Twitch pour participer depuis l’Extension', retry: false },
};
const refusalOf = (code) => REFUSAL[code] ?? { short: 'Échec', long: 'Inscription impossible pour l’instant', retry: true };

/**
 * Ce que montre l'onglet (pur, testé) : null = rien ; sinon `mode` open | joining | error | joined | folded, `canJoin`
 * (le bouton « Join » ou « Réessayer »), `message` / `detail` pour un refus. `folded` : replié pour cette tombola.
 */
export function raffleBubbleView({ offered, active, joined, onRaffle, identityShared, windowId, local, now, folded = false }) {
  if (!offered || !active || onRaffle) return null;
  const mine = local && local.windowId === windowId ? local : null;
  if (mine?.status === 'joined') return now - mine.at < JOINED_SHOWN_MS ? { mode: 'joined' } : null;
  if (joined) return null;
  if (folded) return { mode: 'folded' };
  if (mine?.status === 'joining') return { mode: 'joining', canJoin: false };
  if (mine?.status === 'error') {
    const r = refusalOf(mine.code);
    return { mode: 'error', canJoin: identityShared && r.retry, message: r.short, detail: r.long };
  }
  return { mode: 'open', canJoin: identityShared };
}

/**
 * Où l'onglet s'accroche (pur, testé) : au bord haut (0), sauf s'il y couvrirait un contrôle d'en-tête ; alors sous le
 * plus bas des en-têtes concernés. `tab` : sa taille et la largeur de la fenêtre (il est centré) ; `controls` : les
 * contrôles visibles des en-têtes, { left, right, top, bottom, headerBottom }.
 */
export function tabTop(tab, controls) {
  const left = (tab.viewport - tab.width) / 2;
  const right = left + tab.width;
  let top = 0;
  for (const c of controls)
    if (c.left < right && c.right > left && c.top < tab.height && c.bottom > 0) top = Math.max(top, c.headerBottom);
  return Math.round(top);
}

/**
 * L'onglet et son inscription : un seul nœud gardé d'un rendu à l'autre. `render(input)` le met à jour et le rend (ou
 * null) ; un clic sur « Join » pendant une inscription en cours ne fait rien (une intention à la fois).
 */
export function createRaffleBubble({ document, icon, join, open, changed, refreshed, now = () => Date.now(), storage = globalThis.localStorage }) {
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
  const button = (className, text, label, onClick) => {
    const b = el('button', className, text);
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      onClick();
    });
    return b;
  };
  let local = null; // { windowId, status: joining | joined | error, code?, at }
  let lastInput = null;
  let shown = null; // windowId + folded: the tab slides down again when it changes
  let under = false; // hung under a header (place): kept between two redraws, no jump
  let folded = (() => {
    try {
      return storage?.getItem(FOLDED_KEY) || null;
    } catch {
      return null; // storage refused (private mode): folded for this page only
    }
  })();
  const node = el('div', 'rl-raffle-tab');
  node.setAttribute('role', 'region');
  const card = el('div', 'rl-raffle-tab__card');
  node.append(card);

  // Header controls the tab must never cover (measured once attached: the header differs per screen and size).
  function place() {
    if (!node.isConnected) return;
    const controls = [...document.querySelectorAll('header :is(button, a, input, select, [role="tab"])')].flatMap((c) => {
      const r = c.getBoundingClientRect();
      if (!r.width || !r.height) return [];
      return [{ left: r.left, right: r.right, top: r.top, bottom: r.bottom, headerBottom: c.closest('header').getBoundingClientRect().bottom }];
    });
    const top = tabTop({ width: node.offsetWidth, height: node.offsetHeight, viewport: document.documentElement.clientWidth }, controls);
    node.style.setProperty('--rl-tab-top', `${top}px`);
    if (under !== top > 0) {
      under = top > 0;
      if (under) node.classList.add('is-under');
      else node.classList.remove('is-under');
    }
  }
  document.defaultView?.addEventListener?.('resize', place);

  async function runJoin(windowId) {
    if (local?.windowId === windowId && local.status === 'joining') return;
    local = { windowId, status: 'joining', at: now() };
    changed();
    try {
      await join();
      local = { windowId, status: 'joined', at: now() };
      refreshed?.();
      document.defaultView?.setTimeout?.(() => changed(), JOINED_SHOWN_MS + 50);
    } catch (e) {
      local = { windowId, status: 'error', code: e?.code ?? 'error', at: now() };
    }
    changed();
  }

  function fold(windowId) {
    folded = windowId;
    try {
      if (windowId) storage?.setItem(FOLDED_KEY, windowId);
      else storage?.removeItem(FOLDED_KEY);
    } catch {
      /* kept in memory */
    }
    changed();
  }

  function render(input) {
    lastInput = input;
    const windowId = String(input.raffle?.window_id ?? input.raffle?.token ?? 'open');
    if (local && local.windowId !== windowId) local = null; // une nouvelle tombola : on repart de zéro
    const view = raffleBubbleView({
      offered: input.offered,
      active: input.active,
      joined: input.raffle?.joined === true,
      onRaffle: input.onRaffle,
      identityShared: input.identityShared,
      windowId,
      local,
      now: now(),
      folded: folded === windowId,
    });
    if (!view) return null;
    node.className = `rl-raffle-tab is-${view.mode}${under ? ' is-under' : ''}`;
    const key = `${windowId}:${view.mode === 'folded'}`;
    if (shown !== key) {
      shown = key;
      node.classList.add('is-new'); // slides down from the top edge: a new raffle, folded or unfolded (tombola.css)
      node.addEventListener('animationend', () => node.classList.remove('is-new'), { once: true });
    }
    queueMicrotask(place); // once the shell has attached it, before the next paint…
    document.defaultView?.requestAnimationFrame?.(place); // …and after the Hub's own late layout (is-narrow)
    if (view.mode === 'folded') {
      node.setAttribute('aria-label', 'Tombola ouverte (onglet replié)');
      const unfold = button('rl-raffle-tab__unfold', null, 'Afficher la Tombola', () => fold(null));
      unfold.setAttribute('aria-expanded', 'false');
      unfold.append(icon('chevR', 'rl-raffle-tab__chev'));
      card.replaceChildren(unfold);
      return node;
    }
    // The node is re-attached at each redraw of the shell: the pulse continues where it was instead of restarting.
    if (card.style) card.style.animationDelay = `-${now() % PULSE_MS}ms`;
    const dot = el('span', 'rl-raffle-tab__dot');
    dot.setAttribute('aria-hidden', 'true');
    const title = button('rl-raffle-tab__open', null, 'Tombola ouverte : voir la page', () => open());
    title.append(dot, el('span', 'rl-raffle-tab__label', 'Tombola'));
    const body = el('div', 'rl-raffle-tab__body');
    if (view.mode === 'joined') {
      node.setAttribute('aria-label', 'Tombola : inscrit');
      const done = el('span', 'rl-raffle-tab__done', 'Inscrit ✓');
      done.setAttribute('role', 'status');
      body.append(title, done);
      card.replaceChildren(body);
      return node;
    }
    node.setAttribute('aria-label', 'Tombola ouverte');
    const actions = el('div', 'rl-raffle-tab__actions');
    if (view.mode === 'error') {
      const msg = el('span', 'rl-raffle-tab__msg', view.message);
      msg.title = view.detail;
      msg.setAttribute('role', 'alert');
      actions.append(msg);
    }
    if (view.mode === 'joining' || view.canJoin) {
      const joining = view.mode === 'joining';
      const joinBtn = button(
        'rl-raffle-tab__join',
        joining ? '…' : view.mode === 'error' ? 'Réessayer' : 'Join',
        joining ? 'Inscription à la Tombola en cours' : 'Rejoindre la Tombola sans quitter ce module',
        () => void runJoin(windowId),
      );
      if (joining) {
        joinBtn.disabled = true;
        joinBtn.setAttribute('aria-busy', 'true');
      }
      actions.append(joinBtn);
    } else if (view.mode === 'open') {
      // Identity not shared: the Tombola page and its Twitch sharing path (never a join from here).
      actions.append(button('rl-raffle-tab__join is-see', 'Voir', 'Voir la Tombola', () => open()));
    }
    body.append(title, actions);
    const foldBtn = button('rl-raffle-tab__fold', null, 'Replier l’onglet Tombola', () => fold(windowId));
    foldBtn.setAttribute('aria-expanded', 'true');
    foldBtn.append(icon('chevR', 'rl-raffle-tab__chev'));
    card.replaceChildren(body, foldBtn);
    return node;
  }

  return {
    render,
    /** Le dernier état reçu (tests) et l'inscription locale en cours. */
    debug: () => ({ local, lastInput, folded }),
  };
}
