# Dragon Overlay : le dragon fantôme autour de la webcam

**État au 08/12/2026 : rendu final porté dans le module Studio et dans les deux sources OBS (§ 10) ; rotation sur les
alertes Twitch choisies, sur le bouton et au hasard ; testé en local (automatique + rendu réel de ses assets dans Edge
sans écran) ; pas encore vu dans le vrai OBS.** Module de Studio uniquement : ni Core, ni migration, ni récompense
Twitch. Antoni fait la direction artistique et les assets ; le module les lit sans modification de code. La
personnalisation par les viewers (point de chaîne, extension) viendra après la mise en service dans OBS.

## 1. Spécifications d'export (pour Antoni)

| Point              | Spec                                                                                                                                                                                            |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Format             | **Séquences PNG RGBA 8 bits** (Idle : 1 PNG par calque). Pas de WebM/MOV : alpha VP9 décodé par le CPU, synchronisation imprécise entre deux sources, flash au changement de vidéo.             |
| Résolution         | **1920 × 1080, même canevas et même position de webcam pour tous les calques et toutes les animations.** Ne pas recadrer : Studio retire le vide et fusionne les frames identiques.             |
| Cadence            | **24 i/s** ; exporter toutes les frames, même tenues (gratuites). Une cadence par animation (réglable dans Studio, 1–60).                                                                       |
| Calques            | `tete` (devant la webcam), `corps` (derrière), `queue` (devant). Optionnels : `tete-fixe`, `corps-fixe`, `queue-fixe` = détails jamais recolorés (yeux…), dessinés au-dessus de leur source.    |
| Nommage            | Le fichier commence par `tete`, `corps` ou `queue` et finit par `_<numéro>.png` (`tete_0000.png`, `tete-dragon_0000.png`, `tête-fixe_0001.png`). Accents et majuscules acceptés.                |
| Dossier            | Un sous-dossier par animation, dans le dossier choisi dans Studio. `idle\` = l'Idle. Le nom du dossier = le nom dans Studio.                                                                    |
| Couleurs           | **Niveaux de gris** : blanc = 100 % de la couleur choisie, gris = plus sombre, noir = reste noir. L'alpha fait la transparence. **Pas de glow peint** (Studio le génère).                       |
| Première, dernière | Animation ponctuelle : 1ʳᵉ et dernière frame = la pose de l'Idle, sur les 3 calques. Idle animé : boucle sans répéter la 1ʳᵉ frame. Même nombre de frames pour les 3 calques ; ≤ 6 s conseillé. |

Après un export : Studio › Dragon › Réglages › « Recharger les assets » (dans le Dragon Visual Lab : bouton
« ⟳ Recharger les assets » de la barre du haut, § 7.1). Un calque absent d'une animation garde la
frame 0 de l'Idle ; un calque plus court garde sa dernière image (avertissement affiché). Un PNG d'une autre taille que
celui de l'Idle fait ignorer l'animation (avertissement).

Constats sur les exports du 28/11 (lus sans rien modifier) :

- Premier export (03:25) : le trait gris de construction était présent dans les trois calques ; il a disparu des
  calques de son dossier After Effects.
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

### 1.1 Animation séparée par profondeur (rotation, 08/12)

Une animation où une même partie passe tantôt devant, tantôt derrière la webcam est découpée **par profondeur**, pas
par partie : quatre séquences (même canevas 1920 × 1080, même numérotation, même nombre de frames) :

| Séquence                                                                              | Source OBS                     |
| ------------------------------------------------------------------------------------- | ------------------------------ |
| `line-avant-<nom>_####`, `couleur-avant-<nom>_####`                                   | AVANT (au-dessus de la webcam) |
| `line-arriere-<nom>_####`, `couleur-arriere-<nom>_####`                               | ARRIÈRE (sous la webcam)       |
| optionnel `oeil-avant-<nom>_####`, `oeil-arriere-<nom>_####` (blanc, jamais recoloré) | celle de la tête               |
| ou un seul calque d'yeux sans profondeur : `couleur-yeux_####` (ou `yeux-<nom>`)      | celle du trait qui l'entoure   |

**Yeux (08/12)** : un calque d'yeux sans profondeur dans le nom (`couleur-yeux`) appartient à l'animation qu'il nomme,
sinon à celle qui a le même nombre de frames (`couleur-yeux` 62 frames → la rotation), sinon à l'Idle
(`couleur-yeux-idle` force l'Idle). À chaque frame, les yeux vont du côté du **trait qui les entoure** (le contour de
la tête), sinon de l'aplat sous eux ; devant en cas d'égalité (`prep.js` `eyeSide`, testé). Superposition dans chaque
profondeur, du premier plan vers l'arrière : **trait, yeux, aplat**. Couleur : **celle du PNG** (moyenne de ses pixels,
blanc pour Antoni), jamais recolorée ; la lueur de l'œil (curseur) l'entoure sans la changer. Avec un calque d'yeux
dédié, plus rien n'est tiré des composites After Effects ; l'Idle, qui n'en a pas encore, garde l'œil du rendu AE
(« Contrôle des exports » le dit). Export du 08/12 09:30 : yeux devant la webcam aux frames 0–13, 29–35, 42–61,
derrière aux frames 21–28, aucun œil dessiné aux frames 14–20 et 36–41 (tête cachée).

Accents et majuscules acceptés (`Line-avant-Rotation`, `line-arrière-Rotation`). Règles : le trait et l'aplat d'un
même morceau sont dans la **même profondeur** (sur la webcam, un trait devant dont l'aplat est derrière se voit comme un
contour vide) ; la 1ʳᵉ et la dernière frame sont la pose d'une frame de l'Idle (raccords, § 8). Hors du rectangle de
la webcam, avant ou arrière donnent le même rendu (un seul objet, § 7.3).

Constats sur l'export de la rotation du 08/12 (lu sans rien modifier, dossier After Effects) :

- Les 4 séquences : 62 frames `_0000` à `_0061`, sans trou, PNG 1920 × 1080 RGBA 8 bits, même canevas que l'Idle ;
  trait noir, aplat #7EEDE3 comme l'Idle ; trait et aplat alignés frame à frame (aucun décalage) ; animée en
  deux-images (35 dessins avant, 31 arrière). Cadence : un PNG n'en porte pas ; le Lab joue la rotation à la cadence
  de l'Idle (30 i/s comme After Effects : 2,07 s ; 2,58 s à 24 i/s).
- Profondeur : plongée en diagonale **devant** la webcam (frames 8 à 14), derrière (21 à 29), devant à droite et en
  bas (30 à 37), derrière à gauche (38 à 51), retour à la pose de l'Idle (52 à 61).
- Raccords : frames 0 et 61 identiques ; tête et queue identiques **au pixel** à l'Idle frames 0 à 2. Le corps a le
  même contour mais un trait environ deux fois plus épais que `corps-dragon_0000` (environ 3 px de plus vers
  l'extérieur, à gauche de la webcam) : petit saut d'épaisseur visible à l'entrée et à la sortie.
- À corriger : `couleur-arrière-Rotation_0029` vide (le dragon n'est qu'un contour pendant une frame). Traits rangés
  dans `line-avant` alors que leur aplat est dans `couleur-arrière` (frame 16, flamme de la queue ; frames 40 à 51,
  tête, bas du corps et queue) : hors de la webcam aucun effet, mais **sur la webcam ce sont des contours vides** —
  frame 16 (flamme de la queue), 40–41 (deux nageoires et le bord bas du corps), 44 à 51 (mâchoire et cou au coin haut
  gauche), 48 à 51 (bout de la queue). Pas de calque d'œil : pendant la rotation l'œil a la couleur du dragon, d'où un
  changement d'œil (blanc → couleur) au raccord tant qu'il n'est pas exporté.
- Idle, à corriger aussi : `couleur-Queue_0000` et `_0001` contiennent une esquisse presque transparente (alpha 19 % au
  plus, 3 182 px, x 332–507, y 311–590 : à gauche du corps et sur le bord gauche de la webcam), absente des autres
  frames : elle apparaît 2 frames sur 48, comme un trait qui clignote à côté du dragon.
- `Rotation-Line-corps` / `Rotation-couleur-corps` (00 h 00) : ancien export de l'arrière (61 et 51 frames sur 62
  identiques) ; le Lab les ignore (à supprimer ou ranger).
- **Incident du 08/12 (rotation « mélangée à l'Idle », traits qui clignotent)** : la fenêtre du Lab ouverte le 07/12
  (avant ces exports et avant la mise à jour) gardait l'ancien serveur, qui rangeait tout fichier contenant « corps »
  dans le corps de l'Idle : sur ses 48 frames de trait du corps, 16 venaient de l'Idle, 20 de `Rotation-Line-corps`
  et 12 de `Rotation-couleur-corps` ; la rotation n'était pas lue comme une animation. Corrigé : le serveur ne prend
  pour l'Idle que les noms qui **commencent** par `tete` / `corps` / `queue` / `couleur-<partie>`, refuse un calque
  alimenté par deux séquences, liste chaque séquence et son usage ; la page refuse un serveur d'une autre version
  (message « relance Dragon Visual Lab.cmd ») et des séquences de longueurs différentes ; le lanceur arrête un ancien
  Lab avant de démarrer.

## 2. Architecture (08/12 : rendu final)

- **Deux sources Navigateur OBS** servies par Studio, 1920 × 1080 en 0,0 : `…/dragon/player.html?layer=back` (corps
  et ce qui passe derrière) **sous** la webcam, `?layer=front` (tête, queue, ce qui passe devant, **cadre webcam**)
  **au-dessus**. Installation exacte : § 10.
- **Hôte `localhost:<port>`** (et non `127.0.0.1`) : le navigateur d'OBS limite à 6 connexions par hôte et les flux
  des autres overlays les occupent déjà sur `127.0.0.1` (incident du 22/11). Les deux hôtes sont acceptés.
- **Précalcul une fois par export** (`src/dragon/baked.ts` + `dragon-lab/bake.js`, mêmes calculs que le Lab,
  `prep.js`) : chaque PNG du dossier (lu, jamais écrit ; décodeur `png.ts`, entrelacé compris) devient des atlas
  recadrés sur la boîte visible + 64 px de portée du halo (trait et aplat pleine résolution, cartes floues et
  distances en demi-résolution, œil à part), plus une couche par frame en quart de résolution (distance signée au
  dragon entier, part du halo devant, union floue, repère le long du corps). Cache `runtimeDir/dragon/bake/<clé>`
  (clé = version du précalcul + chemin, taille et date de chaque PNG), fichiers gzip servis tels quels ; seul le
  précalcul courant est gardé. Sur son dossier : 21 s la première fois (la boucle d'événements respire entre les
  étapes), 165 Mo, puis lecture du cache.
- **Studio décide, les pages dessinent** (`apps/studio/server/src/dragon/`) :
  - `director.ts` (inchangé) : **frise datée** (horloge du PC), file, priorités, **raccords** (§ 8 ; rotation par
    défaut : entrée 0, reprise 1). Aucune animation n'en coupe une autre ; « Finir proprement » vide la file ;
    « Couper » interrompt.
  - `runtime.ts` : réglages (`settings.json`, écriture atomique, section abîmée = défaut) : `look` (couleur 1, couleur
    2, trait, vitesse de pulsation), `frame` (actif, épaisseur, intensité, vitesse), `place` (coin haut-gauche de la
    webcam dans OBS et échelle), `auto` (familles d'alertes, rotation spontanée min/max). API `/api/dragon/*` (même
    hôte + en-tête Studio), pages et précalcul `/dragon/*` (jeton), flux SSE : **tout l'état** à chaque connexion.
  - **Rotations** : une alerte qui **démarre à l'écran** (rapport « started » accepté par le Core, source Alertes de
    Studio) d'une famille cochée → rotation, priorité 5 ; bouton de test, priorité 5 ; spontanée au hasard entre min
    et max, priorité 0, seulement quand rien ne joue ni n'attend. **Pas d'empilement** : au plus une rotation
    d'événement en attente (une rafale de follows = une rotation de plus) ; elle prend la place d'une spontanée pas
    encore commencée. Sans son.
- **Pages OBS** (`dragon-player/` : `player.js`, `model.js` pur et testé, `render.js` WebGL2) : chargent une fois sur
  le GPU les seuls atlas de leur source (avant ≈ 110 Mo, arrière ≈ 140 Mo), puis dessinent **une frame par pas de 30
  i/s de l'horloge commune** : les deux sources calculent la même frame au même instant. Rien n'est alloué par frame ;
  un seul quad par passe, limité à la boîte du dessin placé (plus la portée du halo et du cadre). Shader de la DA
  finale : § 10.2. Contexte perdu → la page se recharge seule.

## 3. Écran Studio (Modules › Effets & mise en scène › Dragon)

À droite : **Couleurs** (couleur 1, couleur 2, trait et halo, vitesse de pulsation) et **Cadre webcam** (interrupteur,
épaisseur, intensité, vitesse du dégradé) : les sources suivent en direct. Sous l'aperçu : « Lancer une rotation
(test) », « Finir proprement », « Couper », l'état (Idle, rotation en cours et son origine, attente sur raccord,
prochaine spontanée) ; **Rotation autour de la webcam** : familles d'alertes (Follow, Abonnement, Bits, Don, Raid),
rotation spontanée (interrupteur, délais en minutes). **Aperçu fermé par défaut** (il dessine le dragon une troisième
fois ; à fermer pendant le live). Réglages : URL des deux sources (copier, état de connexion) et la place exacte de la
webcam dans OBS, **Placement** (gauche, haut, échelle), **Assets** (dossier, Recharger, état du précalcul, cadence et
raccords par animation, contrôles du précalcul). Studio est une application de bureau : pas d'équivalent mobile.

## 4. Déclencheurs

Branchés : alertes de Studio (familles cochées), bouton, spontané (§ 2). Le moteur d'effets temporaires et de
déclencheurs par source de `director.ts` reste en place pour la suite (points de chaîne, extension : sur GO
d'Antoni, après la mise en service dans OBS) ; il n'est pas exposé dans l'écran.

## 5. Tests et mesures (module)

- `apps/studio/server/test/dragon.test.ts` (17 tests ; 09/12 : presets créés, appliqués, renommés, mis à jour,
  supprimés et relus après redémarrage ; placement lié migré au pixel près, dissocié masqué par la vraie webcam,
  avertissements calculés sur le précalcul) : décodeur PNG (simple et Adam7), précalcul des placeholders
  puis lecture du cache, frise / raccords / effets / déclencheurs du directeur, API (jeton, en-tête, précalcul servi en
  gzip, réglages refusés champ par champ, persistance après redémarrage, flux SSE), **rotations** (familles, rafale
  sans empilement, spontanée seulement au repos, l'événement remplace une spontanée pas commencée, désactivé), modèle
  de la page (frame à l'instant, pas de 30 i/s, placement commun, état de frame).
- `test/alerts-studio.test.ts` : le dragon n'est prévenu qu'une fois le « started » accepté par le Core.
- `test/dragon-lab.test.ts` (15 tests) : maths du Lab partagées par le précalcul.
- **Rendu réel de ses assets** (08/12, Edge sans écran, GPU réel ANGLE D3D11, son dossier en lecture seule) :
  aperçu Idle et rotation (occlusion devant / derrière la webcam juste), sources avant et arrière seules (alpha
  prémultiplié). Les deux sources ensemble : 30 dessins/s chacune, **2 à 6 % du GPU 3D** (RTX 3070), **≈ 380 Mo** de
  mémoire graphique pour le navigateur (deux pages). Première image 0,35 s après l'ouverture (cache chaud).
- Écran Studio rendu contre le vrai module (harnais temporaire) : réglages, panneau, rotation, curseur en direct,
  rotation spontanée armée.
- **Non vérifié ici** : le vrai OBS (statistiques, synchronisation à l'écran, OBS + Overwatch). À faire par Antoni.

## 6. Reste à faire

- Essai dans le vrai OBS par Antoni (§ 10.1) après installation de Studio, puis réglage fin (couleurs, cadre,
  vitesse) et retour artistique.
- Personnalisation par les viewers (point de chaîne, extension) : après la mise en service, sur GO d'Antoni.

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
- **« ⟳ Recharger les assets »** (barre du haut, 08/12) : relit le dossier après un export, sans relancer le Lab ni
  recharger la page. Garde les réglages (couleur, fond, onglet, animation, frame, curseurs, raccords) ; les presets ne
  sont ni lus ni écrits. Les PNG inchangés viennent du cache du navigateur (servis par identifiant de contenu) ; la
  barre d'état dit combien d'images sont nouvelles ou modifiées. Dossier incomplet (export en cours, frames en moins) :
  refusé avec la raison, les assets précédents restent affichés. Même durée que l'ouverture du Lab ; mémoire libérée
  entre deux rechargements (vérifié : 5 rechargements, tas JS ≈ 2 Mo après GC). F5 relit aussi le dossier mais perd
  les réglages non enregistrés en preset.
- Transport commun : lecture/pause (Espace), image par image (← →), curseur, cadence 12, 15, 24 ou 30 i/s (24 = la
  composition After Effects, 30 = la durée de la référence : AE y lit les PNG à 30 i/s). La barre du haut mesure ce qui
  est **vraiment joué** : images par seconde, écart entre images, images sautées, fréquence de l'écran. Une nouvelle
  image est dessinée au rafraîchissement d'écran qui suit, rien entre deux images (sauf volutes ou arc-en-ciel).
- **DA finale** (08/12, onglet) : entre V07 et V08 — trait blanc lumineux légèrement brillant, fantomatique et
  translucide, texture légère qui donne du relief, halo subtil, lisible sur un jeu chargé. Référence : son dernier
  preset (« Hybride + texture fantôme (moi) », base S3) ; **F1** ce preset affiné (recommandé, rendu par défaut de
  l'onglet Rotation), **F2** plus fantôme (côté V07), **F3** plus lisible (côté V08). Aucun effet nouveau : des doses.
  Les curseurs du rendu choisi sont aussi dans l'onglet Rotation (réglage sur la vraie rotation, « Enregistrer comme
  preset » ; ses presets et réglages ne sont jamais réécrits).
- Couleurs : original, bleu spectral, violet, rouge, vert, cyan, rose, blanc, or, **très clair, très sombre, très
  saturé** (les cas qui révèlent les défauts), couleur libre, arc-en-ciel ; **œil à part** (garde sa couleur).
- Fonds : sombre, clair, damier, « jeu » chargé, rayures ; webcam fictive au rectangle exact ; scène entière.
- **Rotation** (08/12, onglet ouvert sur la **rotation seule** quand une animation avant / arrière est présente) :
  une frame = `line-avant` + `couleur-avant` (source AVANT, devant la webcam) et `line-arrière` + `couleur-arrière`
  (source ARRIÈRE, derrière), au même numéro de fichier ; rien de l'Idle pendant la rotation (vérifié dessin par
  dessin). Lecture : « Rotation seule », « Idle → Rotation → Idle » (raccords : l'Idle joue jusqu'à sa frame
  d'entrée, la rotation la remplace de sa 1ʳᵉ à sa dernière frame, l'Idle reprend sur sa frame de reprise ; jamais
  deux dragons à la fois), « Idle seul » ; pause, image par image, frame et numéro de fichier en haut. Profondeur :
  les deux, AVANT seul, ARRIÈRE seul (sans webcam, son rectangle en gris), les trois côte à côte. Rendu : H3 (DA
  retenue), V00 (calques bruts). Contrôle des exports et liste des fichiers lus avec leur usage. Aucun effet ajouté.
  Chargement environ 25 s (109 dessins, 1,4 Go de mémoire graphique).
- **Sélection** (07/12 soir ; DA resserrée par Antoni sur H3 et son preset « Hybride (ma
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

### 7.4 bis Cadence et fluidité (mesures du 08/12)

- Référence After Effects (`reference cam.mov`) : composition **24 i/s**, 38 images, 1,58 s ; AE y lit les PNG de
  l'Idle à 30 i/s (48 PNG → 1,6 s). Jouer les PNG à **30 i/s** reproduit donc la durée d'After Effects ; à 24 i/s,
  l'animation dure 25 % de plus. La rotation est animée surtout en deux-images (41 dessins sur 62 frames), l'Idle en
  deux et trois-images.
- Sur un écran ou un canevas OBS à 60 i/s, 30 i/s tombe sur une image sur deux : régulier (écart mesuré ≈ 0 ms) ;
  **24 i/s alterne 2 et 3 rafraîchissements** (écart mesuré 8,3 ms, saccade légère) ; 12 et 15 i/s sont réguliers.
  Recommandation : **30 i/s** dans le module (sa cadence par défaut est 24 : à régler par animation dans Studio).
- Avant et arrière : dans le Lab, les deux profondeurs sont dessinées dans le même rendu (même image par
  construction). Dans OBS, chaque source calcule l'image depuis la même horloge et la même chronologie
  (`model.js` `frameAt`) : même image au même instant, à un rafraîchissement près.
- Coût : une image n'est dessinée que quand elle change (30 rendus/s à 30 i/s, aucun entre deux). Mémoire graphique
  du Lab 1,4 Go (tous les dessins et cartes, Idle + rotation, les deux profondeurs) : le portage OBS (§ 7.5) devra ne
  charger que la profondeur de sa source et des cartes réduites.

### 7.6 Cadre webcam néon (préparé le 08/12, à finaliser après la DA)

- Export attendu d'Antoni : PNG 1920 × 1080 calé sur le rectangle de la webcam, néon en niveaux de gris sur fond
  transparent, `cadre-webcam_0000.png` (une image) ou `cadre-webcam_####` (boucle), dans le dossier du dragon.
- Lab : lu par « Recharger les assets », variante **7 · Ton cadre After Effects** de l'onglet « Cadre webcam » (les
  variantes 1 à 6 servent de doublure en attendant). Dessiné par la source AVANT, sous la tête et la queue, sa boucle
  sur l'horloge du dragon. Réglages : couleur du dragon (curseur à 1) ou la sienne, intensité lumineuse (au-delà de 1
  le cœur blanchit), opacité à part, halo (glow = force, diffusion = taille ; deux flous précalculés). Affiché ou masqué
  sans toucher au dragon (onglet Rotation › Cadre webcam). Vérifié avec un cadre factice dans une copie du dossier.
- Module : réglages `webcamFrame` (`enabled`, `colorSync`, `color`, `intensity` 0–200 %, `opacity` 0–100 %,
  `halo` 0–200 %) gardés dans les réglages Studio, validés champ par champ, envoyés aux pages OBS (testé). Le dessin
  dans OBS et les contrôles de l'écran Studio arrivent avec le portage du rendu (§ 7.5).

### 7.7 Atelier : placement, couleurs, cadres, combinaisons (08/12, exploration finale)

Onglets **Atelier** (la combinaison en cours, réglée en direct), **Couleurs** (14 traitements + un contrôle) et
**Cadre webcam** (15 cadres), comparés sur le vrai dragon animé, Idle, rotation ou Idle → rotation → Idle.

- **Placement** : une seule transformation `scène = dessin × k + (tx, ty)` (`prep.js` `placement`) pour le trait,
  les aplats, les yeux, les textures, les halos et le repère du corps (tout est calculé dans le dessin) : échelle,
  position X / Y, point d'ancrage (webcam, centre du dragon, tête, coin ; changer d'ancrage ne déplace pas le
  dragon), réinitialisation. Webcam **liée** (par défaut : même rapport que dans l'animation) ou **indépendante**
  (position, taille, verrou 16:9), coins arrondis comme le cadre.
- **Étude de cohérence** (`prep.js` `coherence`, bouton « Montrer les écarts ») : pour chaque frame, la couverture
  de la source ARRIÈRE qui devient visible (cachée par la webcam d'origine, hors de la nouvelle) ou cachée (l'inverse),
  seuil 600 px². Mesures sur l'Idle (48 frames) et la rotation (62) :

  | Cas (webcam d'origine 1022 × 575 fixe)       | Révélé (frames) | Caché (frames) |
  | -------------------------------------------- | --------------- | -------------- |
  | Webcam liée, toute échelle / position        | 0               | 0              |
  | Dragon × 0,8 / 0,9 / 0,95 (autour du centre) | 0               | 48 · 50–53     |
  | Dragon × 1,05 / 1,1 / 1,2 ; webcam × 0,9     | 48 · 50         | 0              |
  | Webcam × 1,1 (16:9)                          | 0               | 48 · 53        |
  | Dragon décalé de + 40 px / − 40 px           | 0 / 48 · 36     | 48 · 34 / 0    |

  Lecture : derrière la webcam, le dessin s'arrête (corps fermé en rond dans l'Idle, trait coupé au bord dans la
  rotation). Dès 5 % d'écart, le bord de coupe bouge d'environ 25 px sur chaque frame. Dragon plus grand que sa
  webcam (ou webcam plus petite) : ces fins deviennent visibles, **à éviter**. Dragon plus petit : le corps passe
  derrière un peu plus tôt, sans dessin cassé (acceptable à l'œil, à juger avec « Montrer les écarts »).
  **Pour OBS : webcam liée**, l'échelle du dragon suit la taille de la vraie webcam (k = largeur / 1022).

- **Repère le long du corps** (`prep.js` `geodesic`) : distance géodésique depuis l'œil sur une grille au quart
  (coût 1 dans le dessin, 1,5 dans un vide sous la webcam, 4 ailleurs : le chemin suit le dessin et saute les volutes
  séparées), têtes cachées interpolées entre les frames voisines, valeur étendue aux pixels vides. 75 champs R16F
  (0,7 Mo). Normalisé par la longueur visible (fenêtre ± 8 frames) ou la longueur fixe (95e centile, 1 251 px), au
  choix (« attache au corps »). **C00** l'affiche (une teinte de la tête à la queue, un trait tous les 10 %) : il
  reste collé au corps pendant toute la rotation, tête cachée comprise.
- **Couleurs** (`chroma.js`, données seules ; shader `chroma`) : palette en OKLab (couleur principale, 2 et 3, trait,
  flux ; liées à la principale par décalage de teinte ou fixes), répartition unie / en biais / le long du corps,
  circulation tête ↔ queue, volume, trait différencié, reflets irisés, variations organiques, flux de lumière
  (boucle, retour, aller-retour), ondulations, pulsation. **Les yeux gardent leur couleur.** Propositions C01–C14
  (C13 = recommandation fantôme : volume doux, irisé discret, ondes légères, lumière qui passe ; C14 palette fixe
  chaude) ; chaque réglage modifiable, « Réglages d'origine », « Utiliser dans l'Atelier ».
- **Exposition future** (étiquette `tier` de chaque réglage) : **point de chaîne** = la couleur principale seule,
  choisie parmi celles d'Antoni (toutes les teintes liées suivent) ; **extension** (`ext`) = roue de couleur, couleurs 2
  et 3, répartition, intensités, vitesses, sens, effets ; **Lab** = finesse, tailles, attache. Persistance prévue :
  `{chroma: id + couleurs + doses}` dans les réglages Studio ; rien n'est exposé ni branché.
- **Cadres** 8–15 (moteur) en plus de 1–7 : double contour, verre translucide, coins travaillés, dégradé tournant
  (palette du dragon ou sa couleur), reflet qui passe, épaisseur vivante, deux lumières, liseré et ombre. Tous 16:9,
  coins arrondis, fins ; couleur propre ou celle du dragon.
- **Combinaisons** : « Enregistrer la combinaison » garde rendu, couleur, traitement, cadre, placement et webcam
  (`presets.json`, `kind: 'combo'`) ; les anciens presets restent chargeables.
- **Coût mesuré** (Edge, vrai GPU) : chargement 36 s ; Atelier une vue, traitement C13 + cadre animé, 30 i/s tenus,
  CPU 0,1 ms par image ; grille des 15 traitements 30 i/s, CPU 0,2 ms. Le traitement ajoute une lecture de texture et
  quelques dizaines d'opérations par pixel.

#### 7.7 bis Intérieur du dragon (08/12 soir, après l'essai d'Antoni)

Son retour : C13 trop monochrome, pâle et uniforme ; il veut un trait uni (blanc par défaut) dont le halo prend
exactement la couleur, des couleurs intérieures plus profondes sur toute la surface, et des vagues de couleur qui
glissent le long du corps comme un masque animé, pas un reflet posé sur un aplat.

- **Trait uni** (`lineLock`) : le trait et toute la lumière autour du dessin (halo, lueur du trait, lueur de l'œil)
  prennent la « couleur du trait » ; dégradés, vagues, flux, ondulations et pulsation ne touchent plus le contour. Les
  yeux gardent leur couleur. Vérifié en changeant le trait en orange : le halo suit.
- **Profondeur** (`depth`) et **saturation** (`sat`) : le cœur lumineux et le bord intérieur du rendu restent une
  teinte plus claire de la couleur au lieu de virer au blanc (c'était la cause de la pâleur), les couleurs claires
  descendent un peu et gagnent en chroma ; l'aplat reste translucide (+ 8 % d'opacité au plus).
- **Vagues de couleur** (`wave…`, onglet Couleurs › Intérieur) : un masque le long du corps (repère § 7.7) qui fond une
  couleur dans l'autre en OKLab, avant les ombres, la lumière et le grain du rendu (texture et nuances conservées).
  Réglages : intensité, couleur (couleur du flux, couleur 2, couleurs 2 et 3 en alternance, spectre), fréquence,
  largeur, douceur, vitesse, sens (tête → queue, queue → tête, aller-retour), contraste intérieur (crêtes claires,
  creux sombres et saturés), nappes en profondeur (une seconde nappe plus lente au cœur du corps), front organique.
  Les nappes et le front suivent la silhouette floutée, pas la distance au bord : sinon les traits intérieurs de la
  tête comptent comme des bords et la couleur dessine des bandes le long de chaque trait (défaut vu et corrigé).
- **Propositions C15–C22** (les précédentes restent, bouton « Précédentes ») : vagues larges, dégradé organique
  continu, flux bicolore, flux spectral tricolore, nappes profondes, circulation lumineuse, marée aller-retour,
  **C22 spectre profond** (recommandation). Toutes : trait et halo blancs, profondeur 0,75, saturation 1,25.
  L'Atelier s'ouvre sur C22 et a un sélecteur de traitement (Idle, rotation, Idle → rotation → Idle).
- Exposition future : intensité, couleurs, fréquence, largeur, douceur, vitesse, sens, contraste, nappes,
  profondeur, saturation et trait uni marqués `ext` ; le front organique reste au Lab.
- Coût mesuré (Edge, vrai GPU) : Atelier C22 30 i/s, CPU < 0,1 ms ; grille des 9 traitements 30 i/s, CPU 0,2 ms.

### 7.5 Intégration après le choix d'Antoni

Fait le 08/12 : § 2 et § 10.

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

## 9. Look par animation (08/12, désactivé)

**Désactivé le 08/12 à la demande d'Antoni** (priorité : une rotation propre, sans effet ajouté) : le Lab rend
l'Idle et la rotation en H3. Les fonctions restent dans `prep.js` (testées, non utilisées) pour plus tard :

- L'Idle garde son look (H3 retenu par Antoni). Pendant une animation, le dragon va progressivement vers un look plus
  spectral et revient **exactement** au look de l'Idle sur sa 1ʳᵉ et sa dernière frame : le raccord ne saute pas.
- Look à la frame j d'une animation de n frames = `mixLook(idle, spectralLook(idle, axes), lookWeight(j, n, montée,
descente))` (`dragon-lab/prep.js`, testé) : `lookWeight` vaut 0 sur la 1ʳᵉ et la dernière frame, monte en courbe douce
  sur « montée » frames, tient à 1, redescend sur « descente » frames. `spectralLook` : transparence (opacité globale
  jusqu'à −55 %, aplats jusqu'à −35 %, bords un peu plus denses), trait lumineux (trait blanc, clair, lueur), glow
  (halo plus fort et plus large, lueur de l'œil, lumière interne). Réglages par défaut : transparence 0,5, trait 0,8,
  glow 0,6, montée 16, descente 12.
- Synchronisation : le look ne dépend que de (animation, frame) ; les deux sources OBS lisent la même frame sur la même
  frise (§ 2), elles calculent donc le même look au même instant, sans message de plus. Dans le Lab, les deux passes
  d'un panneau utilisent les mêmes réglages.
- Portage OBS (§ 7.5) : les réglages de l'évolution vont avec ceux de l'animation (comme ses raccords), le calcul est le
  même code.

## 10. Mise en service dans OBS (08/12)

### 10.1 Installation (Antoni)

1. Studio › Dragon › Réglages › **Assets** : coller le chemin complet de son dossier After Effects, « Utiliser ». Le
   précalcul prend ≈ 20 s la première fois (état sous l'aperçu), puis il est relu depuis le cache.
2. Réglages › **Placement** : la place voulue de la webcam (coin haut-gauche, échelle ; 100 % = 1022 × 575, la taille
   pour laquelle l'animation est dessinée). Réglages › Sources OBS affiche la position et la taille exactes à donner
   à la webcam.
3. Dans OBS, dans la scène de la webcam, de haut en bas :
   - « Dragon — avant » : source **Navigateur**, URL « Avant » copiée depuis Studio, largeur **1920**, hauteur
     **1080**, position **0, 0**, sans redimensionnement ;
   - la **webcam** : Transformer › Modifier la transformation : position et taille de la boîte englobante données par
     Studio (avec une échelle de 100 % : 456, 321 et 1022 × 575) ;
   - « Dragon — arrière » : même chose avec l'URL « Arrière ».
4. Pour les deux sources navigateur : décocher « Arrêter la source quand elle n'est pas visible » et « Rafraîchir le
   navigateur quand la scène devient active ». Optionnel : « Utiliser une fréquence d'images personnalisée » à 30.
5. Test : Studio › « Lancer une rotation (test) », ou une alerte de test depuis l'écran Alertes.

Les deux sources ne se règlent jamais séparément : tout placement passe par Studio (dragon, cadre et webcam bougent
ensemble, ou dissociés depuis le 09/12, § 11.1 bis). Le cadre webcam se désactive sans toucher au dragon.

**Aucun filtre OBS sur une seule des deux sources** (correction des couleurs, LUT, masque…) : la tête et le corps ne
seraient plus traités pareil et la jonction apparaîtrait (cas réel du 08/12 : « Correction des couleurs » sur
l'avant seulement → tête cyan, corps violet). Un filtre voulu se met à l'identique sur les deux sources. Même règle
pour un groupe ou un rognage : ce qui s'applique à l'une s'applique à l'autre (un rognage haut coupe les cornes).

### 10.1 bis Couture tête / corps (corrigée le 08/12, Studio 0.1.48-dragon.3, vérifiée dans son OBS)

**Cause réelle (mesurée dans son OBS 33)** : OBS mélange les sources navigateur **en lumière linéaire**, alors que le
navigateur (Lab, aperçu Studio) mélange dans l'espace gamma. La compensation d'alpha entre les deux plans (§ 7.3) est
exacte dans l'espace gamma ; au pixel anticrénelé de la coupure, à moitié dans chaque source, le mélange linéaire
donne un pixel ~20 % plus sombre : une fine ligne qui suit le bord de la tête (99,125,145 contre 124,158,183 autour ;
le modèle linéaire prédit G 123, OBS mesure 125). Même mécanisme pour la lueur du cadre partagée entre les sources.
Le filtre « Correction des couleurs » sur la seule source avant aggravait (retiré).

**Correctif : un seul plan par pixel à la jonction.** Dans tout le dragon, hors webcam (là où le corps se voit), le
remplissage de la tête est tout ou rien et le corps remplit exactement le reste : les deux côtés ont la même couleur,
le bord net ne se voit pas ; les contours extérieurs gardent leur anticrénelage. À côté de la tête, la lueur diffuse du
cadre est dessinée par la source arrière, sous le corps (la source avant la dessine partout ailleurs) ; le trait du
cadre reste devant le corps. Le résultat ne dépend plus de l'espace de mélange d'OBS.

**Lueur du cadre coupée (corrigée le 09/12).** La source avant ne calculait le cadre que jusqu'à 68 px autour de la
webcam (`render.js`, quad `front`), alors que sa lueur porte jusqu'à 0,3 × rayon + 15 × diffusion + épaisseur
(≈ 145 px avec ses réglages, 6 px et 200 %) : sur un fond sombre, un léger rectangle à angles droits se voyait à 68 px.
Le quad suit maintenant la portée de la lueur ; rien d'autre ne change dans le moteur (même copie dans l'extension, test
de copie). Preuve (rendu réel, même runtime, même horloge figée, l'ancien `render.js` servi aux pages « avant ») : la
source arrière est identique au pixel ; dans l'ancien quad, écarts ≤ 1 niveau, comme entre deux pages identiques (bruit
de mesure) ; seule la bande de 68 à 146 px change (la lueur restituée, jusqu'à 8 niveaux) ; au-delà, rien.

**Vérification dans son vrai OBS** (ses deux sources pointées le temps de la capture sur un serveur de test avec ses
réglages et ses assets, URL d'origine restaurées et vérifiées ; captures obs-websocket) : à la jonction, avant
(dragon.2) médiane 23 / max 39 niveaux sur 255 ; après, médiane 1 / max 2–3 (Idle), rotation sans ligne visible.
Navigateur : p90 1. Coût : 30 i/s par source, GPU 1,5–3 % (le cadre n'est plus calculé là où sa lueur est sous un
demi-niveau).

### 10.1 ter Micro-saccades intermittentes (corrigées le 08/12, Studio 0.1.48-dragon.4, vérifiées dans son OBS)

**Cause (mesurée dans son OBS, page instrumentée)** : OBS appelle la page à 60 i/s et les images 30 i/s étaient
découpées sur l'horloge. L'appel tombait 1 à 5 ms après la frontière d'une image et dérivait lentement (~3 ms/min) :
quand il touchait la frontière, les images duraient 16 / 50 ms au lieu de 33 pendant plusieurs secondes, puis
redevenaient régulières. Ni la charge, ni les textures, ni la synchronisation des deux sources (même image à ±5 ms).

**Correctif** (`createPhaseLock`, `dragon-player/model.js`) : l'horloge des images est décalée pour que les frontières
restent au milieu de deux appels d'OBS. La source avant mesure et décide (une fois par seconde) ; la source arrière
applique le même décalage à partir de la même image (`BroadcastChannel` entre les deux sources, même origine). Sans
source avant, la source arrière garde le comportement précédent. Rendu, couture et coût inchangés.

**Vérification dans son OBS** (150 s, départ forcé sur une frontière) : appels à 7–9 ms des frontières (idéal 8,3),
4 198 images sur 4 202 à 33 ms, aucune à 50 ms, les deux sources toujours sur la même image.

### 10.1 quater Une seule source OBS (08/12, Studio 0.1.48-dragon.5, vérifiée dans son OBS)

Décision d'Antoni le 08/12 après une fissure d'une image dans la nuque (les deux sources pouvaient montrer deux images
différentes un instant) : **une seule source Navigateur, au-dessus de la webcam**. `?layer=front` dessine tout le dragon
dans un seul canvas (passe `body` = le corps, masqué là où se trouve la webcam, puis tête, queue et cadre) : une
horloge, une image, plus de mélange entre sources. Le masque commence 3 px à l'intérieur de la boîte de la webcam (une
webcam réelle n'est pas posée au pixel près : sans cela un liseré sombre apparaissait entre le cadre et la webcam).
`?layer=back` (l'ancienne source arrière) reste servie mais ne dessine plus rien : elle peut être supprimée d'OBS,
rien à reconfigurer sinon. Moteur, précalcul, réglages et cadence (§ 10.1 ter) inchangés ; les règles « un seul plan
par pixel » du § 10.1 bis restent en place (sans effet visible dans un seul canvas). Les passages de ce document qui
décrivent deux sources valent pour l'historique.

### 10.2 DA finale portée (F1 + C22 à deux couleurs)

Deux couleurs libres (OKLab) : dégradé intérieur très diffus le long du corps et vagues de couleur qui passent de
l'une à l'autre (le déplacement chromatique et la pulsation validés) ; **vitesse de pulsation** = vitesse de ces
vagues (100 % = le Lab). Les couleurs gardent leur identité (blanc + rouge → roses ; blanc + bleu → bleus clairs).
Texture légère, aspect fantomatique, trait blanc lumineux par défaut et halo extérieur doux de la couleur du trait ;
ombrage localisé sur le haut du dragon, plus sombre dans la couleur locale du dégradé ; yeux dans leur couleur
d'origine. Transparence d'un seul objet entre les deux sources (§ 7.3). **Cadre** : néon fin diffus (K02) et dégradé
tournant des deux couleurs (K11), 16:9, coins légèrement arrondis, sous le dragon dans la source avant.

## 11. Personnalisation : Studio, extension, points de chaîne (08/12)

État : **développé, tests automatisés verts, non validé par Antoni**. Rien n'est ouvert aux viewers tant que
l'interrupteur `dragon.enabled` est à 0 (défaut) ; le moteur à source unique de dragon.5 (§ 10.1 quater) est inchangé.

### 11.1 Studio (page Dragon)

- **Palette** = sept valeurs : dragon couleur 1 et 2, trait (son halo en découle), cadre couleur 1 et 2, mode du
  dragon et mode du cadre (`gradient` = dégradé animé, `solid` = couleur unie, la couleur 1 seule). Le cadre a ses
  propres couleurs (un ancien réglage sans couleurs de cadre reprend celles du dragon).
- **Cadre corrigé** : les couleurs ne sont plus blanchies (le cœur du néon reste teinté), l'épaisseur et l'intensité
  agissent sur le trait et sur le halo ; le néon reste fin et diffus.
- **Presets** (refaits le 09/12, `web/src/pages/dragon-presets.ts`) : un bouton par preset avec son aperçu (anneau =
  dégradé du cadre, intérieur = dégradé du dragon, liseré = couleur du trait), celui des couleurs actuelles encadré ; un
  clic l'applique (fondu de 2 s). « Enregistrer les couleurs actuelles » demande un nom dans la fenêtre partagée de Studio
  (`textBox` de `ds.ts`, pas de `window.prompt`, absent d'Electron) ; un nom vide est refusé, un nom déjà pris est
  signalé et la fenêtre se rouvre avec ce qui a été tapé ; le menu « ⋯ » d'un preset : Renommer,
  Mettre à jour avec les couleurs actuelles (annulable), Supprimer (confirmé). 40 au plus, noms uniques sans tenir
  compte de la casse, gardés dans les réglages du Dragon (testé après redémarrage). Un preset garde la palette (sept
  valeurs), pas l'épaisseur, l'intensité ni les vitesses.
- **Transition** : tout changement de palette (Studio, preset, viewer) est un fondu de 2 s interpolé en OKLab dans
  `frameState` (`state.fade`), sans toucher à l'horloge : Idle, rotation et raccords continuent.

### 11.1 bis Placement indépendant (09/12, développé, non validé par Antoni)

- **Lié** (défaut, comportement de dragon.5 inchangé) : coin haut-gauche de la webcam et une échelle ; dragon, cadre et
  webcam bougent ensemble. **« Dissocier le dragon du cadre »** (Réglages › Placement) part du même rectangle (rien ne
  bouge) : **cadre et webcam** ont leur position et leur taille (verrou 16:9 optionnel, appliqué à la saisie), le
  **dragon** son décalage depuis le coin du cadre et sa propre échelle. « Recaler le dragon sur le cadre » : décalage 0,
  échelle = largeur ÷ 1022. « Lier » revient au placement lié d'avant (Gauche, Haut, Échelle).
- Réglages : `place { x, y, scale, linked, w, h, lock, dx, dy, dscale }`. Un ancien `place { x, y, scale }` est lu lié,
  avec les valeurs par défaut des nouveaux champs : **le rendu reste identique au pixel** (testé : la mise en place
  envoyée aux pages est exactement celle de `placement()` de `model.js`).
- Moteur : Studio calcule la mise en place (`src/dragon/layout.ts`) et l'envoie aux pages (`layout { xf, cam }` dans
  l'état) ; `player.js` la passe au moteur. Le moteur (`model.js`, `render.js`, copiés dans l'extension) est inchangé :
  il avait déjà la transformation du dragon et le rectangle de la webcam séparés. Le corps est masqué par **la vraie
  webcam** (`cam`, le rectangle que Studio donne pour OBS), à chaque frame, Idle et rotation par le même chemin ; le
  cadre l'entoure. Une source, une horloge, mêmes règles de jonction (§ 10.1 bis/quater). Le retrait de 3 px du masque
  suit l'échelle du dragon (petit écart si l'échelle du dragon diffère beaucoup de celle de la webcam).
- **Avertissement « bouts du corps »** (`buildCutMap` / `revealOf`, recalibré le 09/12) : une fois par précalcul,
  Studio relève pour chaque frame les **bords coupés** du corps : là où le corps dessiné derrière la webcam d'origine
  s'arrête **sans contour** (ni le sien, ni celui de la tête ou de la queue à 2 px près), hors des pixels que la tête et
  la queue couvrent dans cette frame. Une frame est signalée quand au moins 6 de ces pixels tombent hors du masque de
  la vraie webcam, à plus de 1 px de son bord. Le corps qui continue simplement avant de passer derrière a son contour :
  il n'est plus compté (l'ancienne mesure, 600 px² de corps caché à découvert, signalait presque tout). Studio
  l'affiche sous l'aperçu, dans Réglages › Placement et en zones rouges sur l'aperçu (une par côté de la webcam). Sur
  ses assets (bake réel, 09/12) : son placement actuel (456, 321, 100 %), lié ou dissocié à l'identique → rien ;
  dragon 85 %, décalé de +60 ou +300 px à droite → rien ; webcam 87 % ou 60 %, dragon 125 %, dragon décalé de
  −200 / +120 px → rotation 12/62 (frames 15–23, 38–39, 50 : 21 à 115 px de bord coupé, jusqu'à 63 px hors du masque,
  vérifiés à l'œil sur le rendu). L'Idle n'a aucun bord coupé (corps dessiné entier). Testé sur un précalcul minimal
  (`dragon.test.ts`) : placement d'origine → 0, dragon éloigné ou webcam trop petite → signalé, bord couvert par la tête
  → non signalé.
- Kit d'aperçu de l'extension : champ facultatif `meta.rel` (seulement quand le dragon est dissocié) = décalage du
  dragon depuis le coin de la webcam et son échelle, en unités de webcam, plus le rapport hauteur/largeur de la webcam.
  L'aperçu de l'extension place le dragon de la même façon autour de sa webcam fictive ; lié, rien ne change (§ 11.2).

### 11.2 Extension (module `dragon`)

- Vue `extension/shared/dragon.js` (enregistrée dans les deux coques), feuille `modules/dragon/dragon.css`. Aperçu :
  la première image de l'Idle, dessinée par **le moteur de la source OBS** (`shared/dragon/model.js` et `render.js`,
  copies de ceux de Studio ; un test échoue si elles divergent) autour d'une webcam fictive. Aucune rotation chargée.
- **Kit d'aperçu** : Studio découpe cette image dans son précalcul (`dragon/kit.ts`, ≈ 150 Ko compressé), l'envoie au
  Core par morceaux de 40 000 caractères (action d'administration `kit`, quand la version change), l'extension le lit
  par `GET /modules/v3/dragon/asset/kit`. L'art de l'artiste n'entre donc ni dans le dépôt public ni dans le ZIP.
- Champs facultatifs du kit (09/12, `meta.style` et `meta.rel`, voir `KitStyle` / `KitRel` dans `kit.ts`) : Studio y
  met l'épaisseur, l'intensité et la vitesse du cadre et la vitesse de la pulsation du corps (avant, l'aperçu dessinait
  un cadre plus fin et moins lumineux que sur le stream), et le placement dissocié. Un kit plus ancien sans ces champs
  reste valide : l'aperçu garde alors ses propres valeurs (3,2 px, 130 %, 150 %, 100 %), champ par champ
  (`previewState` dans `shared/dragon-preview.js`, testé dans les deux cas). Le kit est reconstruit et renvoyé au Core
  quand l'un de ces réglages change (sa version change).
- **Écran (09/12, v2)** : aperçu recentré (dragon, cadre et halos au milieu, marges resserrées), puis « Mes presets »,
  puis trois groupes : **Dragon** (couleur 1, couleur 2, « Dégradé »), **Trait et halo** (une couleur), **Cadre**
  (couleur 1, couleur 2, « Dégradé ») ; pastilles carrées identiques, jamais étirées ; sans dégradé la couleur 2 est
  masquée sans agrandir la 1. Roue des couleurs (`shared/dragon-wheel.js`, HSV : teinte autour, saturation depuis le
  centre ; doigt, souris ou flèches) avec curseurs **Saturation** et **Luminosité** alignés. `<input type="color">`
  n'ouvre pas toujours la palette du système dans l'application Twitch mobile. Sans WebGL 2 : message, les pastilles
  montrent les couleurs.
- Dès 500 px de large (lecteur Twitch 563 × 376 et plus) : aperçu et presets à gauche, couleurs, roue et achat à droite,
  sans défilement ; panneau et mobile : une colonne (on défile jusqu'à la roue et à l'achat).
- « Réinitialiser » (petit lien) revient à la dernière combinaison appliquée sur le stream ; « Appliquer · 500 ◆ » est
  le bouton d'achat de la maison (deux appuis, clé d'intention, prix lu au Core, icône du Jeton : option `coin` de
  `purchase.js`). Délai affiché sous le bouton selon `cooldown_mode` de l'état (absent = `global`) : `global` → « pour
  tout le monde », `individual` → « pour toi », `off` → rien.
- **Mes presets** (gratuits ; seul « Appliquer » est un achat) : enregistrer sous un nom, charger dans l'aperçu d'un
  clic, renommer, mettre à jour (les couleurs de l'aperçu), supprimer (deux appuis). Carrousel compact
  (`shared/dragon-presets.js`) : flèches, molette sur PC, glisser au doigt (défilement natif avec points d'arrêt).
  Gardés par le Core **pour le compte du viewer**, donc sur tous ses appareils, **sans migration** : une clé
  `presets_<viewer_id>` dans `module_state` du module `dragon` (`apps/core-api/src/modules/dragon-presets.ts`).
  Actions viewer gratuites `preset_enregistrer` (`{ id, name, palette }` : création ou mise à jour par id, choisi par
  l'extension) et `preset_supprimer` (`{ id }`) ; pas réservées au live, possibles pendant le délai ; liste dans l'état
  (`presets`, `null` sans identité partagée : l'extension le dit). Le viewer est toujours celui du jeton vérifié (jamais
  l'entrée) ; validations : couleurs hex, modes, nom de 1 à 24 caractères, 60 presets au plus, 30 écritures par minute ;
  une intention renvoyée est rejouée par le socle. Tests : `apps/core-api/test/dragon-presets.test.ts` (droits entre
  deux viewers, validation, plafond, limite, idempotence).
- Compatibilité : l'action `appliquer`, sa charge et les champs de l'état sont inchangés (une extension plus ancienne
  ignore `presets` et les nouvelles actions) ; une extension nouvelle face à un Core sans `presets` montre un carrousel
  vide.
- **Aperçu local** : `Documents\Raptoru 2.0 - Worktrees\Dragon Extension Apercu.cmd` construit le kit à partir du
  précalcul de Studio (lecture seule, hors du dépôt) et ouvre `lab-modules/dragon/apercu.html` : la vraie extension aux
  7 tailles Twitch, faux Core local (prix, délai et son mode, identité partagée ou non, presets d'exemple gardés dans le
  navigateur). Rien n'est débité ni envoyé.

### 11.3 Économie (Core, module `dragon` du socle)

- Réglages dans Studio › Dragon : `dragon.enabled` (0), `dragon.prix` (500 Jetons), `dragon.cooldown_s` (300).
- **Un cooldown pour toute la chaîne** : vérifié sous verrou dans la transaction du débit ; refus `global_cooldown`
  avec le temps restant, **avant** tout débit. Deux achats simultanés : un seul accepté (test PostgreSQL réel).
- L'achat est une action en attente : Studio la prend (seulement si la source OBS est connectée), applique la palette
  et la déclare faite ; non prise en 2 min ou déclarée en échec → remboursée une fois par le socle, **et la chaîne
  récupère son tour** (09/12, `releaseDragonTurn` via le crochet `onFailed` du socle : cooldown et « couleurs
  actuelles » d'avant, seulement si aucun autre tour n'a été pris depuis). Aucune migration.

### 11.4 Points de chaîne (préparé, rien de créé sur Twitch)

**Aucune récompense n'a été créée, modifiée ni activée sur Twitch** : cela attend le GO d'Antoni.

- **Interaction `dragon_color`** (action « Couleur du dragon » dans Studio › Récompenses Twitch ; récompense « Couleur Dragon ») : le viewer écrit un nom de
  couleur parmi une liste courte (`packages/schemas/src/dragon-colors.ts` : rouge, orange, jaune, vert, turquoise, bleu,
  violet, rose, blanc, or, raptoru, ou « aléatoire ») ; le dragon et le cadre prennent ses deux couleurs en dégradé
  animé, trait blanc, fondu de 2 s. Le choix libre des sept valeurs reste le privilège de l'extension.
- **Traitement** : le Core reconnaît la couleur à la réception (casse, accents et espaces ignorés ; nom inconnu =
  échec, rien n'est envoyé à Studio) ; Studio applique la palette si la source OBS est connectée.
- **Cooldown partagé** : la récompense prend le même tour que l'achat de l'extension (`takeDragonTurn`, même verrou,
  même réglage `dragon.cooldown_s`) : un rachat pendant le délai échoue (`dragon_cooldown`) et ses points sont
  **rendus sur Twitch** si la récompense appartient à Raptoru ; l'extension affiche le temps restant dans les deux cas.
- **Création par l'application : possible avec les autorisations actuelles.** Studio › Récompenses Twitch › « Nouvelle
  récompense » crée une récompense détenue par Raptoru (jeton du diffuseur, portée `channel:manage:redemptions`,
  exécutée par le bot, `CP_TWITCH_ACTIONS`), avec titre, coût, consigne, texte obligatoire, et l'option « créer
  masquée ». Il reste ensuite à relier sa règle à l'interaction « Couleur du dragon » et à l'activer.
- **Studio indisponible (corrigé le 09/12)** — jamais de points gardés pour rien, jamais de double application :
  - Studio n'a pas demandé de travail depuis 15 s à la réception → refus immédiat `dragon_studio_absent`, tour non
    pris, points rendus ;
  - Studio présent mais source OBS non connectée (ou un Studio trop ancien qui ne connaît pas l'action) → Studio
    déclare l'échec → tour rendu, points rendus une fois ;
  - Studio parti après la réception → l'action expire à 2 min (règle H2, jamais rejouée plus tard) → tour et points
    rendus ; prise mais jamais démarrée → idem ;
  - démarrée sans compte rendu (Studio coupé pendant l'application) → « exécution inconnue », **ni remboursée ni
    rendue** (la couleur a pu changer) ;
  - nom de couleur inconnu → points rendus aussi.

  Les points ne sont rendus que pour une récompense créée par Raptoru (Twitch l'impose) ; une demande de
  remboursement est unique par rachat.

- **09/12 : palettes nommées** (`DRAGON_PALETTES`) : Glace, Enfer, Spectre, Poison, Cosmos, Or, Sakura, Aurore, Océan,
  Fantôme ; « aléatoire » en tire une au hasard ; les couleurs simples restent (« or » = la palette Or). Ponctuation
  ignorée aussi. Le Core reconnaît le nom ; Studio applique la palette par son nom : une palette inconnue d'un Studio
  plus ancien échoue proprement (points rendus). Récompense créée le 09/12 (1 000 points), rendue visible le 09/12 après l'installation de Studio 0.1.49.
- Limite connue : la création ne règle pas le cooldown natif de Twitch (le délai partagé du Core le remplace).

#### 11.4.0 Palettes v2 : dix palettes officielles, le Core source de vérité (09/12, branche feat/dragon-palettes-admin, non validé par Antoni)

- **Dix palettes officielles**, chacune une combinaison complète `{color1, color2, mode, line, frame1, frame2,
frameMode}` (valeurs par défaut : `DRAGON_PALETTES`, `packages/schemas/src/dragon-colors.ts`) : **Émeraude,
  Turquoise, Pourpre, Ivoire, Ébène, Ocre** (les six Dofus primordiaux et leurs dragons : Aerafal, Aguabrial, Ignemikal,
  Dardondakal, Grougalorasalar, Terrakourial), **Cosmos, Aurore, Fantôme** (gardées) et **Glace** (bleu ciel froid,
  sans blanc dominant). Trait/halo et cadre varient : trait coloré, cadre uni ou d'une autre teinte selon la palette.
- **Source de vérité = le Core** : état `palettes` du module `dragon` (`module_state`, pas de migration ; absent ou
  illisible → valeurs par défaut). Logique : `apps/core-api/src/modules/dragon-palettes.ts`, action admin `palettes`
  (entrée `null` = lecture, `{ palettes }` = enregistrement validé, `{ reset: true }` = valeurs par défaut).
  Validation : les dix identifiants, nom de 1 à 24 caractères, 8 autres noms au plus, noms et autres noms uniques après
  normalisation, jamais une couleur simple (ni ses alias) ni « aléatoire », couleurs hex.
- **À la réception**, le Core résout le texte du viewer contre les noms et autres noms **actuels** des palettes, puis les
  alias fixes (`DRAGON_ALIASES`, anciens noms compris), puis les couleurs simples ; « aléatoire » tire parmi les dix.
  L'action garde `dragon` (identifiant) et ajoute `palette` (valeurs complètes) ; le tour partagé enregistre cette même
  palette (`viewer-state.palette`, vue par l'extension).
- **Studio** applique `action.palette` s'il est présent, sinon la palette par défaut du nom (anciens rachats).
  Éditeur : page Dragon › « Palettes « Couleur Dragon » » (`apps/studio/web/src/pages/dragon-palettes.ts`), lecture et
  écriture par le relais des modules ; une modification vaut dès le rachat suivant, sans release.
- **Anciens noms** : toujours acceptés (rachats, règles et historique continuent de passer le parse ; les identifiants
  restent dans `DragonColorId`) et reliés à une palette v2 :

  | Ancien nom (v1)            | Devient                          |
  | -------------------------- | -------------------------------- |
  | Enfer (feu, hell…)         | Pourpre                          |
  | Spectre (spectral…)        | Aurore                           |
  | Poison (toxique…)          | Émeraude                         |
  | Or (gold, doré…)           | Ocre                             |
  | Sakura (cerisier, cherry)  | Rose (couleur simple)            |
  | Océan (mer, sea)           | Turquoise                        |
  | Turquoise (couleur simple) | Turquoise (la palette, même id)  |
  | Glace (blanc → bleu)       | Glace (bleu ciel, même id)       |
  | Cyan                       | Turquoise ; Noir / black → Ébène |

- **Compatibilité** : Studio 0.1.50 ignore `palette` (le job n'est pas re-validé côté Studio) et applique par nom : les
  ids qu'il connaît (glace, turquoise, cosmos, aurore, fantome, couleurs simples) donnent ses anciennes couleurs ; les
  nouveaux (emeraude, pourpre, ivoire, ebene, ocre) échouent proprement (Studio déclare l'échec → tour et points rendus).
  Le nouveau Studio est donc à installer avant d'annoncer les nouvelles palettes. L'extension publiée n'est pas touchée.
- **Texte proposé pour la récompense** : « Choisis : Émeraude, Turquoise, Pourpre, Ivoire, Ébène, Ocre, Cosmos,
  Aurore, Fantôme, Glace ou Aléatoire. Pour personnaliser librement le dragon et son cadre, utilise l'extension ! »

#### 11.4.1 « Couleur Dragon » : noms, chat, cooldown (09/12, PR feat/dragon-reward)

La récompense s'appelle **« Couleur Dragon »** sur Twitch (renommée le 09/12, id `4a90b730-…`, 1 000 points, règle =
une action `dragon_color`).

- **Noms acceptés** (`resolveDragonColor`, `DRAGON_ALIASES`) : casse, accents, ponctuation, espaces en trop et mots
  de remplissage (« le », « la », « couleur », « dragon », « stp », « svp »…) ignorés. Les alias se résolvent dans le
  Core vers un nom **existant** (Studio 0.1.49 applique une palette par son nom canonique : aucun nom ajouté ni
  renommé).

  | Nom canonique | Alias acceptés                                   |
  | ------------- | ------------------------------------------------ |
  | glace         | glaces, ice, givre                               |
  | enfer         | enfers, hell, inferno, feu, fire                 |
  | spectre       | spectres, spectral, specter                      |
  | poison        | toxique, toxic                                   |
  | cosmos        | cosmique, cosmic, galaxie, galaxy, espace, space |
  | or            | gold, golden, doré, dorée                        |
  | sakura        | cerisier, cherry, cherry blossom                 |
  | aurore        | aura, aurora, aurores, aurore boréale            |
  | ocean         | Océan, oceans, mer, sea                          |
  | fantome       | Fantôme, fantomes, ghost                         |
  | rouge         | rouges, red                                      |
  | orange        | oranges                                          |
  | jaune         | jaunes, yellow                                   |
  | vert          | verte, verts, vertes, green                      |
  | turquoise     | turquoises, cyan                                 |
  | bleu          | bleue, bleus, bleues, blue                       |
  | violet        | violette, violets, violettes, purple, mauve      |
  | rose          | roses, pink                                      |
  | blanc         | blanche, blancs, blanches, white                 |
  | raptoru       | —                                                |
  | (au hasard)   | aléatoire, random, hasard, au hasard, surprise   |

- **Messages dans le chat** (`apps/core-api/src/channel-points/dragon-chat.ts`, file de messages existante
  `cmd_steps`, la même que les refus Random Ban : **aucun déploiement du bot**) :
  - couleur appliquée → aucun message ;
  - couleur inconnue → « @pseudo, couleur invalide. Tes points ont été remboursés. » **seulement après** que Twitch a
    accepté le remboursement (CANCELED) ;
  - cooldown partagé → « @pseudo, délai du dragon en cours, prochain changement possible dans 3 min 20 s.
    … » ; Studio absent ou action expirée → « … (Studio du streamer absent). … » ; overlay non connecté dans OBS ou
    échec de Studio → « … (overlay du dragon non connecté dans OBS). … » ;
  - la fin dit le vrai résultat : « Tes points ont été remboursés. » (Twitch a accepté), « Le remboursement automatique
    a échoué : un modérateur va te rembourser. » (Twitch a refusé), « Remboursement non confirmé par Twitch : un
    modérateur va vérifier. » (pas de réponse du bot), « Un modérateur peut te rembourser tes points. » (récompense
    non créée par Raptoru) ;
  - **une ligne par rachat** (clé `dragon:cp:<id du rachat>`) quel que soit le chemin (réception, compte rendu de
    Studio répété, balayage, expiration, réponse de Twitch répétée, rachat redélivré) ; un test de Studio (simulation)
    n'écrit rien dans le chat ; « exécution inconnue » (la couleur a pu changer) : ni remboursement ni message.
  - Les messages partent seulement si la sortie chat réelle est active (comme Random Ban).
- **Cooldown partagé modifiable depuis la fiche de la récompense** (Studio › Récompenses Twitch › Couleur Dragon :
  « Cooldown partagé : 5 min » + « Modifier le cooldown… ») : c'est le réglage `dragon.cooldown_s` (route
  `POST /api/module-settings`, le même que la page Dragon), partagé entre les rachats et les achats en Jetons de
  l'extension. Le Core le relit à chaque achat et à chaque `viewer-state` (`cooldown_s`, `retry_after_ms`) :
  l'extension l'affiche à sa prochaine lecture, sans redémarrage.
- **Cooldown natif de Twitch : laissé coupé.** Le délai partagé du Core le remplace (un rachat refusé pour ce délai est
  remboursé) ; régler aussi celui de Twitch bloquerait les viewers sans tenir compte des achats de l'extension.

## 12. Modération et délais (09/12, développé, non validé par Antoni)

Code : `apps/core-api/src/modules/dragon-moderation.ts` (Core), `apps/studio/web/src/pages/moderation-dragon.ts`
(Studio › Modération › Autres modules › Dragon). Aucune migration : `module_state`, `module_activity`, `cp_*`.

**Un seul point de décision.** `takeDragonTurn` (un verrou `module:<ch>:dragon:lock:cooldown`) décide pour l'achat
de l'extension (`appliquer`) ET la récompense « Couleur Dragon ». Réglage `dragon.cooldown_mode` :

| Valeur                  | Mode            | Effet                                                                                 |
| ----------------------- | --------------- | ------------------------------------------------------------------------------------- |
| 0 (défaut, comme avant) | toute la chaîne | un changement à la fois, `dragon.cooldown_s` (300 s) pour tout le monde               |
| 1                       | par viewer      | chacun attend après son propre changement (clé `cd_<viewer_id>`) ; les autres passent |
| 2                       | aucun           | aucune attente                                                                        |

Prix (`dragon.prix`, 500 Jetons) et durée inchangés par défaut. Une demande refusée, en échec, expirée ou annulée rend
son tour (le délai de la chaîne et/ou celui du viewer) si aucun autre n'a été pris depuis. `viewer-state` ajoute
`cooldown_mode` (absent = global pour l'ancienne extension) ; `retry_after_ms` est celui du viewer qui lit. Le code
d'erreur reste `global_cooldown` dans tous les modes (l'extension publiée ne lit que `retry_after_ms`). La phrase de
chat de la récompense dit « délai du dragon en cours, prochain changement possible dans … » (vraie dans chaque mode).

**Actions des modérateurs** (`POST /v1/lab/modules/<ch>/dragon/admin/<action>`, motif obligatoire, opérateur et motif
dans le journal `module_activity` + audit ; les lectures ne sont pas journalisées) :

| Action                                           | Permission        | Rôle minimal | Effet                                                                                                                                                                           |
| ------------------------------------------------ | ----------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `historique` {viewer_id?, limit?}                | `viewer.read`     | modérateur   | les deux sources, du plus récent : viewer, date, palette ou couleur nommée, origine (extension / points / rejeu), montant et monnaie, statut, refus/échec, remboursement Twitch |
| `delais`                                         | `viewer.read`     | modérateur   | mode, durée, prix, délai de la chaîne restant, viewers en attente (mode par viewer)                                                                                             |
| `reset_delai` {viewer_id?, reason}               | `viewer.cooldown` | modérateur   | tous les délais, ou celui d'un viewer                                                                                                                                           |
| `annuler` {activity_id, reason}                  | `queue.cancel`    | modérateur   | demande en attente non prise par Studio : échec → Jetons rendus une fois, tour rendu ; `being_applied` si Studio la tient (30 s)                                                |
| `rejouer` {activity_id \| redemption_id, reason} | `refund`          | modérateur   | nouvelle demande gratuite (0 Jeton, aucun délai pris) que Studio applique comme un achat                                                                                        |
| `rembourser_points` {redemption_id, reason}      | `refund`          | modérateur   | les points d'un rachat « Couleur Dragon » rendus par Twitch (CANCELED), une fois par rachat, seulement pour une récompense créée par Raptoru (10/12)                            |

Remboursement : celui du socle (`POST /modules/<ch>/refund`, une fois, jamais par soi-même) pour les Jetons ; le
chemin existant Twitch (`redemptions/twitch/<id>/refund`) pour les points dans Studio, l'action `rembourser_points`
(même file d'actions Twitch, même clé unique par rachat) pour les modérateurs. Un viewer reçoit `forbidden` partout.

Tests : `apps/core-api/test/dragon-moderation.test.ts` (modes et simultanéité, croisement extension / points, tour
rendu, resets, annulation concurrente remboursée une fois, rejeu sans débit, historique, permissions viewer /
modérateur / Studio). Studio : section testée par typecheck seulement.

### 12.1 Modération depuis l'extension et fiches viewers (10/12, développé, non validé par Antoni)

- **Porte** : `POST /modules/v3/moderation/<module>/admin/<action>` (`moduleFacade` de `@raptoru/schemas`, la même
  pour le Core de Production et l'EBS du Lab) : équipe seulement (sinon `forbidden` avant le Core), module dont la
  politique de modération est visible, acteur = l'appelant vérifié (`via: 'extension'`). Le Core vérifie la permission
  de chaque action ; **une action sans permission (palettes, kit d'aperçu) est refusée depuis l'extension**, même au
  streamer (`host.ts`) : c'est la configuration de Studio.
- **Mêmes actions que Studio**, rien de nouveau côté règles : historique, délais, remise à zéro (tous ou un viewer),
  annulation, remboursement (Jetons : remboursement du socle ; points : `rembourser_points`), rejeu. Mode, durée et
  prix : affichés, réglés dans Studio seulement. Pas de blocage « Dragon seul » : le blocage « Tout Raptoru » de la
  console bloque déjà le Dragon (le socle ne connaît que celui-là).
- **Depuis l'extension, jamais sur soi** : `rejouer` et `reset_delai` de sa propre personnalisation → `self_moderation`,
  `rembourser_points` de son propre rachat → `self_refund` (même règle que le remboursement du socle).
- **Rejeu idempotent** : l'extension envoie une clé d'intention (`key`) par question ; une même clé renvoie le premier
  rejeu (vérifié sous le verrou du Dragon). L'historique n'affiche plus la ligne de journal de l'action « rejouer »
  (seules les demandes `replay_of`), et un rachat déjà validé sur Twitch n'est plus proposé au remboursement.
- **Extension** : `shared/dragon-moderation.js` (+ `modules/dragon/moderation.css`) s'inscrit par
  `registerModerationSection` : une ligne « Dragon » dans la console (présente quand le Core propose le Dragon), le
  bouclier de l'onglet Dragon y mène, et un **bloc Dragon dans la fiche viewer** (ses 5 dernières personnalisations, son
  délai en mode par viewer, les mêmes boutons ; rien quand il n'a jamais utilisé le Dragon). Nouveau point d'extension
  générique de la console : `def.viewer(...)` (bloc de fiche viewer d'une section). Motif tapé dans la section (pas de
  fenêtre du navigateur). Fenêtre, vidéo et compact (panneau 318 px, mobile) : les boutons d'une ligne passent dessous.
- **Studio** : la fiche viewer (`mod/mod.ts`) a le même bloc Dragon (`dragonModeration(viewerId)`).
- Tests : `dragon-moderation.test.ts` (refus viewer / non-modérateur sur chaque action, configuration refusée depuis
  l'extension, remboursement des points une fois même simultané, jamais le sien, récompense non gérée, Jetons rendus une
  fois quand deux remboursements et une annulation se croisent, rejeu une fois par clé), `ext-frontier.test.ts` (la porte
  de l'extension), `modules-host.integration.test.ts` (PostgreSQL réel, deux Core : annulation et remboursements en
  course, rejeu par clé), extension `test/dragon-moderation.test.js`.
