/**
 * Orchestration du module `settings` (M10-05) — options générales de l'instance.
 *
 * Trois lectures, trois régimes :
 * - `read` : authentifiée, sous `(options, read)` — les quatre rôles (ADR-12) ;
 * - `readPublic` : **hors matrice**, avant authentification — trois champs, pas un
 *   de plus, en liste blanche construite littéralement ;
 * - `update` : authentifiée, sous `(options, update)` — `admin` seul, auditée.
 *
 * Aucun secret ne transite ici (§9.2 Q7) : les identifiants des services vivent
 * en variables d'environnement, l'API n'en expose que l'état « configuré ».
 */

import type { PublicSettings, SettingsServices } from "@brasso/core";

import type { AuditService } from "../audit/service.js";
import type { SettingsOptionsRecord, SettingsRepository, SettingsWriteData } from "./repository.js";
import type { SettingsUpdateBody } from "./schema.js";

/** Acteur d'une écriture (session + IP) — traçabilité d'audit. */
export interface Actor {
  userId: string | null;
  ip: string | null;
}

/**
 * Écriture demandée alors que la ligne `Settings` n'existe pas → **409**.
 *
 * Volontairement pas de création implicite : la ligne est un singleton posé par
 * le seed (M1-02) et porte bien plus que les options générales (TVA, fuseau,
 * durées de cycle, profil d'eau). La fabriquer depuis un `PATCH` d'apparence
 * fixerait tous ces paramètres métier aux valeurs par défaut de Prisma sans que
 * personne ne l'ait décidé — une instance à moitié configurée qui se croit
 * complète. Mieux vaut refuser bruyamment : l'instance est mal amorcée.
 */
export class SettingsNotInitializedError extends Error {
  readonly statusCode = 409;
  readonly code = "SETTINGS_NOT_INITIALIZED";
  constructor() {
    super("Options générales absentes : instance non amorcée (seed M1-02)");
    this.name = "SettingsNotInitializedError";
  }
}

/**
 * Météo activée sans coordonnées complètes → **400**.
 *
 * Règle de cohérence portée par le service, parce qu'elle se juge sur l'état
 * **résultant** de la fusion (patch partiel + ligne courante), pas sur le corps
 * de la requête. Sans elle, on enregistrerait un service activé qui ne pourra
 * jamais rien afficher : la tuile serait masquée en silence et le réglage
 * mentirait à l'écran d'options.
 */
export class SettingsWeatherCoordinatesRequiredError extends Error {
  readonly statusCode = 400;
  readonly code = "SETTINGS_WEATHER_COORDINATES_REQUIRED";
  constructor() {
    super("La météo exige une latitude **et** une longitude");
    this.name = "SettingsWeatherCoordinatesRequiredError";
  }
}

/** Résout une variable d'environnement — injectable pour les tests. */
export type ServiceEnvResolver = (name: string) => string | undefined;

/**
 * Variables d'environnement de l'envoi d'email (M12). Elles ne sont **jamais**
 * lues depuis la base, jamais écrites, jamais renvoyées : seule leur présence
 * est exposée. `SMTP_PORT` n'en fait pas partie — un port a une valeur
 * conventionnelle, son absence ne rend pas le service inutilisable.
 */
export const EMAIL_ENV_VARS = ["SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD"] as const;

/** Vue de lecture authentifiée : options + état des services externes. */
export interface SettingsView {
  options: {
    assoName: string | null;
    logoPath: string | null;
    brandColor: string | null;
    weatherEnabled: boolean;
    weatherLatitudeMicroDeg: number | null;
    weatherLongitudeMicroDeg: number | null;
    defaultDisplayTemplate: SettingsOptionsRecord["defaultDisplayTemplate"];
  };
  services: SettingsServices;
}

/** Valeurs servies quand la ligne `Settings` est absente (instance non amorcée). */
const NEUTRAL_OPTIONS: SettingsView["options"] = {
  assoName: null,
  logoPath: null,
  brandColor: null,
  weatherEnabled: false,
  weatherLatitudeMicroDeg: null,
  weatherLongitudeMicroDeg: null,
  defaultDisplayTemplate: "CARDS",
};

export class SettingsService {
  constructor(
    private readonly repo: SettingsRepository,
    private readonly audit: AuditService,
    private readonly env: ServiceEnvResolver = (name) => process.env[name],
  ) {}

  /** Lecture authentifiée des options générales + état des services. */
  async read(): Promise<SettingsView> {
    const row = await this.repo.findOptions();
    return {
      options: row ? toOptionsView(row) : { ...NEUTRAL_OPTIONS },
      services: { email: { configured: this.isEmailConfigured() } },
    };
  }

  /**
   * Sous-ensemble **public** (ADR-12 §2), servi avant toute authentification.
   *
   * La réponse est construite **littéralement**, champ par champ. C'est la mise
   * en œuvre de la liste blanche : ni `...row`, ni copie pilotée par une liste
   * de clés. La différence est celle entre « je choisis ce qui sort » et
   * « j'espère avoir pensé à tout retirer » — seule la première résiste à
   * l'ajout d'une colonne dans six mois par quelqu'un qui n'aura pas lu l'ADR.
   *
   * Non-divulgation : même **forme** et même **code de statut** (200) que
   * l'instance soit configurée ou vierge. Aucun 404, aucune erreur, aucun
   * indicateur d'installation, aucune mention de compte. Une instance fraîche
   * ne s'annonce pas comme telle.
   */
  async readPublic(): Promise<PublicSettings> {
    const row = await this.repo.findOptions();
    return {
      assoName: row?.assoName ?? null,
      logoPath: row?.logoPath ?? null,
      brandColor: row?.brandColor ?? null,
    };
  }

  /**
   * Met à jour les options (partiel) et **audite** l'acte d'administration.
   * 409 si l'instance n'est pas amorcée, 400 si l'état résultant est incohérent.
   */
  async update(patch: SettingsUpdateBody, actor: Actor): Promise<SettingsView> {
    const current = await this.repo.findOptions();
    if (!current) {
      throw new SettingsNotInitializedError();
    }

    // Ne toucher que les champs fournis : absent = inchangé, `null` = effacé.
    const data: SettingsWriteData = {};
    if (patch.assoName !== undefined) data.assoName = patch.assoName;
    if (patch.logoPath !== undefined) data.logoPath = patch.logoPath;
    if (patch.brandColor !== undefined) data.brandColor = patch.brandColor;
    if (patch.weatherEnabled !== undefined) data.weatherEnabled = patch.weatherEnabled;
    if (patch.weatherLatitudeMicroDeg !== undefined) {
      data.weatherLatitudeMicroDeg = patch.weatherLatitudeMicroDeg;
    }
    if (patch.weatherLongitudeMicroDeg !== undefined) {
      data.weatherLongitudeMicroDeg = patch.weatherLongitudeMicroDeg;
    }
    if (patch.defaultDisplayTemplate !== undefined) {
      data.defaultDisplayTemplate = patch.defaultDisplayTemplate;
    }

    assertWeatherCoherent({ ...current, ...data });

    const updated = await this.repo.update(current.id, data);

    // Audit : les **noms** des champs modifiés, jamais leurs valeurs. Un logo ou
    // une couleur ne sont pas sensibles, mais la règle vaut pour la ressource,
    // pas pour l'humeur du champ du jour — c'est ce qui la rend tenable quand un
    // réglage sensible s'ajoutera à `options`.
    await this.audit.record({
      userId: actor.userId,
      action: "SETTINGS_UPDATE",
      resourceType: "settings",
      resourceId: current.id,
      ip: actor.ip,
      metadata: { fields: Object.keys(patch) },
    });

    return {
      options: toOptionsView(updated),
      services: { email: { configured: this.isEmailConfigured() } },
    };
  }

  /** Toutes les variables SMTP présentes et non vides → service configuré. */
  private isEmailConfigured(): boolean {
    return EMAIL_ENV_VARS.every((name) => {
      const value = this.env(name);
      return value !== undefined && value.trim().length > 0;
    });
  }
}

/** Projette la ligne stockée sur la vue de lecture (`assoName` y est nullable). */
function toOptionsView(row: SettingsOptionsRecord): SettingsView["options"] {
  return {
    assoName: row.assoName,
    logoPath: row.logoPath,
    brandColor: row.brandColor,
    weatherEnabled: row.weatherEnabled,
    weatherLatitudeMicroDeg: row.weatherLatitudeMicroDeg,
    weatherLongitudeMicroDeg: row.weatherLongitudeMicroDeg,
    defaultDisplayTemplate: row.defaultDisplayTemplate,
  };
}

/** Météo activée ⇒ latitude **et** longitude renseignées (état résultant). */
function assertWeatherCoherent(next: {
  weatherEnabled: boolean;
  weatherLatitudeMicroDeg: number | null;
  weatherLongitudeMicroDeg: number | null;
}): void {
  if (!next.weatherEnabled) {
    return;
  }
  if (next.weatherLatitudeMicroDeg === null || next.weatherLongitudeMicroDeg === null) {
    throw new SettingsWeatherCoordinatesRequiredError();
  }
}
