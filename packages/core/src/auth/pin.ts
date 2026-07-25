/**
 * Politique du **PIN de bascule** sur poste partagé (ADR-13) — décisions
 * **pures**, sans I/O ni horloge implicite : chaque fonction reçoit `now`.
 *
 * Ce fichier est le **seul endroit** où vivent les nombres d'ADR-13. Le service
 * d'API les importe, il n'en redéclare aucun : la DoD de M10-06 exige que chaque
 * seuil se trace jusqu'à l'ADR, et une valeur recopiée à deux endroits finit par
 * diverger sans que rien ne le signale.
 *
 * Ce qui **n'est pas** ici, et pourquoi : la comparaison au PIN précédent
 * (ADR-13 §2, règle 5) exige de vérifier un hash Argon2id — elle vit donc dans
 * le service. Cette limite est la frontière habituelle de `core` (ADR-03) : les
 * règles, pas les secrets.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Longueur (ADR-13 §2) — **exacte**, pas un plancher
// ─────────────────────────────────────────────────────────────────────────────

/** Longueur imposée à tous les rôles sauf `admin` (ADR-13 §2). */
export const PIN_LENGTH_STANDARD = 4;

/** Longueur imposée au rôle `admin` (ADR-13 §2, arbitrage du 2026-07-20). */
export const PIN_LENGTH_ADMIN = 6;

/** Clé du rôle qui impose la longueur haute (matrice §3.5). */
export const PIN_ADMIN_ROLE_KEY = "admin";

/**
 * Longueur exigée pour un jeu de rôles. Longueur **exacte** et non plancher :
 * elle permet à l'UI de valider dès le dernier chiffre saisi, ce qui est la
 * condition de la bascule « 2 clics » du brief (ADR-13 §2).
 */
export function requiredPinLength(roles: readonly string[]): number {
  return roles.includes(PIN_ADMIN_ROLE_KEY) ? PIN_LENGTH_ADMIN : PIN_LENGTH_STANDARD;
}

// ─────────────────────────────────────────────────────────────────────────────
// Forme et trivialité (ADR-13 §2) — **la mesure principale**
// ─────────────────────────────────────────────────────────────────────────────

/** Motif de refus de forme : longueur inexacte ou caractère non numérique. */
export type PinFormatRejection = "LENGTH" | "NOT_DIGITS";

/**
 * Motif de refus pour trivialité (ADR-13 §2, règles 1 à 4). La règle 5 (PIN
 * identique au précédent) est portée par le service : elle exige le hash.
 */
export type PinTrivialRejection = "REPEATED_DIGITS" | "SEQUENCE" | "REPEATED_PATTERN" | "YEAR";

/** Refus de forme, ou `null` si la forme est conforme. */
export function pinFormatRejection(pin: string, requiredLength: number): PinFormatRejection | null {
  if (!/^\d+$/.test(pin)) {
    return "NOT_DIGITS";
  }
  return pin.length === requiredLength ? null : "LENGTH";
}

/** Tous les chiffres identiques : `0000`, `111111` (règle 1). */
function isRepeatedDigits(pin: string): boolean {
  return /^(\d)\1*$/.test(pin);
}

/**
 * Suite consécutive croissante ou décroissante : `1234`, `4321`, `123456`
 * (règle 2). **Sans bouclage** : `9012` n'est pas une suite au sens de l'ADR,
 * qui parle de suite « croissante ou décroissante » — un enroulement de 9 à 0
 * n'est ni l'une ni l'autre, et l'inventer ici élargirait la règle au-delà de
 * ce qui a été décidé.
 */
function isSequence(pin: string): boolean {
  const step = Number(pin.charAt(1)) - Number(pin.charAt(0));
  if (step !== 1 && step !== -1) {
    return false;
  }
  for (let index = 1; index < pin.length; index++) {
    if (Number(pin.charAt(index)) - Number(pin.charAt(index - 1)) !== step) {
      return false;
    }
  }
  return true;
}

/**
 * Motif répété : `1212`, `123123` (règle 3). On essaie chaque longueur de bloc
 * qui divise le PIN — `1` est couvert par la règle 1, mais le tester ici rend la
 * fonction autonome plutôt que dépendante de l'ordre d'évaluation.
 */
function isRepeatedPattern(pin: string): boolean {
  for (let size = 1; size <= pin.length / 2; size++) {
    if (pin.length % size !== 0) {
      continue;
    }
    const block = pin.slice(0, size);
    if (pin === block.repeat(pin.length / size)) {
      return true;
    }
  }
  return false;
}

/**
 * Année plausible `1900`–`2099`, **PIN à 4 chiffres uniquement** (règle 4) :
 * c'est le motif que produit spontanément une date de naissance. L'ADR borne
 * explicitement cette règle à 4 chiffres — ne pas l'étendre de son propre chef.
 */
function isPlausibleYear(pin: string): boolean {
  if (pin.length !== PIN_LENGTH_STANDARD) {
    return false;
  }
  const value = Number(pin);
  return (value >= 1900 && value <= 1999) || (value >= 2000 && value <= 2099);
}

/**
 * Refus pour trivialité, ou `null` si le PIN passe les règles 1 à 4.
 *
 * ADR-13 §1 le dit sans détour : contre le modèle de menace réel (observation
 * par-dessus l'épaule), **cette règle pèse plus lourd que la longueur** — un PIN
 * admin `123456` est plus faible qu'un 4 chiffres tiré au hasard. Elle
 * s'applique donc **aux deux longueurs**, et côté serveur.
 */
export function pinTrivialRejection(pin: string): PinTrivialRejection | null {
  if (isRepeatedDigits(pin)) {
    return "REPEATED_DIGITS";
  }
  if (isSequence(pin)) {
    return "SEQUENCE";
  }
  if (isRepeatedPattern(pin)) {
    return "REPEATED_PATTERN";
  }
  if (isPlausibleYear(pin)) {
    return "YEAR";
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Échecs, verrouillage, déblocage (ADR-13 §3) — portée **par utilisateur**
// ─────────────────────────────────────────────────────────────────────────────

/** Nombre d'échecs déclenchant le premier verrou (ADR-13 §3). */
export const PIN_FAILURE_THRESHOLD = 5;

/** Fenêtre dans laquelle les échecs s'additionnent (ADR-13 §3). */
export const PIN_FAILURE_WINDOW_MS = 15 * 60_000;

/** Durée du premier verrou (ADR-13 §3), doublée à chaque échec suivant. */
export const PIN_LOCK_BASE_MS = 5 * 60_000;

/** Plafond du verrou (ADR-13 §3) : 5 → 10 → 20 → 30, puis stable. */
export const PIN_LOCK_MAX_MS = 30 * 60_000;

/** Durée sans tentative qui remet le compteur à zéro (ADR-13 §3). */
export const PIN_ATTEMPT_RESET_MS = 60 * 60_000;

/**
 * État de verrouillage d'un compte — reflet exact des trois colonnes créées par
 * M10-04. **Aucun paramètre de politique n'est en base** : la base constate,
 * ce fichier décide.
 */
export interface PinLockState {
  failedAttempts: number;
  firstFailedAt: Date | null;
  lockedUntil: Date | null;
}

/** État remis à zéro — posé par une saisie réussie ou une levée d'admin. */
export const CLEARED_PIN_LOCK_STATE: PinLockState = {
  failedAttempts: 0,
  firstFailedAt: null,
  lockedUntil: null,
};

/** Le compte est-il verrouillé à l'instant `now` ? */
export function isPinLocked(state: PinLockState, now: Date): boolean {
  return state.lockedUntil !== null && now.getTime() < state.lockedUntil.getTime();
}

/** Millisecondes restant au verrou (0 s'il n'y en a pas, ou s'il a expiré). */
export function pinLockRemainingMs(state: PinLockState, now: Date): number {
  if (state.lockedUntil === null) {
    return 0;
  }
  return Math.max(0, state.lockedUntil.getTime() - now.getTime());
}

/**
 * Un verrou existait-il et vient-il d'**expirer de lui-même** ? Sert à
 * journaliser la levée automatique exigée par ADR-13 §6 : faute d'ordonnanceur,
 * l'événement est constaté à la première tentative qui suit l'échéance.
 */
export function pinLockJustExpired(state: PinLockState, now: Date): boolean {
  return state.lockedUntil !== null && now.getTime() >= state.lockedUntil.getTime();
}

/**
 * La série d'échecs en cours se poursuit-elle, ou repart-elle de zéro ?
 *
 * Deux cas, et c'est la lecture des trois colonnes de M10-04 qui les distingue :
 *
 * - un verrou a déjà été posé → la série continue tant que son échéance a moins
 *   de {@link PIN_ATTEMPT_RESET_MS} (« 60 min sans tentative » remet à zéro) ;
 * - aucun verrou → la série continue dans la fenêtre glissante de
 *   {@link PIN_FAILURE_WINDOW_MS} ancrée sur le premier échec.
 */
function carriesOverFailures(state: PinLockState, now: Date): boolean {
  if (state.lockedUntil !== null) {
    return now.getTime() - state.lockedUntil.getTime() <= PIN_ATTEMPT_RESET_MS;
  }
  if (state.firstFailedAt !== null) {
    return now.getTime() - state.firstFailedAt.getTime() <= PIN_FAILURE_WINDOW_MS;
  }
  return false;
}

/** Résultat d'un échec : nouvel état, et « un verrou vient d'être posé ». */
export interface PinFailureOutcome {
  state: PinLockState;
  /** `true` si cet échec pose un verrou (à journaliser, ADR-13 §6). */
  locked: boolean;
}

/**
 * Applique un échec de saisie à l'état de verrouillage (ADR-13 §3).
 *
 * Le 5ᵉ échec verrouille 5 min ; chaque échec **supplémentaire** double la durée
 * jusqu'au plafond de 30 min. Les échecs commis **pendant** un verrou actif
 * n'arrivent jamais ici : le service refuse avant de vérifier quoi que ce soit.
 * C'est délibéré — les compter permettrait à un tiers de maintenir un compte
 * verrouillé indéfiniment, c'est-à-dire de rétablir par la fenêtre le déni de
 * service qu'ADR-13 §3 écarte en choisissant la portée « par utilisateur ».
 */
export function registerPinFailure(state: PinLockState, now: Date): PinFailureOutcome {
  const anchor = state.firstFailedAt ?? now;
  const carried = carriesOverFailures(state, now);
  const failedAttempts = carried ? state.failedAttempts + 1 : 1;
  const firstFailedAt = carried ? anchor : now;

  if (failedAttempts < PIN_FAILURE_THRESHOLD) {
    return { state: { failedAttempts, firstFailedAt, lockedUntil: null }, locked: false };
  }

  const doublings = failedAttempts - PIN_FAILURE_THRESHOLD;
  const duration = Math.min(PIN_LOCK_BASE_MS * 2 ** doublings, PIN_LOCK_MAX_MS);
  return {
    state: { failedAttempts, firstFailedAt, lockedUntil: new Date(now.getTime() + duration) },
    locked: true,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Session ouverte par PIN (ADR-13 §4)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Durée **absolue** d'une session ouverte par PIN (ADR-13 §4) : couvre une
 * journée de brassage entière et expire dans la nuit, de sorte que le lendemain
 * matin le poste exige une authentification forte. La session par mot de passe
 * reste à 7 jours, inchangée.
 */
export const PIN_SESSION_TTL_MS = 12 * 60 * 60_000;

/**
 * Inactivité au bout de laquelle une session PIN se referme (ADR-13 §4) —
 * « retour au sélecteur d'utilisateur ». Appliquée **côté serveur** : une
 * minuterie de navigateur seule se contourne, et surtout ne survit pas à un
 * onglet laissé ouvert sur un poste que personne ne surveille.
 */
export const PIN_SESSION_IDLE_MS = 10 * 60_000;

/**
 * Échéance d'une session PIN : la plus proche de l'inactivité et du plafond
 * absolu. Rejouée à chaque requête authentifiée — c'est ce glissement qui
 * matérialise le verrouillage par inactivité sans colonne supplémentaire.
 */
export function pinSessionExpiry(createdAt: Date, now: Date): Date {
  const absolute = createdAt.getTime() + PIN_SESSION_TTL_MS;
  return new Date(Math.min(now.getTime() + PIN_SESSION_IDLE_MS, absolute));
}

/** La session PIN a-t-elle atteint son plafond absolu de 12 h ? */
export function pinSessionExhausted(createdAt: Date, now: Date): boolean {
  return now.getTime() >= createdAt.getTime() + PIN_SESSION_TTL_MS;
}
