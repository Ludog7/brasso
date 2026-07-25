import { prisma } from "@brasso/db";
import cookie from "@fastify/cookie";
import type { FastifyReply, FastifyRequest } from "fastify";
import fp from "fastify-plugin";

import type { AuditRepository } from "../modules/audit/repository.js";
import { PrismaAuditRepository } from "../modules/audit/repository.js";
import { AuditService } from "../modules/audit/service.js";
import { PinService } from "../modules/auth/pin.service.js";
import type { AuthMethod, AuthRepository } from "../modules/auth/repository.js";
import { PrismaAuthRepository } from "../modules/auth/repository.js";
import type { AuthUser } from "../modules/auth/service.js";
import { AuthService } from "../modules/auth/service.js";

export const SESSION_COOKIE = "brasso_session";

declare module "fastify" {
  interface FastifyInstance {
    authService: AuthService;
    /** Bascule d'utilisateur par PIN (M10-06, ADR-13). */
    pinService: PinService;
    /** preHandler : exige une session valide, sinon répond 401. */
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
  interface FastifyRequest {
    user: AuthUser | null;
    /**
     * Méthode ayant ouvert la session courante (ADR-13 §6). `null` hors session.
     *
     * Portée par la requête et non par l'utilisateur : le même compte peut être
     * authentifié fortement sur un poste et par PIN sur un autre, et certaines
     * opérations dépendent de cette différence — la pose d'un PIN exige une
     * session ouverte par mot de passe (ADR-13 §5).
     */
    authMethod: AuthMethod | null;
  }
}

export interface AuthPluginOptions {
  /** Repository injecté (tests) ; sinon adossé à Prisma. */
  repository?: AuthRepository;
  /** Repository d'audit partagé (tests) ; sinon adossé à Prisma. */
  auditRepository?: AuditRepository;
}

export default fp<AuthPluginOptions>(
  async (app, opts) => {
    // Cookies signés avec le secret de session (intégrité du token transporté).
    await app.register(cookie, { secret: app.config.SESSION_SECRET });

    const repository = opts.repository ?? new PrismaAuthRepository(prisma);
    const authService = new AuthService(repository);
    const auditService = new AuditService(
      opts.auditRepository ?? new PrismaAuditRepository(prisma),
    );

    app.decorate("authService", authService);
    app.decorate("pinService", new PinService(repository, authService, auditService));
    app.decorateRequest("user", null);
    app.decorateRequest("authMethod", null);

    app.decorate("authenticate", async (request: FastifyRequest, reply: FastifyReply) => {
      const signed = request.cookies[SESSION_COOKIE];
      const unsigned = signed ? app.unsignCookie(signed) : null;
      const token = unsigned?.valid ? unsigned.value : null;

      const session = token ? await app.authService.resolveSession(token) : null;
      if (!session) {
        await reply
          .code(401)
          .send({ error: { code: "UNAUTHENTICATED", message: "Authentification requise" } });
        return;
      }
      request.user = session.user;
      request.authMethod = session.authMethod;
    });
  },
  { name: "auth", dependencies: ["config"] },
);
