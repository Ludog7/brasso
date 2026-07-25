import { createHash, randomBytes } from "node:crypto";

import { PIN_SESSION_TTL_MS, pinSessionExhausted, pinSessionExpiry } from "@brasso/core";

import { equalizeTiming, hashSecret, verifySecret } from "./argon2.js";
import { PinRenewalRequiredError } from "./pin.errors.js";
import type { AuthMethod, AuthRepository, AuthUserRecord } from "./repository.js";

/**
 * Durée de vie d'une session ouverte par **mot de passe** (rotation : un nouveau
 * token à chaque login). Inchangée par ADR-13 §4, qui la cite explicitement
 * comme référence : 7 jours ici, 12 h pour une session ouverte par PIN.
 */
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Vue publique d'un utilisateur (jamais un hash). */
export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  /** Clés de rôles RBAC (matrice §3.5) ; union des droits côté autorisation. */
  roles: string[];
}

export interface LoginResult {
  user: AuthUser;
  token: string;
  /**
   * Échéance **persistée**. Pour une session PIN, c'est l'échéance d'inactivité
   * (10 min) qui glisse à chaque requête — pas la durée de vie de la session.
   */
  expiresAt: Date;
  /**
   * Échéance à poser sur le **cookie** : la borne absolue de la session (12 h par
   * PIN, 7 jours par mot de passe).
   *
   * Distincte de `expiresAt` pour une raison concrète : un cookie qui expirerait
   * à l'échéance d'inactivité disparaîtrait du navigateur au bout de 10 minutes
   * d'horloge, y compris pendant que l'utilisateur travaille — le glissement
   * côté serveur ne serait jamais visible.
   */
  cookieExpiresAt: Date;
  /** Méthode ayant ouvert la session (ADR-13 §6) — reportée à l'audit. */
  authMethod: AuthMethod;
}

/** Contexte d'une requête authentifiée : qui, et par quel moyen. */
export interface SessionContext {
  user: AuthUser;
  authMethod: AuthMethod;
}

/**
 * Erreur volontairement indifférenciée : ne révèle pas login vs mot de passe.
 *
 * Porte `statusCode`/`code` comme les autres erreurs métier — le gestionnaire
 * global sait donc la traduire seul, où qu'elle soit levée. Elle n'en avait pas
 * tant que `POST /auth/login` était la seule voie à la produire, et son
 * `try/catch` local faisait le travail ; le renouvellement de PIN par mot de
 * passe (M10-06) est devenu la seconde voie, et une saisie fautive tout à fait
 * banale y répondait **500** en salissant les journaux d'une « erreur non
 * gérée ». La faire se décrire elle-même vaut mieux que d'ajouter un second
 * `catch` — le troisième appelant aurait reproduit le défaut.
 */
export class InvalidCredentialsError extends Error {
  readonly statusCode = 401;
  readonly code = "INVALID_CREDENTIALS";
  constructor() {
    super("Identifiants invalides");
    this.name = "InvalidCredentialsError";
  }
}

export function toPublicUser(user: AuthUserRecord): AuthUser {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    roles: user.roles,
  };
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export class AuthService {
  constructor(private readonly repo: AuthRepository) {}

  hashPassword(password: string): Promise<string> {
    return hashSecret(password);
  }

  async login(email: string, password: string): Promise<LoginResult> {
    const user = await this.repo.findUserByEmail(email.trim().toLowerCase());

    if (!user || !user.isActive) {
      // Anti-énumération : on vérifie tout de même un hash pour un temps constant.
      await equalizeTiming(password);
      throw new InvalidCredentialsError();
    }

    const ok = await verifySecret(user.passwordHash, password);
    if (!ok) {
      throw new InvalidCredentialsError();
    }

    // ADR-13 §5 : le déclencheur du renouvellement est **toute** ouverture de
    // session, connexion par mot de passe comprise — pas seulement la bascule.
    // L'authentification a réussi ; la session, elle, n'est pas délivrée.
    if (user.pinRenewalRequired) {
      throw new PinRenewalRequiredError();
    }

    return this.issueSession(user, "PASSWORD");
  }

  /**
   * Crée une session et rend le token brut (jamais persisté tel quel).
   *
   * Une session PIN naît avec l'échéance d'inactivité (10 min) sous plafond de
   * 12 h, une session mot de passe avec ses 7 jours (ADR-13 §4).
   */
  async issueSession(user: AuthUserRecord, authMethod: AuthMethod): Promise<LoginResult> {
    const token = randomBytes(32).toString("base64url");
    const createdAt = new Date();
    const passwordExpiresAt = new Date(createdAt.getTime() + SESSION_TTL_MS);
    const isPin = authMethod === "PIN";
    const expiresAt = isPin ? pinSessionExpiry(createdAt, createdAt) : passwordExpiresAt;
    const cookieExpiresAt = isPin
      ? new Date(createdAt.getTime() + PIN_SESSION_TTL_MS)
      : passwordExpiresAt;

    await this.repo.createSession({
      tokenHash: hashToken(token),
      userId: user.id,
      expiresAt,
      authMethod,
      createdAt,
    });

    return { user: toPublicUser(user), token, expiresAt, cookieExpiresAt, authMethod };
  }

  /**
   * Résout la session portée par un token : l'utilisateur **et** la méthode qui
   * l'a authentifié (ADR-13 §6 — une action tracée doit dire avec quel niveau de
   * preuve son auteur a été authentifié).
   *
   * Pour une session PIN, c'est ici que se joue le **verrouillage par
   * inactivité** (ADR-13 §4) : `expiresAt` porte l'échéance d'inactivité et
   * glisse à chaque requête, sous le plafond absolu de 12 h calculé depuis
   * `createdAt`. Aucune colonne supplémentaire, et la règle est appliquée par le
   * serveur — une minuterie de navigateur ne survivrait pas à un onglet laissé
   * ouvert sur un poste que plus personne ne surveille.
   */
  async resolveSession(token: string): Promise<SessionContext | null> {
    const session = await this.repo.findSessionByTokenHash(hashToken(token));
    if (!session) {
      return null;
    }

    const now = new Date();
    const idleExpired = session.expiresAt.getTime() <= now.getTime();
    const exhausted = session.authMethod === "PIN" && pinSessionExhausted(session.createdAt, now);

    if (idleExpired || exhausted) {
      await this.repo.deleteSession(session.tokenHash);
      return null;
    }

    const user = await this.repo.findUserById(session.userId);
    if (!user || !user.isActive) {
      return null;
    }

    if (session.authMethod === "PIN") {
      const next = pinSessionExpiry(session.createdAt, now);
      if (next.getTime() > session.expiresAt.getTime()) {
        await this.repo.touchSession(session.tokenHash, next);
      }
    }

    return { user: toPublicUser(user), authMethod: session.authMethod };
  }

  async logout(token: string): Promise<void> {
    await this.repo.deleteSession(hashToken(token));
  }
}
