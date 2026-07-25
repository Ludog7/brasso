---
labels: api, feature, P0
milestone: M10 — Socle transverse : options, apparence & identité
---
# M10-13 — api : dépôt du fichier de logo (multipart, bornes serveur, service du média)

## Contexte
{{M10-05}} a posé la **validation du chemin** (`logoPathSchema`) et publié les **bornes du fichier** en constantes `core` — `LOGO_ALLOWED_MIME_TYPES` (`image/png`, `image/jpeg`, `image/svg+xml`), `LOGO_ALLOWED_EXTENSIONS`, `LOGO_MAX_BYTES` (1 Mio). Mais **aucune route n'accepte le fichier** : `Settings.logoPath` ne peut aujourd'hui désigner qu'un média déjà présent sur le volume, déposé à la main.

Cet écart est réel et bloquant : le critère de démo de M10 est « la brasserie configure son nom, **son logo** et sa couleur de marque dans les Options générales et les retrouve appliqués à tout l'écran ». Sans dépôt, {{M10-08}} afficherait un champ que personne ne peut remplir — exactement le mode de défaillance « livrable mort » identifié en M9.

Le commentaire de `Settings.logoPath` (`schema.prisma`, M10-04) annonçait ces bornes « appliquées à l'upload (M10-05) ». La DoD de M10-05 ne demandait que le chemin contraint ; le dépôt est donc sorti sans porteur. Ce ticket lui en donne un.

SOURCE : SPEC-ORCHESTRATION §9.2 Q8 (blob local, jamais en base) ; ADR-12 (ressource `options`) ; commentaire `Settings.logoPath` (M10-04).

## Objectif
Un admin dépose un fichier de logo depuis les Options générales ; le fichier est validé **sur son contenu**, écrit sur le volume local, et servi à tous les écrans — y compris à l'écran de connexion, avant authentification.

## Périmètre technique
- `apps/api` : dépendance de parsing multipart, route de dépôt, route de service du média, écriture disque.
- `apps/api/src/modules/settings/` : le module existe — le dépôt s'y ajoute, il ne crée pas un module concurrent.
- Configuration : répertoire de médias en **variable d'environnement**, volume `docker-compose`.
- Réutilise **telles quelles** les constantes `core` de {{M10-05}} : aucune borne n'est redéclarée ici. Deux définitions de « 1 Mio » finiraient par diverger.
- Hors périmètre : la photo de membre (§9.2 Q8, même mécanique mais autre ressource et autres droits), toute UI ({{M10-08}}).

## Spécification

**A. Les bornes s'imposent au parseur, elles ne se vérifient pas après coup.** La taille maximale doit être passée en **limite du parseur multipart**, de sorte qu'un envoi de 500 Mio soit interrompu **pendant** la réception. Un contrôle effectué après lecture complète aurait déjà écrit le fichier — ou saturé la mémoire — avant de le refuser. Le dépassement répond **413**, pas 400 : le corps n'est pas invalide, il est trop gros.

**B. Le type se lit dans les octets, jamais dans ce que le client déclare.** Ni l'en-tête `Content-Type` de la partie, ni l'extension du nom de fichier envoyé ne font foi — les deux sont sous contrôle de l'appelant. Vérifier la **signature binaire** pour PNG et JPEG. Le SVG n'a pas de signature : il se valide comme du XML dont la racine est `<svg>`.

**C. Le SVG est le point dur — c'est du code, pas une image.** Un SVG peut porter `<script>`, des attributs `on*` et des `xlink:href` externes. Servi en `image/svg+xml` depuis la même origine que l'application, il devient un **XSS stocké** exploitable par quiconque a le droit de déposer un logo. Trois réponses possibles, à instruire et à trancher **dans la PR** :
1. **assainir** le document à la réception (retirer `<script>`, `<foreignObject>`, les attributs `on*` et les références externes) et ne stocker que le résultat assaini ;
2. **servir** le média avec un `Content-Security-Policy: sandbox` et un `X-Content-Type-Options: nosniff` qui neutralisent l'exécution ;
3. **retirer le SVG** de la liste des formats acceptés.

Aucune des trois n'est gratuite : (1) peut abîmer un logo légitime, (2) dépend d'un en-tête que le reverse-proxy doit préserver, (3) prive une association de son logo vectoriel. Ce qui n'est **pas** acceptable, c'est de stocker et servir un SVG arbitraire sans se prononcer. Si le format est conservé, la mesure retenue est **asservie par un test** portant un SVG contenant un `<script>`.

**D. Le nom du fichier est généré par le serveur.** Jamais celui fourni par le client, même « nettoyé » : le chemin stocké doit satisfaire `logoPathSchema` **par construction**, pas par filtrage. Un identifiant opaque plus l'extension déduite du type réellement détecté (**pas** de celui déclaré).

**E. Le remplacement supprime l'ancien fichier.** Après écriture réussie du nouveau et mise à jour de `Settings.logoPath`, l'ancien média est supprimé. Idem pour `PATCH /api/settings` avec `logoPath: null`, qui aujourd'hui efface la référence **sans** effacer le fichier. Un média orphelin sur le volume n'est pas une sauvegarde, c'est un déchet qui grossit à chaque changement de logo — et qui reste accessible à qui connaît son URL.

**F. Le répertoire de médias est une variable d'environnement, hors de l'image.** Il vit sur le **volume** de la VM (§9.2 Q8) : une image reconstruite ne doit pas emporter le logo, et une sauvegarde du volume doit le contenir. Le répertoire est créé au démarrage s'il n'existe pas. Documenter la variable dans `.env.example` et le montage dans `docker-compose.yml`.

**G. Le service du média est public — donc borné.** L'écran de connexion affiche le logo (ADR-12 §2) : la route de lecture est **non authentifiée**, comme `GET /api/settings/public`. Conséquences : elle est **rate-limitée**, elle ne sert **que** depuis le répertoire de médias (aucune construction de chemin à partir d'une entrée client), et un chemin inconnu répond de façon **non divulgante**. Attention au routage : Caddy ne dirige vers l'API que `/api/*`, `/auth/*`, `/health` et `/webhooks/*` (#215) — une nouvelle racine casserait le service en production sans casser un seul test.

**H. Dépôt réservé à `admin` et audité.** Route sous `(options, update)` — la matrice décide, pas l'interface. L'acte est tracé (`resourceType: settings`) comme l'est déjà `SETTINGS_UPDATE` : le **nom** du champ, jamais le contenu du fichier.

## Definition of Done
- [ ] Route de dépôt sous `(options, update)` — 403 asservi par un test pour `brasseur`, `caisse` et `rgpd`
- [ ] Taille maximale imposée **au parseur** (interruption pendant la réception), réponse **413** au dépassement
- [ ] Type déterminé par le **contenu** ; un PNG renommé `.svg` et un exécutable déclaré `image/png` sont tous deux refusés (tests)
- [ ] Position sur le SVG **tranchée et justifiée dans la PR** ; si le format est conservé, un test dépose un SVG contenant un `<script>` et prouve la mesure retenue
- [ ] Nom de fichier **généré par le serveur** ; le chemin stocké satisfait `logoPathSchema` par construction
- [ ] Ancien média supprimé au remplacement **et** sur `logoPath: null`
- [ ] Répertoire de médias en variable d'environnement, monté en volume, documenté dans `.env.example` et `docker-compose.yml`
- [ ] Route de service **publique**, rate-limitée, cantonnée au répertoire de médias, non divulgante sur un chemin inconnu
- [ ] Chemin d'API sous un préfixe déjà routé par Caddy (`/api/*`) — vérifié, pas supposé
- [ ] Bornes **réutilisées** depuis `@brasso/core` ({{M10-05}}) — aucune valeur redéclarée
- [ ] Dépôt audité
- [ ] Prettier passé sur **tous** les fichiers touchés ; CI verte

## Dépendances
Bloqué par : {{M10-05}} (chemin contraint, bornes publiées) — Bloque : {{M10-08}}, {{M10-09}}
