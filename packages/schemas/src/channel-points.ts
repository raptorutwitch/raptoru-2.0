import { z } from 'zod';
import { EffectSoundId, EffectVideoId, EffectVolume } from './effects.js';
import { ColorCamId } from './color-cam.js';
import { DragonColorId, DragonPaletteValues } from './dragon-colors.js';
import { FxCamEffectId } from './fx-cam.js';
import { SoundLabSoundId } from './sound-lab.js';

// Points de chaîne V1 (17/10/2026) — Twitch channel points custom rewards → Core rules → typed, allow-listed actions.
// Twitch identifiers are the stable keys (never a reward title). Raptoru only READS the redemptions: Twitch lets only
// the app that created a reward fulfil / cancel its redemptions, and the existing rewards were not created by
// Raptoru (docs/CHANNEL_POINTS_V1.md). Every text field is untrusted viewer data.

const ChannelId = z.string().regex(/^\d{1,32}$/);
const TwitchId = z.string().regex(/^\d{1,32}$/);
/** Twitch reward / redemption ids (UUIDs in practice; not assumed). */
const ExternalId = z.string().regex(/^[A-Za-z0-9-]{1,128}$/);
/** An OBS scene, source or filter name (as typed in OBS). */
const ObsName = z.string().trim().min(1).max(256);
/** A temporary action is reverted after this long (only if nobody changed it meanwhile). */
const DurationMs = z.number().int().min(500).max(600_000);

/** The native interactions Studio knows (each one fully written in code). */
export const CpInteractionId = z.enum([
  'creepy',
  'brb',
  'fx_cam',
  'color_cam',
  'dragon_color',
  'random_ban',
  'song_request',
  'song_skip',
]);
export type CpInteractionId = z.infer<typeof CpInteractionId>;

/** The allow-list of V1 actions. Nothing else can ever be executed (no script, no system command). */
export const CpAction = z.discriminatedUnion('type', [
  /** A Soundboard sound, through the Soundboard queue and player (paid by the channel points). */
  z.strictObject({ type: z.literal('sound'), sound_id: SoundLabSoundId }),
  /** An effect sound, played at once by Studio's effects player (outside the Soundboard: no queue, price, cooldown). */
  z.strictObject({
    type: z.literal('effect_sound'),
    sound_id: EffectSoundId,
    volume: EffectVolume,
  }),
  /** An effect video (full frame, its own sound), played at once by the effects player; legacy presentation kept. */
  z.strictObject({
    type: z.literal('effect_video'),
    video_id: EffectVideoId,
    volume: EffectVolume,
  }),
  /** Show or hide one source of one scene; optionally for a while. */
  z.strictObject({
    type: z.literal('obs_source'),
    scene: ObsName,
    source: ObsName,
    visible: z.boolean(),
    duration_ms: DurationMs.optional(),
  }),
  /** Enable or disable one filter of one source; optionally for a while. */
  z.strictObject({
    type: z.literal('obs_filter'),
    source: ObsName,
    filter: ObsName,
    enabled: z.boolean(),
    duration_ms: DurationMs.optional(),
  }),
  /** Switch the program scene (explicitly configured only). */
  /**
   * Switch the program scene (explicitly configured only); optionally for a while (temporary scene): back to the scene
   * it replaced when it ends, only if the program is still on this scene (a manual change is kept).
   */
  z.strictObject({
    type: z.literal('obs_scene'),
    scene: ObsName,
    duration_ms: DurationMs.optional(),
  }),
  /**
   * A native interaction, written in Studio's code with its legacy parameters (P0.2): nothing to assemble. `creepy`:
   * the SAMMI « Creepy » reward (docs/EFFECTS_PLAYER.md § 9); `brb`: « Be Right Back » (§ 10); `fx_cam`: « FX cam »
   * (§ 11); `color_cam`: « Couleur Cam » (§ 12); `random_ban`: « Ban aléatoire » (run by Core and the Twitch executor,
   * docs/RANDOM_BAN_V2.md — never a Studio OBS job); `song_request`: « Choisi la prochaine musique ! » (the viewer's
   * text is the song; Spotify V2, docs/SPOTIFY_V2.md); `song_skip`: « Skip la musique » (the current song).
   */
  z.strictObject({
    type: z.literal('interaction'),
    interaction: CpInteractionId,
    /** fx_cam only: set by Core from the viewer's text at reception (a rule's value is overwritten). */
    effect: FxCamEffectId.optional(),
    /** color_cam only: set by Core from the viewer's text at reception (a rule's value is overwritten). */
    color: ColorCamId.optional(),
    /** dragon_color only (« Couleur Dragon »): set by Core from the viewer's text at reception. */
    dragon: DragonColorId.optional(),
    /**
     * dragon_color only (since 09/12): the whole palette for `dragon` as the Core held it at reception (palettes edited
     * in Studio). Studio applies it; absent (older rows), Studio applies `dragon` by name.
     */
    palette: DragonPaletteValues.optional(),
  }),
  /**
   * Crédits TTS or Soundboard granted to the viewer who redeemed (phase 2 lot 4, docs/ECONOMY_MIGRATION.md § 14): the
   * only way to obtain credits. The amount is set by the rule (no default, no price list in code); credited once per
   * redemption, taken back if Twitch reports the redemption canceled (its points refunded).
   */
  z.strictObject({
    type: z.literal('credits'),
    currency: z.enum(['credits_tts', 'credits_soundboard']),
    amount: z.number().int().min(1).max(1000),
  }),
]);
export type CpAction = z.infer<typeof CpAction>;
export const CP_MAX_ACTIONS = 5;

/** A rule: one Twitch reward → up to 5 actions, run in order. */
export const CpRuleInput = z.strictObject({
  enabled: z.boolean(),
  actions: z.array(CpAction).min(1).max(CP_MAX_ACTIONS),
  /** Optimistic concurrency: the version the editor started from (absent = new rule). */
  expected_version: z.number().int().min(1).optional(),
});
export type CpRuleInput = z.infer<typeof CpRuleInput>;

/** One redemption, normalized by the bot (or a Studio test). */
export const CpRedemptionInput = z.strictObject({
  channel_id: ChannelId,
  source: z.enum(['twitch', 'simulation']),
  /** Twitch redemption id: the idempotency key. */
  redemption_id: ExternalId,
  reward: z.strictObject({
    id: ExternalId,
    title: z.string().min(1).max(200),
    cost: z.number().int().min(0).max(100_000_000),
    prompt: z.string().max(500).optional(),
  }),
  user: z.strictObject({
    id: TwitchId,
    login: z.string().min(1).max(64),
    display_name: z.string().min(1).max(64),
  }),
  user_input: z.string().max(500).optional(),
  /** Twitch status at reception (unfulfilled, fulfilled when the reward skips the queue…). */
  twitch_status: z
    .enum(['unknown', 'unfulfilled', 'fulfilled', 'canceled'])
    .optional(),
  redeemed_at: z.iso.datetime({ offset: true }),
});
export type CpRedemptionInput = z.infer<typeof CpRedemptionInput>;

/**
 * A redemption's status changed on Twitch (EventSub `channel.channel_points_custom_reward_redemption.update`):
 * fulfilled or canceled from the reward queue. Canceled = Twitch gave the points back.
 */
export const CpRedemptionUpdate = z.strictObject({
  channel_id: ChannelId,
  source: z.literal('twitch'),
  redemption_id: ExternalId,
  reward_id: ExternalId,
  user_id: TwitchId,
  twitch_status: z.enum(['fulfilled', 'canceled']),
});
export type CpRedemptionUpdate = z.infer<typeof CpRedemptionUpdate>;

/** The broadcaster's custom rewards as Twitch lists them (Get Custom Reward, read only). */
export const CpRewardsSync = z.strictObject({
  channel_id: ChannelId,
  rewards: z
    .array(
      z.strictObject({
        id: ExternalId,
        title: z.string().min(1).max(200),
        cost: z.number().int().min(0).max(100_000_000),
        prompt: z.string().max(500).optional(),
        is_enabled: z.boolean(),
        is_paused: z.boolean().optional(),
        user_input_required: z.boolean().optional(),
        /**
         * Twitch says Raptoru's app may manage it (listed by `only_manageable_rewards=true`): only then can Raptoru
         * pause it, edit it, refund its redemptions. Absent: unknown (an older bot) — the Core's record is kept.
         */
        manageable: z.boolean().optional(),
      }),
    )
    .max(50),
});
export type CpRewardsSync = z.infer<typeof CpRewardsSync>;

export const CpSettingsInput = z.strictObject({ enabled: z.boolean() });

export const CpClaimRequest = z.strictObject({
  consumer_id: z.string().min(1).max(64),
});

/** Result of one action of a job (Studio executor). */
export const CpActionResult = z.strictObject({
  index: z
    .number()
    .int()
    .min(0)
    .max(CP_MAX_ACTIONS - 1),
  ok: z.boolean(),
  error: z.string().max(200).optional(),
  /** Effect actions: the player started it (ok) — still pending until its end is reported (CpEffectReport). */
  playing: z.literal(true).optional(),
});
export type CpActionResult = z.infer<typeof CpActionResult>;

/** Studio's report of the end of an effect it started for a job (after the job's own `completed`). */
export const CpEffectReport = z.strictObject({
  consumer_id: z.string().min(1).max(64),
  index: z
    .number()
    .int()
    .min(0)
    .max(CP_MAX_ACTIONS - 1),
  /** completed: the player played it to the end · failed: stopped by an error · unknown: no end reported. */
  event: z.enum(['completed', 'failed', 'unknown']),
  error: z.string().max(200).optional(),
});
export type CpEffectReport = z.infer<typeof CpEffectReport>;

export const CpAckRequest = z.strictObject({
  consumer_id: z.string().min(1).max(64),
  attempt_id: z.uuid(),
  event: z.enum(['started', 'completed', 'failed']),
  results: z.array(CpActionResult).max(CP_MAX_ACTIONS).optional(),
  error: z.string().max(200).optional(),
});
export type CpAckRequest = z.infer<typeof CpAckRequest>;

/** What Core did with a redemption. */
export type CpRedemptionStatus =
  'ignored' | 'pending' | 'done' | 'partial' | 'failed';

/**
 * Twitch-side actions on channel points, decided by Core and run ONCE by the bot (the broadcaster's token,
 * `channel:manage:redemptions`): a redemption's status (FULFILLED; CANCELED = Twitch gives the points back), or the
 * creation of a reward owned by Raptoru's app (only the app that created a reward may change its redemptions). A Studio
 * simulation never produces one. docs/SPOTIFY_V2.md § 7.
 */
/** What Studio may change on a reward Raptoru owns (Twitch's « Update Custom Reward » fields we use). */
export const CpRewardPatch = z
  .strictObject({
    title: z.string().trim().min(1).max(45).optional(),
    cost: z.number().int().min(1).max(100_000_000).optional(),
    prompt: z.string().max(200).optional(),
    is_enabled: z.boolean().optional(),
    is_paused: z.boolean().optional(),
  })
  .refine((p) => Object.keys(p).length > 0, 'empty_patch');
export type CpRewardPatch = z.infer<typeof CpRewardPatch>;

export const CpTwitchAction = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('redemption_status'),
    action_id: z.uuid(),
    attempt_id: z.uuid(),
    reward_id: ExternalId,
    redemption_id: ExternalId,
    status: z.enum(['FULFILLED', 'CANCELED']),
  }),
  z.strictObject({
    kind: z.literal('reward_create'),
    action_id: z.uuid(),
    attempt_id: z.uuid(),
    reward: z.strictObject({
      title: z.string().min(1).max(45),
      cost: z.number().int().min(1).max(100_000_000),
      prompt: z.string().max(200),
      is_user_input_required: z.boolean(),
      /** false: created hidden from the viewers (a migration: shown when its rule is ready). Absent: visible. */
      is_enabled: z.boolean().optional(),
    }),
  }),
  /** A reward Raptoru owns: pause / resume / edit (Twitch refuses it for any other reward). */
  z.strictObject({
    kind: z.literal('reward_update'),
    action_id: z.uuid(),
    attempt_id: z.uuid(),
    reward_id: ExternalId,
    patch: CpRewardPatch,
  }),
]);
export type CpTwitchAction = z.infer<typeof CpTwitchAction>;

export const CpTwitchActionReport = z.strictObject({
  attempt_id: z.uuid(),
  /** done: Twitch applied it · failed: Twitch refused it (never retried) · unknown: no answer (may have applied). */
  outcome: z.enum(['done', 'failed', 'unknown']),
  http_status: z.number().int().min(0).max(999).optional(),
  error: z.string().max(200).optional(),
  /** reward_create: the reward Twitch created. */
  reward_id: ExternalId.optional(),
});
export type CpTwitchActionReport = z.infer<typeof CpTwitchActionReport>;
