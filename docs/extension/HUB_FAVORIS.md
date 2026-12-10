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
- Où : **barre du bas, moitié droite, après le bouton « Tous »** — aucune hauteur prise au carousel, la moitié gauche
  garde la bulle Tombola. Pastilles rondes aux couleurs du module ; le nom au survol (PC) ; ce qui ne tient pas passe
  derrière « +n ». **Téléphone en portrait** : une rangée de puces nommées au-dessus des points (la place y est), les
  pastilles s'effacent.
- Gestion : la liste « Tous » (grille) est conservée et devient le lieu des favoris — en haut « Favoris » (puces
  nommées, un toucher ouvre), « Modifier » : ‹ › pour déplacer, × pour retirer, ☆ par module et sous-module pour
  ajouter. Hors édition, la grille des modules suit (« Tous les modules »).
- Persistance : le compte du viewer via le Core — `GET` / `POST /v1/ext/viewer/favorites` `{ items: [...] }`, identité
  du JWT seulement, 12 ids au plus, uniques, forme `module` ou `module.sous_module`, liste écrite en entier (idempotent).
  Table `ext_viewer_favorites`, migration `supabase/migrations/20261210130000_ext_viewer_favorites.sql` (Production,
  Core principal ; pas de jumeau Lab). Copie sur l'appareil (`localStorage`) : seule source quand le Core ne peut pas
  (identité non partagée, Lab servi par Studio, démo, Core plus ancien). Un compte qui n'a jamais choisi reprend la
  liste de l'appareil. Code : `shared/hub-favorites.js`, `modules/hub/favorites.css`, `apps/core-api/src/ext/viewer-favorites.ts`.
- Aperçu : favoris préremplis (Blackjack, Overlay Dragon, Soundboard, Tombola), modifiables en mémoire de la page
  (`preview/fixtures-hub.js`) ; écran « Hub › Favoris (liste « Tous ») ».

## Reste à faire

- Déployer exige la migration (classe D pour l'étape de déploiement) : sans elle, la route répond une erreur et
  l'extension garde les favoris sur l'appareil.
- Glisser-déposer pour réordonner (aujourd'hui ‹ ›) si Antoni le demande.
- Le Lab servi par Studio (`lab-ebs.ts`) n'a pas la route : favoris sur l'appareil en Lab.
