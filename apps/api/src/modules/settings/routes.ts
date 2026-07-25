import { LOGO_MAX_BYTES } from "@brasso/core";
import { prisma } from "@brasso/db";
import multipart from "@fastify/multipart";
import type { FastifyPluginAsync, FastifyRequest } from "fastify";

import type { AuditRepository } from "../audit/repository.js";
import { PrismaAuditRepository } from "../audit/repository.js";
import { AuditService } from "../audit/service.js";
import type { MediaStore } from "./media.js";
import { DiskMediaStore } from "./media.js";
import type { SettingsRepository } from "./repository.js";
import { PrismaSettingsRepository } from "./repository.js";
import { settingsUpdateBody } from "./schema.js";
import {
  type Actor,
  LogoFileRequiredError,
  LogoTooLargeError,
  type MediaIdFactory,
  type ServiceEnvResolver,
  SettingsService,
} from "./service.js";

export interface SettingsRoutesOptions {
  /** Repository options injecté (tests) ; sinon adossé à Prisma. */
  repository?: SettingsRepository;
  /** Repository d'audit partagé (tests) ; sinon adossé à Prisma. */
  auditRepository?: AuditRepository;
  /** Résolveur d'environnement injecté (tests) ; sinon lecture de `process.env`. */
  envResolver?: ServiceEnvResolver;
  /** Stockage des médias injecté (tests) ; sinon sur disque, sous `MEDIA_DIR`. */
  mediaStore?: MediaStore;
  /** Fabrique d'identifiant de média injectée (tests) ; sinon aléatoire. */
  mediaIdFactory?: MediaIdFactory;
}

/** Extrait l'acteur (session + IP) d'une requête pour la traçabilité d'audit. */
function actorOf(request: FastifyRequest): Actor {
  return { userId: request.user?.id ?? null, ip: request.ip };
}

/** Dépassement de la limite de taille du parseur multipart (`@fastify/multipart`). */
function isFileTooLarge(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "FST_REQ_FILE_TOO_LARGE"
  );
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
  // Le répertoire est créé au **démarrage du serveur** (`server.ts`), pas ici :
  // construire l'app ne doit rien écrire sur le disque, sans quoi chaque test
  // qui appelle `buildApp` créerait un répertoire.
  const media = opts.mediaStore ?? new DiskMediaStore(app.config.MEDIA_DIR);

  const service = new SettingsService(
    repository,
    new AuditService(auditRepository),
    media,
    opts.envResolver,
    opts.mediaIdFactory,
  );

  /**
   * Parsing multipart **scopé à ce module** : enregistré dans le plugin plutôt
   * que sur l'application, il n'altère pas la lecture du corps des autres routes.
   *
   * La taille maximale est passée en **limite du parseur** (§A) : busboy
   * interrompt la réception au dépassement, si bien qu'un envoi de 500 Mio est
   * coupé *pendant* le transfert — jamais lu en entier, jamais écrit. Un contrôle
   * après lecture aurait déjà payé le prix qu'il prétend éviter.
   *
   * `throwFileSizeLimit` fait lever `toBuffer()` avec un `statusCode` **413** que
   * le gestionnaire d'erreurs relaie tel quel : le corps n'est pas invalide, il
   * est trop gros.
   */
  await app.register(multipart, {
    limits: { fileSize: LOGO_MAX_BYTES, files: 1, fields: 0 },
    throwFileSizeLimit: true,
  });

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

  /**
   * Dépôt du fichier de logo (M10-13) — sous `(options, update)`, donc `admin`
   * seul : c'est la matrice qui décide, pas l'interface. L'acte est audité.
   */
  app.post("/settings/logo", { config: app.rbac("options", "update") }, async (request) => {
    const part = await request.file();
    if (part === undefined) {
      throw new LogoFileRequiredError();
    }
    // `toBuffer()` lève si la limite du parseur a été franchie — avant que le
    // moindre octet n'atteigne le volume. On traduit l'erreur brute de la
    // librairie dans le vocabulaire de l'API plutôt que de la relayer telle
    // quelle : c'est ce message que l'écran d'options montrera à l'admin.
    let bytes: Buffer;
    try {
      bytes = await part.toBuffer();
    } catch (error) {
      if (isFileTooLarge(error)) {
        throw new LogoTooLargeError(LOGO_MAX_BYTES);
      }
      throw error;
    }

    return service.replaceLogo({ bytes, fileName: part.filename ?? null }, actorOf(request));
  });

  /**
   * Service du média — **public**, car l'écran de connexion affiche le logo
   * (ADR-12 §2), donc avant qu'un rôle existe.
   *
   * L'URL ne porte **aucun paramètre** : le nom du fichier vient de la base. Il
   * n'y a donc pas de chemin à assainir, et la traversée de répertoire est
   * impossible par construction plutôt que par filtrage (§G).
   *
   * Deux en-têtes portent la seconde ligne de défense contre le SVG exécutable
   * (§C) : `sandbox` place le document dans une origine opaque sans script, et
   * `nosniff` interdit au navigateur de redéclarer le type. Ils sont posés dans
   * le handler pour l'emporter sur la politique globale de helmet, et un test
   * les asservit — un en-tête de sécurité qu'on croit posé sans le vérifier ne
   * protège rien.
   */
  app.get(
    "/settings/logo",
    { config: { rbacExempt: true, rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const media = await service.readLogo();

      // L'identifiant du média est opaque et change à chaque dépôt : il fait un
      // ETag exact. Avec `no-cache`, le navigateur revalide et reçoit un 304
      // tant que le logo n'a pas bougé — fraîcheur immédiate, coût quasi nul.
      const etag = `"${media.logoPath}"`;
      if (request.headers["if-none-match"] === etag) {
        return reply.code(304).send();
      }

      return reply
        .header("content-type", media.mimeType)
        .header("content-length", media.bytes.byteLength)
        .header("etag", etag)
        .header("cache-control", "no-cache")
        .header("x-content-type-options", "nosniff")
        .header("content-security-policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'")
        .send(Buffer.from(media.bytes));
    },
  );
};
