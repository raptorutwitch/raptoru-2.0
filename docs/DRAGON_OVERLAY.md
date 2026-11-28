# Dragon Overlay : le dragon fantôme autour de la webcam

**État au 28/11/2026 : développé et testé en local (Lab, navigateur sans écran), non publié.** Module de Studio
uniquement : ni Core, ni Twitch, ni extension, ni migration. Antoni fait la direction artistique et les assets ; le
module les lit sans modification de code. Visible dans Studio après la prochaine release de Studio (sur demande
d'Antoni). Aucune récompense Twitch n'est créée ni branchée.

## 1. Spécifications d'export (pour Antoni)

| Point              | Spec                                                                                                                                                                                            |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Format             | **Séquences PNG RGBA 8 bits** (Idle : 1 PNG par calque). Pas de WebM/MOV : alpha VP9 décodé par le CPU, synchronisation imprécise entre deux sources, flash au changement de vidéo.             |
| Résolution         | **1920 × 1080, même canevas et même position de webcam pour tous les calques et toutes les animations.** Ne pas recadrer : Studio retire le vide et fusionne les frames identiques.             |
| Cadence            | **24 i/s** ; exporter toutes les frames, même tenues (gratuites). Une cadence par animation (réglable dans Studio, 1–60).                                                                       |
| Calques            | `tete` (devant la webcam), `corps` (derrière), `queue` (devant). Optionnels : `tete-fixe`, `corps-fixe`, `queue-fixe` = détails jamais recolorés (yeux…), dessinés au-dessus de leur source.    |
| Nommage            | Le fichier commence par `tete`, `corps` ou `queue` et finit par `_<numéro>.png` (`tete_0000.png`, `tete-dragon_0000.png`, `tête-fixe_0001.png`). Accents et majuscules acceptés.                |
| Dossier            | Un sous-dossier par animation, dans le dossier choisi dans Studio (Antoni : `Documents\Twitch\Overlay\Dragon Bellaphone`). `idle\` = l'Idle. Le nom du dossier = le nom dans Studio.            |
| Couleurs           | **Niveaux de gris** : blanc = 100 % de la couleur choisie, gris = plus sombre, noir = reste noir. L'alpha fait la transparence. **Pas de glow peint** (Studio le génère).                       |
| Première, dernière | Animation ponctuelle : 1ʳᵉ et dernière frame = la pose de l'Idle, sur les 3 calques. Idle animé : boucle sans répéter la 1ʳᵉ frame. Même nombre de frames pour les 3 calques ; ≤ 6 s conseillé. |

Après un export : Studio › Dragon › Réglages › « Recharger les assets ». Un calque absent d'une animation garde la
frame 0 de l'Idle ; un calque plus court garde sa dernière image (avertissement affiché). Un PNG d'une autre taille que
celui de l'Idle fait ignorer l'animation (avertissement).

Constat sur le premier export du 28/11 : le trait gris de construction est présent dans les trois calques (il serait
dessiné trois fois et recoloré) ; à masquer avant export.

## 2. Architecture

- **Deux sources Navigateur OBS** servies par Studio, 1920 × 1080 en 0,0 : `…/dragon/player.html?layer=back` (corps)
  **sous** la webcam, `?layer=front` (queue puis tête) **au-dessus**. Conseil OBS : une scène imbriquée « Webcam
  Dragon » (avant, webcam, arrière) placée dans les scènes ; « Arrêter la source quand elle n'est pas visible »
  décoché (sinon rechargement à chaque apparition).
- **Hôte `localhost:<port>`** (et non `127.0.0.1`) : le navigateur d'OBS limite à 6 connexions par hôte et les flux
  des autres overlays les occupent déjà sur `127.0.0.1` (incident du 22/11). L'hôte distinct donne au dragon sa propre
  réserve : il n'affame pas les autres overlays et n'attend pas derrière eux. Les deux hôtes sont acceptés.
- **Studio décide, les pages dessinent** (`apps/studio/server/src/dragon/`) :
  - `assets.ts` lit le dossier : chaque image distincte (par contenu) est copiée une fois dans
    `runtimeDir/dragon/cache` et sa boîte visible mesurée (décodeur PNG minimal, sans dépendance). Le manifeste liste
    les animations, et par calque l'image de chaque frame. L'Idle est lu en premier : son canevas est la référence.
  - `director.ts` tient une **frise datée** (horloge du PC) : l'animation qui joue, la file, l'époque de l'Idle. Une
    animation démarre 150 ms après la demande (le temps que les deux sources la reçoivent), à la fin de la précédente,
    ou au début de la boucle si l'Idle est animé. Aucune animation n'en coupe une autre : la priorité ordonne la file ;
    seul « Interrompre » coupe. Les effets temporaires surchargent l'apparence jusqu'à expiration ; deux effets de la
    même famille (couleur/teinte/arc-en-ciel, glow, luminosité, opacité) ne se mélangent pas, le suivant attend.
    Cooldown par déclencheur. Un seul minuteur, réarmé sur la prochaine fin.
  - `runtime.ts` : réglages (`runtimeDir/dragon/settings.json`, écriture atomique, champ abîmé = valeur par défaut),
    jeton des sources (`source-token`), API de l'écran (`/api/dragon/*`, même hôte + en-tête Studio), pages OBS
    (`/dragon/*`, jeton), flux SSE : à chaque connexion la page reçoit **tout l'état** (resynchronisation après un
    rechargement OBS ou un redémarrage de Studio ; le navigateur se reconnecte seul).
- **Page OBS** (`apps/studio/server/dragon-player/`) : précharge toutes les images de sa source (seule la boîte visible
  reste en mémoire, `createImageBitmap` recadré), puis bascule d'un coup (jamais de frame manquante). Chaque page
  calcule sa frame depuis la frise et l'horloge : les deux sources affichent la même frame. L'Idle et les animations
  sont dessinés dans le même canvas : passer de l'un à l'autre n'est que la frame suivante. Ne redessine que si les
  images changent (frames tenues ignorées). Boucle d'animation seulement pendant une animation, un Idle animé ou une
  transition ; sinon rien ne tourne. `model.js` (pur, testé) : frame à un instant, matrice de couleur, glow.
- **Couleur** : une matrice `feColorMatrix` (teinte × rotation de teinte × saturation × luminosité, formules CSS) sur
  le canvas des calques recolorés, puis le glow (`drop-shadow` × 2, couleur propre ou celle du dragon). Arc-en-ciel =
  animation CSS `hue-rotate` (une teinte grise devient vive pour pouvoir tourner). Opacité sur la source entière.
  Transitions : interpolation de tous les paramètres sur la durée réglée. La webcam n'est jamais touchée (autre source).

## 3. Écran Studio (Modules › Effets & mise en scène › Dragon)

Aperçu = la vraie page OBS (`?layer=preview` : arrière, webcam fictive, avant ; la webcam fictive se place dans
Réglages › Aperçu). Interrupteur Actif/Désactivé (fondu, puis plus rien dessiné). Apparence : couleur, teinte,
saturation, luminosité, opacité, glow et sa couleur, arc-en-ciel et sa vitesse, durée de transition, « Rétablir le
défaut », « Enregistrer comme défaut », réglages d'usine. Animations : un bouton par animation, « Interrompre »,
« Arrêter les effets », état (en cours, file, effets et temps restant). Réglages : URL des deux sources (copier, état de
connexion), dossier d'assets, recharger, cadence par animation, choix de l'Idle, avertissements.

## 4. Déclencheurs (préparés, rien de branché)

Un déclencheur = animation **ou** effet temporaire (couleur du viewer « rouge » / « #ff0000 », couleur fixe,
arc-en-ciel, glow, opacité) avec durée, cooldown, priorité (0–10), actif/inactif et **sources prévues** (points de
chaîne, extension). Studio peut toujours les tester (sans cooldown). Deux exemples inactifs à la première installation.

Brancher une source plus tard = appeler `DragonRuntime.fireTrigger(id, 'channel_points' | 'extension', { color })`
depuis le relais concerné (ex. l'exécuteur des points de chaîne de Studio). Refus prévus : `disabled`,
`unknown_trigger`, `origin_not_allowed` (source non cochée), `trigger_disabled`, `cooldown` (+ `retryInS`),
`queue_full`, `invalid_color`. Créer une récompense Twitch ou ouvrir à l'extension : GO d'Antoni.

## 5. Tests et mesures

- `apps/studio/server/test/dragon.test.ts` (12 tests) : boîte visible et noms de fichiers, manifeste (images
  partagées, canevas refusé, nom invalide, version stable), frise (délai, file, priorité, alignement sur l'Idle animé,
  interruption), effets (familles, attente, expiration), déclencheurs (cooldown, sources, couleur du viewer), API
  (jeton, en-tête, persistance après redémarrage, flux SSE initial puis changements), modèle de la page.
- Vérifié dans Chromium sans écran (28/11) avec le premier export d'Antoni (147 PNG → 38 images distinctes) :
  superposition corps/webcam/tête-queue, sources avant et arrière synchronisées, couleur, glow, arc-en-ciel,
  désactivation, écran Studio (lecture, couleur, glow, test de déclencheur, ajout/suppression, rétablir).
  - Aucune frame vide pendant Idle → animation → Idle (90 frames observées).
  - Idle fixe : 0 ms de fil principal sur 10 s. Idle animé à 24 i/s : ≈ 1,8 % d'un cœur (rendu logiciel sans GPU,
    donc majoré), tas JS 0,9 Mo.
- **Non vérifié ici** : le vrai OBS (coût GPU par source dans « Statistiques », synchronisation à l'écran, hôte
  `localhost`) — à faire par Antoni après la release de Studio.

## 6. Reste à faire

- Essai dans le vrai OBS par Antoni (après une release de Studio demandée par lui), puis ses vrais assets.
- Brancher les points de chaîne et l'extension (sur GO d'Antoni : récompenses, règles, prix).
