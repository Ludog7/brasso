import { createHash } from "node:crypto";

import type { FastifyInstance } from "fastify";
import { beforeEach, describe, expect, it } from "vitest";

import { buildApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import type {
  AuditEntryRecord,
  AuditInsert,
  AuditListFilters,
  AuditListResult,
  AuditRepository,
} from "../src/modules/audit/repository.js";
import type {
  AuthRepository,
  AuthUserRecord,
  SessionRecord,
} from "../src/modules/auth/repository.js";
import type {
  SettingsOptionsRecord,
  SettingsRepository,
  SettingsWriteData,
} from "../src/modules/settings/repository.js";
import type { ServiceEnvResolver } from "../src/modules/settings/service.js";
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

// ── Repositories mémoire ────────────────────────────────────────────────────

class InMemoryAuthRepository implements AuthRepository {
  private byId = new Map<string, AuthUserRecord>();
  private sessions = new Map<string, SessionRecord>();
  addUser(user: AuthUserRecord): void {
    this.byId.set(user.id, user);
  }
  addSession(session: SessionRecord): void {
    this.sessions.set(session.tokenHash, session);
  }
  findUserByEmail(): Promise<AuthUserRecord | null> {
    return Promise.resolve(null);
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

const DEFAULT_ROW: SettingsOptionsRecord = {
  id: "settings-1",
  assoName: "Brasserie du Coin",
  logoPath: "logo.png",
  brandColor: "#2E7D32",
  weatherEnabled: false,
  weatherLatitudeMicroDeg: null,
  weatherLongitudeMicroDeg: null,
  defaultDisplayTemplate: "CARDS",
};

/** Repository mémoire du module settings — ligne unique, ou absente (409/valeurs neutres). */
class InMemorySettingsRepository implements SettingsRepository {
  private row: SettingsOptionsRecord | null = null;
  readonly writes: { id: string; data: SettingsWriteData }[] = [];

  seed(partial: Partial<SettingsOptionsRecord> = {}): SettingsOptionsRecord {
    this.row = { ...DEFAULT_ROW, ...partial };
    return this.row;
  }

  /**
   * Pose une ligne « brute », y compris des champs hors de `SettingsOptionsRecord`
   * (cas 11 du plan : simule un champ ajouté à `Settings` demain, avant que
   * l'interface ne le déclare). Volontairement non typé strictement : c'est le
   * point que ce test éprouve.
   */
  setRawRow(row: Record<string, unknown> | null): void {
    this.row = row as unknown as SettingsOptionsRecord | null;
  }

  findOptions(): Promise<SettingsOptionsRecord | null> {
    return Promise.resolve(this.row);
  }

  update(id: string, data: SettingsWriteData): Promise<SettingsOptionsRecord> {
    this.writes.push({ id, data });
    if (!this.row) {
      throw new Error("update appelé sans ligne (devrait être gardé par le service)");
    }
    this.row = { ...this.row, ...data };
    return Promise.resolve(this.row);
  }
}

const USERS: Record<string, string[]> = {
  admin: ["admin"],
  brasseur: ["brasseur"],
  caisse: ["caisse"],
  rgpd: ["rgpd"],
};

async function makeApp(opts: {
  settings: InMemorySettingsRepository;
  audit: InMemoryAuditRepository;
  envResolver?: ServiceEnvResolver;
}): Promise<{ app: FastifyInstance; cookieFor: (u: string) => string }> {
  const auth = new InMemoryAuthRepository();
  const future = new Date(Date.now() + 3_600_000);
  for (const [id, roles] of Object.entries(USERS)) {
    auth.addUser({
      id,
      email: `${id}@brasso.test`,
      displayName: id,
      passwordHash: "x",
      isActive: true,
      roles,
    });
    auth.addSession({ tokenHash: sha256(`tok_${id}`), userId: id, expiresAt: future });
  }
  const app = await buildApp({
    config,
    authRepository: auth,
    settingsRepository: opts.settings,
    auditRepository: opts.audit,
    serviceEnvResolver: opts.envResolver,
  });
  await app.ready();
  return { app, cookieFor: (user) => app.signCookie(`tok_${user}`) };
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

type SettingsViewBody = {
  options: {
    assoName: string | null;
    logoPath: string | null;
    brandColor: string | null;
    weatherEnabled: boolean;
    weatherLatitudeMicroDeg: number | null;
    weatherLongitudeMicroDeg: number | null;
    defaultDisplayTemplate: string;
  };
  services: { email: { configured: boolean } };
};

// ── B. Autorisation de bout en bout ─────────────────────────────────────────

describe("GET/PATCH /api/settings — autorisation (M10-05)", () => {
  let settings: InMemorySettingsRepository;
  let audit: InMemoryAuditRepository;
  let app: FastifyInstance;
  let cookieFor: (u: string) => string;

  beforeEach(async () => {
    settings = new InMemorySettingsRepository();
    settings.seed();
    audit = new InMemoryAuditRepository();
    ({ app, cookieFor } = await makeApp({ settings, audit }));
  });

  it("GET /api/settings → 200 pour les 4 rôles", async () => {
    for (const role of ["admin", "brasseur", "caisse", "rgpd"]) {
      const res = await req(app, "GET", "/api/settings", cookieFor(role));
      expect(res.statusCode, role).toBe(200);
    }
  });

  it("GET /api/settings sans session → 401", async () => {
    const res = await req(app, "GET", "/api/settings", undefined);
    expect(res.statusCode).toBe(401);
  });

  it("PATCH /api/settings → 200 pour admin", async () => {
    const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
      assoName: "Nouveau nom",
    });
    expect(res.statusCode).toBe(200);
  });

  it("PATCH /api/settings → 403 pour brasseur/caisse/rgpd, rien écrit", async () => {
    for (const role of ["brasseur", "caisse", "rgpd"]) {
      const res = await req(app, "PATCH", "/api/settings", cookieFor(role), {
        assoName: "Tentative non admin",
      });
      expect(res.statusCode, role).toBe(403);
    }
    expect(settings.writes).toHaveLength(0);
  });
});

// ── C. Route publique ───────────────────────────────────────────────────────

describe("GET /api/settings/public (M10-05)", () => {
  let settings: InMemorySettingsRepository;
  let audit: InMemoryAuditRepository;
  let app: FastifyInstance;

  beforeEach(async () => {
    settings = new InMemorySettingsRepository();
    audit = new InMemoryAuditRepository();
    ({ app } = await makeApp({ settings, audit }));
  });

  it("sans aucune session → 200", async () => {
    settings.seed();
    const res = await app.inject({ method: "GET", url: "/api/settings/public" });
    expect(res.statusCode).toBe(200);
  });

  it("le corps a exactement les clés assoName/logoPath/brandColor", async () => {
    settings.seed();
    const res = await app.inject({ method: "GET", url: "/api/settings/public" });
    expect(Object.keys(res.json() as object).sort()).toEqual(
      ["assoName", "brandColor", "logoPath"].sort(),
    );
  });

  it("liste blanche : des champs supplémentaires en base ne fuitent jamais", async () => {
    settings.setRawRow({
      id: "settings-1",
      assoName: "Brasserie du Coin",
      logoPath: "logo.png",
      brandColor: "#2E7D32",
      weatherEnabled: true,
      weatherLatitudeMicroDeg: 45_000_000,
      weatherLongitudeMicroDeg: 5_000_000,
      defaultDisplayTemplate: "CARDS",
      champAjouteDemain: "valeur-qui-ne-doit-jamais-sortir",
    });
    const res = await app.inject({ method: "GET", url: "/api/settings/public" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["assoName", "brandColor", "logoPath"].sort());
    expect(JSON.stringify(body)).not.toContain("valeur-qui-ne-doit-jamais-sortir");
    expect(JSON.stringify(body)).not.toContain("weatherLatitudeMicroDeg");
  });

  it("instance vierge (repository renvoie null) : 200, mêmes clés, valeurs null — pas de 404 ni d'indicateur d'installation", async () => {
    // Ne pas seeder : `findOptions()` renvoie `null`.
    const res = await app.inject({ method: "GET", url: "/api/settings/public" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["assoName", "brandColor", "logoPath"].sort());
    expect(body).toEqual({ assoName: null, logoPath: null, brandColor: null });
  });

  it("rate-limit : au-delà de 30 requêtes dans la fenêtre, au moins un 429", async () => {
    settings.seed();
    const codes: number[] = [];
    for (let i = 0; i < 31; i++) {
      const res = await app.inject({ method: "GET", url: "/api/settings/public" });
      codes.push(res.statusCode);
    }
    expect(codes.filter((c) => c === 429).length).toBeGreaterThan(0);
  });
});

// ── D. Écriture et validation ───────────────────────────────────────────────

describe("PATCH /api/settings — validation (M10-05)", () => {
  let settings: InMemorySettingsRepository;
  let audit: InMemoryAuditRepository;
  let app: FastifyInstance;
  let cookieFor: (u: string) => string;

  beforeEach(async () => {
    settings = new InMemorySettingsRepository();
    settings.seed();
    audit = new InMemoryAuditRepository();
    ({ app, cookieFor } = await makeApp({ settings, audit }));
  });

  it("champ inconnu dans le corps → 400 VALIDATION, rien écrit", async () => {
    const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
      assoName: "X",
      champInconnu: 1,
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: { code: string } }).error.code).toBe("VALIDATION");
    expect(settings.writes).toHaveLength(0);
  });

  it("corps vide {} → 400", async () => {
    const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {});
    expect(res.statusCode).toBe(400);
  });

  it.each(["#GG0000", "#ABC", "#2E7D3200", "2E7D32"])(
    "brandColor invalide (%s) → 400",
    async (value) => {
      const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
        brandColor: value,
      });
      expect(res.statusCode).toBe(400);
    },
  );

  it("brandColor #2e7d32 (minuscules) → 200, normalisé en #2E7D32 (réponse et repository)", async () => {
    const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
      brandColor: "#2e7d32",
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as SettingsViewBody;
    expect(body.options.brandColor).toBe("#2E7D32");
    const lastWrite = settings.writes.at(-1);
    expect(lastWrite?.data.brandColor).toBe("#2E7D32");
  });

  it.each(["../secret.png", "/etc/logo.png", ".hidden.png", "logo.txt", "dossier\\logo.png", ""])(
    "logoPath refusé (%s) → 400",
    async (value) => {
      const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
        logoPath: value,
      });
      expect(res.statusCode).toBe(400);
    },
  );

  it.each(["logo.png", "marque/logo-2026.svg", "logo.JPG"])(
    "logoPath accepté (%s) → 200",
    async (value) => {
      const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
        logoPath: value,
      });
      expect(res.statusCode).toBe(200);
    },
  );

  it("latitude hors bornes (±90 000 001) → 400", async () => {
    for (const value of [90_000_001, -90_000_001]) {
      const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
        weatherLatitudeMicroDeg: value,
      });
      expect(res.statusCode, String(value)).toBe(400);
    }
  });

  it("longitude hors bornes (±180 000 001) → 400", async () => {
    for (const value of [180_000_001, -180_000_001]) {
      const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
        weatherLongitudeMicroDeg: value,
      });
      expect(res.statusCode, String(value)).toBe(400);
    }
  });

  it("coordonnée non entière (45.5) → 400", async () => {
    const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
      weatherLatitudeMicroDeg: 45.5,
    });
    expect(res.statusCode).toBe(400);
  });

  it("bornes exactes (±90 000 000 / ±180 000 000) → acceptées", async () => {
    const lat = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
      weatherLatitudeMicroDeg: 90_000_000,
    });
    expect(lat.statusCode).toBe(200);
    const latNeg = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
      weatherLatitudeMicroDeg: -90_000_000,
    });
    expect(latNeg.statusCode).toBe(200);
    const lon = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
      weatherLongitudeMicroDeg: 180_000_000,
    });
    expect(lon.statusCode).toBe(200);
    const lonNeg = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
      weatherLongitudeMicroDeg: -180_000_000,
    });
    expect(lonNeg.statusCode).toBe(200);
  });

  it("defaultDisplayTemplate hors énumération → 400", async () => {
    const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
      defaultDisplayTemplate: "GRID",
    });
    expect(res.statusCode).toBe(400);
  });

  it.each(["LIST", "TABLE", "CARDS"])("defaultDisplayTemplate = %s → 200", async (value) => {
    const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
      defaultDisplayTemplate: value,
    });
    expect(res.statusCode).toBe(200);
  });

  it("logoPath: null efface le logo ; un champ absent reste inchangé (vérifié sur le repository)", async () => {
    const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
      logoPath: null,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as SettingsViewBody;
    expect(body.options.logoPath).toBeNull();
    expect(body.options.assoName).toBe("Brasserie du Coin"); // inchangé
    expect(body.options.brandColor).toBe("#2E7D32"); // inchangé

    const lastWrite = settings.writes.at(-1);
    expect(lastWrite?.data).toEqual({ logoPath: null }); // seul le champ fourni est transmis
  });
});

// ── E. Cohérence météo ───────────────────────────────────────────────────────

describe("PATCH /api/settings — cohérence météo (M10-05)", () => {
  let settings: InMemorySettingsRepository;
  let audit: InMemoryAuditRepository;
  let app: FastifyInstance;
  let cookieFor: (u: string) => string;

  beforeEach(async () => {
    settings = new InMemorySettingsRepository();
    settings.seed();
    audit = new InMemoryAuditRepository();
    ({ app, cookieFor } = await makeApp({ settings, audit }));
  });

  it("weatherEnabled: true sans coordonnées → 400 SETTINGS_WEATHER_COORDINATES_REQUIRED, rien écrit", async () => {
    const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
      weatherEnabled: true,
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: { code: string } }).error.code).toBe(
      "SETTINGS_WEATHER_COORDINATES_REQUIRED",
    );
    expect(settings.writes).toHaveLength(0);
  });

  it("weatherEnabled: true avec latitude et longitude → 200", async () => {
    const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
      weatherEnabled: true,
      weatherLatitudeMicroDeg: 45_000_000,
      weatherLongitudeMicroDeg: 5_000_000,
    });
    expect(res.statusCode).toBe(200);
  });

  it("météo déjà activée avec coordonnées, puis longitude: null → 400 (état résultant incohérent)", async () => {
    settings.seed({
      weatherEnabled: true,
      weatherLatitudeMicroDeg: 45_000_000,
      weatherLongitudeMicroDeg: 5_000_000,
    });
    const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
      weatherLongitudeMicroDeg: null,
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: { code: string } }).error.code).toBe(
      "SETTINGS_WEATHER_COORDINATES_REQUIRED",
    );
  });

  it("weatherEnabled: false sans coordonnées → 200 (désactiver toujours permis)", async () => {
    const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
      weatherEnabled: false,
    });
    expect(res.statusCode).toBe(200);
  });
});

// ── F. Aucun secret ──────────────────────────────────────────────────────────

describe("services externes — aucun secret exposé (M10-05)", () => {
  const SECRET = "motdepasse-smtp-factice";

  it("serviceEnvResolver renvoie undefined → email.configured === false", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed();
    const audit = new InMemoryAuditRepository();
    const { app, cookieFor } = await makeApp({ settings, audit, envResolver: () => undefined });
    try {
      const res = await req(app, "GET", "/api/settings", cookieFor("admin"));
      expect((res.json() as SettingsViewBody).services.email.configured).toBe(false);
    } finally {
      await app.close();
    }
  });

  it("les trois variables SMTP non vides → configured === true", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed();
    const audit = new InMemoryAuditRepository();
    const env: Record<string, string> = {
      SMTP_HOST: "smtp.example.org",
      SMTP_USER: "brasserie",
      SMTP_PASSWORD: SECRET,
    };
    const { app, cookieFor } = await makeApp({
      settings,
      audit,
      envResolver: (name) => env[name],
    });
    try {
      const res = await req(app, "GET", "/api/settings", cookieFor("admin"));
      expect((res.json() as SettingsViewBody).services.email.configured).toBe(true);
    } finally {
      await app.close();
    }
  });

  it("une variable manquante → configured === false", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed();
    const audit = new InMemoryAuditRepository();
    const env: Record<string, string> = {
      SMTP_HOST: "smtp.example.org",
      SMTP_USER: "brasserie",
      // SMTP_PASSWORD absente
    };
    const { app, cookieFor } = await makeApp({
      settings,
      audit,
      envResolver: (name) => env[name],
    });
    try {
      const res = await req(app, "GET", "/api/settings", cookieFor("admin"));
      expect((res.json() as SettingsViewBody).services.email.configured).toBe(false);
    } finally {
      await app.close();
    }
  });

  it("une variable vide (espaces) → configured === false", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed();
    const audit = new InMemoryAuditRepository();
    const env: Record<string, string> = {
      SMTP_HOST: "smtp.example.org",
      SMTP_USER: "brasserie",
      SMTP_PASSWORD: "  ",
    };
    const { app, cookieFor } = await makeApp({
      settings,
      audit,
      envResolver: (name) => env[name],
    });
    try {
      const res = await req(app, "GET", "/api/settings", cookieFor("admin"));
      expect((res.json() as SettingsViewBody).services.email.configured).toBe(false);
    } finally {
      await app.close();
    }
  });

  it("ni GET ni PATCH ne renvoient la valeur du résolveur dans le corps JSON", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed();
    const audit = new InMemoryAuditRepository();
    const env: Record<string, string> = {
      SMTP_HOST: "smtp.example.org",
      SMTP_USER: "brasserie",
      SMTP_PASSWORD: SECRET,
    };
    const { app, cookieFor } = await makeApp({
      settings,
      audit,
      envResolver: (name) => env[name],
    });
    try {
      const getRes = await req(app, "GET", "/api/settings", cookieFor("admin"));
      expect(JSON.stringify(getRes.json())).not.toContain(SECRET);

      const patchRes = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
        assoName: "Autre nom",
      });
      expect(JSON.stringify(patchRes.json())).not.toContain(SECRET);
    } finally {
      await app.close();
    }
  });
});

// ── G. Audit ─────────────────────────────────────────────────────────────────

describe("audit du module settings (M10-05)", () => {
  it("un PATCH réussi par admin enregistre une entrée SETTINGS_UPDATE", async () => {
    const settings = new InMemorySettingsRepository();
    const row = settings.seed();
    const audit = new InMemoryAuditRepository();
    const { app, cookieFor } = await makeApp({ settings, audit });
    try {
      const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
        assoName: "Valeur-Temoin-Audit",
      });
      expect(res.statusCode).toBe(200);
      expect(audit.rows).toHaveLength(1);
      const entry = audit.rows[0]!;
      expect(entry.action).toBe("SETTINGS_UPDATE");
      expect(entry.resourceType).toBe("settings");
      expect(entry.resourceId).toBe(row.id);
      expect(entry.userId).toBe("admin");
    } finally {
      await app.close();
    }
  });

  it("metadata.fields liste les noms des champs patchés, jamais leur valeur", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed();
    const audit = new InMemoryAuditRepository();
    const { app, cookieFor } = await makeApp({ settings, audit });
    try {
      await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
        assoName: "Valeur-Temoin-Audit",
      });
      const entry = audit.rows[0]!;
      expect((entry.metadata as { fields: string[] }).fields).toEqual(["assoName"]);
      expect(JSON.stringify(entry)).not.toContain("Valeur-Temoin-Audit");
    } finally {
      await app.close();
    }
  });

  it("un PATCH refusé (403) n'écrit aucune entrée d'audit", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed();
    const audit = new InMemoryAuditRepository();
    const { app, cookieFor } = await makeApp({ settings, audit });
    try {
      const res = await req(app, "PATCH", "/api/settings", cookieFor("brasseur"), {
        assoName: "Interdit",
      });
      expect(res.statusCode).toBe(403);
      expect(audit.rows).toHaveLength(0);
    } finally {
      await app.close();
    }
  });

  it("un PATCH invalide (400) n'écrit aucune entrée d'audit", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed();
    const audit = new InMemoryAuditRepository();
    const { app, cookieFor } = await makeApp({ settings, audit });
    try {
      const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
        champInconnu: 1,
      });
      expect(res.statusCode).toBe(400);
      expect(audit.rows).toHaveLength(0);
    } finally {
      await app.close();
    }
  });
});

// ── H. Instance non amorcée ──────────────────────────────────────────────────

describe("instance non amorcée — ligne Settings absente (M10-05)", () => {
  it("PATCH par un admin → 409 SETTINGS_NOT_INITIALIZED", async () => {
    const settings = new InMemorySettingsRepository(); // jamais seedé
    const audit = new InMemoryAuditRepository();
    const { app, cookieFor } = await makeApp({ settings, audit });
    try {
      const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
        assoName: "X",
      });
      expect(res.statusCode).toBe(409);
      expect((res.json() as { error: { code: string } }).error.code).toBe(
        "SETTINGS_NOT_INITIALIZED",
      );
    } finally {
      await app.close();
    }
  });

  it("GET /api/settings → 200 avec des valeurs neutres", async () => {
    const settings = new InMemorySettingsRepository(); // jamais seedé
    const audit = new InMemoryAuditRepository();
    const { app, cookieFor } = await makeApp({ settings, audit });
    try {
      const res = await req(app, "GET", "/api/settings", cookieFor("admin"));
      expect(res.statusCode).toBe(200);
      const body = res.json() as SettingsViewBody;
      expect(body.options.assoName).toBeNull();
      expect(body.options.weatherEnabled).toBe(false);
      expect(body.options.defaultDisplayTemplate).toBe("CARDS");
    } finally {
      await app.close();
    }
  });
});
