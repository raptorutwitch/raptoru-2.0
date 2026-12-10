// The preview's starting screens and frames (shared by the page, index.js, and the smoke test, smoke.mjs).
// A screen is only where the frame OPENS: from there, the extension's own navigation works as for a viewer.
// `open`: the query that opens it (demoModule = a module of the Hub; casinoGame = a Mini-jeux tile, opened by the
// casino demo as a viewer would; previewOpen = the mini-profile, or its Historique tab). `module`: the module the frame must show open.

export const SCREENS = [
  { id: 'hub', label: 'Hub (accueil)', open: '' },
  // Hub favourites (docs/extension/HUB_FAVORIS.md): the « Tous » list open, the fake viewer's favourites pre-filled.
  {
    id: 'favoris',
    label: 'Hub › Favoris (liste « Tous »)',
    open: 'previewOpen=favoris',
  },
  // The Hub as Production's Core builds the session today (fixtures-hub.js): no Commandes, Roue du Sub, Événements.
  {
    id: 'hubprod',
    label: 'Hub (règles Production)',
    open: 'previewEnv=production',
  },
  {
    id: 'profile',
    label: 'Wallet et mini-profil',
    open: 'previewOpen=profile',
  },
  {
    id: 'profilehist',
    label: 'Mini-profil › Historique',
    open: 'previewOpen=profilehist',
  },
  {
    id: 'interactions',
    label: 'Interactions › Chaos',
    open: 'demoModule=interactions',
    module: 'interactions',
  },
  // The Interactions tabs (Chaos · Bonk · Overlay) when Chaos is offered; below, Bonk and Dragon alone (Chaos closed).
  {
    id: 'ixbonk',
    label: 'Interactions › Bonk (onglet)',
    open: 'demoModule=interactions&ixTab=bonk',
    module: 'interactions',
  },
  {
    id: 'ixoverlay',
    label: 'Interactions › Overlay (Dragon)',
    open: 'demoModule=interactions&ixTab=dragon',
    module: 'interactions',
  },
  {
    id: 'bonk',
    label: 'Bonk (seul, Chaos fermé)',
    open: 'demoModule=bonk',
    module: 'bonk',
  },
  {
    id: 'dragon',
    label: 'Dragon (seul, Chaos fermé)',
    open: 'demoModule=dragon',
    module: 'dragon',
  },
  { id: 'tts', label: 'TTS', open: 'demoModule=tts', module: 'tts' },
  {
    id: 'soundboard',
    label: 'Soundboard',
    open: 'demoModule=soundboard',
    module: 'soundboard',
  },
  {
    id: 'raffle',
    label: 'Tombola (tirage ouvert)',
    open: 'demoModule=raffle_join',
    module: 'raffle_join',
  },
  {
    id: 'minijeux',
    label: 'Mini-jeux (Random Ban)',
    open: 'demoModule=random_ban_ext',
    module: 'random_ban_ext',
  },
  {
    id: 'roulette',
    label: 'Casino › Roulette',
    open: 'casinoGame=casino_roulette',
    module: 'random_ban_ext',
  },
  {
    id: 'slot',
    label: 'Casino › Machine à fruits',
    open: 'casinoGame=casino_slot',
    module: 'random_ban_ext',
  },
  {
    id: 'book',
    label: 'Casino › Machine à émotes',
    open: 'casinoGame=casino_book',
    module: 'random_ban_ext',
  },
  {
    id: 'blackjack',
    label: 'Casino › Blackjack (tables)',
    open: 'casinoGame=casino_blackjack',
    module: 'random_ban_ext',
  },
  {
    id: 'bjwatch',
    label: 'Casino › Blackjack (table, spectateur)',
    open: 'casinoGame=casino_blackjack&previewOpen=bjwatch',
    module: 'random_ban_ext',
  },
  {
    id: 'wordgame',
    label: 'Jeu des mots (live en cours)',
    open: 'demoModule=word_game',
    module: 'word_game',
  },
  {
    id: 'music',
    label: 'Music Hub',
    open: 'demoModule=music',
    module: 'music',
  },
  {
    id: 'subwheel',
    label: 'Roue du Sub',
    open: 'demoModule=sub_wheel',
    module: 'sub_wheel',
  },
  {
    id: 'commands',
    label: 'Commandes',
    open: 'demoModule=commands',
    module: 'commands',
  },
  {
    id: 'events',
    label: 'Événements',
    open: 'demoModule=event_shop',
    module: 'event_shop',
  },
  {
    id: 'moderation',
    label: 'Modération (modérateur ou streamer)',
    open: 'demoModule=moderation',
    module: 'moderation',
    team: true,
  },
];

// [id, label, page, width, height] — the sizes of the responsive matrix (test/responsive/matrix.mjs).
export const FRAMES = [
  ['v651', 'PC 651 × 434 (taille validée)', 'video', 651, 434],
  ['v565', 'PC 565 × 376 (réglage 65 %)', 'video', 565, 376],
  ['v867', 'PC théâtre 867 × 578', 'video', 867, 578],
  ['p318', 'Panel 318 × 496', 'panel', 318, 496],
  ['m390', 'Mobile portrait 390 × 844', 'mobile', 390, 844],
  ['m360', 'Petit mobile 360 × 780', 'mobile', 360, 780],
  ['m844', 'Mobile paysage 844 × 390', 'mobile', 844, 390],
];

export const PAGES = {
  video: 'video_component.html?anchor=component',
  panel: 'panel.html?anchor=panel',
  mobile: 'mobile.html?anchor=panel&platform=mobile',
};

export const ROLES = [
  ['viewer', 'Viewer'],
  ['moderator', 'Modérateur'],
  ['broadcaster', 'Streamer'],
];

/** The frame's address: the real page, the role, the screen it opens on. */
export function frameUrl(frame, screen, role) {
  // The calibration fixtures' own role switch (Music Hub answers each grade): the streamer sees it as a supermod.
  const calib = role === 'broadcaster' ? 'supermod' : role;
  const open = screen.open ? `&${screen.open}` : '';
  return `/preview-v2/${PAGES[frame[2]]}&previewRole=${role}&calibRole=${calib}${open}`;
}
