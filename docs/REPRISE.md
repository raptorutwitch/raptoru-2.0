# Reprise : point d'entrée unique (Claude Code, Codex, ChatGPT ou autre)

**Checkpoint du 11/12/2026 : audit Casino livré** (après le rebranding du 10/12 soir). À lire **en premier**, puis vérifier l'état soi-même (§ 4). Les règles de
[`../CLAUDE.md`](../CLAUDE.md) priment sur tout outil ou plugin. Version précédente de ce fichier (22/11 → 09/12, avec
tous les blocs datés Casino, Chaos, Chatbox, Dragon) :
[archive/REPRISE_2026-11-22_2026-12-09.md](archive/REPRISE_2026-11-22_2026-12-09.md). Résumé à coller dans ChatGPT :
[REPRISE_CHATGPT.md](REPRISE_CHATGPT.md).

## 0. Résumé compact

```text
Raptoru 2.0 — checkpoint du 10/12/2026 soir (source : docs/REPRISE.md, dépôt public raptorutwitch/raptoru-2.0, branche main)
Plateforme de stream auto-hébergée du streamer Twitch raptoru_ (id 83603689). Antoni décide seul.
Le Core décide (données, Jetons, règles), le bot LeCroupier_ parle à Twitch, Raptoru Studio (Electron, PC d'Antoni)
pilote OBS, l'extension Twitch et raptoru.fr parlent aux viewers. SAMMI abandonné. Dépôt public : aucun secret.

Production (10/12 17:20 UTC) : Core 170324c5 (= main ; rebranding, favoris), bot df3adb5e (à jour),
Studio 0.1.53 publiée (installée : 0.1.51 jusqu'au clic d'Antoni), site 581e0017 (PR #117), extension publique
be1744e75f63 (20/11). 84 commits d'extension non publiés (Casino, Interactions, modération, Jeu des mots, rebranding) : ZIP
6b71ef89c091 prêt (inventaire ad015cb4c63b validé sur GO écrit), à téléverser par Antoni.
PROCHAINE ÉTAPE : V1 officielle = publication Twitch de cette version (docs/ROADMAP.md § 0, docs/BILAN_V1_2026-12-10.md).
Derniers lots : Dragon Overlay complet (09/12 ; palettes au Core, presets, modération Studio, « Couleur Dragon », ligne
du Dock acceptée par Antoni le 10/12), Blackjack (Split d'As, fin de manche, émotes), scènes OBS, Chatbox.
Idées classées par Antoni le 10/12 (docs/ROADMAP.md § 3). Livrés le 10/12 : Jeu des mots dans l'extension (#168),
modération Dragon dans l'extension et les fiches (#169), aperçu local de toute l'extension (#170, « Apercu extension
complete.cmd » / « Arreter apercu extension.cmd », 127.0.0.1:4481). PROCHAIN MANDAT : rebranding de l'extension à
partir du rapport ergonomique d'Antoni (il parcourt l'aperçu). Timeouts Twitch : comportement actuel conservé
jusqu'à une décision dédiée (docs/TWITCH_TIMEOUT_EXTENSION.md). Futurs : monnaies
personnalisées et Événements, défis, cosmétiques, catalogue des commandes, Le Panthéon (dépôt privé
raptorutwitch/pantheon). StreamElements ne garde que les dons.
REBRANDING LIVRÉ (10/12 soir, GO écrit, PR #174, main 170324c5) : Core 170324c5 déployé (migration favoris appliquée
après sauvegarde ; retour 454991c8), bot df3adb5e inchangé, Studio 0.1.53 publiée, ZIP 6b71ef89c091 (84 commits,
inventaire ad015cb4c63b) à téléverser par Antoni. Hub et favoris, languette Tombola, profil, onglets Interactions,
modération Chaos, Jeu des mots temps réel. Non validé par Antoni (sauf la roue des raccourcis).
AUDIT CASINO LIVRÉ (11/12, GO écrit, PR #177, main 837f44c7) : Core 837f44c7 déployé hors live (sans migration ;
retour 170324c5 ; limites relues en Production), Studio 0.1.54 publiée, ZIP final raptoru-live-PRODUCTION-837f44c72c55-depuis-be1744e-87-commits-shell-v2.zip
(87 commits, inventaire dce832faf8c4 validé sur GO écrit) REMPLACE 6b71ef89c091. Blackjack : « Voir les cartes » dans
l'historique (cartes enregistrées à partir de ce Core ; les anciennes manches disent « Cartes non enregistrées »), « BJ »
pour les seuls naturels. Machine à émotes : mise max 1 % du solde (1 000 à 10 000), gain d'un tour ×500 la mise
(RTP 94,9 %), 4 réglages Studio (docs/CASINO.md § 13, § 19). Non validé par Antoni.
Niveaux : restauration WizeBot du 20/11 définitive (NE JAMAIS LA REJOUER).
Suspendu : personnalité IA de LeCroupier_ (ne rien proposer). Méthode : docs/AGENT_WORKFLOW.md § 0.
```

- **Gestes en attente d'Antoni** : installer Studio 0.1.54 (« Rechercher une mise à jour ») ; téléverser le ZIP
  `837f44c72c55` (remplace `6b71ef89c091`) (PROJECT_STATUS § 3), recette hors live, soumission ; télécharger la sauvegarde du 10/12 depuis
  Coolify (BACKUPS.md § 2) ; recetter le rebranding en Hosted Test ; décisions : timeouts, remboursement
  des points par un modérateur, Économie Casino de la V1.
- **Piège découvert le 09/12** : dans Coolify, « Redeploy » relance le SHA **épinglé** par l'outil, pas `main`
  ([OPERATIONS.md](OPERATIONS.md) § 3).
- Autonomie de l'agent (27/11) : il fusionne seul une PR verte ; GO explicite d'Antoni pour la Production, les releases
  Studio, la publication Twitch, l'économie Twitch et les dépenses.

## 1. Le projet

- **Raptoru 2.0** : la plateforme de stream du streamer Twitch `raptoru_` (identifiant 83603689). Antoni est l'unique
  décideur ; « **validé** » = testé à la main par Antoni, jamais un test automatique.
- **Le Core décide, le bot parle à Twitch, Studio pilote OBS et affiche, l'extension et le site parlent aux viewers.**

| Composant                    | Code                                                  | Technologie                            | Où il tourne         |
| ---------------------------- | ----------------------------------------------------- | -------------------------------------- | -------------------- |
| Core API                     | `apps/core-api`                                       | Node, Fastify, PostgreSQL 17           | Coolify (VPS)        |
| Bot `LeCroupier_`            | `apps/twitch-bot`                                     | EventSub, chat                         | Coolify (VPS)        |
| Raptoru Studio « Coulisses » | `apps/studio/{desktop,server,web}`                    | Electron                               | PC d'Antoni          |
| Extension Twitch             | `apps/twitch-extension`                               | HTML, CSS et JavaScript sans framework | hébergée par Twitch  |
| Contrats partagés            | `packages/schemas`                                    | Zod                                    | —                    |
| Schéma SQL                   | `supabase/migrations`                                 | SQL                                    | appliqué par le Core |
| Site raptoru.fr              | dépôt séparé `raptorutwitch/Leaderboard-Jeu-des-mots` | —                                      | Coolify              |

Monorepo npm workspaces + turbo. Environnements : **Production** (VPS + PC), **Lab** (Core local réel, base Docker,
jamais la Production), **Hosted Test** (extension visible des seuls comptes testeurs), **staging**
(`core-staging.raptoru.fr`). Architecture : [ARCHITECTURE.md](ARCHITECTURE.md) ; code par module :
[INVENTAIRE_MODULES.md](INVENTAIRE_MODULES.md). Hors du dépôt : StreamElements ne garde que les dons (page de don) ; ses sources de chat restent
masquées dans OBS (remplacement terminé le 10/12, [ROADMAP.md](ROADMAP.md) § 3.1).

## 2. Limites d'autonomie

Sans GO explicite d'Antoni pour l'étape (un mandat écrit peut le donner pour un lot entier) :

- **Production, Twitch, OBS** : push, fusion, déploiement Coolify, migration distante, variable ou drapeau,
  redémarrage, release ou installation de Studio, publication ou Hosted Test de l'extension, console Twitch, OBS,
  StreamElements, Spotify, Wallet (soldes, crédits, remboursements, sanctions), messages dans le vrai chat.
- **Destruction** : `git clean`, `reset --hard`, `checkout .`, réécriture d'historique, suppression de branche, de
  worktree, de sauvegarde, de média ou de données de Studio.
- **Contenu métier** : ne jamais inventer défis, montants, récompenses ni cosmétiques.
- **Dépôt public** : aucun secret, `.env`, jeton, dump, journal ni donnée de viewer ([../SECURITY.md](../SECURITY.md)) ;
  jamais une URL d'overlay StreamElements (elle contient une clé).
- **Validation d'un ZIP** : la ligne « Validé par Antoni : oui » est écrite par Antoni, jamais inventée.
- Une garde automatique qui refuse une opération ne se contourne pas : signaler l'action manuelle précise. Lancer un
  installateur de Studio est refusé par la garde : c'est Antoni qui installe.

Registre des décisions et de leurs raisons : [DECISIONS_TECHNIQUES.md](DECISIONS_TECHNIQUES.md). Méthode :
[AGENT_WORKFLOW.md](AGENT_WORKFLOW.md).

## 3. Où travailler sans rien casser

- **Checkout principal `C:\Users\Antoni\Documents\Raptoru 2.0`** : c'est le **dossier de données du Studio installé**
  (`.env`, jetons Twitch, `apps/studio/server/.runtime`). Il est sur `main` local `11ffe3f9`, très en retard sur
  `origin/main`, avec des dizaines d'entrées dans `git status`. On n'y travaille pas, on ne le nettoie pas, on n'y
  lance jamais `npm run studio`. Lire un document à jour depuis là : `git show origin/main:<chemin>`.
- **Worktrees** : uniquement dans `C:\Users\Antoni\Documents\Raptoru 2.0 - Worktrees\<nom>`, créés depuis
  `origin/main`. `agent` est réutilisable et garde les ZIP de l'extension sous `apps/twitch-extension/release/` (hors
  Git). `_recherches\` (même dossier, pas un worktree) garde les rapports de recherche privés (chatbox). Carte :
  [WORKSPACES.md](WORKSPACES.md) ; nettoyage proposé : [CLEANUP_LATER.md](CLEANUP_LATER.md).
- **Branche de référence : `main`** (GitHub `raptorutwitch/raptoru-2.0`). Une PR par lot, CI verte avant fusion.
- **Dossiers à ne jamais déplacer ni supprimer** : `Documents\Sauvegarde Raptoru 2.0`, `Documents\OBS-Backups`,
  `Documents\Raptoru 2.0 - Livraisons`, `Documents\Raptoru\_migration-exports\` (exports privés des niveaux, hors Git),
  `Documents\ChatGPT\Chatbox Twitch\` (copies des chatbox).
- **Ports du Studio installé** : 4100 (serveur et lecteurs OBS), 4110 (Dock), 3789. Tests : 4389–4399 (E2E),
  4471–4482 (banc de l'extension ; simulateur Casino détaché sur 4473 depuis `agent`). OBS WebSocket : 4455.
- **Tester sans toucher la Production** : `npm run studio:lab` depuis un worktree ; Casino :
  `npm run casino:bench -w @raptoru/twitch-extension`.

## 4. Vérifier l'état soi-même (lecture seule)

```sh
git -C "C:\Users\Antoni\Documents\Raptoru 2.0" fetch origin
git -C "C:\Users\Antoni\Documents\Raptoru 2.0" log --oneline -5 origin/main
git -C "C:\Users\Antoni\Documents\Raptoru 2.0" worktree list

# Depuis un worktree à jour (l'ancienne adresse coolify.raptoru.fr répond 502)
export COOLIFY_URL=https://dashboard.raptoru.fr
node scripts/coolify-deploy.mjs status core     # SHA déployé, santé, sauvegarde, bail du bot
node scripts/coolify-deploy.mjs status bot
curl -s https://raptoru.fr/api/status

# Studio installé
cat "$LOCALAPPDATA/Programs/Raptoru Studio/resources/app/build-info.json"

# Tout en un (main, CI, Core, bot, Studio, extension, live) — lecture seule
node scripts/delivery/status.mjs

# Extension : version publique déclarée et ZIP candidat
cat apps/twitch-extension/PUBLISHED
sha256sum "C:/Users/Antoni/Documents/Raptoru 2.0 - Worktrees/agent/apps/twitch-extension/release/raptoru-live-PRODUCTION-4b5064476488-depuis-be1744e-72-commits-shell-v2.zip"
```

Un écart avec le § 5 veut dire que quelqu'un a agi depuis : le comprendre avant d'agir. La version publique et le
Hosted Test de l'extension se prouvent dans la console Twitch (Antoni) ou en live par F12 ›
`shared/runtime-config.js` › `buildId`.

## 5. État exact au 10/12/2026

- Versions, environnements, problèmes ouverts, actions d'Antoni : [PROJECT_STATUS.md](PROJECT_STATUS.md) § 3, § 9,
  § 12 (relevé du 10/12, lecture seule).
- État de chaque module (développé, livré, validé, problèmes, reste, maturité) et feuille de route V1 :
  [ROADMAP.md](ROADMAP.md) § 0–1.
- Bilan transversal, données, publication Twitch : [BILAN_V1_2026-12-10.md](BILAN_V1_2026-12-10.md).
- Détail daté des lots du 22/11 au 09/12 (Casino, Chaos V2, Chatbox, Dragon, scènes OBS) et de leurs déploiements :
  [archive/REPRISE_2026-11-22_2026-12-09.md](archive/REPRISE_2026-11-22_2026-12-09.md) et le document de chaque module.

## 6. Comment reprendre dans une nouvelle session

1. Lire ce fichier (§ 0, § 5), puis [../CLAUDE.md](../CLAUDE.md) et [AGENT_WORKFLOW.md](AGENT_WORKFLOW.md) § 0.
2. Lancer les commandes du § 4 ; comparer avec [PROJECT_STATUS.md](PROJECT_STATUS.md) § 3.
3. [ROADMAP.md](ROADMAP.md) § 0 (V1), § 1 (état de chaque module) et § 3 (idées classées : clos, contenu, futurs,
   secondaires, à clarifier, abandonnés).
4. Au besoin, [PROJECT_STATUS.md](PROJECT_STATUS.md) (versions, tests, problèmes ouverts, actions d'Antoni).
5. Le document du module visé ([README.md](README.md) § 4), puis son code via
   [INVENTAIRE_MODULES.md](INVENTAIRE_MODULES.md).
6. Créer une branche dans le worktree `agent` (`git fetch` puis `git switch -c <branche> origin/main`) et y travailler.
7. Avant de s'arrêter : mettre ce fichier à jour, court ; le détail daté va dans `archive/` ou le journal du chantier.

**Principes de travail (décidés par Antoni ; détail : [AGENT_WORKFLOW.md](AGENT_WORKFLOW.md))** :

- lire ce checkpoint avant de travailler ; ne pas refaire un audit, une recherche ou une analyse déjà enregistrés
  (sauf si le code a changé depuis) ;
- privilégier les modifications concrètes, en grands lots autonomes ; décider seul des questions techniques
  ordinaires ; pas de validation intermédiaire inutile ;
- tests ciblés pendant le travail, puis vérifications d'intégration pertinentes avant la livraison ; la CI de `main`
  fait les suites complètes ; pas de batteries de tests sans nécessité ;
- attendre la CI en arrière-plan ; une instabilité connue sans rapport : une seule relance, signalée ;
- travailler dans les worktrees, jamais nettoyer ni réinitialiser le checkout principal ;
- respecter les autorisations propres à la Production et aux opérations sensibles (§ 2) : un GO vaut pour l'étape
  nommée, pas pour la suivante.

**Si on change de modèle ou d'outil** : ce fichier et [REPRISE_CHATGPT.md](REPRISE_CHATGPT.md) suffisent comme
contexte ; ne pas refaire une analyse qu'un document enregistre, sauf si le code a changé depuis.

## 7. À ne jamais rejouer ni faire

- **Restauration des niveaux du 20/11** : ne pas la rejouer, ni l'annuler, ni recalculer ses XP. Ne pas rétablir les
  annulations « normalisation » ou « import ».
- Rejouer la normalisation WizeBot du 15/11, l'import économique du 20/10 ou une migration déjà appliquée.
- Toucher aux soldes de Jetons hors d'un parcours prévu ; régénérer un ZIP de l'extension sans changement de code.
- Activer le Hosted Test sur `raptoru_` pendant un live ; téléverser ou publier l'extension à la place d'Antoni.
- Lancer `npm run studio` ou `git clean` / `reset` / `checkout .` dans le checkout principal.
- Réactiver SAMMI ou SE.Live ; modifier une scène, une source OBS ou un overlay StreamElements sans GO ; recopier une
  URL d'overlay StreamElements.
- Présenter un test automatique, un déploiement, un ZIP construit ou un Hosted Test comme une validation ou une
  publication.
- Relancer le projet suspendu de personnalité IA de LeCroupier_ ([ROADMAP.md](ROADMAP.md) § 3.6).

## 8. Risques connus

- Publication Twitch : `CASINO_EXTENSION=on` et `CHAOS_EXTENSION=on` ouvrent le Casino et Chaos à tous au moment
  même de la Release ; `chaos.enabled` et `dragon.enabled` décident des achats ([BILAN_V1_2026-12-10.md](BILAN_V1_2026-12-10.md)).
- Coolify : « Redeploy » relance le SHA épinglé ([OPERATIONS.md](OPERATIONS.md) § 3).
- Checkout principal très en retard : sa mise à jour demande un GO et une sauvegarde des données de Studio.
- Copies de la base hors VPS seulement manuelles ([BACKUPS.md](BACKUPS.md)).
- Deux fenêtres plein écran permanentes de Studio (Halloween, Chaos V1) si « Overlay actif » est allumé.
- Tests : plantage vitest Windows 0xC0000409 sous charge ; E2E instables connus, dont `progression-v2-level-up`
  ([AGENT_WORKFLOW.md](AGENT_WORKFLOW.md)).
- Détail : [PROJECT_STATUS.md](PROJECT_STATUS.md) § 9.
