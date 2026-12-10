import { choiceBox, esc, fmt, numberBox, pp, toast } from '../ds/ds.js';
import { postJson } from '../http.js';
import { modChanged, modErr, when } from '../mod/mod.js';
import { saveSetting } from '../module-settings.js';

// Modération › Autres modules › Dragon (docs/DRAGON_OVERLAY.md § 12) : l'historique des deux sources (extension en
// Jetons, récompense « Couleur Dragon » en points de chaîne), les délais en cours, et les actions des modérateurs —
// annuler une demande en attente (remboursée une fois), rembourser, rejouer sans débit, remettre les délais à zéro —
// chacune avec un motif, journalisée par le Core. Mode, durée et prix : les réglages du module (Studio).

interface Item {
  origin: 'extension' | 'points' | 'rejeu';
  id: string;
  at: string;
  viewer: { id: string | null; name: string | null };
  palette: unknown;
  text?: string | null;
  amount: number;
  currency: 'jetons' | 'points';
  status: string;
  detail: string | null;
  refund?: string | null;
  by?: string | null;
  cancelable: boolean;
  refundable: boolean;
  replayable: boolean;
}
interface Delays {
  mode: 'global' | 'individual' | 'off';
  cooldown_s: number;
  prix: number;
  global_retry_after_ms: number;
  viewers: { viewer_id: string; viewer_name: string; retry_after_ms: number }[];
}

const MODE = {
  global: 'toute la chaîne',
  individual: 'par viewer',
  off: 'aucun délai',
};
const STATUS: Record<string, string> = {
  queued: 'En attente',
  pending: 'En cours',
  done: 'Appliqué',
  failed: 'Refusé / échec',
  refunded: 'Remboursé',
  canceled: 'Annulé',
  unknown: 'Incertain',
};
const REFUND: Record<string, string> = {
  queued: 'remboursement demandé',
  running: 'remboursement en cours',
  done: 'points remboursés',
  failed: 'remboursement refusé par Twitch',
  unknown: 'remboursement non confirmé',
};
const secs = (ms: number) => {
  const s = Math.ceil(ms / 1000);
  return s < 60
    ? `${s} s`
    : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`;
};
const colours = (p: unknown) => {
  if (typeof p === 'string') return esc(p);
  const o = p as Record<string, string> | null;
  return o?.color1
    ? `<span class="mdr-sw" style="background:linear-gradient(90deg,${esc(o.color1)},${esc(o.color2 ?? o.color1)})"></span>`
    : '—';
};
const admin = <T>(name: string, input: unknown) =>
  postJson<{ result: T }>(`/api/modules/dragon/admin/${name}`, { input }).then(
    (r) => r.result,
  );

/**
 * The Dragon section: its own read, its html, its clicks (the page calls them). With `viewerId`: the Dragon block of
 * that viewer's card (his last personalisations, his own delay), the same actions.
 */
export function dragonModeration(viewerId?: string) {
  let items: Item[] | null = null;
  let delays: Delays | null = null;
  let failed = '';

  async function read() {
    try {
      [items, delays] = await Promise.all([
        admin<{ items: Item[] }>(
          'historique',
          viewerId ? { viewer_id: viewerId, limit: 5 } : { limit: 100 },
        ).then((r) => r.items),
        admin<Delays>('delais', null),
      ]);
      failed = '';
    } catch (e) {
      failed = modErr(e);
    }
  }

  function html() {
    if (viewerId) return viewerHtml();
    const d = delays;
    const head = d
      ? `<div class="mdr-h"><p><b>Délai : ${esc(MODE[d.mode])}</b>${d.mode === 'off' ? '' : `, ${secs(d.cooldown_s * 1000)}`} · <b>${fmt(d.prix)} Jetons</b> par personnalisation${
          d.mode === 'global'
            ? d.global_retry_after_ms
              ? ` · encore <b>${secs(d.global_retry_after_ms)}</b> pour toute la chaîne`
              : ' · prêt'
            : d.mode === 'individual'
              ? ` · ${d.viewers.length ? d.viewers.map((v) => `${esc(v.viewer_name)} ${secs(v.retry_after_ms)} <button type="button" class="d-btn ghost sm" data-dr-reset="${esc(v.viewer_id)}">Remettre à zéro…</button>`).join(' · ') : 'personne en attente'}`
              : ''
        }</p><p class="mdr-a"><button type="button" class="d-btn ghost sm" data-dr-reset="">Remettre tous les délais à zéro…</button><button type="button" class="d-btn ghost sm" data-dr-set="mode">Mode du délai…</button><button type="button" class="d-btn ghost sm" data-dr-set="cooldown_s">Durée…</button><button type="button" class="d-btn ghost sm" data-dr-set="prix">Prix…</button></p></div>`
      : '';
    const rows = (items ?? [])
      .map(
        (r) =>
          `<div class="mj-r mo-r"><time class="d-num">${when(r.at)}</time>${r.viewer.id ? `<button type="button" class="mo-who" data-viewer="${esc(r.viewer.id)}">${pp(r.viewer.name ?? '?', 20)}<b>${esc(r.viewer.name ?? r.viewer.id)}</b></button>` : '<b>—</b>'}<span class="mj-what">${r.origin === 'points' ? 'Points de chaîne' : r.origin === 'rejeu' ? 'Rejeu (gratuit)' : 'Extension'} · ${colours(r.palette)}${r.text ? ` « ${esc(r.text)} »` : ''}${r.detail ? ` · ${esc(r.detail)}` : ''}${r.refund ? ` · ${esc(REFUND[r.refund] ?? r.refund)}` : ''}</span><span class="mj-st is-${esc(r.status)}">${esc(STATUS[r.status] ?? r.status)}</span><span class="d-num mj-amt">${r.amount ? `${fmt(r.amount)} ${r.currency === 'points' ? 'pts' : 'J'}` : 'gratuit'}</span><span class="mdr-acts">${r.cancelable ? `<button type="button" class="d-btn ghost sm" data-dr="annuler" data-id="${esc(r.id)}">Annuler…</button>` : ''}${r.refundable ? `<button type="button" class="d-btn ghost sm" data-dr="rembourser" data-id="${esc(r.id)}">Rembourser…</button>` : ''}${r.replayable ? `<button type="button" class="d-btn ghost sm" data-dr="rejouer" data-id="${esc(r.id)}">Rejouer…</button>` : ''}</span></div>`,
      )
      .join('');
    return `${head}${rows || `<div class="d-empty">${failed ? esc(failed) : items ? 'Aucune personnalisation pour l’instant.' : 'Lecture…'}</div>`}`;
  }

  /** The viewer card's block: nothing when the viewer never used the Dragon and waits for nothing. */
  function viewerHtml() {
    const wait = delays?.viewers.find((v) => v.viewer_id === viewerId);
    if (!items?.length && !wait)
      return failed ? `<p class="d-note bad">${esc(failed)}</p>` : '';
    return `<h4 class="d-lb m-h">Dragon</h4>${
      wait
        ? `<div class="m-line"><span>Délai Dragon (par viewer)<small>encore ${secs(wait.retry_after_ms)}</small></span><button type="button" class="d-btn ghost sm" data-dr-reset="${esc(wait.viewer_id)}">Remettre à zéro…</button></div>`
        : ''
    }${(items ?? [])
      .map(
        (r) =>
          `<div class="m-line"><span>${r.origin === 'points' ? 'Points de chaîne' : r.origin === 'rejeu' ? 'Rejeu (gratuit)' : 'Extension'} · ${colours(r.palette)}${r.text ? ` « ${esc(r.text)} »` : ''}<small>${esc(STATUS[r.status] ?? r.status)} · ${r.amount ? `${fmt(r.amount)} ${r.currency === 'points' ? 'pts' : 'J'}` : 'gratuit'}${r.refund ? ` · ${esc(REFUND[r.refund] ?? r.refund)}` : ''} · ${when(r.at)}</small></span><span class="mdr-acts">${r.cancelable ? `<button type="button" class="d-btn ghost sm" data-dr="annuler" data-id="${esc(r.id)}">Annuler…</button>` : ''}${r.refundable ? `<button type="button" class="d-btn ghost sm" data-dr="rembourser" data-id="${esc(r.id)}">Rembourser…</button>` : ''}${r.replayable ? `<button type="button" class="d-btn ghost sm" data-dr="rejouer" data-id="${esc(r.id)}">Rejouer…</button>` : ''}</span></div>`,
      )
      .join('')}`;
  }

  const reason = async (title: string, body: string, yes: string) =>
    (
      await choiceBox({
        title,
        body,
        choices: [],
        yes,
        field: {
          label: 'Motif (obligatoire, gardé dans le journal)',
          required: true,
        },
      })
    )?.text.slice(0, 200) ?? null;

  async function go(b: HTMLElement, fn: () => Promise<unknown>, done: string) {
    b.classList.add('is-busy');
    try {
      await fn();
      toast(done);
    } catch (e) {
      toast(modErr(e), { bad: true });
    }
    b.classList.remove('is-busy');
    modChanged();
    await read();
  }

  /** A click in the section; true when it was the Dragon's. */
  async function click(b: HTMLElement): Promise<boolean> {
    const d = b.dataset;
    if (d.drReset !== undefined) {
      const one = delays?.viewers.find((v) => v.viewer_id === d.drReset);
      const why = await reason(
        one
          ? `Remettre à zéro le délai de ${one.viewer_name} ?`
          : 'Remettre tous les délais du dragon à zéro ?',
        'Le prochain changement de couleur est possible tout de suite (extension et points de chaîne).',
        'Remettre à zéro',
      );
      if (why)
        await go(
          b,
          () =>
            admin('reset_delai', {
              ...(one ? { viewer_id: one.viewer_id } : {}),
              reason: why,
            }),
          'Délai remis à zéro',
        );
      return true;
    }
    if (d.drSet) {
      let value: number | null = null;
      if (d.drSet === 'mode') {
        const pick = await choiceBox({
          title: 'Mode du délai du dragon',
          body: 'Le même pour l’extension et la récompense « Couleur Dragon ».',
          choices: [
            {
              v: '0',
              label: 'Toute la chaîne',
              sub: 'un changement à la fois pour tout le monde (par défaut)',
            },
            {
              v: '1',
              label: 'Par viewer',
              sub: 'chacun attend après son propre changement',
            },
            { v: '2', label: 'Aucun délai' },
          ],
          yes: 'Enregistrer',
        });
        value = pick ? Number(pick.v) : null;
      } else
        value = await numberBox({
          title:
            d.drSet === 'prix'
              ? 'Prix d’une personnalisation'
              : 'Durée du délai',
          body:
            d.drSet === 'prix'
              ? 'En Jetons, pour les prochains achats de l’extension (la récompense garde son coût Twitch).'
              : 'En secondes (300 = 5 min), pour les prochains changements.',
          label: d.drSet === 'prix' ? 'Jetons' : 'Secondes',
          value:
            d.drSet === 'prix'
              ? (delays?.prix ?? 500)
              : (delays?.cooldown_s ?? 300),
          min: 0,
          max: d.drSet === 'prix' ? 100_000 : 86_400,
          yes: 'Enregistrer',
        });
      if (value !== null)
        await go(
          b,
          () =>
            saveSetting(
              `dragon.${d.drSet === 'mode' ? 'cooldown_mode' : d.drSet}`,
              value,
            ),
          'Réglage enregistré',
        );
      return true;
    }
    const r = items?.find((x) => x.id === d.id);
    if (!d.dr || !r) return false;
    const who = r.viewer.name ?? 'ce viewer';
    if (d.dr === 'annuler') {
      const why = await reason(
        `Annuler la demande de ${who} ?`,
        `Elle ne sera pas appliquée ; ${fmt(r.amount)} Jetons rendus une fois, son délai rendu.`,
        'Annuler la demande',
      );
      if (why)
        await go(
          b,
          () => admin('annuler', { activity_id: r.id, reason: why }),
          'Demande annulée, Jetons rendus',
        );
    } else if (d.dr === 'rejouer') {
      const why = await reason(
        `Rejouer la personnalisation de ${who} ?`,
        'Studio l’applique de nouveau, sans débit et sans prendre de délai.',
        'Rejouer',
      );
      if (why)
        await go(
          b,
          () =>
            admin('rejouer', {
              [r.origin === 'points' ? 'redemption_id' : 'activity_id']: r.id,
              reason: why,
            }),
          'Envoyée à Studio',
        );
    } else if (d.dr === 'rembourser') {
      const why = await reason(
        `Rembourser ${who} ?`,
        r.currency === 'points'
          ? `${fmt(r.amount)} points de chaîne rendus par Twitch, une seule fois (récompense créée par Raptoru).`
          : `${fmt(r.amount)} Jetons rendus : le débit d’origine, une seule fois.`,
        'Rembourser',
      );
      if (why)
        await go(
          b,
          () =>
            r.currency === 'points'
              ? postJson(
                  `/api/channel-points/redemptions/twitch/${encodeURIComponent(r.id)}/refund`,
                  {},
                )
              : postJson('/api/modules/refund', {
                  activity_id: r.id,
                  reason: why,
                }),
          'Remboursement demandé',
        );
    }
    return true;
  }

  return { read, html, click };
}
