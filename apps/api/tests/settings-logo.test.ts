import { createHash } from "node:crypto";

import { LOGO_MAX_BYTES } from "@brasso/core";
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
import type {
  AuthRepository,
  AuthUserRecord,
  SessionRecord,
} from "../src/modules/auth/repository.js";
import type { MediaStore } from "../src/modules/settings/media.js";
import type {
  SettingsOptionsRecord,
  SettingsRepository,
  SettingsWriteData,
} from "../src/modules/settings/repository.js";
import type { MediaIdFactory } from "../src/modules/settings/service.js";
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

// ── Fixtures binaires ────────────────────────────────────────────────────────

const VALID_PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("fixture-png-body-not-a-real-image"),
]);
const VALID_JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff]),
  Buffer.from("fixture-jpeg-body"),
]);
const LEGIT_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="10"/></svg>',
);
const UNSAFE_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
);
// En-tête "MZ" d'un exécutable Windows (PE) — ne correspond à aucune signature acceptée.
const EXECUTABLE = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04, 0x00]);

// ── Multipart — construit une requête `POST /api/settings/logo` à la main ──
// Pas de dépendance `form-data` dans `apps/api` : on fabrique le corps.

const BOUNDARY = "BrassoTestBoundary0987654321";

interface MultipartPart {
  name: string;
  filename?: string;
  contentType?: string;
  data: Buffer;
}

function multipartBody(parts: MultipartPart[]): { payload: Buffer; contentType: string } {
  const chunks: Buffer[] = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--${BOUNDARY}\r\n`));
    const filenameFragment = part.filename !== undefined ? `; filename="${part.filename}"` : "";
    chunks.push(
      Buffer.from(`Content-Disposition: form-data; name="${part.name}"${filenameFragment}\r\n`),
    );
    if (part.contentType !== undefined) {
      chunks.push(Buffer.from(`Content-Type: ${part.contentType}\r\n`));
    }
    chunks.push(Buffer.from("\r\n"));
    chunks.push(part.data);
    chunks.push(Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${BOUNDARY}--\r\n`));
  return {
    payload: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${BOUNDARY}`,
  };
}

function logoUpload(opts: { filename?: string; contentType?: string; data: Buffer }): {
  payload: Buffer;
  contentType: string;
} {
  return multipartBody([
    {
      name: "file",
      filename: opts.filename ?? "logo.png",
      contentType: opts.contentType ?? "image/png",
      data: opts.data,
    },
  ]);
}

function emptyMultipart(): { payload: Buffer; contentType: string } {
  return multipartBody([]);
}

function postLogo(
  app: FastifyInstance,
  cookie: string | undefined,
  body: { payload: Buffer; contentType: string },
): ReturnType<FastifyInstance["inject"]> {
  return app.inject({
    method: "POST",
    url: "/api/settings/logo",
    headers: { "content-type": body.contentType },
    payload: body.payload,
    ...(cookie ? { cookies: { [SESSION_COOKIE]: cookie } } : {}),
  });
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
  logoPath: null,
  brandColor: "#2E7D32",
  weatherEnabled: false,
  weatherLatitudeMicroDeg: null,
  weatherLongitudeMicroDeg: null,
  defaultDisplayTemplate: "CARDS",
};

class InMemorySettingsRepository implements SettingsRepository {
  private row: SettingsOptionsRecord | null = null;
  readonly writes: { id: string; data: SettingsWriteData }[] = [];

  seed(partial: Partial<SettingsOptionsRecord> = {}): SettingsOptionsRecord {
    this.row = { ...DEFAULT_ROW, ...partial };
    return this.row;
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

/** Stockage des médias en mémoire — jamais de disque touché dans ce fichier. */
class InMemoryMediaStore implements MediaStore {
  readonly files = new Map<string, Uint8Array>();
  readonly writeCalls: { name: string; bytes: Uint8Array }[] = [];
  readonly removeCalls: string[] = [];

  init(): Promise<void> {
    return Promise.resolve();
  }
  write(name: string, bytes: Uint8Array): Promise<void> {
    this.writeCalls.push({ name, bytes });
    this.files.set(name, bytes);
    return Promise.resolve();
  }
  read(name: string): Promise<Uint8Array | null> {
    return Promise.resolve(this.files.get(name) ?? null);
  }
  remove(name: string): Promise<void> {
    this.removeCalls.push(name);
    this.files.delete(name);
    return Promise.resolve();
  }
}

/** Fabrique d'identifiants prévisibles, croissants : `${prefix}001`, `${prefix}002`, … */
function sequentialMediaIdFactory(prefix = "id"): MediaIdFactory {
  let n = 0;
  return () => `${prefix}${(++n).toString().padStart(3, "0")}`;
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
  media: MediaStore;
  mediaIdFactory?: MediaIdFactory;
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
    mediaStore: opts.media,
    mediaIdFactory: opts.mediaIdFactory,
  });
  await app.ready();
  return { app, cookieFor: (user) => app.signCookie(`tok_${user}`) };
}

interface SettingsViewBody {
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
}

interface ErrorBody {
  error: { code: string; message: string };
}

// ── C.14 RBAC ────────────────────────────────────────────────────────────────

describe("POST /api/settings/logo — autorisation (M10-13)", () => {
  it("admin dépose → 200", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed();
    const audit = new InMemoryAuditRepository();
    const media = new InMemoryMediaStore();
    const { app, cookieFor } = await makeApp({
      settings,
      audit,
      media,
      mediaIdFactory: sequentialMediaIdFactory(),
    });
    try {
      const res = await postLogo(app, cookieFor("admin"), logoUpload({ data: VALID_PNG }));
      expect(res.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it.each(["brasseur", "caisse", "rgpd"])("%s → 403", async (role) => {
    const settings = new InMemorySettingsRepository();
    settings.seed();
    const audit = new InMemoryAuditRepository();
    const media = new InMemoryMediaStore();
    const { app, cookieFor } = await makeApp({ settings, audit, media });
    try {
      const res = await postLogo(app, cookieFor(role), logoUpload({ data: VALID_PNG }));
      expect(res.statusCode, role).toBe(403);
    } finally {
      await app.close();
    }
  });

  it("sans session → 401", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed();
    const audit = new InMemoryAuditRepository();
    const media = new InMemoryMediaStore();
    const { app } = await makeApp({ settings, audit, media });
    try {
      const res = await postLogo(app, undefined, logoUpload({ data: VALID_PNG }));
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });
});

// ── C.15/16 Nom fabriqué par le serveur ─────────────────────────────────────

describe("POST /api/settings/logo — nom fabriqué par le serveur (M10-13 §D)", () => {
  it("le nom stocké ne porte jamais celui envoyé par le client, même hostile", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed();
    const audit = new InMemoryAuditRepository();
    const media = new InMemoryMediaStore();
    const { app, cookieFor } = await makeApp({
      settings,
      audit,
      media,
      mediaIdFactory: sequentialMediaIdFactory("srv"),
    });
    try {
      const res = await postLogo(
        app,
        cookieFor("admin"),
        logoUpload({ filename: "../../etc/passwd.png", data: VALID_PNG }),
      );
      expect(res.statusCode).toBe(200);
      const body = res.json() as SettingsViewBody;

      expect(body.options.logoPath).toBe("logo-srv001.png");
      expect(body.options.logoPath).not.toContain("passwd");
      expect(body.options.logoPath).not.toContain("..");

      // Vue complète : les autres options restent présentes dans la réponse.
      expect(body.options.assoName).toBe("Brasserie du Coin");
      expect(body.options.brandColor).toBe("#2E7D32");
      expect(body).toHaveProperty("services.email.configured");

      // Le stockage n'a reçu que le nom fabriqué par le serveur.
      expect([...media.files.keys()]).toEqual(["logo-srv001.png"]);
    } finally {
      await app.close();
    }
  });
});

// ── C.17 Type déterminé par le contenu ──────────────────────────────────────

describe("POST /api/settings/logo — type déterminé par le contenu (M10-13 §B)", () => {
  it("exécutable déclaré image/png → 415 LOGO_UNSUPPORTED_CONTENT", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed();
    const audit = new InMemoryAuditRepository();
    const media = new InMemoryMediaStore();
    const { app, cookieFor } = await makeApp({ settings, audit, media });
    try {
      const res = await postLogo(
        app,
        cookieFor("admin"),
        logoUpload({ filename: "logo.png", contentType: "image/png", data: EXECUTABLE }),
      );
      expect(res.statusCode).toBe(415);
      expect((res.json() as ErrorBody).error.code).toBe("LOGO_UNSUPPORTED_CONTENT");
    } finally {
      await app.close();
    }
  });

  it("PNG renommé .svg → 400 LOGO_DECLARED_TYPE_MISMATCH", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed();
    const audit = new InMemoryAuditRepository();
    const media = new InMemoryMediaStore();
    const { app, cookieFor } = await makeApp({ settings, audit, media });
    try {
      const res = await postLogo(
        app,
        cookieFor("admin"),
        logoUpload({ filename: "logo.svg", data: VALID_PNG }),
      );
      expect(res.statusCode).toBe(400);
      expect((res.json() as ErrorBody).error.code).toBe("LOGO_DECLARED_TYPE_MISMATCH");
    } finally {
      await app.close();
    }
  });

  it("SVG légitime avec Content-Type de partie application/octet-stream → 200 (l'en-tête déclaré n'est pas consulté)", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed();
    const audit = new InMemoryAuditRepository();
    const media = new InMemoryMediaStore();
    const { app, cookieFor } = await makeApp({ settings, audit, media });
    try {
      const res = await postLogo(
        app,
        cookieFor("admin"),
        logoUpload({
          filename: "logo.svg",
          contentType: "application/octet-stream",
          data: LEGIT_SVG,
        }),
      );
      expect(res.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});

// ── C.18 Taille maximale ─────────────────────────────────────────────────────

describe("POST /api/settings/logo — taille maximale (M10-13 §A)", () => {
  it("dépassement de LOGO_MAX_BYTES → 413 LOGO_TOO_LARGE, message français (pas celui de la librairie)", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed();
    const audit = new InMemoryAuditRepository();
    const media = new InMemoryMediaStore();
    const { app, cookieFor } = await makeApp({ settings, audit, media });
    try {
      const oversized = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.alloc(LOGO_MAX_BYTES, 0x41),
      ]);
      const res = await postLogo(app, cookieFor("admin"), logoUpload({ data: oversized }));
      expect(res.statusCode).toBe(413);
      const body = res.json() as ErrorBody;
      expect(body.error.code).toBe("LOGO_TOO_LARGE");
      expect(body.error.message.toLowerCase()).not.toContain("request file too large");
      expect(body.error.message.toLowerCase()).toContain("volumineux");
    } finally {
      await app.close();
    }
  }, 20_000);
});

// ── C.19 SVG — position du ticket ────────────────────────────────────────────

describe("POST /api/settings/logo — SVG (M10-13 §C)", () => {
  it("SVG portant <script> → 400 LOGO_UNSAFE_SVG, message nommant la construction", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed();
    const audit = new InMemoryAuditRepository();
    const media = new InMemoryMediaStore();
    const { app, cookieFor } = await makeApp({ settings, audit, media });
    try {
      const res = await postLogo(
        app,
        cookieFor("admin"),
        logoUpload({ filename: "logo.svg", data: UNSAFE_SVG }),
      );
      expect(res.statusCode).toBe(400);
      const body = res.json() as ErrorBody;
      expect(body.error.code).toBe("LOGO_UNSAFE_SVG");
      expect(body.error.message).toContain("script");
    } finally {
      await app.close();
    }
  });

  it("SVG légitime → 200", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed();
    const audit = new InMemoryAuditRepository();
    const media = new InMemoryMediaStore();
    const { app, cookieFor } = await makeApp({ settings, audit, media });
    try {
      const res = await postLogo(
        app,
        cookieFor("admin"),
        logoUpload({ filename: "logo.svg", data: LEGIT_SVG }),
      );
      expect(res.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});

// ── C.20 Absence de partie fichier ───────────────────────────────────────────

describe("POST /api/settings/logo — requête sans fichier (M10-13)", () => {
  it("aucune partie de fichier → 400 LOGO_FILE_REQUIRED", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed();
    const audit = new InMemoryAuditRepository();
    const media = new InMemoryMediaStore();
    const { app, cookieFor } = await makeApp({ settings, audit, media });
    try {
      const res = await postLogo(app, cookieFor("admin"), emptyMultipart());
      expect(res.statusCode).toBe(400);
      expect((res.json() as ErrorBody).error.code).toBe("LOGO_FILE_REQUIRED");
    } finally {
      await app.close();
    }
  });
});

// ── C.21 Remplacement ────────────────────────────────────────────────────────

describe("POST /api/settings/logo — remplacement (M10-13 §E)", () => {
  it("un second dépôt écrit le nouveau média et supprime l'ancien du stockage", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed({ logoPath: null });
    const audit = new InMemoryAuditRepository();
    const media = new InMemoryMediaStore();
    const { app, cookieFor } = await makeApp({
      settings,
      audit,
      media,
      mediaIdFactory: sequentialMediaIdFactory("rep"),
    });
    try {
      const first = await postLogo(app, cookieFor("admin"), logoUpload({ data: VALID_PNG }));
      expect(first.statusCode).toBe(200);
      const firstPath = (first.json() as SettingsViewBody).options.logoPath;
      expect(firstPath).not.toBeNull();
      expect(media.files.has(firstPath!)).toBe(true);

      const second = await postLogo(
        app,
        cookieFor("admin"),
        logoUpload({ filename: "logo.jpg", contentType: "image/jpeg", data: VALID_JPEG }),
      );
      expect(second.statusCode).toBe(200);
      const secondPath = (second.json() as SettingsViewBody).options.logoPath;
      expect(secondPath).not.toBeNull();
      expect(secondPath).not.toBe(firstPath);

      // Présence du nouveau, absence de l'ancien — les deux vérifiées.
      expect(media.files.has(secondPath!)).toBe(true);
      expect(media.files.has(firstPath!)).toBe(false);
      expect(media.removeCalls).toContain(firstPath);
    } finally {
      await app.close();
    }
  });
});

// ── C.22 Audit ────────────────────────────────────────────────────────────────

describe("POST /api/settings/logo — audit (M10-13 §H)", () => {
  it("un dépôt réussi enregistre SETTINGS_LOGO_UPDATE, resourceType settings, le nom du champ, jamais le contenu", async () => {
    const settings = new InMemorySettingsRepository();
    const row = settings.seed();
    const audit = new InMemoryAuditRepository();
    const media = new InMemoryMediaStore();
    const { app, cookieFor } = await makeApp({ settings, audit, media });
    try {
      const res = await postLogo(app, cookieFor("admin"), logoUpload({ data: VALID_PNG }));
      expect(res.statusCode).toBe(200);
      expect(audit.rows).toHaveLength(1);
      const entry = audit.rows[0]!;
      expect(entry.action).toBe("SETTINGS_LOGO_UPDATE");
      expect(entry.resourceType).toBe("settings");
      expect(entry.resourceId).toBe(row.id);
      expect((entry.metadata as { fields: string[] }).fields).toEqual(["logoPath"]);

      // Aucun octet du fichier déposé ne doit apparaître dans les métadonnées.
      const bodyDistinctiveBytes = "fixture-png-body-not-a-real-image";
      expect(JSON.stringify(entry.metadata)).not.toContain(bodyDistinctiveBytes);
    } finally {
      await app.close();
    }
  });
});

// ── C.23 Instance non amorcée ────────────────────────────────────────────────

describe("POST /api/settings/logo — instance non amorcée (M10-13)", () => {
  it("aucune ligne Settings → 409 SETTINGS_NOT_INITIALIZED", async () => {
    const settings = new InMemorySettingsRepository(); // jamais seedé
    const audit = new InMemoryAuditRepository();
    const media = new InMemoryMediaStore();
    const { app, cookieFor } = await makeApp({ settings, audit, media });
    try {
      const res = await postLogo(app, cookieFor("admin"), logoUpload({ data: VALID_PNG }));
      expect(res.statusCode).toBe(409);
      expect((res.json() as ErrorBody).error.code).toBe("SETTINGS_NOT_INITIALIZED");
    } finally {
      await app.close();
    }
  });
});

// ── D. PATCH /api/settings — média orphelin (M10-13 §E, DoD §E) ─────────────

describe("PATCH /api/settings — média orphelin (M10-13)", () => {
  it("logoPath: null efface la référence et supprime le fichier du stockage", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed({ logoPath: "logo-old.png" });
    const audit = new InMemoryAuditRepository();
    const media = new InMemoryMediaStore();
    media.files.set("logo-old.png", Uint8Array.from([1, 2, 3]));
    const { app, cookieFor } = await makeApp({ settings, audit, media });
    try {
      const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
        logoPath: null,
      });
      expect(res.statusCode).toBe(200);
      expect(media.files.has("logo-old.png")).toBe(false);
      expect(media.removeCalls).toContain("logo-old.png");
    } finally {
      await app.close();
    }
  });

  it("logoPath remplacé par une autre valeur → l'ancien fichier est supprimé", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed({ logoPath: "logo-old.png" });
    const audit = new InMemoryAuditRepository();
    const media = new InMemoryMediaStore();
    media.files.set("logo-old.png", Uint8Array.from([1, 2, 3]));
    const { app, cookieFor } = await makeApp({ settings, audit, media });
    try {
      const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
        logoPath: "marque/logo-new.png",
      });
      expect(res.statusCode).toBe(200);
      expect(media.files.has("logo-old.png")).toBe(false);
      expect(media.removeCalls).toContain("logo-old.png");
    } finally {
      await app.close();
    }
  });

  it("un PATCH qui ne touche pas logoPath ne supprime rien", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed({ logoPath: "logo-old.png" });
    const audit = new InMemoryAuditRepository();
    const media = new InMemoryMediaStore();
    media.files.set("logo-old.png", Uint8Array.from([1, 2, 3]));
    const { app, cookieFor } = await makeApp({ settings, audit, media });
    try {
      const res = await req(app, "PATCH", "/api/settings", cookieFor("admin"), {
        assoName: "Autre nom",
      });
      expect(res.statusCode).toBe(200);
      expect(media.files.has("logo-old.png")).toBe(true);
      expect(media.removeCalls).toHaveLength(0);
    } finally {
      await app.close();
    }
  });
});

// ── E. GET /api/settings/logo — service public (M10-13 §G) ──────────────────

describe("GET /api/settings/logo — service public (M10-13 §G)", () => {
  it("sert le média sans session (l'écran de connexion en dépend)", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed({ logoPath: "logo-pub.png" });
    const audit = new InMemoryAuditRepository();
    const media = new InMemoryMediaStore();
    media.files.set("logo-pub.png", VALID_PNG);
    const { app } = await makeApp({ settings, audit, media });
    try {
      const res = await app.inject({ method: "GET", url: "/api/settings/logo" });
      expect(res.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it("Content-Type conforme au type du média ; le corps est exactement les octets déposés", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed({ logoPath: "logo-pub.png" });
    const audit = new InMemoryAuditRepository();
    const media = new InMemoryMediaStore();
    media.files.set("logo-pub.png", VALID_PNG);
    const { app } = await makeApp({ settings, audit, media });
    try {
      const res = await app.inject({ method: "GET", url: "/api/settings/logo" });
      expect(res.headers["content-type"]).toBe("image/png");
      expect(Buffer.compare(res.rawPayload, VALID_PNG)).toBe(0);
    } finally {
      await app.close();
    }
  });

  it("en-têtes de sécurité présents : x-content-type-options: nosniff et content-security-policy avec sandbox", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed({ logoPath: "logo-pub.svg" });
    const audit = new InMemoryAuditRepository();
    const media = new InMemoryMediaStore();
    media.files.set("logo-pub.svg", LEGIT_SVG);
    const { app } = await makeApp({ settings, audit, media });
    try {
      const res = await app.inject({ method: "GET", url: "/api/settings/logo" });
      expect(res.statusCode).toBe(200);
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(String(res.headers["content-security-policy"])).toContain("sandbox");
    } finally {
      await app.close();
    }
  });

  it("non-divulgation : aucun logo déposé et référence pointant vers un fichier absent répondent de façon indistinguable (même code, même corps)", async () => {
    const settingsNoLogo = new InMemorySettingsRepository();
    settingsNoLogo.seed({ logoPath: null });
    const mediaA = new InMemoryMediaStore();
    const { app: appA } = await makeApp({
      settings: settingsNoLogo,
      audit: new InMemoryAuditRepository(),
      media: mediaA,
    });

    const settingsGhostRef = new InMemorySettingsRepository();
    settingsGhostRef.seed({ logoPath: "logo-ghost.png" }); // jamais écrit dans le stockage
    const mediaB = new InMemoryMediaStore();
    const { app: appB } = await makeApp({
      settings: settingsGhostRef,
      audit: new InMemoryAuditRepository(),
      media: mediaB,
    });

    try {
      const resNoLogo = await appA.inject({ method: "GET", url: "/api/settings/logo" });
      const resGhostRef = await appB.inject({ method: "GET", url: "/api/settings/logo" });

      expect(resNoLogo.statusCode).toBe(404);
      expect(resGhostRef.statusCode).toBe(404);
      expect(resNoLogo.statusCode).toBe(resGhostRef.statusCode);
      expect(resNoLogo.body).toBe(resGhostRef.body);
    } finally {
      await appA.close();
      await appB.close();
    }
  });

  it("ETag posé ; une requête portant if-none-match avec cette valeur → 304", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed({ logoPath: "logo-pub.png" });
    const audit = new InMemoryAuditRepository();
    const media = new InMemoryMediaStore();
    media.files.set("logo-pub.png", VALID_PNG);
    const { app } = await makeApp({ settings, audit, media });
    try {
      const first = await app.inject({ method: "GET", url: "/api/settings/logo" });
      const etag = first.headers.etag;
      expect(typeof etag).toBe("string");

      const second = await app.inject({
        method: "GET",
        url: "/api/settings/logo",
        headers: { "if-none-match": etag as string },
      });
      expect(second.statusCode).toBe(304);
    } finally {
      await app.close();
    }
  });

  it("route rate-limitée : en-têtes x-ratelimit-* présents", async () => {
    const settings = new InMemorySettingsRepository();
    settings.seed({ logoPath: "logo-pub.png" });
    const audit = new InMemoryAuditRepository();
    const media = new InMemoryMediaStore();
    media.files.set("logo-pub.png", VALID_PNG);
    const { app } = await makeApp({ settings, audit, media });
    try {
      const res = await app.inject({ method: "GET", url: "/api/settings/logo" });
      expect(res.headers["x-ratelimit-limit"]).toBeDefined();
      expect(res.headers["x-ratelimit-remaining"]).toBeDefined();
    } finally {
      await app.close();
    }
  });
});
