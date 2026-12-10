// Preview — the moderators' side of Chaos (docs/chaos/EXTENSION_INTERACTIONS.md § 9): the console's « Chaos » section
// and the Chaos block of the viewer card read `overview.chaos` and send `chaos` commands to /moderation/v2/actions. Here
// both are answered from this page's memory, in the Core's shapes (ChaosService.moderationView / applyModeration):
// effects on screen, waiting, done, stopped, refunded. Each action changes only this page (nothing is played, nothing
// is debited or refunded anywhere); the same rules as the Core: a reason, a refund once, a key answered once.
// Invented pseudonyms; viewer ids of the calibration fixtures (their cards open).

const at = (s) => new Date(Date.now() - s * 1000).toISOString();
const uuid = (n) => `c4a05000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const base = (n, o) => ({
  id: uuid(n),
  preset: null,
  level: null,
  choice: {},
  price: 0,
  payment: 'jetons',
  charged: false,
  code: null,
  reason: null,
  refund_status: 'none',
  actor: null,
  played_ms: null,
  refunded_at: null,
  refund_reason: null,
  created_at: at(60),
  started_at: null,
  ended_at: null,
  ...o,
});

const rows = [
  base(1, {
    effect: 'fog',
    viewer_id: '1001',
    viewer_name: 'Capitaine_Tofu',
    duration_ms: 20_000,
    price: 15_000,
    status: 'started',
    created_at: at(14),
    started_at: at(6),
  }),
  base(2, {
    effect: 'mirror',
    viewer_id: '1002',
    viewer_name: 'LunaPixel',
    duration_ms: 15_000,
    price: 15_000,
    status: 'queued',
    created_at: at(10),
  }),
  base(3, {
    effect: 'zoom',
    viewer_id: '1003',
    viewer_name: 'Viewer_C',
    duration_ms: 10_000,
    price: 10_000,
    status: 'queued',
    created_at: at(5),
  }),
  base(4, {
    effect: 'shake',
    viewer_id: '1004',
    viewer_name: 'Viewer_D',
    duration_ms: 10_000,
    price: 5_000,
    status: 'ended',
    created_at: at(260),
    started_at: at(250),
    ended_at: at(240),
    played_ms: 10_000,
  }),
  base(5, {
    effect: 'blur',
    viewer_id: '1002',
    viewer_name: 'LunaPixel',
    duration_ms: 20_000,
    price: 15_000,
    status: 'ended',
    code: 'stopped_by_moderator',
    reason: 'trop long en boss fight',
    actor: 'Modo_Bleu',
    created_at: at(420),
    started_at: at(410),
    ended_at: at(400),
    played_ms: 10_000,
  }),
  base(6, {
    effect: 'vhs',
    viewer_id: '1001',
    viewer_name: 'Capitaine_Tofu',
    duration_ms: 10_000,
    price: 5_000,
    status: 'expired',
    code: 'queue_expired',
    reason: 'queue_expired',
    refund_status: 'refunded',
    refunded_at: at(600),
    refund_reason: 'queue_expired',
    created_at: at(800),
    ended_at: at(600),
  }),
  base(7, {
    effect: 'flip',
    viewer_id: '1005',
    viewer_name: 'Viewer_E',
    duration_ms: 10_000,
    price: 25_000,
    status: 'canceled',
    code: 'canceled_by_moderator',
    reason: 'doublon',
    actor: 'Modo_Bleu',
    refund_status: 'refunded',
    refunded_at: at(900),
    refund_reason: 'doublon',
    created_at: at(910),
    ended_at: at(900),
  }),
  base(8, {
    effect: 'color',
    viewer_id: '7',
    viewer_name: 'Modération',
    duration_ms: 15_000,
    payment: 'gift',
    status: 'ended',
    created_at: at(1200),
    started_at: at(1190),
    ended_at: at(1175),
    played_ms: 15_000,
  }),
];
let paused = false;
const answered = new Map(); // idempotency key → the first answer

const FINAL = new Set(['ended', 'failed', 'canceled', 'expired']);
function modView(r, t) {
  const started = Date.parse(r.started_at ?? '');
  const out = {
    ...r,
    refundable:
      FINAL.has(r.status) && r.refund_status === 'none' && r.payment !== 'gift',
  };
  if (r.status === 'started') {
    out.remaining_s = Math.max(
      0,
      Math.ceil((started + r.duration_ms - t) / 1000),
    );
    out.progress = Math.min(1, Math.max(0, (t - started) / r.duration_ms));
  }
  return out;
}

/** `overview.chaos`: the same keys as the Core's (ChaosService.moderationView). */
function chaos() {
  const t = Date.now();
  // The effect on screen ends by itself (played, not refunded), as Studio would report.
  for (const r of rows)
    if (r.status === 'started' && Date.parse(r.started_at) + r.duration_ms <= t)
      Object.assign(r, {
        status: 'ended',
        ended_at: new Date(t).toISOString(),
        played_ms: r.duration_ms,
      });
  const queue = rows.filter((r) => r.status === 'queued');
  return {
    module_state: paused ? 'paused' : 'active',
    enabled: true,
    queue_max: 3,
    burst_max: 10,
    active: rows
      .filter((r) => r.status === 'started')
      .map((r) => modView(r, t)),
    queue: queue.map((r, i) => ({
      ...modView(r, t),
      position: i + 1,
      eta_s: 10 + i * 15,
    })),
    burst: [],
    recent: [...rows]
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      .map((r) => modView(r, t)),
    credits_pending: [],
  };
}

const refuse = (code, status = 409) =>
  Promise.reject(
    Object.assign(new Error(code), {
      code,
      status,
      details: { ok: false, error: code },
    }),
  );

function apply(cmd) {
  const reason = String(cmd.reason ?? '').trim();
  const r = rows.find((x) => x.id === cmd.id);
  const now = new Date().toISOString();
  const refund = (why) =>
    Object.assign(r, {
      refund_status: 'refunded',
      refunded_at: now,
      refund_reason: why,
    });
  if (cmd.action === 'pause')
    return (
      (paused = cmd.paused),
      { ok: true, module_state: paused ? 'paused' : 'active' }
    );
  if (!['stop', 'cancel', 'refund'].includes(cmd.action))
    return refuse('not_available');
  if (!r) return refuse('request_not_found', 404);
  if (reason.length < 3) return refuse('reason_required', 400);
  if (cmd.action === 'refund') {
    if (!FINAL.has(r.status)) return refuse('not_terminal');
    if (r.payment === 'gift') return refuse('nothing_to_refund');
    if (r.refund_status === 'refunded') return refuse('already_refunded');
    refund(reason);
    return { ok: true, refunded: true };
  }
  if (r.status === 'started') {
    const played = Date.now() - Date.parse(r.started_at);
    const give = cmd.refund ?? played < 0.25 * r.duration_ms;
    Object.assign(r, {
      status: 'ended',
      ended_at: now,
      played_ms: played,
      code: 'stopped_by_moderator',
      reason,
      actor: 'Toi_Apercu',
    });
    if (give) refund(reason);
    return { ok: true, status: 'ended', refunded: give };
  }
  if (r.status !== 'queued') return refuse('not_open');
  Object.assign(r, {
    status: 'canceled',
    ended_at: now,
    code: 'canceled_by_moderator',
    reason,
    actor: 'Toi_Apercu',
  });
  if (cmd.refund !== false) refund(reason);
  return { ok: true, status: 'canceled', refunded: cmd.refund !== false };
}

/**
 * fake-ebs.js's hook: the console's overview gets `chaos`, the `chaos` commands act on this page's memory. Anything
 * else: null (the next source answers).
 */
export async function interactionsCall(method, path, body, key, calibration) {
  if (method === 'GET' && path === '/moderation/v2/overview')
    return { ...(await calibration(method, path)), chaos: chaos() };
  if (
    method !== 'POST' ||
    path !== '/moderation/v2/actions' ||
    body?.command?.action !== 'chaos'
  )
    return null;
  if (key && answered.has(key)) return answered.get(key);
  const out = await apply(body.command.command ?? {});
  if (key) answered.set(key, out);
  return out;
}
