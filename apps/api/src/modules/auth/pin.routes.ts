import type { FastifyPluginAsync, FastifyRequest } from "fastify";

import { setSessionCookie } from "./cookie.js";
import { pinRenewBody, pinSetBody, pinSwitchBody, pinTargetParams } from "./pin.schema.js";
import type { PinActor, RenewalCredential } from "./pin.service.js";

/** Acteur d'une opération : la session s'il y en a une (jamais pour la bascule), et l'IP. */
function actorOf(request: FastifyRequest): PinActor {
  return { userId: request.user?.id ?? null, ip: request.ip };
}

/**
 * Routes de la **bascule d'utilisateur par PIN** (M10-06, ADR-13). Sous `/auth`
 * comme le reste de l'authentification — Caddy y route (#215).
 *
 * Deux familles, deux régimes d'accès :
 *
 * - les routes **d'authentification** (sélecteur, bascule, renouvellement
 *   imposé) sont `rbacExempt` **par nécessité** : elles s'exécutent avant qu'un
 *   rôle existe. Elles portent donc toutes un rate-limit ;
 * - les routes **d'administration** du PIN d'autrui relèvent de `parametres`
 *   (ADR-12 : ce qui touche aux comptes reste dans `parametres`, l'admin seul y a
 *   accès) et n'ajoutent aucune ligne à la matrice §3.5.
 *
 * Aucune route ne restitue un PIN, ni ne permet de le lire : la seule opération
 * de lecture possible est une **vérification**.
 */
export const pinRoutes: FastifyPluginAsync = async (app) => {
  /**
   * Sélecteur de bascule (ADR-13 §4) — non authentifié, comme
   * `/api/settings/public` : il s'affiche avant toute session sur ce poste.
   * L'énumération des comptes porteurs d'un PIN est **assumée par l'ADR** ; en
   * échange, la charge utile est bornée à `id` + nom d'affichage.
   *
   * Rate-limit repris à l'identique de la route publique des options : large
   * devant l'usage réel (un affichage par relève de poste), étroit devant un
   * balayage.
   */
  app.get(
    "/auth/pin/users",
    { config: { rbacExempt: true, rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async () => {
      return { users: await app.pinService.listSelectorUsers() };
    },
  );

  /**
   * Bascule par PIN. Le rate-limit de route n'est qu'un garde-fou de charge : la
   * vraie défense est la temporisation **par utilisateur** d'ADR-13 §3, que la
   * borne par IP ne peut pas rendre (tout l'atelier partage une IP, et une borne
   * étroite ici transformerait plusieurs relèves légitimes en refus).
   */
  app.post(
    "/auth/pin/switch",
    {
      config: {
        rbacExempt: true,
        rateLimit: { max: app.config.RATE_LIMIT_MAX, timeWindow: app.config.RATE_LIMIT_WINDOW },
      },
    },
    async (request, reply) => {
      const body = pinSwitchBody.parse(request.body);
      const session = await app.pinService.switchByPin(body.userId, body.pin, actorOf(request));
      setSessionCookie(app, reply, session);
      return reply.send({ user: session.user, authMethod: session.authMethod });
    },
  );

  /**
   * Pose ou remplacement de son **propre** PIN — session exigée, et session
   * ouverte **par mot de passe** (ADR-13 §5 ; le contrôle est dans le service).
   * Hors RBAC comme `/auth/me` : la route ne touche aucune ressource métier,
   * seulement le secret de celui qui la demande.
   */
  app.post(
    "/auth/pin",
    { config: { rbacExempt: true }, preHandler: [app.authenticate] },
    async (request, reply) => {
      const user = request.user;
      const authMethod = request.authMethod;
      // `authenticate` a déjà répondu 401 dans ce cas : garde de typage, pas une
      // seconde règle d'accès.
      if (!user || !authMethod) {
        return reply
          .code(401)
          .send({ error: { code: "UNAUTHENTICATED", message: "Authentification requise" } });
      }

      const body = pinSetBody.parse(request.body);
      await app.pinService.setOwnPin(user.id, body.pin, authMethod, actorOf(request));
      return reply.send({ ok: true });
    },
  );

  /**
   * Renouvellement imposé (ADR-13 §5) : **seule** voie qui ouvre une session pour
   * un compte porteur du marqueur. L'identifiant présenté — PIN court accepté une
   * dernière fois, ou mot de passe — est ré-authentifié par le service.
   *
   * Rate-limit aligné sur `/auth/login` : la route accepte un mot de passe, elle
   * hérite donc du même garde-fou anti-force-brute.
   */
  app.post(
    "/auth/pin/renew",
    { config: { rbacExempt: true, rateLimit: { max: 5, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const body = pinRenewBody.parse(request.body);
      const credential: RenewalCredential =
        "pin" in body
          ? { kind: "PIN", userId: body.userId, pin: body.pin }
          : { kind: "PASSWORD", email: body.email, password: body.password };

      const session = await app.pinService.renew(credential, body.newPin, actorOf(request));
      setSessionCookie(app, reply, session);
      return reply.send({ user: session.user, authMethod: session.authMethod });
    },
  );

  /**
   * Réinitialisation par un admin (ADR-13 §5) : **effacer**, jamais lire. Le
   * compte quitte le sélecteur jusqu'à nouvelle pose et se connecte par mot de
   * passe entre-temps.
   */
  app.delete(
    "/auth/users/:id/pin",
    { config: app.rbac("parametres", "update") },
    async (request, reply) => {
      const params = pinTargetParams.parse(request.params);
      await app.pinService.adminClearPin(params.id, actorOf(request));
      return reply.send({ ok: true });
    },
  );

  /** Renouvellement forcé par un admin (ADR-13 §5) — sans connaître le PIN. */
  app.post(
    "/auth/users/:id/pin/renewal",
    { config: app.rbac("parametres", "update") },
    async (request, reply) => {
      const params = pinTargetParams.parse(request.params);
      await app.pinService.adminRequireRenewal(params.id, actorOf(request));
      return reply.send({ ok: true });
    },
  );

  /**
   * Levée immédiate d'un verrou par un admin (ADR-13 §3). Elle existe pour
   * raccourcir une attente, **jamais** comme unique issue : le verrou expire seul,
   * y compris un samedi de brassage avec un admin injoignable.
   */
  app.post(
    "/auth/users/:id/pin/unlock",
    { config: app.rbac("parametres", "update") },
    async (request, reply) => {
      const params = pinTargetParams.parse(request.params);
      await app.pinService.adminUnlock(params.id, actorOf(request));
      return reply.send({ ok: true });
    },
  );
};
