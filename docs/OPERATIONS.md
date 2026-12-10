# Opérations — procédures utilisées

Procédures réellement employées, rédigées jusqu'au 24/10/2026, **corrigées le 08/11 et le 10/12/2026** (consolidations). L'état
courant est dans [PROJECT_STATUS.md](PROJECT_STATUS.md). Commandes de développement détaillées : [README](../README.md).

> **À savoir au 10/12.**
>
> - État de toute la chaîne en lecture seule : `node scripts/delivery/status.mjs` (main, CI, Core, bot, Studio,
>   extension, live). Livraison type : [AGENT_WORKFLOW.md](AGENT_WORKFLOW.md) § 11.
> - Dans Coolify, « Redeploy » relance le SHA **épinglé** par `coolify-deploy.mjs`, pas `main` (§ 3).
> - Site raptoru.fr (dépôt `raptorutwitch/Leaderboard-Jeu-des-mots`) : **fusionner sur `main` le déploie** (webhook
>   Coolify) ; vérifier ensuite `https://raptoru.fr/api/status` (`build` = SHA fusionné).
> - L'API Coolify répond sur `https://dashboard.raptoru.fr` (Coolify 4.6.0) ; `https://coolify.raptoru.fr` renvoie 502.
>   Exporter `COOLIFY_URL=https://dashboard.raptoru.fr` avant `coolify-deploy.mjs` : les scripts ont encore l'ancienne
>   adresse par défaut.
> - Dernière release Studio : **0.1.52** (10/12, workflow « Studio — construire / publier », § 5).
> - Bascule « Coulisses » du 07/11 et son retour arrière : [studio-refonte/OPERATION_COULISSES.md](studio-refonte/OPERATION_COULISSES.md).
>   Sauvegardes : [BACKUPS.md](BACKUPS.md). Architecture : [ARCHITECTURE.md](ARCHITECTURE.md).

> Toute action qui touche la Production (push, déploiement, migration, flag, variable, redémarrage, installation
> Studio, OBS, Wallet, sanction hors test consenti) exige le **GO explicite d'Antoni**, pour cette action précise.

## 1. Secrets et emplacements (ne jamais afficher un secret)

| Élément                                                                               | Emplacement                                                                      |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Jeton API Coolify (`raptoru-deploy-automation` : read, read:sensitive, write, deploy) | `~/.raptoru/coolify-token.txt`                                                   |
| Mot de passe OBS WebSocket                                                            | `~/.raptoru/obs-ws-password.txt`                                                 |
| Journal des déploiements                                                              | `~/.raptoru/deploy-journal.log`                                                  |
| `.env` locaux, jetons Twitch du PC, données Studio                                    | checkout principal (dossier de données de Studio) : [BACKUPS.md](BACKUPS.md) § 1 |
| Exports privés de la migration                                                        | `C:\Users\Antoni\Documents\Raptoru\_migration-exports\`                          |

Coolify 4.5.0 au 24/10 (4.6.0 le 07/11) : API en HTTPS sur `https://coolify.raptoru.fr` (**502 depuis le 04/11 : utiliser
`https://dashboard.raptoru.fr`**) (seulement `/api/`, jeton requis — [CICD.md](CICD.md)
§ 5) ; interface sur `https://dashboard.raptoru.fr` (ports directs fermés depuis Internet : § 8).
Applications : `raptoru-core` `3m7cputub9wt7nwx2k78cme3`, `raptoru-bot`
`hdbljqmwoq5364w0ypqmz46p`, `raptoru-core-staging` `leadrn7q8x0efkc9u6nxtdic` ; base `4jaqdyvzlelgwkyvuxhjy4mr`.
**Auto Deploy désactivé** (vérifié le 24/10) : un push ne déploie rien.

## 2. Développement et tests

- Installation, développement, contrôle complet : `npm install`, `npm run dev`, `npm run check` (lint, format,
  typage, tests, build). Lab complet (Core local + simulateurs) : `npm run studio` (Studio en profil Lab).
- Suites par paquet : `npm test` dans `apps/core-api` (`--maxWorkers=4`) et `apps/studio/server` (`--maxWorkers=2`) ;
  lancer sans ces limites sature PGlite (faux échecs par délai dépassé).
- PostgreSQL réel (concurrence, verrous) : base jetable `TEST_DATABASE_URL=postgres://…@127.0.0.1:…/<nom contenant test>`
  (la base est vidée), par exemple un conteneur `postgres:17-alpine` dédié ; liste : script `test:integration` de
  `apps/core-api/package.json`.
- E2E navigateur : `npm run e2e` (pile isolée, port 4399).
- Pendant le développement : typage et tests ciblés ; avant livraison : lint, typage et tests de ce qui a changé ;
  les suites globales et l'intégration tournent dans la CI de `main`, barrière de tout déploiement
  ([AGENT_WORKFLOW.md](AGENT_WORKFLOW.md) § 7).
- Échecs intermittents connus sous charge (relancer seuls) : crash Windows vitest `0xC0000409`, Studio `brb`,
  `alerts-twitch-chain`, `creepy`, `word-game-service`, `bonk-lab`, `sub-wheel` « bad port », `random-ban` (délai).

## 3. Déployer le Core ou le bot (Coolify)

Depuis le 25/10 : le workflow GitHub **« Déployer Core / bot »** (onglet Actions, sans ligne de commande) — mode
d'emploi, secrets et garde-fous dans [CICD.md](CICD.md). En local, le même outil et les mêmes règles :
`node scripts/coolify-deploy.mjs` dans un worktree à jour de `origin/main` (Node seul, sans dépendance ; le worktree
`raptoru-release` n'est plus l'unique copie). Il exige en plus la CI verte du commit sur `main` et l'absence de live.

1. Le SHA cible doit être sur `origin/main` et prouvé par sa CI (pousser d'abord, sur GO).
2. `node scripts/coolify-deploy.mjs plan core <sha40>` : lecture seule (commit déployé, fichiers, migrations de
   Production sélectionnées, fichiers lus par le bot, dernière sauvegarde) → verdict PRÊT / BLOQUÉ.
3. Migration présente : sauvegarde de la base < 60 min (« Backup now », [BACKUPS.md](BACKUPS.md) § 2), puis
   `--migrations-approved` (le Core applique la migration en post-déploiement ; le script lit les journaux et vérifie
   `applied:`), ou `--migrations-preapplied` (SQL appliqué à la main → conformité du schéma vérifiée sur la vraie base,
   puis enregistrement).
4. `… deploy core <sha40>` sans `--go` = simulation ; avec `--go` après le GO : suit le déploiement, vérifie le
   commit, `running:healthy`, `/health`, `/ready` → DÉPLOYÉ / ÉCHEC / BLOQUÉ et affiche la commande de retour.
5. Bot : seulement une fois le Core sur le SHA cible ; jamais en même temps que le Core ; jamais deux bots (bail).
6. Après : `… status core|bot`, supervision Studio verte, état du module concerné (sans action réelle).

**Déployer à la main dans Coolify** (constaté le 09/12) : l'outil écrit le SHA cible dans le champ « Git Commit SHA »
de l'application. Ce SHA reste **épinglé** : « Deploy » / « Redeploy » dans l'interface relance ce commit (et son image
déjà construite), jamais le dernier commit de `main`. Pour déployer un autre commit depuis l'interface : remplacer le
SHA complet dans « Git Commit SHA », « Save », puis « Deploy » ; retour arrière = remettre l'ancien SHA de la même
façon. Ne pas mettre `HEAD`. L'outil reste la voie normale ; il refuse pendant un live (verrou jamais contourné par
l'agent) : un déploiement en live est un geste d'Antoni, comme le 09/12 (Core `ba422280`).

Exemple réel (24/10) : sauvegarde 09:56 UTC → `plan core 0f753c1… --migrations-approved` PRÊT →
`deploy core 0f753c1… --migrations-approved --go` → `applied: 20261107130000_votekick_settings.sql`, 101 s.

## 4. Retour arrière

| Quoi            | Comment                                                                                                                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code Core / bot | `node scripts/coolify-deploy.mjs deploy core <sha précédent> --rollback --go` (idem avec `bot`) ; les migrations ne sont jamais annulées (additives, ignorées par l'ancien code)      |
| Une fonction    | ses deux flags (Core + bot, ex. `CAUTION_CHAT` / `CAUTION`, `VOTEKICK_CHAT` / `VOTEKICK`) à `false` dans Coolify, puis redémarrage Core et bot (~2 min chacun, bot ~75 s sans Twitch) |
| Bot VPS → PC    | [BOT_VPS_CUTOVER.md](BOT_VPS_CUTOVER.md) § 10 (stop Coolify, récupérer les jetons de `/data`, `run-production.ps1`)                                                                   |
| Base            | restaurer un dump Coolify dans une base (jamais sur la Production sans décision) ; format démontré le 20/10                                                                           |
| Studio          | réinstaller l'installateur précédent ([BACKUPS.md](BACKUPS.md) § 5)                                                                                                                   |

Variables de Production notables : Core `CAUTION_CHAT=true`, `VOTEKICK_CHAT=true` ; bot `CAUTION=true`,
`VOTEKICK=true`, `CAUTION_JOURNAL_FILE=/data/.caution-journal.json`, `VOTEKICK_JOURNAL_FILE=/data/.votekick-journal.json`
(posées par variables tant que l'image du bot n'inclut pas `cf21c4b`).

## 5. Studio

### Release officielle (`npm run studio:release`)

Pipeline et règles : [README](../README.md) « Studio releases ». Publie sur `raptorutwitch/raptoru-studio-releases`
(au 15/11 : **0.1.38** ; en pratique par le workflow GitHub « Studio — construire / publier » — [CICD.md](CICD.md) § 3). Depuis le 21/10 (CLAUDE.md) :
commit, push et release **seulement sur demande explicite d'Antoni** ; un lot « validé en local » ne suffit pas. Exige
un `main` propre : jamais depuis le checkout principal (fichiers non commités).

### Build local de test (`0.1.7-sup.N`, utilisé du 23 au 24/10) — **historique, ne plus utiliser**

Lab actuel : `npm run studio:lab` (Core local réel, [studio-refonte/architecture/GUIDE_LAB.md](studio-refonte/architecture/GUIDE_LAB.md)) ;
développement : `npm run studio`.

Clone de build `C:\Users\Antoni\Documents\rs-vk` (porte le patch `sup-wt` non commité ; remote = `vk-wt`, push désactivé) :

1. `git fetch origin <branche>` ; mettre le patch de côté (`git stash push`), `git checkout --detach <sha>`,
   `git stash apply` (fusion à 3 voies ; garder la stash comme copie de secours) ;
2. `npm run build` ; `cd apps/studio/desktop && node scripts/stage.mjs` ;
3. version `0.1.7-sup.N` dans `stage/app/package.json` et `stage/app/build-info.json` (build local, jamais publié) ;
4. `npx electron-builder --config electron-builder.json --win --x64 --publish never` → `release\Raptoru Studio Setup 0.1.7-sup.N.exe` ;
5. sur GO : vérifier qu'OBS n'est ni en live ni en enregistrement et qu'aucun vote / mute n'est en cours ; sauvegarder
   `%APPDATA%\Raptoru Studio` et `%APPDATA%\@raptoru` (tar dans `Documents\studio-backup-<date>-avant-supN\`) ;
   installer en silence (`Setup.exe /S`) ; relancer Studio ;
6. vérifier : `build-info.json` installé, `/api/supervision`, `/api/votekick/state`, état OBS au repos ([BACKUPS.md](BACKUPS.md) § 6).

## 6. Vérifications sans effet (lecture seule)

- Core : `https://core.raptoru.fr/health` et `/ready` ; `coolify-deploy.mjs status core|bot|core-staging`.
- Tout en un : `node scripts/delivery/status.mjs`. Site : `https://raptoru.fr/api/status` (`build`).
- Copie de la base hors VPS : `node scripts/vps/verify-pgdump.mjs <fichier.dmp> wallets wallet_transactions`
  ([BACKUPS.md](BACKUPS.md) § 2).
- Studio (en-tête `x-raptoru-studio: 1`, `127.0.0.1:4100`) : `/api/supervision`, `/api/control/status`,
  `/api/votekick/state`, `/api/votekick/settings`, `/api/caution/state`.
- OBS (obs-websocket, mot de passe ci-dessus) : `GetStreamStatus`, `GetRecordStatus`, filtres de « Micro » et de
  « overlay cam shushu » (état de référence : [BACKUPS.md](BACKUPS.md) § 6).
- Horloge : `w32tm /query /status` (synchronisation horaire attendue depuis le 24/10).

## 7. Extension Twitch

Emballage unique, dans `apps/twitch-extension` : `node scripts/package.mjs --target production --shell v2` (`--check`
pour tout vérifier sans écrire). Production refusée sans `release-inventory/INVENTAIRE-<dernier commit d'extension>.md`
qui liste exactement les commits depuis `PUBLISHED` et porte « Validé par Antoni : oui » ; le ZIP et son `.sha256`
vont dans `release/` (jamais dans Git). Aperçu local de toute l'extension (revue ergonomique, données fictives) :
`Apercu extension complete.cmd` (serveur sans fenêtre, `127.0.0.1:4481`) et `Arreter apercu extension.cmd`. Publication **manuelle par Antoni**
dans la console Twitch (Hosted Test puis Release). Version réellement servie : à lire dans la console (non vérifiable
depuis le dépôt). Détails : `apps/twitch-extension/README.md`.

## 8. Administration de Coolify (HTTPS, ports)

État depuis le 25/10 ~13:50 UTC :

- interface : `https://dashboard.raptoru.fr` (Traefik, Let's Encrypt renouvelé automatiquement) ; le temps réel
  (`/app`) et le terminal web (`/terminal/ws`) passent eux aussi par 443. API : `https://coolify.raptoru.fr` (§ 1) ;
- 8000 (interface), 6001 (temps réel) et 6002 (terminal) sont **fermés depuis Internet, en IPv4 et IPv6**. Docker les
  publie toujours, et ufw (qui n'autorise que 22, 80, 443) ne filtre pas les ports publiés par Docker : ils sont fermés
  par `scripts/vps/coolify-admin-ports.sh`, installé sur le VPS (`/usr/local/sbin/raptoru-coolify-admin-ports`, copie
  `/root/coolify-admin-ports.sh`) et réappliqué à chaque démarrage de Docker par l'unité
  `raptoru-coolify-admin-ports.service` ;
- règles : chaîne `RAPTORU-ADMIN` (iptables et ip6tables), appelée depuis `DOCKER-USER` et `INPUT` : rejet des
  connexions arrivant par `eth0` vers 8000/6001/6002. 22, 80, 443 et ufw ne changent pas ; le VPS garde son accès
  local et les conteneurs leurs connexions sortantes ;
- vérifié le 25/10 : de l'extérieur, 8000/6001/6002 filtrés et 22/80/443 ouverts (IPv4) ; tableau de bord, temps réel
  et terminal ; API Coolify depuis le PC et depuis GitHub (« État de la livraison », run `40199613634`) ; Core, bot et
  Studio. IPv6 : aucun point de test externe disponible (PC sans IPv6, aucun enregistrement `AAAA`) ; règles ip6tables
  posées sur le VPS, effet démontré sur un VPS simulé (Docker 29, réseau IPv6 traduit comme celui de Coolify).

Accès root de secours : la **console VNC de Contabo** (validée par Antoni le 25/10), indépendante du réseau du VPS et
de son pare-feu. SSH (port 22 ouvert) n'a pas été vérifié depuis le PC (aucune clé). Le terminal du tableau de bord
n'est pas un secours : il dépend de Coolify, de Traefik et de Docker.

| But (terminal root du VPS)                                                | Commande                                                                                                  |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| État                                                                      | `iptables -S RAPTORU-ADMIN; ip6tables -S RAPTORU-ADMIN; systemctl is-enabled raptoru-coolify-admin-ports` |
| Rouvrir tout de suite (jusqu'au prochain redémarrage de Docker ou du VPS) | `iptables -F RAPTORU-ADMIN; ip6tables -F RAPTORU-ADMIN`                                                   |
| Retirer complètement (règles et unité)                                    | `raptoru-coolify-admin-ports --undo`                                                                      |
| Refermer                                                                  | `sh /root/coolify-admin-ports.sh --close` (refuse si `https://dashboard.raptoru.fr/login` ne répond pas)  |

Si le tableau de bord HTTPS est en panne : rouvrir (ligne 2), utiliser `http://62.84.187.170:8000`, puis refermer.
Mise en place sur un autre serveur : coller le script dans un terminal root, comparer son empreinte SHA-256 à celle du
dépôt, puis `--close` ; après coup, vérifier les ports depuis l'extérieur.
