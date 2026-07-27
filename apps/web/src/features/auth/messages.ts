/**
 * Messages de la bascule par PIN (M10-09 §D) — **non divulgants par
 * construction**.
 *
 * La règle qui gouverne ce fichier : un échec de saisie dit toujours la **même**
 * chose. Ni « ce compte n'existe pas », ni « ce compte n'a pas de code », ni
 * « il vous reste deux essais ». Le serveur égalise déjà son temps de réponse et
 * rend un message constant (`InvalidPinError`) ; l'écran ne doit pas défaire ce
 * travail en affichant, lui, un compteur — c'est explicitement interdit par la
 * DoD, et ce serait le canal le plus facile à lire pour qui essaie des codes.
 *
 * L'exception est le **verrouillage**, et elle est voulue par ADR-13 : l'écran
 * annonce le temps restant. « Contactez un administrateur » serait faux — le
 * verrou expire seul — et laisserait quelqu'un attendre un secours inutile un
 * samedi de brassage.
 */

import type { PinTrivialRejection } from "@brasso/core";

import { ApiError } from "@/lib/api";

/** Message unique de tout refus de saisie. Constant, sans exception. */
export const INVALID_PIN_MESSAGE = "Code invalide.";

/** Refus d'un code trop facile à deviner (ADR-13 §2), motif par motif. */
const TRIVIAL_REASONS: Record<PinTrivialRejection | "UNCHANGED", string> = {
  REPEATED_DIGITS: "tous les chiffres sont identiques",
  SEQUENCE: "les chiffres se suivent",
  REPEATED_PATTERN: "le code répète un motif",
  YEAR: "le code ressemble à une année",
  UNCHANGED: "le code est identique au précédent",
};

/** Libellé complet d'un refus pour trivialité — sert au contrôle client et serveur. */
export function trivialPinMessage(rejection: PinTrivialRejection | "UNCHANGED"): string {
  return `Code trop facile à deviner : ${TRIVIAL_REASONS[rejection]}. Choisissez-en un autre.`;
}

/** Lecture défensive d'un champ de `details` — la charge d'erreur est `unknown`. */
function detailNumber(error: ApiError, key: string): number | null {
  const details = error.details;
  if (typeof details !== "object" || details === null) {
    return null;
  }
  const value = (details as Record<string, unknown>)[key];
  return typeof value === "number" ? value : null;
}

function detailRejection(error: ApiError): PinTrivialRejection | "UNCHANGED" | null {
  const details = error.details;
  if (typeof details !== "object" || details === null) {
    return null;
  }
  const value = (details as Record<string, unknown>).rejection;
  return typeof value === "string" && value in TRIVIAL_REASONS
    ? (value as PinTrivialRejection | "UNCHANGED")
    : null;
}

/**
 * Attente restante d'un verrou, en clair. Arrondie à la minute **supérieure** :
 * annoncer « 1 minute » pour 90 secondes ferait revenir l'utilisateur trop tôt
 * et lui donnerait l'impression que le verrou ne s'ouvre jamais.
 */
export function lockedMessage(retryAfterSeconds: number | null): string {
  if (retryAfterSeconds === null || retryAfterSeconds <= 0) {
    return "Trop de tentatives : code temporairement verrouillé. Il se débloque tout seul.";
  }
  if (retryAfterSeconds < 60) {
    return "Trop de tentatives : réessayez dans moins d'une minute.";
  }
  const minutes = Math.ceil(retryAfterSeconds / 60);
  return `Trop de tentatives : réessayez dans ${minutes} minute${minutes > 1 ? "s" : ""}.`;
}

/**
 * Message d'un refus de bascule. `PIN_RENEWAL_REQUIRED` n'en produit aucun :
 * ce n'est pas un échec mais un passage obligé, traité par l'écran de
 * renouvellement (ADR-13 §5).
 */
export function switchErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 0) {
      return "Serveur injoignable : la bascule exige une connexion.";
    }
    if (error.code === "PIN_LOCKED") {
      return lockedMessage(detailNumber(error, "retryAfterSeconds"));
    }
    if (error.code === "INVALID_PIN" || error.status === 401) {
      return INVALID_PIN_MESSAGE;
    }
  }
  return "Bascule impossible. Réessayez.";
}

/** Message d'un refus du **nouveau** code, à la pose (renouvellement imposé). */
export function newPinErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 0) {
      return "Serveur injoignable : le nouveau code n'a pas pu être enregistré.";
    }
    if (error.code === "PIN_TRIVIAL") {
      const rejection = detailRejection(error);
      return rejection === null
        ? "Code trop facile à deviner. Choisissez-en un autre."
        : trivialPinMessage(rejection);
    }
    if (error.code === "PIN_FORMAT") {
      const length = detailNumber(error, "requiredLength");
      return length === null
        ? "Code refusé : forme attendue non respectée."
        : `Le code doit comporter exactement ${length} chiffres.`;
    }
    // Le code présenté pour se ré-authentifier était faux : même message
    // constant que partout ailleurs.
    if (error.code === "INVALID_PIN" || error.status === 401) {
      return INVALID_PIN_MESSAGE;
    }
    if (error.code === "PIN_LOCKED") {
      return lockedMessage(detailNumber(error, "retryAfterSeconds"));
    }
  }
  return "Enregistrement du code impossible. Réessayez.";
}
