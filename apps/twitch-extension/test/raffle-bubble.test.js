// Notification « Tombola » (app/raffle-bubble.js) : inscription sur place par la même action que la page Tombola, une
// intention à la fois, refus du Core lisibles, jamais sans identité partagée, « Inscrit » puis disparition, masquée
// pour la tombola en cours seulement.
import { describe, expect, it, vi } from 'vitest';
import {
  createRaffleBubble,
  HIDDEN_KEY,
  JOINED_SHOWN_MS,
  raffleBubbleView,
} from '../extension/app/raffle-bubble.js';

/** A tiny DOM: what the bubble uses (create, classes, attributes, children, click listeners). */
function fakeDocument() {
  const timers = [];
  const make = (tag) => {
    const node = {
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      title: '',
      type: '',
      disabled: false,
      attrs: {},
      children: [],
      listeners: {},
      classList: {
        add: (c) => {
          node.className = `${node.className} ${c}`.trim();
        },
        remove: (c) => {
          node.className = node.className
            .split(' ')
            .filter((x) => x !== c)
            .join(' ');
        },
      },
      setAttribute: (k, v) => {
        node.attrs[k] = String(v);
      },
      append: (...c) => node.children.push(...c),
      replaceChildren: (...c) => {
        node.children = c;
      },
      addEventListener: (type, fn) => {
        (node.listeners[type] ??= []).push(fn);
      },
      click: () => {
        if (!node.disabled)
          for (const fn of node.listeners.click ?? [])
            fn({ stopPropagation() {} });
      },
    };
    return node;
  };
  return {
    createElement: make,
    defaultView: { setTimeout: (fn, ms) => timers.push({ fn, ms }) },
    timers,
  };
}
const all = (node) => [
  node,
  ...node.children.flatMap((c) => (c && typeof c === 'object' ? all(c) : [])),
];
const find = (node, cls) =>
  all(node).find((n) => n.className?.split(' ').includes(cls)) ?? null;
const text = (node) =>
  all(node)
    .map((n) => n.textContent)
    .join('');

function fakeStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
  };
}

function setup({
  join = vi.fn(async () => ({ joined: true })),
  identityShared = true,
  storage = fakeStorage(),
} = {}) {
  const document = fakeDocument();
  let t = 1_000_000;
  const changed = vi.fn();
  const refreshed = vi.fn();
  const open = vi.fn();
  const bubble = createRaffleBubble({
    document,
    icon: () => document.createElement('svg'),
    join,
    open,
    changed,
    refreshed,
    now: () => t,
    storage,
  });
  const input = {
    raffle: { open: true, window_id: 'r1', joined: false },
    offered: true,
    active: true,
    onRaffle: false,
    identityShared,
  };
  return {
    bubble,
    input,
    join,
    open,
    changed,
    refreshed,
    document,
    storage,
    advance: (ms) => {
      t += ms;
    },
  };
}
const flush = () => new Promise((r) => globalThis.setTimeout(r, 0));

describe('bulle Tombola — ce qu’elle montre', () => {
  const base = {
    offered: true,
    active: true,
    joined: false,
    onRaffle: false,
    identityShared: true,
    windowId: 'r1',
    local: null,
    now: 0,
  };
  it('cachée : module absent, tombola fermée, déjà inscrit (Core), sur la page Tombola', () => {
    expect(raffleBubbleView({ ...base, offered: false })).toBeNull();
    expect(raffleBubbleView({ ...base, active: false })).toBeNull();
    expect(raffleBubbleView({ ...base, joined: true })).toBeNull();
    expect(raffleBubbleView({ ...base, onRaffle: true })).toBeNull();
  });
  it('« Rejoindre » seulement avec l’identité Twitch partagée (sinon le parcours de la page Tombola)', () => {
    expect(raffleBubbleView(base)).toEqual({ mode: 'open', canJoin: true });
    expect(raffleBubbleView({ ...base, identityShared: false })).toEqual({
      mode: 'open',
      canJoin: false,
    });
  });
  it('refus : réessayer seulement quand c’est utile ; une nouvelle tombola repart de zéro', () => {
    const err = (code) =>
      raffleBubbleView({
        ...base,
        local: { windowId: 'r1', status: 'error', code },
      });
    expect(err('raffle_closed')).toMatchObject({
      mode: 'error',
      canJoin: false,
      message: 'Fermée',
    });
    expect(err('viewer_blocked')).toMatchObject({
      canJoin: false,
      message: 'Indisponible',
    });
    expect(err('extension_join_disabled')).toMatchObject({
      canJoin: false,
      message: 'Par le chat',
    });
    expect(err('identity_required')).toMatchObject({ canJoin: false });
    expect(err('network_error')).toMatchObject({
      mode: 'error',
      canJoin: true,
      message: 'Échec',
    });
    expect(err('raffle_paused')).toMatchObject({
      canJoin: true,
      message: 'En pause',
    });
    expect(
      raffleBubbleView({
        ...base,
        windowId: 'r2',
        local: { windowId: 'r1', status: 'error', code: 'raffle_closed' },
      }),
    ).toEqual({ mode: 'open', canJoin: true });
  });
  it('après l’inscription : « Inscrit » quelques secondes, puis rien', () => {
    const local = { windowId: 'r1', status: 'joined', at: 0 };
    expect(
      raffleBubbleView({ ...base, joined: true, local, now: 100 }),
    ).toEqual({ mode: 'joined' });
    expect(
      raffleBubbleView({
        ...base,
        joined: true,
        local,
        now: JOINED_SHOWN_MS + 1,
      }),
    ).toBeNull();
    expect(
      raffleBubbleView({
        ...base,
        joined: false,
        local,
        now: JOINED_SHOWN_MS + 1,
      }),
    ).toBeNull();
  });
});

describe('bulle Tombola — inscription sur place', () => {
  it('un clic = une inscription : pendant la requête le bouton attend, un double clic ne réinscrit pas ; « Inscrit » puis disparition', async () => {
    let resolve;
    const join = vi.fn(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const s = setup({ join });
    const node = s.bubble.render(s.input);
    expect(text(node)).toContain('Tombola');
    const btn = find(node, 'rl-raffle-toast__join');
    expect(btn.textContent).toBe('Rejoindre');
    btn.click();
    btn.click(); // the same button before the redraw: the controller refuses a second intent
    const busy = find(s.bubble.render(s.input), 'rl-raffle-toast__join');
    expect(busy.disabled).toBe(true);
    expect(busy.attrs['aria-busy']).toBe('true');
    busy.click();
    expect(join).toHaveBeenCalledTimes(1);
    resolve({ joined: true, duplicate: false });
    await flush();
    expect(s.refreshed).toHaveBeenCalledTimes(1);
    const joined = s.bubble.render({
      ...s.input,
      raffle: { ...s.input.raffle, joined: true },
    });
    expect(text(joined)).toContain('Inscrit');
    expect(find(joined, 'rl-raffle-toast__join')).toBeNull();
    expect(s.document.timers.some((x) => x.ms >= JOINED_SHOWN_MS)).toBe(true);
    s.advance(JOINED_SHOWN_MS + 10);
    expect(
      s.bubble.render({
        ...s.input,
        raffle: { ...s.input.raffle, joined: true },
      }),
    ).toBeNull();
  });

  it('déjà inscrit (le Core rejoue l’inscription) : comme une réussite, aucune seconde inscription', async () => {
    const s = setup({
      join: vi.fn(async () => ({
        joined: true,
        duplicate: true,
        already_joined: true,
      })),
    });
    find(s.bubble.render(s.input), 'rl-raffle-toast__join').click();
    await flush();
    expect(text(s.bubble.render(s.input))).toContain('Inscrit');
  });

  it('échec réseau : retour court et « Réessayer », qui relance l’inscription et réussit', async () => {
    const join = vi
      .fn()
      .mockRejectedValueOnce(
        Object.assign(new Error('x'), { code: 'network_error' }),
      )
      .mockResolvedValueOnce({ joined: true });
    const s = setup({ join });
    find(s.bubble.render(s.input), 'rl-raffle-toast__join').click();
    await flush();
    const failed = s.bubble.render(s.input);
    expect(find(failed, 'rl-raffle-toast__msg').textContent).toBe('Échec');
    const retry = find(failed, 'rl-raffle-toast__join');
    expect(retry.textContent).toBe('Réessayer');
    retry.click();
    await flush();
    expect(join).toHaveBeenCalledTimes(2);
    expect(text(s.bubble.render(s.input))).toContain('Inscrit');
  });

  it('tombola fermée par le Core : « Fermée », plus de bouton ; fermée pendant la requête : la bulle disparaît sans erreur', async () => {
    let reject;
    const s = setup({
      join: vi.fn(
        () =>
          new Promise((_, r) => {
            reject = r;
          }),
      ),
    });
    find(s.bubble.render(s.input), 'rl-raffle-toast__join').click();
    // The raffle closes while the request runs: the next state hides the bubble.
    expect(s.bubble.render({ ...s.input, active: false })).toBeNull();
    reject(Object.assign(new Error('x'), { code: 'raffle_closed' }));
    await flush();
    expect(s.bubble.render({ ...s.input, active: false })).toBeNull();
    // Still open on this screen (state not refreshed yet): the refusal, no retry.
    const closed = s.bubble.render(s.input);
    expect(find(closed, 'rl-raffle-toast__msg').textContent).toBe('Fermée');
    expect(find(closed, 'rl-raffle-toast__join')).toBeNull();
  });

  it('identité non partagée : pas de « Rejoindre », seulement l’accès à la page Tombola (parcours Twitch)', () => {
    const s = setup({ identityShared: false });
    const node = s.bubble.render(s.input);
    expect(text(node)).not.toContain('Rejoindre');
    // « Voir » and the title both lead to the Tombola page, where the identity-share path lives.
    const see = find(node, 'is-see');
    expect(see.textContent).toBe('Voir');
    see.click();
    find(node, 'rl-raffle-toast__open').click();
    expect(s.open).toHaveBeenCalledTimes(2);
    expect(s.join).not.toHaveBeenCalled();
  });
});

describe('notification Tombola — masquer', () => {
  it('« × » la masque pour cette tombola, retenu sur l’appareil ; la tombola suivante s’annonce de nouveau', () => {
    const s = setup();
    const node = s.bubble.render(s.input);
    expect(text(node)).toContain('Tombola ouverte !');
    find(node, 'rl-raffle-toast__hide').click();
    expect(s.changed).toHaveBeenCalled();
    expect(s.bubble.render(s.input)).toBeNull();
    expect(s.storage.getItem(HIDDEN_KEY)).toBe('r1');
    // A reload (a new notification, same device): still hidden for r1.
    const again = setup({ storage: s.storage });
    expect(again.bubble.render(again.input)).toBeNull();
    // The next raffle shows again.
    const next = {
      ...again.input,
      raffle: { ...again.input.raffle, window_id: 'r2' },
    };
    expect(text(again.bubble.render(next))).toContain('Tombola ouverte !');
    expect(s.join).not.toHaveBeenCalled();
  });

  it('stockage refusé (navigation privée) : masquée pour cette page quand même', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    const s = setup({ storage: broken });
    find(s.bubble.render(s.input), 'rl-raffle-toast__hide').click();
    expect(s.bubble.render(s.input)).toBeNull();
  });

  it('vue pure : masquée = rien', () => {
    expect(
      raffleBubbleView({
        offered: true,
        active: true,
        joined: false,
        onRaffle: false,
        identityShared: true,
        windowId: 'r1',
        local: null,
        now: 0,
        dismissed: true,
      }),
    ).toBeNull();
  });
});
