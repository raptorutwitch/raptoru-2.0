# Dragon Overlay : le dragon fantôme autour de la webcam

**État au 28/11/2026 : module développé et testé en local, raccords d'animation livrés, Dragon Visual Lab (phase
d'expérimentation artistique, § 7) prêt à ouvrir ; rien publié.** Module de Studio uniquement : ni Core, ni Twitch,
ni extension, ni migration. Antoni fait la direction artistique et les assets ; le module les lit sans modification de
code. Visible dans Studio après la prochaine release de Studio (sur demande d'Antoni). Aucune récompense Twitch n'est
créée ni branchée. **La DA n'est pas choisie** : les traitements retenus par Antoni dans le Lab seront intégrés ensuite.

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

Constats sur les exports du 28/11 (lus sans rien modifier) :

- Premier export (03:25) : le trait gris de construction était présent dans les trois calques ; il a disparu des
  calques du dossier After Effects (`Documents\Projet After\Raptor\Overlay 2026\Dragon Bellaphone`).
- Calques d'After Effects : trait `*-dragon_####` (noir), aplats `couleur-*_####` (#7DEDE3), 48 frames ; le trait est
  recoloré #57A3A8 et l'**œil blanc #F4F4F4 n'existe que dans le rendu AE** (aucun calque). Pour le module : exporter
  l'œil comme calque à part (`tete-fixe_####`, jamais recoloré) ; le Lab le reprend du rendu AE en attendant.
- `couleur-tete` contient aussi l'aplat de la queue (identique à `couleur-Queue`) : le Lab l'en retire ; à corriger à
  l'export pour le module (chaque calque ne contient que sa partie).
- **After Effects lit les PNG à 30 i/s** (réglage par défaut des séquences d'images) dans une composition à 24 i/s : la
  boucle de 48 frames dure 1,6 s dans la référence (`reference cam.mov`, 38 frames), 2 s à 24 i/s. Le Lab propose les
  deux cadences (30 par défaut, celle de la référence) ; la cadence du module se règle par animation.
- Tête et corps bouclent sur 24 frames (deux fois par Idle), la queue sur 48.
- Les rendus AE sont des PNG entrelacés (Adam7) : lisibles, mais le module ne les recadre pas (mémoire plus grande).
- Rectangle de la webcam dans la référence : **x 456, y 321, 1022 × 575** (16:9).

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
    animation démarre au plus tôt 150 ms après la demande (le temps que les deux sources la reçoivent), sur son
    **raccord** (§ 8). Aucune animation n'en coupe une autre : la priorité ordonne la file ; « Finir proprement » vide
    la file sans couper, seul « Couper » interrompt. Les effets temporaires surchargent l'apparence jusqu'à expiration ; deux effets de la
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
défaut », « Enregistrer comme défaut », réglages d'usine. Animations : un bouton par animation, « Finir proprement »,
« Couper », « Arrêter les effets », état (en cours, « attend son raccord : frame N », file, effets et temps restant).
Réglages : URL des deux sources (copier, état de connexion), dossier d'assets, recharger, cadence et raccords par
animation, choix de l'Idle, avertissements.

## 4. Déclencheurs (préparés, rien de branché)

Un déclencheur = animation **ou** effet temporaire (couleur du viewer « rouge » / « #ff0000 », couleur fixe,
arc-en-ciel, glow, opacité) avec durée, cooldown, priorité (0–10), actif/inactif et **sources prévues** (points de
chaîne, extension). Studio peut toujours les tester (sans cooldown). Deux exemples inactifs à la première installation.

Brancher une source plus tard = appeler `DragonRuntime.fireTrigger(id, 'channel_points' | 'extension', { color })`
depuis le relais concerné (ex. l'exécuteur des points de chaîne de Studio). Refus prévus : `disabled`,
`unknown_trigger`, `origin_not_allowed` (source non cochée), `trigger_disabled`, `cooldown` (+ `retryInS`),
`queue_full`, `invalid_color`. Créer une récompense Twitch ou ouvrir à l'extension : GO d'Antoni.

## 5. Tests et mesures (module)

- `apps/studio/server/test/dragon.test.ts` (13 tests) : boîte visible et noms de fichiers, manifeste (images
  partagées, canevas refusé, nom invalide, version stable), frise (délai, file, priorité, alignement sur l'Idle animé,
  interruption), **raccords** (l'exemple d'Antoni : frame 17 → attente de la frame 1, reprise sur 10, enchaînement,
  fin propre), effets (familles, attente, expiration), déclencheurs (cooldown, sources, couleur du viewer), API (jeton,
  en-tête, persistance après redémarrage, flux SSE initial puis changements), modèle de la page.
- `apps/studio/server/test/dragon-lab.test.ts` (6 tests) : transparence d'un seul objet exacte (§ 7.3), défauts de la
  version naïve, distances, flous, partage du halo.
- Raccords vérifiés dans le vrai écran Studio (navigateur sans écran) : réglés depuis Réglages, « attend son raccord :
  frame 1 de l'Idle, départ dans 2,1 s », frames de la page OBS Idle 0 → animation 0 … → Idle 10, « Finir proprement ».
- Vérifié dans Chromium sans écran (28/11) avec le premier export d'Antoni (147 PNG → 38 images distinctes) :
  superposition corps/webcam/tête-queue, sources avant et arrière synchronisées, couleur, glow, arc-en-ciel,
  désactivation, écran Studio (lecture, couleur, glow, test de déclencheur, ajout/suppression, rétablir).
  - Aucune frame vide pendant Idle → animation → Idle (90 frames observées).
  - Idle fixe : 0 ms de fil principal sur 10 s. Idle animé à 24 i/s : ≈ 1,8 % d'un cœur (rendu logiciel sans GPU,
    donc majoré), tas JS 0,9 Mo.
- **Non vérifié ici** : le vrai OBS (coût GPU par source dans « Statistiques », synchronisation à l'écran, hôte
  `localhost`) — à faire par Antoni après la release de Studio.

## 6. Reste à faire

- Antoni ouvre le Dragon Visual Lab (§ 7) et choisit les traitements ; on les intègre ensuite au module (§ 7.5).
- Essai dans le vrai OBS par Antoni (après une release de Studio demandée par lui), puis ses vrais assets (œil en
  calque `tete-fixe`, chaque aplat seul dans son calque).
- Brancher les points de chaîne et l'extension (sur GO d'Antoni : récompenses, règles, prix).

## 7. Dragon Visual Lab (expérimentation artistique, temporaire)

**Ouvrir** : double-clic sur `Documents\Raptoru 2.0 - Worktrees\Dragon Visual Lab.cmd` (le navigateur s'ouvre sur
`http://127.0.0.1:47830/` ; fermer la fenêtre noire arrête le Lab). Code : worktree `agent`, branche
`feat/dragon-overlay`, `apps/studio/server/dragon-lab/` (page, rendu, variantes) et
`apps/studio/server/scripts/dragon-lab.mjs` (petit serveur local). Les PNG d'Antoni sont lus **en lecture seule** et
servis par identifiant de contenu ; rien de son art n'est versionné. Presets : `_recherches\dragon-lab\presets.json`.

### 7.1 Ce qu'il montre

- **Variantes** : 16 propositions, la **référence After Effects** (son rendu, non recolorable) et **V00 Original** (ses
  calques sans traitement), toutes sur la même frame. Clic : agrandir à côté de l'original (ou de l'AE, ou d'une
  autre), doser chaque effet au curseur, enregistrer un preset (il rejoint la grille).
- Transport commun : lecture/pause (Espace), image par image (← →), curseur, 30 i/s (référence AE) ou 24 i/s.
- Couleurs : original, bleu spectral, violet, rouge, vert, cyan, rose, blanc, or, **très clair, très sombre, très
  saturé** (les cas qui révèlent les défauts), couleur libre, arc-en-ciel ; **œil à part** (garde sa couleur).
- Fonds : sombre, clair, damier, « jeu » chargé, rayures ; webcam fictive au rectangle exact ; scène entière.
- **Sélection** (07/12 soir, onglet ouvert par défaut ; DA resserrée par Antoni sur H3 et son preset « Hybride (ma
  proposition) ») : les deux références puis **S1** H3 nettoyé, **S2** H3 + texture intérieure, **S3** hybride + texture
  fantôme (son preset sans line boil), **S4** équilibrée (recommandée). Toutes : trait blanc lumineux (« Trait blanc
  lumineux »), halo fixe sans volutes, allégé sur la webcam (« Halo sur la webcam »).
- **V7 × V8** (07/12, DA resserrée par Antoni sur V07 et V08) : V07, V08 et six hybrides — H1 proche de V7, H2 proche
  de V8, H3 entre-deux lumineux, H4 entre-deux fantôme (le plus fantomatique), H5 entre-deux matière (le plus texturé),
  H6 hybride équilibrée (ma proposition). Le détail montre l'hybride entre V7 et V8 ; six réglages « Entre-deux »
  (halo, lumière interne, grain / texture, trait organique, opacité fantomatique, ombres) bougent chacun quelques doses
  détaillées. Nouveau : « Grain fin (stable) », grain d'environ 1,3 px fixe à l'écran, distinct du grain pigmentaire.
- **Transparence** : naïve contre corrigée à 100, 75, 50, 25 % sur rayures (§ 7.3).
- **Cadre webcam** : 6 variantes (halo statique, néon fin, pulsation lente, flux lumineux à extrémités progressives,
  lumière locale, spectral organique) ; épaisseur, rayon, opacité, glow, diffusion, vitesse, pulsation, longueur du
  flux, organique, couleur propre ou celle du dragon. Il passe derrière la tête et la queue, devant la webcam.

### 7.2 Comment c'est fait (rien n'est figé dans une couleur)

- Chargement : chaque PNG distinct est décodé **une fois**, recadré sur le dragon, réduit à des masques : trait (alpha
  × noirceur : un guide gris clair n'est pas pris), aplat (alpha × couleur : un trait gris dans un calque couleur
  n'est pas pris), œil (blanc du rendu AE du même dessin de tête, élargi d'un pixel sous le trait). 38 dessins
  distincts, 159 Mo de textures, environ 4 s.
- Cartes **précalculées une fois par dessin** (`prep.js`, testé) : silhouette du dragon **entier** (tête, queue et
  corps) en distance signée, silhouette floutée (aplats d'ombre et de lumière), part de chaque pixel de halo dessinée par chaque source
  (source avant ou arrière), trait flouté (lueur du trait).
- Rendu WebGL2 (`gl.js`), un seul contexte, chaque panneau en 4 passes comme OBS : fond, source ARRIÈRE, webcam,
  source AVANT (cadre puis dragon). Couleurs dérivées de la couleur de base à chaque image : ombre (plus froide),
  lumière (plus chaude), trait (environ base × 0,69 comme son #57A3A8 ; plus clair si la base est très sombre), halo.
- Effets de bord (bords denses, bord éclairé, pigment aux bords, lumière interne) sur la silhouette du **dragon
  entier** : le bord intérieur de la tête contre le corps n'est jamais dessiné comme un bord. Grain et papier fixes à
  l'écran (aucun scintillement) ; volutes et écoulement lents et continus ; line boil changé seulement quand le dessin
  change.

- **Menton (07/12 soir)** : au-dessus de la webcam, seuls la tête et la queue sont visibles ; leur halo et leurs effets
  de bord (lumière interne, bord éclairé, densité, ombres) suivent désormais leur propre contour. Avant, ils suivaient
  la silhouette du dragon entier, corps caché derrière la webcam compris : à chaque dessin de ce corps invisible, la
  lumière sous le menton s'éteignait ou revenait. Prouvé : même dessin de tête et corps caché différent donnent une zone
  du menton identique au pixel près (Edge, carte graphique) ; formule testée (`halos`, `test/dragon-lab.test.ts`).
- Le halo est partagé entre les deux sources par une part **progressive** (avant + arrière = 1) : au-dessus de la
  webcam, il s'efface en fondu là où il passe de la tête au corps (avant le 07/12 : un passage net laissait une ligne
  en escalier à droite de la mâchoire, dans toutes les variantes).
- En pause, le Lab ne redessine plus rien tant que rien ne change. Il signale un WebGL dessiné par le processeur : le
  07/12, Brave rendait le WebGL avec WARP (logiciel, CPU à 85 %) alors qu'Edge et Chrome utilisent la RTX 3070 :
  ouvrir le Lab dans Edge ou Chrome, ou activer l'accélération graphique de Brave.

### 7.3 Transparence d'un seul objet (le problème des chevauchements)

Le dragon est d'abord aplati **opaque** (comme AE à 100 %), puis rendu transparent **une fois** par une carte
d'opacité τ (opacité globale × opacité de la matière visible : aplat, trait, œil). La webcam réelle restant entre les
deux sources, la source ARRIÈRE porte, à chaque pixel, `k = τ_arrière · (1 − S_avant) / (1 − τ_avant · S_avant)` du
corps (S_avant : couverture de la tête et de la queue à cette frame, même horloge). OBS « avant sur (arrière sur
fond) » donne alors exactement « dragon aplati à τ sur le fond » : sous la tête k = 0 à toute opacité (le trait du
corps qui passe sous l'œil reste caché, pas de double opacité), et sur le bord anti-aliasé de la tête à 100 % k = 1
(pas de liseré). Prouvé par `test/dragon-lab.test.ts` (2 000 pixels aléatoires, 4 opacités, bords compris) et visible
dans l'onglet Transparence. Première version fausse corrigée le 28/11 : découper le corps par `(1 − S)` puis poser la
tête par-dessus appliquait `(1 − S)` deux fois sur les bords (liseré à 75 %).

### 7.4 Coût (pour OBS)

| Classe                                       | Traitements                                                                                                                                                           |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Précalculé (une fois par dessin) + 1 lecture | silhouettes, distances, halo et son partage avant/arrière, aplats d'ombre et de lumière, lumière interne, bords, lueur du trait, œil, couverture pour la transparence |
| Temps réel léger                             | couleurs dérivées, opacité corrigée, grain et papier (à figer en texture 512² pour OBS), trait crayonné, épaisseur irrégulière                                        |
| Temps réel coûteux                           | volutes animées, écoulement, dissipation, line boil, cadre organique                                                                                                  |
| Labo seulement                               | les 17 panneaux, la référence AE                                                                                                                                      |

### 7.5 Intégration après le choix d'Antoni

Porter le shader retenu dans les pages OBS (WebGL, une passe par source), précalculer les cartes dans Studio au
chargement des assets (même code que `prep.js`), donner à la source ARRIÈRE la couverture de l'AVANT (même frame),
ajouter le cadre à la source AVANT. Un traitement non retenu ne part pas en OBS.

## 8. Raccords d'animation

- Par animation (Studio › Dragon › Réglages › Assets, « raccords ») : **frames d'entrée** (n° de fichier de l'Idle,
  `_0000` = 0, plusieurs possibles : « 0, 12, 24 ») et **frame de reprise**. Par défaut : entrée 0, reprise 0.
- Demandée pendant l'Idle, une animation **attend la prochaine frame d'entrée** et la remplace (sa 1ʳᵉ frame = la pose
  de cette frame) ; avant et arrière démarrent ensemble (même frise). Studio affiche « … attend son raccord : frame N
  de l'Idle, départ dans X s ».
- Après sa dernière frame, l'Idle **reprend sur la frame de reprise** (pas au début). Exemple d'Antoni : Idle de 48
  frames à 24 i/s, demande à la frame 17, entrée 1 : départ à la prochaine frame 1 ; reprise 10 : l'Idle repart sur 10.
- File : l'animation suivante attend son raccord à partir de la reprise de la précédente (enchaînement immédiat si la
  reprise est une de ses entrées). Priorités inchangées.
- « Finir proprement » : l'animation en cours se termine et rend la main sur sa frame de reprise, la file est vidée.
  « Couper » : retour immédiat à la frame 0 de l'Idle (saut visible).
- Aucune interpolation entre dessins : seuls les dessins d'Antoni sont montrés.
