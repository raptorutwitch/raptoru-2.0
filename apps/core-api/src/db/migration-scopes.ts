// Explicit boundary between the production schema and the Lab schema (both live in
// supabase/migrations). Every *.sql file MUST be listed here, in exactly one scope; an unlisted file
// stops every migration run (fail closed), so a new Lab migration can never reach the production
// path by omission.
//
// - `prod`: what the production migrator (scripts/migrate.ts) applies.
// - `lab`: what the Lab launchers apply to the dedicated Lab database (Studio local runtime,
//   scripts/bonk-lab.mjs). Their lists are checked against LAB_MIGRATIONS by the tests.
// - `all`: tests only (one throw-away database holding both schemas).
//
// History: before this boundary the production migrator applied every file of the folder, Lab ones
// included, and the production Core still wires the Bonk / Soundboard / TTS Lab routes. Those
// historical Lab files therefore stay in the production selection (LEGACY_LAB_IN_PROD, frozen, never
// extended): the production path behaves exactly as before for them. Any Lab migration added after
// this boundary goes to LAB_MIGRATIONS only.
//
// Lot 8 (19/10/2026): the main Core hosts the chat games and the viewer frontier, which need some post-boundary
// Lab files. They stay classified Lab (their content and order unchanged) and are named, explicitly and closed, in
// MAIN_CORE_LAB_MIGRATIONS: the production migrator applies them too. A database already migrated (prod or
// staging) gets only the ones it does not hold yet — by name, the migrator never re-runs a recorded file.

export type MigrationScope = 'prod' | 'lab' | 'all' | 'staging' | 'main-lab';

/** Production schema (Daily, Presence, Wallet, Loyalty). */
export const PROD_MIGRATIONS: readonly string[] = Object.freeze([
  '20260924120000_daily.sql',
  '20260925120000_presence.sql',
  '20260926120000_wallet.sql',
  '20260927120000_loyalty_engine.sql',
  '20260928120000_daily_wallet.sql',
  // Studio installations: per-installation credential of the production transport (ASTRA-P1-019).
  '20261016120000_studio_installations.sql',
  // Twitch alerts V1, production schema: the final Lab alerts tables in one additive, idempotent file (the Lab keeps
  // its two files; same resulting schema, checked by test/alerts-prod-migration.test.ts).
  '20261024120000_alerts.sql',
  // Points de chaîne V1, production schema (same as the Lab file; Soundboard accepts sounds paid by channel points).
  '20261025130000_channel_points.sql',
  // Random Ban V2 (M1.1), production schema (same as the Lab file).
  '20261026130000_random_ban.sql',
  // Roue du Sub: spins and pending gains (same as the Lab file).
  '20261027130000_sub_wheel.sql',
  // Opening balances (economic cutover): one import per currency, one opening per wallet.
  '20261028130000_wallet_opening_import.sql',
  // Opening balances: every source account recorded once (imported into one wallet, or excluded).
  '20261029130000_wallet_opening_import_sources.sql',
  // Crédits TTS / Soundboard: secondary currencies of the canonical Wallet (D2).
  '20261030130000_wallet_credit_currencies.sql',
  // Single active production bot: the lease and the health Studio shows (plan post-live lot 1).
  '20261031130000_bot_instance.sql',
  // Caution (`!caution`): one row per request, the quote, the debit and the release (same as the Lab file).
  '20261105130000_caution.sql',
  // Votekick V2: votes, ballots, cooldowns and the broadcaster's mute (same as the Lab file).
  '20261106130000_votekick.sql',
  // Votekick V2 settings (the vote's length set from Studio; same as the Lab file).
  '20261107130000_votekick_settings.sql',
  // Spotify V2: requests, Studio jobs, Twitch-side channel points actions (same as the Lab file).
  '20261108130000_spotify.sql',
  // Roue du Sub V2 (R1): persistent rights, proofs, modes, recoveries; same content as the Lab file
  // 20261101120000_sub_wheel_v2_lab.sql (renumbered after the Spotify files: never applied outside the tests).
  '20261109130000_sub_wheel_v2.sql',
  // Roue du Sub V2 (R2): rights « À vérifier » (reviews); same content as 20261102120000_sub_wheel_v2_review_lab.sql.
  '20261109140000_sub_wheel_v2_review.sql',
  // Roue du Sub V2 (R8–R9): invitations, who asked a draw. Unlike its Lab twin 20261103120000_sub_wheel_v2_viewers_lab.sql,
  // it leaves cmd_steps' origins alone: sub_wheel is allowed since 20261031140000, and raffle / music must stay.
  '20261109150000_sub_wheel_v2_viewers.sql',
  // Roue du Sub V2 (RV2-1): the announcement's delay set from Studio, « undelivered » invitations; same content as
  // 20261109160000_sub_wheel_v2_announce_delivery_lab.sql.
  '20261109170000_sub_wheel_v2_announce_delivery.sql',
  // Roue du Sub V2 (RV2-2): an exceptional new draw linked to the draw it follows; same content as
  // 20261109180000_sub_wheel_v2_redraw_lab.sql.
  '20261109190000_sub_wheel_v2_redraw.sql',
  // Roue du Sub V2 (RV2-4 fix): replaying a draw never shown, without crediting it again; same content as
  // 20261109200000_sub_wheel_v2_replay_lab.sql.
  '20261109210000_sub_wheel_v2_replay.sql',
  // Roue du Sub V2: what happens to a wheel never shown (shown again automatically, by hand, or « À vérifier »); same
  // content as 20261109220000_sub_wheel_v2_recovery_lab.sql.
  '20261109230000_sub_wheel_v2_recovery.sql',
  // Dock OBS V1: read-only activity projection, its commit-ordered cursor and the visual replays' audit (additive);
  // same content as 20261110120000_obs_dock_lab.sql.
  '20261110130000_obs_dock.sql',
  // Dock OBS V1.1: the projection also holds Raptoru's interactions (kind check widened); same content as
  // 20261111120000_obs_dock_interactions_lab.sql.
  '20261111130000_obs_dock_interactions.sql',
  // Boutique d'événement (Halloween 2026): its own tables (Bonbons ledger, catalogue, purchases); same content as
  // 20261112120000_event_shop_lab.sql.
  '20261112130000_event_shop.sql',
  // Progression native (XP, niveaux, titres, badges): docs/PROGRESSION.md; Lab twin 20261113120000_progression_lab.sql.
  '20261113130000_progression.sql',
  // Progression per week / month (Europe/Paris) and the WizeBot history's protections; Lab twin 20261114120000.
  '20261114130000_progression_periods.sql',
  // Halloween economy (presence Bonbons, ledger kinds) and alert variants; Lab twin 20261117120000.
  '20261117130000_halloween_economy.sql',
  // Boutique cosmétique V1 (looks, offers, purchases, module awards); Lab twin 20261118120000.
  '20261118130000_cosmetic_shop.sql',
  // Cadres d'avatar et bannières (kinds, equipped frame / banner, image room); Lab twin 20261119120000.
  '20261119130000_cosmetic_frames_banners.sql',
  // Défis et succès (definitions, progress, awards, runs, log); Lab twin 20261120120000. Nothing seeded.
  '20261120130000_challenges.sql',
  // Roue du Sub: the live boundary moves only on OFF → ON (refonte P0-3); Lab twin 20261121120000.
  '20261121130000_sub_wheel_enabled_at.sql',
  // Module settings: prices, delays, limits set from Studio (refonte H10 / H12); Lab twin 20261121150000.
  '20261121160000_module_settings.sql',
  // Module host journal (architecture socle): history, intent keys, refund link; Lab twin 20261121170000.
  '20261121180000_module_activity.sql',
  // Music Hub: the extension's entry into Spotify V2 (Jetons), search / control jobs, removal trace (additive, OFF by
  // default); Lab twin 20261122120000_music_hub_lab.sql.
  '20261122130000_music_hub.sql',
  // Random Ban purchases (Mini-jeux): price paid, series level, extension source, Sniper wish, cancellation (additive);
  // Lab twin 20261123120000_random_ban_purchase_lab.sql.
  '20261123130000_random_ban_purchase.sql',
  // Points de chaîne: Studio administers Raptoru's rewards (reward_update, pause, migration); Lab twin 20261124120000.
  '20261124130000_cp_reward_admin.sql',
  // Caution collective: the `pooling` status, the unit price and cap, one row per participant (additive); Lab twin
  // 20261125120000_caution_pool_lab.sql.
  '20261125130000_caution_pool.sql',
  // Level Up V2 (normalization audit, level-up events, viewer notification modes); Lab twin 20261126120000.
  '20261126130000_progression_level_up.sql',
  // Level Up: one row per announcement, its sound played once Twitch confirmed it; Lab twin 20261127120000.
  '20261127130000_level_up_announcements.sql',
  // Commands V2 « sound » action: the sounds queued for Studio's OBS sound source; Lab twin 20261128120000.
  '20261128130000_cmd_sounds.sql',
  // Commands V2 delegated editors: the history accepts the author « editor »; Lab twin 20261129120000.
  '20261129130000_cmd_delegated_editors.sql',
  // Roue du Sub V3: the barème of each draw (grid), seniority confirmed by hand; Lab twin 20261130120000.
  '20261130130000_sub_wheel_v3.sql',
  // Casino (docs/CASINO.md): one row per round of the extension's slot machine and roulette; Lab twin 20261201120000.
  '20261201130000_casino.sql',
  // Casino spectators: the public feed of each player's session (revealed stages only); Lab twin 20261202120000.
  '20261202130000_casino_feed.sql',
  // Casino spectators: the player's Passer reaches them (« skip »); Lab twin 20261203120000.
  '20261203130000_casino_feed_skip.sql',
  // Casino V1: the emote machine and the multiplayer blackjack (casino_bj_tables); Lab twin 20261204120000.
  '20261204130000_casino_v1.sql',
  // Soundboard: sounds added or re-cut in Studio (sound_files, file / added / deleted columns); Lab twin 20261205120000.
  '20261205130000_sound_files.sql',
  // Chaos V2 lot 2: requests, Studios, effect credits, charges, D4 restrictions with `chaos`; Lab twin 20261206120000.
  '20261206130000_chaos.sql',
  // Extension Hub favourites (docs/extension/HUB_FAVORIS.md): the main Core's façade only, no Lab twin.
  '20261210130000_ext_viewer_favorites.sql',
]);

/** Lab schema, in order (dedicated Lab database only). */
export const LAB_MIGRATIONS: readonly string[] = Object.freeze([
  '20260929120000_bonk_lab.sql',
  '20260930120000_bonk_lab_twitch.sql',
  '20261001120000_bonk_lab_third_party.sql',
  '20261002120000_sound_lab.sql',
  '20261003120000_sound_lab_custom_label.sql',
  '20261004120000_tts_lab.sql',
  '20261005120000_lab_moderation.sql',
  '20261006120000_tts_lab_cooldown_clear.sql',
  '20261007120000_moderation_d4.sql',
  '20261008120000_raffle_v2.sql',
  '20261009120000_raffle_scheduler.sql',
  '20261010120000_raffle_round_labels.sql',
  // Commands V2 (after the boundary: Lab only, never in the production selection).
  '20261011120000_commands_v2.sql',
  '20261012120000_commands_v2_invocations.sql',
  '20261013120000_commands_v2_steps.sql',
  '20261014120000_commands_v2_categories.sql',
  // Moderation V2 idempotent actions (ASTRA-P1-009).
  '20261015120000_lab_moderation_idempotency.sql',
  // Twitch stream id of a Lab stream session (ASTRA-P1-007).
  '20261016130000_lab_stream_session_twitch_id.sql',
  '20261017120000_bonk_lab_viewer_oauth.sql',
  // Bonk VNext lot 5: salves (volley columns on bonk_lab_interactions).
  '20261018120000_bonk_lab_volleys.sql',
  // Jeu des mots V1 lot 2: cmd_steps also carries Jeu des mots messages (origin, no invocation).
  '20261019120000_cmd_steps_word_game.sql',
  // Jeu des mots V1 lot 3: words, winning messages, finds, channel state; ledger kind word_game.
  '20261019130000_word_game_lab.sql',
  // Roulette and Slot V1: plays, Studio switch; ledger kind and cmd_steps origin mini_game.
  '20261020120000_mini_games_lab.sql',
  // Duel V1: challenges between two Twitch IDs (stake through the Lab wallet, answers through cmd_steps).
  '20261021120000_mini_game_duels_lab.sql',
  // Twitch alerts V1 lot A1: source events (dedup), durable alert queue.
  '20261022120000_alerts_lab.sql',
  // Twitch alerts: one queue per family (follow, subscription, bits, raid, donation), several families at once.
  '20261023120000_alerts_lab_families.sql',
  // Points de chaîne V1: rewards, rules, redemptions, OBS jobs; Soundboard sounds paid by channel points.
  '20261025120000_channel_points_lab.sql',
  // Random Ban V2 (M1.1): requests, target, sanction, refund owed, animation.
  '20261026120000_random_ban_lab.sql',
  // Roue du Sub: spins (one per sub / resub / Prime), pending gains, switch OFF by default.
  '20261027120000_sub_wheel_lab.sql',
  // Points de chaîne « accorder des crédits »: its ledger kind on the Lab test wallet.
  '20261030120000_lab_ledger_channel_points.sql', // Winner announcements (Tombola, Roue du Sub): cmd_steps origins raffle / sub_wheel.
  '20261031140000_cmd_steps_win_announcements_lab.sql',
  // Roue du Sub V2 (R1): the Lab twin of 20261109130000_sub_wheel_v2.sql (same content; name kept: applied in the Lab database).
  '20261101120000_sub_wheel_v2_lab.sql',
  // Roue du Sub V2 (R2): the Lab twin of 20261109140000_sub_wheel_v2_review.sql (same content; name kept: applied in the Lab database).
  '20261102120000_sub_wheel_v2_review_lab.sql',
  // Roue du Sub V2: the Lab's own simulators (presence) and the Lab wallet kind of the wheel's gains (Lab only).
  '20261103110000_sub_wheel_lab_sim.sql',
  // Roue du Sub V2 (R8–R9): the Lab twin of 20261109150000_sub_wheel_v2_viewers.sql (name and content kept: applied in the Lab database; its narrow cmd_steps origins are widened again by 20261108140000_cmd_steps_music_lab.sql).
  '20261103120000_sub_wheel_v2_viewers_lab.sql',
  // !fxcam from the chat: cp_redemptions also accepts the source « chat » (Lab and main Core).
  '20261104120000_cp_redemptions_chat_source_lab.sql',
  // Caution (`!caution`), Lab schema.
  '20261105120000_caution_lab.sql',
  // Votekick V2, Lab schema.
  '20261106120000_votekick_lab.sql',
  // Votekick V2 settings, Lab schema.
  '20261107120000_votekick_settings_lab.sql',
  // Spotify V2, Lab schema.
  '20261108120000_spotify_lab.sql',
  '20261108140000_cmd_steps_music_lab.sql',
  // Roue du Sub V2 (RV2-1): the Lab twin of 20261109170000_sub_wheel_v2_announce_delivery.sql (same content).
  '20261109160000_sub_wheel_v2_announce_delivery_lab.sql',
  // Roue du Sub V2 (RV2-2): the Lab twin of 20261109190000_sub_wheel_v2_redraw.sql (same content).
  '20261109180000_sub_wheel_v2_redraw_lab.sql',
  // Roue du Sub V2 (RV2-4 fix): the Lab twin of 20261109210000_sub_wheel_v2_replay.sql (same content).
  '20261109200000_sub_wheel_v2_replay_lab.sql',
  // Roue du Sub V2: the Lab twin of 20261109230000_sub_wheel_v2_recovery.sql (same content).
  '20261109220000_sub_wheel_v2_recovery_lab.sql',
  // Dock OBS V1: the Lab twin of 20261110130000_obs_dock.sql (same content).
  '20261110120000_obs_dock_lab.sql',
  // Dock OBS V1.1: the Lab twin of 20261111130000_obs_dock_interactions.sql (same content).
  '20261111120000_obs_dock_interactions_lab.sql',
  // Boutique d'événement: the Lab twin of 20261112130000_event_shop.sql (same content).
  '20261112120000_event_shop_lab.sql',
  // Progression native: the Lab twin of 20261113130000_progression.sql (same content).
  '20261113120000_progression_lab.sql',
  // Progression periods: the Lab twin of 20261114130000_progression_periods.sql (same content).
  '20261114120000_progression_periods_lab.sql',
  // Halloween economy and alert variants: the Lab twin of 20261117130000_halloween_economy.sql (same content).
  '20261117120000_halloween_economy_lab.sql',
  // Boutique cosmétique V1: the Lab twin of 20261118130000_cosmetic_shop.sql (same content), then the Lab test wallet's
  // own ledger kind for it.
  '20261118120000_cosmetic_shop_lab.sql',
  '20261118120500_lab_ledger_cosmetic.sql',
  // Cadres d'avatar et bannières: the Lab twin of 20261119130000_cosmetic_frames_banners.sql (same content).
  '20261119120000_cosmetic_frames_banners_lab.sql',
  // Défis et succès: the Lab twin of 20261120130000_challenges.sql (same content).
  '20261120120000_challenges_lab.sql',
  // Roue du Sub live boundary: the Lab twin of 20261121130000_sub_wheel_enabled_at.sql (same content).
  '20261121120000_sub_wheel_enabled_at_lab.sql',
  // Jeu des mots: durable ON / OFF and interval (refonte H8); the main Core applies it too (MAIN_CORE_LAB_MIGRATIONS).
  '20261121140000_word_game_settings_lab.sql',
  // Module settings: the Lab twin of 20261121160000_module_settings.sql (same content).
  '20261121150000_module_settings_lab.sql',
  // Module host journal: the Lab twin of 20261121180000_module_activity.sql (same content).
  '20261121170000_module_activity_lab.sql',
  // Module host: the chat answers' origin `module:<id>` (one migration for every future module).
  '20261121190000_cmd_steps_module_origin_lab.sql',
  // Music Hub: the Lab twin of 20261122130000_music_hub.sql (same content).
  '20261122120000_music_hub_lab.sql',
  // Random Ban purchases: the Lab twin of 20261123130000_random_ban_purchase.sql (same content).
  '20261123120000_random_ban_purchase_lab.sql',
  // Points de chaîne reward administration: the Lab twin of 20261124130000_cp_reward_admin.sql (same content).
  '20261124120000_cp_reward_admin_lab.sql',
  // Caution collective: the Lab twin of 20261125130000_caution_pool.sql (same content).
  '20261125120000_caution_pool_lab.sql',
  // Level Up V2: the Lab twin of 20261126130000_progression_level_up.sql (same content).
  '20261126120000_progression_level_up_lab.sql',
  // Level Up announcements and their synchronized sound: the Lab twin of 20261127130000 (same content).
  '20261127120000_level_up_announcements_lab.sql',
  // Commands V2 « sound » action: the Lab twin of 20261128130000_cmd_sounds.sql (same content).
  '20261128120000_cmd_sounds_lab.sql',
  // Commands V2 delegated editors: the Lab twin of 20261129130000_cmd_delegated_editors.sql (same content).
  '20261129120000_cmd_delegated_editors_lab.sql',
  // Roue du Sub V3: the Lab twin of 20261130130000_sub_wheel_v3.sql (same content).
  '20261130120000_sub_wheel_v3_lab.sql',
  // Casino: the Lab twin of 20261201130000_casino.sql (same content).
  '20261201120000_casino_lab.sql',
  // Casino spectators: the Lab twin of 20261202130000_casino_feed.sql (same content).
  '20261202120000_casino_feed_lab.sql',
  // Casino spectators: the Lab twin of 20261203130000_casino_feed_skip.sql (same content).
  '20261203120000_casino_feed_skip_lab.sql',
  // Casino V1: the Lab twin of 20261204130000_casino_v1.sql (same content).
  '20261204120000_casino_v1_lab.sql',
  // Soundboard sounds added in Studio: the Lab twin of 20261205130000_sound_files.sql (same content).
  '20261205120000_sound_files_lab.sql',
  // Chaos V2 lot 2: the Lab twin of 20261206130000_chaos.sql (same content).
  '20261206120000_chaos_lab.sql',
]);

/**
 * Lab files the production migrator already applied before the boundary existed. FROZEN: never add
 * a file here — a new Lab migration belongs to LAB_MIGRATIONS only.
 */
export const LEGACY_LAB_IN_PROD: readonly string[] = Object.freeze([
  '20260929120000_bonk_lab.sql',
  '20260930120000_bonk_lab_twitch.sql',
  '20261001120000_bonk_lab_third_party.sql',
  '20261002120000_sound_lab.sql',
  '20261003120000_sound_lab_custom_label.sql',
  '20261004120000_tts_lab.sql',
  '20261005120000_lab_moderation.sql',
  '20261006120000_tts_lab_cooldown_clear.sql',
  '20261007120000_moderation_d4.sql',
  '20261008120000_raffle_v2.sql',
  '20261009120000_raffle_scheduler.sql',
  '20261010120000_raffle_round_labels.sql',
]);

/**
 * The staging Core (Coolify, test data only) serves the Lab modules to real Twitch testers through the
 * viewer frontier and the Studio cockpit: on top of the production selection it needs exactly these
 * post-boundary Lab files (Extension moderation idempotency, Tombola stream sessions, Bonk Twitch emotes
 * linking of the viewer frontier). Explicit and closed: never Commands V2 or any other Lab file;
 * never part of the production scope.
 */
/**
 * Post-boundary Lab files the main Core needs (lot 8), applied by the production migrator, in name order with the
 * rest. Explicit and closed: each one is a table / column a service of the main Core reads. Never the Lab's own
 * alerts, channel points, Random Ban or Roue du Sub files (the production schema has its own).
 */
export const MAIN_CORE_LAB_MIGRATIONS: readonly string[] = Object.freeze([
  // Commands V2 (chat answers as durable steps; Jeu des mots and mini-games answer through cmd_steps).
  '20261011120000_commands_v2.sql',
  '20261012120000_commands_v2_invocations.sql',
  '20261013120000_commands_v2_steps.sql',
  '20261014120000_commands_v2_categories.sql',
  // The four of the staging Core: moderation idempotency, Tombola stream sessions, Bonk viewer OAuth, Bonk salves.
  '20261015120000_lab_moderation_idempotency.sql',
  '20261016130000_lab_stream_session_twitch_id.sql',
  '20261017120000_bonk_lab_viewer_oauth.sql',
  '20261018120000_bonk_lab_volleys.sql',
  // Jeu des mots, Roulette / Slot, Duel.
  '20261019120000_cmd_steps_word_game.sql',
  '20261019130000_word_game_lab.sql',
  '20261020120000_mini_games_lab.sql',
  '20261021120000_mini_game_duels_lab.sql',
  // The Lab wallet's ledger kind of « Accorder des crédits » (the main Core in Lab mode).
  '20261030120000_lab_ledger_channel_points.sql', // Winner announcements in chat (Tombola, Roue du Sub): cmd_steps origins raffle / sub_wheel.
  '20261031140000_cmd_steps_win_announcements_lab.sql',
  // !fxcam from the chat: cp_redemptions also accepts the source « chat » (Lab and main Core).
  '20261104120000_cp_redemptions_chat_source_lab.sql',
  // Spotify V2: the music answers' own origin in cmd_steps (shown « Musique »).
  '20261108140000_cmd_steps_music_lab.sql',
  // Jeu des mots: durable ON / OFF and interval (refonte H8).
  '20261121140000_word_game_settings_lab.sql',
  // Module host: the chat answers' origin `module:<id>` (main Core too: its modules answer in the real chat queue).
  '20261121190000_cmd_steps_module_origin_lab.sql',
]);

export const STAGING_EXTRA_LAB_MIGRATIONS: readonly string[] = Object.freeze([
  '20261015120000_lab_moderation_idempotency.sql',
  '20261016130000_lab_stream_session_twitch_id.sql',
  '20261017120000_bonk_lab_viewer_oauth.sql',
  // Bonk VNext lot 5: the staging Core serves Bonk salves to the Extension (/v1/ext).
  '20261018120000_bonk_lab_volleys.sql',
]);

/**
 * The main Core in its Lab environment (CORE_ENVIRONMENT=lab): the production selection plus exactly these Lab files,
 * what the Lab's test wallet and simulators need on top of the production schema (the ledger kinds of the Roue du Sub and
 * the cosmetics, the Roue's presence simulator). Explicit and closed: never part of the production scope.
 */
export const MAIN_LAB_EXTRA_MIGRATIONS: readonly string[] = Object.freeze([
  '20261103110000_sub_wheel_lab_sim.sql',
  '20261118120500_lab_ledger_cosmetic.sql',
]);

export interface MigrationScopes {
  prod: readonly string[];
  lab: readonly string[];
  legacyLabInProd: readonly string[];
  /** Post-boundary Lab files the production selection applies too (the main Core's needs, lot 8). */
  mainCore?: readonly string[];
  /** Lab files added to the production selection for the staging Core only. */
  stagingExtra?: readonly string[];
  /** Lab files added to the production selection for the main Core's Lab environment only. */
  mainLabExtra?: readonly string[];
}

export const MIGRATION_SCOPES: MigrationScopes = Object.freeze({
  prod: PROD_MIGRATIONS,
  lab: LAB_MIGRATIONS,
  legacyLabInProd: LEGACY_LAB_IN_PROD,
  mainCore: MAIN_CORE_LAB_MIGRATIONS,
  stagingExtra: STAGING_EXTRA_LAB_MIGRATIONS,
  mainLabExtra: MAIN_LAB_EXTRA_MIGRATIONS,
});

export class MigrationScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MigrationScopeError';
  }
}

/**
 * Files of `scope`, in name order. Throws when a *.sql file is not classified (or classified twice),
 * whatever the scope: nothing is applied from a folder that holds an unclassified migration.
 */
export function selectMigrations(
  files: readonly string[],
  scope: MigrationScope,
  scopes: MigrationScopes = MIGRATION_SCOPES,
): string[] {
  const prod = new Set(scopes.prod);
  const lab = new Set(scopes.lab);
  for (const f of scopes.legacyLabInProd)
    if (!lab.has(f))
      throw new MigrationScopeError(
        `${f} is listed as a legacy Lab migration but not as a Lab migration`,
      );
  const sql = files.filter((f) => f.endsWith('.sql'));
  for (const f of sql) {
    if (prod.has(f) && lab.has(f))
      throw new MigrationScopeError(`${f} is classified both prod and lab`);
    if (!prod.has(f) && !lab.has(f))
      throw new MigrationScopeError(
        `unclassified migration ${f}: add it to PROD_MIGRATIONS or LAB_MIGRATIONS (src/db/migration-scopes.ts)`,
      );
  }
  const legacy = new Set([
    ...scopes.legacyLabInProd,
    ...(scopes.mainCore ?? []),
  ]);
  for (const f of scopes.mainCore ?? [])
    if (!lab.has(f))
      throw new MigrationScopeError(
        `${f} is listed for the main Core but not as a Lab migration`,
      );
  const stagingExtra = new Set(scopes.stagingExtra ?? []);
  for (const f of stagingExtra)
    if (!lab.has(f))
      throw new MigrationScopeError(
        `${f} is listed as a staging extra but not as a Lab migration`,
      );
  const mainLabExtra = new Set(scopes.mainLabExtra ?? []);
  for (const f of mainLabExtra)
    if (!lab.has(f))
      throw new MigrationScopeError(
        `${f} is listed as a main Lab extra but not as a Lab migration`,
      );
  const keep =
    scope === 'prod'
      ? (f: string) => prod.has(f) || legacy.has(f)
      : scope === 'main-lab'
        ? (f: string) => prod.has(f) || legacy.has(f) || mainLabExtra.has(f)
        : scope === 'staging'
          ? (f: string) => prod.has(f) || legacy.has(f) || stagingExtra.has(f)
          : scope === 'lab'
            ? (f: string) => lab.has(f)
            : () => true;
  return sql.filter(keep).sort();
}
