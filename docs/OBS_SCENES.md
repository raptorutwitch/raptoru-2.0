# Scènes OBS : capacités et scène Dofus

État au 09/12/2026 (branche `feat/scenes-caps`). Ce document décrit le registre des **capacités des scènes**, l'audit des
modules qui dépendent des scènes OBS, et la proposition de la future scène Dofus. Rien n'a été créé ni modifié dans OBS.

## 1. En bref

- Avant : quatre effets natifs (Creepy, BRB, FX Cam, Couleur Cam) comparaient le nom de la scène à l'antenne avec une
  liste écrite dans le code. Renommer une scène ou en créer une nouvelle les coupait sans prévenir.
- Maintenant : ils demandent au registre ce que la scène permet (webcam, jeu, effets…). Le registre se règle dans
  **Studio › Modules › Scènes OBS**, sans code.
- Le registre d'origine redonne **exactement** les anciennes listes (prouvé par des tests, module par module).
- Une scène absente du registre n'autorise **aucun** effet, comme avant pour un nom non prévu.
- La scène « Scène Dofus » est déjà déclarée. Elle reste inactive tant qu'OBS n'a pas de scène de ce nom exact.

## 2. Le registre

### 2.1 Capacités

| Capacité        | Libellé Studio | Sens                                                                                      | Lue par                   |
| --------------- | -------------- | ----------------------------------------------------------------------------------------- | ------------------------- |
| `webcam`        | Webcam         | La webcam « overlay cam shushu » est dans la scène.                                       | FX Cam, Couleur Cam       |
| `capture`       | Jeu / écran    | Une capture de jeu ou d'écran occupe la scène.                                            | BRB                       |
| `alerts`        | Alertes        | Informatif. Les alertes s'affichent là où leur source OBS est placée.                     | aucun module (voir § 3.3) |
| `webcamEffects` | Effets webcam  | FX Cam et Couleur Cam permis.                                                             | FX Cam, Couleur Cam       |
| `screenEffects` | Effets écran   | Creepy et BRB permis.                                                                     | Creepy, BRB               |
| `offGameplay`   | Hors gameplay  | Écran d'attente ou pause : coupe tous les effets ci-dessus, quelles que soient les cases. | les quatre                |

Règles de décision (`packages/schemas/src/scene-capabilities.ts`, `sceneAllows`) :

- **Creepy** : `effets écran` et pas `hors gameplay` ;
- **BRB** : `effets écran` et `jeu / écran` et pas `hors gameplay` (BRB fige l'image de la source « Écran ») ;
- **FX Cam**, **Couleur Cam** : `webcam` et `effets webcam` et pas `hors gameplay`.

### 2.2 Registre d'origine

| Scène            | Webcam | Jeu / écran | Alertes | Effets webcam | Effets écran | Hors gameplay | Effets permis                    |
| ---------------- | :----: | :---------: | :-----: | :-----------: | :----------: | :-----------: | -------------------------------- |
| Scène Fullscreen |   ✓    |      ✓      |    ✓    |       ✓       |      ✓       |               | Creepy, BRB, FX Cam, Couleur Cam |
| Scène Dessin     |   ✓    |      ✓      |    ✓    |       ✓       |      ✓       |               | Creepy, BRB, FX Cam, Couleur Cam |
| Scène PS5        |   ✓    |      ✓      |    ✓    |               |      ✓       |               | Creepy, BRB                      |
| Just Chatting    |   ✓    |             |    ✓    |               |      ✓       |               | Creepy                           |
| Waiting screen   |        |             |    ✓    |               |              |       ✓       | aucun                            |
| Scène Dofus      |   ✓    |      ✓      |    ✓    |       ✓       |      ✓       |               | Creepy, BRB, FX Cam, Couleur Cam |

- PS5 a la webcam, mais SAMMI n'y a jamais permis les effets webcam : la case reste décochée.
- Just Chatting a sa propre caméra (« Cam »), pas « overlay cam shushu » qui porte les filtres FX Cam et Couleur Cam.
- Scènes utilitaires d'OBS (« overlay cam shushu », « Creepy Effect », « Camera », « Alerte complète ») : non déclarées,
  donc aucun effet, comme avant.

### 2.3 Stockage et migration

- Fichier : `apps/studio/server/.runtime/scenes/scene-capabilities.json` (dossier de données de Studio), commun aux
  profils Lab et Production : il n'y a qu'un OBS. Format `{ "v": 1, "scenes": [ { "name": …, <6 booléens> } ] }`.
- Pas de fichier : registre d'origine, rien n'est écrit avant le premier « Enregistrer ». Aujourd'hui, Studio installé
  se comporte donc exactement comme avant.
- Un registre enregistré appartient au streamer : il n'est jamais fusionné avec de nouvelles valeurs d'origine.
- Une entrée sans une capacité (fichier d'une version plus ancienne) reçoit la valeur d'origine de cette scène, sinon la
  valeur « scène inconnue ». Une entrée illisible est ignorée et signalée sur la page ; le fichier n'est réécrit qu'au
  prochain enregistrement.
- Le registre est relu à chaque effet : une modification vaut pour l'effet suivant, sans redémarrage.

### 2.4 Page Studio « Scènes OBS »

- Une ligne par scène déclarée, un interrupteur par capacité, la colonne « Effets permis » calculée.
- État de chaque scène quand OBS est connecté : « À l'antenne », « Dans OBS », « Absente d'OBS : inactive ».
- Scènes d'OBS non déclarées : un bouton « + nom » les ajoute (toutes cases décochées).
- « Ajouter une scène » par son nom exact, même si elle n'existe pas encore dans OBS.
- « Enregistrer », « Annuler », « Valeurs d'origine » (avec confirmation).
- La page **lit** la liste des scènes d'OBS (`GetSceneList`) ; elle ne crée, ne renomme et ne modifie aucune scène.
- API (en-tête `x-raptoru-studio: 1`) : `GET /api/scenes`, `POST /api/scenes { scenes }`, `POST /api/scenes/reset`.

## 3. Audit : qui dépend des scènes

Scènes réelles relevées le 09/12/2026 (lecture seule via Studio, collection OBS « Twitch Dofus ») : Scène Fullscreen,
Scène Dessin, Just Chatting, Scène PS5, Waiting screen, et les scènes utilitaires overlay cam shushu, Creepy Effect,
Camera, Alerte complète.

### 3.1 Conditions sur le nom de la scène à l'antenne (remplacées)

| Module      | Où (avant)                                                                          | Condition avant                        | Maintenant                     |
| ----------- | ----------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------ |
| Creepy      | `apps/studio/server/src/interactions/creepy.ts` (`CREEPY.from`)                     | Fullscreen, Just Chatting, PS5, Dessin | `effets écran`                 |
| BRB         | `apps/studio/server/src/interactions/brb.ts` (`BRB.from`)                           | Dessin, Fullscreen, PS5                | `effets écran` + `jeu / écran` |
| FX Cam      | `packages/schemas/src/fx-cam.ts` (`FX_CAM.from`), `interactions/fx-cam.ts`          | Dessin, Fullscreen                     | `webcam` + `effets webcam`     |
| Couleur Cam | `packages/schemas/src/color-cam.ts` (`COLOR_CAM.from`), `interactions/color-cam.ts` | Dessin, Fullscreen                     | `webcam` + `effets webcam`     |

Les messages de refus et le reste du comportement (file d'attente Creepy, BRB unique, retours par `obs-reverts.json`)
sont inchangés.

### 3.2 Noms de scènes ou de sources utilisés comme cibles (inchangés)

Ce ne sont pas des conditions : le module agit sur une scène ou une source nommée, quelle que soit la scène à l'antenne.

| Module                                                | Où                                              | Ce qui est nommé                                                                                                 | Effet sur une nouvelle scène                                                                                                      |
| ----------------------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Creepy                                                | `interactions/creepy.ts`                        | scène « Creepy Effect » (bascule temporaire), source « Prowler Effect » dans « Alerte complète »                 | aucun : retour à la scène de départ, quelle qu'elle soit                                                                          |
| BRB                                                   | `interactions/brb.ts`                           | captures des sources « Écran » et « overlay cam shushu », coupure de « Micro » et « Musique Isolée »             | BRB fige « Écran » : sur une scène sans cette source, l'image figée n'est pas celle de la scène                                   |
| FX Cam, Couleur Cam                                   | `fx-cam.ts`, `color-cam.ts` (schémas)           | filtres de « overlay cam shushu », filtre « Raptoru — Couleur Cam » de « Overlay Shushu »                        | visibles seulement si la scène contient la webcam « overlay cam shushu »                                                          |
| Votekick, Random Ban (mute)                           | `votekick/mute-controller.ts`                   | micro « Micro », filtres « Votekick Zoom / Mute / Zoom Drive » de « overlay cam shushu »                         | le micro est coupé partout ; zoom et bandeau visibles seulement avec « overlay cam shushu »                                       |
| Récompenses (`obs_scene`, `obs_source`, `obs_filter`) | `channel-points/obs-actions.ts`                 | noms saisis par Antoni dans chaque règle de récompense                                                           | aucun ; une règle peut viser la nouvelle scène quand elle existe                                                                  |
| Chaos (sortie OBS, relais)                            | `chaos/obs-output.ts`, `chaos/obs-relay.ts`     | source gameplay choisie (aujourd'hui « Écran », DISPLAY1) ; relais curseur dans chaque scène où elle est visible | les scènes sont découvertes seules : la page Chaos signale le relais manquant dans une nouvelle scène qui montre « Écran »        |
| Bonk (cible Auto)                                     | `bonk-lab/obs-scene.ts`, `bonk-lab/obs-auto.ts` | aucun nom de scène : caméra détectée dans l'arbre de la scène à l'antenne (type de source, nom)                  | fonctionne si la webcam est dans la scène                                                                                         |
| Chatbox Raptoru                                       | `chatbox/settings.ts` (`SCENES`)                | 5 emplacements fixes (Just Chatting, Waiting screen, PS5, Fullscreen, Dessin), une source OBS chacun             | pas de condition ; une nouvelle scène réutilise une source existante (même emplacement) ou demande un emplacement de plus (§ 4.3) |
| Musique (overlay)                                     | `spotify/music-overlay-obs.ts`                  | sa scène isolée « Raptoru · Musique (overlay) », ajoutée à une scène sur un clic                                 | aucun                                                                                                                             |
| Alertes, Level Up, lecteur d'effets, Dragon, TTS      | sources navigateur                              | aucune scène                                                                                                     | s'affichent là où leur source est placée                                                                                          |
| Core                                                  | `apps/core-api/src/lab/rewards-catalog.ts`      | règle de démonstration Lab « Pause » (OBS fictif)                                                                | aucun ; le Core ne connaît pas les scènes                                                                                         |

### 3.3 Alertes

Aucun module ne filtre les alertes selon la scène. La scène « Alerte complète » (alertes, lecteur d'effets, Votekick,
Bonk, overlay Musique, TTS, Level Up…) n'apparaît dans la liste des éléments d'aucune scène : elle est probablement
affichée par un mécanisme global d'OBS (par exemple un « Downstream Keyer »). À confirmer par Antoni : si c'est le cas,
elle couvrira aussi la scène Dofus sans rien faire. La case « Alertes » du registre reste informative.

### 3.4 Textes laissés tels quels

Les descriptions des interactions dans l'éditeur de récompenses (`apps/studio/web/src/pages/rewards-model.ts`) disent
encore « Seulement depuis Fullscreen, Just Chatting, PS5 ou Dessin » / « depuis Dessin ou Fullscreen ». Elles restent
vraies avec le registre d'origine. Fichier d'une autre session (administration des récompenses) : non modifié. Les notes
de la page « Effets et lecteur » renvoient maintenant au registre.

## 4. La scène Dofus

### 4.1 Entrée du registre

« Scène Dofus » est déclarée comme une scène de jeu PC, comme « Scène Fullscreen » : webcam, jeu / écran, alertes,
effets webcam et effets écran ; pas hors gameplay. Raisons :

- c'est un jeu PC capturé avec la webcam « overlay cam shushu » : FX Cam, Couleur Cam et le zoom Votekick y ont leur support ;
- Creepy et BRB y ont le même sens que sur Fullscreen.

Tant qu'OBS n'a pas de scène nommée exactement « Scène Dofus », l'entrée ne fait rien. Si Antoni choisit un autre nom,
il le change dans Studio › Scènes OBS (ajouter le nouveau nom, retirer l'ancien), sans code.

### 4.2 Proposition de mise en page (à valider, rien n'est créé)

Objectif : le jeu en plein cadre, sans bordure ni mise à l'échelle, la webcam et les overlays hors de l'interface de
Dofus.

1. **Créer la scène en dupliquant « Scène Fullscreen »** (OBS : clic droit › Dupliquer), nommée exactement
   `Scène Dofus`. La duplication garde les **mêmes sources** (références) : filtres FX Cam, Couleur Cam, Votekick, Chaos
   et relais curseur continuent de marcher.
2. **Jeu : la source « Écran »** (capture de l'écran DISPLAY1), Dofus en plein écran ou fenêtré sans bordure en
   1920 × 1080 sur cet écran. Placement 0, 0, taille 1920 × 1080 (échelle 1, aucune déformation).
   - Pourquoi « Écran » plutôt qu'une nouvelle capture de fenêtre : Chaos (filtres OBS et relais) est réglé sur
     « Écran », et BRB fige l'image de « Écran ».
   - Variante : une « Capture de jeu » ou « Capture de fenêtre » de Dofus seulement (rien d'autre du bureau ne peut
     apparaître). Dans ce cas, choisir cette source comme source gameplay dans Studio › Chaos, et savoir que BRB
     figera toujours « Écran ».
3. **Webcam : la scène « overlay cam shushu »** (déjà dans Fullscreen), réduite et placée dans la zone que l'interface de
   Dofus laisse libre. À vérifier sur une capture réelle, en exploration **et** en combat : la barre du bas (chat, points
   de vie, sorts) et la timeline de combat ne doivent pas passer dessous. Point de départ proposé : coin supérieur droit,
   environ 384 × 216.
4. **Chatbox** : Dofus a déjà son chat en bas à gauche. Deux choix :
   - garder « Chatbox Raptoru — Fullscreen » (même emplacement que Fullscreen : 9, 374, 484 × 522), quitte à la masquer
     si elle couvre le jeu ;
   - ou demander un emplacement Chatbox « Dofus » dédié dans Studio (§ 4.3).
5. **À garder ou retirer** comme dans Fullscreen : « Sponso », « Cam 2 », « Texte (GDI+) », « ChatReact »,
   « Nuée de chauve souris » (Halloween), sources audio « Micro ». Choix d'Antoni.
6. **Alertes et overlays** : rien à faire si « Alerte complète » est globale (§ 3.3). Sinon, l'ajouter comme dans les
   autres scènes.

### 4.3 Ce qui n'est pas fait

- Aucun emplacement Chatbox « Dofus » : il faut d'abord choisir où la chatbox va sur Dofus. Ajout simple ensuite (une
  ligne dans `chatbox/settings.ts` et son emplacement par défaut).
- Aucune scène OBS créée, aucune source déplacée.

### 4.4 Étapes pour Antoni (avec GO, dans OBS)

1. Dupliquer « Scène Fullscreen » en `Scène Dofus` ; régler la webcam et les overlays (§ 4.2).
2. Studio › Modules › Scènes OBS : la ligne « Scène Dofus » passe à « Dans OBS ». Ajuster les cases si besoin.
3. Studio › Chaos › Diffusion OBS : si « Écran » est visible dans la nouvelle scène, le relais curseur y manque ;
   « Préparer » l'ajoute (geste habituel, aperçu et confirmation).
4. Essai hors live : passer sur la scène Dofus, tester FX Cam, Couleur Cam, Creepy, BRB (« Tester » des récompenses),
   vérifier la cible Auto du Bonk.

## 5. Ajouter une scène plus tard

1. Créer la scène dans OBS.
2. Studio › Scènes OBS : elle apparaît dans « Scènes d'OBS non déclarées » ; « + nom », cocher ce qu'elle offre,
   « Enregistrer ».
3. Si elle montre « Écran » : relais curseur Chaos (§ 4.4, étape 3).

Un nouveau module qui dépend de la scène ajoute un usage à `SceneUse` (`packages/schemas/src/scene-capabilities.ts`) et
le demande au registre ; jamais une liste de noms.

## 6. Production

- Studio seulement (serveur et page). Aucun changement du Core, du bot, de l'extension, de la base.
- Il faut une **release Studio** pour que Studio installé en profite. Sans fichier de registre, le comportement est
  identique à aujourd'hui.
