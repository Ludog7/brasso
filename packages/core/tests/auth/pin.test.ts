import { describe, expect, it } from "vitest";

import {
  CLEARED_PIN_LOCK_STATE,
  isPinLocked,
  PIN_ATTEMPT_RESET_MS,
  PIN_FAILURE_WINDOW_MS,
  PIN_SESSION_IDLE_MS,
  PIN_SESSION_TTL_MS,
  pinFormatRejection,
  pinLockJustExpired,
  pinLockRemainingMs,
  type PinLockState,
  pinSessionExhausted,
  pinSessionExpiry,
  pinTrivialRejection,
  registerPinFailure,
  requiredPinLength,
} from "../../src/auth/pin.js";

// ── 1. Longueur exigée (ADR-13 §2) ──────────────────────────────────────────

describe("requiredPinLength", () => {
  it("4 chiffres pour un rôle non-admin", () => {
    expect(requiredPinLength(["brasseur"])).toBe(4);
  });

  it("6 chiffres pour le rôle admin", () => {
    expect(requiredPinLength(["admin"])).toBe(6);
  });

  it("6 chiffres dès que admin figure parmi plusieurs rôles", () => {
    expect(requiredPinLength(["caisse", "admin"])).toBe(6);
  });

  it("4 chiffres par défaut (aucun rôle)", () => {
    expect(requiredPinLength([])).toBe(4);
  });
});

// ── 2. Forme (ADR-13 §2) ────────────────────────────────────────────────────

describe("pinFormatRejection", () => {
  it("NOT_DIGITS pour un caractère non numérique", () => {
    expect(pinFormatRejection("12a4", 4)).toBe("NOT_DIGITS");
  });

  it("LENGTH pour une longueur trop courte (3 pour 4 exigés)", () => {
    expect(pinFormatRejection("123", 4)).toBe("LENGTH");
  });

  it("LENGTH pour une longueur trop longue (5 pour 4 exigés)", () => {
    expect(pinFormatRejection("12345", 4)).toBe("LENGTH");
  });

  it("null pour un PIN à 4 chiffres conforme", () => {
    expect(pinFormatRejection("4703", 4)).toBeNull();
  });

  it("null pour un PIN à 6 chiffres conforme", () => {
    expect(pinFormatRejection("580174", 6)).toBeNull();
  });
});

// ── 3. Trivialité (ADR-13 §2, la mesure principale) ─────────────────────────

describe("pinTrivialRejection", () => {
  it.each(["0000", "111111"])("REPEATED_DIGITS pour %s", (pin) => {
    expect(pinTrivialRejection(pin)).toBe("REPEATED_DIGITS");
  });

  it.each(["1234", "4321", "123456", "654321"])("SEQUENCE pour %s", (pin) => {
    expect(pinTrivialRejection(pin)).toBe("SEQUENCE");
  });

  it.each(["1212", "123123"])("REPEATED_PATTERN pour %s", (pin) => {
    expect(pinTrivialRejection(pin)).toBe("REPEATED_PATTERN");
  });

  it.each(["1900", "1999", "2000", "2099"])("YEAR pour %s (4 chiffres)", (pin) => {
    expect(pinTrivialRejection(pin)).toBe("YEAR");
  });

  it.each(["1899", "2100"])("hors bornes : %s n'est pas YEAR (ni aucune autre règle)", (pin) => {
    expect(pinTrivialRejection(pin)).toBeNull();
  });

  it("9012 n'est pas une suite : pas d'enroulement 9→0 (choix documenté)", () => {
    expect(pinTrivialRejection("9012")).toBeNull();
  });

  it("un PIN à 6 chiffres contenant une année plausible n'est pas YEAR (règle bornée à 4)", () => {
    // "419001" contient "1900" en sous-chaîne mais fait 6 chiffres : la règle 4
    // d'ADR-13 §2 ne s'applique qu'au PIN à 4 chiffres.
    expect(pinTrivialRejection("419001")).toBeNull();
  });

  it("PIN sains → null", () => {
    expect(pinTrivialRejection("4703")).toBeNull();
    expect(pinTrivialRejection("580174")).toBeNull();
  });

  // Cas additionnel, hors plan — couverture de branche imposée par CLAUDE.md
  // (core à 100 %) : la recherche de motif répété saute les tailles de bloc qui
  // ne divisent pas la longueur du PIN. Les longueurs 4 et 6 ne l'exercent
  // jamais (tous leurs diviseurs testés divisent exactement), d'où une longueur
  // hors format pour atteindre cette branche défensive.
  it("motif répété : une taille de bloc qui ne divise pas la longueur est ignorée (branche défensive)", () => {
    expect(pinTrivialRejection("11211")).toBeNull();
  });
});

// ── 4. Verrouillage (ADR-13 §3) ─────────────────────────────────────────────

describe("registerPinFailure — seuil, doublement, plafond", () => {
  it("le 4e échec ne verrouille pas, le 5e verrouille 5 min, puis doublement jusqu'au plafond de 30 min", () => {
    const t0 = new Date("2026-01-01T00:00:00.000Z");
    let state: PinLockState = CLEARED_PIN_LOCK_STATE;
    let now = t0;

    for (let i = 1; i <= 4; i++) {
      const outcome = registerPinFailure(state, now);
      expect(outcome.locked, `échec ${i}`).toBe(false);
      state = outcome.state;
      now = new Date(now.getTime() + 60_000);
    }
    expect(state.failedAttempts).toBe(4);

    // 5e échec : verrou 5 min.
    const outcome5 = registerPinFailure(state, now);
    expect(outcome5.locked).toBe(true);
    expect(outcome5.state.lockedUntil?.getTime()).toBe(now.getTime() + 5 * 60_000);
    state = outcome5.state;

    // 6e échec (juste à l'échéance du verrou précédent) : double à 10 min.
    now = state.lockedUntil!;
    const outcome6 = registerPinFailure(state, now);
    expect(outcome6.locked).toBe(true);
    expect(outcome6.state.lockedUntil!.getTime() - now.getTime()).toBe(10 * 60_000);
    state = outcome6.state;

    // 7e échec : double à 20 min.
    now = state.lockedUntil!;
    const outcome7 = registerPinFailure(state, now);
    expect(outcome7.state.lockedUntil!.getTime() - now.getTime()).toBe(20 * 60_000);
    state = outcome7.state;

    // 8e échec : doublerait à 40 min, plafonné à 30 min.
    now = state.lockedUntil!;
    const outcome8 = registerPinFailure(state, now);
    expect(outcome8.state.lockedUntil!.getTime() - now.getTime()).toBe(30 * 60_000);
    state = outcome8.state;

    // 9e échec : reste au plafond de 30 min.
    now = state.lockedUntil!;
    const outcome9 = registerPinFailure(state, now);
    expect(outcome9.state.lockedUntil!.getTime() - now.getTime()).toBe(30 * 60_000);
  });
});

describe("registerPinFailure — fenêtre glissante de 15 min", () => {
  it("un échec au-delà de 15 min du premier fait repartir la série à 1", () => {
    const t0 = new Date("2026-01-01T00:00:00.000Z");
    const first = registerPinFailure(CLEARED_PIN_LOCK_STATE, t0);
    expect(first.state.failedAttempts).toBe(1);

    const beyondWindow = new Date(t0.getTime() + PIN_FAILURE_WINDOW_MS + 1);
    const outcome = registerPinFailure(first.state, beyondWindow);
    expect(outcome.state.failedAttempts).toBe(1);
    expect(outcome.state.firstFailedAt?.getTime()).toBe(beyondWindow.getTime());
  });

  it("un échec exactement à 15 min du premier continue la série (borne incluse)", () => {
    const t0 = new Date("2026-01-01T00:00:00.000Z");
    const first = registerPinFailure(CLEARED_PIN_LOCK_STATE, t0);

    const atWindow = new Date(t0.getTime() + PIN_FAILURE_WINDOW_MS);
    const outcome = registerPinFailure(first.state, atWindow);
    expect(outcome.state.failedAttempts).toBe(2);
    expect(outcome.state.firstFailedAt?.getTime()).toBe(t0.getTime());
  });
});

describe("registerPinFailure — remise à zéro 60 min après l'échéance du verrou", () => {
  function lockedAfterFiveFailures(): { state: PinLockState; lockedUntil: Date } {
    const t0 = new Date("2026-01-01T00:00:00.000Z");
    let state: PinLockState = CLEARED_PIN_LOCK_STATE;
    let now = t0;
    for (let i = 1; i <= 4; i++) {
      state = registerPinFailure(state, now).state;
      now = new Date(now.getTime() + 60_000);
    }
    const outcome5 = registerPinFailure(state, now);
    return { state: outcome5.state, lockedUntil: outcome5.state.lockedUntil! };
  }

  it("au-delà de 60 min après l'échéance : la série repart à 1", () => {
    const { state, lockedUntil } = lockedAfterFiveFailures();
    const wayLater = new Date(lockedUntil.getTime() + PIN_ATTEMPT_RESET_MS + 1);
    const outcome = registerPinFailure(state, wayLater);
    expect(outcome.state.failedAttempts).toBe(1);
    expect(outcome.locked).toBe(false);
  });

  it("en deçà (borne incluse) : la série continue et le verrou double", () => {
    const { state, lockedUntil } = lockedAfterFiveFailures();
    const withinBoundary = new Date(lockedUntil.getTime() + PIN_ATTEMPT_RESET_MS);
    const outcome = registerPinFailure(state, withinBoundary);
    expect(outcome.state.failedAttempts).toBe(6);
    expect(outcome.locked).toBe(true);
    expect(outcome.state.lockedUntil!.getTime() - withinBoundary.getTime()).toBe(10 * 60_000);
  });
});

describe("isPinLocked / pinLockRemainingMs / pinLockJustExpired — échéance exacte", () => {
  const lockedUntil = new Date("2026-01-01T00:05:00.000Z");
  const state: PinLockState = { failedAttempts: 5, firstFailedAt: null, lockedUntil };
  const justBefore = new Date(lockedUntil.getTime() - 1);
  const exact = new Date(lockedUntil.getTime());
  const justAfter = new Date(lockedUntil.getTime() + 1);

  it("isPinLocked : vrai juste avant, faux à l'échéance exacte et après", () => {
    expect(isPinLocked(state, justBefore)).toBe(true);
    expect(isPinLocked(state, exact)).toBe(false);
    expect(isPinLocked(state, justAfter)).toBe(false);
  });

  it("pinLockRemainingMs : positif juste avant, nul à l'échéance et après", () => {
    expect(pinLockRemainingMs(state, justBefore)).toBe(1);
    expect(pinLockRemainingMs(state, exact)).toBe(0);
    expect(pinLockRemainingMs(state, justAfter)).toBe(0);
  });

  it("pinLockJustExpired : faux juste avant, vrai à l'échéance exacte et après", () => {
    expect(pinLockJustExpired(state, justBefore)).toBe(false);
    expect(pinLockJustExpired(state, exact)).toBe(true);
    expect(pinLockJustExpired(state, justAfter)).toBe(true);
  });
});

describe("CLEARED_PIN_LOCK_STATE — inerte", () => {
  it("jamais verrouillé, aucun reliquat", () => {
    const now = new Date();
    expect(isPinLocked(CLEARED_PIN_LOCK_STATE, now)).toBe(false);
    expect(pinLockRemainingMs(CLEARED_PIN_LOCK_STATE, now)).toBe(0);
    expect(pinLockJustExpired(CLEARED_PIN_LOCK_STATE, now)).toBe(false);
  });
});

// ── 5. Session ouverte par PIN (ADR-13 §4) ──────────────────────────────────

describe("pinSessionExpiry", () => {
  const createdAt = new Date("2026-01-01T00:00:00.000Z");

  it("now + 10 min tant qu'on est loin du plafond absolu", () => {
    const now = new Date(createdAt.getTime() + 60 * 60_000); // +1 h
    expect(pinSessionExpiry(createdAt, now).getTime()).toBe(now.getTime() + PIN_SESSION_IDLE_MS);
  });

  it("capé à createdAt + 12 h à l'approche du plafond", () => {
    const now = new Date(createdAt.getTime() + 11 * 60 * 60_000 + 55 * 60_000); // +11h55
    expect(pinSessionExpiry(createdAt, now).getTime()).toBe(
      createdAt.getTime() + PIN_SESSION_TTL_MS,
    );
  });
});

describe("pinSessionExhausted", () => {
  const createdAt = new Date("2026-01-01T00:00:00.000Z");

  it("faux à 11 h 59 depuis la création", () => {
    const at1159 = new Date(createdAt.getTime() + 11 * 60 * 60_000 + 59 * 60_000);
    expect(pinSessionExhausted(createdAt, at1159)).toBe(false);
  });

  it("vrai à 12 h 00 pile depuis la création", () => {
    const at1200 = new Date(createdAt.getTime() + PIN_SESSION_TTL_MS);
    expect(pinSessionExhausted(createdAt, at1200)).toBe(true);
  });
});
