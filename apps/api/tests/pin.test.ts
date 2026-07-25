import { createHash } from "node:crypto";

import type { FastifyInstance } from "fastify";
import { describe, expect, it } from "vitest";

import { buildApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import type {
  AuditEntryRecord,
  AuditInsert,
  AuditListFilters,
  AuditListResult,
  AuditRepository,
} from "../src/modules/audit/repository.js";
import { hashSecret } from "../src/modules/auth/argon2.js";
import type {
  AuthMethod,
  AuthRepository,
  AuthUserRecord,
  PinLockStateUpdate,
  PinSelectorUser,
  SessionRecord,
} from "../src/modules/auth/repository.js";
import type { RecipeRepository } from "../src/modules/recipes/repository.js";
import { SESSION_COOKIE } from "../src/plugins/auth.js";

const config: AppConfig = {
  NODE_ENV: "test",
  API_PORT: 3000,
  DATABASE_URL: "postgresql://user:pass@localhost:5432/test",
  SESSION_SECRET: "session-secret-at-least-16-chars",
  RATE_LIMIT_MAX: 100,
  RATE_LIMIT_WINDOW: "1 minute",
  MEDIA_DIR: "./var/test-media",
};

const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

const PASSWORD = "correct-horse-battery-staple";

/** Utilisateur complet (tous les champs de M10-04/ADR-13) avec des défauts sûrs. */
function makeUser(overrides: Partial<AuthUserRecord> & { id: string }): AuthUserRecord {
  return {
    email: `${overrides.id}@brasso.test`,
    displayName: overrides.id,
    passwordHash: "unused",
    isActive: true,
    roles: [],
    pinHash: null,
    pinRenewalRequired: false,
    pinFailedAttempts: 0,
    pinFirstFailedAt: null,
    pinLockedUntil: null,
    ...overrides,
  };
}

// ── Repository d'auth en mémoire ────────────────────────────────────────────
// Implémente **toutes** les méthodes de `AuthRepository` (apps/api/tests n'est
// pas typechecké : un oubli ne se verrait qu'à l'exécution).
class InMemoryAuthRepository implements AuthRepository {
  private byEmail = new Map<string, AuthUserRecord>();
  private byId = new Map<string, AuthUserRecord>();
  private sessions = new Map<string, SessionRecord>();

  addUser(user: AuthUserRecord): void {
    this.byEmail.set(user.email, user);
    this.byId.set(user.id, user);
  }

  /** Accès direct réservé aux assertions de test — jamais utilisé par le service. */
  getUser(id: string): AuthUserRecord | undefined {
    return this.byId.get(id);
  }

  getSession(token: string): SessionRecord | undefined {
    return this.sessions.get(sha256(token));
  }

  addSession(session: SessionRecord): void {
    this.sessions.set(session.tokenHash, session);
  }

  findUserByEmail(email: string): Promise<AuthUserRecord | null> {
    return Promise.resolve(this.byEmail.get(email) ?? null);
  }
  findUserById(id: string): Promise<AuthUserRecord | null> {
    return Promise.resolve(this.byId.get(id) ?? null);
  }
  createSession(session: SessionRecord): Promise<void> {
    this.sessions.set(session.tokenHash, session);
    return Promise.resolve();
  }
  findSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null> {
    return Promise.resolve(this.sessions.get(tokenHash) ?? null);
  }
  deleteSession(tokenHash: string): Promise<void> {
    this.sessions.delete(tokenHash);
    return Promise.resolve();
  }
  touchSession(tokenHash: string, expiresAt: Date): Promise<void> {
    const session = this.sessions.get(tokenHash);
    if (session) {
      this.sessions.set(tokenHash, { ...session, expiresAt });
    }
    return Promise.resolve();
  }
  listPinSelectorUsers(): Promise<PinSelectorUser[]> {
    const users = [...this.byId.values()]
      .filter((u) => u.isActive && u.pinHash !== null)
      .map((u) => ({ id: u.id, displayName: u.displayName }));
    return Promise.resolve(users);
  }
  private patchUser(userId: string, patch: Partial<AuthUserRecord>): void {
    const user = this.byId.get(userId);
    if (!user) return;
    const next = { ...user, ...patch };
    this.byId.set(userId, next);
    this.byEmail.set(user.email, next);
  }
  setPin(userId: string, pinHash: string, _updatedAt: Date): Promise<void> {
    this.patchUser(userId, {
      pinHash,
      pinRenewalRequired: false,
      pinFailedAttempts: 0,
      pinFirstFailedAt: null,
      pinLockedUntil: null,
    });
    return Promise.resolve();
  }
  clearPin(userId: string): Promise<void> {
    this.patchUser(userId, {
      pinHash: null,
      pinRenewalRequired: false,
      pinFailedAttempts: 0,
      pinFirstFailedAt: null,
      pinLockedUntil: null,
    });
    return Promise.resolve();
  }
  setPinRenewalRequired(userId: string, required: boolean): Promise<void> {
    this.patchUser(userId, { pinRenewalRequired: required });
    return Promise.resolve();
  }
  updatePinLockState(userId: string, state: PinLockStateUpdate): Promise<void> {
    this.patchUser(userId, {
      pinFailedAttempts: state.pinFailedAttempts,
      pinFirstFailedAt: state.pinFirstFailedAt,
      pinLockedUntil: state.pinLockedUntil,
    });
    return Promise.resolve();
  }
}

class InMemoryAuditRepository implements AuditRepository {
  readonly rows: AuditEntryRecord[] = [];
  private seq = 0;
  record(entry: AuditInsert): Promise<AuditEntryRecord> {
    const row: AuditEntryRecord = {
      id: `a${++this.seq}`,
      userId: entry.userId,
      action: entry.action,
      resourceType: entry.resourceType,
      resourceId: entry.resourceId ?? null,
      memberId: entry.memberId ?? null,
      ip: entry.ip ?? null,
      metadata: entry.metadata ?? null,
      createdAt: new Date(),
    };
    this.rows.push(row);
    return Promise.resolve(row);
  }
  list(filters: AuditListFilters): Promise<AuditListResult> {
    return Promise.resolve({
      entries: this.rows.slice(filters.offset, filters.offset + filters.limit),
      total: this.rows.length,
    });
  }
}

/** Repository de recettes minimal (seule `list` est exercée, cas 19). */
function makeRecipeRepositoryStub(): RecipeRepository {
  return { list: () => Promise.resolve([]) } as unknown as RecipeRepository;
}

function sessionCookie(res: {
  cookies: Array<{ name: string; value: string }>;
}): string | undefined {
  return res.cookies.find((c) => c.name === SESSION_COOKIE)?.value;
}

async function makeApp(opts?: {
  seed?: (auth: InMemoryAuthRepository, audit: InMemoryAuditRepository) => void | Promise<void>;
  withRecipes?: boolean;
}): Promise<{
  app: FastifyInstance;
  auth: InMemoryAuthRepository;
  audit: InMemoryAuditRepository;
}> {
  const auth = new InMemoryAuthRepository();
  const audit = new InMemoryAuditRepository();
  await opts?.seed?.(auth, audit);
  const app = await buildApp({
    config,
    authRepository: auth,
    auditRepository: audit,
    ...(opts?.withRecipes ? { recipeRepository: makeRecipeRepositoryStub() } : {}),
  });
  await app.ready();
  return { app, auth, audit };
}

function req(
  app: FastifyInstance,
  method: string,
  url: string,
  cookie: string | undefined,
  payload?: unknown,
): ReturnType<FastifyInstance["inject"]> {
  return app.inject({
    method: method as "GET",
    url,
    ...(cookie ? { cookies: { [SESSION_COOKIE]: cookie } } : {}),
    ...(payload !== undefined ? { payload } : {}),
  });
}

/** Ajoute une session et renvoie le cookie signé prêt à l'emploi. */
function sessionFor(
  app: FastifyInstance,
  auth: InMemoryAuthRepository,
  opts: {
    userId: string;
    token: string;
    authMethod: AuthMethod;
    createdAt?: Date;
    expiresAt?: Date;
  },
): string {
  const createdAt = opts.createdAt ?? new Date();
  const expiresAt = opts.expiresAt ?? new Date(createdAt.getTime() + 3_600_000);
  auth.addSession({
    tokenHash: sha256(opts.token),
    userId: opts.userId,
    authMethod: opts.authMethod,
    createdAt,
    expiresAt,
  });
  return app.signCookie(opts.token);
}

type ErrorBody = { error: { code: string; message: string; details?: unknown } };

// ── 1-2. Pose depuis session mot de passe / session PIN (ADR-13 §5) ────────

describe("POST /auth/pin — pose depuis une session mot de passe", () => {
  it("200, le PIN stocké est un hash Argon2id, jamais le PIN en clair", async () => {
    const { app, auth } = await makeApp({
      seed: (a) => a.addUser(makeUser({ id: "u1", roles: ["brasseur"] })),
    });
    try {
      const cookie = sessionFor(app, auth, { userId: "u1", token: "tok1", authMethod: "PASSWORD" });
      const res = await req(app, "POST", "/auth/pin", cookie, { pin: "4703" });
      expect(res.statusCode).toBe(200);

      const stored = auth.getUser("u1")!;
      expect(stored.pinHash).toMatch(/^\$argon2id\$/);
      expect(stored.pinHash).not.toContain("4703");
    } finally {
      await app.close();
    }
  });

  it("403 PIN_REQUIRES_PASSWORD_SESSION depuis une session ouverte par PIN", async () => {
    const { app, auth } = await makeApp({
      seed: (a) =>
        a.addUser(makeUser({ id: "u1", roles: ["brasseur"], pinHash: "$argon2id$existing" })),
    });
    try {
      const cookie = sessionFor(app, auth, { userId: "u1", token: "tok1", authMethod: "PIN" });
      const res = await req(app, "POST", "/auth/pin", cookie, { pin: "9310" });
      expect(res.statusCode).toBe(403);
      expect((res.json() as ErrorBody).error.code).toBe("PIN_REQUIRES_PASSWORD_SESSION");
    } finally {
      await app.close();
    }
  });
});

// ── 3. Longueur côté serveur ─────────────────────────────────────────────────

describe("POST /auth/pin — longueur selon le rôle (ADR-13 §2)", () => {
  it("brasseur avec 6 chiffres → 400 PIN_FORMAT", async () => {
    const { app, auth } = await makeApp({
      seed: (a) => a.addUser(makeUser({ id: "u1", roles: ["brasseur"] })),
    });
    try {
      const cookie = sessionFor(app, auth, { userId: "u1", token: "tok1", authMethod: "PASSWORD" });
      const res = await req(app, "POST", "/auth/pin", cookie, { pin: "580174" });
      expect(res.statusCode).toBe(400);
      const body = res.json() as ErrorBody;
      expect(body.error.code).toBe("PIN_FORMAT");
      expect((body.error.details as { rejection: string }).rejection).toBe("LENGTH");
    } finally {
      await app.close();
    }
  });

  it("admin avec 4 chiffres → 400 PIN_FORMAT", async () => {
    const { app, auth } = await makeApp({
      seed: (a) => a.addUser(makeUser({ id: "u1", roles: ["admin"] })),
    });
    try {
      const cookie = sessionFor(app, auth, { userId: "u1", token: "tok1", authMethod: "PASSWORD" });
      const res = await req(app, "POST", "/auth/pin", cookie, { pin: "4703" });
      expect(res.statusCode).toBe(400);
      expect((res.json() as ErrorBody).error.code).toBe("PIN_FORMAT");
    } finally {
      await app.close();
    }
  });

  it("admin avec 6 chiffres → 200", async () => {
    const { app, auth } = await makeApp({
      seed: (a) => a.addUser(makeUser({ id: "u1", roles: ["admin"] })),
    });
    try {
      const cookie = sessionFor(app, auth, { userId: "u1", token: "tok1", authMethod: "PASSWORD" });
      const res = await req(app, "POST", "/auth/pin", cookie, { pin: "580174" });
      expect(res.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});

// ── 4-5. Triviaux, aux deux longueurs + identique au précédent ─────────────

describe("POST /auth/pin — PIN triviaux refusés côté serveur (ADR-13 §2)", () => {
  it("4 chiffres triviaux (1234) → 400 PIN_TRIVIAL", async () => {
    const { app, auth } = await makeApp({
      seed: (a) => a.addUser(makeUser({ id: "u1", roles: ["brasseur"] })),
    });
    try {
      const cookie = sessionFor(app, auth, { userId: "u1", token: "tok1", authMethod: "PASSWORD" });
      const res = await req(app, "POST", "/auth/pin", cookie, { pin: "1234" });
      expect(res.statusCode).toBe(400);
      const body = res.json() as ErrorBody;
      expect(body.error.code).toBe("PIN_TRIVIAL");
      expect((body.error.details as { rejection: string }).rejection).toBe("SEQUENCE");
    } finally {
      await app.close();
    }
  });

  it("6 chiffres triviaux (123456) → 400 PIN_TRIVIAL", async () => {
    const { app, auth } = await makeApp({
      seed: (a) => a.addUser(makeUser({ id: "u1", roles: ["admin"] })),
    });
    try {
      const cookie = sessionFor(app, auth, { userId: "u1", token: "tok1", authMethod: "PASSWORD" });
      const res = await req(app, "POST", "/auth/pin", cookie, { pin: "123456" });
      expect(res.statusCode).toBe(400);
      expect((res.json() as ErrorBody).error.code).toBe("PIN_TRIVIAL");
    } finally {
      await app.close();
    }
  });

  it("reposer le même PIN → 400 PIN_TRIVIAL, details.rejection === UNCHANGED", async () => {
    const { app, auth } = await makeApp({
      seed: (a) => a.addUser(makeUser({ id: "u1", roles: ["brasseur"] })),
    });
    try {
      const cookie = sessionFor(app, auth, { userId: "u1", token: "tok1", authMethod: "PASSWORD" });
      const first = await req(app, "POST", "/auth/pin", cookie, { pin: "4703" });
      expect(first.statusCode).toBe(200);

      const second = await req(app, "POST", "/auth/pin", cookie, { pin: "4703" });
      expect(second.statusCode).toBe(400);
      const body = second.json() as ErrorBody;
      expect(body.error.code).toBe("PIN_TRIVIAL");
      expect((body.error.details as { rejection: string }).rejection).toBe("UNCHANGED");
    } finally {
      await app.close();
    }
  });
});

// ── 6. Sélecteur ─────────────────────────────────────────────────────────────

describe("GET /auth/pin/users — sélecteur (ADR-13 §4)", () => {
  it("contient les comptes actifs porteurs d'un PIN, exclut les autres, charge utile exacte", async () => {
    const { app } = await makeApp({
      seed: (a) => {
        a.addUser(
          makeUser({
            id: "hasPin",
            displayName: "A un PIN",
            roles: ["brasseur"],
            pinHash: "$argon2id$x",
          }),
        );
        a.addUser(makeUser({ id: "noPin", displayName: "Sans PIN", roles: ["brasseur"] }));
        a.addUser(
          makeUser({
            id: "inactive",
            displayName: "Inactif",
            roles: ["brasseur"],
            pinHash: "$argon2id$y",
            isActive: false,
          }),
        );
      },
    });
    try {
      const res = await app.inject({ method: "GET", url: "/auth/pin/users" });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { users: unknown[] };
      expect(body.users).toEqual([{ id: "hasPin", displayName: "A un PIN" }]);
    } finally {
      await app.close();
    }
  });
});

// ── 7. Bascule réussie ──────────────────────────────────────────────────────

describe("POST /auth/pin/switch — bascule réussie (ADR-13 §4/§6)", () => {
  it("200, cookie httpOnly/sameSite=lax/signé ; /auth/me renvoie authMethod PIN", async () => {
    const pin = "4703";
    const { app } = await makeApp({
      seed: async (a) => {
        a.addUser(
          makeUser({
            id: "u1",
            roles: ["brasseur"],
            pinHash: await hashSecret(pin),
          }),
        );
      },
    });
    try {
      const res = await req(app, "POST", "/auth/pin/switch", undefined, { userId: "u1", pin });
      expect(res.statusCode).toBe(200);
      expect((res.json() as { authMethod: string }).authMethod).toBe("PIN");

      const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)!;
      expect(cookie.httpOnly).toBe(true);
      expect((cookie.sameSite ?? "").toLowerCase()).toBe("lax");
      expect(app.unsignCookie(cookie.value).valid).toBe(true);

      const me = await req(app, "GET", "/auth/me", sessionCookie(res));
      expect(me.statusCode).toBe(200);
      expect((me.json() as { authMethod: string }).authMethod).toBe("PIN");
    } finally {
      await app.close();
    }
  });
});

// ── 8. Non-divulgation (spec E) ─────────────────────────────────────────────

describe("POST /auth/pin/switch — non-divulgation (spec E)", () => {
  it("mauvais PIN, userId inconnu, compte sans PIN → strictement la même réponse", async () => {
    const pin = "4703";
    const { app } = await makeApp({
      seed: async (a) => {
        a.addUser(makeUser({ id: "withPin", roles: ["brasseur"], pinHash: await hashSecret(pin) }));
        a.addUser(makeUser({ id: "noPin", roles: ["brasseur"] }));
      },
    });
    try {
      const wrongPin = await req(app, "POST", "/auth/pin/switch", undefined, {
        userId: "withPin",
        pin: "9310", // mauvais PIN (le vrai est "4703")
      });
      const unknownUser = await req(app, "POST", "/auth/pin/switch", undefined, {
        userId: "ghost",
        pin: "9310",
      });
      const accountWithoutPin = await req(app, "POST", "/auth/pin/switch", undefined, {
        userId: "noPin",
        pin: "9310",
      });

      expect(wrongPin.statusCode).toBe(401);
      expect(unknownUser.statusCode).toBe(401);
      expect(accountWithoutPin.statusCode).toBe(401);
      expect(wrongPin.json()).toEqual(unknownUser.json());
      expect(wrongPin.json()).toEqual(accountWithoutPin.json());
    } finally {
      await app.close();
    }
  });
});

// ── 9. Verrouillage ──────────────────────────────────────────────────────────

describe("POST /auth/pin/switch — verrouillage (ADR-13 §3)", () => {
  it("4 échecs → 401 ; 5e → 401 (pose le verrou) ; tentative suivante → 429, compteur non incrémenté", async () => {
    const pin = "4703";
    const { app, auth } = await makeApp({
      seed: async (a) => {
        a.addUser(makeUser({ id: "u1", roles: ["brasseur"], pinHash: await hashSecret(pin) }));
      },
    });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) {
        const res = await req(app, "POST", "/auth/pin/switch", undefined, {
          userId: "u1",
          pin: "0001",
        });
        codes.push(res.statusCode);
      }
      expect(codes).toEqual([401, 401, 401, 401, 401]);

      const stateAfter5 = auth.getUser("u1")!;
      expect(stateAfter5.pinFailedAttempts).toBe(5);
      expect(stateAfter5.pinLockedUntil).not.toBeNull();

      // Pendant le verrou, même avec le bon PIN : rien n'est vérifié.
      const lockedAttempt = await req(app, "POST", "/auth/pin/switch", undefined, {
        userId: "u1",
        pin,
      });
      expect(lockedAttempt.statusCode).toBe(429);
      const body = lockedAttempt.json() as ErrorBody;
      expect(body.error.code).toBe("PIN_LOCKED");
      expect(
        (body.error.details as { retryAfterSeconds: number }).retryAfterSeconds,
      ).toBeGreaterThan(0);

      const stateAfterLockedAttempt = auth.getUser("u1")!;
      expect(stateAfterLockedAttempt.pinFailedAttempts).toBe(5); // pas incrémenté
    } finally {
      await app.close();
    }
  });
});

// ── 10-11. Déblocage automatique, remise à zéro sur succès ─────────────────

describe("POST /auth/pin/switch — déblocage automatique (ADR-13 §3)", () => {
  it("verrou déjà expiré + bon PIN → 200 sans intervention, audit PIN_UNLOCKED mode AUTOMATIC", async () => {
    const pin = "4703";
    const { app, auth, audit } = await makeApp({
      seed: async (a) => {
        a.addUser(
          makeUser({
            id: "u1",
            roles: ["brasseur"],
            pinHash: await hashSecret(pin),
            pinFailedAttempts: 5,
            pinFirstFailedAt: new Date(Date.now() - 20 * 60_000),
            pinLockedUntil: new Date(Date.now() - 1_000), // expiré depuis 1 s
          }),
        );
      },
    });
    try {
      const res = await req(app, "POST", "/auth/pin/switch", undefined, { userId: "u1", pin });
      expect(res.statusCode).toBe(200);

      const unlockEntry = audit.rows.find(
        (r) =>
          r.action === "PIN_UNLOCKED" && (r.metadata as { mode: string })?.mode === "AUTOMATIC",
      );
      expect(unlockEntry).toBeDefined();
      expect(unlockEntry?.resourceId).toBe("u1");

      const stateAfter = auth.getUser("u1")!;
      expect(stateAfter.pinLockedUntil).toBeNull();
    } finally {
      await app.close();
    }
  });
});

describe("POST /auth/pin/switch — une saisie réussie remet le compteur à zéro", () => {
  it("pinFailedAttempts → 0, pinFirstFailedAt → null", async () => {
    const pin = "4703";
    const { app, auth } = await makeApp({
      seed: async (a) => {
        a.addUser(
          makeUser({
            id: "u1",
            roles: ["brasseur"],
            pinHash: await hashSecret(pin),
            pinFailedAttempts: 3,
            pinFirstFailedAt: new Date(Date.now() - 60_000),
          }),
        );
      },
    });
    try {
      const res = await req(app, "POST", "/auth/pin/switch", undefined, { userId: "u1", pin });
      expect(res.statusCode).toBe(200);
      const stateAfter = auth.getUser("u1")!;
      expect(stateAfter.pinFailedAttempts).toBe(0);
      expect(stateAfter.pinFirstFailedAt).toBeNull();
    } finally {
      await app.close();
    }
  });
});

// ── 12. Levée admin ──────────────────────────────────────────────────────────

describe("POST /auth/users/:id/pin/unlock (admin, ADR-13 §3)", () => {
  it("admin → 200, verrou levé, audit PIN_UNLOCKED mode ADMIN ; brasseur → 403", async () => {
    const { app, auth, audit } = await makeApp({
      seed: (a) => {
        a.addUser(makeUser({ id: "admin1", roles: ["admin"] }));
        a.addUser(makeUser({ id: "brasseur1", roles: ["brasseur"] }));
        a.addUser(
          makeUser({
            id: "locked1",
            roles: ["brasseur"],
            pinHash: "$argon2id$x",
            pinFailedAttempts: 5,
            pinFirstFailedAt: new Date(),
            pinLockedUntil: new Date(Date.now() + 5 * 60_000),
          }),
        );
      },
    });
    try {
      const adminCookie = sessionFor(app, auth, {
        userId: "admin1",
        token: "tokAdmin",
        authMethod: "PASSWORD",
      });
      const res = await req(app, "POST", "/auth/users/locked1/pin/unlock", adminCookie);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ok: true });

      const stateAfter = auth.getUser("locked1")!;
      expect(stateAfter.pinLockedUntil).toBeNull();
      expect(stateAfter.pinFailedAttempts).toBe(0);

      const unlockEntry = audit.rows.find(
        (r) => r.action === "PIN_UNLOCKED" && (r.metadata as { mode: string })?.mode === "ADMIN",
      );
      expect(unlockEntry?.userId).toBe("admin1");
      expect(unlockEntry?.resourceId).toBe("locked1");

      const brasseurCookie = sessionFor(app, auth, {
        userId: "brasseur1",
        token: "tokBrasseur",
        authMethod: "PASSWORD",
      });
      const forbidden = await req(app, "POST", "/auth/users/locked1/pin/unlock", brasseurCookie);
      expect(forbidden.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });
});

// ── 13. Effacement admin ────────────────────────────────────────────────────

describe("DELETE /auth/users/:id/pin (admin, ADR-13 §5)", () => {
  it("admin → 200, pinHash null, disparaît du sélecteur ; brasseur → 403 ; aucun champ PIN dans les réponses 200", async () => {
    const { app, auth } = await makeApp({
      seed: (a) => {
        a.addUser(makeUser({ id: "admin1", roles: ["admin"] }));
        a.addUser(makeUser({ id: "brasseur1", roles: ["brasseur"] }));
        a.addUser(
          makeUser({
            id: "hasPin",
            displayName: "Porteur",
            roles: ["brasseur"],
            pinHash: "$argon2id$x",
          }),
        );
      },
    });
    try {
      const before = await app.inject({ method: "GET", url: "/auth/pin/users" });
      expect((before.json() as { users: unknown[] }).users).toHaveLength(1);

      const adminCookie = sessionFor(app, auth, {
        userId: "admin1",
        token: "tokAdmin",
        authMethod: "PASSWORD",
      });
      const res = await req(app, "DELETE", "/auth/users/hasPin/pin", adminCookie);
      expect(res.statusCode).toBe(200);
      expect(Object.keys(res.json() as object)).toEqual(["ok"]);

      expect(auth.getUser("hasPin")!.pinHash).toBeNull();

      const after = await app.inject({ method: "GET", url: "/auth/pin/users" });
      expect((after.json() as { users: unknown[] }).users).toHaveLength(0);

      const brasseurCookie = sessionFor(app, auth, {
        userId: "brasseur1",
        token: "tokBrasseur",
        authMethod: "PASSWORD",
      });
      const forbidden = await req(app, "DELETE", "/auth/users/hasPin/pin", brasseurCookie);
      expect(forbidden.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });
});

// ── 14. Renouvellement forcé admin ──────────────────────────────────────────

describe("POST /auth/users/:id/pin/renewal (admin, ADR-13 §5)", () => {
  it("admin → 200 ; compte sans PIN → 409 PIN_ABSENT ; brasseur → 403", async () => {
    const { app, auth } = await makeApp({
      seed: (a) => {
        a.addUser(makeUser({ id: "admin1", roles: ["admin"] }));
        a.addUser(makeUser({ id: "brasseur1", roles: ["brasseur"] }));
        a.addUser(makeUser({ id: "hasPin", roles: ["brasseur"], pinHash: "$argon2id$x" }));
        a.addUser(makeUser({ id: "noPin", roles: ["brasseur"] }));
      },
    });
    try {
      const adminCookie = sessionFor(app, auth, {
        userId: "admin1",
        token: "tokAdmin",
        authMethod: "PASSWORD",
      });

      const ok = await req(app, "POST", "/auth/users/hasPin/pin/renewal", adminCookie);
      expect(ok.statusCode).toBe(200);
      expect(auth.getUser("hasPin")!.pinRenewalRequired).toBe(true);

      const absent = await req(app, "POST", "/auth/users/noPin/pin/renewal", adminCookie);
      expect(absent.statusCode).toBe(409);
      expect((absent.json() as ErrorBody).error.code).toBe("PIN_ABSENT");

      const brasseurCookie = sessionFor(app, auth, {
        userId: "brasseur1",
        token: "tokBrasseur",
        authMethod: "PASSWORD",
      });
      const forbidden = await req(app, "POST", "/auth/users/hasPin/pin/renewal", brasseurCookie);
      expect(forbidden.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });
});

// ── 15. Promotion au rôle admin avec PIN à 4 chiffres (ADR-13 §5) ──────────

describe("Promotion au rôle admin d'un compte à PIN 4 chiffres (ADR-13 §5)", () => {
  it("switch → 409 PIN_RENEWAL_REQUIRED, marqueur posé, audit émis ; login du même compte → 409 aussi", async () => {
    const oldPin = "4703";
    const { app, auth, audit } = await makeApp({
      seed: async (a) => {
        a.addUser(
          makeUser({
            id: "promoted1",
            roles: ["admin"], // déjà promu ; ancien PIN encore à 4 chiffres
            pinHash: await hashSecret(oldPin),
            passwordHash: await hashSecret(PASSWORD),
          }),
        );
      },
    });
    try {
      const switchRes = await req(app, "POST", "/auth/pin/switch", undefined, {
        userId: "promoted1",
        pin: oldPin,
      });
      expect(switchRes.statusCode).toBe(409);
      expect((switchRes.json() as ErrorBody).error.code).toBe("PIN_RENEWAL_REQUIRED");
      expect(auth.getUser("promoted1")!.pinRenewalRequired).toBe(true);
      expect(
        audit.rows.some(
          (r) =>
            r.action === "PIN_RENEWAL_REQUIRED" &&
            (r.metadata as { mode: string })?.mode === "ROLE_PROMOTION" &&
            r.resourceId === "promoted1",
        ),
      ).toBe(true);

      const loginRes = await req(app, "POST", "/auth/login", undefined, {
        email: "promoted1@brasso.test",
        password: PASSWORD,
      });
      expect(loginRes.statusCode).toBe(409);
      expect((loginRes.json() as ErrorBody).error.code).toBe("PIN_RENEWAL_REQUIRED");
    } finally {
      await app.close();
    }
  });

  it("renew avec le PIN court + newPin à 6 chiffres → 200 avec session", async () => {
    const oldPin = "4703";
    const newPin = "580174";
    const { app } = await makeApp({
      seed: async (a) => {
        a.addUser(
          makeUser({
            id: "promoted2",
            roles: ["admin"],
            pinHash: await hashSecret(oldPin),
            pinRenewalRequired: true,
          }),
        );
      },
    });
    try {
      const res = await req(app, "POST", "/auth/pin/renew", undefined, {
        userId: "promoted2",
        pin: oldPin,
        newPin,
      });
      expect(res.statusCode).toBe(200);
      expect(sessionCookie(res)).toBeTruthy();
      expect((res.json() as { authMethod: string }).authMethod).toBe("PIN");
    } finally {
      await app.close();
    }
  });

  it("renew avec un newPin à 4 chiffres → 400 PIN_FORMAT", async () => {
    const oldPin = "4703";
    const { app } = await makeApp({
      seed: async (a) => {
        a.addUser(
          makeUser({
            id: "promoted3",
            roles: ["admin"],
            pinHash: await hashSecret(oldPin),
            pinRenewalRequired: true,
          }),
        );
      },
    });
    try {
      const res = await req(app, "POST", "/auth/pin/renew", undefined, {
        userId: "promoted3",
        pin: oldPin,
        newPin: "9310",
      });
      expect(res.statusCode).toBe(400);
      expect((res.json() as ErrorBody).error.code).toBe("PIN_FORMAT");
    } finally {
      await app.close();
    }
  });

  it("renew sur un compte sans renouvellement dû, identifiant valide → 409 PIN_RENEWAL_NOT_REQUIRED", async () => {
    const pin = "4703";
    const { app } = await makeApp({
      seed: async (a) => {
        a.addUser(makeUser({ id: "u1", roles: ["brasseur"], pinHash: await hashSecret(pin) }));
      },
    });
    try {
      const res = await req(app, "POST", "/auth/pin/renew", undefined, {
        userId: "u1",
        pin,
        newPin: "9310",
      });
      expect(res.statusCode).toBe(409);
      expect((res.json() as ErrorBody).error.code).toBe("PIN_RENEWAL_NOT_REQUIRED");
    } finally {
      await app.close();
    }
  });
});

// ── 16. Renew par mot de passe ──────────────────────────────────────────────

describe("POST /auth/pin/renew — par mot de passe", () => {
  it("200, session authMethod PASSWORD", async () => {
    const oldPin = "4703";
    const { app } = await makeApp({
      seed: async (a) => {
        a.addUser(
          makeUser({
            id: "promoted4",
            roles: ["admin"],
            pinHash: await hashSecret(oldPin),
            pinRenewalRequired: true,
            passwordHash: await hashSecret(PASSWORD),
          }),
        );
      },
    });
    try {
      const res = await req(app, "POST", "/auth/pin/renew", undefined, {
        email: "promoted4@brasso.test",
        password: PASSWORD,
        newPin: "580174",
      });
      expect(res.statusCode).toBe(200);
      expect((res.json() as { authMethod: string }).authMethod).toBe("PASSWORD");
    } finally {
      await app.close();
    }
  });

  it("mauvais mot de passe → 401 INVALID_CREDENTIALS, corps identique à /auth/login (aucun champ details)", async () => {
    const { app } = await makeApp({
      seed: async (a) => {
        a.addUser(
          makeUser({
            id: "promoted5",
            roles: ["admin"],
            pinRenewalRequired: true,
            passwordHash: await hashSecret(PASSWORD),
          }),
        );
      },
    });
    try {
      const res = await req(app, "POST", "/auth/pin/renew", undefined, {
        email: "promoted5@brasso.test",
        password: "wrong",
        newPin: "580174",
      });
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({
        error: { code: "INVALID_CREDENTIALS", message: "Identifiants invalides" },
      });

      // Même échec, par /auth/login : strictement le même statut et le même corps
      // (ADR-13 §5 ne doit pas faire dévier le contrat de non-divulgation d'ADR-10).
      const loginRes = await req(app, "POST", "/auth/login", undefined, {
        email: "promoted5@brasso.test",
        password: "wrong",
      });
      expect(loginRes.statusCode).toBe(res.statusCode);
      expect(loginRes.json()).toEqual(res.json());
    } finally {
      await app.close();
    }
  });
});

// ── 17. Audit (ADR-13 §6) ────────────────────────────────────────────────────

describe("Audit — les 5 familles d'événements, jamais le PIN", () => {
  it("cycle complet : pose, bascule réussie, échec, verrou, levée admin, refus trivial, remplacement, effacement", async () => {
    const initialPin = "4703";
    const newPin = "9310";
    const trivialPin = "1234";
    const { app, auth, audit } = await makeApp({
      seed: (a) => {
        a.addUser(makeUser({ id: "admin1", roles: ["admin"] }));
        a.addUser(makeUser({ id: "u1", roles: ["brasseur"] }));
      },
    });
    try {
      const passwordCookie = sessionFor(app, auth, {
        userId: "u1",
        token: "tokU1",
        authMethod: "PASSWORD",
      });

      // Pose (PIN_SET).
      const setRes = await req(app, "POST", "/auth/pin", passwordCookie, { pin: initialPin });
      expect(setRes.statusCode).toBe(200);

      // Bascule réussie (PIN_SWITCH).
      const switchRes = await req(app, "POST", "/auth/pin/switch", undefined, {
        userId: "u1",
        pin: initialPin,
      });
      expect(switchRes.statusCode).toBe(200);

      // Échec (PIN_SWITCH_FAILED), userId null, resourceId = compte visé.
      const failRes = await req(app, "POST", "/auth/pin/switch", undefined, {
        userId: "u1",
        pin: "0001",
      });
      expect(failRes.statusCode).toBe(401);

      // 4 échecs supplémentaires pour poser le verrou (PIN_LOCKED, 5e échec).
      for (let i = 0; i < 4; i++) {
        await req(app, "POST", "/auth/pin/switch", undefined, { userId: "u1", pin: "0001" });
      }

      // Levée admin (PIN_UNLOCKED, mode ADMIN).
      const adminCookie = sessionFor(app, auth, {
        userId: "admin1",
        token: "tokAdmin",
        authMethod: "PASSWORD",
      });
      await req(app, "POST", "/auth/users/u1/pin/unlock", adminCookie);

      // Refus trivial (PIN_REJECTED_TRIVIAL) — repose son PIN avec une valeur triviale.
      const trivialRes = await req(app, "POST", "/auth/pin", passwordCookie, { pin: trivialPin });
      expect(trivialRes.statusCode).toBe(400);

      // Remplacement valide (PIN_RENEWED).
      const renewRes = await req(app, "POST", "/auth/pin", passwordCookie, { pin: newPin });
      expect(renewRes.statusCode).toBe(200);

      // Effacement admin (PIN_CLEARED).
      await req(app, "DELETE", "/auth/users/u1/pin", adminCookie);

      const actions = audit.rows.map((r) => r.action);
      expect(actions).toContain("PIN_SET");
      expect(actions).toContain("PIN_SWITCH");
      expect(actions).toContain("PIN_SWITCH_FAILED");
      expect(actions).toContain("PIN_LOCKED");
      expect(actions).toContain("PIN_UNLOCKED");
      expect(actions).toContain("PIN_REJECTED_TRIVIAL");
      expect(actions).toContain("PIN_RENEWED");
      expect(actions).toContain("PIN_CLEARED");

      const failedEntry = audit.rows.find((r) => r.action === "PIN_SWITCH_FAILED");
      expect(failedEntry?.userId).toBeNull();
      expect(failedEntry?.resourceId).toBe("u1");

      const journal = JSON.stringify(audit.rows);
      expect(journal).not.toContain(initialPin);
      expect(journal).not.toContain(newPin);
      expect(journal).not.toContain(trivialPin);
    } finally {
      await app.close();
    }
  });
});

// ── 18. Session PIN — inactivité, plafond absolu, glissement (ADR-13 §4) ───

describe("Session ouverte par PIN — échéances (ADR-13 §4)", () => {
  it("échéance d'inactivité dépassée → /auth/me 401, session supprimée du stub", async () => {
    const { app, auth } = await makeApp({
      seed: (a) => a.addUser(makeUser({ id: "u1", roles: ["brasseur"] })),
    });
    try {
      const now = new Date();
      const cookie = sessionFor(app, auth, {
        userId: "u1",
        token: "tokIdle",
        authMethod: "PIN",
        createdAt: new Date(now.getTime() - 30 * 60_000),
        expiresAt: new Date(now.getTime() - 1_000), // échéance d'inactivité dépassée
      });
      const res = await req(app, "GET", "/auth/me", cookie);
      expect(res.statusCode).toBe(401);
      expect(auth.getSession("tokIdle")).toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it("plafond absolu de 12 h atteint → 401 même si l'échéance d'inactivité est repoussée", async () => {
    const { app, auth } = await makeApp({
      seed: (a) => a.addUser(makeUser({ id: "u1", roles: ["brasseur"] })),
    });
    try {
      const now = new Date();
      const cookie = sessionFor(app, auth, {
        userId: "u1",
        token: "tokExhausted",
        authMethod: "PIN",
        createdAt: new Date(now.getTime() - 12 * 60 * 60_000 - 1_000), // créée il y a >12h
        expiresAt: new Date(now.getTime() + 5 * 60_000), // échéance d'inactivité pas encore atteinte
      });
      const res = await req(app, "GET", "/auth/me", cookie);
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it("glissement : un appel authentifié repousse expiresAt", async () => {
    const { app, auth } = await makeApp({
      seed: (a) => a.addUser(makeUser({ id: "u1", roles: ["brasseur"] })),
    });
    try {
      const now = new Date();
      const cookie = sessionFor(app, auth, {
        userId: "u1",
        token: "tokSliding",
        authMethod: "PIN",
        createdAt: now,
        expiresAt: new Date(now.getTime() + 1_000), // bien en-deçà des 10 min normales
      });
      const before = auth.getSession("tokSliding")!;
      const res = await req(app, "GET", "/auth/me", cookie);
      expect(res.statusCode).toBe(200);
      const after = auth.getSession("tokSliding")!;
      expect(after.expiresAt.getTime()).toBeGreaterThan(before.expiresAt.getTime());
    } finally {
      await app.close();
    }
  });
});

// ── 19. Non-régression de privilège (ADR-13 §7) ─────────────────────────────

describe("Non-régression de privilège — session PIN = droits du rôle, ni plus ni moins", () => {
  it("brasseur basculé par PIN atteint recettes:read, se voit refuser parametres:update", async () => {
    const { app, auth } = await makeApp({
      withRecipes: true,
      seed: (a) => a.addUser(makeUser({ id: "u1", roles: ["brasseur"] })),
    });
    try {
      const cookie = sessionFor(app, auth, { userId: "u1", token: "tokPin", authMethod: "PIN" });

      const read = await req(app, "GET", "/api/recipes", cookie);
      expect(read.statusCode).toBe(200);

      const write = await req(app, "POST", "/auth/users/u1/pin/unlock", cookie);
      expect(write.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });
});

// ── 20. Non-régression mot de passe ─────────────────────────────────────────

describe("Non-régression — authentification par mot de passe inchangée", () => {
  it("login → me → logout, cookie ~7 jours (ADR-13 §4 : durée inchangée)", async () => {
    const { app } = await makeApp({
      seed: async (a) => {
        a.addUser(
          makeUser({ id: "u1", roles: ["brasseur"], passwordHash: await hashSecret(PASSWORD) }),
        );
      },
    });
    try {
      const login = await req(app, "POST", "/auth/login", undefined, {
        email: "u1@brasso.test",
        password: PASSWORD,
      });
      expect(login.statusCode).toBe(200);

      const cookie = login.cookies.find((c) => c.name === SESSION_COOKIE)!;
      const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
      const diff = (cookie.expires as Date).getTime() - Date.now();
      expect(Math.abs(diff - sevenDaysMs)).toBeLessThan(5 * 60_000);

      const me = await req(app, "GET", "/auth/me", cookie.value);
      expect(me.statusCode).toBe(200);
      expect((me.json() as { authMethod: string }).authMethod).toBe("PASSWORD");

      const logout = await req(app, "POST", "/auth/logout", cookie.value);
      expect(logout.statusCode).toBe(200);

      const meAfter = await req(app, "GET", "/auth/me", cookie.value);
      expect(meAfter.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });
});
