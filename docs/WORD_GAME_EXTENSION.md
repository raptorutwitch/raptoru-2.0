# Jeu des mots dans l'extension

Vue « Jeu des mots » de l'extension (shell v2, PC et mobile). Première version : PR #168 (10/12). Passe ergonomique et
temps réel : branche `feat/rebrand2-wordgame` (10/12), **non validée par Antoni**. Le jeu lui-même (tirage, gains,
séries, annonces) est décrit dans [WORD_GAME_PARITY.md](WORD_GAME_PARITY.md) ; ce document ne couvre que ce que voit
un viewer et comment la vue suit le jeu.

## 1. Ce que montre la vue

- **Panneau d'info** compact en tête : « Remets les lettres dans l'ordre et écris le mot dans le chat », pastille
  d'état (En direct, Dernière manche, Hors live, Coupé, Indisponible).
- **Tableau du live** : le viewer en tête (le plus de mots trouvés, puis le plus de Jetons gagnés, combo et casse-série
  compris), la série en cours (détenteur ×N), le record de série du live (le premier à l'atteindre).
- **Une carte par mot à trouver**, dans l'ordre où le chat l'a reçu (#1 = le plus ancien) : les lettres mélangées en
  tuiles, la mention « Doré ×4 », l'âge du mot (🕑), les Jetons gagnés **si le mot est trouvé maintenant** (🪙), et
  un compte à rebours selon la phase du gain :
  - ⚡ « Rapide ×3 » : temps restant pour le bonus de rapidité (âge < 30 s) ;
  - ⏳ « Bonus âge dans » : temps avant que le bonus d'ancienneté commence à ajouter des Jetons ;
  - 📈 « Bonus âge · max » : le bonus grandit ; temps avant son plafond (×2 à 1 800 s) ;
  - ✨ « Bonus âge max ×2 » : plafond atteint.
- **Un mot trouvé** quitte la liste dès la relecture (moins d'une seconde avec le temps réel) ; une bannière « ✅ MOT
  trouvé par X +N » recouvre le panneau d'info 4,5 s.
- **« Historique »** (bouton à droite de « À trouver ») : fenêtre compacte, les 60 derniers mots trouvés du live, le
  plus récent en haut : le mot, le viewer, l'heure, les Jetons du mot et ses bonus (⚡ Rapide ×3, 🪙 Doré ×4,
  ✨ Ancienneté, 🔗 Combo +N, 💥 Breaker +N ; combo et breaker appartiennent au message, portés par son premier mot).
- Hors live ou sans mot : le texte du jeu « Aucun mot en cours ! ».

## 2. Montants et délais : calculés par le Core

La vue n'applique aucune règle de gain. La projection `apps/core-api/src/word-game/viewer-state.ts`
(`GET /modules/v3/word_game/state`) envoie pour chaque mot à trouver :

| Champ        | Sens                                                                                          |
| ------------ | --------------------------------------------------------------------------------------------- |
| `points`     | Jetons si trouvé à `server_now` (rapidité et doré compris ; combo et breaker à part)          |
| `steps`      | `[âge en s, Jetons]` à chaque changement du gain, de 0 s au plafond (1 800 s)                 |
| `fast_until` | fin du bonus de rapidité (création + 30 s, strictement avant)                                 |
| `bonus_at`   | premier instant où le bonus d'ancienneté ajoute des Jetons (dépend de l'arrondi, donc du mot) |
| `max_at`     | plafond du bonus d'ancienneté (création + 1 800 s)                                            |

- `steps` est calculé par `rewardSteps` (`rules.ts`) avec la fonction du jeu `wordReward`, **sur le mélange** : le
  gain ne dépend que du nombre de lettres et le mélange a exactement les lettres du mot. La requête ne lit donc
  jamais la réponse d'un mot actif.
- La vue affiche l'entrée de `steps` correspondant à l'âge du mot (secondes entières, comme `ageSeconds` du Core) et
  les comptes à rebours à partir des dates du serveur, corrigés de l'écart d'horloge (`server_now`). Elle se
  rafraîchit chaque seconde **sans requête** (`everySecond`).
- Tests : `apps/core-api/test/word-game-viewer-state.test.ts` compare les montants affichés au crédit réel du service
  (`WordGameService.chat`) pour des âges de 0 à 2 500 s, doré ou non, et vérifie les bornes des délais.
- Limite connue : le gain réel dépend de l'instant où le Core traite le message du chat (délai Twitch et bot), pas de
  l'instant où le viewer l'envoie. À la frontière d'une phase, l'écart vaut au plus ce délai.

## 3. Temps réel

Choix : **long-poll HTTP du Core**, sans nouvelle variable de Production.

- `GET /modules/v3/<module>/changes?after=<version>&wait_ms=<ms>` (porte commune `moduleFacade`, `@raptoru/schemas`,
  donc la façade de Production et l'EBS du Lab) → `{ version }`. Le Core répond dès que la version diffère de
  `after`, sinon au bout de `wait_ms` (plafonné à 25 s, comme le flux du Casino). Hook `changes` du kit de modules.
- La version est opaque (empreinte de : live, interrupteur, « Arrêter », nombre de mots et de mots actifs du live). Elle
  dit que quelque chose a changé, jamais quoi : aucune réponse ne peut y passer.
- Réveil : `WordGameService.onChange`, appelé après chaque mot trouvé (validé en base), nouveau mot (cycle) et action
  Studio. Revérification de la version toutes les 10 s pour ce qui vient d'ailleurs (ouverture ou fin du live).
- Extension (`modules/word-game/view.js`) : une lecture initiale, puis la boucle long-poll ; nouvelle version → une
  relecture de `/state`. Relecture de sécurité toutes les 60 s, resynchronisation après une erreur réseau (attente
  croissante jusqu'à 30 s) et au retour de la page visible ; boucle en pause quand la page est masquée.
- Core plus ancien (route absente, 404) : la vue reprend l'ancienne relecture toutes les 4 s en live.
- Coût : une requête en attente par viewer qui a la vue ouverte, au lieu d'une relecture complète toutes les 4 s.

Options écartées :

- **PubSub d'extension Twitch** (`twitch.listen('broadcast')`, déjà écouté par `app/main.js`) : le Core n'en envoie
  jamais. Il faudrait l'identifiant client de l'extension et l'identifiant du propriétaire en variables de Production
  (le secret existe déjà : `TWITCH_EXTENSION_SECRET`), un appel à l'API Twitch `helix/extensions/pubsub` signé, et la
  limite Twitch de 100 messages par minute et par chaîne. Inutile tant que le long-poll suffit.
- SSE et long-poll Studio (sons instantanés, Dock) : réservés à Studio (jeton Studio), pas à l'extension hébergée.

## 4. Aperçu local

`preview/fixtures-wordgame.js` : un live simulé avec les règles du Core (`rules.ts`, empaqueté pour le navigateur) :
quatre mots dans les quatre phases (dont un doré), un historique avec tous les bonus, tableau du live. « DRAGON » est
trouvé par Kiwi environ 6 s après l'ouverture, **par le même chemin temps réel** (la version change, la vue relit),
puis un nouveau mot tombe vers 14 s. `?previewWordGame=empty` : plus aucun mot à trouver ; `=off` : hors live.

## 5. Reste à faire

- Record de série tous lives confondus (« record absolu ») : voir `docs/ROADMAP.md` § 3.3 A.
