import type { PinFormatRejection, PinTrivialRejection } from "@brasso/core";

/**
 * Erreurs de la bascule par PIN (ADR-13). Fichier feuille : `service.ts` et
 * `pin.service.ts` l'importent tous les deux sans se croiser.
 *
 * Chaque classe porte `statusCode` + `code`, contrat du gestionnaire d'erreurs
 * global (`plugins/errorHandler.ts`). **Aucun message ne contient de PIN**, ni
 * un extrait, ni sa longueur réelle.
 */

/**
 * Saisie de PIN refusée — **message constant** (spec E). Elle ne distingue pas
 * le compte inconnu du mauvais PIN, ni du compte sans PIN, et ne dit pas combien
 * d'essais restent. Le temps de réponse est égalisé par `equalizeTiming`.
 */
export class InvalidPinError extends Error {
  readonly statusCode = 401;
  readonly code = "INVALID_PIN";
  constructor() {
    super("Code invalide");
    this.name = "InvalidPinError";
  }
}

/**
 * Compte temporairement verrouillé (ADR-13 §3). Le **temps restant** est
 * communiqué : ADR-13 l'exige pour l'UI, qui doit dire « réessayez dans n
 * minutes » plutôt que « contactez un administrateur » — qui serait faux,
 * puisque le verrou expire seul.
 */
export class PinLockedError extends Error {
  readonly statusCode = 429;
  readonly code = "PIN_LOCKED";
  readonly details: { retryAfterSeconds: number };
  constructor(remainingMs: number) {
    super("Trop de tentatives : code temporairement verrouillé");
    this.name = "PinLockedError";
    this.details = { retryAfterSeconds: Math.ceil(remainingMs / 1000) };
  }
}

/**
 * Authentification **réussie**, session **non délivrée** : le compte doit poser
 * un PIN à 6 chiffres avant tout accès (ADR-13 §5).
 *
 * Le 409 est délibéré. ADR-13 exige que « le chemin qui saute l'écran de
 * renouvellement n'existe pas côté serveur » : renvoyer un 200 d'une autre forme
 * laisserait un client existant croire à une session ouverte et lire un
 * utilisateur `undefined`. Un code d'erreur explicite ne se confond avec rien.
 */
export class PinRenewalRequiredError extends Error {
  readonly statusCode = 409;
  readonly code = "PIN_RENEWAL_REQUIRED";
  constructor() {
    super("Renouvellement du code exigé avant l'ouverture de session");
    this.name = "PinRenewalRequiredError";
  }
}

/** Renouvellement demandé alors qu'aucun n'est dû — vérifié après authentification. */
export class PinRenewalNotRequiredError extends Error {
  readonly statusCode = 409;
  readonly code = "PIN_RENEWAL_NOT_REQUIRED";
  constructor() {
    super("Aucun renouvellement de code n'est requis pour ce compte");
    this.name = "PinRenewalNotRequiredError";
  }
}

/** Forme refusée : longueur inexacte (4, ou 6 pour `admin`) ou non numérique. */
export class PinFormatError extends Error {
  readonly statusCode = 400;
  readonly code = "PIN_FORMAT";
  readonly details: { rejection: PinFormatRejection; requiredLength: number };
  constructor(rejection: PinFormatRejection, requiredLength: number) {
    super("Code refusé : forme attendue non respectée");
    this.name = "PinFormatError";
    this.details = { rejection, requiredLength };
  }
}

/**
 * PIN trivial refusé (ADR-13 §2). Le **motif** est renvoyé : sans lui, l'écran
 * ne peut pas expliquer le refus et l'utilisateur essaie au hasard. Il porte sur
 * une valeur **refusée**, qui n'est jamais devenue un secret.
 */
export class PinTrivialError extends Error {
  readonly statusCode = 400;
  readonly code = "PIN_TRIVIAL";
  readonly details: { rejection: PinTrivialRejection | "UNCHANGED" };
  constructor(rejection: PinTrivialRejection | "UNCHANGED") {
    super("Code refusé : trop facile à deviner");
    this.name = "PinTrivialError";
    this.details = { rejection };
  }
}

/**
 * Pose de PIN depuis une session ouverte **par PIN** (ADR-13 §5) : refusée,
 * sinon la preuve faible se régénère elle-même indéfiniment.
 */
export class PinRequiresPasswordSessionError extends Error {
  readonly statusCode = 403;
  readonly code = "PIN_REQUIRES_PASSWORD_SESSION";
  constructor() {
    super("La pose d'un code exige une session ouverte par mot de passe");
    this.name = "PinRequiresPasswordSessionError";
  }
}

/**
 * Renouvellement forcé sur un compte **sans PIN** : refusé. ADR-13 §5 donne à
 * l'admin le pouvoir d'effacer un PIN ou d'en forcer le renouvellement — pas
 * celui d'imposer la pose d'un PIN à quelqu'un qui n'en veut pas.
 */
export class PinAbsentError extends Error {
  readonly statusCode = 409;
  readonly code = "PIN_ABSENT";
  constructor() {
    super("Ce compte n'a pas de code de bascule");
    this.name = "PinAbsentError";
  }
}

/** Compte visé par une action d'administration du PIN introuvable. */
export class PinUserNotFoundError extends Error {
  readonly statusCode = 404;
  readonly code = "PIN_USER_NOT_FOUND";
  constructor() {
    super("Compte introuvable");
    this.name = "PinUserNotFoundError";
  }
}
