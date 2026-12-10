# Hub de l'extension : regroupement, ordre, favoris (10/12/2026)

État : développé et testé en local (aperçu, tests automatisés). **Non validé par Antoni.** Shell v2 seulement (le shell
legacy, gardé pour le retour arrière, est inchangé).

## Cartes du carousel

- Cartes : **Interactions** (Chaos, Bonk, Overlay Dragon), **Mini-jeux** (Casino, Tombola, Jeu des mots, Random Ban),
  **Soundboard**, **TTS**, **Musique** ; selon la session : Événements, Commandes, Roue du Sub, Modération (équipe).
- Regroupement : un module qui en contient d'autres (`groups`) retire leurs cartes du Hub **tant qu'il est proposé**.
  Interactions : `bonk`, `dragon` (session module, `modules/interactions/module.js`). Mini-jeux : `raffle_join`,
  `word_game` (module hôte, `shared/random-ban-view.js`). Sans Mini-jeux (ou sans Interactions), les cartes reviennent.
- Dans Mini-jeux : Random Ban, Machine à sous, Roulette, Machine à émotes, Blackjack (inchangés), puis **Tombola** et
  **Jeu des mots** (`shared/mini-games-links.js`) : ces tuiles ouvrent les pages des modules ; leur retour ramène au
  catalogue tel qu'il était (même mécanisme que la bulle Tombola : `park`). La carte Mini-jeux dit « Tombola ouverte »
  pendant un tirage. Liens directs inchangés (`demoModule=raffle_join`, bulle Tombola, `casinoGame=`).
- Ordre (`shared/hub-shortcuts.js`, `HUB_ORDER`) : chaud et froid alternent dans la boucle — Interactions (ambre) ·
  Soundboard (cyan) · Mini-jeux (cramoisi) · Musique (émeraude) · Événements · TTS (violet) · Commandes · Roue du Sub
  · Modération. Interactions passe en ambre → rouille (`#f08a1c → #7a2608`) pour se distinguer du cramoisi des Mini-jeux.

## Visibilité de Commandes, Événements, Roue du Sub (vérifiée dans le code le 10/12)

Aucune règle de rôle pour la carte elle-même ; la session du Core décide (`apps/core-api/src/ext/ext-facade.ts`) :

| Carte       | Condition                                                                                                                                                                                                                         |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commandes   | `commands_public` (Core en environnement Lab seulement) **ou** `commands_editable` (le viewer est éditeur délégué d'une commande → « Mes commandes »). Jamais dans le panel (`panel.html`) : composant vidéo et mobile seulement. |
| Roue du Sub | `sub_wheel` : Core Lab seulement (cachée en Production). La partie équipe (Tirer, Accorder) dans la vue : modérateurs et streamer.                                                                                                |
| Événements  | `event_shop.enabled` (événement ouvert dans Studio) et public `extension_audience` (« testeurs » : les comptes listés seulement).                                                                                                 |
| Modération  | `moderation.tts.can_moderate` (modérateurs, streamer).                                                                                                                                                                            |

L'aperçu simule le Lab (tout proposé) ; l'écran **« Hub (règles Production) »** (`previewEnv=production`) montre le Hub
tel que la Production le construit aujourd'hui.

## Favoris

- Ce qu'on épingle : un module ou un sous-module (`SHORTCUTS`) — Chaos, Bonk, Overlay Dragon (s'ouvrent dans
  Interactions sur leur onglet, ou dans leur module quand Interactions n'est pas proposé), chaque jeu du Casino, Random
  Ban, Tombola, Jeu des mots, et les autres modules. 8 au plus dans le Hub. Un favori dont le module n'est pas proposé
  maintenant reste dans la liste, invisible.
- Où (passe 2, 10/12, corrections d'Antoni) : le bas du Hub se lit de haut en bas — (1) carousel, (2) points de
  pagination (réduits : 5 px, l'actif 14 px), (3) **barre des favoris**, (4) bouton carré « Tous les modules »,
  **centré**. Favoris = **logos seuls** (pastilles rondes de 24 px aux couleurs du module), sans nom permanent sur PC
  comme sur téléphone ; le nom au survol (PC) et dans le nom accessible. Un toucher ouvre le module ou le sous-module.
  8 au plus : la barre tient sur une ligne partout (panel 318 compris), plus de « +n ». Aucun favori : un ☆ en
  pointillés ouvre l'éditeur.
- « Tous » et personnalisation, deux choses séparées : « Tous » ouvre la **grille des modules** ; à son pied, une entrée
  « ☆ Personnaliser les favoris › » bascule la même fenêtre en **éditeur** (vue dédiée).
- L'éditeur : en-tête « Mes favoris n/8 » + **« Terminer »** (ferme et montre la barre) ; un plateau de **8 cases
  fixes** (logos seuls, × pour retirer, cases vides en pointillés ; panel et petit téléphone : 2 rangées de 4) ; un
  rappel du geste ; « Ajouter » : le catalogue (une ligne par module avec ses sous-modules, ☆ / ★), seule partie qui
  défile ; la note « Enregistrés sur ton compte / cet appareil ».
  - Réordonner : **glisser** à la souris (PC), **appui long (320 ms) puis glisser** au doigt ; ← → au clavier sur un
    logo, Suppr pour le retirer. Les voisins glissent vers leur nouvelle case ; l'ordre est enregistré au lâcher.
  - Stabilité : la fenêtre ne change pas de taille pendant l'édition (8 cases toujours là, catalogue dont seules les
    couleurs changent, note sur une ligne) ; aucun bouton ne bouge ; les nœuds sont construits une fois et modifiés
    sur place — ni flash, ni démontage, ni réouverture, même quand le panel redessine le Hub (l'éditeur est gardé par
    le contrôleur et rattaché au nouveau Hub, sans l'animation d'ouverture).
  - Modèle pur (testé) : `moveTo`, `slotAt`, `applyShownOrder` (`shared/hub-shortcuts.js`) ; un favori dont le module
    n'est pas proposé garde sa place quand on réordonne les autres.
- Persistance : le compte du viewer via le Core — `GET` / `POST /v1/ext/viewer/favorites` `{ items: [...] }`, identité
  du JWT seulement, 12 ids au plus, uniques, forme `module` ou `module.sous_module`, liste écrite en entier (idempotent).
  Table `ext_viewer_favorites`, migration `supabase/migrations/20261210130000_ext_viewer_favorites.sql` (Production,
  Core principal ; pas de jumeau Lab). Copie sur l'appareil (`localStorage`) : seule source quand le Core ne peut pas
  (identité non partagée, Lab servi par Studio, démo, Core plus ancien). Un compte qui n'a jamais choisi reprend la
  liste de l'appareil. Code : `shared/hub-favorites.js`, `modules/hub/favorites.css`, `apps/core-api/src/ext/viewer-favorites.ts`.
- Aperçu : favoris préremplis (Blackjack, Overlay Dragon, Soundboard, Tombola), modifiables en mémoire de la page
  (`preview/fixtures-hub.js`) ; écran « Hub › Personnaliser les favoris » (`previewOpen=favoris` : « Tous » puis
  l'entrée). Le test de fumée (`preview/smoke.mjs`) vérifie la barre (logos seuls sous les points) et un glisser
  dans l'éditeur, sans redessin.

## Reste à faire

- Déployer exige la migration (classe D pour l'étape de déploiement) : sans elle, la route répond une erreur et
  l'extension garde les favoris sur l'appareil.
- Glisser au doigt vérifié en headless (événements tactiles simulés) seulement : à essayer sur un vrai téléphone dans
  l'app Twitch (appui long, pas de menu contextuel, pas de défilement parasite).
- Le Lab servi par Studio (`lab-ebs.ts`) n'a pas la route : favoris sur l'appareil en Lab.
