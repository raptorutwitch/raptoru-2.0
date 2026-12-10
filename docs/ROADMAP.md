# Roadmap Raptoru 2.0

**Mise à jour le 10/12/2026** (bilan global avant la V1 officielle : [BILAN_V1_2026-12-10.md](BILAN_V1_2026-12-10.md) ;
livraison finale de la consolidation le soir : Core `454991c8`, Studio 0.1.52, site `581e0017`, ZIP `4b5064476488`).
Version précédente (22/11 → 09/12, avec le détail des chantiers Casino, Chaos V2, Chatbox) :
[archive/ROADMAP_2026-11-22_2026-12-09.md](archive/ROADMAP_2026-11-22_2026-12-09.md). Plus anciennes :
[archive/ROADMAP_2026-11-15.md](archive/ROADMAP_2026-11-15.md), [archive/ROADMAP_2026-11-08.md](archive/ROADMAP_2026-11-08.md),
[archive/ROADMAP_2026-10-24_2026-10-29.md](archive/ROADMAP_2026-10-24_2026-10-29.md).

Point d'entrée : [REPRISE.md](REPRISE.md). Versions en service : [PROJECT_STATUS.md](PROJECT_STATUS.md) § 3. Code de
chaque module : [INVENTAIRE_MODULES.md](INVENTAIRE_MODULES.md).

**Objectif** : tout le stream piloté depuis Raptoru Studio, avec le Core comme seule vérité, et des viewers qui
interagissent par l'extension.

**Les états ne se confondent pas** : développé (code sur `main`) → testé (tests automatiques) → déployé (Core / bot) →
publié (Studio en release, extension approuvée par Twitch) → **validé** (testé à la main par Antoni) → **testé en
live**. Un Hosted Test n'est pas une publication ; une CI verte ne valide rien.

## 0. Vers la V1 officielle (proposée le 10/12, à confirmer par Antoni)

La V1 officielle = **l'extension actuelle approuvée par Twitch et publiée**, avec un socle Production stable et les
modules déjà livrés validés en live. Proposition : aucun nouveau module avant la V1. Détail, preuves et estimation :
[BILAN_V1_2026-12-10.md](BILAN_V1_2026-12-10.md).

| Étape                         | Contenu                                                                                                                                                                                                                                                               | Qui                     | État             |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ---------------- |
| **V1-0 Gel**                  | plus de fonction nouvelle dans l'extension ; seuls les correctifs bloquants du bilan § 4                                                                                                                                                                              | tous                    | proposé          |
| **V1-1 Bloquants revue**      | **décision d'Antoni sur l'économie du Casino** (Jetons alimentés par Bits / subs / dons, bilan § 4), puis un seul lot : raccourcis clavier retirés, option choisie, textes ; pages Confidentialité / Conditions ; dossier et guide de test ; nouvel inventaire et ZIP | agent, puis Antoni      | à faire          |
| **V1-2 Essai complet**        | ZIP en Hosted Test **hors live** ; recette guidée PC + iPhone + Android (bilan § 5) ; corrections des seuls problèmes observés                                                                                                                                        | Antoni (agent en appui) | à faire          |
| **V1-3 Soumission**           | champs de la console, instructions et compte de test pour le relecteur, captures ; une soumission à la fois                                                                                                                                                           | Antoni                  | à faire          |
| **V1-4 Release**              | après approbation : Release dans la console, `PUBLISHED` mis à jour, réglages d'accès ouverts (`CASINO_EXTENSION`, `CHAOS_EXTENSION`, `chaos.enabled`, `dragon.enabled`) dans cet ordre, essai réel en live                                                           | Antoni, agent sur GO    | à faire          |
| **V1-5 Stabilisation 2 sem.** | correctifs des seuls incidents réels ; copie de la base hors VPS ; puis lot 6 (retrait du legacy de l'extension) et nettoyage (branches, PR d'octobre, checkout principal)                                                                                            | agent, GO d'Antoni      | après la Release |

Après la V1 : les chantiers futurs et secondaires du § 3 (arbitrages d'Antoni du 10/12).

## 1. Modules

Maturité : **M1** Lab ou prototype · **M2** développé et déployé, pas public · **M3** en Production, pas validé ·
**M4** validé par Antoni · **M5** éprouvé en live (usage réel répété). « Public » = extension publiée `be1744e75f63`
ou chat. Relevé du 10/12 (Production en lecture seule) ; les validations sont celles **écrites**.

| Module                                                      | Développé et livré                                                                                                                                                                 | Validé / testé en live                                                                                                                      | Problèmes connus                                                                                                 | Reste (ou abandonné)                                                                                    | M   |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | --- |
| **Core API + PostgreSQL 17**                                | Core `454991c8` (10/12) sur Coolify ; migrations appliquées par le Core ; outil de déploiement avec CI verte exigée et verrou de live ; CI sur chaque PR                           | en service depuis la bascule du 20/10                                                                                                       | copies hors VPS manuelles (dernière 07/11) ; « Redeploy » de Coolify relance le SHA **épinglé** (OPERATIONS § 3) | copie hebdomadaire hors VPS ; staging non revérifié                                                     | M5  |
| **Bot `LeCroupier_`**                                       | `df3adb5e` (22/11) : EventSub, chat, bail unique, relais Chatbox (`CHATBOX_RELAY=true`)                                                                                            | en service                                                                                                                                  | —                                                                                                                | durcissements F3–F9 ; trou de présence après changement de bot (lot 13)                                 | M5  |
| **Raptoru Studio « Coulisses »** + mises à jour             | 0.1.52 publiée (10/12), 0.1.51 installée ; mise à jour intégrée testée à l'octet à chaque release ; Lab isolé                                                                      | utilisé à chaque live                                                                                                                       | finitions (fenêtre réduite, notifications) ; versions de test `-x.N` bloquent la mise à jour auto                | § 2.2 ; recette d'usage écrite                                                                          | M5  |
| **Extension Twitch** (shell v2, PC et mobile)               | publique `be1744e75f63` (20/11) ; **72 commits depuis** : Casino, Interactions (Chaos, Bonk, Dragon), modération, Jeu des mots, correctifs mobiles ; ZIP final `4b5064476488` prêt | publique : en service ; Hosted Test `388143f86d52` (09/12) utilisé en live ; Casino sur Android validé (24/11)                              | iPhone jamais prouvé ; « Interactions » et Casino pas encore publics                                             | **V1 (§ 0)** ; lot 6 (legacy) après publication stable                                                  | M3  |
| **Overlays et OBS** (lecteurs Studio, Dock, scènes)         | lecteurs d'overlays ; Dock V1.2 (+ Chaos, + Dragon) ; capacités par scène, « Scène Dofus » créée (09/12) ; OBS 33.0.1                                                              | Dock validé (28/10) ; ligne Dragon du Dock acceptée par Antoni (10/12) ; rendu Dragon validé dans son OBS (08/12)                           | source `Navigateur web 2` avec une ancienne clé TTS (O10) ; fenêtres plein écran Halloween si « Overlay actif »  | webcam et chatbox de la scène Dofus à ajuster (Antoni)                                                  | M4  |
| **Site raptoru.fr**                                         | `581e0017` (dépôt séparé) : V2 lots 1–5, progression et classements natifs                                                                                                         | en service                                                                                                                                  | —                                                                                                                | hub livré le 04/11 ; parcours connectés et iPhone (Antoni) ; catalogue des commandes (§ 3.4)            | M4  |
| **Économie des Jetons** (Wallet, Daily, fidélité, présence) | Wallet canonique depuis le 20/10 ; débits atomiques et idempotents (Casino, Chaos, Dragon, Music Hub) ; remboursements automatiques                                                | en service ; restauration des niveaux du 20/11 définitive                                                                                   | — (les 50 000 Jetons historiques du bot sont conservés : décision A3 du 21/10)                                   | monnaies personnalisées et Événements : § 3.3                                                           | M5  |
| **Modération et permissions** (D4, extension, Studio)       | modération D4 ; modération dans l'extension ; modération Dragon dans Studio (09/12), dans l'extension et les fiches (10/12) ; rôles et édition déléguée                            | D4 en service ; modération Dragon non validée                                                                                               | —                                                                                                                | Dragon dans l'extension et les fiches : fusionné le 10/12, à valider (§ 3.1) ; sanctions Twitch : § 3.5 | M4  |
| **Progression** (XP, niveaux, badges, Level Up V2)          | clos le 20/11                                                                                                                                                                      | en service                                                                                                                                  | badges niveau 300+ sans visuel                                                                                   | vraie annonce test ; commandes de consultation à spécifier                                              | M5  |
| **Mini-profil viewer**                                      | public                                                                                                                                                                             | —                                                                                                                                           | —                                                                                                                | essai réel                                                                                              | M3  |
| **Commandes V2.1** (son, expressions, délégation)           | en Production                                                                                                                                                                      | en service                                                                                                                                  | `commands-v21.e2e` instable en CI                                                                                | contenu : commandes sonores recréées par Antoni (§ 3.2)                                                 | M5  |
| **Récompenses Twitch** (points de chaîne, effets)           | en Production ; « Couleur Dragon » (09/12)                                                                                                                                         | en service                                                                                                                                  | effets FX Cam non redéclenchés depuis OBS 33                                                                     | lot 11                                                                                                  | M5  |
| **Bonk, Soundboard (+ ajout de sons depuis Studio), TTS**   | en Production (ajout de sons : 23/11)                                                                                                                                              | en service                                                                                                                                  | —                                                                                                                | Bonk lot 4 « FX rares » reporté (§ 3.4)                                                                 | M5  |
| **Tombola V2, Jeu des mots, Roulette / Slot / Duel (chat)** | en Production                                                                                                                                                                      | en service                                                                                                                                  | Tombola V1 inaccessible (voulu)                                                                                  | Duel : annonce et soldes non revérifiés                                                                 | M5  |
| **Alertes Twitch V2 et notifications**                      | en Production                                                                                                                                                                      | en service                                                                                                                                  | notifications Studio répétitives                                                                                 | vrai don et sous-types réels                                                                            | M5  |
| **Random Ban et Mini-jeux V5**                              | publics                                                                                                                                                                            | en service                                                                                                                                  | 6 anciennes rédemptions non régularisées                                                                         | —                                                                                                       | M5  |
| **Casino V1** (4 jeux, blackjack multijoueur)               | Core en Production (refus hors live) ; Blackjack 09/12 : Tirer après Split d'As, fin sans tirage inutile, émotes des spectateurs                                                   | joué en Hosted Test ; Android validé (24/11) ; rien validé du 09/12                                                                         | ancienne extension : après Split d'As, cliquer Rester sur chaque main                                            | V1 (publication). Partage des gains par le viewer : fait ; annonces automatiques : rien de programmé    | M3  |
| **Chaos V2** (« KO Overlay »)                               | moteur et effets dans Studio ; achats réels au Core (lot 2, 27/11) ; Dock                                                                                                          | moteur validé (26/11) ; achats publics jamais ouverts                                                                                       | interrupteur `chaos.enabled` à relever dans Studio                                                               | ouverture après la Release (V1-4)                                                                       | M3  |
| **Dragon Overlay**                                          | rendu, 10 palettes administrables (Core = vérité), presets viewer, modération Studio, récompense « Couleur Dragon », achats extension, ligne du Dock                               | rendu validé (08/12) ; achats réels pendant le live du 09/12 ; ligne du Dock acceptée (10/12) ; palettes, presets, modération : non validés | Studio 0.1.50 ne connaît pas les nouveaux noms (échec propre, remboursé)                                         | modération dans l'extension et la fiche viewer                                                          | M4  |
| **Chatbox Raptoru**                                         | Core + bot + Studio (22/11) ; « Vider », « Rafraîchir », vidage au début du live (09/12)                                                                                           | utilisée en live (retours d'Antoni → PR #154)                                                                                               | `/me` sans italique ; GIF absents des annonces                                                                   | remplacement de StreamElements **terminé** (10/12, § 3.1) ; finitions § 3.4                             | M4  |
| **Roue du Sub V3**                                          | en Production depuis le 16/11                                                                                                                                                      | —                                                                                                                                           | —                                                                                                                | premier vrai tirage V3 non tracé                                                                        | M3  |
| **Votekick V2, Caution**                                    | en Production                                                                                                                                                                      | Caution validée (23/10)                                                                                                                     | —                                                                                                                | Votekick : durée sur un vrai vote                                                                       | M4  |
| **Spotify V2 et Music Hub**                                 | public (`MUSIC_HUB_EXTENSION=on`)                                                                                                                                                  | lecteur validé (10/11)                                                                                                                      | —                                                                                                                | parcours viewer payant complet jamais validé par écrit                                                  | M4  |
| **Boutique cosmétique, Défis, Statistiques**                | livrés                                                                                                                                                                             | —                                                                                                                                           | catalogue vide ; défis éteints                                                                                   | contenus d'Antoni (§ 3.2) ; défis : § 3.4                                                               | M2  |
| Halloween 2026                                              | fermé le 02/11                                                                                                                                                                     | testé en live (29/10–02/11)                                                                                                                 | fenêtre plein écran si « Overlay actif »                                                                         | saisonnier (§ 3.6) ; Bonbons : § 3.3                                                                    | —   |
| Coffre mystère, Objectif de soirée, Chaudron des subs       | Lab seulement                                                                                                                                                                      | —                                                                                                                                           | —                                                                                                                | § 3.4 et § 3.6                                                                                          | M1  |

## 2. Chantiers ouverts

### 2.1 Extension : publication

Voir § 0 et [BILAN_V1_2026-12-10.md](BILAN_V1_2026-12-10.md) § 4–5. Procédure du Hosted Test et de la soumission :
[extension/TWITCH_SUBMISSION_2026-11-10.md](extension/TWITCH_SUBMISSION_2026-11-10.md) § 7. Historique des ZIP :
[INVENTAIRE_RELEASES.md](INVENTAIRE_RELEASES.md).

### 2.2 Studio : finitions et maintenance

| Sujet                                                                                                                         | Catégorie    | Détail                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------- |
| Responsive en fenêtre réduite, densité des panneaux                                                                           | à développer | retours d'Antoni ; aucune mesure écrite                                                              |
| Notifications : textes qui se chevauchent, notifications répétitives à regrouper, états normaux présentés comme des incidents | à développer | retours d'Antoni                                                                                     |
| Recette d'usage en Production                                                                                                 | à valider    | aucune trace écrite                                                                                  |
| Lots F3, F5, F7 ; H10 partiel (F4 « Prêt pour le live » : fonctionnel, clos le 10/12)                                         | à développer | [studio-refonte/ROADMAP.md](studio-refonte/ROADMAP.md)                                               |
| Retrait de l'ancien Lab (A ou B) ; code mort                                                                                  | à décider    | [RETRAIT_ANCIEN_LAB.md](studio-refonte/RETRAIT_ANCIEN_LAB.md), [PARITE.md](studio-refonte/PARITE.md) |
| E2E instables (`commands-v21`, `music-hub`, `progression-v2-level-up`…) ; arrêt de la pile E2E locale sous Windows            | à corriger   | [AGENT_WORKFLOW.md](AGENT_WORKFLOW.md)                                                               |
| Suivi de compatibilité des plugins OBS (à chaque mise à jour d'OBS)                                                           | procédure    | [OBS_ENVIRONNEMENT.md](OBS_ENVIRONNEMENT.md) § 5                                                     |

### 2.3 Branches et PR non fusionnées

Triage : [CLEANUP_LATER.md](CLEANUP_LATER.md) § 2. Huit PR ouvertes datent d'octobre et sont dépassées (#34, #36, #38,
#40, #44, #47, #48, #54) : à fermer sur accord d'Antoni (le Chaudron #47 et les titres #54 restent des décisions).
Locales : `study/croupier-ia-etude` (suspendu, ne pas pousser) ; testeurs en libre-service (Core `446e945c`, site
`96b009f`, activation sur GO).

**Site (tri du 10/12)** : la PR du site #117 (kit de création des cosmétiques, documentation `SITE_CONTEXT.md`, compte
rendu de la V2 ; 262 tests verts) est **fusionnée et déployée** (`581e0017`, GO écrit du 10/12). Déjà dans `main` : `feat/site-refonte`, `fix/viewer-unknown`, `fix/equipped-titles-everywhere`. Obsolètes
(site d'avant la V2, juin–août) : branches distantes `claude/*`, `codex/*`, `feat/daily-bonus-progress-ui`,
`fix/profile-stats-*` ; `proto/site-refonte` (archive). Suppression sur accord d'Antoni.

## 3. Idées et chantiers classés (arbitrages d'Antoni du 10/12)

Inventaire complet repris depuis le début du projet (roadmaps archivées, état du projet d'octobre, registre SAMMI,
plan post-live, audit Studio), puis arbitré par Antoni le 10/12. Une ancienne tâche dont l'objectif est atteint est
close ici et ne revient plus ailleurs.

### 3.1 Terminé et opérationnel (clos le 10/12)

| Sujet                                                      | Idée d'origine                                                      | Pourquoi c'est clos                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Remplacement de StreamElements**                         | chat, jeux, Jetons, alertes et affichage du chat servis par Raptoru | Antoni l'utilise ainsi. Relevé du 10/12 en lecture seule : dans la collection OBS active (« Twitch Dofus »), les 4 sources StreamElements sont masquées dans toutes les scènes ; les points StreamElements sont gelés. **Seule dépendance réelle restante : les dons** (page de don StreamElements ; Studio écoute ses dons pour l'alerte et le crédit de Jetons). Supprimer les sources masquées d'OBS reste un ménage facultatif d'Antoni                              |
| Défaut TTS « lecture avant la fin de l'animation »         | —                                                                   | Origine : note de prudence écrite par l'agent au point d'étape TTS V2 du 30/09 (Lab, commit `ced73d4a`), jamais observée. Antoni ne l'a jamais constaté en live : retiré                                                                                                                                                                                                                                                                                                 |
| Centre « Prêt pour le live » (F4, lot 5 du plan post-live) | contrôles avant le live dans Studio                                 | Studio répond aux besoins d'Antoni : fonctionnel                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Casino : partage des gros gains                            | montrer ses gains dans le chat                                      | Le bouton « Partager » existe (roulette, machine à sous, blackjack ; envoi par le bot via le Core). Les **annonces automatiques** sont une autre fonction (`casino.announce`, coupé) : aucun développement programmé                                                                                                                                                                                                                                                     |
| Commandes sonores personnalisées                           | `!sniper`, `!groslot`, salut d'Aouh (SAMMI)                         | L'action « son » des Commandes V2.1 (15/11) fonctionne ; Antoni recrée les commandes lui-même (§ 3.2)                                                                                                                                                                                                                                                                                                                                                                    |
| Commandes du chat dans l'extension                         | une interface quand une commande y gagne (piste du 08/11)           | Déjà dans l'extension : liste publique des commandes et édition déléguée, Bonk, TTS, Soundboard, Tombola, Random Ban, Casino (remplace `!roulette` / `!slot`), Music Hub, Roue du Sub, Dragon, Chaos, mini-profil (solde, niveau, restrictions, historique, classement). Restent au chat seul : le Jeu des mots (chantier § 3.3) et le Duel                                                                                                                              |
| Interactions sociales entre viewers                        | socle temps réel général (piste du 08/11)                           | Le Blackjack multijoueur, ses spectateurs et leurs émotes répondent à l'idée. Aucun socle social général n'est demandé                                                                                                                                                                                                                                                                                                                                                   |
| Roulette, machine à sous, Blackjack visuels                | pistes 2, 3 et 5 du 08/11                                           | Devenus le Casino                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Hub raptoru.fr (lots 1 à 5, navigation, live, Daily)       | site V2                                                             | Livré le 04/11 (Core `8a897a5`, site `74f7542`) ; restent les essais connectés et iPhone d'Antoni                                                                                                                                                                                                                                                                                                                                                                        |
| Migrations SAMMI d'octobre, level up WizeBot               | « zéro SAMMI »                                                      | Faites : modération ludique, Spotify, points de chaîne, alertes ; progression native                                                                                                                                                                                                                                                                                                                                                                                     |
| Jeu des mots dans l'extension                              | demande des viewers (10/12)                                         | **Livré le 10/12** (PR #168 ; Core `454991c8` déployé, dans le ZIP `4b5064476488`) : carte « Jeu des mots » du Hub, mots mélangés à trouver (jamais la réponse d'un mot actif dans les données client), mots trouvés marqués (qui, quand, gain), progression et série, relecture toutes les 4 s pendant le live. Reste : ta validation (aperçu local, puis Hosted Test PC et mobile) ; il partira avec la V1                                                             |
| Modération Dragon dans l'extension et les fiches viewers   | après la livraison Dragon du 09/12                                  | **Livré le 10/12** (PR #169 ; Core `454991c8`, Studio 0.1.52, ZIP `4b5064476488`) : section Dragon de la console de modération de l'extension (historique, annuler, rembourser, rejouer sans débit, remettre les délais à zéro, motif obligatoire), bloc Dragon des fiches viewers (extension et Studio). Reste : ta validation ; **décision** : un modérateur peut désormais rendre les points de chaîne d'un rachat « Couleur Dragon » (réservé au streamer jusque-là) |
| Profils de stream                                          | audit Studio (05/11, P3-1)                                          | clos le 10/12 : les capacités par scène (Studio › Modules › Scènes OBS) répondent au besoin                                                                                                                                                                                                                                                                                                                                                                              |
| Tour de roue manqué de Wenuyr (lot 7 du plan post-live)    | décision A1 du 21/10                                                | réglé (confirmé par Antoni le 10/12)                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Aperçu complet de l'extension pour la revue ergonomique    | demande du 10/12                                                    | **livré le 10/12** (PR #170) : « Apercu extension complete.cmd » (serveur sans fenêtre, `127.0.0.1:4481`) et « Arreter apercu extension.cmd » ; tous les modules, Jeu des mots en live et modération Dragon compris ; données fictives, PC et mobile, trois rôles. **Prochain mandat : rebranding** à partir du rapport d'Antoni                                                                                                                                         |

### 3.2 Contenu qu'Antoni crée lui-même (aucun développement)

| Contenu                                               | Où                                                                                  | Remarque                                                                                                                                         |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Commandes sonores (`!sniper`, `!groslot`, Aouh…)      | Studio › Commandes (action « son », déclencheurs par expressions, édition déléguée) | commencé par Antoni                                                                                                                              |
| Défis et succès                                       | Studio › Défis                                                                      | suggestions : [CHALLENGES.md](CHALLENGES.md) § 7 ; icônes limitées au jeu d'icônes du site. Activer le moteur = variable de Production (§ 3.3 D) |
| Titres et cosmétiques de la Boutique                  | Studio › Boutique                                                                   | un kit de création (guide des bannières, ZIP) existe sur la branche locale du site `feat/cosmetic-kit` (04/11, jamais fusionnée)                 |
| Cosmétiques liés aux niveaux, visuels des badges 300+ | catalogue de la progression                                                         | le moteur accorde déjà les récompenses par niveau                                                                                                |
| Palettes Dragon, sons du Soundboard, récompenses      | Studio                                                                              | sans release                                                                                                                                     |

### 3.3 Chantiers futurs (chacun fera l'objet d'un mandat)

**A. Jeu des mots dans l'extension** : développé le 10/12, voir § 3.1. Passe ergonomique et temps réel (long-poll,
montants et bonus du Core, tableau du live, historique) sur la branche `feat/rebrand2-wordgame`, non validée :
[WORD_GAME_EXTENSION.md](WORD_GAME_EXTENSION.md). Reste :

- record de série **tous lives confondus** (le tableau montre le record du live) : `word_game_finds.streak_after` le
  permet sans migration ; à décider avec Antoni (par chaîne, depuis le cutover ; l'historique SAMMI
  `best_word_streak` n'est pas importé, WORD_GAME_PARITY.md § 24).

**B. Monnaies personnalisées et module Événements** (décidé le 29/10, confirmé le 10/12)

- **But** : créer une monnaie (nom, apparence, règles d'obtention), l'utiliser dans les modules avec ses propres tarifs,
  l'associer à un événement temporaire activable, gérer soldes et transactions dans la modération existante.
  Halloween et les Bonbons sont un exemple.
- **Existe vraiment** :
  - le Wallet canonique est multi-monnaies : table `currencies` (nom singulier et pluriel, icône, active, principale,
    transférable, découvert d'administration), un solde par viewer et par monnaie, un seul grand livre ;
  - des routes d'administration du Core listent, créent et modifient une monnaie, **sans écran Studio** ;
  - trois monnaies en Production : Jetons, Crédits TTS, Crédits Soundboard (ces deux-là gagnées seulement par des
    récompenses de points de chaîne, visibles et ajustables dans la modération de Studio) ;
  - les Bonbons vivent **hors du Wallet**, dans un grand livre d'événement par saison (`event_wallets`, `event_ledger`),
    avec une boutique d'événement (catalogue, réglages, achats) et une présence d'événement ;
  - la Tombola accepte plusieurs monnaies ; l'extension affiche chaque monnaie avec sa couleur.
- **Manque** :
  1. un écran Studio « Monnaies » (créer, nommer, apparence, activer) ;
  2. des règles d'obtention par monnaie : présence, fidélité, subs, Bits, dons et Daily ne créditent aujourd'hui que
     les Jetons ;
  3. des tarifs par monnaie dans les modules (chaque module débite aujourd'hui les Jetons, sauf Tombola et boutique
     d'événement) et le choix de la monnaie par le viewer, jamais un cumul ;
  4. les Bonbons dans le Wallet canonique ;
  5. un module Événements générique (ouverture, fermeture, interactions, monnaie associée), en généralisant la
     boutique d'événement ;
  6. vérifier que la modération (soldes, transactions, ajustements) couvre une monnaie nouvelle.
- **Contrainte** : une monnaie gagnée avec des Bits pose la même question de conformité que le Casino
  ([BILAN_V1_2026-12-10.md](BILAN_V1_2026-12-10.md) § 4).
- **Quand** : après la V1, sur mandat ; commencer par une spécification courte.

**C. Le Panthéon** (pleinement d'actualité ; concept en pause, non validé pour le développement)

- **Concept d'Antoni (14/11)** : collection de cartes mythologiques (personnages, héros, divinités, créatures, armes,
  armures, reliques, consommables, trésors, lieux), capsules en Jetons et tirages gratuits, cartes améliorées par les
  doublons, album, exploration courte et secondaire en « stop ou encore », événements aléatoires dans le chat (coffre,
  marchand, embuscade ; anti-spam, événements collectifs), prestige sur raptoru.fr.
- **Documents** : **dépôt GitHub privé `raptorutwitch/pantheon`** (créé le 10/12, copie locale `DocumentsPantheon`) :
  `README.md` (point d'entrée), `01_CONCEPT_ORIGINAL.md` (texte d'Antoni, recopié à l'octet, qui fait foi), `02_DECISIONS.md`
  (55 décisions), `03_MECANIQUES.md`, `04_QUESTIONS_OUVERTES.md` (45 questions), `05_ROADMAP.md` (proposition),
  `06_INTEGRATION_RAPTORU.md`, `references/` (trois études du 14/11, dont « Archives du stream »). Les originaux restent
  dans `docs/pantheon/` du dossier principal (non suivis par Git) : ne jamais les effacer, ne jamais les publier ici.
- **Règle** : aucune idée de ces documents n'est une décision ; aucun code, étude ou prototype avant un mandat dédié.

**D. Défis et succès** (opérationnels, à enrichir) : le moteur, Studio › Défis et la page du site fonctionnent ; le contenu
est à toi. Développements restants : notification « Défi réussi » au viewer, reprise des trophées de l'ancien site, défis
visibles sur le profil d'un autre viewer (décision de confidentialité), pause automatique si une métrique dérive ; en
Production, activer `CHALLENGES_ENGINE` (GO) après mesure du premier recomptage sur une copie.

**E. Cosmétiques et progression** : titres, cadres, bannières, cosmétiques par niveau (le moteur accorde déjà les
récompenses par niveau), commandes de consultation de niveau à spécifier, aperçu d'un changement de courbe d'XP. Le kit de
création des cosmétiques est dans le site depuis le 10/12 (PR #117, `581e0017`).

**F. Catalogue dynamique des commandes sur raptoru.fr** : conçu le 11/11 ([CATALOGUE_COMMANDES_SITE.md](CATALOGUE_COMMANDES_SITE.md)),
rien développé : projection publique au Core (l'extension lit déjà la même liste publique des Commandes V2), choix « public »
par commande dans Studio, page du site, puis GO de publication.

### 3.4 Chantiers secondaires (à conserver, sans ordre imposé)

| Chantier                 | État                                    | Reste                                                                                                                 |
| ------------------------ | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Hub du site raptoru.fr   | livré le 04/11                          | essais d'Antoni ; branches locales du site `feat/cosmetic-kit` (kit) et `feat/ext-testers` (testeurs, § 3.6)          |
| Objectifs de soirée      | Lab seulement                           | futur chantier potentiel                                                                                              |
| Coffre mystère           | démonstration Lab (`coffre-mystere.js`) | idée non prioritaire                                                                                                  |
| Studio                   | § 2.2                                   | fenêtre réduite, notifications, lots F3 / F5 / F7, ancien Lab                                                         |
| Chatbox                  | en service                              | `/me` en italique ; GIF dans les annonces                                                                             |
| Chaos V2                 | moteur validé                           | ouverture publique (V1-4) ; prototypes OBS « Replay » et « Wasted » (GO) ; validation visible du mode E et mesure     |
| Bonk                     | en service                              | lot 4 « FX rares » (reporté depuis le 15/10), réglage manuel par scène                                                |
| Music Hub                | public                                  | parcours viewer payant à valider ; [music/MUSIC_HUB_STATE.md](music/MUSIC_HUB_STATE.md) § 13                          |
| Statistiques, historique | statistiques livrées                    | décision sur leur publicité ; historique unifié dans Activité (idée P3-4) ; catalogue du Soundboard en données (P3-3) |

### 3.5 Idées à clarifier (décision d'Antoni)

| Idée                                               | Contexte d'origine et utilité                                                                                                                                                                                                                                                                                                                                                        | Ce qui existe                                                                                                                                                                             | Recommandation                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sanctions Twitch dans l'extension (timeouts, bans) | constaté en live : des viewers en timeout ont continué à jouer, tous sur mobile. Cause ([TWITCH_TIMEOUT_EXTENSION.md](TWITCH_TIMEOUT_EXTENSION.md)) : Raptoru ne lit aucune sanction Twitch ; le site web de Twitch masque l'extension aux bannis, l'application mobile non. Twitch permet de bloquer comme de laisser jouer                                                         | le bot sait lire Get Banned Users ; `raptoru_` a `moderation:read`, pas `channel:moderate`                                                                                                | **10/12 : comportement actuel conservé** jusqu'à une décision dédiée d'Antoni. Options : A (le Core bloque les interactions payantes pendant timeouts et bans, même comportement PC / mobile ; recommandé), B (bans seulement ; incohérent car le PC masque déjà), C (rien) ; règle du ban définitif ; test de 5 min proposé ; puis GO de Production (migration, Core, bot, éventuellement réautorisation) |
| Archives du stream                                 | Étude du 14/11 sur une collection : un « Album des soirées » (une vignette gratuite par soirée après 20 min de présence) et un « Codex des reliques » (reliques créées en live par Antoni, capsules « Fouilles » vers 2 500 Jetons, une gratuite par soirée, cotes affichées, sans doublon). Utilité : donner un usage aux Jetons (rien à acheter entre 2 000 et 7 500) et fidéliser | rien de codé ; les socles existent (présence, Wallet, inventaire cosmétique, défis). L'étude est rangée dans le dépôt privé du Panthéon (`references/`)                                   | la traiter avec le Panthéon : une seule collection, pas deux                                                                                                                                                                                                                                                                                                                                               |
| Restes du plan post-live du 21/10                  | [PLAN_POST_LIVE_2026-10-21.md](PLAN_POST_LIVE_2026-10-21.md)                                                                                                                                                                                                                                                                                                                         | lot 8 (journal de plantage du PC), lot 11 (remboursement des récompenses en échec), lot 13 (trou de présence après un changement de bot). Lots 5 et 7 clos (§ 3.1), lot 10 tranché par A3 | dettes mineures, rien sans incident réel                                                                                                                                                                                                                                                                                                                                                                   |

### 3.6 Abandonné, saisonnier ou suspendu

| Sujet                                                           | Statut                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Banque (`!banque`, `!depot`, `!retrait`)                        | **abandonnée** (10/12)                                                                                                                                                                                                                                                                                                                             |
| Fonctions SAMMI jamais reprises                                 | **archivées** (10/12) : 24H et crédits (`!code`, `!echange`), `!cashin`, `!blacklist` / `!whitelist`, Oracle, Led couleur et Couleur Overlay, « Detective Filtre », sons temporaires (Tiens bon !, Bzez, Skyzz, Seigneur Percé), Lucky Wheel, Dad Joke, `!spin` ; registre : [../Raptoru-2.0-ETAT-PROJET.md](../Raptoru-2.0-ETAT-PROJET.md) § 0.5b |
| Chaudron des subs (PR #47) et contenus Halloween                | **idées saisonnières**, réutilisables à un prochain Halloween (boutique d'événement, Bonbons, fenêtres) ; la PR #47 peut être fermée, la branche reste                                                                                                                                                                                             |
| Socle social général                                            | non demandé (§ 3.1)                                                                                                                                                                                                                                                                                                                                |
| **Croupier IA** (personnalité conversationnelle de LeCroupier_) | **suspendu depuis le 12/11, sans date de reprise.** Ne proposer ni modèle, ni test, ni fine-tuning, ni budget. Le bot opérationnel reste en service. Trace : branche locale `study/croupier-ia-etude` (`2f64cc24`)                                                                                                                                 |
| Testeurs de l'extension en libre-service                        | construit en local (Core `446e945c`, site `feat/ext-testers`), non poussé ; activation sur GO ; automatiser la console Twitch est interdit                                                                                                                                                                                                         |

## 4. Dettes techniques et héritage

- Incident Twitch et extension du 22/10 : cause non établie. Staging : branche et Node à décider.
- Checkout principal à remettre à jour (GO + sauvegarde des données de Studio).
- Bot : durcissements F3–F9 ; trou de présence (lot 13, § 3.5).
- Contraintes communes à tout nouveau module : le Core décide ; les Jetons sont sans valeur monétaire ; un partage dans
  le chat se fait par bouton, jamais automatiquement ; un module = socle Core + module de session de l'extension v2.

### 4.1 Méthode des missions (décidée par Antoni)

1. Besoin.
2. Contraintes, sans refaire un audit existant.
3. Direction.
4. **GO global de développement local**.
5. Autonomie : décisions techniques, corrections, tests, commits locaux, journal.
6. Tests et corrections.
7. Résultat concret.
8. Recette d'Antoni.
9. Mise en Production **séparée**, sur GO dédié (ou mandat de livraison écrit).

## 5. Décisions de module (toujours en vigueur)

Registre transversal avec les raisons : [DECISIONS_TECHNIQUES.md](DECISIONS_TECHNIQUES.md).

- SAMMI ne doit jamais être réactivé. StreamElements ne garde que les dons (page de don ; le remplacement est terminé
  pour le reste, § 3.1) ; ses points sont gelés. **SE.Live est désactivé dans OBS** (10/11). Les URL
  d'overlay StreamElements contiennent une clé : jamais dans le dépôt.
- Votekick : design legacy, variante D interdite ; micro du streamer = « Micro » ; Audio Move conservé ;
  « LeCroupier_ peut voter » laissé.
- Caution : décisions 1 à 3 du 23/10 ([CAUTION.md](CAUTION.md) § 8) ; incident des 10 000 Jetons : pas de remboursement.
- Plan post-live : A1 à A9 du 21/10.
- Roue V2 : R7 en détection seule ; R3b et R5 interdits ; invitations ON ; récupération des doubles crédits OFF.
  Roue V3 : abonnement offert jamais tiré ; ancienneté inconnue jamais tirée « à 1 mois ».
- Tarifs : `!rb` 20 000 Jetons (réglage du 14/11), `!fxcam` 1 500 Jetons.
- Music Hub : skip payant par défaut à 25 000 Jetons, ×2 par skip réussi dans les 30 min, réglable dans les bornes du
  Core (base 100 à 10 000 000 ; multiplicateur 1 à 10 ; fenêtre 1 à 720 min ; plafond 1 000 000 000). Risques de
  conformité Spotify acceptés par Antoni.
- **Niveaux (20/11)** : 1 000 XP par niveau ; message récompensé au plus toutes les 120 s ; badges sub tous les
  25 niveaux ; restauration du 20/11 définitive ; annulations « normalisation » et « import » retirées pour de bon.
- **Casino (20/11)** : refus hors live conservé ; blackjack au Core, une ligne par table sous verrou ; annonce de table
  sur clic du créateur seulement ; garder `book_max_bet` ≤ `max_win` ÷ 1 000.
- **Casino (21–22/11)** : quitter l'affichage d'une table ne confisque jamais une mise engagée (la main reste en jeu et
  se règle normalement) ; « Remettre le bilan à zéro » ne déplace qu'un point de départ dans le navigateur, jamais une
  transaction ni l'historique du Wallet ; une table créée reste publique et rejoignable ; un joueur = une table ; les
  réactions sont des identifiants fixes (`r1`–`r7`), en mémoire, sans IA ni personnalité conversationnelle ; anti-spam
  au Core (5 puis 1 toutes les 2 s) ; aucune annonce de table dans le chat si `casino.bj_announce` n'a jamais été
  activé (0 par défaut depuis `a94d1081`) ; Twemoji sous CC-BY 4.0 (attribution dans l'extension).
- Studio : H1 à H16, D1 à D32, direction D. Extension : 651 × 434, réglage à 65 %.
- **Dragon (09–10/12)** : le Core est la source de vérité des palettes (éditables dans Studio, sans release) ; prix
  500 Jetons et délai global 300 s par défaut (réglables) ; une couleur non appliquée rend les points et le tour ; dans
  le Dock, un achat réussi depuis l'extension = une ligne « Pseudo · Couleur Dragon » (famille Points de chaîne),
  fonctionnement accepté par Antoni le 10/12.
- **Arbitrages du 10/12** (§ 3) : remplacement de StreamElements, « Prêt pour le live », partage des gains du Casino,
  commandes dans l'extension et interactions sociales clos ; banque abandonnée ; contenus Halloween saisonniers ;
  Jeu des mots dans l'extension, monnaies personnalisées et Événements, Le Panthéon = chantiers futurs.
- Autonomie (27/11) : l'agent fusionne seul une PR verte ; GO explicite d'Antoni pour la Production (déploiement,
  variables, migrations), les releases Studio, la publication Twitch, l'économie Twitch et les dépenses.

## 6. En pause, suspendu ou étude seulement

Regroupé au § 3 depuis le 10/12 : Le Panthéon (§ 3.3 C), Archives du stream (§ 3.5), Croupier IA et testeurs en
libre-service (§ 3.6), Coffre mystère et Objectifs de soirée (§ 3.4), Chaudron des subs (§ 3.6). Ne rien relancer sans
demande d'Antoni.
