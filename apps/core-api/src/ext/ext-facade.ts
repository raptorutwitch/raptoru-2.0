import { eventTitlesView, levelUpPrefBody } from '@raptoru/schemas';
import { favoritesBody } from './viewer-favorites.js';
import { type MusicAudience, musicOpenTo } from './music-audience.js';
import { moduleFacade } from '@raptoru/schemas';
import { commandsMine, commandsPublic, commandsTeam } from './commands-ext.js';
import { subWheelExt } from './sub-wheel-ext.js';
import { casinoExt } from './casino-ext.js';
import { chaosExt } from './chaos-ext.js';
import { musicExt } from './music-ext.js';
import {
  BONK_LAB_RULES,
  bonkVolleyRules,
} from '../bonk-lab/bonk-lab-service.js';
import {
  type TwitchViewerCatalog,
  TwitchViewerError,
} from '../bonk-lab/twitch-viewer.js';
import type { BonkLabThirdPartyCatalog } from '@raptoru/schemas';
import {
  thirdPartyEmoteGroups,
  twitchEmoteGroups,
} from './twitch-emote-groups.js';
import type { LabCall, LabCallError } from './lab-internal.js';
import type { ExtCaller } from './twitch-jwt.js';
import type { TwitchName, TwitchNames } from './twitch-names.js';

// ASTRA-P1-006 (minimal): the public viewer frontier of the Core for a real Twitch Extension (Hosted
// Test on the staging Core first). It speaks the contract the extension already speaks to the Studio's
// LabEbs façade (/session, /state, /actions/*, /tts/state, /raffle/state, /moderation/v2/*), but:
// - the caller is the verified Twitch JWT only (role, user id when shared) — never a body field;
// - every decision, price, balance and refusal comes from Core (same services as the Lab), through
//   the in-process Lab call: nothing is simulated here, no fictitious identity, no local wallet;
// - payment stays SIMULATED (Lab test wallet, fictitious Jetons): no StreamElements, no Channel Points,
//   no canonical Wallet. TTS / Soundboard credits (phase 2 lot 4: their own currencies, obtained through a channel
//   points reward) are shown and spent as Core holds them — never a fictitious 0 (null: unavailable).
// Out of scope here: Twitch personal emotes (viewer OAuth), Commands V2, the legacy moderation paths
// beyond the TTS controls.

type Json = Record<string, unknown>;
/** The viewer's balances as Core holds them (a credits currency not available: null). */
interface LabWallet {
  tokens: number;
  credits_tts: number | null;
  credits_soundboard: number | null;
}

/**
 * The extension counts TTS credits as pending TTS redemptions and Soundboard credits as one redemption with
 * credits_remaining (same shapes as Studio's Lab EBS, values from Core). The ids are labels only: the payment is
 * always the viewer's balance in Core.
 */
function creditActions(w: LabWallet) {
  const tts = w.credits_tts ?? 0;
  const sb = w.credits_soundboard ?? 0;
  return [
    ...Array.from({ length: Math.min(tts, 200) }, (_, i) => ({
      redemption_id: `credit-tts-${i + 1}`,
      module_id: 'tts',
      reward_key: 'tts',
    })),
    ...(sb > 0
      ? [
          {
            redemption_id: 'credit-soundboard',
            module_id: 'soundboard',
            reward_key: 'sound',
            credits_remaining: sb,
          },
        ]
      : []),
  ];
}
export interface ExtReply {
  status: number;
  body: Json;
}

export interface ExtConfig {
  channelId: string;
  channelLogin: string;
  /** Shown to the extension (`environment`): 'staging' until the cutover. */
  environment: string;
  /**
   * The Core's economy is the canonical Wallet (economy/activation.ts): payments are real, never announced as a
   * simulation. Absent / false: the Lab test wallet, everything says « simulated ».
   */
  wallet?: boolean;
  /** CORE_ENVIRONMENT=lab: what Production keeps hidden today is shown in the Lab (Commandes, Roue du Sub). */
  lab?: boolean;
  /** Music Hub in Production (MUSIC_HUB_EXTENSION): who gets the music module. Absent: closed (the Lab: open). */
  music?: MusicAudience;
  /** Casino in Production (CASINO_EXTENSION): who gets the casino. Absent: closed (the Lab: open). */
  casino?: MusicAudience;
  /** Chaos V2 in Production (CHAOS_EXTENSION): who gets the Interactions. Absent: closed (the Lab: open). */
  chaos?: MusicAudience;
}

/** Module descriptions when the payment is real (the canonical Wallet): what pays, never a price. */
const REAL_DESCRIPTION: Record<string, string> = {
  tts: 'TTS · payé en Jetons ou en Crédits TTS.',
  soundboard: 'Soundboard · payé en Jetons ou en Crédits Soundboard.',
  bonk: 'Bonk · payé en Jetons.',
};

interface Viewer extends TwitchName {
  id: string;
}

interface Who {
  caller: ExtCaller;
  /** Shared identity (and its name), null for an anonymous / unshared viewer. */
  viewer: Viewer | null;
  team: boolean;
}

const MODULE_PRESENTATION = {
  tts: {
    id: 'tts',
    label: 'TTS',
    icon: '💬',
    description: 'TTS · test staging, Jetons de test, aucun débit réel.',
    kinds: ['tokens'],
    token_cost: 7500,
    channel_points_cost: null,
    max_chars: 800,
  },
  soundboard: {
    id: 'soundboard',
    label: 'Soundboard',
    icon: '🔊',
    description: 'Soundboard · test staging, Jetons de test, aucun débit réel.',
    kinds: ['tokens'],
    token_cost: 500,
    channel_points_cost: null,
  },
  bonk: {
    id: 'bonk',
    label: 'Bonk',
    icon: '🔨',
    description: 'Bonk · test staging, Jetons de test, aucun débit réel.',
    kinds: ['tokens'],
    token_cost: BONK_LAB_RULES.simulatedCost,
    channel_points_cost: null,
    // Salves (lot 5): Core's bounds, shown by the chargeur (never decided by the client).
    volley: bonkVolleyRules(),
  },
  raffle_join: {
    id: 'raffle_join',
    label: 'Tombola',
    icon: '🎟️',
    description: 'Inscris-toi sans écrire dans le chat.',
    kinds: ['free'],
    token_cost: null,
    channel_points_cost: null,
  },
} as const;

const MODULE_IDS = ['tts', 'soundboard', 'bonk', 'raffle_join'] as const;
type ModuleId = (typeof MODULE_IDS)[number];
const BONK_PROVIDERS = ['unicode', 'twitch', '7tv', 'bttv', 'ffz'];
const MAX_RECEIPTS = 10;

const ok = (body: Json = {}): ExtReply => ({
  status: 200,
  body: { ok: true, ...body },
});
const fail = (status: number, error: string, extra: Json = {}): ExtReply => ({
  status,
  body: { ...extra, ok: false, error },
});
/** A Core refusal keeps its details (retry_after_ms, balance…), like the Lab façade. */
const refused = (e: unknown): ExtReply => {
  const err = e as Partial<LabCallError>;
  if (typeof err.status !== 'number') throw e;
  return {
    status: err.status,
    body: { ...(err.body ?? {}), ok: false, error: err.message ?? 'error' },
  };
};

/**
 * A restriction as the viewer sees it: what, until when, why — never WHO among the moderators decided it (Studio and the
 * automatic ones keep their names, a moderator becomes « Modération »).
 */
function viewerSafeRestriction(r: Json): Json {
  const actor = String(r.actor ?? '');
  return {
    ...r,
    actor: /^studio(:|$)/.test(actor)
      ? 'studio'
      : actor === 'system'
        ? 'system'
        : 'Modération',
  };
}

export class ExtFacade {
  /** Recent TTS / Soundboard admissions per viewer (Bonk is read back from Core). */
  private receipts = new Map<string, Json[]>();

  constructor(
    private readonly core: LabCall,
    private readonly names: TwitchNames,
    private readonly config: ExtConfig,
    /** Twitch viewers (Bonk emotes): linking and personal catalogs; null = off. */
    private readonly twitch: TwitchViewerCatalog | null = null,
  ) {}

  /** Real payment (canonical Wallet) or the Lab test wallet's simulation. */
  private get real() {
    return this.config.wallet === true;
  }
  private get paymentMode() {
    return this.real ? 'wallet' : 'simulated';
  }

  private get C() {
    return this.config.channelId;
  }

  async handle(
    method: string,
    rawPath: string,
    body: Json | undefined,
    caller: ExtCaller,
    idempotencyKey?: string,
  ): Promise<ExtReply> {
    const [path = '', query = ''] = rawPath.split('?');
    const who = await this.who(caller);
    if (method === 'GET' && path === '/session')
      return ok(await this.session(who));
    if (method === 'GET' && path === '/state') return ok(await this.state(who));
    if (method === 'GET' && path === '/tts/state') return this.ttsState(who);
    if (path === '/viewer/preferences')
      return this.viewerPreferences(who, method, body);
    if (path === '/viewer/favorites')
      return this.viewerFavorites(who, method, body);
    if (method === 'GET' && path === '/viewer/progression')
      return this.viewerProgression(who);
    // Bonk « Twitch » source: always the account of the JWT (never an id sent by the client).
    if (path === '/emotes' || path === '/emotes/refresh')
      return ok(await this.emotes(caller, path === '/emotes/refresh'));
    if (method === 'POST' && path === '/emotes/oauth/disconnect') {
      if (this.twitch && caller.userId)
        await this.twitch.disconnect(caller.userId);
      return ok({ revoked: true });
    }
    if (method === 'POST' && path === '/emotes/oauth/start') {
      if (!this.twitch?.canLink) return fail(409, 'twitch_emotes_unavailable');
      if (!caller.userId) return fail(403, 'identity_required');
      return ok(await this.twitch.startAuth(caller.userId));
    }
    // Commandes: the Lab environment for now (Production keeps commands_public off).
    if (this.config.lab && method === 'GET' && path === '/commands/public') {
      const r = await commandsPublic(this.core, this.C);
      return r.status === 200
        ? ok(r.body)
        : fail(r.status, 'commands_unavailable');
    }
    // « Mes commandes » (delegated editors, every environment): always the JWT's identity, Core decides.
    if (path === '/commands/mine' || path.startsWith('/commands/mine/')) {
      if (!who.viewer) return fail(403, 'identity_required');
      const r = await commandsMine(
        this.core,
        this.C,
        method,
        path,
        body as Json | undefined,
        this.actor(who),
      );
      return { status: r.status, body: r.body };
    }
    if (this.config.lab && path.startsWith('/commands/v2/')) {
      if (!who.viewer) return fail(403, 'identity_required');
      const r = await commandsTeam(
        this.core,
        this.C,
        method,
        path,
        body as Json | undefined,
        { ...this.actor(who), via: 'extension' },
      );
      return { status: r.status, body: r.body };
    }
    // Roue du Sub V2 (R8): own tours / team actions — the JWT's identity, Core decides (sub-wheel-ext.ts).
    if (path.startsWith('/sub-wheel/'))
      return subWheelExt(
        this.core,
        this.C,
        method,
        path,
        body,
        who.viewer ? this.actor(who) : null,
      );
    // Music Hub (docs/music/MUSIC_HUB_STATE.md): the song requests' extension entry — the Lab, or Production for the
    // audience of MUSIC_HUB_EXTENSION (Antoni's GO of 10/11, Hosted Test). Closed by default.
    if (path.startsWith('/music/') && this.musicOpen(who))
      return musicExt(
        this.core,
        this.C,
        method,
        rawPath,
        body as Record<string, unknown> | undefined,
        who.viewer ? this.actor(who) : null,
        who.team,
        idempotencyKey,
      );
    // Casino (docs/CASINO.md): the slot machine and the roulette — the Lab, or Production for the audience of
    // CASINO_EXTENSION (closed by default: the extension does not even see it). The Core decides every round.
    if (path.startsWith('/casino/') && this.casinoOpen(who))
      return casinoExt(
        this.core,
        this.C,
        method,
        rawPath,
        body as Record<string, unknown> | undefined,
        who.viewer
          ? { id: who.viewer.id, display_name: who.viewer.display_name }
          : null,
        idempotencyKey,
      );
    // Chaos V2 lot 2 (docs/chaos/CONTRAT_LOT2.md): the Interactions — the Lab, or Production for the audience of
    // CHAOS_EXTENSION (closed by default); the Core's `chaos.enabled` closes the purchases on top. The Core decides.
    if (path.startsWith('/chaos/')) {
      if (!this.chaosOpen(who))
        return method === 'GET' && path === '/chaos/state'
          ? ok({ enabled: false })
          : fail(404, 'not_available');
      return chaosExt(
        this.core,
        this.C,
        method,
        path,
        body as Record<string, unknown> | undefined,
        who.viewer
          ? { id: who.viewer.id, display_name: who.viewer.display_name }
          : null,
        idempotencyKey,
      );
    }
    // Halloween shop (docs/HALLOWEEN.md): its state, a purchase, a conversion — the JWT's viewer, never a body field.
    if (method === 'GET' && path === '/events/state')
      return ok((await this.eventShop(who)) ?? { enabled: false });
    if (method === 'POST' && path === '/actions/events/purchase')
      return this.eventAction(who, 'purchase', body ?? {}, idempotencyKey);
    if (method === 'POST' && path === '/actions/events/convert')
      return this.eventAction(who, 'convert', body ?? {}, idempotencyKey);
    // Halloween « Titres » (docs/COSMETIC_SHOP.md § 8): the cosmetic shop's titles sold in Bonbons.
    if (method === 'GET' && path === '/events/titles')
      return ok(await this.eventTitles(who));
    if (method === 'POST' && path === '/actions/events/titles/purchase')
      return this.buyTitle(who, body ?? {}, idempotencyKey);
    if (method === 'GET' && path === '/raffle/state')
      return this.raffleState(who);
    if (method === 'POST' && path === '/actions/raffle')
      return this.joinRaffle(who, idempotencyKey);
    if (method === 'POST' && path === '/actions/tokens')
      return this.spend(who, body ?? {}, idempotencyKey, 'tokens');
    // Paid in credits (TTS / Soundboard only): the viewer's balance in the module's own currency, never Jetons.
    if (method === 'POST' && path === '/actions/redemption')
      return this.spend(who, body ?? {}, idempotencyKey, 'credits');
    if (path.startsWith('/moderation/')) {
      if (!who.team) return fail(403, 'forbidden');
      if (!who.viewer) return fail(403, 'identity_required');
      if (path.startsWith('/moderation/v2/'))
        return this.moderationV2(
          method,
          path,
          query,
          body,
          who,
          idempotencyKey,
        );
      return this.legacyModeration(method, path, body, who);
    }
    // The module host (architecture socle): ONE door for every module, shared with the Lab EBS (@raptoru/schemas).
    const mod = await moduleFacade({
      call: this.core,
      channelId: this.C,
      method,
      path,
      query,
      body,
      viewer: who.viewer
        ? { id: who.viewer.id, display_name: who.viewer.display_name }
        : null,
      idempotencyKey,
      moderator: who.team && who.viewer ? this.actor(who) : null,
    });
    if (mod) return mod as ExtReply;
    return fail(404, 'not_available');
  }

  // --- Twitch emotes (Bonk) ----------------------------------------------------------------------

  /** The viewer's Twitch emotes: state + catalog of the JWT's account (stored catalog at once). */
  private async emotes(caller: ExtCaller, force: boolean): Promise<Json> {
    const publicGroups = await this.publicEmoteGroups();
    if (!this.twitch || !caller.userId)
      return {
        connected: true,
        twitch_connected: false,
        twitch_status: 'not_linked',
        groups: publicGroups,
      };
    const s = await this.twitch.emotesState(caller.userId, {
      force,
      waitMs: force ? 6000 : 0,
    });
    return {
      connected: true,
      twitch_connected: ['ready', 'syncing', 'stale'].includes(s.status),
      twitch_status: s.status,
      twitch_login: s.viewer?.display_name ?? null,
      ...(s.catalog ? { twitch_fetched_at: s.catalog.fetched_at } : {}),
      groups: [
        ...(s.catalog ? twitchEmoteGroups(s.catalog) : []),
        ...publicGroups,
      ],
    };
  }

  /** The channel's PUBLIC 7TV / BTTV / FFZ catalogs when this Core reads them (off by default: none). */
  private publicEmoteGroups() {
    return this.core<BonkLabThirdPartyCatalog>(
      '/v1/lab/bonk/third-party/catalog',
    )
      .then(thirdPartyEmoteGroups)
      .catch(() => []);
  }

  /**
   * GET /v1/ext/emotes/oauth/callback: Twitch sends the viewer's browser back here (no JWT; the
   * one-time state names the viewer). Logs: user id, scopes, outcome — never a token.
   */
  async oauthCallback(
    q: URLSearchParams,
  ): Promise<{ status: number; title: string; text: string }> {
    if (!this.twitch?.canLink)
      return { status: 404, title: 'Introuvable', text: '' };
    const code = q.get('code');
    const state = q.get('state');
    if (!code || !state)
      return {
        status: 400,
        title: 'Connexion Twitch annulée',
        text: 'Aucune autorisation n’a été donnée. Tu peux fermer cette fenêtre.',
      };
    try {
      const viewer = await this.twitch.completeAuth(
        code.slice(0, 512),
        state.slice(0, 128),
      );
      console.info(
        `[ext] Twitch emotes linked · user ${viewer.user_id} · scopes ${viewer.scopes.join(' ')}`,
      );
      return {
        status: 200,
        title: 'Connexion Twitch réussie',
        text: `Compte : ${viewer.display_name}. Tu peux fermer cette fenêtre et revenir sur le stream.`,
      };
    } catch (error) {
      const reason =
        error instanceof TwitchViewerError ? error.code : 'oauth_failed';
      console.warn(`[ext] Twitch emotes link refused · ${reason}`);
      return {
        status: 400,
        title: 'Connexion Twitch refusée',
        text:
          reason === 'oauth_wrong_account'
            ? 'Ce compte Twitch n’est pas celui avec lequel tu regardes le stream. Recommence depuis l’extension avec le bon compte.'
            : reason === 'oauth_state_invalid'
              ? 'Ce lien a expiré ou a déjà servi. Recommence depuis l’extension.'
              : 'La connexion n’a pas pu aboutir. Recommence depuis l’extension.',
      };
    }
  }

  // --- identity ----------------------------------------------------------------------------------

  private async who(caller: ExtCaller): Promise<Who> {
    const team = caller.role === 'broadcaster' || caller.role === 'moderator';
    const viewer = caller.userId
      ? { id: caller.userId, ...(await this.names.get(caller.userId)) }
      : null;
    return { caller, viewer, team };
  }

  /** The verified caller as a Core actor (role from the JWT; Core computes the effective role). */
  private actor(who: Who) {
    return {
      id: who.viewer!.id,
      login: who.viewer!.login,
      display_name: who.viewer!.display_name,
      role:
        who.caller.role === 'broadcaster'
          ? ('broadcaster' as const)
          : who.caller.role === 'moderator'
            ? ('moderator' as const)
            : ('viewer' as const),
      via: 'extension' as const,
    };
  }

  // --- session -----------------------------------------------------------------------------------

  /** Music Hub for this caller: the Lab always; Production per MUSIC_HUB_EXTENSION (closed by default). */
  private musicOpen(who: Who): boolean {
    return musicOpenTo(
      this.config.music ?? { mode: 'off' },
      !!this.config.lab,
      {
        role: who.caller.role,
        userId: who.viewer?.id ?? who.caller.userId,
      },
    );
  }

  /** Casino for this caller: the Lab always; Production per CASINO_EXTENSION (closed by default). */
  private casinoOpen(who: Who): boolean {
    return musicOpenTo(
      this.config.casino ?? { mode: 'off' },
      !!this.config.lab,
      {
        role: who.caller.role,
        userId: who.viewer?.id ?? who.caller.userId,
      },
    );
  }

  /** Chaos for this caller: the Lab always; Production per CHAOS_EXTENSION (closed by default). */
  private chaosOpen(who: Who): boolean {
    return musicOpenTo(
      this.config.chaos ?? { mode: 'off' },
      !!this.config.lab,
      {
        role: who.caller.role,
        userId: who.viewer?.id ?? who.caller.userId,
      },
    );
  }

  /** The Hub's Interactions card: offered only when CHAOS_EXTENSION lets this viewer in AND `chaos.enabled` = 1. */
  private async chaosSession(who: Who): Promise<Json> {
    const s = this.chaosOpen(who)
      ? await this.core<{ enabled: boolean; cap_s: number }>(
          `/v1/lab/chaos/${this.C}/summary`,
        ).catch(() => null)
      : null;
    return { enabled: s?.enabled === true, cap_s: s?.cap_s ?? null };
  }

  private async session(who: Who): Promise<Json> {
    const C = this.C;
    const v = who.viewer;
    const [
      overview,
      wallet,
      catalog,
      ttsConfig,
      ttsViewer,
      raffle,
      eventShop,
      music,
      bonkRecent,
      restrictions,
      editable,
    ] = await Promise.all([
      this.core<Json>(`/v1/lab/moderation/${C}/overview`).catch(() => null),
      v
        ? this.core<LabWallet>(`/v1/lab/wallet/${C}/${v.id}`).catch(() => null)
        : null,
      this.core<{ sounds: Json[] }>(
        `/v1/lab/sound/channels/${C}/catalog`,
      ).catch(() => null),
      this.core<{ module_state: string; rules: Json }>(
        '/v1/lab/tts/config',
      ).catch(() => null),
      v
        ? this.core<Json>(
            `/v1/lab/tts/channels/${C}/viewers/${v.id}/state`,
          ).catch(() => null)
        : null,
      this.core<Json>(
        `/v1/lab/raffle/${C}/state${v ? `?viewer=${v.id}` : ''}`,
      ).catch(() => null),
      this.eventShop(who),
      // Music Hub (Lab only): the Hub card's summary — never fails the session.
      this.musicOpen(who)
        ? this.core<Json>(`/v1/lab/spotify-ext/${C}/summary`).catch(() => null)
        : null,
      v
        ? this.core<{ interactions: Json[] }>(
            `/v1/lab/bonk/channels/${C}/interactions?limit=10&viewer_id=${v.id}`,
          ).catch(() => null)
        : null,
      // The JWT viewer's own Raptoru restrictions (never a Twitch sanction, never someone else's): the Hub's pills and
      // the mini-profile — as the Lab EBS always sent them, minus the moderator's identity. Never fails the session.
      v
        ? this.core<{ restrictions: Json[] }>(
            `/v1/lab/moderation/${C}/viewers/${v.id}/restrictions`,
          )
            .then((r) => r.restrictions.map(viewerSafeRestriction))
            .catch(() => [])
        : [],
      // « Mes commandes »: whether the streamer named this viewer editor of a command (the Hub shows the entry then).
      v
        ? this.core<{ commands: Json[] }>(
            `/v1/lab/commands/${C}/delegated?as=${v.id}`,
          )
            .then((r) => r.commands.length > 0)
            .catch(() => false)
        : false,
    ]);

    const moduleState = (id: 'tts' | 'soundboard' | 'bonk' | 'raffle') =>
      String(
        ((overview?.[id] as Json | undefined)?.module_state as
          string | undefined) ?? 'active',
      );
    const enabled: Record<ModuleId, boolean> = {
      tts: moduleState('tts') !== 'disabled',
      soundboard: moduleState('soundboard') !== 'disabled',
      bonk: moduleState('bonk') !== 'disabled',
      raffle_join: moduleState('raffle') !== 'disabled',
    };
    const raffleV2 = overview?.raffle_v2 as
      { live_name?: string; live_open?: string } | undefined;
    const ttsV2 = ttsConfig
      ? {
          module_state: (ttsViewer as Json | null)?.global_paused
            ? 'paused'
            : ttsConfig.module_state,
          rules: ttsConfig.rules,
          viewer: ttsViewer,
          test_mode: !this.real,
          payment_mode: this.paymentMode,
        }
      : null;

    // Refonte H12: the Bonk price the Core applies now (module settings), never an assumed constant.
    const bonkPrice = Number(
      (
        await this.core<{ settings: { key: string; value: number }[] }>(
          `/v1/lab/module-settings/${this.C}`,
        ).catch(() => null)
      )?.settings.find((x) => x.key === 'bonk.price')?.value ??
        BONK_LAB_RULES.simulatedCost,
    );
    const thirdPartyGroups = await this.publicEmoteGroups();
    // The Lab shows its player's state (a pill; Core refuses without a ready player anyway).
    const soundPlayer = this.config.lab
      ? await this.core<{ player_ready: boolean }>(
          '/v1/lab/sound/player-ready',
        ).catch(() => null)
      : null;
    const modules: Json[] = [
      {
        ...MODULE_PRESENTATION.tts,
        max_chars: Number(
          (ttsConfig?.rules as Json | undefined)?.max_chars ??
            MODULE_PRESENTATION.tts.max_chars,
        ),
        tts_v2: ttsV2,
      },
      {
        ...MODULE_PRESENTATION.soundboard,
        ...(soundPlayer ? soundPlayer : {}),
        sounds: (catalog?.sounds ?? []).map((s) => ({
          id: s.id,
          label: s.label,
          emoji: s.id === 'random' ? '🎲' : '🔊',
          credit_cost: s.credit_cost,
          token_cost: s.token_cost,
          preview_url: s.preview_url,
          duration_ms: s.duration_ms,
          playback_mode: s.playback_mode,
          enabled: s.enabled,
          cooldown_ms: s.cooldown_ms,
          // Rounded to the second: a stable state between polls (no needless re-render).
          cooldown_until: s.cooldown_remaining_ms
            ? new Date(
                Math.ceil(
                  (Date.now() + Number(s.cooldown_remaining_ms)) / 1000,
                ) * 1000,
              ).toISOString()
            : null,
          running: s.running,
        })),
      },
      {
        ...MODULE_PRESENTATION.bonk,
        token_cost: bonkPrice,
        emote_catalog: { groups: thirdPartyGroups },
      },
    ].map((m) =>
      this.real && REAL_DESCRIPTION[String(m.id)]
        ? { ...m, description: REAL_DESCRIPTION[String(m.id)] }
        : m,
    );
    modules.push({
      ...MODULE_PRESENTATION.raffle_join,
      raffle_v2: true,
      ...(raffleV2?.live_name ? { label: raffleV2.live_name } : {}),
      ...(raffleV2?.live_open ? { open_label: raffleV2.live_open } : {}),
    });

    const ttsPaused = moduleState('tts') === 'paused';
    const ttsModeration = (canModerate: boolean) => ({
      mode: 'instant',
      paused: ttsPaused,
      blocked: false,
      can_moderate: canModerate,
      pending: [],
    });
    const moduleStates = Object.fromEntries(
      MODULE_IDS.map((id) => [id, { enabled: enabled[id] }]),
    );
    const receipts = [
      ...(bonkRecent?.interactions ?? []).map((i) => ({
        id: i.interaction_id,
        action: 'bonk',
        label: 'Bonk',
        detail: i.status,
        currency: 'jetons',
        cost: i.simulated_cost,
        status: i.status,
        created_at: i.created_at,
      })),
      ...(v ? (this.receipts.get(v.id) ?? []) : []),
    ]
      .sort((a, b) =>
        String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')),
      )
      .slice(0, MAX_RECEIPTS);

    return {
      demo_mode: false,
      test_mode: !this.real,
      environment: this.config.environment,
      payment_mode: this.paymentMode,
      moderation_v2: true,
      commands_public: this.config.lab === true,
      commands_editable: editable,
      // Roue du Sub V2 (R8): hidden while the production wheel is in mode v1 (the routes answer, the Hub shows nothing).
      sub_wheel: this.config.lab === true,
      role: who.caller.role === 'external' ? 'viewer' : who.caller.role,
      channel_id: this.C,
      channel_login: this.config.channelLogin,
      identity_shared: v !== null,
      twitch_user_id: v?.id ?? null,
      viewer_login: v?.display_name ?? null,
      user_login: v?.login ?? null,
      // Mini-profile: the viewer's Twitch picture (Helix, Twitch's CDN), null when unknown.
      viewer_avatar: v?.avatar ?? null,
      modules,
      module_states: moduleStates,
      wallet:
        v && wallet
          ? { points: wallet.tokens, reserved: 0, available: wallet.tokens }
          : { unavailable: true },
      credits: {
        tts: (v && wallet?.credits_tts) ?? null,
        soundboard: (v && wallet?.credits_soundboard) ?? null,
      },
      pending_actions: v && wallet ? creditActions(wallet) : [],
      restrictions,
      action_receipts: receipts,
      notifications: [],
      interactions: { available: true, reason: null },
      locked_modules: [],
      emotes: {
        connected: true,
        twitch_connected:
          v && this.twitch ? await this.twitch.isLinked(v.id) : false,
        connect_url: null,
      },
      moderation: who.team
        ? {
            tts: ttsModeration(true),
            modules: moduleStates,
            activity: { can_view: false, items: [] },
            history: { can_view: false, items: [], total: 0 },
          }
        : {
            tts: ttsModeration(false),
            activity: { can_view: false, items: [] },
            history: { can_view: false, items: [], total: 0 },
          },
      raffle: this.raffleSession(raffle, v),
      // Halloween: shown by the extension as its « Halloween » module only while the event is open.
      event_shop: eventShop,
      music,
      chaos: await this.chaosSession(who),
    };
  }

  private async state(who: Who): Promise<Json> {
    const s = await this.session(who);
    return Object.fromEntries(
      [
        'pending_actions',
        'credits',
        'emotes',
        'wallet',
        'interactions',
        'module_states',
        'moderation',
        'raffle',
        'action_receipts',
        'restrictions',
        'recent_activity',
        'notifications',
        // The extension only re-reads /state after its first load: live catalog and prices follow.
        'modules',
        'event_shop',
        'music',
        'commands_editable',
        'chaos',
      ].map((k) => [k, s[k]]),
    );
  }

  /** Tombola in the shape the extension expects (its own screen reads /raffle/state). */
  private raffleSession(r: Json | null, v: Viewer | null): Json {
    const cur = (r?.current ?? null) as {
      raffle_id: string;
      status: string;
      jackpot: number;
      ends_at: string;
      closed_at: string | null;
    } | null;
    const open = cur?.status === 'open';
    const participants = (r?.participants ?? []) as {
      display_name: string;
    }[];
    const history = (r?.history ?? []) as {
      drawn_at: string;
      jackpot: number;
      winners: { display_name: string; amount: number }[];
    }[];
    return {
      open,
      joined: open && r?.joined === true,
      window_id: cur?.raffle_id ?? 'none',
      token: cur?.raffle_id ?? 'none',
      ends_in_s: open
        ? Math.max(
            0,
            Math.round((Date.parse(cur!.ends_at) - Date.now()) / 1000),
          )
        : 0,
      ends_at: open ? cur!.ends_at : undefined,
      closed_at: open ? undefined : (cur?.closed_at ?? undefined),
      viewer_login: v?.display_name ?? null,
      total: cur?.jackpot ?? 0,
      currency: 'jetons',
      participant_count: open ? participants.length : 0,
      participants: open
        ? participants.map((p) => ({
            login: p.display_name,
            display_name: p.display_name,
            source: 'extension',
          }))
        : [],
      history: history.map((h) => ({
        created_at: h.drawn_at,
        pot: h.jackpot,
        currency: 'jetons',
        winners: h.winners.map((w) => ({
          login: w.display_name,
          amount: w.amount,
        })),
      })),
    };
  }

  private async ttsState(who: Who): Promise<ExtReply> {
    const s = await this.session(who);
    const tts = (s.modules as Json[]).find((m) => m.id === 'tts');
    return ok({
      tts_v2: tts?.tts_v2 ?? null,
      wallet: s.wallet,
      // Audit 09/11 (P1): the TTS view counts its credits here (polled every 2 s) — an empty list read as 0 credits.
      pending_actions: s.pending_actions,
    });
  }

  /**
   * Level Up V2: « Jouer un son lorsque je monte de niveau », kept by Core (it survives a restart; off when no choice is
   * known) for the JWT's identity only. The first extension's boolean and the first V2's mode are still accepted.
   */
  private async viewerPreferences(
    who: Who,
    method: string,
    body: Json | undefined,
  ): Promise<ExtReply> {
    if (!who.viewer) return fail(403, 'identity_required');
    const path = `/v1/lab/progression/prefs/${who.viewer.id}`;
    const prefBody = levelUpPrefBody(body);
    if (method === 'POST' && !prefBody) return fail(400, 'invalid_payload');
    try {
      return ok(
        await this.core<Json>(path, method !== 'POST' ? undefined : prefBody!),
      );
    } catch (e) {
      return refused(e);
    }
  }

  /** Hub favourites (viewer-favorites.ts): the JWT viewer's own list only — read, or written whole. */
  private async viewerFavorites(
    who: Who,
    method: string,
    body: Json | undefined,
  ): Promise<ExtReply> {
    if (!who.viewer) return fail(403, 'identity_required');
    const list = method === 'POST' ? favoritesBody(body) : null;
    if (method === 'POST' && !list) return fail(400, 'invalid_payload');
    try {
      return ok(
        await this.core<Json>(
          `/v1/lab/viewer-favorites/${who.viewer.id}`,
          list ?? undefined,
        ),
      );
    } catch (e) {
      return refused(e);
    }
  }

  /**
   * Level Up V2: « Mon niveau » in the extension — the JWT viewer's level, XP, the way to the next level and the rank;
   * with the mini-profile's Loyalty status (subscription, presence-gain multiplier: Core's own rules). Read when the
   * mini-profile opens, never polled. The Loyalty part never fails the level (null: shown as unknown).
   */
  private async viewerProgression(who: Who): Promise<ExtReply> {
    if (!who.viewer) return fail(403, 'identity_required');
    try {
      const [level, loyalty] = await Promise.all([
        this.core<Json>(`/v1/lab/progression/me/${who.viewer.id}`),
        this.core<Json>(`/v1/lab/loyalty/me/${who.viewer.id}`).catch(
          () => null,
        ),
      ]);
      return ok({ ...level, loyalty });
    } catch (e) {
      return refused(e);
    }
  }

  // --- Halloween shop (docs/HALLOWEEN.md) ---------------------------------------------------------

  /** The shop for this viewer (null: no shop on this Core); never fails the session. */
  private async eventShop(who: Who): Promise<Json | null> {
    const v = who.viewer;
    const s = await this.core<Json>(
      `/v1/lab/events/channels/${this.C}/state${v ? `?viewer=${v.id}` : ''}`,
    ).catch(() => null);
    // Testers only (Studio): the module is not shown to the others — nothing of the shop is sent to them.
    return s && s.extension_allowed === false ? { enabled: false } : s;
  }

  private async eventAction(
    who: Who,
    action: 'purchase' | 'convert',
    body: Json,
    key: string | undefined,
  ): Promise<ExtReply> {
    if (!who.viewer) return fail(403, 'identity_required');
    if (!key || key.length < 8 || key.length > 128)
      return fail(400, 'idempotency_key_required');
    const viewer = { id: who.viewer.id, display_name: who.viewer.display_name };
    try {
      const out =
        action === 'purchase'
          ? await this.core<Json>('/v1/lab/events/purchase', {
              idempotency_key: key,
              channel_id: this.C,
              viewer,
              item_id: String(body.item_id ?? ''),
              via: 'extension',
            })
          : await this.core<Json>('/v1/lab/events/convert', {
              idempotency_key: key,
              channel_id: this.C,
              viewer,
              bonbons: Number(body.bonbons),
              via: 'extension',
            });
      return ok({ ...out, event_shop: await this.eventShop(who) });
    } catch (e) {
      return refused(e);
    }
  }

  /**
   * The titles sold in Bonbons, for this viewer: what they own and their Bonbons (anonymous: the list only). Hidden
   * like the module itself (closed event, testers only): nothing is sent then.
   */
  private async eventTitles(who: Who): Promise<Json> {
    const shop = await this.eventShop(who);
    if (!shop || shop.enabled !== true) return { enabled: false };
    try {
      const [catalog, mine] = await Promise.all([
        this.core<Json>('/v1/cosmetics/catalog'),
        who.viewer
          ? this.core<Json>(`/v1/site/cosmetics/viewers/${who.viewer.id}`)
          : Promise.resolve(null),
      ]);
      return eventTitlesView(catalog, mine) as unknown as Json;
    } catch {
      // No cosmetic shop on this Core (or it failed): the tab stays hidden, the module works.
      return { enabled: false };
    }
  }

  /** One title, bought with the JWT viewer's Bonbons; only an offer this tab shows (a title in Bonbons, on sale). */
  private async buyTitle(
    who: Who,
    body: Json,
    key: string | undefined,
  ): Promise<ExtReply> {
    if (!who.viewer) return fail(403, 'identity_required');
    if (!key || !/^[A-Za-z0-9_-]{8,128}$/.test(key))
      return fail(400, 'idempotency_key_required');
    const titles = await this.eventTitles(who);
    const offer = String(body.offer_id ?? '');
    const items = (titles.items ?? []) as { offer_id: string }[];
    if (titles.enabled !== true || !items.some((i) => i.offer_id === offer))
      return fail(
        409,
        titles.enabled === true ? 'offer_unavailable' : 'event_closed',
      );
    try {
      const out = await this.core<Json>('/v1/site/cosmetics/purchase', {
        viewer: who.viewer.id,
        viewer_name: who.viewer.display_name.slice(0, 64) || who.viewer.id,
        offer_id: offer,
        idempotency_key: key,
      });
      return ok({
        ...out,
        titles: await this.eventTitles(who),
        event_shop: await this.eventShop(who),
      });
    } catch (e) {
      return refused(e);
    }
  }

  // --- actions (simulated payment: Lab test wallet) ----------------------------------------------

  private async spend(
    who: Who,
    body: Json,
    key: string | undefined,
    payment: 'tokens' | 'credits',
  ): Promise<ExtReply> {
    if (!who.viewer) return fail(403, 'identity_required');
    if (
      payment === 'credits' &&
      body.module_id !== 'tts' &&
      body.module_id !== 'soundboard'
    )
      return fail(400, 'unsupported_payment');
    if (!key || key.length < 8 || key.length > 128)
      return fail(400, 'idempotency_key_required');
    const viewer = { id: who.viewer.id, display_name: who.viewer.display_name };
    const payload = (body.payload ?? {}) as Json;
    const base = {
      channel_id: this.C,
      viewer,
      idempotency_key: key,
      lab_session_id: `ext-${this.config.environment}`,
    };
    const simulated = (module: string, i: Json, extra: Json = {}) =>
      ok({
        status: i.status,
        module_id: module,
        reference_id: i.interaction_id,
        interaction: i,
        charged: this.real,
        test_mode: !this.real,
        payment_mode: this.paymentMode,
        cost: i.simulated_cost,
        ...extra,
      });
    try {
      switch (body.module_id) {
        case 'bonk': {
          // Salve (lot 5, mode Auto): every shot admitted and paid at once, or nothing.
          if (Array.isArray(payload.shots)) {
            const shots = payload.shots as Json[];
            if (
              !shots.length ||
              shots.some(
                (s) =>
                  !BONK_PROVIDERS.includes(String(s?.emote_source)) ||
                  typeof s?.emote !== 'string',
              ) ||
              typeof payload.cadence_ms !== 'number'
            )
              return fail(400, 'invalid_payload');
            const out = await this.core<{
              volley_id: string;
              interactions: Json[];
              replayed: boolean;
            }>('/v1/lab/bonk/volleys', {
              ...base,
              emotes: shots.map((s) => {
                const provider = String(s.emote_source);
                return {
                  provider,
                  id: String(s.emote),
                  glyph:
                    provider === 'unicode' && typeof s.emote_glyph === 'string'
                      ? s.emote_glyph
                      : null,
                };
              }),
              cadence_ms: payload.cadence_ms,
            });
            return ok({
              status: 'queued',
              module_id: 'bonk',
              reference_id: out.volley_id,
              volley_id: out.volley_id,
              interactions: out.interactions,
              replayed: out.replayed,
              charged: this.real,
              test_mode: !this.real,
              payment_mode: this.paymentMode,
              cost: out.interactions.reduce(
                (sum, i) => sum + Number(i.simulated_cost),
                0,
              ),
            });
          }
          if (
            !BONK_PROVIDERS.includes(String(payload.emote_source)) ||
            !Array.isArray(payload.emotes) ||
            payload.emotes.length !== 1
          )
            return fail(400, 'invalid_payload');
          const provider = String(payload.emote_source);
          const out = await this.core<{ interaction: Json }>(
            '/v1/lab/bonk/interactions',
            {
              ...base,
              emote: {
                provider,
                id: String(payload.emotes[0]),
                glyph:
                  provider === 'unicode' &&
                  typeof payload.emote_glyph === 'string'
                    ? payload.emote_glyph
                    : null,
              },
            },
          );
          return simulated('bonk', out.interaction);
        }
        case 'soundboard': {
          if (typeof payload.sound_id !== 'string' || !payload.sound_id)
            return fail(400, 'invalid_payload');
          const out = await this.core<{ interaction: Json; replayed: boolean }>(
            '/v1/lab/sound/interactions',
            { ...base, sound_id: payload.sound_id, payment_method: payment },
          );
          if (!out.replayed)
            this.receipt(who.viewer.id, {
              id: out.interaction.interaction_id,
              action: 'soundboard',
              label: 'Soundboard',
              detail: out.interaction.sound_label ?? payload.sound_id,
              currency: payment === 'credits' ? 'credits_soundboard' : 'jetons',
              cost: out.interaction.simulated_cost,
              status: out.interaction.status,
              created_at: out.interaction.created_at,
            });
          return simulated('soundboard', out.interaction);
        }
        case 'tts': {
          if (typeof payload.text !== 'string')
            return fail(400, 'invalid_payload');
          const out = await this.core<{
            interaction: Json;
            queue: unknown;
            replayed: boolean;
          }>('/v1/lab/tts/interactions', {
            ...base,
            text: payload.text,
            payment_method: payment,
          });
          if (!out.replayed)
            this.receipt(who.viewer.id, {
              id: out.interaction.interaction_id,
              action: 'tts',
              label: 'TTS',
              detail: out.interaction.message,
              currency: payment === 'credits' ? 'credits_tts' : 'jetons',
              cost: out.interaction.simulated_cost,
              status: 'queued',
              created_at: out.interaction.created_at,
            });
          return simulated('tts', out.interaction, {
            queue: out.queue,
            replayed: out.replayed,
          });
        }
        default:
          return fail(400, 'invalid_module');
      }
    } catch (e) {
      return refused(e);
    }
  }

  private receipt(viewerId: string, r: Json) {
    // ponytail: in-process history of this viewer's TTS / Soundboard (lost on restart); Core's
    // moderation ledger stays the source of truth.
    if (this.receipts.size > 5000) this.receipts.clear();
    this.receipts.set(
      viewerId,
      [r, ...(this.receipts.get(viewerId) ?? [])].slice(0, MAX_RECEIPTS),
    );
  }

  // --- Tombola -------------------------------------------------------------------------------------

  private async raffleState(who: Who): Promise<ExtReply> {
    const v = who.viewer;
    try {
      const [raffle, wallet] = await Promise.all([
        this.core<Json>(
          `/v1/lab/raffle/${this.C}/viewer${v ? `?viewer=${v.id}` : ''}`,
        ),
        v
          ? this.core<{ tokens: number }>(
              `/v1/lab/wallet/${this.C}/${v.id}`,
            ).catch(() => null)
          : null,
      ]);
      return ok({
        raffle_v2: raffle,
        me: v ? { viewer_id: v.id, display_name: v.display_name } : null,
        wallet: wallet
          ? { points: wallet.tokens, reserved: 0, available: wallet.tokens }
          : { unavailable: true },
      });
    } catch (e) {
      return refused(e);
    }
  }

  private async joinRaffle(
    who: Who,
    key: string | undefined,
  ): Promise<ExtReply> {
    if (!who.viewer) return fail(403, 'identity_required');
    if (!key || key.length < 8 || key.length > 128)
      return fail(400, 'idempotency_key_required');
    try {
      const out = await this.core<{ raffle_id: string; replayed: boolean }>(
        '/v1/lab/raffle/entries',
        {
          channel_id: this.C,
          viewer: { id: who.viewer.id, display_name: who.viewer.display_name },
          idempotency_key: key,
        },
      );
      return ok({
        joined: true,
        duplicate: out.replayed,
        already_joined: out.replayed,
        window_id: out.raffle_id,
        raffle_token: out.raffle_id,
        source: 'extension',
      });
    } catch (e) {
      return refused(e);
    }
  }

  // --- moderation (team only: broadcaster / moderator from the JWT) --------------------------------

  /** D4 console of the extension: Core read models and commands, with the verified caller as actor. */
  private async moderationV2(
    method: string,
    path: string,
    query: string,
    body: Json | undefined,
    who: Who,
    key: string | undefined,
  ): Promise<ExtReply> {
    const C = this.C;
    const qs = new URLSearchParams(query);
    const actor = this.actor(who);
    // Core refuses its read models to a viewer: the reader is named on every read.
    const as = `as=${actor.id}&as_role=${actor.role}`;
    const pass = (keys: string[]) => {
      const out = new URLSearchParams();
      for (const k of keys) if (qs.get(k)) out.set(k, qs.get(k)!.slice(0, 64));
      return out.toString();
    };
    try {
      let m: RegExpExecArray | null;
      if (method === 'GET' && path === '/moderation/v2/team')
        return ok(await this.core<Json>(`/v1/lab/moderation/${C}/team?${as}`));
      if (method === 'GET' && path === '/moderation/v2/words')
        return ok(await this.core<Json>(`/v1/lab/moderation/${C}/words?${as}`));
      if (method === 'GET' && path === '/moderation/v2/interactions')
        return ok(
          await this.core<Json>(
            `/v1/lab/moderation/${C}/interactions?${as}&${pass(['module', 'status', 'viewer', 'q', 'period', 'before', 'limit', 'music'])}`,
          ),
        );
      if (
        method === 'GET' &&
        (m = /^\/moderation\/v2\/interactions\/([0-9a-f-]{36})$/.exec(path))
      )
        return ok(
          await this.core<Json>(
            `/v1/lab/moderation/${C}/interactions/${m[1]}?${as}&${pass(['music'])}`,
          ),
        );
      if (method === 'GET' && path === '/moderation/v2/ledger')
        return ok(
          await this.core<Json>(
            `/v1/lab/moderation/${C}/ledger?${as}&${pass(['viewer', 'before', 'limit', 'auto'])}`,
          ),
        );
      if (method === 'GET' && path === '/moderation/v2/whoami')
        return ok({
          ...(await this.core<Json>(`/v1/lab/moderation/${C}/whoami`, actor)),
          actor,
        });
      if (method === 'GET' && path === '/moderation/v2/overview') {
        const me = await this.core<Json>(
          `/v1/lab/moderation/${C}/whoami`,
          actor,
        );
        const overview = await this.core<Json>(
          `/v1/lab/moderation/${C}/overview?${as}`,
        );
        return ok({ ...overview, me: { ...me, actor } });
      }
      if (method === 'GET' && path === '/moderation/v2/search')
        return ok(
          await this.core<Json>(
            `/v1/lab/moderation/${C}/search?${as}&q=${encodeURIComponent((qs.get('q') ?? '').slice(0, 40))}`,
          ),
        );
      if (
        method === 'GET' &&
        (m = /^\/moderation\/v2\/viewers\/(\d{1,32})$/.exec(path))
      )
        return ok(
          await this.core<Json>(
            `/v1/lab/moderation/${C}/viewers/${m[1]}?${as}&${pass(['music'])}`,
          ),
        );
      if (method === 'GET' && path === '/moderation/v2/audit')
        return ok(
          await this.core<Json>(
            `/v1/lab/moderation/${C}/audit?${as}&${pass(['module', 'viewer', 'limit'])}`,
          ),
        );
      if (method === 'POST' && path === '/moderation/v2/actions')
        // The client's Idempotency-Key goes to Core: a retried action is answered, never applied twice.
        return ok(
          await this.core<Json>(`/v1/lab/moderation/${C}/actions`, {
            actor,
            command: body?.command,
            ...(key ? { idempotency_key: key } : {}),
          }),
        );
      return fail(404, 'not_found');
    } catch (e) {
      return refused(e);
    }
  }

  /** The TTS controls of the TTS screen (moderators): the same Core commands as the D4 console. */
  private async legacyModeration(
    method: string,
    path: string,
    body: Json | undefined,
    who: Who,
  ): Promise<ExtReply> {
    const tts = /^\/moderation\/tts\/(pause|resume|stop|purge)$/.exec(path);
    if (method !== 'POST' || !tts) return fail(404, 'not_available');
    const action = tts[1]!;
    const command =
      action === 'stop'
        ? { action: 'stop_current', module: 'tts', refund: false }
        : action === 'purge'
          ? { action: 'purge', module: 'tts', refund: false }
          : {
              action: 'module_state',
              module: 'tts',
              state: action === 'pause' ? 'paused' : 'active',
              waiting: 'keep',
            };
    try {
      await this.core<Json>(`/v1/lab/moderation/${this.C}/actions`, {
        actor: this.actor(who),
        command,
      });
    } catch (e) {
      const reply = refused(e);
      if (reply.status === 409 && reply.body.error === 'nothing_playing')
        return ok({
          action,
          command_id: String(body?.command_id ?? ''),
          status: 'no_active',
          final_status: 'no_active',
        });
      return reply;
    }
    return ok({
      action,
      command_id: String(body?.command_id ?? ''),
      status: 'executed',
      final_status: 'executed',
    });
  }
}
