/**
 * Schémas Zod des **options générales** de l'instance (M10-05, ADR-12 & ADR-14).
 *
 * ADR-04 : la validation vit dans `core`, réutilisée par l'API et le front —
 * l'écran d'options et la route qui l'alimente appliquent **les mêmes** bornes.
 * Un contrôle qui n'existerait que côté client ne contrôle rien ; un contrôle
 * qui n'existerait que côté serveur ferait perdre la saisie à l'utilisateur.
 *
 * Frontière de la ressource (ADR-12) : ce fichier ne décrit **que** les options
 * générales — apparence, services, templates. Les comptes, les rôles et les
 * réglages sensibles restent sous `parametres` et n'apparaissent pas ici.
 */

import { z } from "zod";

import { displayTemplateSchema } from "./enums.js";

// ── Identité ────────────────────────────────────────────────────────────────

/** Nom de l'association affiché dans le bandeau et sur l'écran de connexion. */
export const assoNameSchema = z.string().trim().min(1).max(120);

/**
 * Couleur de marque : hexadécimal `#RRGGBB` **plein**, normalisé en majuscules.
 *
 * Ni la forme courte (`#ABC`) ni la forme à canal alpha (`#RRGGBBAA`) ne sont
 * acceptées : ADR-14 dérive `--brand-foreground` et `--brand-accent` par un
 * calcul OKLCH sur trois canaux, et une transparence rendrait le contraste
 * mesuré dépendant du fond — donc invérifiable.
 *
 * La normalisation en majuscules est délibérée : `<input type="color">` émet des
 * minuscules, et refuser cette saisie serait absurde. On normalise à l'entrée,
 * ce qui tient l'invariant « `#RRGGBB` majuscule » posé en base (M10-04) sans
 * imposer à l'appelant une casse dont il ne dispose pas.
 */
export const BRAND_COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;

export const brandColorSchema = z
  .string()
  .regex(BRAND_COLOR_PATTERN, "Couleur de marque attendue au format hexadécimal #RRGGBB")
  .transform((value) => value.toUpperCase());

// ── Logo ────────────────────────────────────────────────────────────────────

/**
 * Bornes du **fichier** de logo (§9.2 Q8). Elles sont publiées ici parce que le
 * contrôle est partagé : l'écran de dépôt les applique avant l'envoi, la route
 * de dépôt les réapplique à la réception. SVG admis : le logo d'une brasserie
 * associative est souvent vectoriel, et il s'affiche à des tailles très
 * différentes (favicon, bandeau, plein écran du bar).
 */
export const LOGO_ALLOWED_MIME_TYPES = ["image/png", "image/jpeg", "image/svg+xml"] as const;
export const LOGO_ALLOWED_EXTENSIONS = [".png", ".jpg", ".jpeg", ".svg"] as const;
/** Taille maximale du fichier de logo : **1 Mio**, en octets. */
export const LOGO_MAX_BYTES = 1_048_576;

/**
 * Segments alphanumériques séparés par `/`, chaque segment **commençant par un
 * caractère alphanumérique**. Cette seule contrainte élimine d'un coup les trois
 * formes dangereuses : `..` (remontée d'arborescence), les fichiers cachés
 * (`.env`) et le chemin absolu (`/etc/...`). Les antislashs, les espaces, les
 * deux-points d'un schéma d'URL et l'octet nul sont hors alphabet.
 */
const LOGO_PATH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/;

/**
 * **Chemin** du logo, relatif au répertoire de médias — jamais l'image (M10-04).
 * L'extension est asservie à la liste des types acceptés : un chemin qui pointe
 * vers autre chose qu'une image serait servi tel quel par le front.
 */
export const logoPathSchema = z
  .string()
  .min(1)
  .max(255)
  .regex(LOGO_PATH_PATTERN, "Chemin de logo invalide (chemin relatif, sans remontée)")
  .refine(
    (value) => LOGO_ALLOWED_EXTENSIONS.some((ext) => value.toLowerCase().endsWith(ext)),
    `Extension de logo attendue parmi ${LOGO_ALLOWED_EXTENSIONS.join(", ")}`,
  );

// ── Services externes ───────────────────────────────────────────────────────

/**
 * Coordonnées de l'instance en **micro-degrés** entiers (degré × 1 000 000) —
 * même unité qu'en base (M10-04). Les bornes doublent volontairement la
 * contrainte `CHECK` posée en base : Zod protège l'API, le `CHECK` protège la
 * base d'une écriture SQL directe. L'un ne remplace pas l'autre.
 */
export const LATITUDE_MICRO_DEG_MAX = 90_000_000;
export const LONGITUDE_MICRO_DEG_MAX = 180_000_000;

export const latitudeMicroDegSchema = z
  .number()
  .int()
  .min(-LATITUDE_MICRO_DEG_MAX)
  .max(LATITUDE_MICRO_DEG_MAX);

export const longitudeMicroDegSchema = z
  .number()
  .int()
  .min(-LONGITUDE_MICRO_DEG_MAX)
  .max(LONGITUDE_MICRO_DEG_MAX);

// ── Vue de lecture ──────────────────────────────────────────────────────────

/**
 * Options générales telles que servies en lecture authentifiée. `assoName` est
 * **nullable** ici alors qu'il est obligatoire en base : une instance dont la
 * ligne `Settings` n'existe pas encore doit se lire sans faire échouer l'écran.
 */
export const settingsOptionsSchema = z.object({
  assoName: z.string().nullable(),
  logoPath: z.string().nullable(),
  brandColor: z.string().nullable(),
  weatherEnabled: z.boolean(),
  weatherLatitudeMicroDeg: z.number().int().nullable(),
  weatherLongitudeMicroDeg: z.number().int().nullable(),
  defaultDisplayTemplate: displayTemplateSchema,
});
export type SettingsOptions = z.infer<typeof settingsOptionsSchema>;

/**
 * État des services dont les identifiants vivent en **variables
 * d'environnement** (§9.2 Q7). Un booléen « configuré », **jamais** la valeur :
 * l'écran a besoin de savoir s'il peut proposer l'envoi d'un email, pas de
 * connaître le mot de passe SMTP.
 */
export const settingsServicesSchema = z.object({
  email: z.object({ configured: z.boolean() }),
});
export type SettingsServices = z.infer<typeof settingsServicesSchema>;

// ── Sous-ensemble public (avant authentification) ───────────────────────────

/**
 * Les **trois** champs lisibles sans authentification (ADR-12 §2), énumérés un
 * par un. Tout champ d'`options` est privé par défaut : élargir cette liste
 * exige un **amendement d'ADR-12**, pas une ligne de code.
 *
 * Cette constante documente et teste la borne ; elle ne la met pas en œuvre.
 * La mise en œuvre est la **construction littérale** de la réponse côté service
 * — un filtrage piloté par cette liste laisserait fuiter le prochain champ
 * ajouté le jour où quelqu'un l'y ajouterait sans y penser.
 */
export const PUBLIC_SETTINGS_FIELDS = ["assoName", "logoPath", "brandColor"] as const;

/**
 * Forme de la réponse publique. Tout est nullable : la réponse d'une instance
 * fraîchement installée doit avoir exactement la **même forme** et le **même
 * code de statut** que celle d'une instance configurée — une instance vierge ne
 * s'annonce pas comme telle (ADR-12 §2).
 */
export const publicSettingsSchema = z.object({
  assoName: z.string().nullable(),
  logoPath: z.string().nullable(),
  brandColor: z.string().nullable(),
});
export type PublicSettings = z.infer<typeof publicSettingsSchema>;

// ── Écriture ────────────────────────────────────────────────────────────────

/**
 * Corps de la mise à jour des options — **partiel** et **`.strict()`**.
 *
 * Deux distinctions portent tout le sens de ce schéma :
 * - champ **absent** = inchangé ; champ à **`null`** = effacé. Sans cette
 *   distinction, on ne pourrait pas retirer un logo sans en poser un autre.
 * - un champ **inconnu** est **rejeté** (400), jamais ignoré en silence. Une
 *   faute de frappe sur un nom d'option doit se voir immédiatement, sinon
 *   l'utilisateur croit avoir enregistré un réglage qui n'a jamais existé.
 */
export const settingsUpdateSchema = z
  .object({
    assoName: assoNameSchema.optional(),
    logoPath: logoPathSchema.nullable().optional(),
    brandColor: brandColorSchema.nullable().optional(),
    weatherEnabled: z.boolean().optional(),
    weatherLatitudeMicroDeg: latitudeMicroDegSchema.nullable().optional(),
    weatherLongitudeMicroDeg: longitudeMicroDegSchema.nullable().optional(),
    defaultDisplayTemplate: displayTemplateSchema.optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: "Au moins une option à mettre à jour",
  });
export type SettingsUpdate = z.infer<typeof settingsUpdateSchema>;
