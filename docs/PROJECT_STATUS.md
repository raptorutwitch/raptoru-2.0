# État du projet Raptoru 2.0

**Relevé du 10/12/2026** (bilan global avant la V1 officielle). Production relevée en lecture seule le 10/12 à 09:05 UTC
(`node scripts/delivery/status.mjs` : Coolify, `/v1/ops/status`, releases GitHub, `build-info.json` du Studio
installé, `PUBLISHED`) ; site par `https://raptoru.fr/api/status`. Version précédente (22/11, complétée le 09/12) :
[archive/PROJECT_STATUS_2026-11-22.md](archive/PROJECT_STATUS_2026-11-22.md). Bilan détaillé et publication Twitch :
[BILAN_V1_2026-12-10.md](BILAN_V1_2026-12-10.md).

Ce qui vient d'un retour d'Antoni est marqué « (Antoni) ». Avant de vous fier à une version écrite ici, revérifiez-la
([REPRISE.md](REPRISE.md) § 4).

Documents liés : [REPRISE.md](REPRISE.md) · [ROADMAP.md](ROADMAP.md) (état de chaque module, seule source) ·
[ARCHITECTURE.md](ARCHITECTURE.md) · [INVENTAIRE_MODULES.md](INVENTAIRE_MODULES.md) ·
[INVENTAIRE_RELEASES.md](INVENTAIRE_RELEASES.md) · [DECISIONS_TECHNIQUES.md](DECISIONS_TECHNIQUES.md) ·
[README.md](README.md).

## 1. En une minute

Raptoru 2.0 est la plateforme de stream auto-hébergée du streamer Twitch `raptoru_` (identifiant 83603689), gérée par
Antoni. Le **Core** décide (données, Jetons, règles), le **bot `LeCroupier_`** parle à Twitch, **Raptoru Studio**
(Electron, PC d'Antoni) pilote OBS et les overlays, l'**extension Twitch** et **raptoru.fr** parlent aux viewers.
SAMMI est abandonné (20/10), WizeBot retiré (29/10). Le dépôt est **public** depuis le 28/10
([../SECURITY.md](../SECURITY.md)).

**Où on en est (10/12)** :

- Production à jour de `main` : Core **`ba422280`** (10/12, déployé par Antoni dans Coolify pendant le live du 09/12),
  bot `df3adb5e` (à jour : `main` ne lui apporte que des schémas partagés), Studio **0.1.51** publiée et installée.
- Extension : publique **`be1744e75f63`** (20/11) ; **69 commits** depuis, dont Casino, Interactions (Chaos, Bonk,
  Dragon) et modération ; ZIP candidat `bc11fc93a449` (inventaire validé) ; Hosted Test `388143f86d52` (09/12) utilisé
  en live. **La prochaine étape majeure est la publication Twitch de cette version = la V1 officielle**
  ([ROADMAP.md](ROADMAP.md) § 0).
- Derniers lots (08 → 10/12) : Dragon Overlay complet (rendu, palettes administrables, presets, modération Studio,
  récompense « Couleur Dragon », achats extension, ligne du Dock), Blackjack (Split d'As, fin de manche, émotes),
  scènes OBS (capacités par scène, « Scène Dofus »), Chatbox (vider, rafraîchir, vidage au début du live).

## 2. Statuts : ne jamais les confondre

| Statut                  | Ce qu'il signifie                                                               | Comment le vérifier                                                    |
| ----------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Commité                 | sur une branche, éventuellement locale                                          | `git log <branche>`                                                    |
| Sur `main`              | fusionné dans `origin/main`                                                     | `git branch -r --contains <sha>`                                       |
| Construit               | un artefact existe (ZIP, installateur)                                          | fichier + SHA-256 ([INVENTAIRE_RELEASES.md](INVENTAIRE_RELEASES.md))   |
| Publié                  | Studio : release publique ; extension : version approuvée et publiée par Twitch | releases `raptoru-studio-releases` ; console Twitch                    |
| Déployé                 | le Core ou le bot tourne sur ce commit                                          | `coolify-deploy.mjs status core\|bot`                                  |
| Installé                | Studio du PC sur cette version                                                  | `%LOCALAPPDATA%\Programs\Raptoru Studio\resources\app\build-info.json` |
| Activé                  | déployé **et** interrupteur, variable ou drapeau allumé                         | état du module dans Studio, variables Coolify (noms seulement)         |
| Hosted Test             | extension visible des seuls testeurs déclarés                                   | console Twitch (Antoni)                                                |
| Test automatique réussi | vitest, Playwright, CI                                                          | ne vaut **jamais** validation                                          |
| **Validé**              | **testé à la main par Antoni**                                                  | une trace écrite (document, message)                                   |
| Testé en live           | utilisé pendant un vrai live                                                    | trace écrite datée                                                     |

## 3. Environnements et versions (relevé du 10/12/2026, 09:05 UTC, sauf mention)

| Élément                            | Version                                                                                                                                                | Source du relevé                                         | Retour arrière                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `origin/main`                      | `ba422280` (PR #165), CI verte                                                                                                                         | `delivery/status.mjs`                                    | —                                                                                   |
| Core `raptoru-core` (Coolify, VPS) | **`ba422280`** (Dragon dans le Dock), déployé par Antoni le 09/12 vers 20:30 UTC (SHA épinglé dans Coolify, [OPERATIONS.md](OPERATIONS.md) § 3) ; sain | Coolify + `/v1/ops/status`                               | `bc11fc93` (`deploy core bc11fc93a4495a8e610f8a31a57d348219faf836 --rollback --go`) |
| Bot `raptoru-bot` (Coolify, VPS)   | **`df3adb5e`** (22/11), `CHATBOX_RELAY=true`, un seul bot actif                                                                                        | idem                                                     | `2c04a5db`                                                                          |
| Base PostgreSQL 17                 | sauvegarde Coolify quotidienne 04:00 UTC sur le VPS (dernière réussie relevée : 09/12) ; **copie hors VPS la plus récente : 07/11**                    | `coolify-deploy.mjs status`, disque                      | [BACKUPS.md](BACKUPS.md)                                                            |
| Studio (PC)                        | **0.1.51** publiée le 09/12 (Latest) et installée (`bc11fc93`)                                                                                         | releases GitHub, `build-info.json`                       | réinstaller 0.1.50 (Dragon : anciens noms seulement)                                |
| Site raptoru.fr                    | `74f7542`                                                                                                                                              | `raptoru.fr/api/status` le 10/12                         | redéployer `542b1f2`                                                                |
| Extension **publique**             | **`be1744e75f63`** (prouvée par Antoni le 20/11)                                                                                                       | `apps/twitch-extension/PUBLISHED`                        | console Twitch                                                                      |
| Extension **Hosted Test**          | `388143f86d52` téléversée par Antoni le 09/12 (avant le lot du soir)                                                                                   | [REPRISE.md](REPRISE.md) § 0                             | —                                                                                   |
| Extension **prête**                | ZIP `raptoru-live-PRODUCTION-bc11fc93a449-depuis-be1744e-69-commits-shell-v2.zip`, SHA-256 `38446ff2…67f56ead`, inventaire `2d3816a8bac5` validé       | `Worktrees\agent\…\release\`                             | —                                                                                   |
| Drapeaux du Core                   | `CASINO_EXTENSION=on`, `MUSIC_HUB_EXTENSION=on`, `CHAOS_EXTENSION=on` (27/11) ; réglages `dragon.enabled` 1, `chaos.enabled` **à relever dans Studio** | API Coolify (20/11, 27/11), Studio                       | `off` + redémarrage (GO)                                                            |
| OBS                                | **33.0.1**, plugins réparés le 10/11, SE.Live désactivé ; « Scène Dofus » ajoutée le 09/12                                                             | [OBS_ENVIRONNEMENT.md](OBS_ENVIRONNEMENT.md)             | § 4 de ce document                                                                  |
| Staging `raptoru-core-staging`     | version non revérifiée                                                                                                                                 | —                                                        | —                                                                                   |
| Lab                                | Core local réel, base Docker, `%APPDATA%\Raptoru Studio Lab` ; jamais la Production                                                                    | [GUIDE_LAB.md](studio-refonte/architecture/GUIDE_LAB.md) | —                                                                                   |

**Checkout principal** `C:\Users\Antoni\Documents\Raptoru 2.0` : dossier de données du Studio installé, sur `main`
local `11ffe3f9`, très en retard ; conduite à tenir : [REPRISE.md](REPRISE.md) § 3.

## 4. Composants et communication

[ARCHITECTURE.md](ARCHITECTURE.md) : composants, flux, frontières de confiance, ports. Code par module :
[INVENTAIRE_MODULES.md](INVENTAIRE_MODULES.md).

## 5. Fonctionnalités

L'état de chaque module (développé, livré, validé, problèmes, reste, maturité) se lit dans
**[ROADMAP.md](ROADMAP.md) § 1**, seule source de ces états.

| Catégorie                                           | Contenu                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **En Production et utilisées**                      | économie canonique (Wallet, Jetons, Daily, fidélité, présence) · Commandes V2.1 · modération D4 · Tombola · Jeu des mots · Roulette, Slot, Duel (chat) · Soundboard (+ ajout depuis Studio) · TTS · Bonk · alertes V2 · récompenses et effets · Random Ban et Mini-jeux V5 · Roue du Sub V3 · Caution · Votekick V2 · Spotify V2 · Music Hub · Dock OBS · progression et Level Up V2 · mini-profil · Chatbox Raptoru · Dragon Overlay · Studio |
| **En Production, pas encore publics (Hosted Test)** | Casino V1 (4 jeux) · Interactions de l'extension (Chaos V2, Bonk, Dragon) · modération dans l'extension                                                                                                                                                                                                                                                                                                                                        |
| **Déployées mais éteintes ou vides**                | défis (`CHALLENGES_ENGINE` off) · catalogue cosmétique sans contenu · Halloween (fermé le 02/11)                                                                                                                                                                                                                                                                                                                                               |
| **Lab uniquement**                                  | Coffre mystère, Objectif de soirée (§ 3.4) ; Chaudron des subs (PR #47, saisonnier)                                                                                                                                                                                                                                                                                                                                                            |
| **Suspendu / en pause**                             | personnalité IA de LeCroupier_ · Le Panthéon · étude Collection                                                                                                                                                                                                                                                                                                                                                                                |

## 6. Travaux récents (22/11 → 10/12)

| Date     | Événement                                                                                                                                                                                                                                        | Preuve                                                                                             |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| 10/12    | Bilan global avant la V1 officielle ; ligne Dragon du Dock acceptée par Antoni                                                                                                                                                                   | [BILAN_V1_2026-12-10.md](BILAN_V1_2026-12-10.md)                                                   |
| 09/12    | Core `bc11fc93` (17:04 UTC) puis `ba422280` (Antoni, Coolify, en live) ; Studio 0.1.48 → 0.1.51 ; Dragon en service (palettes, presets, modération, « Couleur Dragon ») ; Blackjack ; scènes OBS ; Chatbox ; achats Dragon réels pendant le live | [REPRISE.md](REPRISE.md) § 0, [DRAGON_OVERLAY.md](DRAGON_OVERLAY.md)                               |
| 08/12    | Dragon Overlay : rendu final validé dans le vrai OBS (Antoni) ; personnalisation ; PR #141–#146                                                                                                                                                  | [DRAGON_OVERLAY.md](DRAGON_OVERLAY.md) § 10–11                                                     |
| 07–08/12 | Audit et réparation du PC (hors dépôt)                                                                                                                                                                                                           | `Documents\Audit PC 2026-12-07\BILAN-FINAL.md`                                                     |
| 27/11    | Chaos V2 lot 2 (achats réels au Core, mode public prêt), Studio 0.1.45 → 0.1.47, Dock Chaos, chaîne de livraison standard (CI construit le ZIP)                                                                                                  | [chaos/DEPLOIEMENT_CHAOS.md](chaos/DEPLOIEMENT_CHAOS.md), [CICD.md](CICD.md) § 0                   |
| 23–24/11 | Soundboard : ajout de sons depuis Studio ; Casino densité mobile ; écran blanc du Casino sur téléphone corrigé et **validé sur téléphone** (Antoni)                                                                                              | [SOUNDBOARD.md](SOUNDBOARD.md), [extension/BANC_MOBILE_TWITCH.md](extension/BANC_MOBILE_TWITCH.md) |
| 22/11    | Chatbox en service (Core + bot `df3adb5e`, Studio 0.1.43) ; Casino : réactions, échelle uniforme, correctif mobile                                                                                                                               | [CHATBOX.md](CHATBOX.md) § 12, [CASINO.md](CASINO.md)                                              |

Avant le 22/11 : [archive/PROJECT_STATUS_2026-11-22.md](archive/PROJECT_STATUS_2026-11-22.md) § 6.

## 7. Tests et validations

- **Tests automatiques** : CI de `main` verte sur `ba422280` (quality, core, e2e, images). Instables connus (une
  relance, jamais une régression) : `commands-v21.e2e` (4e son), `music-hub` / `music-overlay` / `dock.test`
  (EADDRINUSE), `progression-v2-level-up` ; plantage vitest Windows 0xC0000409 sous charge.
- **Validations écrites d'Antoni depuis le 22/11** : Chaos V2 moteur (chaos.11, 26/11) ; Casino sur téléphone
  Android (24/11) ; rendu Dragon dans son OBS (08/12) ; inventaires `094c4c52508f` (27/11), `47634d23be48` (08/12),
  `2d3816a8bac5` (09/12, GO écrit du mandat) ; ligne Dragon du Dock (10/12).
- **Testé en live sans validation écrite** : achats Dragon par l'extension (09/12, Production) ; Blackjack en Hosted
  Test ; Chatbox.
- **Jamais validé** : palettes, presets et modération Dragon ; émotes et Split d'As du Blackjack 09/12 ; Chaos acheté
  par de vrais viewers ; iPhone ; parcours payant complet de Music Hub ; recette d'usage de Studio.

Avant : [archive/PROJECT_STATUS_2026-11-22.md](archive/PROJECT_STATUS_2026-11-22.md) § 7.

## 8. Bugs importants corrigés récemment

- Dragon : couleur non appliquée → points et tour rendus (PR #148) ; rejouer une demande reprend sa palette figée
  (PR #163) ; coutures et saccades dans OBS (PR #142–#144).
- « Changer le coût » des récompenses dans Studio (`window.prompt` absent d'Electron, PR #157).
- Chatbox : anciens messages renvoyés à chaque rechargement de source (PR #154).
- Casino : écran blanc dans l'application Twitch du téléphone (PR #129).

## 9. Problèmes ouverts

| Domaine      | Problème                                                                                                                           | Référence                                              |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Données      | **copies de la base hors VPS manuelles, la dernière date du 07/11** ; données de Studio sauvegardées seulement avant une opération | [BACKUPS.md](BACKUPS.md)                               |
| Extension    | 69 commits non publiés ; revue Twitch à passer ; iPhone jamais prouvé                                                              | [BILAN_V1_2026-12-10.md](BILAN_V1_2026-12-10.md) § 4   |
| Exploitation | « Redeploy » dans Coolify relance le SHA épinglé, pas `main` ; secret GitHub `COOLIFY_URL` peut-être encore sur l'ancienne adresse | [OPERATIONS.md](OPERATIONS.md) § 3, [CICD.md](CICD.md) |
| OBS          | source `Navigateur web 2` avec une ancienne clé TTS (O10) ; fenêtres plein écran si Halloween « Overlay actif »                    | [OBS_ENVIRONNEMENT.md](OBS_ENVIRONNEMENT.md)           |
| Studio       | finitions (fenêtre réduite, notifications) ; versions de test qui bloquent la mise à jour automatique                              | [ROADMAP.md](ROADMAP.md) § 2.2                         |
| Dépôt        | 8 PR ouvertes d'octobre dépassées ; ~170 branches distantes ; checkout principal très en retard                                    | [CLEANUP_LATER.md](CLEANUP_LATER.md)                   |
| Héritage     | idées classées le 10/12 : clos, contenu, chantiers futurs, secondaires, à clarifier, abandonnés                                    | [ROADMAP.md](ROADMAP.md) § 3                           |

## 10. Décisions durables

[DECISIONS_TECHNIQUES.md](DECISIONS_TECHNIQUES.md) ; décisions de module : [ROADMAP.md](ROADMAP.md) § 5.

## 11. Sauvegardes et retour arrière

[BACKUPS.md](BACKUPS.md) ; OBS : [OBS_ENVIRONNEMENT.md](OBS_ENVIRONNEMENT.md) § 4 ; Core et bot :
[OPERATIONS.md](OPERATIONS.md) § 4 ; Studio et extension : [INVENTAIRE_RELEASES.md](INVENTAIRE_RELEASES.md).

## 12. Ce qui demande encore Antoni

1. **Publication V1 de l'extension** ([ROADMAP.md](ROADMAP.md) § 0) : décider la feuille de route V1, téléverser le
   ZIP final en Hosted Test hors live, recette PC + téléphones, soumission, Release.
2. **Copie de la base hors VPS** (clic « Download » dans Coolify, [BACKUPS.md](BACKUPS.md) § 2) : la dernière date du
   07/11.
3. **Validations** : palettes, presets et modération Dragon ; Blackjack du 09/12 ; scène Dofus (webcam, chatbox).
4. **Décisions** : fermeture des PR d'octobre ; idées à clarifier de [ROADMAP.md](ROADMAP.md) § 3.5 ; contenus (défis,
   cosmétiques, commandes sonores : § 3.2).
5. **OBS et poste** : source `Navigateur web 2` (O10) ; Halloween « Overlay actif ».

## 13. Prochaine priorité

**V1 officielle** : lot des bloquants de la revue Twitch, puis Hosted Test et soumission
([ROADMAP.md](ROADMAP.md) § 0, [BILAN_V1_2026-12-10.md](BILAN_V1_2026-12-10.md)).
