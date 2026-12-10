# Roadmap Raptoru 2.0

**Mise à jour le 10/12/2026** (bilan global avant la V1 officielle : [BILAN_V1_2026-12-10.md](BILAN_V1_2026-12-10.md)).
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

Après la V1 (non bloquant, ordre proposé) : modération Dragon dans l'extension et la fiche viewer ; finitions Studio
(§ 2.2) ; Chatbox : remplacement complet de StreamElements ; contenus (défis, cosmétiques) ; Chaos V2 effets
supplémentaires ; monnaies multiples (§ 3).

## 1. Modules

Maturité : **M1** Lab ou prototype · **M2** développé et déployé, pas public · **M3** en Production, pas validé ·
**M4** validé par Antoni · **M5** éprouvé en live (usage réel répété). « Public » = extension publiée `be1744e75f63`
ou chat. Relevé du 10/12 (Production en lecture seule) ; les validations sont celles **écrites**.

| Module                                                      | Développé et livré                                                                                                                                             | Validé / testé en live                                                                                                                      | Problèmes connus                                                                                                 | Reste (ou abandonné)                                                                                             | M   |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | --- |
| **Core API + PostgreSQL 17**                                | Core `ba422280` (10/12) sur Coolify ; migrations appliquées par le Core ; outil de déploiement avec CI verte exigée et verrou de live ; CI sur chaque PR       | en service depuis la bascule du 20/10                                                                                                       | copies hors VPS manuelles (dernière 07/11) ; « Redeploy » de Coolify relance le SHA **épinglé** (OPERATIONS § 3) | copie hebdomadaire hors VPS ; staging non revérifié                                                              | M5  |
| **Bot `LeCroupier_`**                                       | `df3adb5e` (22/11) : EventSub, chat, bail unique, relais Chatbox (`CHATBOX_RELAY=true`)                                                                        | en service                                                                                                                                  | —                                                                                                                | durcissements F3–F9 ; trou de présence après changement de bot (lot 13)                                          | M5  |
| **Raptoru Studio « Coulisses »** + mises à jour             | 0.1.51 publiée (09/12) et installée ; mise à jour intégrée testée à l'octet à chaque release ; Lab isolé                                                       | utilisé à chaque live                                                                                                                       | finitions (fenêtre réduite, notifications) ; versions de test `-x.N` bloquent la mise à jour auto                | § 2.2 ; recette d'usage écrite                                                                                   | M5  |
| **Extension Twitch** (shell v2, PC et mobile)               | publique `be1744e75f63` (20/11) ; **69 commits depuis** : Casino, Interactions (Chaos, Bonk, Dragon), modération, correctifs mobiles ; ZIP `bc11fc93a449` prêt | publique : en service ; Hosted Test `388143f86d52` (09/12) utilisé en live ; Casino sur Android validé (24/11)                              | iPhone jamais prouvé ; « Interactions » et Casino pas encore publics                                             | **V1 (§ 0)** ; lot 6 (legacy) après publication stable                                                           | M3  |
| **Overlays et OBS** (lecteurs Studio, Dock, scènes)         | lecteurs d'overlays ; Dock V1.2 (+ Chaos, + Dragon) ; capacités par scène, « Scène Dofus » créée (09/12) ; OBS 33.0.1                                          | Dock validé (28/10) ; ligne Dragon du Dock acceptée par Antoni (10/12) ; rendu Dragon validé dans son OBS (08/12)                           | source `Navigateur web 2` avec une ancienne clé TTS (O10) ; fenêtres plein écran Halloween si « Overlay actif »  | webcam et chatbox de la scène Dofus à ajuster (Antoni)                                                           | M4  |
| **Site raptoru.fr**                                         | `74f7542` (dépôt séparé) : V2 lots 1–5, progression et classements natifs                                                                                      | en service                                                                                                                                  | —                                                                                                                | parcours connectés et iPhone (Antoni) ; chantier hub (local)                                                     | M4  |
| **Économie des Jetons** (Wallet, Daily, fidélité, présence) | Wallet canonique depuis le 20/10 ; débits atomiques et idempotents (Casino, Chaos, Dragon, Music Hub) ; remboursements automatiques                            | en service ; restauration des niveaux du 20/11 définitive                                                                                   | 50 000 Jetons du bot non régularisés                                                                             | monnaies multiples (Bonbons) : non commencé                                                                      | M5  |
| **Modération et permissions** (D4, extension, Studio)       | modération D4 ; modération dans l'extension ; modération Dragon dans Studio (09/12) ; rôles et édition déléguée                                                | D4 en service ; modération Dragon non validée                                                                                               | —                                                                                                                | Dragon dans la modération de l'extension et la fiche viewer ; badges VIP / Sub ; synchronisation des bans Twitch | M4  |
| **Progression** (XP, niveaux, badges, Level Up V2)          | clos le 20/11                                                                                                                                                  | en service                                                                                                                                  | badges niveau 300+ sans visuel                                                                                   | vraie annonce test ; commandes de consultation à spécifier                                                       | M5  |
| **Mini-profil viewer**                                      | public                                                                                                                                                         | —                                                                                                                                           | —                                                                                                                | essai réel                                                                                                       | M3  |
| **Commandes V2.1** (son, expressions, délégation)           | en Production                                                                                                                                                  | en service                                                                                                                                  | `commands-v21.e2e` instable en CI                                                                                | commande d'Aouh à essayer                                                                                        | M5  |
| **Récompenses Twitch** (points de chaîne, effets)           | en Production ; « Couleur Dragon » (09/12)                                                                                                                     | en service                                                                                                                                  | effets FX Cam non redéclenchés depuis OBS 33                                                                     | lot 11                                                                                                           | M5  |
| **Bonk, Soundboard (+ ajout de sons depuis Studio), TTS**   | en Production (ajout de sons : 23/11)                                                                                                                          | en service                                                                                                                                  | TTS lu avant la fin du reveal (dette)                                                                            | Bonk lot 4 « FX rares » reporté                                                                                  | M5  |
| **Tombola V2, Jeu des mots, Roulette / Slot / Duel (chat)** | en Production                                                                                                                                                  | en service                                                                                                                                  | Tombola V1 inaccessible (voulu)                                                                                  | Duel : annonce et soldes non revérifiés                                                                          | M5  |
| **Alertes Twitch V2 et notifications**                      | en Production                                                                                                                                                  | en service                                                                                                                                  | notifications Studio répétitives                                                                                 | vrai don et sous-types réels                                                                                     | M5  |
| **Random Ban et Mini-jeux V5**                              | publics                                                                                                                                                        | en service                                                                                                                                  | 6 anciennes rédemptions non régularisées                                                                         | —                                                                                                                | M5  |
| **Casino V1** (4 jeux, blackjack multijoueur)               | Core en Production (refus hors live) ; Blackjack 09/12 : Tirer après Split d'As, fin sans tirage inutile, émotes des spectateurs                               | joué en Hosted Test ; Android validé (24/11) ; rien validé du 09/12                                                                         | ancienne extension : après Split d'As, cliquer Rester sur chaque main                                            | V1 (publication) ; annonces des gros gains (décision)                                                            | M3  |
| **Chaos V2** (« KO Overlay »)                               | moteur et effets dans Studio ; achats réels au Core (lot 2, 27/11) ; Dock                                                                                      | moteur validé (26/11) ; achats publics jamais ouverts                                                                                       | interrupteur `chaos.enabled` à relever dans Studio                                                               | ouverture après la Release (V1-4)                                                                                | M3  |
| **Dragon Overlay**                                          | rendu, 10 palettes administrables (Core = vérité), presets viewer, modération Studio, récompense « Couleur Dragon », achats extension, ligne du Dock           | rendu validé (08/12) ; achats réels pendant le live du 09/12 ; ligne du Dock acceptée (10/12) ; palettes, presets, modération : non validés | Studio 0.1.50 ne connaît pas les nouveaux noms (échec propre, remboursé)                                         | modération dans l'extension et la fiche viewer                                                                   | M4  |
| **Chatbox Raptoru**                                         | Core + bot + Studio (22/11) ; « Vider », « Rafraîchir », vidage au début du live (09/12)                                                                       | utilisée en live (retours d'Antoni → PR #154)                                                                                               | `/me` sans italique ; GIF absents des annonces                                                                   | remplacement complet des sources StreamElements, scène par scène (GO d'Antoni)                                   | M4  |
| **Roue du Sub V3**                                          | en Production depuis le 16/11                                                                                                                                  | —                                                                                                                                           | —                                                                                                                | premier vrai tirage V3 non tracé                                                                                 | M3  |
| **Votekick V2, Caution**                                    | en Production                                                                                                                                                  | Caution validée (23/10)                                                                                                                     | —                                                                                                                | Votekick : durée sur un vrai vote                                                                                | M4  |
| **Spotify V2 et Music Hub**                                 | public (`MUSIC_HUB_EXTENSION=on`)                                                                                                                              | lecteur validé (10/11)                                                                                                                      | —                                                                                                                | parcours viewer payant complet jamais validé par écrit                                                           | M4  |
| **Boutique cosmétique, Défis, Statistiques**                | livrés                                                                                                                                                         | —                                                                                                                                           | catalogue vide ; défis éteints                                                                                   | contenus d'Antoni ; publicité des statistiques : décision                                                        | M2  |
| Halloween 2026                                              | fermé le 02/11                                                                                                                                                 | testé en live (29/10–02/11)                                                                                                                 | fenêtre plein écran si « Overlay actif »                                                                         | Bonbons : § 3                                                                                                    | —   |
| Coffre mystère, Objectif de soirée, Chaudron des subs       | Lab seulement                                                                                                                                                  | —                                                                                                                                           | —                                                                                                                | décision d'Antoni                                                                                                | M1  |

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
| Lots F3, F4, F5, F7 ; H10 partiel                                                                                             | à développer | [studio-refonte/ROADMAP.md](studio-refonte/ROADMAP.md)                                               |
| Retrait de l'ancien Lab (A ou B) ; code mort                                                                                  | à décider    | [RETRAIT_ANCIEN_LAB.md](studio-refonte/RETRAIT_ANCIEN_LAB.md), [PARITE.md](studio-refonte/PARITE.md) |
| E2E instables (`commands-v21`, `music-hub`, `progression-v2-level-up`…) ; arrêt de la pile E2E locale sous Windows            | à corriger   | [AGENT_WORKFLOW.md](AGENT_WORKFLOW.md)                                                               |
| Suivi de compatibilité des plugins OBS (à chaque mise à jour d'OBS)                                                           | procédure    | [OBS_ENVIRONNEMENT.md](OBS_ENVIRONNEMENT.md) § 5                                                     |

### 2.3 Branches et PR non fusionnées

Triage : [CLEANUP_LATER.md](CLEANUP_LATER.md) § 2. Huit PR ouvertes datent d'octobre et sont dépassées (#34, #36, #38,
#40, #44, #47, #48, #54) : à fermer sur accord d'Antoni (le Chaudron #47 et les titres #54 restent des décisions).
Locales : `study/croupier-ia-etude` (suspendu, ne pas pousser) ; testeurs en libre-service (Core `446e945c`, site
`96b009f`, activation sur GO).

### 2.4 Chatbox Raptoru

Livrée (22/11) et utilisée en live ; reste le remplacement des sources StreamElements scène par scène, sur GO
d'Antoni ([CHATBOX.md](CHATBOX.md) § 12.2). Les sources StreamElements restent jusqu'à sa décision.

## 3. Héritage et dettes

- **Plan post-live** ([PLAN_POST_LIVE_2026-10-21.md](PLAN_POST_LIVE_2026-10-21.md)) : lots 5, 7, 8, 10, 11, 13 et A7
  notés « non faits » au 26/10. À revérifier avant de les reprendre.
- **Fonctions SAMMI jamais reprises** : banque, 24H et crédits (`!code`, `!echange`), `!cashin`, `!blacklist` et
  `!whitelist`, commandes viewer avec son (`!sniper`, `!groslot`…), Oracle, Led couleur, Emote only. Inventaire :
  [../Raptoru-2.0-ETAT-PROJET.md](../Raptoru-2.0-ETAT-PROJET.md) § 0.5b.
- **Monnaies du Wallet et événements** (décidé le 29/10, non commencé) :
  1. interrupteur « Monnaie Bonbons » ;
  2. Bonbons dans le Wallet canonique ;
  3. interactions en plusieurs monnaies, puis module Événements générique.
- Incident Twitch et extension du 22/10 : cause non établie. Staging : branche et Node à décider.
- Checkout principal à remettre à jour (GO + sauvegarde des données de Studio).

## 4. Modules et fonctionnalités futures (intentions, pas des spécifications)

| Sujet                                                      | Ce qui existe vraiment                                                                              | Statut                               |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Commandes de consultation de niveau                        | aucune spécification                                                                                | à spécifier                          |
| Cosmétiques liés aux niveaux                               | la progression sait accorder les récompenses du catalogue par niveau ; **aucun catalogue ni asset** | contenu d'Antoni, rien à inventer    |
| Déclencheurs chat propres à un viewer ; alias de commandes | évoqués par Antoni (10/11) ; Commands V2 a la base des commandes publiques                          | à spécifier                          |
| Passe expérience sur 2–3 modules existants                 | proposé le 08/11                                                                                    | après la V1                          |
| Annonces automatiques des gros gains du Casino             | réglage existant (`casino.announce`, coupé)                                                         | décision d'Antoni après l'essai réel |

Contraintes communes : le Core décide ; les Jetons sont sans valeur monétaire ; un partage dans le chat se fait par
bouton, jamais automatiquement ; un module = socle Core + module de session de l'extension v2.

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

- SAMMI ne doit jamais être réactivé. StreamElements garde les dons et l'affichage du chat (remplacement par une
  Chatbox Raptoru livrée, remplacement scène par scène sur GO, § 2.4) ; ses points sont gelés. **SE.Live est désactivé dans OBS** (10/11). Les URL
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
- Autonomie (27/11) : l'agent fusionne seul une PR verte ; GO explicite d'Antoni pour la Production (déploiement,
  variables, migrations), les releases Studio, la publication Twitch, l'économie Twitch et les dépenses.

## 6. En pause, suspendu ou étude seulement (ne pas relancer sans demande d'Antoni)

| Sujet                                                                  | État                                                                                                                                                                                 | Trace                                                                                                         |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| **Personnalité IA conversationnelle de LeCroupier_** (« Croupier IA ») | **Suspendu depuis le 12/11, sans date de reprise.** Ne proposer ni modèle, ni test, ni fine-tuning, ni budget. Ne pas confondre avec le bot opérationnel (§ 1), qui reste en service | branche locale `study/croupier-ia-etude` (`2f64cc24`), `docs/croupier-ia/README_ARCHIVE.md` sur cette branche |
| Le Panthéon                                                            | concept en pause depuis le 14/11, non validé pour le développement ; les idées d'Antoni et les propositions d'agent ne sont pas des décisions                                        | `docs/pantheon/` non suivi par Git                                                                            |
| Collection / « Archives du stream »                                    | étude seulement (14/11) ; aucun développement demandé ; partir d'un catalogue existant sous licence                                                                                  | document Claude Docs du 14/11                                                                                 |
| Testeurs de l'extension en libre-service                               | construit en local, non poussé ; automatiser la console Twitch est interdit                                                                                                          | § 2.3                                                                                                         |
| Coffre mystère, Objectif de soirée, Chaudron des subs                  | Lab seulement ; décision d'Antoni                                                                                                                                                    | § 1                                                                                                           |
