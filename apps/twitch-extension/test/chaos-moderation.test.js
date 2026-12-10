/* global setTimeout */
import { describe, expect, it, vi } from 'vitest';
import {
  createFxCore,
  chaosErrorText,
} from '../extension/modules/interactions/fx-core.js';
import { createFxModeration } from '../extension/modules/interactions/moderation-fx.js';
import { moderationSections } from '../extension/shared/module-registry.js';
import '../extension/modules/interactions/module.js';

// Chaos — the moderators' side in the extension (docs/chaos/EXTENSION_INTERACTIONS.md § 9): the console's « Chaos »
// section and the viewer card's Chaos block, on the Core's `overview.chaos` and its `chaos` commands. A reason on every
// action, ONE intent key per question (a retry after a lost answer is answered once by the Core), the refund button only
// where the Core says `refundable`. No browser: a tiny fake DOM (the view writes HTML strings).

const J = (n) => `${n.toLocaleString('fr-FR')} J`;
const at = (s) => new Date(1_000_000 - s * 1000).toISOString();
const row = (id, o) => ({
  id: `c4a05000-0000-4000-8000-00000000000${id}`,
  preset: null,
  level: null,
  choice: {},
  duration_ms: 10_000,
  price: 15_000,
  payment: 'jetons',
  charged: false,
  status: 'ended',
  code: null,
  reason: null,
  refund_status: 'none',
  refundable: false,
  viewer_id: '1001',
  viewer_name: 'Tofu <b>',
  created_at: at(60),
  started_at: null,
  ended_at: at(30),
  ...o,
});
const ACTIVE = row(1, {
  effect: 'fog',
  status: 'started',
  started_at: at(5),
  remaining_s: 5,
  progress: 0.5,
  ended_at: null,
});
const QUEUED = row(2, {
  effect: 'mirror',
  status: 'queued',
  viewer_id: '1002',
  viewer_name: 'Luna',
  position: 1,
  eta_s: 10,
  ended_at: null,
});
const DONE = row(3, { effect: 'shake', price: 5000, refundable: true });
const REFUNDED = row(4, {
  effect: 'vhs',
  status: 'canceled',
  code: 'canceled_by_moderator',
  reason: 'doublon',
  refund_status: 'refunded',
});
const STOPPED = row(5, {
  effect: 'blur',
  code: 'stopped_by_moderator',
  viewer_id: '1002',
  viewer_name: 'Luna',
  refundable: true,
});
const GIFT = row(6, {
  effect: 'color',
  payment: 'gift',
  price: 0,
  viewer_id: '7',
  viewer_name: 'Modération',
});
const OVERVIEW = {
  chaos: {
    module_state: 'active',
    enabled: true,
    active: [ACTIVE],
    queue: [QUEUED],
    burst: [],
    recent: [QUEUED, ACTIVE, DONE, REFUNDED, STOPPED, GIFT],
    credits_pending: [],
  },
};

function fake() {
  const node = {
    className: '',
    innerHTML: '',
    listeners: {},
    addEventListener: (t, f) => (node.listeners[t] = f),
    contains: () => true,
    querySelector: () => null,
  };
  const svg = () => {
    const attrs = {};
    return {
      setAttribute: (k, v) => (attrs[k] = v),
      set innerHTML(v) {
        attrs._ = v;
      },
      get outerHTML() {
        return `<svg class="${attrs.class ?? ''}">${attrs._ ?? ''}</svg>`;
      },
    };
  };
  const document = {
    createElement: () => node,
    createElementNS: svg,
    activeElement: null,
    defaultView: { setTimeout: () => 0, clearTimeout: () => {} },
  };
  const click = (dataset) =>
    node.listeners.click({
      target: { closest: () => ({ dataset }) },
      stopPropagation() {},
    });
  const type = (value) =>
    node.listeners.input({
      target: { matches: (s) => s === '[data-reason]', value },
    });
  return { document, node, click, type };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

function client({ failFirst = false } = {}) {
  let failed = false;
  return {
    modV2Act: vi.fn(async () => {
      if (failFirst && !failed) {
        failed = true;
        throw Object.assign(new Error('network_error'), {
          code: 'network_error',
        });
      }
      return { ok: true };
    }),
  };
}

function mount({ c = client(), viewerId = null } = {}) {
  const f = fake();
  const fx = createFxCore({ client: c, overview: () => OVERVIEW });
  const v = createFxModeration({
    document: f.document,
    getMock: fx.getMock,
    capS: fx.capS,
    viewerId,
    now: () => 1_000_000,
  });
  v.paint();
  return { ...f, c, v };
}

describe('Chaos moderation (extension)', () => {
  it('registers the console section « Chaos » with its viewer-card block, offered only when the Core has Chaos', () => {
    const d = moderationSections().find((s) => s.key === 'chaos');
    expect(d?.label).toBe('Chaos');
    expect(typeof d?.viewer).toBe('function');
    expect(d.available(OVERVIEW)).toBe(true);
    expect(d.available({})).toBe(false);
    expect(d.summary(OVERVIEW).text).toBe('1 à l’écran · 1 en attente');
  });

  it('the purchases: viewer (opens the card, escaped), effect, amount, status; refund only where the Core allows it', () => {
    const { node } = mount();
    const h = node.innerHTML;
    expect(h).toContain('À l’écran · 1/');
    expect(h).toContain('En attente · 1/3');
    expect(h).toContain(
      'data-act="open-viewer" data-id="1001">Tofu &lt;b&gt;</button>',
    );
    // History = what is over (what plays or waits is above), newest first.
    const hist = h.slice(h.indexOf('Achats récents'));
    expect(hist).toContain('Tremblement');
    expect(hist).toContain(J(5000));
    expect(hist).toContain('ixm-st--done">Joué<');
    expect(hist).toContain('ixm-st--removed">Arrêté<');
    expect(hist).toContain('Retiré<i> · rendu</i>');
    expect(hist).toContain('offert');
    expect(hist).not.toContain('Miroir'); // waiting: above, not in the history
    expect(hist.match(/data-fx="ask-refund"/g)).toHaveLength(2); // DONE and STOPPED, never the refunded one or the gift
    expect(hist).toContain(`data-fx="ask-refund" data-id="${DONE.id}"`);
    expect(hist).toContain(`data-fx="ask-refund" data-id="${STOPPED.id}"`);
  });

  it('a refund needs a reason, keeps ONE intent key across a retry, and is the Core’s `chaos.refund`', async () => {
    const { node, click, type, c } = mount({ c: client({ failFirst: true }) });
    click({ fx: 'ask-refund', id: DONE.id });
    expect(node.innerHTML).toContain(`Rendre ${J(5000)} à Tofu &lt;b&gt;`);
    click({ fx: 'do-refund' });
    await flush();
    expect(c.modV2Act).not.toHaveBeenCalled();
    expect(node.innerHTML).toContain('Un motif est obligatoire');
    type('ok');
    click({ fx: 'do-refund' });
    await flush();
    expect(c.modV2Act).not.toHaveBeenCalled(); // 3 characters at least, like the Core
    type('bug du jeu');
    click({ fx: 'do-refund' });
    await flush();
    expect(node.innerHTML).toContain('Connexion au service impossible');
    click({ fx: 'do-refund' });
    await flush();
    expect(c.modV2Act).toHaveBeenCalledTimes(2);
    const [[cmd1, key1], [cmd2, key2]] = c.modV2Act.mock.calls;
    expect(cmd1).toEqual({
      action: 'chaos',
      command: { action: 'refund', id: DONE.id, reason: 'bug du jeu' },
    });
    expect(cmd2).toEqual(cmd1);
    expect(key1).toBeTruthy();
    expect(key2).toBe(key1);
    expect(node.innerHTML).toContain('Rendu au viewer.');
  });

  it('remove a waiting request (and give back) or stop what plays (without refund): reason sent, one key per question', async () => {
    const { click, type, c } = mount();
    click({ fx: 'ask-cancel', id: QUEUED.id });
    type('doublon');
    click({ fx: 'do-cancel', refund: '1' });
    await flush();
    click({ fx: 'ask-stop', id: ACTIVE.id });
    type('trop fort');
    click({ fx: 'do-stop', refund: '0' });
    await flush();
    const [[cancel, k1], [stop, k2]] = c.modV2Act.mock.calls;
    expect(cancel.command).toEqual({
      action: 'cancel',
      id: QUEUED.id,
      refund: true,
      reason: 'doublon',
    });
    expect(stop.command).toEqual({
      action: 'stop',
      id: ACTIVE.id,
      refund: false,
      reason: 'trop fort',
    });
    expect(k1).not.toBe(k2);
  });

  it('the viewer card: his purchases only, with their actions; nothing at all for a viewer who never bought', () => {
    const luna = mount({ viewerId: '1002' }).node.innerHTML;
    expect(luna).toContain('<span>Chaos</span>');
    expect(luna).toContain('Miroir');
    expect(luna).toContain('Flou');
    expect(luna).not.toContain('Brouillard');
    expect(luna).toContain(`data-fx="ask-cancel" data-id="${QUEUED.id}"`);
    expect(luna).not.toContain('data-act="open-viewer"'); // his own card: no link to it
    expect(mount({ viewerId: '999' }).node.innerHTML).toBe('');
  });

  it('refusals in words', () => {
    expect(chaosErrorText({ code: 'self_moderation' })).toBe(
      'Tu ne peux pas agir sur ton propre achat.',
    );
    expect(chaosErrorText({ code: 'already_refunded' })).toBe(
      'Déjà remboursé.',
    );
    expect(
      chaosErrorText({ code: 'forbidden', details: { grant: 'wallet' } }),
    ).toBe('Permission « Admin Wallet » requise.');
    expect(chaosErrorText({ code: 'reason_required' })).toBe(
      'Un motif est obligatoire.',
    );
  });
});
