import type { FastifyInstance, FastifyReply } from "fastify";

import { SESSION_COOKIE } from "../../plugins/auth.js";
import type { LoginResult } from "./service.js";

/**
 * Pose le cookie de session — **un seul endroit** pour les deux voies
 * d'authentification (mot de passe et PIN, ADR-13 §4 : « le cookie conserve ses
 * attributs `httpOnly/secure/sameSite` »). Deux copies finiraient par diverger
 * sur un attribut, et c'est exactement le genre d'écart qui ne se voit pas.
 *
 * L'échéance posée est la borne **absolue** de la session, pas l'échéance
 * d'inactivité : voir `LoginResult.cookieExpiresAt`.
 */
export function setSessionCookie(
  app: FastifyInstance,
  reply: FastifyReply,
  session: LoginResult,
): void {
  reply.setCookie(SESSION_COOKIE, session.token, {
    httpOnly: true,
    secure: app.config.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    signed: true,
    expires: session.cookieExpiresAt,
  });
}
