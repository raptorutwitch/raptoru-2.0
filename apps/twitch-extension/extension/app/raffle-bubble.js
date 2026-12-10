// Notification « Tombola » du socle v2 (app/panel.js) : tant qu'une tombola est ouverte et que le viewer n'y est pas
// inscrit, une notification flottante en bas de la fenêtre, centrée, de la largeur de son contenu, sur le Hub et dans
// chaque module (styles : modules/tombola/tombola.css). « Tombola ouverte ! » ouvre sa page (le retour ramène au module
// d'où l'on vient) ; « Rejoindre » inscrit tout de suite par la même action que la page Tombola (client.joinRaffle, le
// Core décide : fermée, en pause, bloqué, déjà inscrit…), sans quitter le module. Jamais sans l'identité Twitch
// partagée : « Voir » mène alors à la page Tombola, dont le parcours reste le seul. Après l'inscription : « Inscrit »
// quelques secondes, puis la notification disparaît. « × » la masque pour CETTE tombola (retenu sur cet appareil) ;
// la suivante s'annonce de nouveau. L'écran lui réserve sa hauteur en bas : elle ne cache jamais une action.

export const JOINED_SHOWN_MS = 3000;
/** The raffle whose notification the viewer hid (one value: a new raffle shows it again). */
export const HIDDEN_KEY = 'raptoru-live:raffle-toast-hidden';
const PULSE_MS = 2600; // tombola.css: rl-rt-pulse

/** Refus du Core, en deux mots dans la notification (la phrase complète en infobulle). `retry` : un nouvel essai a un sens. */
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
 * Ce que montre la notification (pur, testé) : null = cachée ; sinon `mode` open | joining | error | joined, `canJoin`
 * (le bouton « Rejoindre » ou « Réessayer »), `message` / `detail` pour un refus. `dismissed` : masquée pour cette tombola.
 */
export function raffleBubbleView({ offered, active, joined, onRaffle, identityShared, windowId, local, now, dismissed = false }) {
  if (!offered || !active || onRaffle || dismissed) return null;
  const mine = local && local.windowId === windowId ? local : null;
  if (mine?.status === 'joined') return now - mine.at < JOINED_SHOWN_MS ? { mode: 'joined' } : null;
  if (joined) return null;
  if (mine?.status === 'joining') return { mode: 'joining', canJoin: false };
  if (mine?.status === 'error') {
    const r = refusalOf(mine.code);
    return { mode: 'error', canJoin: identityShared && r.retry, message: r.short, detail: r.long };
  }
  return { mode: 'open', canJoin: identityShared };
}

/**
 * La notification et son inscription : un seul nœud gardé d'un rendu à l'autre. `render(input)` le met à jour et le
 * rend (ou null) ; un clic sur « Rejoindre » pendant une inscription en cours ne fait rien (une intention à la fois).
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
  let shownWindow = null;
  let hidden = (() => {
    try {
      return storage?.getItem(HIDDEN_KEY) ?? null;
    } catch {
      return null; // storage refused (private mode): hidden for this page only
    }
  })();
  const node = el('div', 'rl-raffle-toast');
  node.setAttribute('role', 'region');
  node.setAttribute('aria-label', 'Tombola ouverte');
  const card = el('div', 'rl-raffle-toast__card');
  node.append(card);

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

  function hide(windowId) {
    hidden = windowId;
    try {
      storage?.setItem(HIDDEN_KEY, windowId);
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
      dismissed: hidden === windowId,
    });
    if (!view) return null;
    node.className = `rl-raffle-toast is-${view.mode}`;
    if (shownWindow !== windowId) {
      shownWindow = windowId;
      node.classList.add('is-new'); // the entrance from the bottom, once per raffle (tombola.css)
      node.addEventListener('animationend', () => node.classList.remove('is-new'), { once: true });
    }
    // The node is re-attached at each redraw of the shell: the pulse continues where it was instead of restarting.
    if (card.style) card.style.animationDelay = `-${now() % PULSE_MS}ms`;
    const dot = el('span', 'rl-raffle-toast__dot');
    dot.setAttribute('aria-hidden', 'true');
    if (view.mode === 'joined') {
      const done = el('span', 'rl-raffle-toast__done');
      done.setAttribute('role', 'status');
      done.append(dot, el('span', 'rl-raffle-toast__label', 'Inscrit à la Tombola ✓'));
      card.replaceChildren(done);
      node.setAttribute('aria-label', 'Tombola : inscrit');
      return node;
    }
    node.setAttribute('aria-label', 'Tombola ouverte');
    const go = button('rl-raffle-toast__open', null, 'Tombola ouverte : voir la page', () => open());
    go.append(dot, icon('raffle_join', 'rl-raffle-toast__icon'), el('span', 'rl-raffle-toast__label', 'Tombola ouverte !'));
    const parts = [go];
    if (view.mode === 'error') {
      const msg = el('span', 'rl-raffle-toast__msg', view.message);
      msg.title = view.detail;
      msg.setAttribute('role', 'alert');
      parts.push(msg);
    }
    if (view.mode === 'joining' || view.canJoin) {
      const joining = view.mode === 'joining';
      const joinBtn = button(
        'rl-raffle-toast__join',
        joining ? '…' : view.mode === 'error' ? 'Réessayer' : 'Rejoindre',
        joining ? 'Inscription à la Tombola en cours' : 'Rejoindre la Tombola sans quitter ce module',
        () => void runJoin(windowId),
      );
      if (joining) {
        joinBtn.disabled = true;
        joinBtn.setAttribute('aria-busy', 'true');
      }
      parts.push(joinBtn);
    } else if (view.mode === 'open') {
      // Identity not shared: the Tombola page and its Twitch sharing path (never a join from here).
      parts.push(button('rl-raffle-toast__join is-see', 'Voir', 'Voir la Tombola', () => open()));
    }
    parts.push(button('rl-raffle-toast__hide', '×', 'Masquer jusqu’à la prochaine tombola', () => hide(windowId)));
    card.replaceChildren(...parts);
    return node;
  }

  return {
    render,
    /** Le dernier état reçu (tests) et l'inscription locale en cours. */
    debug: () => ({ local, lastInput, hidden }),
  };
}
