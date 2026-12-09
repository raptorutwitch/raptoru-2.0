import { RB_LAB_CHATTERS } from '@raptoru/schemas';
import { ProgressionService } from '../progression/service.js';
import { randomBanExtModule, randomBanModule } from '../modules/random-ban.js';
import { takeDragonTurn } from '../modules/dragon.js';
import { RandomBanModeration } from '../random-ban/moderation.js';
import { randomBanPricing } from '../random-ban/pricing.js';
import { eventShopModule, wordGameModule } from '../modules/status-adapters.js';
import { cautionModule, cautionRates } from '../modules/caution.js';
import { miniGameLimits } from '../modules/mini-games.js';
import { votekickLimits, votekickModule } from '../modules/votekick.js';
import { modulesRoutes } from '../http/modules-routes.js';
import { MODULES } from '../modules/index.js';
import { ModuleHost } from '../modules/host.js';
import { moduleSettingsRoutes } from '../http/module-settings-routes.js';
import { ModuleSettings } from '../module-settings/service.js';

import {
  progressionRoutes,
  progressionViewerPrefsRoutes,
} from '../http/progression-routes.js';
import { createServer, type Server } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { BonkLabService } from './bonk-lab-service.js';
import { TwitchViewerCatalog } from './twitch-viewer.js';
import { ThirdPartyEmotes } from './third-party-emotes.js';
import { bonkLabRoutes } from '../http/bonk-lab-routes.js';
import { soundLabRoutes } from '../http/sound-lab-routes.js';
import { SoundLabService } from '../sound-lab/sound-lab-service.js';
import { TtsLabService } from '../tts-lab/tts-lab-service.js';
import { ttsLabRoutes } from '../http/tts-lab-routes.js';
import { labModerationRoutes } from '../http/lab-moderation-routes.js';
import { chaosLabRoutes } from '../http/chaos-routes.js';
import { ChaosService } from '../chaos/service.js';
import { LabModerationService } from '../lab-moderation/service.js';
import { RaffleLabService } from '../raffle-lab/raffle-lab-service.js';
import { HttpError, STREAMED } from '../http/server.js';
import { commandsRoutes } from '../http/commands-routes.js';
import { miniGamesRoutes } from '../http/mini-games-routes.js';
import { alertsRoutes } from '../http/alerts-routes.js';
import { channelPointsRoutes } from '../http/channel-points-routes.js';
import { ChannelPointsService } from '../channel-points/service.js';
import { randomBanRoutes } from '../http/random-ban-routes.js';
import { dockRoutes } from '../http/dock-routes.js';
import { eventShopRoutes } from '../http/event-shop-routes.js';
import { withBonbonsRewards } from '../event-shop/raffle-currency.js';
import { EventShopService } from '../event-shop/service.js';
import { DockActivityService } from '../dock/service.js';
import { cautionRoutes } from '../http/caution-routes.js';
import { CautionService } from '../caution/service.js';
import { votekickRoutes } from '../http/votekick-routes.js';
import { VotekickService } from '../votekick/service.js';
import { CpTwitchActions } from '../channel-points/twitch-actions.js';
import { spotifyRoutes } from '../http/spotify-routes.js';
import { SpotifyService } from '../spotify/service.js';
import { RandomBanService } from '../random-ban/service.js';
import { subWheelRoutes } from '../http/sub-wheel-routes.js';
import { SubWheelService } from '../sub-wheel/service.js';
import { AlertsService } from '../alerts/service.js';
import { createChatGames } from '../lab-chat/games.js';
import type { WordGameService } from '../word-game/service.js';
import {
  serveWordGameEvents,
  wordGameRoutes,
} from '../http/word-game-routes.js';
import type { Clock } from '../clock.js';
import { dbReady, type Db } from '../db/db.js';
import { labEconomy, type EconomyPort } from '../economy/economy.js';
import { CosmeticShopService } from '../cosmetics/service.js';
import { cosmeticsRoutes } from '../http/cosmetics-routes.js';
import { ChallengeService } from '../challenges/service.js';
import { challengesRoutes } from '../http/challenges-routes.js';

// The Lab Core: its services, routes and HTTP server on a given database. One assembly for the Lab
// Core process (local-server.ts: env, port, timers) and the end-to-end harness (apps/studio/server/e2e,
// in-memory database): what the E2E exercises is exactly what Studio runs.

/** Masks the Bearer secret and any credentials of a connection URL in a diagnostic text. */
export function redact(text: string, secret: string): string {
  return text
    .split(secret)
    .join('***')
    .replace(/(\/\/)[^/\s:@]+:[^@\s]+@/g, '$1***@');
}

export interface LabCoreOptions {
  db: Db;
  clock: Clock;
  /** Bearer secret of every route except /health and /ready (>= 32 chars). */
  secret: string;
  /** Twitch app (viewer catalog), only when the launcher passes it. */
  twitch?: { clientId: string; clientSecret: string } | null;
  /** The Lab channel's real Twitch broadcaster id (BONK_LAB_CHANNEL_TWITCH_ID), or ''. */
  channelTwitchId?: string;
  /**
   * How the 7TV/BTTV/FFZ public catalogs are read (default: the network). The end-to-end harness passes FICTIONAL
   * providers here: the same parsing and the same Core checks, no request leaves the machine.
   */
  thirdPartyFetch?: typeof fetch;
  /**
   * How Twitch (OAuth + Helix) is reached for the viewer's emotes, and where the authorization comes back (default: the
   * network and the Studio loopback). The end-to-end harness passes a FICTIONAL Twitch here: the same OAuth checks,
   * scopes, catalog and storage, no request leaves the machine.
   */
  twitchFetch?: typeof fetch;
  twitchRedirectUri?: string;
  /**
   * Economy of every module of this runtime (Bonk, Soundboard, TTS, Tombola, Roue du Sub, moderation, Jeu des mots, mini-games). The Lab
   * test wallet unless a caller passes the result of economy/activation.ts selectEconomy (the launcher never does before
   * the cutover; the activation refuses a runtime whose modules are not all proven).
   */
  economy?: EconomyPort;
}

/** The Lab's channel id (the simulator's chat and the Lab Twitch adapter). */
const LAB_PROGRESSION_CHANNEL = '900100';

export function createLabCore({
  db,
  clock: systemClock,
  secret,
  twitch,
  channelTwitchId = '',
  thirdPartyFetch,
  twitchFetch,
  twitchRedirectUri,
  economy = labEconomy,
}: LabCoreOptions): {
  server: Server;
  raffle: RaffleLabService;
  wordGame: WordGameService;
  votekick: VotekickService;
  randomBan: RandomBanService;
  spotify: SpotifyService;
  /** Défis: one recount pass (the Lab process's timer). */
  challenges: { tick: () => Promise<unknown> };
  /** The module host (its periodic jobs run by the Lab process). */
  modules: ModuleHost;
  /** Chaos V2: its sweep (every 5 s and at the start, the Lab process's timer). */
  chaos: ChaosService;
} {
  if (secret.length < 32) throw new Error('bonk_secret_required');
  // Twitch viewer catalog (read-only user:read:emotes), only when the launcher passes the app.
  const viewers = twitch
    ? new TwitchViewerCatalog(db, systemClock, twitch, twitchFetch, {
        ...(twitchRedirectUri ? { redirectUri: twitchRedirectUri } : {}),
      })
    : null;
  // 7TV/BTTV/FFZ public catalogs of the channel (no token), only when the launcher passes its id.
  const thirdParty = /^\d+$/.test(channelTwitchId)
    ? new ThirdPartyEmotes(channelTwitchId, systemClock, thirdPartyFetch)
    : null;
  const bonk = new BonkLabService(
    db,
    systemClock,
    viewers,
    thirdParty,
    economy,
  );
  // Refonte H10 / H12: the same module settings as the main Core.
  const moduleSettings = new ModuleSettings(db, systemClock);
  bonk.settings = moduleSettings;
  // The module host: the SAME list as the main Core (modules/index.ts).
  const modules = new ModuleHost(MODULES, {
    db,
    clock: systemClock,
    economy,
    settings: moduleSettings,
  });
  const sound = new SoundLabService(db, systemClock, undefined, economy);
  const tts = new TtsLabService(db, systemClock, undefined, undefined, economy);
  // The Lab channel's real Twitch broadcaster (the launcher's channel): the streamer of every Lab chat
  // module (Commands V2, Tombola) — lab-chat/broadcaster.ts.
  const broadcasterOf = () =>
    /^\d+$/.test(channelTwitchId) ? channelTwitchId : null;
  const raffle = new RaffleLabService(
    db,
    systemClock,
    Math.random,
    broadcasterOf,
    withBonbonsRewards(economy),
  );
  // Commands V2, Jeu des mots, Roulette / Slot / Duel: the ONE assembly of the chat games (lab-chat/games.ts).
  // Commands V2 answers become durable steps, handed to the Lab Twitch adapter only while « Sortie chat réelle » is
  // ON (OFF by default); Duel finds its target by login with the Lab app credentials of the Tombola avatars.
  const votekick = new VotekickService(db, systemClock, broadcasterOf);
  // Module host: Votekick's adapter (its chat is always mounted in the Lab).
  modules.add(votekickModule(votekick, { chat: true }));
  votekick.limits = votekickLimits(moduleSettings);
  // Random Ban V3: the streamer as an exceptional target (his mic muted in OBS by Studio).
  const randomBan = new RandomBanService(db, systemClock, undefined, {
    streamer: () => {
      const id = broadcasterOf();
      return id
        ? { id, login: process.env.TWITCH_CHANNEL_LOGIN || 'raptoru_' }
        : null;
    },
    otherMutes: votekick,
  });
  // Mini-jeux: the progressive price of the extension and `!rb`, the per-buyer limits (module settings).
  randomBan.pricing = randomBanPricing(moduleSettings);
  // Sniper: its bonus on the Lab economy; the Lab's fictional chatters are the ones present.
  randomBan.economy = economy;
  randomBan.paused = async (q, ch) =>
    (await moduleSettings.get(q, ch, 'random_ban.queue_paused')) === 1;
  randomBan.moderation = new RandomBanModeration(
    db,
    systemClock,
    randomBan,
    economy,
    moduleSettings,
  );
  randomBan.candidates = async () => RB_LAB_CHATTERS.map((c) => ({ ...c }));
  // The broadcaster's caution ends ONE of his OBS mutes: Votekick's or the Random Ban's.
  const caution = new CautionService(db, systemClock, economy, broadcasterOf, [
    { kind: 'votekick', label: 'Votekick', source: votekick },
    { kind: 'random_ban', label: 'Random Ban', source: randomBan.mutes },
  ]);
  // Module host: Caution's adapter — H10 rates read in the quote's transaction, its supervision.
  modules.add(cautionModule(caution, { chat: true }));
  caution.rates = cautionRates(moduleSettings);
  const cpTwitch = new CpTwitchActions(db, systemClock);
  const spotify = new SpotifyService(db, systemClock, cpTwitch);
  spotify.labSessions = true; // Music Hub: the stream's music history follows the Lab's simulated live
  spotify.songV2 = true; // Music Hub: the new `!song` (announcement, 30 s cooldown, SMTC)
  const channelPoints = new ChannelPointsService(
    db,
    systemClock,
    sound,
    randomBan,
    economy,
    spotify,
    // Studio's reward administration and the refunds (cooldown, failures): the same Twitch actions as Production.
    cpTwitch,
  );
  channelPoints.dragonTurn = (q, ch, now, palette, viewer) =>
    takeDragonTurn(q, moduleSettings, ch, now, palette, viewer);
  // Roue du Sub: the gains pay the runtime's economy — the canonical Wallet, or here the Lab test wallet (test data,
  // its own ledger kind, one row per spin). The Lab simulators (presence, events) only exist in the Lab database.
  const subWheel = new SubWheelService(db, systemClock, undefined, economy, {
    labCredits: true,
  });
  // Boutique d'événement (docs/HALLOWEEN.md): the Lab's simulated subs / gifts earn Bonbons too.
  const eventShop = new EventShopService(db, systemClock, economy, {
    rewardSimulations: true,
  });
  // The Lab chat's channel (simulator and Lab Twitch adapter): its viewers earn XP in the Lab.
  const progression = new ProgressionService(
    db,
    systemClock,
    () => LAB_PROGRESSION_CHANNEL,
    { lab: true },
  );
  // Boutique cosmétique V1: the Lab test wallet (Jetons) and the Lab event ledger (Bonbons) — never a real economy.
  const cosmetics = new CosmeticShopService(
    db,
    systemClock,
    progression,
    economy,
  );
  // Défis: the Lab's own definitions, counted on the Lab tables and paid by the Lab shop award (test wallet).
  const challenges = new ChallengeService(
    db,
    systemClock,
    cosmetics,
    progression,
  );
  const { commands, admission, steps, wordGame, miniGames, chatModules } =
    createChatGames({
      chatPrices: moduleSettings.chatPrices(),
      hostChatModules: modules.chatModules(),
      hostReservedWords: modules.reservedWords(),
      miniGameLimits: miniGameLimits(moduleSettings),
      db,
      clock: systemClock,
      economy,
      raffle,
      broadcasterOf,
      twitch,
      tts,
      randomBan,
      channelPoints,
      caution,
      votekick,
      spotify,
      subWheel,
      eventShop,
    });
  // Module host: supervision adapters of historical modules (they only READ their module's own state).
  modules.add(randomBanModule(randomBan));
  modules.add(randomBanExtModule(randomBan, { lab: true }));
  modules.add(wordGameModule(wordGame));
  modules.add(eventShopModule);
  // Chaos V2 lot 2 (docs/chaos/CONTRAT_LOT2.md): the same module as the main Core, on the Lab economy.
  const chaos = new ChaosService(db, systemClock, economy, moduleSettings);
  const alertsService = new AlertsService(db, systemClock);
  alertsService.attachListener('event_shop', (q, e) => eventShop.onAlert(q, e));
  const routes = [
    ...bonkLabRoutes(bonk, viewers),
    // Soundboard V2 Lab: same isolated Lab Core process and database.
    ...soundLabRoutes(sound),
    // TTS V2 Lab: same isolated Lab Core process and database.
    ...ttsLabRoutes(tts),
    // Moderation V2 + Lab test wallet + TTS configuration: Lab Core only (never the production Core).
    // Tombola V2 (minimal, needed by the D4 console) lives in the same Lab Core.
    ...labModerationRoutes(
      new LabModerationService(
        db,
        systemClock,
        tts,
        sound,
        bonk,
        raffle,
        economy,
        null,
        chaos,
      ),
      tts,
      raffle,
      // Whole chat for the Jeu des mots and the mini-games (the simulator identities are the Duel targets), and the
      // progression's XP for the messages.
      [...chatModules, progression.chatModule],
    ),
    ...wordGameRoutes(wordGame),
    ...miniGamesRoutes(miniGames),
    // Twitch alerts V1 (A1): normalized events, durable queue, claim / ACK (no economy).
    ...alertsRoutes(alertsService, undefined, subWheel),
    // Roue du Sub: fed by the alerts reception above; state, switch (OFF), tests, animations, reconciliation.
    ...subWheelRoutes(subWheel, alertsService),
    // Points de chaîne V1: redemptions (Lab chat adapter), rules, OBS jobs (Studio); sounds through this Soundboard.
    ...channelPointsRoutes(channelPoints),
    // Random Ban V2: Studio (state, tests, animations) and the Lab chat adapter (Twitch executor).
    ...randomBanRoutes(randomBan),
    // Dock OBS V1: the activity feed and visual replays (read-only projection, docs/OBS_DOCK.md).
    ...dockRoutes(new DockActivityService(db, systemClock)),
    // Boutique d'événement: Studio's panel and overlay, and the viewer side for the Extension Lab.
    ...eventShopRoutes(eventShop),
    // Progression native (docs/PROGRESSION.md): XP, levels, titles, badges — Studio's panel and the public reads.
    ...progressionRoutes(progression, {
      channelId: LAB_PROGRESSION_CHANNEL,
      production: false,
      // The site's equip route too: in the Lab, every route is behind the Lab secret (raptoru.fr tested locally).
      site: true,
    }),
    // Boutique cosmétique V1: Studio's editor and the shop, every route behind the Lab secret (the site tested locally).
    ...cosmeticsRoutes(cosmetics, {
      channelId: LAB_PROGRESSION_CHANNEL,
      production: false,
      site: true,
    }),
    // Défis et succès: Studio's editor and the site's read, every route behind the Lab secret.
    ...challengesRoutes(challenges, {
      channelId: LAB_PROGRESSION_CHANNEL,
      production: false,
      site: true,
    }),
    // Level Up V2: the viewer's notification mode, for the Extension Lab (Lab secret).
    ...progressionViewerPrefsRoutes(progression, LAB_PROGRESSION_CHANNEL),
    // Caution: Studio (state) and the Lab chat adapter (Twitch executor); `!caution` in the Lab chat.
    ...cautionRoutes(caution),
    // Votekick V2: Studio (state, overlay, mute) and the Lab chat adapter (Twitch executor); `!votekick` in the Lab chat.
    ...votekickRoutes(votekick),
    // Spotify V2: Studio (panel, sync, jobs) and the Lab chat adapter (Twitch-side actions); the commands in the Lab chat.
    ...spotifyRoutes(spotify, cpTwitch),
    // Commands V2 (configuration phase A, admission phase B): same Lab Core and database.
    ...commandsRoutes(commands, admission, steps),
    // Refonte H10 / H12 / H14: module settings and Daily steps.
    ...moduleSettingsRoutes(moduleSettings, db, {
      channelId: null,
      production: false,
    }),
    // The module host (architecture socle).
    ...modulesRoutes(modules),
    // Chaos V2 lot 2: Studio's execution loop and the Extension Lab's state, quote and purchase (Lab secret).
    ...chaosLabRoutes(chaos),
  ];
  const server = createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const requestUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && requestUrl.pathname === '/health')
      return send(200, { service: 'bonk-lab-core', test_mode: true });
    // Readiness, distinct from liveness above: 503 while the Lab database does not answer.
    if (req.method === 'GET' && requestUrl.pathname === '/ready')
      return (await dbReady(db))
        ? send(200, { service: 'bonk-lab-core', status: 'ready' })
        : send(503, { service: 'bonk-lab-core', status: 'db_unavailable' });
    const actual = Buffer.from(req.headers.authorization ?? '');
    const expected = Buffer.from(`Bearer ${secret}`);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
      return send(401, { error: 'unauthorized' });
    // Jeu des mots: committed wins pushed to Studio (OBS sound), an open server-sent events stream.
    if (serveWordGameEvents(wordGame, req, res, requestUrl)) return;
    try {
      const route = routes.find(
        (r) => r.method === req.method && r.pattern.test(requestUrl.pathname),
      );
      if (!route) return send(404, { error: 'not_found' });
      let text = '';
      // 8 Ko per request; a badge image (Boutique cosmétique, base64) up to the main Core's 64 Ko.
      const max = /\/cosmetics\/images$/.test(requestUrl.pathname)
        ? 64 * 1024
        : 8192;
      for await (const chunk of req) {
        text += String(chunk);
        if (text.length > max) return send(413, { error: 'too_large' });
      }
      const params = route.pattern.exec(requestUrl.pathname)!.slice(1);
      const out = await route.handle({
        params,
        url: requestUrl,
        body: text ? JSON.parse(text) : undefined,
        res,
      });
      // A route that answered on `res` itself (a badge image, the looks' stylesheet).
      if (out !== STREAMED) send(200, out);
    } catch (e) {
      if (e instanceof HttpError) return send(e.status, e.body);
      // Unexpected (ASTRA-P2-013): the client still gets a sober answer, the cause goes to the log —
      // route only (no query, no body), the Bearer secret and database credentials masked.
      const cause =
        e instanceof Error ? (e.stack ?? `${e.name}: ${e.message}`) : String(e);
      console.error(
        `[bonk-lab-core] ${req.method} ${requestUrl.pathname} failed: ${redact(cause, secret)}`,
      );
      send(500, { error: 'bonk_core_error' });
    }
  });
  return {
    server,
    raffle,
    wordGame,
    votekick,
    randomBan,
    spotify,
    challenges: { tick: () => challenges.tick(LAB_PROGRESSION_CHANNEL) },
    modules,
    chaos,
  };
}
