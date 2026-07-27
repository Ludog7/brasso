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

import { randomUUID } from "node:crypto";

import type { LogoMimeType, PublicSettings, SettingsServices } from "@brasso/core";
import {
  buildLogoFileName,
  detectLogoMimeType,
  findUnsafeSvgConstruct,
  logoMimeTypeForPath,
} from "@brasso/core";

import type { AuditService } from "../audit/service.js";
import type { MediaStore } from "./media.js";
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

/** Aucune partie de fichier dans la requête multipart → **400**. */
export class LogoFileRequiredError extends Error {
  readonly statusCode = 400;
  readonly code = "LOGO_FILE_REQUIRED";
  constructor() {
    super("Aucun fichier de logo dans la requête");
    this.name = "LogoFileRequiredError";
  }
}

/**
 * Fichier dépassant `LOGO_MAX_BYTES` → **413**.
 *
 * Traduit l'erreur brute du parseur multipart (`FST_REQ_FILE_TOO_LARGE`, message
 * anglais) dans le vocabulaire de l'API : code maison et message en français
 * énonçant la borne. C'est ce message que l'écran d'options affichera — « request
 * file too large » n'apprend rien à qui vient de déposer un logo trop lourd.
 */
export class LogoTooLargeError extends Error {
  readonly statusCode = 413;
  readonly code = "LOGO_TOO_LARGE";
  constructor(maxBytes: number) {
    super(`Fichier trop volumineux : ${Math.round(maxBytes / 1024)} Kio au maximum`);
    this.name = "LogoTooLargeError";
  }
}

/**
 * Le **contenu** n'est aucun des formats acceptés → **415**.
 *
 * 415 et non 400 : la requête est bien formée, c'est le média qui n'est pas d'un
 * type qu'on sait servir. C'est ici qu'échoue un exécutable déclaré `image/png`.
 */
export class LogoUnsupportedContentError extends Error {
  readonly statusCode = 415;
  readonly code = "LOGO_UNSUPPORTED_CONTENT";
  constructor() {
    super("Contenu de fichier non reconnu : PNG, JPEG ou SVG attendu");
    this.name = "LogoUnsupportedContentError";
  }
}

/**
 * L'extension annoncée **contredit** le contenu détecté → **400**.
 *
 * Le contenu reste seul juge du *type* (§B) : l'extension ne peut jamais faire
 * accepter un fichier, seulement le faire refuser. Un PNG renommé `.svg` est
 * donc rejeté plutôt que corrigé en silence — l'admin croirait avoir déposé un
 * vectoriel, et deux consommateurs du même fichier pourraient l'interpréter
 * différemment. Une extension inconnue (`.bin`) ne contredit rien : le contenu
 * tranche.
 */
export class LogoDeclaredTypeMismatchError extends Error {
  readonly statusCode = 400;
  readonly code = "LOGO_DECLARED_TYPE_MISMATCH";
  constructor(declared: LogoMimeType, detected: LogoMimeType) {
    super(`Extension annonçant ${declared} pour un contenu ${detected}`);
    this.name = "LogoDeclaredTypeMismatchError";
  }
}

/** SVG portant une construction exécutable → **400**, en nommant laquelle. */
export class LogoUnsafeSvgError extends Error {
  readonly statusCode = 400;
  readonly code = "LOGO_UNSAFE_SVG";
  constructor(construct: string) {
    super(`SVG refusé : ${construct}. Un logo ne contient pas de code exécutable.`);
    this.name = "LogoUnsafeSvgError";
  }
}

/** Média demandé alors qu'aucun n'est déposé, ou fichier absent du volume → **404**. */
export class LogoNotFoundError extends Error {
  readonly statusCode = 404;
  readonly code = "NOT_FOUND";
  constructor() {
    super("Ressource introuvable");
    this.name = "LogoNotFoundError";
  }
}

/** Résout une variable d'environnement — injectable pour les tests. */
export type ServiceEnvResolver = (name: string) => string | undefined;

/** Fabrique d'identifiant opaque de média — injectable pour rendre les noms prévisibles en test. */
export type MediaIdFactory = () => string;

/** Fichier reçu : les octets, et ce que le client **prétend** en dire. */
export interface IncomingLogoFile {
  bytes: Uint8Array;
  /** Nom envoyé par le client — jamais réutilisé, seulement confronté au contenu. */
  fileName: string | null;
}

/** Média prêt à être servi : les octets et le type que le serveur annonce. */
export interface LogoMedia {
  bytes: Uint8Array;
  mimeType: LogoMimeType;
  /** Chemin stocké — sert d'ETag : il change à chaque dépôt (identifiant opaque). */
  logoPath: string;
}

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
    private readonly media: MediaStore,
    private readonly env: ServiceEnvResolver = (name) => process.env[name],
    private readonly newMediaId: MediaIdFactory = () => randomUUID().replaceAll("-", ""),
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

    // Le média orphelin est supprimé dès que la référence cesse de le désigner —
    // que ce soit par `logoPath: null` ou par un remplacement de chemin. Un blob
    // laissé sur le volume n'est pas une sauvegarde : il grossit à chaque
    // changement de logo et reste servi à qui connaît son nom.
    await this.discardMediaIfReplaced(current.logoPath, updated.logoPath);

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

  /**
   * Dépose un nouveau logo : valide le **contenu**, écrit le média sous un nom
   * fabriqué par le serveur, met à jour la référence, supprime l'ancien, audite.
   *
   * L'ordre des trois effets n'est pas indifférent. On écrit le nouveau média
   * **avant** de déplacer la référence — sinon un échec d'écriture laisserait la
   * base pointer vers un fichier inexistant. On supprime l'ancien **après** la
   * mise à jour — sinon un échec de mise à jour aurait détruit le logo courant
   * en laissant la référence dessus. À chaque étape, l'état intermédiaire reste
   * cohérent : au pire un média orphelin, jamais une référence morte.
   */
  async replaceLogo(file: IncomingLogoFile, actor: Actor): Promise<SettingsView> {
    const current = await this.repo.findOptions();
    if (!current) {
      throw new SettingsNotInitializedError();
    }

    const detected = detectLogoMimeType(file.bytes);
    if (detected === null) {
      throw new LogoUnsupportedContentError();
    }

    // L'extension annoncée ne sert qu'à détecter un mensonge, jamais à décider
    // du type. Absente ou inconnue, elle ne contredit rien.
    const declared = file.fileName === null ? null : logoMimeTypeForPath(file.fileName);
    if (declared !== null && declared !== detected) {
      throw new LogoDeclaredTypeMismatchError(declared, detected);
    }

    if (detected === "image/svg+xml") {
      const unsafe = findUnsafeSvgConstruct(new TextDecoder("utf-8").decode(file.bytes));
      if (unsafe !== null) {
        throw new LogoUnsafeSvgError(unsafe);
      }
    }

    const fileName = buildLogoFileName(detected, this.newMediaId());
    await this.media.write(fileName, file.bytes);

    const updated = await this.repo.update(current.id, { logoPath: fileName });
    await this.discardMediaIfReplaced(current.logoPath, updated.logoPath);

    // Le **nom** du champ, jamais le contenu du fichier (ADR-12, §H du ticket).
    // Le type détecté et la taille sont tracés : ils qualifient l'acte sans rien
    // révéler de l'image.
    await this.audit.record({
      userId: actor.userId,
      action: "SETTINGS_LOGO_UPDATE",
      resourceType: "settings",
      resourceId: current.id,
      ip: actor.ip,
      metadata: { fields: ["logoPath"], mimeType: detected, bytes: file.bytes.byteLength },
    });

    return {
      options: toOptionsView(updated),
      services: { email: { configured: this.isEmailConfigured() } },
    };
  }

  /**
   * Média courant, pour la route **publique** de service.
   *
   * Aucune entrée client n'intervient : le nom du fichier vient de la base, pas
   * de l'URL. La traversée de répertoire n'est donc pas filtrée ici — elle est
   * structurellement impossible.
   *
   * Les deux cas d'absence — aucun logo déposé, ou référence pointant vers un
   * fichier disparu — lèvent la **même** erreur. Les distinguer renseignerait un
   * visiteur non authentifié sur l'état interne de l'instance (ADR-12 §2).
   */
  async readLogo(): Promise<LogoMedia> {
    const row = await this.repo.findOptions();
    const logoPath = row?.logoPath ?? null;
    if (logoPath === null) {
      throw new LogoNotFoundError();
    }

    const mimeType = logoMimeTypeForPath(logoPath);
    if (mimeType === null) {
      throw new LogoNotFoundError();
    }

    const bytes = await this.media.read(logoPath);
    if (bytes === null) {
      throw new LogoNotFoundError();
    }

    return { bytes, mimeType, logoPath };
  }

  /** Supprime l'ancien média dès qu'il n'est plus référencé. Idempotent. */
  private async discardMediaIfReplaced(
    previous: string | null,
    next: string | null,
  ): Promise<void> {
    if (previous === null || previous === next) {
      return;
    }
    await this.media.remove(previous);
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
