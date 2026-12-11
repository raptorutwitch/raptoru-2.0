# Inventaire des versions, déploiements et archives

Relevé du **10/11/2026**, lecture seule.

- Core et bot : `node scripts/coolify-deploy.mjs status core|bot`.
- Studio : étiquettes Git `studio-v*`, dépôt public `raptorutwitch/raptoru-studio-releases`, `build-info.json` de
  l'installation.
- Extension : empreintes SHA-256 **recalculées** sur les fichiers.

Aucune archive n'a été créée, copiée ni versionnée. Les ZIP **ne vont jamais dans Git**.

Les 7 statuts à ne pas confondre : sur `main` → construit → publié → déployé → activé → vérifié en test → **testé en
live**. Seul « validé par Antoni » vaut validation ([PROJECT_STATUS.md](PROJECT_STATUS.md) § 2).

## 0 quater. Audit Casino, 11/12/2026 (fait foi sur les livraisons qui suivent)

GO écrit d'Antoni (mandat du 11/12 : machine à émotes, correctifs Blackjack, historique des cartes ; « Je valide
l'inventaire et te donne toutes les autorisations de livraison nécessaires »).

| Élément         | Valeur                                                                                                                                                                                                                                                                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Core            | **`837f44c7`** (PR #177 : cartes et naturels du Blackjack enregistrés, mise de la machine à émotes = 1 % du solde de 1 000 à 10 000, gain d'un tour ×500), déployé le 11/12 à 13:18–13:20 UTC hors live (déploiement `xi1xiwrtontcsavd2msjrij2`, sans migration) ; retour : `170324c5`. Limites relues en Production : 20 / 10 000 / 1 000 / 1 % / ×500 |
| Bot             | `df3adb5e`, inchangé                                                                                                                                                                                                                                                                                                                                    |
| Studio          | **0.1.54** publiée le 11/12 (`65c61ae1` = `837f44c7` + correctif du test chatbox-host, PR #178 ; workflow `48803270576`, après deux échecs de tests Windows instables sans rien publier) : quatre réglages de la machine à émotes et son RTP) ; installée : 0.1.51 jusqu'au clic d'Antoni                                                               |
| Prête à publier | `raptoru-live-PRODUCTION-837f44c72c55-depuis-be1744e-87-commits-shell-v2.zip`, SHA-256 `40164baf0764296247aa808b4e625ed7559b59711cb1af0d835dde0ac84d33d7`, inventaire `dce832faf8c4` validé (87 commits) ; dans `Worktrees/agent/apps/twitch-extension/release/`. Remplace `6b71ef89c091`                                                               |

## 0 ter. Rebranding de l'extension, 10/12/2026 soir

GO écrit d'Antoni (mandat « Dernière passe ergonomique avant livraison »).

| Élément         | Valeur                                                                                                                                                                                                                                                                                             |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Core            | **`170324c5`** (favoris des viewers, modération Chaos depuis l'extension, long-poll du Jeu des mots), déployé le 10/12 à 17:18–17:20 UTC hors live (déploiement `tbmpzwfus3tatsruxmxtobyb`, sauvegarde faite juste avant la migration `20261210130000_ext_viewer_favorites`) ; retour : `454991c8` |
| Bot             | `df3adb5e`, inchangé (il ne lit pas `module-facade.ts`)                                                                                                                                                                                                                                            |
| Studio          | **0.1.53** publiée (`170324c5`) ; installée : 0.1.51 jusqu'au clic d'Antoni                                                                                                                                                                                                                        |
| Prête à publier | `raptoru-live-PRODUCTION-6b71ef89c091-depuis-be1744e-84-commits-shell-v2.zip`, SHA-256 `792bf346489f2ed904f83a0bd4a12472c6523263336deeb5fed057bea1d90d76`, inventaire `ad015cb4c63b` validé (84 commits) ; dans `Worktrees/agent/apps/twitch-extension/release/`. Remplace `4b5064476488`          |

## 0 ter (a). Livraison du 10/12/2026 soir

GO écrit d'Antoni (mandat « Livraison finale de la consolidation et préparation du rebranding »).

| Élément            | Valeur                                                                                                                                                                                                                                                                                                                                                            |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Core               | **`454991c8`** (Jeu des mots dans l'extension, modération Dragon ; sans migration), déployé le 10/12 de 13:04 à 13:06 UTC, hors live (déploiement `lyrcivjtcvx0tqpos2j2ghfg`, santé et SHA vérifiés) ; retour : `ba422280`                                                                                                                                        |
| Bot                | `df3adb5e`, inchangé (`main` ne change que `module-facade.ts`, que le bot ne lit pas)                                                                                                                                                                                                                                                                             |
| Studio             | **0.1.52** publiée le 10/12 13:16 UTC (`454991c8`, workflow `48552702191` : installateur Windows, mise à jour testée, publication publique) ; installée : 0.1.51 jusqu'au clic d'Antoni                                                                                                                                                                           |
| Site raptoru.fr    | **`581e0017`** (PR #117 : kit de création des cosmétiques, documentation ; aucun écran public ne change), déploiement automatique Coolify 13:07 UTC terminé, `/api/status` vérifié                                                                                                                                                                                |
| Extension publique | `be1744e75f63` (20/11), inchangée                                                                                                                                                                                                                                                                                                                                 |
| Prête à publier    | `raptoru-live-PRODUCTION-4b5064476488-depuis-be1744e-72-commits-shell-v2.zip` (construit depuis `main` `4b506447` = Core `454991c8` + aperçu et docs), SHA-256 `be8843e214cc20422356b352268b8c258a5997345464f9d1f2ab861531d412f8`, inventaire `e11904e45c28` validé ; dans `Worktrees/agent/apps/twitch-extension/release/`. Remplace `bc11fc93a449` (69 commits) |

## 0 bis. Relevé du 10/12/2026 (fait foi sur le § 0)

| Élément               | Valeur                                                                                                                                                                                             |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Core                  | `ba422280` (PR #165, Dragon dans le Dock), déployé par Antoni dans Coolify le 09/12 pendant le live ; avant : `bc11fc93` (09/12 17:04 UTC), `64d45299`, `1e472647`, `7d51c0c8`, `d4db9d0f` (09/12) |
| Bot                   | `df3adb5e` (22/11), inchangé                                                                                                                                                                       |
| Studio                | **0.1.51** publiée et installée (09/12, workflow `48356545042`) ; 0.1.50, 0.1.49, 0.1.48 publiées le 09/12 ; 0.1.45 → 0.1.47 le 27/11                                                              |
| Extension publique    | `be1744e75f63` (20/11), inchangée                                                                                                                                                                  |
| Extension Hosted Test | `388143f86d52` téléversée par Antoni le 09/12 ; avant : `30c1775e245b` (27/11, téléversement non tracé), `2e2eaf3ae34a` (20/11)                                                                    |
| Prête à publier       | `raptoru-live-PRODUCTION-bc11fc93a449-depuis-be1744e-69-commits-shell-v2.zip`, SHA-256 `38446ff20f4c9ba31a572d5d0be0cf9103bacd6f202612bfbd18140867f56ead`, inventaire `2d3816a8bac5` validé        |

## 0. Relevé du 22/11/2026 (Core, ZIP prêt ; le reste au 20/11 ; fait foi sur les tableaux plus bas, restés au 10/11)

| Élément                 | Valeur                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Core                    | `df3adb5e` (PR #118, Chatbox), déployé le 22/11 14:10 UTC ; avant : `a94d1081` (PR #111, Casino, 22/11 00:39 UTC), `1f05b97c` (PR #94, 20/11), `18a4b048` (Casino V1), `2c04a5db` (16/11)                                                                                                                                                                                                                                                                                                                                                                    |
| Bot                     | `df3adb5e` (22/11, `CHATBOX_RELAY=true`) ; avant : `2c04a5db` (16/11)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Studio                  | **0.1.43 publiée le 22/11** (workflow `45031697021`, Chatbox) ; 0.1.42 (workflow `44767214343`) installée jusqu'à la mise à jour ; 0.1.41 (Casino, workflow `44689178516`) ; 0.1.40 et 0.1.39 (Roue V3, 16/11)                                                                                                                                                                                                                                                                                                                                               |
| Chatbox (22/11)         | **en service masquée** : Core et bot `df3adb5e`, Studio 0.1.43 publiée, 5 sources OBS ajoutées masquées ; essai en live et bascule sur GO d'Antoni (CHATBOX.md § 12.2)                                                                                                                                                                                                                                                                                                                                                                                       |
| Extension publique      | `be1744e75f63` (`raptoru-live-PRODUCTION-be1744e75f63-depuis-0bf7907-95-commits-shell-v2.zip`, SHA-256 `1e60fa0b…72375`), prouvée par Antoni le 20/11                                                                                                                                                                                                                                                                                                                                                                                                        |
| Extension Hosted Test   | dernier téléversement tracé (20/11) : `raptoru-live-PRODUCTION-2e2eaf3ae34a-depuis-be1744e-8-commits-shell-v2.zip`, SHA-256 `df177a480eb00bc01901316aa077a9c03893fe3a5f70c9858debadc6f1436868`, inventaire `INVENTAIRE-298e940290ab.md` validé (PR #93) ; non soumise                                                                                                                                                                                                                                                                                        |
| Emplacement des ZIP     | `C:\Users\Antoni\Documents\Raptoru 2.0 - Worktrees\agent\apps\twitch-extension\release\` (hors Git)                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Prête à publier (22/11) | `raptoru-live-PRODUCTION-d09fd03aa844-depuis-be1744e-20-commits-shell-v2.zip`, SHA-256 `1ec79c2adc15c242f66da51d226726fd9ef9abd381d6b753f8734d8b66d76039` ; source `d09fd03a` (= `main` `a94d1081` + l'inventaire), extension identique à `2411c992b26b` (post-live Casino, PR #99 à #115), 20 commits depuis `be1744e` ; inventaire `INVENTAIRE-2411c992b26b.md` **validé par Antoni le 22/11** ; écrite et vérifiée, **non téléversée** (Antoni : Hosted Test). Remplace `76875d47e728`. Core `a94d1081` déployé : tables et réactions actives avec ce ZIP |

## 1. Core et bot (Coolify, VPS)

| Date (UTC)      | Core                   | Bot               | Contenu                                                                                                                         | Statut                                                                                                                                              |
| --------------- | ---------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| **11/11 11:24** | **`052ab2e`** (PR #64) | —                 | passe post-live : Portefeuille, `!addpoints` / `!removepoints`, `!wallet` unifié, Musique dans la modération ; aucune migration | **déployé, sain** (déploiement `xtugwkjyb0f9mnrpy5bfz98e`, 125 s) ; retour : `deploy core bbce1048a0783cc1bdbb9a2ca86fb1769ce01872 --rollback --go` |
| 10/11 05:08     | `bbce104` (PR #61)     | —                 | Music Hub : progression du skip payant réglable                                                                                 | **déployé, sain** (`/health`, `/ready`) ; aucune migration                                                                                          |
| 10/11 02:31     | `900637f` (PR #59)     | —                 | audit de fiabilité, Music Hub (fermé par défaut), migration `20261122130000_music_hub.sql` (sauvegarde de la base à 02:30:59)   | remplacé                                                                                                                                            |
| **10/11 02:35** | —                      | **`900637f`**     | compatibilité (le bot ne lit pas les changements de `bbce104`)                                                                  | **déployé, sain**, bail actif                                                                                                                       |
| 07/11 18:58     | `1b25f30` (PR #56)     | `1b25f30` (19:02) | Opération Coulisses, 5 migrations                                                                                               | point de retour arrière                                                                                                                             |
| 04/11 01:45     | `8a897a5`              | —                 | raptoru.fr lots 1–5                                                                                                             | historique                                                                                                                                          |
| 31/10 13:02     | `8b2189e`              | —                 | Halloween (attente entre screamers)                                                                                             | historique                                                                                                                                          |
| 27/10           | —                      | `4ba9243`         | Random Ban V3                                                                                                                   | historique                                                                                                                                          |

- **Activé** : `MUSIC_HUB_EXTENSION=on` depuis le 10/11 au soir (auparavant `testers:…`).
- **Retour arrière** :
  - Core : `node scripts/coolify-deploy.mjs deploy core 900637f2b000cd9531970452cf11342876befe82 --rollback --go`. La
    migration reste : elle est additive.
  - Plus loin : `1b25f30`, voir [RELEASE_2026-11-10.md](RELEASE_2026-11-10.md) § 5.

## 2. Raptoru Studio

| Version         | Commit                | Publiée (UTC) | Statut                                                                                                                                                                                                                                                  |
| --------------- | --------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **0.1.30**      | `052ab2e`             | 11/11 11:32   | **publiée** (workflow run 43011771406 : mise à jour 0.1.29 → 0.1.30 testée, 8 fichiers utilisateur identiques ; re-téléchargement anonyme identique) ; **pas encore installée** ; passe post-live (Musique dans la modération native, « Portefeuille ») |
| 0.1.29          | `bbce104`             | 10/11 05:18   | installée sur le PC (`build-info.json` : `0.1.29`, `bbce104`, construite à 05:14:50) ; clignotement du lecteur, confirmations Spotify, réglages du skip                                                                                                 |
| 0.1.28          | `900637f`             | 10/11 03:09   | installée puis remplacée ; publiée au 2ᵉ essai (nettoyage `alerts-se` sous Windows)                                                                                                                                                                     |
| 0.1.27          | `13ed6e8`             | 07/11 22:22   | Dock sans les tests de Studio                                                                                                                                                                                                                           |
| 0.1.26          | `1b25f30`             | 07/11 19:17   | Coulisses (installateur sauvegardé)                                                                                                                                                                                                                     |
| 0.1.25          | `8a897a5`             | 04/11         | installateur sauvegardé                                                                                                                                                                                                                                 |
| 0.1.18 → 0.1.24 | `7223b0a` → `8b2189e` | 29–31/10      | période Halloween                                                                                                                                                                                                                                       |

- Une publication ne prouve pas l'installation : Studio ne s'installe jamais seul (Antoni : « Rechercher une mise à
  jour »).
- Installateurs de retour arrière gardés : 0.1.25 et 0.1.26 ([BACKUPS.md](BACKUPS.md)). Pas de copie locale de 0.1.27
  et 0.1.28 ; ils sont dans les releases publiques.

## 3. Extension Twitch « Raptoru Live »

### 3.0 Nouvelle archive du 16/11 : **construite, à téléverser en Hosted Test par Antoni**

**`raptoru-live-PRODUCTION-be1744e75f63-depuis-0bf7907-95-commits-shell-v2.zip`**

| Champ        | Valeur                                                                                                                                                                                     |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Emplacement  | `C:\Users\Antoni\Documents\Raptoru 2.0 - Worktrees\agent\apps\twitch-extension\release\` (avec son `.sha256`) ; les ZIP ne vont jamais dans Git                                            |
| SHA-256      | `1e60fa0b9b4e6d9a51faf65f0b921b1bc8c3ce1f53d13df070e9538336b72375` (recalculé après l'emballage, identique au `.sha256`)                                                                   |
| Taille       | 12 984 643 octets, 2 160 fichiers, construite le 16/11                                                                                                                                     |
| Source       | `be1744e7` (branche `release/extension-a971386f`, fusionnée dans `main`) ; dernier commit de l'extension `a971386f` ; `buildId` `production-be1744e75f63-2026-11-16` ; shell **v2**        |
| Serveur      | `https://core.raptoru.fr/v1/ext` (seule URL du `runtime-config.js` ; aucun module `lab-modules` dans l'archive)                                                                            |
| Inventaire   | `INVENTAIRE-a971386f8c8d.md` : 95 commits depuis `PUBLISHED` = `0bf7907` (présumé) ; **« Validé par Antoni : oui » écrite par Antoni le 16/11** ; embarquée en `build-inventory.txt`       |
| Contenu      | mini-profil viewer, Level Up V2 (« Mon niveau »), Commandes V2.1 (« Mes commandes modifiables »), Mini-jeux V5 (Random Ban), passe post-live du 11/11, Music Hub et tout le socle shell v2 |
| Hors archive | le casino (machine à sous, roulette) : prototype local hors du dépôt, à la demande d'Antoni (« sans les nouveaux modules »)                                                                |
| Prérequis    | Core avec Commandes V2.1 et le mini-profil : vérifié le 16/11 (Core `2c04a5db` ; `/v1/ext/commands/mine` répond 401 sans session, la route existe)                                         |
| Reste        | Antoni : téléverser en Hosted Test (jamais activé pendant un live), essayer sur un compte testeur, puis soumettre à la revue Twitch ; après approbation, corriger `PUBLISHED`              |

Procédure de remplacement des fichiers Hosted Test : [extension/TWITCH_SUBMISSION_2026-11-10.md](extension/TWITCH_SUBMISSION_2026-11-10.md) § 7.
Inventaires non validés remplacés par celui-ci : `7355c44acce2`, `4799eb697eee`, `bb8700814939`.

### 3.1 Référence actuelle

**Dernière archive complète connue : `raptoru-live-PRODUCTION-bbce1048a078-depuis-0bf7907-72-commits-shell-v2.zip`**

| Champ                        | Valeur                                                                                                                                                                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Emplacement                  | `C:\Users\Antoni\Documents\Raptoru 2.0 - Worktrees\music-finish\apps\twitch-extension\release\` (avec son fichier `.sha256`)                                                                                                               |
| SHA-256 (recalculé le 10/11) | `80bdab0045f326d2ab55295ee4d4a242f8eb0eef355ed35af418c15b899f9f5b`, identique au rapport de livraison                                                                                                                                      |
| Taille                       | 12 814 888 octets, construite le 10/11 vers 05:52                                                                                                                                                                                          |
| Source                       | `bbce104` sur `main` (commit de l'extension le plus récent dans l'archive : `86646df`) ; `buildId` `production-bbce1048a078-2026-11-10` ; shell **v2** ; serveur `https://core.raptoru.fr/v1/ext`                                          |
| Écart                        | 72 commits de l'extension depuis `PUBLISHED` = `0bf7907` (**présumé, non prouvé**)                                                                                                                                                         |
| Inventaire                   | `apps/twitch-extension/release-inventory/INVENTAIRE-86646df01d29.md` sur `main` (PR #62), ligne « Validé par Antoni : oui » ajoutée sur sa réponse du 10/11                                                                                |
| Contenu                      | Music Hub (13 commits), audit de fiabilité du 09/11 (double débit, session, TTS), socle Extension Next (shell v2, garde écran gris, chargement à la demande), Soundboard compact, etc. Détail dans l'inventaire                            |
| Statut Twitch                | **téléversée en Hosted Test par Antoni** (son retour du 10/11, non vérifiable par un agent), à la place des fichiers du ZIP `5ee8623`. **Non soumise, non publique.** La version publique est inchangée                                    |
| Prérequis                    | Core ≥ `bbce104` pour le texte de progression du skip. Studio ≥ 0.1.28 pour le skip ciblé : un Studio plus ancien reçoit `studio_outdated` avant tout débit. Music Hub n'est visible que pour les testeurs de `MUSIC_HUB_EXTENSION`        |
| Restriction Hosted Test      | visible seulement des comptes testeurs déclarés dans la console Twitch ; **ne jamais l'activer sur la chaîne en live** : les autres viewers n'auraient plus d'extension ([HALLOWEEN.md](HALLOWEEN.md) § 7)                                 |
| Validation                   | Studio 0.1.28 + Hosted Test `5ee8623`, testés par Antoni sur son vrai Spotify : pause, reprise, skip, volume, affichage ([music/MUSIC_HUB_STATE.md](music/MUSIC_HUB_STATE.md) § 15). **Aucune trace écrite d'un test de cette archive-ci** |

### 3.2 Archives précédentes (à ne pas confondre)

| Archive (nom)                                                                        | Emplacement                                                       | SHA-256 (recalculé)                                                | buildId / serveur                                 | Statut                                                                                       |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `raptoru-live-PRODUCTION-5ee8623ff82f-depuis-0bf7907-70-commits-shell-v2.zip`        | `…Worktrees\release-2026-11-10\apps\twitch-extension\release\`    | `045fff1beb8e93f87ad05bead6596f2476e2cc077b788e09ce8c7bd9a5bf14ce` | `production-5ee8623ff82f-2026-11-10`, Production  | **remplacée** en Hosted Test par `bbce104` (inventaire `INVENTAIRE-af7d00be51d5.md`, validé) |
| `raptoru-live-STAGING-hosted-test-715ac2cd9d96-shell-v2.zip`                         | idem                                                              | `b61be6a0b009f749ca05f753866f75ecfa07112b3390582e85fc4a34800ff73d` | `staging-715ac2cd9d96-2026-11-10`, `core-staging` | staging, jamais une référence Production                                                     |
| `…-900637f2b000-depuis-0bf7907-70-commits-shell-v2.zip`                              | —                                                                 | seul son `.sha256` existe ; le ZIP n'est plus sur le disque        | —                                                 | historique                                                                                   |
| `raptoru-extension-halloween-2026-10-31.zip`                                         | `Documents\Raptoru 2.0 - Livraisons\2026-10-31-extension-twitch\` | `d8e59f884e13c81653f89ed03f60c9b5d843cd2fe0ec0941c20e30b31aa89511` | `production-ab0560f39ba4-2026-10-31`              | préparée pour Halloween ; **soumission ou publication non tracée** (inconnu)                 |
| `raptoru-live-PRODUCTION-7223b0a6196f.zip`                                           | idem                                                              | `5b1f653a0a67c75c93aef57284657a50d4107e82c63eb4f6521d15a4902d0d89` | `production-7223b0a6196f-2026-10-29`              | historique                                                                                   |
| ZIP de `0bf7907` (22/10, présumé publié)                                             | **introuvable sur le disque** le 10/11                            | —                                                                  | —                                                 | version publique **présumée**, jamais prouvée                                                |
| `raptoru-live-PRODUCTION-f97e74a03955.zip` et ZIP STAGING / CALIBRATION des 06–20/10 | `Raptoru 2.0\apps\twitch-extension\release\` (checkout principal) | non recalculé                                                      | —                                                 | historique, avant la bascule                                                                 |
| Dossiers `Documents\Raptoru\…\dist\*.zip`, `ChatGPT\Extension Twitch\`               | ancien projet Raptoru (août–septembre 2026)                       | —                                                                  | ancien `raptoru.fr/api`                           | **ancien projet, hors Raptoru 2.0** : ne jamais téléverser                                   |

### 3.3 Prouver la version publique

Elle ne se lit pas hors live. Les deux moyens d'Antoni :

- console développeur Twitch › Raptoru Live › Versions ;
- pendant un live, F12 › `<client-id>.ext-twitch.tv` › `shared/runtime-config.js` › `buildId`.

Ensuite, corriger `apps/twitch-extension/PUBLISHED`.

Procédure de remplacement des fichiers Hosted Test : [extension/TWITCH_SUBMISSION_2026-11-10.md](extension/TWITCH_SUBMISSION_2026-11-10.md) § 7.

## 4. Site raptoru.fr

`74f7542` (lu sur `https://raptoru.fr/api/status` le 10/11), dépôt séparé `raptorutwitch/Leaderboard-Jeu-des-mots`.
Retour arrière : Coolify › redéployer `542b1f2`.
