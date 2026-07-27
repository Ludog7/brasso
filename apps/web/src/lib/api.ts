/**
 * Client HTTP de l'API Brasso. En dev, les requêtes relatives passent par le
 * proxy Vite (même origine → cookie de session conservé) ; en prod, Caddy relaie
 * `/auth` vers l'API. `VITE_API_URL` permet de cibler une origine explicite.
 */
import type {
  AssociativeRole,
  BjcpStyle,
  CatalogKind,
  ConsentType,
  DayEvent,
  DayPhase,
  DayPlan,
  DayState,
  EquipmentProfileInput,
  IngredientCategory,
  IngredientUse,
  MembershipStatus,
  PreBoilCorrection,
  ProcessStepType,
  PublicSettings,
  RecipeIngredientInput,
  RecipeStepInput,
  SettingsOptions,
  SettingsServices,
  SettingsUpdate,
  StepTiming,
  StockUnit,
} from "@brasso/core";

import { notifySessionExpired } from "./sessionExpiry";

const BASE: string = import.meta.env.VITE_API_URL ?? "";

/** Vue publique d'un utilisateur (miroir de `AuthUser` côté API). */
export interface User {
  id: string;
  email: string;
  displayName: string;
  roles: string[];
}

interface ApiErrorBody {
  error?: { code?: string; message?: string; details?: unknown };
}

/** Erreur HTTP portant le code métier de l'enveloppe `{ error: { code, details? } }`. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Charge structurée des erreurs < 500 (ex. manquements de publication, 422). */
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * Extrait les manquements d'un refus de publication (422 `NOT_PUBLISHABLE`, ADR-06).
 * Renvoie la liste des messages (déjà rédigés ADR-11) si l'erreur est bien un refus
 * de publication ; `null` pour toute autre erreur (à traiter génériquement).
 */
export function publicationErrors(error: unknown): string[] | null {
  if (!(error instanceof ApiError) || error.code !== "NOT_PUBLISHABLE") {
    return null;
  }
  const details = error.details;
  if (details && typeof details === "object" && "errors" in details) {
    const errors = (details as { errors: unknown }).errors;
    if (Array.isArray(errors) && errors.every((e) => typeof e === "string")) {
      return errors as string[];
    }
  }
  return [];
}

/**
 * Extrait les messages d'un import refusé (422 `IMPORT_INVALID`, M2-12) : parse
 * ou validation échouée. Renvoie la liste de libellés lisibles si l'erreur est bien
 * un refus d'import ; `null` sinon (à traiter génériquement).
 */
export function importErrors(error: unknown): string[] | null {
  if (!(error instanceof ApiError) || error.code !== "IMPORT_INVALID") {
    return null;
  }
  const details = error.details;
  if (details && typeof details === "object" && "messages" in details) {
    const messages = (details as { messages: unknown }).messages;
    if (Array.isArray(messages) && messages.every((m) => typeof m === "string")) {
      return messages as string[];
    }
  }
  return [];
}

/** Détecte le format d'un fichier importé d'après son contenu (XML BeerXML vs JSON). */
export function detectImportFormat(content: string): "beerxml" | "json" {
  return content.trimStart().startsWith("<") ? "beerxml" : "json";
}

/** Nom de fichier proposé par l'API dans `Content-Disposition`, si présent. */
function filenameFromDisposition(header: string | null): string | undefined {
  if (!header) return undefined;
  return /filename="?([^"]+)"?/.exec(header)?.[1];
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      credentials: "include",
      headers: { "content-type": "application/json", ...init?.headers },
      ...init,
    });
  } catch {
    throw new ApiError(0, "NETWORK", "Impossible de joindre le serveur");
  }

  const isJson = res.headers.get("content-type")?.includes("application/json") ?? false;
  const body: unknown = isJson ? await res.json() : null;

  if (!res.ok) {
    // Session refusée alors qu'on croyait en avoir une : la coquille en tire le
    // verrouillage automatique (ADR-13 §4). Les routes `/auth/*` sont exclues —
    // leur 401 dit « pas connecté » ou « code invalide », pas « session finie ».
    if (res.status === 401 && !path.startsWith("/auth/")) {
      notifySessionExpired();
    }
    const error = (body as ApiErrorBody | null)?.error;
    throw new ApiError(
      res.status,
      error?.code ?? "ERROR",
      error?.message ?? res.statusText,
      error?.details,
    );
  }
  return body as T;
}

/**
 * Niveau de preuve de la session ouverte (ADR-13 §6). Ce n'est pas une donnée
 * sensible : c'est la nature de la session que le client détient déjà. L'écran
 * s'en sert pour deux décisions — proposer ou non la pose d'un PIN (qui exige
 * une session par mot de passe) et signaler qu'une session PIN se referme sur
 * inactivité.
 */
export type AuthMethod = "PASSWORD" | "PIN";

/** Session courante telle que servie par `/auth/me` et les routes d'ouverture. */
export interface AuthSession {
  user: User;
  authMethod: AuthMethod;
}

export const authApi = {
  login: (email: string, password: string): Promise<User> =>
    request<{ user: User }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }).then((r) => r.user),

  me: (): Promise<AuthSession> => request<AuthSession>("/auth/me"),

  logout: (): Promise<{ ok: true }> => request<{ ok: true }>("/auth/logout", { method: "POST" }),
};

// ─────────────────────────────────────────────────────────────────────────────
// Bascule d'utilisateur par PIN (M10-06 api / M10-09 web, ADR-13). Trois routes
// non authentifiées — elles s'exécutent avant qu'une session existe — et un
// vocabulaire d'erreurs volontairement avare : voir `features/auth/messages.ts`.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Compte proposé par le sélecteur (ADR-13 §4). **Nom d'affichage seul** : ni
 * rôle, ni courriel, ni état de verrouillage. Un compte sans PIN n'y figure pas
 * — il se connecte par mot de passe.
 */
export interface PinSelectorUser {
  id: string;
  displayName: string;
}

/** Corps du renouvellement imposé : l'identifiant présenté + le nouveau code. */
export type PinRenewalInput =
  | { userId: string; pin: string; newPin: string }
  | { email: string; password: string; newPin: string };

export const pinApi = {
  /** Comptes porteurs d'un PIN, pour le sélecteur de relève de poste. */
  selectorUsers: (): Promise<PinSelectorUser[]> =>
    request<{ users: PinSelectorUser[] }>("/auth/pin/users").then((r) => r.users),

  /** Bascule. 401 `INVALID_PIN`, 429 `PIN_LOCKED`, 409 `PIN_RENEWAL_REQUIRED`. */
  switch: (userId: string, pin: string): Promise<AuthSession> =>
    request<AuthSession>("/auth/pin/switch", {
      method: "POST",
      body: JSON.stringify({ userId, pin }),
    }),

  /**
   * Renouvellement imposé — **seule** voie qui ouvre une session pour un compte
   * porteur du marqueur (ADR-13 §5). L'identifiant est re-présenté ici : le
   * serveur ne délivre aucun jeton intermédiaire, donc aucun chemin ne saute
   * l'écran de renouvellement.
   */
  renew: (input: PinRenewalInput): Promise<AuthSession> =>
    request<AuthSession>("/auth/pin/renew", { method: "POST", body: JSON.stringify(input) }),
};

// ─────────────────────────────────────────────────────────────────────────────
// Recettes (M2-01 … M2-04). Types alignés sur les vues du repository API
// (`RecipeSummary` / `RecipeWithDetails`). Valeurs d'enum recopiées de `core`
// (mêmes littéraux) plutôt qu'importées, pour éviter une dépendance workspace au
// stade du shell : les éditeurs par moteur (M2-06+) tireront `@brasso/core`.
// ─────────────────────────────────────────────────────────────────────────────

export type RecipeEngine = "BEER" | "ALT_FERMENTED" | "SOFT_DRINK";
export type RecipeStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";

/** Vue résumée d'une recette (liste). Dates sérialisées en ISO 8601. */
export interface RecipeSummary {
  id: string;
  familyId: string;
  version: number;
  name: string;
  engine: RecipeEngine;
  status: RecipeStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BeerDetails {
  styleBjcp: string | null;
  targetOg: number | null;
  targetFg: number | null;
  targetIbu: number | null;
  targetEbc: number | null;
  boilTimeMin: number | null;
  efficiency: number | null;
  batchVolumeL: number | null;
}

export interface AltDetails {
  baseType: string;
  targetPh: number | null;
  stabilizationMethod: string | null;
  residualSugarRisk: boolean;
  batchVolumeL: number | null;
}

export interface SoftDetails {
  sugarConcentration: number | null;
  targetPh: number | null;
  storageMode: string | null;
  stabilizationMethod: string | null;
  batchVolumeL: number | null;
}

/** Ingrédient d'une recette (miroir de `RecipeIngredientView` côté API). */
export interface RecipeIngredientView {
  id: string;
  catalogItemId: string | null;
  name: string;
  category: IngredientCategory;
  use: IngredientUse | null;
  amount: number;
  unit: StockUnit;
  timeMinutes: number | null;
  sortOrder: number;
  params: unknown;
}

/** Étape de process d'une recette (miroir de `RecipeStepView` côté API). */
export interface RecipeStepView {
  id: string;
  type: ProcessStepType;
  name: string | null;
  sortOrder: number;
  params: unknown;
}

/** Vue détaillée : commun + détail moteur (une seule table 1-1) + sous-ressources. */
export interface RecipeDetail extends RecipeSummary {
  beerDetails: BeerDetails | null;
  altDetails: AltDetails | null;
  softDetails: SoftDetails | null;
  ingredients: RecipeIngredientView[];
  steps: RecipeStepView[];
}

/**
 * Corps de création — union discriminée par `engine` (miroir de `recipeCreateBody`
 * côté API). ALT_FERMENTED exige `baseType` ; BEER/SOFT tolèrent un détail vide.
 */
export type RecipeCreateInput =
  | { engine: "BEER"; name: string; notes?: string; beerDetails?: Partial<BeerDetails> }
  | { engine: "ALT_FERMENTED"; name: string; notes?: string; altDetails: { baseType: string } }
  | { engine: "SOFT_DRINK"; name: string; notes?: string; softDetails?: Partial<SoftDetails> };

/** Patch commun + détail moteur (mise à jour partielle du DRAFT). */
export interface RecipeUpdateInput {
  name?: string;
  notes?: string | null;
  beerDetails?: Partial<BeerDetails>;
  altDetails?: Partial<AltDetails>;
  softDetails?: Partial<SoftDetails>;
}

export interface RecipeListFilters {
  engine?: RecipeEngine;
  status?: RecipeStatus;
  /** Toutes les versions d'une même famille (`familyId`) — parcours versions (M2-09). */
  familyId?: string;
}

/** Fichier d'export d'une recette (M2-12) : contenu brut + nom + type MIME. */
export interface RecipeExportFile {
  filename: string;
  content: string;
  contentType: string;
}

export const recipesApi = {
  list: (filters: RecipeListFilters = {}): Promise<RecipeSummary[]> => {
    const qs = new URLSearchParams();
    if (filters.engine) qs.set("engine", filters.engine);
    if (filters.status) qs.set("status", filters.status);
    if (filters.familyId) qs.set("familyId", filters.familyId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<{ recipes: RecipeSummary[] }>(`/api/recipes${suffix}`).then((r) => r.recipes);
  },

  get: (id: string): Promise<RecipeDetail> =>
    request<{ recipe: RecipeDetail }>(`/api/recipes/${id}`).then((r) => r.recipe),

  create: (input: RecipeCreateInput): Promise<RecipeDetail> =>
    request<{ recipe: RecipeDetail }>("/api/recipes", {
      method: "POST",
      body: JSON.stringify(input),
    }).then((r) => r.recipe),

  update: (id: string, input: RecipeUpdateInput): Promise<RecipeDetail> =>
    request<{ recipe: RecipeDetail }>(`/api/recipes/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }).then((r) => r.recipe),

  replaceIngredients: (id: string, ingredients: RecipeIngredientInput[]): Promise<RecipeDetail> =>
    request<{ recipe: RecipeDetail }>(`/api/recipes/${id}/ingredients`, {
      method: "PUT",
      body: JSON.stringify({ ingredients }),
    }).then((r) => r.recipe),

  replaceSteps: (id: string, steps: RecipeStepInput[]): Promise<RecipeDetail> =>
    request<{ recipe: RecipeDetail }>(`/api/recipes/${id}/steps`, {
      method: "PUT",
      body: JSON.stringify({ steps }),
    }).then((r) => r.recipe),

  // ── Cycle de vie (M2-03/ADR-07). Transitions serveur : DRAFT → PUBLISHED → ARCHIVED. ──

  /** Publie un brouillon. Rejette en 422 `NOT_PUBLISHABLE` (cf. `publicationErrors`). */
  publish: (id: string): Promise<RecipeDetail> =>
    request<{ recipe: RecipeDetail }>(`/api/recipes/${id}/publish`, { method: "POST" }).then(
      (r) => r.recipe,
    ),

  /** Crée un brouillon version n+1 depuis une recette publiée (renvoie le nouveau DRAFT). */
  newVersion: (id: string): Promise<RecipeDetail> =>
    request<{ recipe: RecipeDetail }>(`/api/recipes/${id}/new-version`, { method: "POST" }).then(
      (r) => r.recipe,
    ),

  /** Archive une recette publiée (PUBLISHED → ARCHIVED). */
  archive: (id: string): Promise<RecipeDetail> =>
    request<{ recipe: RecipeDetail }>(`/api/recipes/${id}/archive`, { method: "POST" }).then(
      (r) => r.recipe,
    ),

  // ── Import / export (M2-12). BEER → BeerXML ; ALT/SOFT → JSON `brasso-recipe`. ──

  /** Télécharge le fichier d'export d'une recette (format selon le moteur). */
  exportRecipe: async (id: string): Promise<RecipeExportFile> => {
    let res: Response;
    try {
      res = await fetch(`${BASE}/api/recipes/${id}/export`, { credentials: "include" });
    } catch {
      throw new ApiError(0, "NETWORK", "Impossible de joindre le serveur");
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
      throw new ApiError(
        res.status,
        body?.error?.code ?? "ERROR",
        body?.error?.message ?? res.statusText,
        body?.error?.details,
      );
    }
    const content = await res.text();
    return {
      filename: filenameFromDisposition(res.headers.get("content-disposition")) ?? `recette-${id}`,
      content,
      contentType: res.headers.get("content-type") ?? "application/octet-stream",
    };
  },

  /** Importe un fichier (BeerXML ou JSON `brasso-recipe`) → nouveau DRAFT v1. */
  importRecipe: (content: string, format: "beerxml" | "json"): Promise<RecipeDetail> =>
    request<{ recipe: RecipeDetail }>("/api/recipes/import", {
      method: "POST",
      headers: { "content-type": format === "beerxml" ? "application/xml" : "application/json" },
      body: content,
    }).then((r) => r.recipe),
};

// ─────────────────────────────────────────────────────────────────────────────
// Référentiels éditeur (M2-04) — pickers lecture seule : styles BJCP + catalogue.
// ─────────────────────────────────────────────────────────────────────────────

/** Vue lecture d'un article de catalogue (miroir de `CatalogItemView` côté API). */
export interface CatalogItem {
  id: string;
  name: string;
  kind: CatalogKind;
  category: IngredientCategory | null;
  unit: StockUnit;
  /** Attributs techniques (α, couleur EBC, potentiel, atténuation…) en JSONB. */
  attributes: unknown;
  defaultUnitCostCents: number | null;
  reorderThreshold: number | null;
}

export interface CatalogListParams {
  kind?: CatalogKind;
  category?: IngredientCategory;
  search?: string;
  limit?: number;
  offset?: number;
}

export const referentialsApi = {
  bjcpStyles: (search?: string): Promise<BjcpStyle[]> => {
    const suffix = search ? `?search=${encodeURIComponent(search)}` : "";
    return request<{ styles: BjcpStyle[] }>(`/api/bjcp-styles${suffix}`).then((r) => r.styles);
  },

  catalogItems: (params: CatalogListParams = {}): Promise<CatalogItem[]> => {
    const qs = new URLSearchParams();
    if (params.kind) qs.set("kind", params.kind);
    if (params.category) qs.set("category", params.category);
    if (params.search) qs.set("search", params.search);
    if (params.limit != null) qs.set("limit", String(params.limit));
    if (params.offset != null) qs.set("offset", String(params.offset));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<{ items: CatalogItem[] }>(`/api/catalog-items${suffix}`).then((r) => r.items);
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// Stock (M5-03/04/06 api / M5-07 web). Gestion du catalogue : niveaux dérivés du
// registre append-only, alertes de seuil, mouvements manuels et inventaire.
// Montants en **centimes** (unités internes) ; l'UI saisit/affiche en euros (×100).
// ─────────────────────────────────────────────────────────────────────────────

/** Article de catalogue + agrégats de stock (miroir de `StockItemView` côté API). */
export interface StockItem {
  id: string;
  name: string;
  kind: CatalogKind;
  category: IngredientCategory | null;
  unit: StockUnit;
  attributes: unknown;
  defaultUnitCostCents: number | null;
  reorderThreshold: number | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  /** Niveau courant dérivé du registre (somme des mouvements). */
  level: number;
  /** Réservations `RESERVED` en cours (pertinent pour RECETTE). */
  reservedOutstanding: number;
  /** Disponible : `level − réservé` (RECETTE) ou `level` (BULK/CONDITIONNEMENT). */
  available: number;
  /** Sous le seuil de réappro (différencié par `kind`). */
  below: boolean;
}

/** Alerte de réappro (miroir de `StockAlertView`) : un article sous son seuil. */
export interface StockAlert {
  id: string;
  name: string;
  kind: CatalogKind;
  level: number;
  available: number;
  reorderThreshold: number;
}

/** Motif d'un mouvement **manuel** (PRODUCTION/SALE exclus, réservés batch/caisse). */
export type ManualMovementReason =
  "PURCHASE" | "ADJUSTMENT" | "INVENTORY" | "LOSS" | "RETURN" | "OTHER";

/** Corps de création d'un article (montant en centimes). */
export interface StockItemCreateInput {
  name: string;
  kind: CatalogKind;
  category?: IngredientCategory;
  unit: StockUnit;
  defaultUnitCostCents?: number;
  reorderThreshold?: number;
  isActive?: boolean;
}

/** Patch partiel d'un article — `kind` **non modifiable** après création. */
export interface StockItemUpdateInput {
  name?: string;
  category?: IngredientCategory;
  unit?: StockUnit;
  defaultUnitCostCents?: number;
  reorderThreshold?: number;
  isActive?: boolean;
}

/** Corps d'un mouvement manuel (`delta` signé et non nul). */
export interface StockMovementInput {
  catalogItemId: string;
  delta: number;
  reason: ManualMovementReason;
  note?: string;
}

/** Ligne de comptage d'inventaire (quantité comptée ≥ 0). */
export interface InventoryCountInput {
  catalogItemId: string;
  countedQuantity: number;
  note?: string;
}

/** Résultat par ligne d'inventaire (miroir de `InventoryLineResult`). */
export interface InventoryLineResult {
  catalogItemId: string;
  previousLevel: number;
  countedQuantity: number;
  delta: number;
  movementId?: string;
}

export const stockApi = {
  /** Catalogue + niveaux, filtrable par `kind`. */
  items: (kind?: CatalogKind): Promise<StockItem[]> => {
    const suffix = kind ? `?kind=${kind}` : "";
    return request<{ items: StockItem[] }>(`/api/stock/items${suffix}`).then((r) => r.items);
  },

  /** Articles sous leur seuil (triés par criticité). */
  alerts: (): Promise<StockAlert[]> =>
    request<{ items: StockAlert[] }>("/api/stock/alerts").then((r) => r.items),

  createItem: (input: StockItemCreateInput): Promise<StockItem> =>
    request<{ item: StockItem }>("/api/stock/items", {
      method: "POST",
      body: JSON.stringify(input),
    }).then((r) => r.item),

  updateItem: (id: string, input: StockItemUpdateInput): Promise<StockItem> =>
    request<{ item: StockItem }>(`/api/stock/items/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }).then((r) => r.item),

  /** Enregistre un mouvement manuel → renvoie le mouvement + le nouveau niveau. */
  createMovement: (input: StockMovementInput): Promise<{ level: number }> =>
    request<{ level: number }>("/api/stock/movements", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  /** Applique un inventaire (comptages) → un ajustement par écart. */
  applyInventory: (counts: InventoryCountInput[]): Promise<InventoryLineResult[]> =>
    request<{ lines: InventoryLineResult[] }>("/api/stock/inventory", {
      method: "POST",
      body: JSON.stringify({ counts }),
    }).then((r) => r.lines),
};

// ─────────────────────────────────────────────────────────────────────────────
// Profils d'équipement (M3-03 api / M3-07 web). Miroir de `EquipmentProfileView`
// côté API ; dates sérialisées ISO. Le corps de création réutilise le schéma Zod
// partagé `@brasso/core` (validation client alignée, ADR-04).
// ─────────────────────────────────────────────────────────────────────────────

/** Vue d'un profil d'équipement (miroir de `EquipmentProfileView`). */
export interface EquipmentProfile {
  id: string;
  name: string;
  nominalVolumeL: number;
  deadspaceL: number;
  transferLossL: number;
  evaporationRateLPerHour: number;
  grainAbsorptionLPerKg: number;
  heatingPowerKw: number | null;
  thermalMassKjPerC: number | null;
  waterProfiles: unknown;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Corps de création — forme du schéma partagé (`equipmentProfileSchema`). */
export type EquipmentCreateInput = EquipmentProfileInput;
/** Patch partiel + réactivation possible (`isActive`). */
export type EquipmentUpdateInput = Partial<EquipmentProfileInput> & { isActive?: boolean };

export interface EquipmentListFilters {
  /** `true` = actifs, `false` = inactifs, absent = tous. */
  active?: boolean;
}

export const equipmentApi = {
  list: (filters: EquipmentListFilters = {}): Promise<EquipmentProfile[]> => {
    const suffix = filters.active === undefined ? "" : `?active=${String(filters.active)}`;
    return request<{ profiles: EquipmentProfile[] }>(`/api/equipment-profiles${suffix}`).then(
      (r) => r.profiles,
    );
  },

  get: (id: string): Promise<EquipmentProfile> =>
    request<{ profile: EquipmentProfile }>(`/api/equipment-profiles/${id}`).then((r) => r.profile),

  create: (input: EquipmentCreateInput): Promise<EquipmentProfile> =>
    request<{ profile: EquipmentProfile }>("/api/equipment-profiles", {
      method: "POST",
      body: JSON.stringify(input),
    }).then((r) => r.profile),

  update: (id: string, input: EquipmentUpdateInput): Promise<EquipmentProfile> =>
    request<{ profile: EquipmentProfile }>(`/api/equipment-profiles/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }).then((r) => r.profile),

  /** Désactive un profil (`isActive=false`) — préserve l'historique des batchs. */
  deactivate: (id: string): Promise<EquipmentProfile> =>
    request<{ profile: EquipmentProfile }>(`/api/equipment-profiles/${id}/deactivate`, {
      method: "POST",
    }).then((r) => r.profile),
};

// ─────────────────────────────────────────────────────────────────────────────
// Batchs (M3-04/05 api / M3-08 web). Miroir de `BatchDetailView` côté API ; dates
// sérialisées ISO. La planification fige un snapshot immuable + un numéro et
// réserve le stock des ingrédients catalogués (M3-05).
// ─────────────────────────────────────────────────────────────────────────────

export type BatchStatus =
  "PLANIFIE" | "EN_BRASSAGE" | "EN_FERMENTATION" | "EN_CONDITIONNEMENT" | "TERMINE" | "ANNULE";

export type ReservationStatus = "RESERVED" | "CONSUMED" | "RELEASED";

/** Réservation de stock d'un batch (miroir de `ReservationView`). */
export interface BatchReservation {
  id: string;
  catalogItemId: string;
  quantity: number;
  status: ReservationStatus;
}

/** Vue détaillée d'un batch (miroir de `BatchDetailView`). */
export interface BatchDetail {
  id: string;
  batchNumber: number;
  recipeId: string;
  recipeVersion: number;
  equipmentProfileId: string | null;
  status: BatchStatus;
  plannedAt: string | null;
  brewedAt: string | null;
  fermentedAt: string | null;
  packagedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  recipeSnapshot: unknown;
  reservations: BatchReservation[];
}

/** Avertissement de stock insuffisant (indicatif, non bloquant — M3-05). */
export interface StockWarning {
  catalogItemId: string;
  name: string;
  requested: number;
  available: number;
}

/** Résultat de planification : le batch + le bilan de réservation. */
export interface BatchPlanResult {
  batch: BatchDetail;
  /** Ingrédients hors catalogue (saisis à la main) → non réservés. */
  unreservedIngredients: string[];
  /** Articles dont le stock disponible est inférieur au besoin (non bloquant). */
  stockWarnings: StockWarning[];
}

export interface BatchCreateInput {
  recipeId: string;
  equipmentProfileId?: string;
  /** Date planifiée (ISO) — optionnelle. */
  plannedAt?: string;
}

/** Nature d'une mesure relevée sur un batch (miroir de `MeasureType`, M3-06). */
export type MeasureType = "GRAVITY" | "TEMPERATURE" | "PH" | "VOLUME" | "OTHER";

/** Mesure append-only relevée sur un batch (miroir de `MeasureView`). */
export interface BatchMeasure {
  id: string;
  type: MeasureType;
  value: number;
  unit: string | null;
  phase: string | null;
  loggedById: string | null;
  loggedAt: string;
}

/** Corps d'ajout d'une mesure (`type`, `value`, `unit?`, `phase?`). */
export interface MeasureCreateInput {
  type: MeasureType;
  value: number;
  unit?: string;
  phase?: string;
}

/**
 * Base de valorisation du coût (M5-06) : `planned` = sur les réservations (avant
 * ensemencement) ; `consumed` = sur les quantités réellement consommées au volume réel.
 */
export type CostBasis = "planned" | "consumed";

/**
 * Coût de revient **estimé** d'un batch (miroir de `BatchCostView`, M5-06). Montants
 * en **centimes entiers** (unité interne) ; base = coûts de référence catalogue.
 */
export interface BatchCost {
  ingredientsCents: number;
  conditioningCents: number;
  bulkCents: number;
  totalCents: number;
  /** Coût au litre ; `null` si le volume du batch est indisponible. */
  costPerLiterCents: number | null;
  /** Coût à l'unité conditionnée ; `null` si le nombre d'unités est inconnu. */
  costPerPackagedUnitCents: number | null;
  /** Nombre de lignes à coût inconnu (comptées 0) → total sous-estimé. */
  missingCostLines: number;
  basis: CostBasis;
}

/** Jalon du cycle post-ensemencement (miroir Prisma `BatchMilestoneKind`, M9). */
export type BatchMilestoneKind = "FERMENTATION" | "DRY_HOP" | "COLD_CRASH" | "GARDE";

/** D'où vient l'étape courante : session Jour J en cours, ou jalon du cycle. */
export type CurrentStepSource = "DAY" | "MILESTONE";

/**
 * Échéance datée (M9-09). `at` est l'instant, `date` la **date calendaire** dans
 * le fuseau de l'instance : c'est celle-ci qu'on affiche. Tronquer `at` donnerait
 * la veille pour une échéance à minuit — le piège identifié en M9-07.
 */
export interface BatchDeadline {
  code: string;
  at: string;
  date: string;
}

/** Un brassin dans la vue « Brassins » (miroir de `BatchOverview`, M9-09). */
export interface BatchOverview {
  id: string;
  batchNumber: number;
  recipeName: string;
  engine: RecipeEngine | null;
  status: BatchStatus;
  plannedAt: string | null;
  brewedAt: string | null;
  completedAt: string | null;
  currentStep: { source: CurrentStepSource; code: string } | null;
  nextDeadline: BatchDeadline | null;
  plannedEndAt: string | null;
  plannedEndDate: string | null;
}

/** Page de la vue « Brassins ». */
export interface BatchOverviewPage {
  items: BatchOverview[];
  total: number;
  limit: number;
  offset: number;
}

/** Filtres de la vue « Brassins » — alignés sur les paramètres de la route. */
export interface BatchOverviewFilters {
  status?: BatchStatus[];
  recipeId?: string;
  from?: string;
  to?: string;
  scope?: "ongoing" | "finished" | "all";
  limit?: number;
  offset?: number;
}

/** Jalon daté d'un brassin (miroir de `MilestoneApiView`, M9-07). */
export interface BatchMilestone {
  id: string;
  kind: BatchMilestoneKind;
  plannedDurationDays: number;
  plannedStartAt: string;
  plannedEndAt: string;
  plannedStartDate: string;
  plannedEndDate: string;
  actualStartAt: string | null;
  actualEndAt: string | null;
  actualStartDate: string | null;
  actualEndDate: string | null;
  completed: boolean;
  sortOrder: number;
}

/**
 * Durées prévisionnelles saisies à la validation de l'ensemencement (M9-12).
 * Toutes optionnelles : à défaut, les `Settings` de l'instance s'appliquent —
 * le front ne porte **aucune** valeur par défaut (ADR-01).
 */
export interface CyclePlanInput {
  /** Instant d'ensemencement (ISO), capté à l'action pour survivre à un rejeu offline. */
  pitchedAt?: string;
  fermentationDays?: number;
  dryHopDays?: number;
  coldCrashDays?: number;
  gardeDays?: number;
}

/** Séquence créée. `created: false` = elle préexistait (rejeu offline idempotent). */
export interface CyclePlanResult {
  milestones: BatchMilestone[];
  created: boolean;
}

/**
 * Défauts de cycle applicables à un brassin (miroir de `CycleDefaultsView`,
 * M9-16) : de quoi pré-remplir la saisie de fin d'ensemencement **et** en
 * calculer l'aperçu daté avec `buildBatchMilestones` de `@brasso/core`.
 *
 * `timezone` est celui de l'instance, pas celui du navigateur : une tablette
 * d'atelier mal réglée ne doit pas décaler les jalons annoncés.
 */
export interface BatchCycleDefaults {
  timezone: string;
  fermentationDays: number;
  dryHopDays: number;
  coldCrashDays: number;
  gardeDays: number;
  /** La recette figée du brassin porte-t-elle un dry hop ? Décidé par `core`. */
  hasDryHop: boolean;
}

/** Un maillon de la chaîne des volumes (M9-06). */
export interface VolumeStep {
  volumeL: number | null;
  source: "measured" | "estimated" | "unknown";
}

/** Synthèse des volumes d'un brassin (miroir de `BatchVolumesView`, M9-07). */
export interface BatchVolumes {
  preBoil: VolumeStep;
  postBoil: VolumeStep;
  transferred: VolumeStep;
  pitched: VolumeStep;
  packaged: VolumeStep;
  evaporationL: number | null;
  packagingYieldPercent: number | null;
  warnings: string[];
}

/** Mise en condition d'une ligne avant vente (miroir de `ConditioningMethod`, M9-15). */
export type ConditioningMethod = "NONE" | "REFERMENTATION" | "FORCED_CARBONATION";

/**
 * Ligne de conditionnement envoyée (M9-08). `containerVolumeL` est le volume
 * **réellement rempli**, pas la contenance nominale du catalogue : un fût de
 * 20 L peut n'en recevoir que 18. `containerItemId` absent = contenant non suivi
 * en stock, aucune sortie ne sera écrite pour lui.
 */
export interface PackagingLineInput {
  containerItemId?: string;
  containerVolumeL: number;
  quantity: number;
  conditioningMethod?: ConditioningMethod;
  co2TargetVolumes?: number;
}

/**
 * Corps d'un conditionnement. **Aucun volume global** : le serveur le déduit des
 * contenants saisis (M9-06) — un volume relevé en vrac divergerait de la somme
 * des lignes, et il faudrait alors arbitrer entre deux chiffres également
 * « constatés ».
 */
export interface PackagingRecordInput {
  lines: PackagingLineInput[];
  productName?: string;
  note?: string;
}

/** Ligne de conditionnement persistée (miroir de `PackagingLineApiView`). */
export interface PackagingLine {
  id: string;
  catalogItemId: string;
  containerItemId: string | null;
  containerVolumeL: number;
  quantity: number;
  conditioningMethod: ConditioningMethod;
  co2TargetVolumes: number | null;
  measuredPressureBar: number | null;
  measuredTempC: number | null;
  carbonationValidatedAt: string | null;
  availableForSaleAt: string | null;
  availableForSaleDate: string | null;
  /** Ce qui manque pour qu'une date existe, à afficher tel quel ; `null` si elle existe. */
  pendingReason: string | null;
  packagedAt: string;
  note: string | null;
}

/**
 * Aide au réglage du détendeur (M9-15) : pression à appliquer pour un CO₂ visé à
 * une température. **N'écrit rien** — c'est ce qu'on lit *avant* de toucher au
 * détendeur. `POST` malgré la lecture : le corps porte des flottants signés que
 * l'on ne veut pas voir traîner dans une URL de journal.
 */
export interface CarbonationTargetInput {
  co2TargetVolumes: number;
  tempC: number;
  altitudeFt?: number;
}

export interface CarbonationTarget {
  /** Pression à régler (bar) à la température donnée. */
  targetBar: number;
  /** Écart admis de part et d'autre (bar), paramètre d'instance. */
  toleranceBar: number;
}

/** Relevé de pression au fût (M9-15). */
export interface CarbonationReadingInput {
  pressureBar: number;
  tempC: number;
  altitudeFt?: number;
}

/**
 * Verdict d'un relevé (miroir de `CarbonationReadingResult`). ADR-11 :
 * `onTarget` dit que la mesure **atteint la cible** — un indicateur d'aide à la
 * décision, jamais une attestation de conformité.
 */
export interface CarbonationReadingResult {
  /** Pression cible (bar) **recalculée à la température relevée**. */
  targetBar: number;
  /** Écart signé (bar) : négatif = en deçà de la cible. */
  deltaBar: number;
  onTarget: boolean;
  line: PackagingLine;
  availableForSaleDate: string | null;
  pendingReason: string | null;
}

/** Mouvement de stock généré par un conditionnement. */
export interface PackagingMovement {
  id: string;
  catalogItemId: string;
  delta: number;
  reason: string;
}

/** Résultat d'un conditionnement enregistré (miroir de `PackagingRecordResult`). */
export interface PackagingRecordResult {
  /** Article `PRODUIT_FINI` du brassin, créé au premier conditionnement. */
  productItemId: string;
  lines: PackagingLine[];
  movements: PackagingMovement[];
  /** Volume conditionné (L) **déduit** des contenants par le serveur. */
  packagedVolumeL: number;
  /** Statut du brassin après enregistrement (`TERMINE`). */
  batchStatus: BatchStatus;
}

export const batchesApi = {
  /**
   * Vue « Brassins » enrichie (M9-09) : étape courante et prochaine échéance en
   * **un seul appel**, pour que la liste n'interroge pas une route par ligne.
   */
  overview: (filters: BatchOverviewFilters = {}): Promise<BatchOverviewPage> => {
    const qs = new URLSearchParams();
    for (const status of filters.status ?? []) qs.append("status", status);
    if (filters.recipeId) qs.set("recipeId", filters.recipeId);
    if (filters.from) qs.set("from", filters.from);
    if (filters.to) qs.set("to", filters.to);
    if (filters.scope && filters.scope !== "all") qs.set("scope", filters.scope);
    if (filters.limit !== undefined) qs.set("limit", String(filters.limit));
    if (filters.offset !== undefined) qs.set("offset", String(filters.offset));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<BatchOverviewPage>(`/api/batches/overview${suffix}`);
  },

  /** Jalons datés du cycle post-ensemencement (M9-07). */
  milestones: (id: string): Promise<BatchMilestone[]> =>
    request<{ milestones: BatchMilestone[] }>(`/api/batches/${id}/milestones`).then(
      (r) => r.milestones,
    ),

  /**
   * Crée la séquence de jalons à la validation de l'ensemencement (M9-07).
   * **Idempotent** : rejouer la même planification renvoie la séquence existante
   * avec `created: false` — c'est ce qui rend le rejeu offline sûr.
   */
  planCycle: (id: string, input: CyclePlanInput): Promise<CyclePlanResult> =>
    request<CyclePlanResult>(`/api/batches/${id}/milestones`, {
      method: "POST",
      body: JSON.stringify(input),
    }),

  /** Ajuste la durée prévue d'un jalon → séquence recalculée en cascade (M9-07). */
  adjustMilestone: (
    id: string,
    kind: BatchMilestoneKind,
    plannedDurationDays: number,
  ): Promise<BatchMilestone[]> =>
    request<{ milestones: BatchMilestone[] }>(`/api/batches/${id}/milestones/${kind}`, {
      method: "PATCH",
      body: JSON.stringify({ plannedDurationDays }),
    }).then((r) => r.milestones),

  /** Conditionnements déjà enregistrés sur le brassin (M9-08). */
  packaging: (id: string): Promise<PackagingLine[]> =>
    request<{ packaging: PackagingLine[] }>(`/api/batches/${id}/packaging`).then(
      (r) => r.packaging,
    ),

  /**
   * Enregistre un conditionnement : lignes, article produit fini, mouvements de
   * stock, puis passage du brassin en `TERMINE`. **Irréversible** au sens du
   * registre append-only : une erreur se corrige par un mouvement inverse.
   */
  recordPackaging: (id: string, input: PackagingRecordInput): Promise<PackagingRecordResult> =>
    request<PackagingRecordResult>(`/api/batches/${id}/packaging`, {
      method: "POST",
      body: JSON.stringify(input),
    }),

  /** Pression à régler au détendeur pour un CO₂ visé (M9-15) — aide, n'écrit rien. */
  carbonationTarget: (id: string, input: CarbonationTargetInput): Promise<CarbonationTarget> =>
    request<{ target: CarbonationTarget }>(`/api/batches/${id}/packaging/pressure`, {
      method: "POST",
      body: JSON.stringify(input),
    }).then((r) => r.target),

  /**
   * Enregistre un relevé de pression sur une ligne en carbonatation forcée
   * (M9-15). Le relevé est **conservé même s'il n'atteint pas la cible** : c'est
   * un constat qui permet de réajuster le détendeur, pas un échec à effacer.
   */
  recordCarbonationReading: (
    id: string,
    lineId: string,
    input: CarbonationReadingInput,
  ): Promise<CarbonationReadingResult> =>
    request<{ reading: CarbonationReadingResult }>(
      `/api/batches/${id}/packaging/${lineId}/carbonation`,
      { method: "POST", body: JSON.stringify(input) },
    ).then((r) => r.reading),

  /** Défauts de cycle du brassin : durées, fuseau de l'instance, dry hop (M9-16). */
  cycleDefaults: (id: string): Promise<BatchCycleDefaults> =>
    request<{ defaults: BatchCycleDefaults }>(`/api/batches/${id}/cycle-defaults`).then(
      (r) => r.defaults,
    ),

  /** Chaîne des volumes et rendement de conditionnement (M9-06/07). */
  volumes: (id: string): Promise<BatchVolumes> =>
    request<{ volumes: BatchVolumes }>(`/api/batches/${id}/volumes`).then((r) => r.volumes),

  get: (id: string): Promise<BatchDetail> =>
    request<{ batch: BatchDetail }>(`/api/batches/${id}`).then((r) => r.batch),

  /** Planifie un batch depuis une recette publiée → renvoie le bilan de réservation. */
  plan: (input: BatchCreateInput): Promise<BatchPlanResult> =>
    request<BatchPlanResult>("/api/batches", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  /** Mesures d'un batch, chronologiques (filtrables par type). */
  measures: (id: string, type?: MeasureType): Promise<BatchMeasure[]> => {
    const suffix = type ? `?type=${type}` : "";
    return request<{ measures: BatchMeasure[] }>(`/api/batches/${id}/measures${suffix}`).then(
      (r) => r.measures,
    );
  },

  /** Enregistre une mesure append-only sur un batch. */
  addMeasure: (id: string, input: MeasureCreateInput): Promise<BatchMeasure> =>
    request<{ measure: BatchMeasure }>(`/api/batches/${id}/measures`, {
      method: "POST",
      body: JSON.stringify(input),
    }).then((r) => r.measure),

  /** Fait progresser le statut d'un batch (transitions M3-06). */
  changeStatus: (id: string, status: BatchStatus): Promise<BatchDetail> =>
    request<{ batch: BatchDetail }>(`/api/batches/${id}/status`, {
      method: "POST",
      body: JSON.stringify({ status }),
    }).then((r) => r.batch),

  /** Coût de revient estimé du batch (M5-06) : total, coût au litre, répartition + base. */
  cost: (id: string): Promise<BatchCost> =>
    request<{ cost: BatchCost }>(`/api/batches/${id}/cost`).then((r) => r.cost),
};

// ─────────────────────────────────────────────────────────────────────────────
// Session Jour J (M4-04/05/06 api / M4-08+ web). Le serveur est source de vérité
// (ADR-08) : plan dérivé du snapshot, état sérialisable, timings dérivés à `now`.
// Types réutilisés de `@brasso/core` (mêmes structures que la state machine).
// ─────────────────────────────────────────────────────────────────────────────

/** Vue d'une session Jour J (miroir de `DaySessionView` côté API). */
export interface DaySession {
  batchStatus: BatchStatus;
  /** Phase courante côté persistance (Prisma `DayPhase`). */
  phase: DayPhase;
  revision: number;
  plan: DayPlan;
  state: DayState;
  /** Chronométrage de l'étape courante à l'instant serveur (ou `null` si terminé). */
  timings: StepTiming | null;
}

/** Type de mesure relevée pendant le brassage (miroir de `MeasurementKind` core). */
export type DayMeasurementKind = "density" | "volume" | "temperature" | "ph";

/**
 * Événement Jour J piloté depuis le dérouleur (M4-09/10/11/12). Le serveur horodate
 * `at` lui-même en ligne (ADR-08) : le client n'envoie que l'intention. `FORCE_STEP`
 * (mode manuel) exige `author` + `reason` (motif obligatoire) et trace un écart.
 */
export type DayEventRequest =
  | { type: "START_STEP" }
  | { type: "CONFIRM_STABILIZATION"; temperatureC?: number; source?: "manual" | "sensor" }
  | {
      type: "RECORD_MEASUREMENT";
      kind: DayMeasurementKind;
      value: number;
      source?: "manual" | "sensor";
    }
  | { type: "VALIDATE_STEP" }
  | { type: "FORCE_STEP"; author: string; reason: string };

/**
 * Entrée du **journal d'écart** d'un batch (M4-12), lecture seule — miroir de
 * `DeviationView` côté API. Trace d'un forçage : étape, phase, motif, auteur, date.
 */
export interface DeviationEntry {
  id: string;
  step: string;
  phase: DayPhase | null;
  reason: string;
  /** Nom de l'auteur du forçage (`null` si compte supprimé). */
  author: string | null;
  forcedFromStatus: string | null;
  /** Horodatage métier du forçage (ISO 8601). */
  occurredAt: string;
}

/** Mesures pré-ébullition envoyées à l'aperçu de correction (M4-07/13). */
export interface PreBoilMeasurementInput {
  measuredGravity: number;
  measuredVolumeL: number;
}

/** Type de correction densité (miroir de l'enum Prisma `CorrectionType`, M4-03). */
export type CorrectionType = "EXTEND_BOIL" | "ADD_SUGAR" | "DILUTE" | "OTHER";

/**
 * Décision de correction densité **journalisée** (M4-07) — miroir de
 * `CorrectionLogView` côté API : la trace append-only de la décision retenue.
 */
export interface CorrectionEntry {
  id: string;
  stepId: string;
  type: CorrectionType;
  /** Proposition retenue conservée telle quelle (chiffres OG/ABV…). */
  payload: unknown;
  authorId: string | null;
  /** Horodatage de journalisation (ISO 8601). */
  createdAt: string;
}

/** Corps de journalisation d'une décision de correction (M4-07). */
export interface CorrectionDecisionInput {
  stepId: string;
  type: CorrectionType;
  payload: Record<string, unknown>;
}

/** Sort d'un événement rejoué par `:sync` (M4-06) — miroir de `SyncEventResult` côté API. */
export interface DaySyncResult {
  clientEventId: string;
  outcome: "applied" | "skipped" | "rejected";
  rejection?: string;
}

/** Réponse de `:sync` : la session serveur à jour + le sort de chaque événement rejoué. */
export interface DaySyncResponse extends DaySession {
  results: DaySyncResult[];
}

export const dayApi = {
  /** Charge la session Jour J. Rejette en 404 `NOT_FOUND` s'il n'y en a pas encore. */
  get: (batchId: string): Promise<DaySession> =>
    request<{ day: DaySession }>(`/api/batches/${batchId}/day`).then((r) => r.day),

  /** Démarre le Jour J (idempotent) : initialise l'état et passe le batch EN_BRASSAGE. */
  start: (batchId: string): Promise<DaySession> =>
    request<{ day: DaySession }>(`/api/batches/${batchId}/day/start`, { method: "POST" }).then(
      (r) => r.day,
    ),

  /**
   * Applique un événement à la session (M4-05). Renvoie la session à jour ; un refus
   * de la machine remonte en `ApiError` 409 `DAY_EVENT_REJECTED` (état serveur inchangé).
   */
  postEvent: (batchId: string, event: DayEventRequest): Promise<DaySession> =>
    request<{ day: DaySession }>(`/api/batches/${batchId}/day/events`, {
      method: "POST",
      body: JSON.stringify(event),
    }).then((r) => r.day),

  /** Journal des écarts de procédure du batch (M4-12), du plus ancien au plus récent. */
  deviations: (batchId: string): Promise<DeviationEntry[]> =>
    request<{ deviations: DeviationEntry[] }>(`/api/batches/${batchId}/day/deviations`).then(
      (r) => r.deviations,
    ),

  /**
   * **Aperçu** des corrections densité pré-ébullition (M4-07) — aide à la décision
   * (ADR-11), sans écriture : le serveur reconstitue les cibles du modèle et renvoie
   * l'écart + les propositions chiffrées (OG/ABV projetés).
   */
  previewCorrections: (
    batchId: string,
    measurement: PreBoilMeasurementInput,
  ): Promise<PreBoilCorrection> =>
    request<{ preview: PreBoilCorrection }>(`/api/batches/${batchId}/day/corrections/preview`, {
      method: "POST",
      body: JSON.stringify(measurement),
    }).then((r) => r.preview),

  /** Journalise la décision de correction retenue (M4-07) — append-only, trace visible. */
  recordCorrection: (
    batchId: string,
    decision: CorrectionDecisionInput,
  ): Promise<CorrectionEntry> =>
    request<{ correction: CorrectionEntry }>(`/api/batches/${batchId}/day/corrections`, {
      method: "POST",
      body: JSON.stringify(decision),
    }).then((r) => r.correction),

  /**
   * Rejoue une **file d'événements offline** (M4-14) via `:sync` (M4-06) : rejeu
   * **ordonné + idempotent** (clé `clientEventId`). Renvoie la session serveur
   * (source de vérité) + le sort de chaque événement (`applied|skipped|rejected`).
   */
  sync: (
    batchId: string,
    events: { clientEventId: string; event: DayEvent }[],
  ): Promise<DaySyncResponse> =>
    request<{ day: DaySyncResponse }>(`/api/batches/${batchId}/day/events:sync`, {
      method: "POST",
      body: JSON.stringify({ events }),
    }).then((r) => r.day),
};

// ─────────────────────────────────────────────────────────────────────────────
// Membres & consentements (M6-04/05 api / M6-09 web). Miroir des vues API
// (`MemberView` / `ConsentsView`) : dates sérialisées ISO, statut de cotisation
// **dérivé** côté serveur. Accès réservé aux rôles `admin`/`rgpd` (matrice §3.5).
// Minimisation (§6) : `birthDate` optionnelle. `memberNumber` immuable (hors update).
// ─────────────────────────────────────────────────────────────────────────────

/** Vue d'un membre (miroir de `MemberView` côté API). */
export interface Member {
  id: string;
  memberNumber: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  /** Date de naissance ISO — optionnelle (minimisation §6). */
  birthDate: string | null;
  /** Statut de cotisation **dérivé** (période × dernière cotisation). */
  membership: MembershipStatus;
  roles: AssociativeRole[];
  lastContributionAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Corps de création d'un membre. `birthDate` en `YYYY-MM-DD` (coercée côté API). */
export interface MemberCreateInput {
  memberNumber: string;
  firstName: string;
  lastName: string;
  email?: string;
  phone?: string;
  address?: string;
  birthDate?: string;
  roles?: AssociativeRole[];
}

/** Patch de rectification — `memberNumber` **immuable** (volontairement absent). */
export type MemberUpdateInput = Partial<Omit<MemberCreateInput, "memberNumber">>;

export interface MemberListFilters {
  search?: string;
  membership?: MembershipStatus;
}

/** Un événement de consentement historisé (miroir de `ConsentEventView`). */
export interface ConsentEvent {
  id: string;
  type: ConsentType;
  granted: boolean;
  createdAt: string;
}

/** État des consentements : courant résolu par type + historique (append-only). */
export interface ConsentState {
  current: Record<ConsentType, { granted: boolean; at: string } | null>;
  history: ConsentEvent[];
}

export const membersApi = {
  list: (filters: MemberListFilters = {}): Promise<Member[]> => {
    const qs = new URLSearchParams();
    if (filters.search) qs.set("search", filters.search);
    if (filters.membership) qs.set("membership", filters.membership);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<{ members: Member[] }>(`/api/members${suffix}`).then((r) => r.members);
  },

  get: (id: string): Promise<Member> =>
    request<{ member: Member }>(`/api/members/${id}`).then((r) => r.member),

  create: (input: MemberCreateInput): Promise<Member> =>
    request<{ member: Member }>("/api/members", {
      method: "POST",
      body: JSON.stringify(input),
    }).then((r) => r.member),

  update: (id: string, input: MemberUpdateInput): Promise<Member> =>
    request<{ member: Member }>(`/api/members/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }).then((r) => r.member),

  /** État courant + historique des consentements d'un membre. */
  consents: (id: string): Promise<ConsentState> =>
    request<ConsentState>(`/api/members/${id}/consents`),

  /** Ajoute un événement de consentement (octroi/retrait) — append-only. */
  setConsent: (id: string, input: { type: ConsentType; granted: boolean }): Promise<ConsentEvent> =>
    request<{ event: ConsentEvent }>(`/api/members/${id}/consents`, {
      method: "POST",
      body: JSON.stringify(input),
    }).then((r) => r.event),

  // ── RGPD (M6-06 api / M6-10 web) — réservé au rôle `rgpd`. ──

  /** Dossier RGPD complet (droit d'accès) — objet JSON opaque, destiné au téléchargement. */
  exportDossier: (id: string): Promise<Record<string, unknown>> =>
    request<Record<string, unknown>>(`/api/members/${id}/export`),

  /** Anonymise un membre (irréversible) — renvoie la fiche PII effacée. 409 si déjà fait. */
  anonymize: (id: string): Promise<Member> =>
    request<{ member: Member }>(`/api/members/${id}/anonymize`, { method: "POST" }).then(
      (r) => r.member,
    ),
};

// ─────────────────────────────────────────────────────────────────────────────
// Journal d'audit (M6-03 api / M6-10 web). Lecture seule, réservée `admin`/`rgpd`
// (matrice §3.5). Dates ISO. `metadata` opaque (contenu selon l'action).
// ─────────────────────────────────────────────────────────────────────────────

/** Entrée d'audit (miroir de `AuditEntryView` côté API). */
export interface AuditEntry {
  id: string;
  userId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  memberId: string | null;
  ip: string | null;
  metadata: unknown;
  createdAt: string;
}

export interface AuditListFilters {
  memberId?: string;
  resourceType?: string;
  action?: string;
  limit?: number;
  offset?: number;
}

export interface AuditListResult {
  entries: AuditEntry[];
  total: number;
  limit: number;
  offset: number;
}

export const auditApi = {
  list: (filters: AuditListFilters = {}): Promise<AuditListResult> => {
    const qs = new URLSearchParams();
    if (filters.memberId) qs.set("memberId", filters.memberId);
    if (filters.resourceType) qs.set("resourceType", filters.resourceType);
    if (filters.action) qs.set("action", filters.action);
    if (filters.limit != null) qs.set("limit", String(filters.limit));
    if (filters.offset != null) qs.set("offset", String(filters.offset));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<AuditListResult>(`/api/audit${suffix}`);
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// Cotisations / rapprochement (M6-08 api / M6-10 web). Transaction externe
// read-only (ADR-09) : payload brut jamais renvoyé → l'UI dispose du montant, de
// la date et de la référence native (`externalId`), pas de l'email du payeur.
// ─────────────────────────────────────────────────────────────────────────────

/** Transaction externe (miroir de `TransactionView` — sous-ensemble exploité ici). */
export interface Contribution {
  id: string;
  externalId: string;
  amountCents: number;
  currency: string;
  paymentMethod: string | null;
  status: "MAPPED" | "UNMAPPED" | "IGNORED";
  memberId: string | null;
  occurredAt: string;
}

export const contributionsApi = {
  /** Cotisations `MEMBERSHIP` en attente de rapprochement (`UNMAPPED`), récentes d'abord. */
  pending: (): Promise<Contribution[]> =>
    request<{ transactions: Contribution[] }>(
      "/api/transactions?status=UNMAPPED&kind=MEMBERSHIP",
    ).then((r) => r.transactions),

  /** Rapproche une cotisation à un membre → membre `A_JOUR` (dérivé côté API). */
  reconcile: (id: string, memberId: string): Promise<Contribution> =>
    request<{ transaction: Contribution }>(`/api/transactions/${id}/reconcile`, {
      method: "POST",
      body: JSON.stringify({ memberId }),
    }).then((r) => r.transaction),
};

// ─────────────────────────────────────────────────────────────────────────────
// Caisse — mapping SKU & transactions externes (M7-04 api / M7-09 web). Le mapping
// relie un produit externe (provider) à un article de catalogue → clé du
// rapprochement vente→stock (M7-05). Les transactions externes sont **read-only**
// (ADR-09) : le payload brut n'est jamais renvoyé (`hasRawPayload` en indicateur).
// ─────────────────────────────────────────────────────────────────────────────

/** Correspondance SKU interne ↔ produit externe (miroir de `MappingRecord` côté API). */
export interface SkuMapping {
  id: string;
  internalSku: string;
  catalogItemId: string | null;
  /** Article de catalogue lié (nom/kind pour l'affichage) — `null` si mapping incomplet. */
  catalogItem: { id: string; name: string; kind: CatalogKind } | null;
  providerId: string;
  externalProductId: string;
  externalCategory: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Corps de création d'un mapping (`catalogItemId` optionnel : mapping incomplet toléré). */
export interface MappingCreateInput {
  internalSku: string;
  catalogItemId?: string | null;
  providerId: string;
  externalProductId: string;
  externalCategory?: string | null;
}

/** Patch partiel — `catalogItemId: null` détache l'article. */
export type MappingUpdateInput = Partial<MappingCreateInput>;

export interface MappingListFilters {
  providerId?: string;
}

export const mappingApi = {
  list: (filters: MappingListFilters = {}): Promise<SkuMapping[]> => {
    const suffix = filters.providerId
      ? `?providerId=${encodeURIComponent(filters.providerId)}`
      : "";
    return request<{ mappings: SkuMapping[] }>(`/api/mappings${suffix}`).then((r) => r.mappings);
  },

  create: (input: MappingCreateInput): Promise<SkuMapping> =>
    request<{ mapping: SkuMapping }>("/api/mappings", {
      method: "POST",
      body: JSON.stringify(input),
    }).then((r) => r.mapping),

  update: (id: string, input: MappingUpdateInput): Promise<SkuMapping> =>
    request<{ mapping: SkuMapping }>(`/api/mappings/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }).then((r) => r.mapping),

  remove: (id: string): Promise<void> => request<void>(`/api/mappings/${id}`, { method: "DELETE" }),
};

/** Nature normalisée d'une transaction externe (miroir de `ExternalTransactionKind`). */
export type ExternalTransactionKind = "SALE" | "MEMBERSHIP" | "DONATION" | "OTHER";
/** Statut de rapprochement (miroir de `ExternalTransactionStatus`). */
export type ExternalTransactionStatus = "MAPPED" | "UNMAPPED" | "IGNORED";

/** Vue read-only d'une transaction externe (miroir de `TransactionView` côté API). */
export interface ExternalTransaction {
  id: string;
  providerId: string;
  externalId: string;
  kind: ExternalTransactionKind;
  amountCents: number;
  currency: string;
  paymentMethod: string | null;
  /** Référence produit du catalogue provider (ventes) — clé du mapping. */
  externalProductId: string | null;
  status: ExternalTransactionStatus;
  memberId: string | null;
  /** Indicateur de présence du payload brut (jamais exposé, ADR-09). */
  hasRawPayload: boolean;
  occurredAt: string;
}

export interface TransactionListFilters {
  status?: ExternalTransactionStatus;
  kind?: ExternalTransactionKind;
  providerId?: string;
}

export const transactionsApi = {
  /** Liste read-only filtrable (status/kind/providerId), `occurredAt` desc. */
  list: (filters: TransactionListFilters = {}): Promise<ExternalTransaction[]> => {
    const qs = new URLSearchParams();
    if (filters.status) qs.set("status", filters.status);
    if (filters.kind) qs.set("kind", filters.kind);
    if (filters.providerId) qs.set("providerId", filters.providerId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<{ transactions: ExternalTransaction[] }>(`/api/transactions${suffix}`).then(
      (r) => r.transactions,
    );
  },

  get: (id: string): Promise<ExternalTransaction> =>
    request<{ transaction: ExternalTransaction }>(`/api/transactions/${id}`).then(
      (r) => r.transaction,
    ),
};

// ─────────────────────────────────────────────────────────────────────────────
// Anomalies d'intégration (M7-06 api / M7-10 web). Dashboard du mode dégradé :
// ventes non mappées & webhooks en échec. Lecture `transactions:read` ; résolution
// (bascule `RESOLVED` + ajustement de stock manuel optionnel) `mapping:update`.
// ─────────────────────────────────────────────────────────────────────────────

/** Type d'anomalie (miroir de `IntegrationAlertType`). */
export type IntegrationAlertType = "UNMAPPED_TRANSACTION" | "WEBHOOK_FAILURE";
/** Statut d'une anomalie (miroir de `IntegrationAlertStatus`). */
export type IntegrationAlertStatus = "OPEN" | "RESOLVED";

/** Anomalie d'intégration + contexte (miroir de `AlertRecord` côté API). */
export interface IntegrationAlert {
  id: string;
  type: IntegrationAlertType;
  status: IntegrationAlertStatus;
  message: string;
  providerId: string | null;
  provider: { label: string } | null;
  transactionId: string | null;
  /** Contexte de la transaction liée (montant/date/produit) — `null` si non rattachée. */
  transaction: {
    amountCents: number;
    currency: string;
    occurredAt: string;
    externalProductId: string | null;
  } | null;
  createdAt: string;
  resolvedAt: string | null;
}

/** Ajustement de stock **manuel** joint à une résolution (registre M5, `delta` non nul). */
export interface AlertStockAdjustment {
  catalogItemId: string;
  delta: number;
  note?: string;
}

export interface AlertListFilters {
  status?: IntegrationAlertStatus;
  type?: IntegrationAlertType;
}

export const alertsApi = {
  list: (filters: AlertListFilters = {}): Promise<IntegrationAlert[]> => {
    const qs = new URLSearchParams();
    if (filters.status) qs.set("status", filters.status);
    if (filters.type) qs.set("type", filters.type);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<{ alerts: IntegrationAlert[] }>(`/api/alerts${suffix}`).then((r) => r.alerts);
  },

  get: (id: string): Promise<IntegrationAlert> =>
    request<{ alert: IntegrationAlert }>(`/api/alerts/${id}`).then((r) => r.alert),

  /** Résout une anomalie (idempotent) avec ajustement de stock manuel optionnel. */
  resolve: (id: string, stockAdjustment?: AlertStockAdjustment): Promise<IntegrationAlert> =>
    request<{ alert: IntegrationAlert }>(`/api/alerts/${id}/resolve`, {
      method: "POST",
      body: JSON.stringify(stockAdjustment ? { stockAdjustment } : {}),
    }).then((r) => r.alert),
};

// ─────────────────────────────────────────────────────────────────────────────
// Exports CSV comptables (M7-07 api / M7-11 web). Téléchargement **authentifié**
// (cookie de session, comme les autres appels) : on récupère le blob `text/csv`
// puis on déclenche le download côté navigateur — jamais d'ouverture en onglet non
// authentifié. RBAC `transactions:read`. Read-only (ADR-09).
// ─────────────────────────────────────────────────────────────────────────────

/** Type d'export comptable (endpoint `/api/exports/<type>.csv`). */
export type ExportType = "sales" | "contributions" | "movements";

/** Bornes de période d'un export (dates `YYYY-MM-DD`, optionnelles → mois courant côté API). */
export interface ExportRange {
  from?: string;
  to?: string;
}

/** Fichier téléchargé : contenu brut + nom proposé par l'API + type MIME. */
export interface DownloadedFile {
  filename: string;
  content: string;
  contentType: string;
}

export const exportsApi = {
  /** Télécharge le CSV d'un type d'export sur une période (fetch authentifié → blob). */
  download: async (type: ExportType, range: ExportRange = {}): Promise<DownloadedFile> => {
    const qs = new URLSearchParams();
    if (range.from) qs.set("from", range.from);
    if (range.to) qs.set("to", range.to);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";

    let res: Response;
    try {
      res = await fetch(`${BASE}/api/exports/${type}.csv${suffix}`, { credentials: "include" });
    } catch {
      throw new ApiError(0, "NETWORK", "Impossible de joindre le serveur");
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
      throw new ApiError(
        res.status,
        body?.error?.code ?? "ERROR",
        body?.error?.message ?? res.statusText,
        body?.error?.details,
      );
    }
    const content = await res.text();
    return {
      filename: filenameFromDisposition(res.headers.get("content-disposition")) ?? `${type}.csv`,
      content,
      contentType: res.headers.get("content-type") ?? "text/csv",
    };
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// Module d'affichage — configuration (M7-08 api / M7-12 web). Surfaces (Bar/Salle),
// écrans (template + mentions légales), sélection de produits affichés (indicateurs).
// RBAC `affichage` : admin CRUD ; brasseur/caisse RU. La vue temps réel (rendu
// synchronisé au stock) est traitée à part (M7-13, `GET /display/screens/:id/render`).
// ─────────────────────────────────────────────────────────────────────────────

/** Mode de rendu d'un écran (miroir de `DisplayTemplate`). */
export type DisplayTemplate = "LIST" | "TABLE" | "CARDS";

/** Surface d'affichage (miroir de `SurfaceRecord` côté API). */
export interface DisplaySurface {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Corps de création/mise à jour d'une surface (champs vides omis côté UI). */
export interface SurfaceInput {
  name: string;
  description?: string;
  isActive?: boolean;
}

/** Écran d'une surface (miroir de `ScreenRecord` côté API). */
export interface DisplayScreen {
  id: string;
  surfaceId: string;
  name: string;
  template: DisplayTemplate;
  legalMentions: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Corps de création/mise à jour d'un écran. `legalMentions` : texte libre (non vide). */
export interface ScreenInput {
  name: string;
  template?: DisplayTemplate;
  legalMentions?: string;
  isActive?: boolean;
}

/** Produit sélectionné sur un écran + ses indicateurs (aligné sur l'API #181). */
export interface DisplayItemInput {
  catalogItemId: string;
  isNew?: boolean;
  isFavorite?: boolean;
  isSpecial?: boolean;
  priceCents?: number | null;
  sortOrder?: number;
}

/** Indicateurs **résolus** d'un produit affiché (miroir de `DisplayItemFlags` core). */
export interface DisplayItemFlags {
  isNew: boolean;
  isFavorite: boolean;
  isSpecial: boolean;
}

/**
 * Produit **projeté** pour le rendu (miroir de `RenderedDisplayItem` core) : disponible
 * (stock > 0, filtré côté API), trié, flags résolus. `priceCents` en centimes internes.
 */
export interface DisplayRenderItem {
  catalogItemId: string;
  name: string;
  priceCents: number | null;
  flags: DisplayItemFlags;
  sortOrder: number;
}

/**
 * Rendu synchronisé au stock d'un écran (miroir de `ScreenRender` côté API). Seuls les
 * produits disponibles figurent dans `items`. `syncToken` : empreinte du rendu affiché
 * (change à tout changement significatif) ; `syncedAt` : instant du calcul (ISO 8601).
 */
export interface ScreenRender {
  screen: {
    id: string;
    name: string;
    template: DisplayTemplate;
    legalMentions: string | null;
    surface: { id: string; name: string };
  };
  items: DisplayRenderItem[];
  syncedAt: string;
  syncToken: string;
}

export const displayApi = {
  listSurfaces: (): Promise<DisplaySurface[]> =>
    request<{ surfaces: DisplaySurface[] }>("/api/display/surfaces").then((r) => r.surfaces),

  createSurface: (input: SurfaceInput): Promise<DisplaySurface> =>
    request<{ surface: DisplaySurface }>("/api/display/surfaces", {
      method: "POST",
      body: JSON.stringify(input),
    }).then((r) => r.surface),

  updateSurface: (id: string, input: Partial<SurfaceInput>): Promise<DisplaySurface> =>
    request<{ surface: DisplaySurface }>(`/api/display/surfaces/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }).then((r) => r.surface),

  removeSurface: (id: string): Promise<void> =>
    request<void>(`/api/display/surfaces/${id}`, { method: "DELETE" }),

  listScreens: (surfaceId: string): Promise<DisplayScreen[]> =>
    request<{ screens: DisplayScreen[] }>(`/api/display/surfaces/${surfaceId}/screens`).then(
      (r) => r.screens,
    ),

  createScreen: (surfaceId: string, input: ScreenInput): Promise<DisplayScreen> =>
    request<{ screen: DisplayScreen }>(`/api/display/surfaces/${surfaceId}/screens`, {
      method: "POST",
      body: JSON.stringify(input),
    }).then((r) => r.screen),

  updateScreen: (id: string, input: Partial<ScreenInput>): Promise<DisplayScreen> =>
    request<{ screen: DisplayScreen }>(`/api/display/screens/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }).then((r) => r.screen),

  removeScreen: (id: string): Promise<void> =>
    request<void>(`/api/display/screens/${id}`, { method: "DELETE" }),

  /** Remplace la sélection de produits d'un écran (PUT items). */
  setItems: (screenId: string, items: DisplayItemInput[]): Promise<{ count: number }> =>
    request<{ count: number }>(`/api/display/screens/${screenId}/items`, {
      method: "PUT",
      body: JSON.stringify({ items }),
    }),

  /**
   * Rendu synchronisé au stock d'un écran (M7-13) : produits disponibles + mentions
   * légales + jeton de sync. Rejette en 404 `DISPLAY_SCREEN_NOT_FOUND` si l'écran est absent.
   */
  render: (screenId: string): Promise<ScreenRender> =>
    request<ScreenRender>(`/api/display/screens/${screenId}/render`),
};

// ─────────────────────────────────────────────────────────────────────────────
// Options générales (M10-05 api / M10-08 web). Ressource RBAC `options` (ADR-12) :
// `read` pour les 4 rôles, écriture pour le seul `admin`. Les formes viennent de
// `@brasso/core` (ADR-04) : l'écran applique **les mêmes** bornes que la route.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Réponse de `GET /api/settings`.
 *
 * `services` est déclaré **optionnel** alors que l'API le sert toujours : c'est
 * la traduction en types de l'exigence offline-first « un service injoignable ne
 * bloque aucun rendu ». Le jour où l'état d'un service ne peut pas être établi,
 * l'écran doit afficher « indisponible » et rester utilisable — pas se rendre à
 * moitié sur un accès à `undefined`. Le typage force à traiter ce cas.
 */
export interface SettingsView {
  options: SettingsOptions;
  services?: SettingsServices;
}

/** Corps de `PATCH /api/settings` : partiel, `null` = effacé, absent = inchangé. */
export type SettingsUpdateInput = SettingsUpdate;

export const settingsApi = {
  get: (): Promise<SettingsView> => request<SettingsView>("/api/settings"),

  /**
   * Identité **publique** — trois champs, servis avant toute authentification
   * (ADR-12 §2). C'est la source du bandeau et de l'écran de connexion : la
   * lecture authentifiée exigerait `options:read`, que l'écran de connexion n'a
   * par construction pas, et un compte sans rôle se verrait refuser son propre
   * bandeau.
   */
  getPublic: (): Promise<PublicSettings> => request<PublicSettings>("/api/settings/public"),

  update: (input: SettingsUpdateInput): Promise<SettingsView> =>
    request<SettingsView>("/api/settings", { method: "PATCH", body: JSON.stringify(input) }),

  /**
   * Dépôt du fichier de logo (M10-13) — `multipart/form-data`.
   *
   * Écrit à la main plutôt que via `request` : celui-ci impose
   * `content-type: application/json`, et un multipart sans **frontière** générée
   * par le navigateur est illisible côté serveur. On laisse donc `fetch` poser
   * l'en-tête lui-même — ne pas le fixer ici est le geste utile.
   */
  uploadLogo: async (file: File): Promise<SettingsView> => {
    const form = new FormData();
    form.append("file", file);

    let res: Response;
    try {
      res = await fetch(`${BASE}/api/settings/logo`, {
        method: "POST",
        credentials: "include",
        body: form,
      });
    } catch {
      throw new ApiError(0, "NETWORK", "Impossible de joindre le serveur");
    }
    const body = (await res.json().catch(() => null)) as unknown;
    if (!res.ok) {
      const error = (body as ApiErrorBody | null)?.error;
      throw new ApiError(
        res.status,
        error?.code ?? "ERROR",
        error?.message ?? res.statusText,
        error?.details,
      );
    }
    return body as SettingsView;
  },

  /**
   * URL de service du média (route publique). `logoPath` est passé en paramètre
   * de version : le chemin change à chaque dépôt (identifiant opaque fabriqué
   * par le serveur), ce qui suffit à écarter une image mise en cache par le
   * navigateur sans toucher aux en-têtes.
   */
  logoUrl: (logoPath: string): string =>
    `${BASE}/api/settings/logo?v=${encodeURIComponent(logoPath)}`,
};
