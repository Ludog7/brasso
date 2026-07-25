import { prisma } from "@brasso/db";
import type { FastifyPluginAsync, FastifyRequest } from "fastify";

import type { AuditRepository } from "../audit/repository.js";
import { PrismaAuditRepository } from "../audit/repository.js";
import { AuditService } from "../audit/service.js";
import type { SettingsRepository } from "./repository.js";
import { PrismaSettingsRepository } from "./repository.js";
import { settingsUpdateBody } from "./schema.js";
import { type Actor, type ServiceEnvResolver, SettingsService } from "./service.js";

export interface SettingsRoutesOptions {
  /** Repository options injecté (tests) ; sinon adossé à Prisma. */
  repository?: SettingsRepository;
  /** Repository d'audit partagé (tests) ; sinon adossé à Prisma. */
  auditRepository?: AuditRepository;
  /** Résolveur d'environnement injecté (tests) ; sinon lecture de `process.env`. */
  envResolver?: ServiceEnvResolver;
}

/** Extrait l'acteur (session + IP) d'une requête pour la traçabilité d'audit. */
function actorOf(request: FastifyRequest): Actor {
  return { userId: request.user?.id ?? null, ip: request.ip };
}

/**
 * Module `settings` (M10-05) — options générales sous la ressource RBAC
 * **`options`** créée par ADR-12 : `read` pour les quatre rôles, écriture pour
 * le seul `admin`. `parametres` (comptes) n'est pas touché.
 *
 * S'y ajoute **une** route hors matrice : le sous-ensemble public de l'écran de
 * connexion. C'est la seule surface non authentifiée du module, et elle est
 * bornée par énumération (trois champs) — voir `SettingsService.readPublic`.
 */
export const settingsRoutes: FastifyPluginAsync<SettingsRoutesOptions> = async (app, opts) => {
  const repository = opts.repository ?? new PrismaSettingsRepository(prisma);
  const auditRepository = opts.auditRepository ?? new PrismaAuditRepository(prisma);
  const service = new SettingsService(
    repository,
    new AuditService(auditRepository),
    opts.envResolver,
  );

  app.get("/settings", { config: app.rbac("options", "read") }, async () => {
    return service.read();
  });

  app.patch("/settings", { config: app.rbac("options", "update") }, async (request) => {
    const body = settingsUpdateBody.parse(request.body);
    return service.update(body, actorOf(request));
  });

  /**
   * Identité affichée par l'écran de connexion — **hors RBAC** par construction :
   * elle est servie avant qu'un rôle existe. `rbacExempt` est explicite, comme
   * l'exige le deny-by-default (`plugins/rbac.ts`).
   *
   * Rate-limit obligatoire : route non authentifiée. La borne est large devant
   * l'usage réel (un affichage par ouverture d'écran de connexion) et étroite
   * devant un balayage automatisé.
   */
  app.get(
    "/settings/public",
    { config: { rbacExempt: true, rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async () => {
      return service.readPublic();
    },
  );
};
