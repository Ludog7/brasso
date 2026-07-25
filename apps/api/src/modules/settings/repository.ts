/**
 * Accès aux **options générales** (M10-05) — ligne `Settings` unique
 * (mono-tenant, ADR-01). Interface injectable pour un repository en mémoire
 * dans les tests.
 *
 * Le `select` est **énuméré**, jamais implicite : la table `Settings` porte
 * aussi des paramètres qui ne relèvent pas de la ressource `options` (TVA,
 * fuseau, durées de cycle, profil d'eau). Sélectionner la ligne entière puis
 * trier plus haut ferait remonter dans le module tout ce que le schéma gagnera
 * demain — c'est la même erreur que le filtrage par omission qu'ADR-12 §2
 * proscrit pour la route publique, à un étage de moins.
 */

import type { DisplayTemplate, PrismaClient } from "@brasso/db";

/** Options générales telles que stockées (vue DB-agnostique). */
export interface SettingsOptionsRecord {
  id: string;
  assoName: string;
  logoPath: string | null;
  brandColor: string | null;
  weatherEnabled: boolean;
  weatherLatitudeMicroDeg: number | null;
  weatherLongitudeMicroDeg: number | null;
  defaultDisplayTemplate: DisplayTemplate;
}

/** Champs modifiables (résolus par le service : absent = inchangé). */
export type SettingsWriteData = Partial<Omit<SettingsOptionsRecord, "id">>;

/** Port d'accès aux options générales (Prisma en prod, mémoire en test). */
export interface SettingsRepository {
  /** Ligne unique, ou `null` si l'instance n'a pas encore été amorcée (seed M1-02). */
  findOptions(): Promise<SettingsOptionsRecord | null>;
  update(id: string, data: SettingsWriteData): Promise<SettingsOptionsRecord>;
}

/** Colonnes de la ressource `options` — et **elles seules**. */
const OPTIONS_SELECT = {
  id: true,
  assoName: true,
  logoPath: true,
  brandColor: true,
  weatherEnabled: true,
  weatherLatitudeMicroDeg: true,
  weatherLongitudeMicroDeg: true,
  defaultDisplayTemplate: true,
} as const;

/** Adaptateur Prisma du module settings. */
export class PrismaSettingsRepository implements SettingsRepository {
  constructor(private readonly db: PrismaClient) {}

  async findOptions(): Promise<SettingsOptionsRecord | null> {
    return this.db.settings.findFirst({ select: OPTIONS_SELECT });
  }

  async update(id: string, data: SettingsWriteData): Promise<SettingsOptionsRecord> {
    return this.db.settings.update({ where: { id }, data, select: OPTIONS_SELECT });
  }
}
