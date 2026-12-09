import type { CpAction } from '@raptoru/schemas';
import { insertWordGameSteps } from '../commands/steps.js';
import type { Clock } from '../clock.js';
import type { Queryable } from '../db/db.js';
import { waitText } from '../random-ban/pricing.js';
import type { CpTwitchActions } from './twitch-actions.js';

// « Couleur Dragon » (docs/DRAGON_OVERLAY.md § 11.4): a redemption that did not change the dragon gets ONE chat line
// with the real cause and the real refund outcome — « remboursés » only once Twitch accepted the CANCELED. Applied:
// nothing said. One line per redemption (idempotency key), whoever calls first: the reception, Studio's report, the
// sweep, the expiry, or Twitch's answer to the refund. A Studio test (simulation) writes nothing in the chat.

export type DragonRefund = 'done' | 'failed' | 'unknown' | 'unmanaged' | 'kept';

const OUTCOME: Record<DragonRefund, string> = {
  done: 'Tes points ont été remboursés.',
  failed:
    'Le remboursement automatique a échoué : un modérateur va te rembourser.',
  unknown: 'Remboursement non confirmé par Twitch : un modérateur va vérifier.',
  unmanaged: 'Un modérateur peut te rembourser tes points.',
  kept: 'Tes points ne sont pas remboursés : une autre action de la récompense a eu lieu.',
};

/** Why the dragon did not change, from the result's error (null: not a refusal the viewer is told about). */
export function dragonCause(error: string, retryAfterMs?: number) {
  if (error.startsWith('dragon_color_unknown')) return 'couleur invalide';
  if (error.startsWith('dragon_cooldown'))
    return `la couleur du dragon vient de changer, prochain changement possible dans ${waitText(retryAfterMs ?? 0)}`;
  if (error.startsWith('dragon_unavailable'))
    return 'le dragon est indisponible pour le moment';
  if (
    error.startsWith('dragon_studio_absent') ||
    error.startsWith('studio_absent') ||
    error.startsWith('expiré : Studio absent')
  )
    return 'le dragon ne peut pas changer de couleur pour le moment (Studio du streamer absent)';
  if (error.startsWith('expiré'))
    return 'le dragon n’a pas pu changer de couleur à temps';
  if (error.startsWith('execution_unknown')) return null;
  return error.includes('OBS')
    ? 'le dragon n’a pas pu changer de couleur (overlay du dragon non connecté dans OBS)'
    : 'le dragon n’a pas pu changer de couleur (Studio n’a pas pu l’appliquer)';
}

export const dragonLine = (
  name: string,
  error: string,
  refund: DragonRefund,
  retryAfterMs?: number,
) => {
  const cause = dragonCause(error, retryAfterMs);
  return cause ? `@${name}, ${cause}. ${OUTCOME[refund]}` : null;
};

/**
 * Tells the viewer of a failed « Couleur Dragon » redemption, once its refund outcome is known (inside the caller's
 * transaction). A CANCELED asked and not answered yet: nothing now (Twitch's answer calls this again).
 */
export async function tellDragon(
  q: Queryable,
  d: { clock: Clock; twitch?: CpTwitchActions },
  channelId: string,
  source: string,
  redemptionId: string,
) {
  if (source !== 'twitch') return;
  const row = (
    await q.query<{
      reward_id: string;
      user_name: string;
      twitch_status: string | null;
      actions: CpAction[];
      results: {
        index: number;
        status: string;
        error?: string;
        retry_after_ms?: number;
      }[];
    }>(
      `select reward_id, user_name, twitch_status, actions, results from cp_redemptions
        where channel_id = $1 and source = 'twitch' and redemption_id = $2`,
      [channelId, redemptionId],
    )
  )[0];
  // Already canceled on Twitch when it arrived: its points went back without Raptoru.
  if (!row || row.twitch_status === 'canceled') return;
  const i = row.actions.findIndex(
    (a) => a.type === 'interaction' && a.interaction === 'dragon_color',
  );
  const r = row.results.find((x) => x.index === i);
  if (i < 0 || r?.status !== 'failed' || !r.error) return;
  const asked = await d.twitch?.ofRedemption(q, channelId, redemptionId);
  if (
    asked &&
    (asked.payload.status !== 'CANCELED' ||
      asked.status === 'queued' ||
      asked.status === 'running')
  )
    return;
  const refund: DragonRefund = asked
    ? (asked.status as 'done' | 'failed' | 'unknown')
    : d.twitch && (await d.twitch.managed(q, channelId, row.reward_id))
      ? 'kept'
      : 'unmanaged';
  const text = dragonLine(row.user_name, r.error, refund, r.retry_after_ms);
  if (!text) return;
  await insertWordGameSteps(q, {
    channelId,
    now: d.clock.now(),
    origin: 'mini_game',
    drafts: [
      {
        idempotencyKey: `dragon:cp:${redemptionId}`.slice(0, 200),
        mode: 'normal',
        text,
      },
    ],
  });
}
