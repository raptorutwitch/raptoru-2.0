// How an interaction row of a history reads (cost, icon, quantity): the viewer's « Historique » (ui.js) and the
// moderation V1 history (moderation-v1.js).
const fmt = (n) => Number(n || 0).toLocaleString('fr-FR');

export function historyCost(row) {
  if (row?.cost == null || !Number.isFinite(Number(row.cost))) return '';
  const units = {
    channelpoints: 'PDC',
    jetons: 'jetons',
  };
  const unit = units[row.currency] || String(row.currency || 'unités');
  return `${fmt(row.cost)} ${unit}`;
}

export function historyActionIcon(action) {
  return ({ tts: '💬', soundboard: '🔊', bonk: '🔨' })[String(action || '').toLowerCase()] || '✦';
}

export function historyQuantity(row) {
  const quantity = Number(row?.quantity ?? row?.count);
  return Number.isFinite(quantity) && quantity > 1 ? ` ×${fmt(quantity)}` : '';
}

// « Mes actions » of the viewer (the session's receipts and recent plays): the Historique screen (app/panel.js) and the
// mini-profile's Historique tab (mini-profile.js) read the same rows, the same words.
const ACTION_LABELS = { tts: 'TTS', soundboard: 'Soundboard', bonk: 'Bonk' };
/** status → [short, long]. */
export const HISTORY_STATUS = {
  queued: ['En file', 'En file · en attente de SAMMI'],
  processing: ['Envoi', 'Transmis à SAMMI'],
  accepted: ['Acceptée', 'Acceptée · en attente du bridge'],
  dispatched: ['Transmise', 'Transmise à SAMMI'],
  executed: ['Exécutée', 'Exécutée'],
  enabled: ['Activé', 'Activé'],
  disabled: ['Désactivé', 'Désactivé'],
  failed: ['Échec', 'Échec d’exécution'],
  timeout: ['Délai', 'Délai dépassé · exécution non confirmée'],
  uncertain: ['Incertain', 'Exécution non confirmée'],
  no_active: ['Aucun actif', 'Aucun TTS actif'],
  played: ['Joué', 'Joué'],
  refunded: ['Remboursé', 'Remboursé'],
  refund_pending: ['Rembours.', 'Remboursement en cours'],
  failed_no_charge: ['Échec · 0 perdu', 'Échec — aucun jeton perdu'],
  credit_restored: ['Crédit restauré', 'Crédit restauré — réessaie'],
  review: ['Vérif.', 'Vérification nécessaire'],
};

/** The viewer's actions, newest first: receipts, then the recent plays they do not already cover. */
export function historyRows(state, limit = 20) {
  const receipts = Array.isArray(state?.action_receipts) ? state.action_receipts : [];
  const ids = new Set(receipts.map((row) => String(row.id || '')));
  const played = (Array.isArray(state?.recent_activity) ? state.recent_activity : [])
    .filter((row) => !ids.has(String(row.id || '')))
    .map((row) => ({ ...row, status: 'played' }));
  return [...receipts, ...played]
    .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime())
    .slice(0, limit);
}

/** One row as it reads: summary (« @other · » when someone else acted), cost, status words, time. */
export function historyLine(row, viewerLogin = '') {
  const status = HISTORY_STATUS[row?.status] ? row.status : 'review';
  const actionId = String(row?.action || '').toLowerCase();
  const login = String(row?.login ?? '').trim().replace(/^@+/, '');
  const viewer = String(viewerLogin ?? '').trim().replace(/^@+/, '');
  const identity = !login || (viewer && login.toLowerCase() === viewer.toLowerCase()) ? '' : `@${login} · `;
  const detail = actionId === 'tts' ? '' : String(row?.detail || '').trim();
  const targetLogin = String(row?.target_login ?? '').trim().replace(/^@+/, '');
  const date = new Date(row?.created_at || 0);
  const valid = !Number.isNaN(date.getTime()) && date.getTime() > 0;
  return {
    status,
    statusShort: HISTORY_STATUS[status][0],
    statusLabel: HISTORY_STATUS[status][1],
    actionId,
    icon: historyActionIcon(actionId),
    summary: `${identity}${detail || ACTION_LABELS[actionId] || row?.label || 'Interaction'}${historyQuantity(row)}${targetLogin ? ` → @${targetLogin}` : ''}`,
    cost: historyCost(row),
    when: valid ? date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '',
    iso: valid ? date.toISOString() : '',
  };
}
