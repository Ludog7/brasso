import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";

import { SESSION_COOKIE } from "../../plugins/auth.js";
import { setSessionCookie } from "./cookie.js";
import { InvalidCredentialsError } from "./service.js";

const loginBody = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

/**
 * Module `auth` : login/logout/me (ADR-10). Cookie de session httpOnly, signé,
 * `secure` en prod, `sameSite=lax`. Login protégé par rate-limit anti-brute-force.
 */
export const authRoutes: FastifyPluginAsync = async (app) => {
  app.post(
    "/auth/login",
    // Hors RBAC : le login doit rester joignable sans authentification.
    { config: { rateLimit: { max: 5, timeWindow: "1 minute" }, rbacExempt: true } },
    async (request, reply) => {
      const parsed = loginBody.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: "VALIDATION",
            message: "Requête invalide",
            details: parsed.error.flatten(),
          },
        });
      }

      try {
        const session = await app.authService.login(parsed.data.email, parsed.data.password);
        setSessionCookie(app, reply, session);
        return reply.send({ user: session.user });
      } catch (err) {
        if (err instanceof InvalidCredentialsError) {
          return reply
            .code(401)
            .send({ error: { code: "INVALID_CREDENTIALS", message: "Identifiants invalides" } });
        }
        throw err;
      }
    },
  );

  app.post("/auth/logout", { config: { rbacExempt: true } }, async (request, reply) => {
    const signed = request.cookies[SESSION_COOKIE];
    const unsigned = signed ? app.unsignCookie(signed) : null;
    if (unsigned?.valid && unsigned.value) {
      await app.authService.logout(unsigned.value);
    }
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return reply.send({ ok: true });
  });

  // Hors RBAC (aucune ressource métier) mais authentification requise : la
  // route porte sa propre garde `authenticate`.
  //
  // `authMethod` est exposé parce que le client en a besoin pour deux décisions
  // d'écran : proposer (ou non) la pose d'un PIN, qui exige une session ouverte
  // par mot de passe (ADR-13 §5), et savoir qu'une session PIN se refermera sur
  // inactivité. Ce n'est pas une donnée sensible : c'est le niveau de preuve de
  // la session que le client détient déjà.
  app.get(
    "/auth/me",
    { config: { rbacExempt: true }, preHandler: [app.authenticate] },
    (request) => {
      return { user: request.user, authMethod: request.authMethod };
    },
  );
};
