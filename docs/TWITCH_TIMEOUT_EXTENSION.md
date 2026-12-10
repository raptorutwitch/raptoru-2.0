# Extension et timeouts / bans Twitch : pourquoi seul le mobile laissait jouer

Enquête du 10/12/2026 (branche `fix/ext-timeout`). Constat en live (Antoni) : des viewers en **timeout Twitch** ont
continué d'utiliser l'extension (interactions payantes) ; tous étaient sur l'**application mobile** Twitch, aucun sur PC.

Statut : **enquête, rien d'implémenté**. Le 10/12, Antoni a demandé de **conserver le comportement actuel** jusqu'à une
décision spécifique ; les options du § 5 restent ouvertes.

## 1. Résumé

- **Raptoru ne vérifie aucune sanction Twitch.** Ni l'extension ni le Core ne savent qu'un viewer est banni ou en timeout
  (prouvé, § 3). Un viewer qui atteint l'extension et envoie une requête est servi, quelle que soit sa sanction.
- **La différence PC / mobile vient du client Twitch, pas de notre code.** Les surfaces PC (panneau, composant vidéo)
  et mobile chargent exactement le même code (prouvé, § 3.1). Twitch a annoncé en 2021 que les utilisateurs bannis ne
  voient plus les extensions, et un développeur a signalé la même année que l'application mobile ne le respectait pas
  (§ 2.2). Un timeout étant pour Twitch un ban temporaire (même API, même événement), le site web cache très
  probablement l'extension pendant un timeout, l'application mobile non (**hypothèse forte**, non reproduite sur notre
  chaîne, § 4).
- **Twitch n'impose rien.** Les règles des extensions n'exigent plus de respecter bans et timeouts (règle 7.5 supprimée
  en 2021) et autorisent l'API de modération (§ 2.3).
- **Le seul comportement cohérent PC + mobile atteignable** est que le Core bloque lui-même les interactions payantes
  pendant un timeout et un ban. « Garder les interactions pendant un timeout » est autorisé par Twitch, mais ne peut pas
  être cohérent : sur PC, Twitch masque déjà l'extension (si l'hypothèse se confirme).

## 2. Ce que dit Twitch (sources officielles)

### 2.1 Le JWT de l'extension ne contient aucune sanction

[Extensions Reference](https://dev.twitch.tv/docs/extensions/reference/) : champs `exp`, `opaque_user_id`, `user_id`,
`channel_id`, `role`, `is_unlinked`, `pubsub_perms`. Pour `role` : « Type of user for whom this JWT has been signed »
(broadcaster, moderator, viewer, external). Pour `user_id` : « This is provided only for users who allow your extension
to identify them. » `onAuthorized` : « This callback is fired each time the JWT is refreshed. » `onContext` ne porte que
l'état du lecteur. **Aucun champ ni rappel ne parle de ban, de timeout ou de restriction de chat** (les mots n'apparaissent
pas sur la page).

### 2.2 Masquage des extensions pour les bannis : annonce de 2021, fuite connue sur mobile

[Extension Policy Update: Moderation](https://discuss.dev.twitch.com/t/extension-policy-update-moderation/30215), forum
des développeurs Twitch :

- jbulava (Twitch), 30/01/2021 : « as of November 9, 2020, banned users can no longer view Twitch Extensions. » et
  « policy 7.5 is no longer applicable and will be removed on February 12, 2021. »
- Altoar (développeur), 10/03/2021 : « extensions are still visible on the mobile Twitch app even after the user got
  banned. » (testé sur Android ; il précise que les bannis peuvent encore utiliser l'extension).
- jbulava, 11/03/2021 : « We've passed this along to the Extensions team to investigate. » Aucune suite trouvée.

Ce n'est pas de la documentation de référence : c'est une annonce sur le forum officiel. Elle parle de **bans** ; les
**timeouts** ne sont pas cités. Aucune page officielle ne dit qu'un viewer en timeout perd les extensions.

Autres fils (développeurs, pas Twitch) :
[Reading banned and timed out users through extension](https://discuss.dev.twitch.com/t/reading-banned-and-timed-out-users-through-extension/25142)
(BarryCarlyon : « Only the Get Banned users API with the scope »),
[Banned users and tokens](https://discuss.dev.twitch.com/t/banned-users-and-tokens/29044) (demande d'un
`isBanned(userId)` côté helper, jamais livrée).

### 2.3 Règles des extensions

[Guidelines and Policies](https://dev.twitch.tv/docs/extensions/guidelines-and-policies/), § 7 « Moderation » : 7.1 à 7.4
ne portent que sur le contenu publié par les viewers (« Extensions must provide broadcasters with the ability to remove
any user content »), et « Extensions may utilize Twitch's Moderation API to comply with these policies. » L'ancienne
7.5 (« Extensions must prevent users who have been banned or timed out from using chat in a channel from [submitting or
publishing user content] ») a été retirée le 12/02/2021. Rien sur les Bits ou les points pour un banni.

**Conclusion** : bloquer ou laisser jouer un viewer en timeout sont tous deux conformes. Bloquer avec l'API de
modération est explicitement permis.

### 2.4 Comment Twitch expose timeout et ban

| Source                                                                                                                                | Ce qu'elle donne                                                                                                                                                                                                                                                  | Droit requis                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| EventSub [`channel.ban`](https://dev.twitch.tv/docs/eventsub/reference/channel-moderation) v1                                         | « sends a notification when a viewer is timed out or banned ». `is_permanent` : « whether the ban is permanent (true) or a timeout (false). If true, `ends_at` will be null. » `ends_at` : fin du timeout.                                                        | `channel:moderate` (jeton du diffuseur)                                                            |
| EventSub `channel.unban` v1                                                                                                           | « when a viewer is unbanned … or when a viewer's timeout is removed before it ends. » **« A timeout that ends on its own doesn't send a notification. »** « The event doesn't say whether a ban or a timeout was removed. »                                       | `channel:moderate`                                                                                 |
| EventSub `channel.moderate` v2                                                                                                        | actions `timeout` (`expires_at`), `untimeout`, `ban`, `unban` (actions de modérateur seulement)                                                                                                                                                                   | plusieurs scopes `moderator:read:*`, dont `moderator:read:banned_users` ou `…:manage:banned_users` |
| EventSub [`channel.chat.clear_user_messages`](https://dev.twitch.tv/docs/eventsub/reference/chat#channel-chat-clear-user-messages) v1 | « A user was banned or put in a timeout, so all of their messages were cleared from chat. » Champs `target_user_id/login/name` seulement : **ni durée, ni distinction ban / timeout**.                                                                            | `user:read:chat` (le compte qui lit le chat)                                                       |
| Helix [Get Banned Users](https://dev.twitch.tv/docs/api/reference/moderation#get-banned-users)                                        | « Gets all users that the broadcaster banned or put in a timeout. » `expires_at` : fin du timeout, « or an empty string if the user is permanently banned ». Filtre `user_id` répétable. « The ID in broadcaster_id must match the user ID in the access token. » | `moderation:read` ou `moderator:manage:banned_users`, jeton du diffuseur                           |

Aide Twitch ([About bans, blocking and suspensions](https://help.twitch.tv/s/article/about-bans-blocking-and-suspensions),
extrait de recherche, la page exige JavaScript) : un banni « can still watch the stream (unless the channel owner has
enabled additional restrictions) » ; « A timeout is a temporary ban that lasts for a set period of time ». Rien sur les
extensions.

## 3. Ce que fait Raptoru (prouvé dans le code)

### 3.1 Extension : même code partout, aucune réaction aux sanctions

- `panel.html:17`, `mobile.html:19`, `video_component.html:35` chargent tous `app/boot.js` → `app/main.js`, « the ONE
  viewer entry of every surface » (`apps/twitch-extension/extension/app/main.js:1`).
- `app/main.js:127-153` : `onAuthorized` remplace le jeton et relit la session ; `onContext` et `onError` ne servent
  qu'à la trace ; `onVisibilityChanged` relit à la reprise. Aucune branche PC / mobile sur l'autorisation, aucune lecture
  de chat, de ban ou de timeout.
- `shared/timeout-debug.js` ne concerne pas les timeouts Twitch : c'est une trace réseau / cycle de vie, éteinte en
  Production (active seulement si l'identifiant de build contient `timeout-debug`, ligne 4).

### 3.2 Core : le JWT est vérifié, jamais la sanction Twitch

- `apps/core-api/src/ext/twitch-jwt.ts:42-85` : signature HS256, `exp`, `role`, `channel_id`, `opaque_user_id`,
  `user_id`. Rien d'autre n'est lu, car rien d'autre n'existe dans le jeton.
- `apps/core-api/src/ext/ext-facade.ts:228` résout l'appelant (`who`, l. 477-483 : rôle + identité + pseudo), puis
  route directement vers les achats (`/actions/tokens` l. 354, `/actions/redemption` l. 357, Casino, Chaos, Musique,
  boutique, Tombola, hôte de modules l. 374). Aucun appel à Twitch, aucune table de sanctions Twitch.
- Les seules restrictions appliquées sont **celles de Raptoru** (modération de l'extension / de Studio) :
  `lab_viewer_blocks` via `activeBlock` (`apps/core-api/src/lab-moderation/store.ts:413-431`), vérifié dans chaque
  service payant : Casino `casino/service.ts:531` et `casino/blackjack/service.ts:396`, Chaos `chaos/service.ts:487`,
  hôte de modules `modules/host.ts:523`, TTS `tts-lab/tts-lab-service.ts:370`, Soundboard
  `sound-lab/sound-lab-service.ts:744`, Bonk `bonk-lab/bonk-lab-service.ts:472`, boutique `event-shop/service.ts:443`,
  Tombola `raffle-lab/raffle-lab-service.ts:1104`, Random Ban `random-ban/service.ts:318`. Le commentaire de
  `ext-facade.ts:593` le dit : « never a Twitch sanction ».
- Les commandes de chat (`!tts`…) sont de fait bloquées pendant un timeout : le viewer ne peut pas écrire.

### 3.3 Ce que Raptoru reçoit ou peut déjà lire de Twitch

- **Déjà reçu en Production** : `channel.chat.clear_user_messages` est abonné par le bot quand la Chatbox est active
  (`CHATBOX_RELAY=true`) — `apps/twitch-bot/src/chatbox-forward.ts:39-44, 186-189`, `apps/twitch-bot/src/index.ts:250,
279` — et transmis au Core (`apps/core-api/src/chatbox/relay.ts:174-192`), qui ne s'en sert que pour effacer les
  messages de la Chatbox. Signal « banni ou timeout » sans durée.
- **Déjà lisible** : le bot sait lire Get Banned Users avec le jeton du diffuseur (`getBans`,
  `apps/twitch-bot/src/twitch/helix.ts:401-415`), utilisé par Random Ban et Caution ; `expires_at` vide = ban définitif.
- **Scopes accordés** (`packages/schemas/src/twitch-oauth.ts:2-27`, `docs/TWITCH_OAUTH.md`) : diffuseur `raptoru_` a
  `moderation:read` (suffit pour Get Banned Users) mais **pas** `channel:moderate` (requis par `channel.ban` /
  `channel.unban`). `LeCroupier_` a `moderator:manage:banned_users` et `user:read:chat`, pas les autres scopes de
  `channel.moderate` v2.

## 4. Cause : prouvé / hypothèse

| Point                                                    | Niveau                                                                                                                                                  |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Le Core accepte un achat d'un viewer banni ou en timeout | **Prouvé** (code, § 3.2)                                                                                                                                |
| Notre code ne traite pas PC et mobile différemment       | **Prouvé** (même entrée, § 3.1)                                                                                                                         |
| Le JWT ne porte aucune sanction                          | **Prouvé** (référence Twitch, § 2.1)                                                                                                                    |
| Twitch web masque les extensions aux bannis              | Annonce Twitch sur le forum officiel (2021), pas une page de référence                                                                                  |
| Twitch web les masque aussi pendant un **timeout**       | **Hypothèse forte** : timeout = ban temporaire pour Twitch (mêmes API et événement) et constat du live (aucun PC n'a pu) ; non documenté, non reproduit |
| L'application mobile ne masque pas                       | Signalé en 2021 (Android), cohérent avec le live ; non reproduit ici                                                                                    |

Vérification proposée (Antoni, 5 min, aucun risque) : un compte test mis en timeout 120 s sur la chaîne ; ouvrir la
chaîne sur PC (navigateur) et sur l'application mobile ; noter si l'extension apparaît et si un achat passe. Le même
test avec un ban (puis unban) tranche le cas définitif.

## 5. Options pour un comportement cohérent PC + mobile

Toutes reposent sur le Core : c'est lui qui décide de chaque achat, l'extension ne fait qu'afficher son refus.

### Option A — bloquer les interactions payantes pendant un timeout et un ban (recommandée)

Comportement : pendant un timeout, toute interaction payante de l'extension est refusée jusqu'à la fin du timeout
(message clair : « Tu es en timeout sur la chaîne : les interactions reviennent à HH:MM ») ; pendant un ban, refusée
jusqu'à l'unban. C'est ce que vit déjà un viewer PC (extension masquée) et un viewer chat (il ne peut pas écrire).

Deux façons d'alimenter le Core :

- **A1, sans nouvelle autorisation** : sur `clear_user_messages` (déjà reçu), le bot lit Get Banned Users pour ce viewer
  (`getBans`, `moderation:read` déjà accordé) et envoie au Core `{viewer, fin | définitif}`. Fin naturelle : la date
  `expires_at` suffit. Levée anticipée (`/untimeout`, unban) : pas d'événement dans ce mode, donc relecture périodique
  des seuls viewers actuellement sanctionnés (quelques appels par minute au plus) ou relecture au moment de l'achat.
  Limite : dépend de la Chatbox (`CHATBOX_RELAY`) ; l'abonnement serait à rendre indépendant.
- **A2, propre** : abonner le bot à `channel.ban` + `channel.unban` sur le jeton du diffuseur (le bot a déjà ce chemin
  d'abonnement, `apps/twitch-bot/src/index.ts:445-471`). `is_permanent` et `ends_at` arrivent directement, la levée
  anticipée aussi. Exige **`channel:moderate` sur `raptoru_` → nouvelle autorisation OAuth par Antoni** (ajout au profil
  `broadcaster`). Garder Get Banned Users pour la resynchronisation au démarrage (une coupure EventSub perd des
  événements).

Côté Core (A1 ou A2) : une table dédiée des sanctions Twitch (viewer, fin ou définitif, source, horodatage), **pas**
`lab_viewer_blocks` (clé primaire `(channel, viewer, module)` et liste de modules fermée, migration
`supabase/migrations/20261005120000_lab_moderation.sql:46-55` : une sanction Twitch écraserait ou heurterait un blocage
Raptoru, et un unban Twitch ne doit pas lever un blocage décidé par la modération Raptoru). Un seul contrôle partagé
« viewer bloqué » appelé là où `activeBlock` l'est déjà. Migration additive → étape de déploiement en classe D.

- Pour : identique PC, mobile et chat ; conforme et explicitement permis par Twitch ; réutilise le bot, `getBans` et les
  points de contrôle existants ; rien à changer dans l'extension (le refus du Core s'affiche déjà).
- Contre : migration + déploiement Core et bot ; A2 demande une autorisation Twitch ; le viewer identifié seulement
  (sans `user_id` partagé, il n'a de toute façon pas d'interaction payante).

### Option B — bloquer seulement les bans définitifs, laisser jouer pendant les timeouts

- Pour : répond au souhait de garder les interactions pendant un timeout ; Twitch ne l'interdit pas.
- Contre : **pas cohérent** : sur PC, Twitch masque (très probablement) l'extension pendant le timeout, et rien ne
  permet de la réafficher ; seuls les viewers mobiles joueraient, comme aujourd'hui. Un timeout sert aussi souvent à
  calmer un viewer : le laisser déclencher des sons ou des effets à l'écran va à l'encontre du geste du modérateur.

### Option C — ne rien changer

Les viewers mobiles en timeout ou bannis continuent d'acheter, les viewers PC non. Aucun travail.

### Ban définitif : points à trancher (avec A ou B)

- Interactions payantes, Casino, boutique, Tombola, transferts : refusés tant que le ban dure.
- Solde et historique : **conservés** (aucune confiscation ; un unban rend tout, la modération garde la trace). Toucher
  au Wallet serait une décision économique distincte.
- Achats déjà en file au moment du ban (TTS, sons, Chaos) : les laisser jouer ou les annuler avec remboursement ?
  Proposition : annuler et rembourser ce qui n'a pas encore été joué, comme un refus de modération.

## 6. Ce qui demande Antoni

1. Choisir A, B ou C, et la règle du ban définitif (§ 5).
2. Faire le test du § 4 (confirme l'hypothèse sur le timeout côté PC).
3. Si A2 : réautoriser `raptoru_` avec `channel:moderate` (Studio › connexions Twitch, après ajout du scope au profil).
4. GO de Production pour la migration, le déploiement Core + bot et l'abonnement EventSub.

Aucune de ces étapes n'a été faite. Aucun scope, abonnement ni réglage n'a été modifié.
