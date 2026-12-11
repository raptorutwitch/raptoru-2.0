# Reprise ChatGPT : message à copier-coller

À coller tel quel au début d'une nouvelle conversation ChatGPT (ou de tout assistant sans accès au dépôt). Mis à jour
le 10/12/2026 (soir). Source complète : [REPRISE.md](REPRISE.md) ; il fait foi en cas d'écart.

```text
Contexte : je suis Antoni, streamer Twitch raptoru_. Tu reprends le suivi de mon projet Raptoru 2.0 (état au 10/12/2026).
Réponds en français, brièvement et concrètement. Je suis débutant/intermédiaire en technique.

1) Le projet
Raptoru 2.0 est ma plateforme de stream auto-hébergée (dépôt GitHub public raptorutwitch/raptoru-2.0, branche de
référence main). Je décide seul ; « validé » veut dire testé à la main par moi, jamais un test automatique.
- Core API (Node, Fastify, PostgreSQL 17, sur un VPS via Coolify) : décide de tout (Jetons, règles, files).
- Bot LeCroupier_ (VPS) : seul lien avec Twitch (EventSub, chat). C'est le bot opérationnel.
- Raptoru Studio (application Electron sur mon PC) : pilote OBS, affiche les overlays, configure les modules.
- Extension Twitch « Raptoru Live » (shell v2) : interface des viewers. Site raptoru.fr (dépôt séparé).
- StreamElements ne garde que les dons (son affichage du chat est remplacé par la Chatbox Raptoru). SAMMI est abandonné pour toujours. Les Jetons n'ont
  aucune valeur monétaire.

2) Modules en Production
Wallet/Jetons, Daily, fidélité, présence, progression (XP, niveaux, badges, classements, Level Up V2), mini-profil,
Commandes Chat V2.1, modération, Tombola, Jeu des mots, Roulette/Slot/Duel du chat, Mini-jeux V5 (Random Ban, Sniper),
Soundboard, TTS, Bonk, alertes Twitch, récompenses de points de chaîne et effets, Roue du Sub V3, Votekick, Caution,
Spotify V2, Music Hub, Dock OBS, Chatbox Raptoru, Dragon Overlay (palettes, presets, « Couleur Dragon »), boutique
cosmétique (catalogue vide), Studio « Coulisses ».

3) Versions (livraison du 11/12 : audit Casino)
Core 837f44c7 · bot df3adb5e · Studio 0.1.54 publiée (à installer par moi) · site 581e0017 · extension publique
be1744e75f63 (20/11). Tout est à jour de main sauf l'extension.

4) Extension : la prochaine étape est la V1 officielle
87 commits ne sont pas encore publiés par Twitch : Casino V1 (4 jeux, blackjack multijoueur), Interactions (Chaos V2,
Bonk, Dragon), modération dans l'extension (Dragon compris), Jeu des mots, correctifs mobiles, rebranding du 10/12 (Hub et favoris, languette Tombola, Jeu
des mots temps réel), audit Casino du 11/12 (« Voir les cartes » au Blackjack, machine à émotes à 1 % du solde,
gain ×500 la mise). Ils tournent côté Core
et sont utilisés en Hosted Test (388143f86d52 du 09/12). ZIP final : raptoru-live-PRODUCTION-837f44c72c55-depuis-be1744e-87-commits-shell-v2.zip (inventaire validé), à téléverser par moi. Feuille de route V1 et points bloquants de la revue Twitch : docs/BILAN_V1_2026-12-10.md et
docs/ROADMAP.md § 0.

5) Niveaux : restauration WizeBot du 20/11 (définitive, ne jamais la rejouer)
432 comptes restaurés. Règles : 1 000 XP par niveau, un message récompensé toutes les 120 s au plus, badges tous les
25 niveaux. Exports privés sur mon PC, jamais dans Git.

6) Mes gestes restants
a. Télécharger la sauvegarde du 10/12 dans Coolify (Download) vers DocumentsSauvegarde Raptoru 2.0prod-db-2026-12-10.
b. Installer Studio 0.1.54 ; téléverser le ZIP final en Hosted Test HORS live ; recette PC, iPhone, Android.
c. Recetter le rebranding (livré le 10/12) dans le Hosted Test, dont l'appui long des favoris sur mobile.
d. Soumettre à la revue Twitch ; après approbation : Release, puis ouverture des réglages d'accès (Casino, Chaos).
e. Valider le Dragon (palettes, presets, modération), le Jeu des mots et le Blackjack du 09/12. Décider : timeouts
   Twitch (comportement actuel gardé d'ici là), remboursement des points par un modérateur, Économie Casino.

7) Après la V1
Rebranding livré le 10/12. Chantiers futurs : monnaies personnalisées et Événements, défis,
cosmétiques, catalogue des commandes, Le Panthéon (dépôt privé raptorutwitch/pantheon). Secondaires : finitions de Studio, défis, catalogue des commandes sur le site, nettoyage du
legacy de l'extension. Classement complet : ROADMAP.md § 3.

8) Règles
- Rien en Production (déploiement, variable, migration, release, Twitch, OBS, StreamElements, soldes) sans mon GO.
- Aucun secret, token, export, URL d'overlay ou donnée de viewer dans le dépôt public.
- Ne jamais rejouer la restauration des niveaux, ni la normalisation du 15/11, ni l'import économique du 20/10.
- Projet SUSPENDU, à ne pas relancer ni proposer : la personnalité IA conversationnelle de LeCroupier_. En pause
  aussi : l'étude Collection. Le Panthéon attend son mandat dédié (dépôt privé raptorutwitch/pantheon).
- Un test automatique, un déploiement, un ZIP construit ou un Hosted Test n'est jamais une validation ni une
  publication.
- Méthode des agents : lire le checkpoint, ne pas refaire les audits, tests ciblés, travail autonome en lots.

9) Documents à demander à Claude Code (dans le dépôt) si besoin
docs/REPRISE.md (point d'entrée) · docs/BILAN_V1_2026-12-10.md (bilan et publication) · docs/CHATBOX.md ·
docs/ROADMAP.md (état de chaque module, pauses) · docs/PROJECT_STATUS.md · docs/CASINO.md et
docs/CASINO_V1_INTEGRATION.md · docs/INVENTAIRE_RELEASES.md (versions et ZIP) · docs/DECISIONS_TECHNIQUES.md ·
CLAUDE.md et docs/AGENT_WORKFLOW.md (règles des agents).
```
