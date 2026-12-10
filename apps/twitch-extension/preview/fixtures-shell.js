// Fictitious data of the shell for the whole-extension preview (fake-ebs.js): the viewer's « Mes actions » (the
// session's action_receipts / recent_activity, shown by the mini-profile's Historique tab and the Historique screen)
// and an open Tombola that the viewer has not joined (its notification at the bottom of every screen). Times are
// relative to the page load. Never real viewers: the names are invented.

const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();

/** The rows the Core sends (ext-facade.ts receipts): one of each status family, newest first once sorted. */
export function shellHistory() {
  return {
    action_receipts: [
      {
        id: 'pv-r1',
        action: 'tts',
        label: 'TTS',
        status: 'queued',
        cost: 7500,
        currency: 'jetons',
        created_at: ago(1),
      },
      {
        id: 'pv-r2',
        action: 'bonk',
        label: 'Bonk',
        detail: 'Bonk',
        quantity: 3,
        status: 'executed',
        cost: 600,
        currency: 'jetons',
        created_at: ago(6),
      },
      {
        id: 'pv-r3',
        action: 'soundboard',
        label: 'Soundboard',
        detail: 'Son 07 lo',
        status: 'refunded',
        cost: 1200,
        currency: 'jetons',
        created_at: ago(18),
      },
      {
        id: 'pv-r4',
        action: 'tts',
        label: 'TTS',
        status: 'credit_restored',
        cost: 1,
        currency: 'channelpoints',
        created_at: ago(41),
      },
      {
        id: 'pv-r5',
        action: 'bonk',
        label: 'Bonk',
        detail: 'Bonk',
        status: 'failed_no_charge',
        cost: 200,
        currency: 'jetons',
        created_at: ago(63),
      },
    ],
    recent_activity: [
      {
        id: 'pv-a1',
        action: 'soundboard',
        detail: 'Son 02',
        cost: 800,
        currency: 'jetons',
        created_at: ago(12),
      },
      {
        id: 'pv-a2',
        action: 'bonk',
        detail: 'Bonk',
        target_login: 'Viewer_C',
        cost: 200,
        currency: 'jetons',
        created_at: ago(29),
      },
      {
        id: 'pv-a3',
        action: 'soundboard',
        detail: 'Aléatoire',
        cost: 500,
        currency: 'jetons',
        created_at: ago(95),
      },
    ],
  };
}

/** Hook of fake-ebs.js session(): the session/state answer gets the history; the Tombola stays open, not joined. */
export function withShell(out, { joined = false } = {}) {
  Object.assign(out, shellHistory());
  if (out.raffle) out.raffle.joined = joined;
  return out;
}
