/* global Response, setTimeout */
import { describe, expect, it, vi } from 'vitest';
import {
  createDragonModeration,
  dragonDelayText,
  dragonErrorText,
  dragonRowHtml,
  dragonSummary,
} from '../extension/shared/dragon-moderation.js';
import { moderationSections } from '../extension/shared/module-registry.js';
import { createClient } from '../extension/shared/api.js';

// Dragon — the moderators' side of the extension (docs/DRAGON_OVERLAY.md § 12): the same Core actions as Studio, the
// buttons the Core allows, one intent key per replay question, the right refund path per currency. No browser: a tiny
// fake DOM (the view writes HTML strings).

const ROW = {
  origin: 'extension',
  id: '11111111-1111-4111-8111-111111111111',
  at: '2026-12-10T20:00:00.000Z',
  viewer: { id: '42', name: 'Viewer <b>' },
  palette: { color1: '#112233', color2: '#445566' },
  amount: 500,
  currency: 'jetons',
  status: 'queued',
  detail: null,
  cancelable: true,
  refundable: true,
  replayable: true,
};
const POINTS = {
  ...ROW,
  origin: 'points',
  id: 'red-1',
  palette: 'glace',
  text: 'Glace',
  amount: 1000,
  currency: 'points',
  status: 'done',
  cancelable: false,
  refundable: true,
  refund: null,
};
const DELAYS = {
  mode: 'global',
  cooldown_s: 300,
  prix: 500,
  global_retry_after_ms: 0,
  viewers: [],
};

function fake() {
  const body = {
    innerHTML: '',
    querySelectorAll: () => [],
    querySelector: () => null,
  };
  const node = {
    className: '',
    listeners: {},
    set innerHTML(_) {},
    querySelector: () => body,
    addEventListener: (t, f) => (node.listeners[t] = f),
    contains: () => true,
  };
  const document = {
    createElement: () => node,
    activeElement: null,
    defaultView: { setTimeout: () => 0, clearTimeout: () => {} },
  };
  const click = (dataset) =>
    node.listeners.click({
      target: { closest: () => ({ dataset, disabled: false }) },
      stopPropagation() {},
    });
  const type = (value) =>
    node.listeners.input({ target: { matches: () => true, value } });
  return { document, body, click, type };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

function client(rows, { failFirst = false } = {}) {
  const calls = [];
  let failed = false;
  return {
    calls,
    moduleModerationRefund: vi.fn(async () => ({ refunded: 500 })),
    moduleModerationAdmin: vi.fn(async (id, action, input) => {
      calls.push({ id, action, input });
      if (action === 'historique') return { result: { items: rows } };
      if (action === 'delais') return { result: DELAYS };
      if (failFirst && !failed) {
        failed = true;
        throw Object.assign(new Error('network_error'), {
          code: 'network_error',
        });
      }
      return { result: {} };
    }),
  };
}

describe('Dragon moderation (extension) — pure parts', () => {
  it('a row shows only the actions the Core allows, escaped; the viewer card omits the name', () => {
    const html = dragonRowHtml(ROW);
    expect(html).toContain('Viewer &lt;b&gt;');
    expect(html).toContain('data-act="open-viewer" data-id="42"');
    expect(html.match(/data-drm="ask-/g)).toHaveLength(3);
    const done = dragonRowHtml({
      ...ROW,
      status: 'refunded',
      cancelable: false,
      refundable: false,
      replayable: false,
    });
    expect(done).not.toContain('data-drm');
    expect(done).toContain('Remboursé');
    expect(dragonRowHtml(ROW, { viewer: false })).not.toContain('open-viewer');
    // A colour that is not a hex code never reaches the style attribute.
    expect(
      dragonRowHtml({ ...ROW, palette: { color1: 'red;x:url(y)' } }),
    ).not.toContain('drm-sw');
    expect(dragonRowHtml(POINTS)).toContain('pts');
    expect(dragonRowHtml(POINTS)).toContain('<b>Glace</b>');
  });

  it('the delays line and the summary say the mode, the price and the wait', () => {
    expect(dragonDelayText(DELAYS)).toContain('toute la chaîne');
    expect(dragonDelayText(DELAYS)).toContain('prêt');
    expect(
      dragonDelayText({ ...DELAYS, global_retry_after_ms: 125_000 }),
    ).toContain('encore <b>2 min 5 s</b>');
    expect(dragonDelayText({ ...DELAYS, mode: 'off' })).not.toContain('5 min');
    expect(dragonSummary(null).text).toBe('Couleurs du dragon');
    expect(
      dragonSummary(
        { ...DELAYS, at: 1_000, global_retry_after_ms: 5_000 },
        2_000,
      ).text,
    ).toContain('data-until="6000"');
    expect(
      dragonSummary({ ...DELAYS, mode: 'individual', viewers: [{}, {}] }).text,
    ).toBe('2 en attente');
  });

  it('refusals in words: the Dragon’s own codes, then the extension’s', () => {
    expect(dragonErrorText({ code: 'self_moderation' })).toMatch(/propre/);
    expect(dragonErrorText({ code: 'already_refunded' })).toBe(
      'Déjà remboursé.',
    );
    expect(dragonErrorText({ code: 'forbidden' })).toMatch(/permission/);
  });

  it('registers the console section with its viewer-card block', () => {
    const d = moderationSections().find((x) => x.key === 'dragon');
    expect(d?.label).toBe('Dragon');
    expect(typeof d.mount).toBe('function');
    expect(typeof d.viewer).toBe('function');
  });

  it('the client sends a module action to the moderation door, the input in the body', async () => {
    const seen = [];
    const api = createClient({
      getToken: () => 'tok',
      apiBase: '/ext-lab/api',
      demoMode: false,
      fetchImpl: async (url, init) => {
        seen.push({ url, body: JSON.parse(init.body) });
        return new Response(
          JSON.stringify({ ok: true, result: { items: [] } }),
          { status: 200 },
        );
      },
    });
    await api.moduleModerationAdmin('dragon', 'historique', { limit: 5 });
    expect(seen).toEqual([
      {
        url: '/ext-lab/api/modules/v3/moderation/dragon/admin/historique',
        body: { input: { limit: 5 } },
      },
    ]);
  });
});

describe('Dragon moderation (extension) — the view', () => {
  it('reads history and delays; a replay keeps ONE intent key across a retry; a reason is required', async () => {
    const f = fake();
    const c = client([ROW], { failFirst: true });
    const v = createDragonModeration({
      document: f.document,
      client: c,
      now: () => 1_000_000,
    });
    v.paint();
    await flush();
    expect(c.calls.map((x) => x.action)).toEqual(['historique', 'delais']);
    expect(c.calls[0].input).toEqual({ limit: 50 });
    expect(f.body.innerHTML).toContain('Personnalisations');
    expect(f.body.innerHTML).toContain(
      'Mode, durée et prix : réglés dans Studio.',
    );
    f.click({ drm: 'ask-rejouer', id: ROW.id });
    expect(f.body.innerHTML).toContain(
      'Rejouer la personnalisation de Viewer &lt;b&gt; ?',
    );
    f.click({ drm: 'do' });
    await flush();
    expect(c.calls.some((x) => x.action === 'rejouer')).toBe(false); // no reason: nothing sent
    f.type('raté en live');
    f.click({ drm: 'do' });
    await flush();
    f.click({ drm: 'do' });
    await flush();
    const replays = c.calls.filter((x) => x.action === 'rejouer');
    expect(replays).toHaveLength(2);
    expect(replays[0].input).toMatchObject({
      activity_id: ROW.id,
      reason: 'raté en live',
    });
    expect(replays[0].input.key).toBeTruthy();
    expect(replays[1].input.key).toBe(replays[0].input.key);
  });

  it('refund: Jetons by the host’s refund, channel points by the Dragon’s Twitch refund', async () => {
    const f = fake();
    const c = client([ROW, POINTS]);
    const v = createDragonModeration({
      document: f.document,
      client: c,
      now: () => 1_000_000,
    });
    v.paint();
    await flush();
    f.click({ drm: 'ask-rembourser', id: ROW.id });
    f.type('jamais appliqué');
    f.click({ drm: 'do' });
    await flush();
    expect(c.moduleModerationRefund).toHaveBeenCalledWith(
      ROW.id,
      'jamais appliqué',
    );
    f.click({ drm: 'ask-rembourser', id: POINTS.id });
    f.type('raté');
    f.click({ drm: 'do' });
    await flush();
    expect(c.calls.find((x) => x.action === 'rembourser_points').input).toEqual(
      { redemption_id: 'red-1', reason: 'raté' },
    );
  });

  it('the viewer card: his rows only (limit 5), nothing at all when he has none', async () => {
    const f = fake();
    const c = client([]);
    const v = createDragonModeration({
      document: f.document,
      client: c,
      viewerId: '42',
      now: () => 1_000_000,
    });
    v.paint();
    await flush();
    expect(c.calls[0].input).toEqual({ viewer_id: '42', limit: 5 });
    expect(f.body.innerHTML).toBe('');
    const g = fake();
    const v2 = createDragonModeration({
      document: g.document,
      client: client([ROW]),
      viewerId: '42',
      now: () => 1_000_000,
    });
    v2.paint();
    await flush();
    expect(g.body.innerHTML).toContain('Dragon');
    expect(g.body.innerHTML).not.toContain('open-viewer');
  });
});
