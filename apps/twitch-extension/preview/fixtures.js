// Fictitious answers of the whole-extension preview (preview/fake-ebs.js) for the modules the calibration fixtures and
// the casino demo do not cover: Commandes, Roue du Sub, Événements, Interactions › Chaos, Dragon, Jeu des mots, the
// mini-profile's level. Shapes = what the extension's views read (and their unit tests: commands-v2-model, events-shop,
// chaos-core-backend). Invented pseudonyms only: no real viewer, channel, URL or identifier.

export const ME = Object.freeze({
  id: '42', // the casino demo's viewer (test/responsive/casino-demo/local-core.js ME)
  login: 'toi_apercu',
  name: 'Toi_Apercu',
});

const cmd = (name, o = {}) => ({
  name,
  aliases: [],
  description: '',
  appearance: { icon: 'chat', color: '#a855f7' },
  syntax: `!${name}`,
  audience: { groups: ['everyone'], named_people: false },
  cooldown: null,
  quota: null,
  when: 'always',
  available_now: true,
  ...o,
});

export const COMMANDS_PUBLIC = {
  live: true,
  categories: [
    {
      name: 'Infos',
      icon: 'help',
      color: '#a855f7',
      commands: [
        cmd('discord', {
          aliases: ['dc'],
          description: 'Le lien du Discord de la commu.',
        }),
        cmd('planning', { description: 'Les prochains lives de la semaine.' }),
        cmd('reglement', { description: 'Le règlement du chat.' }),
        cmd('setup', {
          description: 'Le matériel du stream.',
          cooldown: { seconds: 60, scope: 'global' },
        }),
      ],
    },
    {
      name: 'Fun',
      icon: 'sparkles',
      color: '#f2c65f',
      commands: [
        cmd('hug', {
          syntax: '!hug <pseudo>',
          description: 'Un câlin à quelqu’un du chat.',
          cooldown: { seconds: 30, scope: 'viewer' },
        }),
        cmd('dé', {
          description: 'Lance un dé à 6 faces.',
          quota: { enabled: true, max: 5, window: 'hour', scope: 'viewer' },
        }),
        cmd('pouet', {
          description: 'Joue un pouet sur le stream.',
          audience: { groups: ['subs', 'vips'], named_people: false },
          when: 'live',
        }),
        cmd('raid', {
          description: 'Le message de raid de la commu.',
          audience: { groups: ['mods'], named_people: true },
          when: 'offline',
          available_now: false,
        }),
      ],
    },
  ],
  uncategorized: [cmd('lurk', { description: 'Je suis là mais discret.' })],
};

export const SUB_WHEEL_ME = {
  mode: 'v2',
  enabled: true,
  live: true,
  presence: 'present',
  counts: { auto: 1, manual: 2, requested: 0, blocked: 0, drawing: 0 },
  can_accept: true,
  rights: [
    { months: 3, tier: 1, queue: 'auto', month_source: 'twitch', sub_month: 3 },
    {
      months: 6,
      tier: 1,
      queue: 'manual',
      month_source: 'twitch',
      sub_month: 6,
    },
    {
      months: 1,
      tier: 2,
      queue: 'manual',
      month_source: null,
      sub_month: null,
    },
  ],
};

export const SUB_WHEEL_TEAM = [
  {
    spin_id: 'sp-1',
    viewer: { name: 'Kiwi' },
    right: { queue: 'manual', month_source: 'twitch', sub_month: 12 },
    months: 12,
    tier: 1,
    status: 'owed',
    blocked: false,
    presence: 'present',
  },
  {
    spin_id: 'sp-2',
    viewer: { name: 'Capitaine_Tofu' },
    right: { queue: 'auto', month_source: 'twitch', sub_month: 2 },
    months: 2,
    tier: 3,
    status: 'requested',
    blocked: false,
    presence: 'absent',
  },
  {
    spin_id: 'sp-3',
    viewer: { name: 'Mlle_Brume' },
    right: { queue: 'manual', month_source: null, sub_month: null },
    months: 1,
    tier: 1,
    status: 'owed',
    blocked: true,
    presence: 'present',
  },
];

const fx = (item_id, category, label, price, thumb, o = {}) => ({
  item_id,
  kind: category === 'screamer' ? 'screamer' : 'effect',
  category,
  label,
  description: '',
  price,
  thumb: `assets/halloween/${thumb}`,
  available: true,
  ...o,
});

export const EVENTS_STATE = {
  enabled: true,
  edition: { id: 'apercu-event', title: 'Halloween (aperçu)' },
  engine_ready: true,
  balance: 14,
  earn: {
    sub_reward: 10,
    gift_giver_per_sub: 5,
    gift_recipient: 3,
    presence: { every_min: 10, bonbons: 1 },
    bits: { step: 100, bonbons: 2 },
  },
  conversion: { rate: 1000, cap_per_hour: 10, remaining: 10, frees_at: null },
  items: [
    fx('blink', 'disruption', 'Clignement', 2, 'fx-blink.svg', {
      description: 'Ses yeux se ferment…',
    }),
    fx('fog', 'disruption', 'Brouillard', 3, 'fx-fog.svg', {
      available: false,
      reason: 'item_cooldown',
      retry_after_ms: 95_000,
    }),
    fx('glitch', 'disruption', 'Glitch', 3, 'fx-glitch.svg'),
    fx('eyes', 'apparition', 'Yeux', 4, 'fx-eyes.svg'),
    fx('silhouette', 'apparition', 'Silhouette', 5, 'fx-silhouette.svg'),
    fx('bats', 'sound', 'Chauves-souris', 3, 'chauves-souris.jpg'),
    fx('tunnel', 'special', 'Tunnel', 8, 'fx-tunnel.svg'),
    fx('foxy', 'screamer', 'Foxy', 12, 'foxy.jpg'),
    fx('clown', 'screamer', 'Clown', 15, 'clown.jpg', {
      available: false,
      reason: 'screamer_quota',
      retry_after_ms: 600_000,
    }),
  ],
  recent: [],
};

export const EVENTS_TITLES = {
  open: true,
  balance: 14,
  items: [
    {
      id: 'roi',
      label: 'Roi Citrouille',
      rarity: 'legendary',
      offer_id: 'roi-o',
      price: 30,
      owned: false,
    },
    {
      id: 'vamp',
      label: 'Vampire',
      rarity: 'rare',
      offer_id: 'vamp-o',
      price: 12,
      owned: false,
    },
    {
      id: 'chat',
      label: 'Chat noir',
      rarity: null,
      offer_id: 'chat-o',
      price: 5,
      owned: true,
    },
  ],
};

/** Chaos (GET /chaos/state): one effect on screen, one waiting, one of mine refunded, a credit, charges. */
export function chaosState() {
  return {
    enabled: true,
    status: 'open',
    cap_s: 60,
    safe_mode: false,
    effects: { flash: { available: false, reason: 'safe_mode' } },
    active: [
      {
        id: 'a1',
        effect: 'fog',
        status: 'started',
        duration_ms: 20_000,
        price: 30_000,
        payment: 'jetons',
        viewer_name: 'Kiwi',
        remaining_s: 12,
        progress: 0.4,
      },
    ],
    queue: [
      {
        id: 'q1',
        effect: 'mirror',
        status: 'queued',
        duration_ms: 10_000,
        price: 22_600,
        payment: 'jetons',
        viewer_name: 'Bubulle',
        position: 1,
        eta_s: 12,
      },
    ],
    burst: [],
    mine: [
      {
        id: 'm1',
        effect: 'blur',
        status: 'failed',
        code: 'studio_offline',
        reason: 'Studio déconnecté',
        refund_status: 'refunded',
        price: 15_950,
        payment: 'jetons',
        mine: true,
        duration_ms: 10_000,
      },
    ],
    credits: [
      {
        id: 'c1',
        effect_id: 'flip',
        constraints: { max_duration_ms: 20_000 },
        source_kind: 'moderator',
        source_by: 'Mod_Apercu',
        reason: 'Bravo pour le raid',
        state: 'available',
      },
    ],
    charges: { 'blink:ponctuel': { n: 7, max: 10, next_s: 4 } },
  };
}

/** Mini-profile: the viewer's level (GET /viewer/progression). */
export const PROGRESSION = {
  ok: true,
  enabled: true,
  level: 12,
  xp: 11_340,
  levelXp: 11_000,
  nextLevelXp: 12_000,
  rank: 42,
  badges: [{ id: 'niveau-10', label: 'Niveau 10', image: null }],
};

/** Dragon (module host, /modules/v3): the Core's entry, 500 Jetons, one shared 5 min delay. */
export const DRAGON = {
  id: 'dragon',
  label: 'Dragon',
  description:
    'Change les couleurs du dragon et du cadre de la webcam sur le stream.',
  category: 'interactions',
  enabled: true,
  actions: [
    {
      name: 'appliquer',
      label: 'Appliquer au dragon',
      price: 500,
      available: true,
      unavailable_reason: null,
    },
  ],
};

/** Jeu des mots (GET /modules/v3/word_game/state): a live round, 3 shuffles to find (one golden), 4 found, a streak. */
export function wordGameState(now = Date.now()) {
  const ago = (min) => new Date(now - min * 60_000).toISOString();
  const found = (id, word, by, points, min, o = {}) => ({
    id,
    word,
    found_by: by,
    points,
    found_at: ago(min),
    golden: false,
    fast: false,
    ...o,
  });
  return {
    id: 'word_game',
    enabled: true,
    state: {
      enabled: true,
      live: true,
      stopped: false,
      to_find: [
        { id: 'w7', shuffled: 'RGNAOD', golden: false, created_at: ago(2) },
        { id: 'w8', shuffled: 'ELTERCI', golden: true, created_at: ago(6) },
        { id: 'w9', shuffled: 'MAREULF', golden: false, created_at: ago(14) },
      ],
      found: [
        found('w6', 'CHATEAU', 'Kiwi', 300, 1, { fast: true }),
        found('w5', 'LICORNE', 'Kiwi', 250, 4),
        found('w4', 'TRESOR', 'Kiwi', 1500, 9, { golden: true }),
        found('w3', 'VOLCAN', 'Capitaine_Tofu', 200, 17),
      ],
      found_count: 4,
      streak: { holder_name: 'Kiwi', count: 3 },
    },
  };
}

/** Dragon moderation (module host `admin`, /modules/v3/moderation/dragon/admin/<action>): both sources' history, the
 *  shared delay. Rows carry the buttons the Core allows (cancelable / refundable / replayable). */
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
export const DRAGON_MODERATION = {
  items: [
    {
      origin: 'extension',
      id: 'd1a7c0de-0000-4000-8000-000000000001',
      at: ago(1),
      viewer: { id: '42', name: 'Kiwi' },
      palette: { color1: '#7c3aed', color2: '#22d3ee' },
      amount: 500,
      currency: 'jetons',
      status: 'queued',
      detail: null,
      cancelable: true,
      refundable: true,
      replayable: false,
    },
    {
      origin: 'points',
      id: 'red-preview-1',
      at: ago(9),
      viewer: { id: '1001', name: 'Capitaine_Tofu' },
      palette: 'glace',
      text: 'Glace',
      amount: 1000,
      currency: 'points',
      status: 'done',
      detail: null,
      cancelable: false,
      refundable: true,
      replayable: true,
      refund: null,
    },
    {
      origin: 'extension',
      id: 'd1a7c0de-0000-4000-8000-000000000002',
      at: ago(26),
      viewer: { id: '1002', name: 'LunaPixel' },
      palette: { color1: '#f97316', color2: '#facc15' },
      amount: 500,
      currency: 'jetons',
      status: 'done',
      detail: null,
      cancelable: false,
      refundable: true,
      replayable: true,
    },
  ],
  delays: {
    mode: 'global',
    cooldown_s: 300,
    prix: 500,
    global_retry_after_ms: 120_000,
    viewers: [],
  },
};
