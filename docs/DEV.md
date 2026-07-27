# Brasso — manuel du développeur

> **Démarrer ici à chaque reprise de dev.** Ce fichier porte le *comment on
> navigue / build / teste* le projet. Il **complète** :
>
> - `CLAUDE.md` → les **règles** non négociables (ADR, conventions, wording).
> - `docs/SPEC-ORCHESTRATION.md` → cadrage, ADR détaillés, milestones.
> - `docs/SPEC-FONCTIONNELLE.md` / `docs/FORMULES-BRASSICOLES.md` → le métier.
> - `docs/RUNBOOKS.md` → l'**exploitation en production** (installation from scratch,
>   restauration, rotation des secrets, migrations, incidents, RGPD).
> - Les mémoires `brasso-avancement-M*` → l'**état d'avancement** courant.
>
> But : réduire le « coût d'orientation » (commandes, carte, config) à chaque
> reprise. Il ne remplace pas la lecture du code qu'on modifie, il y mène vite.

## Reprise en 30 secondes

1. `git log --oneline -5` + `git status` — où on en est.
2. Ouvrir le **corps du ticket** courant dans `docs/issues/M<n>/`.
3. Lire la **mémoire d'avancement** du milestone (`brasso-avancement-M<n>`) : ce
   qui est mergé, le prochain ticket, les points d'appui.
4. Brancher : `feat/<n°issue>-<slug>` (voir [Flux de contribution](#flux-de-contribution)).

## Stack (versions clés)

| Couche | Techno | Détail |
| --- | --- | --- |
| Runtime | **Node 22 LTS**, **pnpm 10** workspaces, **turborepo** | `package.json:engines` |
| API | **Fastify 5** + **Zod 3**, Argon2id, `@fastify/{cookie,cors,helmet,rate-limit,sensible}` | `apps/api` |
| DB | **Prisma 6** + **PostgreSQL 16** | `packages/db` |
| Web | **React 18** + **Vite 5** + **Tailwind 4** + shadcn/ui, **TanStack Query 5**, **Zustand 5**, react-router 6, `vite-plugin-pwa` | `apps/web` |
| Core | TS pur (zéro dep UI/DB), Zod, `fast-xml-parser` (BeerXML) | `packages/core` |
| Tests | **Vitest** partout (unitaire/intégration). **E2E Playwright** câblé dans `e2e/` (parcours critiques, M8-05+). | `apps/*/tests`, `e2e/` |
| Infra | Docker Compose (app + postgres + caddy), Caddy (TLS auto) | `docker-compose*.yml`, `Caddyfile` |

Détail complet : `SPEC-ORCHESTRATION.md` §1.

## Carte du repo

```
apps/
  api/   Fastify. src/modules/<domaine>/ = { routes, service, repository, schema }.ts
         src/plugins/ (auth, config, errorHandler, rbac) · src/rbac/matrix.ts (ré-export de la
         matrice de `core` — RBAC deny-by-default)
         17 modules — `ls apps/api/src/modules/` fait foi, la liste ci-dessous oriente :
           socle      auth · health · settings (options/identité) · audit (journal append-only)
           brassin    recipes · batches (+ Jour J, cycle) · equipment · referentials
           stock      stock
           membres    members
           caisse     transactions · mapping · reconciliation · alerts · webhooks · exports (CSV)
           affichage  display
  web/   React/Vite. src/features/<domaine>/ (logique + composants) · src/routes/ (pages)
         src/lib/ (api.ts, queryClient, utils) · src/stores/ (Zustand) · src/hooks/ · src/ui/ (shadcn)
packages/
  core/  Métier PUR (ADR-03). `ls packages/core/src/` fait foi : units.ts · formulas/ · engines/
         schemas/ (Zod) · stateMachine/ (Jour J) · batchCycle/ (jalons, calendrier) · stock/
         members/ · hub/ (caisse) · calculators/ · reference/ · equipment/ · water/
         beerxml/ · interchange/ · auth/ (politique du PIN) · media/ (logo) · rbac/ (matrice §3.5)
  db/    Prisma. prisma/schema.prisma · prisma/migrations/ · seed/ · scripts db:*
docs/    Specs, ADR (adr/), issues/M*/, patterns/, ce fichier
```

**Pattern module API** : une route déclare son couple (ressource, action) RBAC ;
`schema.ts` (Zod, souvent importé de `@brasso/core`) → `routes.ts` → `service.ts`
(règles) → `repository.ts` (Prisma, interface injectable pour tests en mémoire).

## Setup local (une fois)

```bash
cp .env.example .env          # puis renseigner (voir commentaires du fichier)
pnpm install                  # postinstall : prisma generate
docker compose -f docker-compose.dev.yml up -d   # Postgres local
pnpm --filter @brasso/db db:migrate               # applique les migrations
pnpm --filter @brasso/db db:seed                  # données de démo + admin (M1-02)
```

`.env` est **gitignoré** ; les secrets ne vivent qu'en variables d'env. L'API et
le seed lisent la racine via `--env-file=../../.env`.

**Port Postgres** : `docker-compose.dev.yml` publie `${POSTGRES_PORT:-5432}` — 5432
n'est qu'un **défaut**. Le poste de dev actuel tourne sur **5433** ; c'est le port de
`DATABASE_URL` dans `.env` qui tranche, pas ce document.

## Commandes du quotidien

| But | Commande |
| --- | --- |
| Tout (turbo) | `pnpm build` · `pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm dev` |
| Un package | `pnpm --filter @brasso/<core\|db\|api\|web> <script>` |
| **Core + couverture** | `pnpm --filter @brasso/core test:coverage` |
| API en watch | `pnpm --filter @brasso/api dev` |
| Web en watch | `pnpm --filter @brasso/web dev` |
| **E2E (Playwright)** | `pnpm test:e2e` (base de test **isolée** ; setup + prérequis : `e2e/README.md`) |
| Format (avant push) | `pnpm format` (écrit) · `pnpm format:check` (CI) |
| Prisma | `db:migrate` (dev) · `db:deploy` (prod) · `db:seed` · `db:reset` · `db:studio` · `db:generate` |

## Pipeline CI

`.github/workflows/ci.yml`, check requis **`ci`**, service Postgres 16. Étapes **dans
l'ordre** (reproductibles en local pour éviter un aller-retour) :

1. `pnpm install --frozen-lockfile`
2. `pnpm format:check` ← **Prettier** (voir piège CRLF ci-dessous)
3. `pnpm lint` ← ESLint 9 flat + `simple-import-sort`
4. `pnpm typecheck` ← `tsc --noEmit`
5. `pnpm test` ← Vitest. **Gate couverture `core` ≥ 90 %** (lines/branches/functions/statements) via `packages/core/vitest.config.ts`
6. `pnpm build`
7. `pnpm test:e2e` ← **Playwright** (M8-05) : install chromium puis parcours critiques contre l'app réelle (front + API + Postgres). Intégré au check `ci` → **bloquant** ; artefacts (trace/vidéo/rapport) uploadés à l'échec.

`main` est protégée : merge par PR uniquement, **CI verte**, **squash** only.

## Flux de contribution

1. **Un ticket = une branche = une PR.** Jamais de commit direct sur `main`.
2. Branche `feat/<n°issue>-<slug>` (ex. `feat/102-core-plan-jourj-schemas`).
3. Implémenter le ticket.
4. **Phase de test → agent `testeur`** (voir ci-dessous). Verdict GO avant commit.
5. PR : remplir le template (`.github/pull_request_template.md`), `Closes #<n>`.
6. CI verte → **squash merge** + suppression de branche (`gh pr merge <n> --squash --delete-branch`).
7. Un bug hors périmètre = un ticket `type:bug` sur le milestone courant, jamais de fix silencieux.

### Phase de test — agent `testeur` (Sonnet)

`.claude/agents/testeur.md`. La phase de test est **déléguée à Sonnet** : c'est
un travail d'implémentation et d'exécution volumineux, pas de conception.

**Partage des rôles.** L'agent principal décide *ce qui doit être prouvé* et lui
passe un **plan de test** (la liste des cas, tirée de la DoD du ticket). L'agent
`testeur` écrit ces tests, déroule la séquence CI locale complète (Prettier →
`format:check` → `lint` → `typecheck` → `test` → `build` → `test:e2e`) et rend un
**verdict GO/NO-GO** au format imposé par son fichier de rôle.

**Ce qu'il ne fait pas** — et c'est ce qui rend la délégation sûre :

- il **ne touche pas au code de production** (périmètre d'écriture = fichiers de
  test et fixtures) ;
- il **ne corrige aucun bug** qu'il découvre : il le rapporte en « bug candidat »
  avec une gravité proposée, l'ouverture du ticket reste à l'agent principal ;
- il **n'affaiblit aucun test** pour le faire passer (`.skip`, assertion
  relâchée, cas supprimé) ;
- il **ne tranche aucune ambiguïté** du plan : il s'arrête et rapporte.

Un NO-GO se traite en corrigeant le code (agent principal), puis en le
relançant — pas en discutant le verdict.

**Plafond sur la boucle : au 2ᵉ NO-GO sur un même ticket, on s'arrête et on
remonte à Ludo.** Un premier NO-GO est le fonctionnement normal du cycle : il
signale un défaut, on corrige, on relance. Un second sur le même ticket ne dit
généralement plus « il reste un bug » mais « le ticket est mal cadré » ou « le
plan de test est bancal ». Continuer à relancer à ce stade coûte cher et masque
le vrai problème : c'est l'agent principal qui boucle, pas le testeur. On expose
alors les deux verdicts et on décide — re-cadrer le ticket, revoir le plan, ou
scinder.

**Bornes côté testeur** (dans son fichier de rôle) : 2 tentatives d'écriture par
cas avant de le classer « non couvert », et **une seule** séquence CI complète,
déroulée en fin de run — pas après chaque retouche.

## Pièges connus

- **CRLF / Windows** : `core.autocrlf=true` fait échouer `pnpm format:check` **en
  local** (repo LF, CI verte). Vérifier ses fichiers ciblés :
  `npx prettier --check "<glob des fichiers touchés>"`. **Formater TOUS les
  fichiers touchés** (API *et* web *et* core) — une CI a déjà cassé pour un
  fichier API oublié.
- **`recipeSnapshot`** = `JSON.parse(JSON.stringify(RecipeWithDetails))` figé sur
  le batch (JSONB immuable). `steps` = `[{ type, name?, params, sortOrder }]` où
  `params` est validé par `stepParamsSchemaByType[type]` (core `schemas/recipeParts.ts`).
- **Unités** : toute conversion vit dans `packages/core/src/units.ts`, nulle part
  ailleurs (g, L, °C, SG brute, EBC, α en fraction, centimes).
- **Recette `PUBLISHED` immuable** (ADR-06/07) : l'éditer crée un `DRAFT` v n+1.
- **Wording ADR-11** (écrans pH/stabilisation/corrections) : « **indicateur**
  d'aide à la décision », jamais « conforme »/« sûr ».
- **Migration Prisma mergée = jamais modifiée** → nouvelle migration.

## Ancrages d'architecture (évitent de fouiller le code)

- **`core` est pur** (ADR-03) : aucune dépendance DB/UI, déterministe, testé
  isolément. Les schémas **Zod vivent dans `core`** (ADR-04) et **recopient** les
  enums Prisma (valeurs, pas d'import) — toute divergence est un bug.
- **Cycle recette → brassin → Jour J** :
  `recette PUBLISHED` → `batch` fige `recipeSnapshot` →
  `buildDayPlan(snapshot, equipment)` → `DayPlan` → `initDayState` →
  `transition(state, event)` **pur, serveur autoritaire** (ADR-08) →
  `phaseToDayPhase` pour la persistance (`DayPhase` Prisma).
- **RBAC deny-by-default** : matrice (ressource, action) dans
  `packages/core/src/rbac/matrix.ts` depuis M10-08 — `apps/api/src/rbac/matrix.ts`
  n'en est plus qu'un ré-export. Elle a migré dans `core` parce que le volet
  Options la **restitue** à l'écran (ADR-12) : l'API l'applique, le web l'affiche,
  et les deux lisent la même table. L'**autorité** reste l'API.
- **Front perf & PWA offline (M8-07)** : les pages sont **chargées à la demande**
  (`App.tsx` = `React.lazy` + `<Suspense>`, un chunk par route). Le bundle initial
  se limite au socle (vendor React + router + query + shell ≈ **252 kB / ~81 kB
  gzip** — avant split : un seul chunk **679 kB**). **Budget** = `build.chunkSizeWarningLimit:
  300` dans `apps/web/vite.config.ts` : une régression de poids (retour à un bundle
  monolithique) redéclenche l'avertissement Vite. **Offline (ADR-08)** : `vite-plugin-pwa`
  (workbox `generateSW`) précache **tous** les chunks émis (`globPatterns` `**/*.js`,
  y compris `DayScreen-*.js`) et pose `navigateFallback: index.html` → un rechargement
  hors ligne sur une route profonde sert le shell depuis le cache, puis l'`import()`
  du chunk de route résout depuis le précache. La **file d'actions offline** du Jour J
  (M4-14, IndexedDB) rejoue à la reconnexion.
  **Vérifier l'offline** : `pnpm --filter @brasso/web build && pnpm --filter @brasso/web preview`,
  ouvrir le Jour J d'un batch (SW installé), passer l'onglet **hors ligne**
  (DevTools › Network › Offline), **recharger** (le shell revient), dérouler une
  étape (l'action est mise en file), repasser **en ligne** → resynchronisation.
```
