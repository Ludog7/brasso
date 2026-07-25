import { describe, expect, it } from "vitest";

import {
  assoNameSchema,
  brandColorSchema,
  latitudeMicroDegSchema,
  LOGO_ALLOWED_EXTENSIONS,
  LOGO_ALLOWED_MIME_TYPES,
  LOGO_MAX_BYTES,
  logoPathSchema,
  longitudeMicroDegSchema,
  PUBLIC_SETTINGS_FIELDS,
  settingsUpdateSchema,
} from "../../src/schemas/settings.js";

// ─────────────────────────────────────────────────────────────────────────────
// I. Couverture core (M10-05, cas 33 du plan) — schémas Zod des options
//    générales. Les bornes viennent du fichier `settings.ts` lui-même (ADR-04) :
//    ce test asservit le comportement des schémas, pas une resaisie de leur
//    contenu documentaire.
// ─────────────────────────────────────────────────────────────────────────────

describe("brandColorSchema", () => {
  it("accepte #RRGGBB et normalise en majuscules", () => {
    expect(brandColorSchema.parse("#2e7d32")).toBe("#2E7D32");
    expect(brandColorSchema.parse("#2E7D32")).toBe("#2E7D32");
  });

  it("refuse la forme courte #ABC", () => {
    expect(brandColorSchema.safeParse("#ABC").success).toBe(false);
  });

  it("refuse le canal alpha #RRGGBBAA", () => {
    expect(brandColorSchema.safeParse("#2E7D3200").success).toBe(false);
  });

  it("refuse un caractère hors alphabet hexadécimal", () => {
    expect(brandColorSchema.safeParse("#GG0000").success).toBe(false);
  });

  it("refuse une chaîne sans dièse", () => {
    expect(brandColorSchema.safeParse("2E7D32").success).toBe(false);
  });
});

describe("logoPathSchema", () => {
  it("accepte un chemin relatif simple ou en sous-dossier, extension insensible à la casse", () => {
    expect(logoPathSchema.parse("logo.png")).toBe("logo.png");
    expect(logoPathSchema.parse("marque/logo-2026.svg")).toBe("marque/logo-2026.svg");
    expect(logoPathSchema.parse("logo.JPG")).toBe("logo.JPG");
  });

  it("refuse une remontée d'arborescence", () => {
    expect(logoPathSchema.safeParse("../secret.png").success).toBe(false);
  });

  it("refuse un chemin absolu", () => {
    expect(logoPathSchema.safeParse("/etc/logo.png").success).toBe(false);
  });

  it("refuse un fichier caché", () => {
    expect(logoPathSchema.safeParse(".hidden.png").success).toBe(false);
  });

  it("refuse une extension hors liste", () => {
    expect(logoPathSchema.safeParse("logo.txt").success).toBe(false);
  });

  it("refuse un séparateur antislash", () => {
    expect(logoPathSchema.safeParse("dossier\\logo.png").success).toBe(false);
  });

  it("refuse la chaîne vide", () => {
    expect(logoPathSchema.safeParse("").success).toBe(false);
  });
});

describe("latitudeMicroDegSchema / longitudeMicroDegSchema", () => {
  it("accepte les bornes exactes", () => {
    expect(latitudeMicroDegSchema.parse(90_000_000)).toBe(90_000_000);
    expect(latitudeMicroDegSchema.parse(-90_000_000)).toBe(-90_000_000);
    expect(longitudeMicroDegSchema.parse(180_000_000)).toBe(180_000_000);
    expect(longitudeMicroDegSchema.parse(-180_000_000)).toBe(-180_000_000);
  });

  it("refuse un dépassement d'une unité de la borne latitude", () => {
    expect(latitudeMicroDegSchema.safeParse(90_000_001).success).toBe(false);
    expect(latitudeMicroDegSchema.safeParse(-90_000_001).success).toBe(false);
  });

  it("refuse un dépassement d'une unité de la borne longitude", () => {
    expect(longitudeMicroDegSchema.safeParse(180_000_001).success).toBe(false);
    expect(longitudeMicroDegSchema.safeParse(-180_000_001).success).toBe(false);
  });

  it("refuse une valeur non entière", () => {
    expect(latitudeMicroDegSchema.safeParse(45.5).success).toBe(false);
    expect(longitudeMicroDegSchema.safeParse(45.5).success).toBe(false);
  });
});

describe("assoNameSchema", () => {
  it("retire les espaces de bord (trim)", () => {
    expect(assoNameSchema.parse("  Brasserie du Coin  ")).toBe("Brasserie du Coin");
  });

  it("refuse une chaîne vide (ou uniquement des espaces)", () => {
    expect(assoNameSchema.safeParse("").success).toBe(false);
    expect(assoNameSchema.safeParse("   ").success).toBe(false);
  });

  it("accepte 120 caractères, refuse 121", () => {
    expect(assoNameSchema.safeParse("A".repeat(120)).success).toBe(true);
    expect(assoNameSchema.safeParse("A".repeat(121)).success).toBe(false);
  });
});

describe("settingsUpdateSchema", () => {
  it("est strict : un champ inconnu est rejeté", () => {
    const result = settingsUpdateSchema.safeParse({ assoName: "X", champInconnu: 1 });
    expect(result.success).toBe(false);
  });

  it("refuse le corps vide (au moins une option exigée)", () => {
    expect(settingsUpdateSchema.safeParse({}).success).toBe(false);
  });

  it("accepte un patch partiel valide", () => {
    const result = settingsUpdateSchema.safeParse({ assoName: "Brasserie du Coin" });
    expect(result.success).toBe(true);
  });

  it("accepte logoPath: null (effacement explicite)", () => {
    const result = settingsUpdateSchema.safeParse({ logoPath: null });
    expect(result.success).toBe(true);
  });
});

describe("constantes exportées", () => {
  it("LOGO_ALLOWED_MIME_TYPES", () => {
    expect(LOGO_ALLOWED_MIME_TYPES).toEqual(["image/png", "image/jpeg", "image/svg+xml"]);
  });

  it("LOGO_ALLOWED_EXTENSIONS", () => {
    expect(LOGO_ALLOWED_EXTENSIONS).toEqual([".png", ".jpg", ".jpeg", ".svg"]);
  });

  it("LOGO_MAX_BYTES === 1048576 (1 Mio)", () => {
    expect(LOGO_MAX_BYTES).toBe(1_048_576);
  });

  it("PUBLIC_SETTINGS_FIELDS = exactement les trois champs publics", () => {
    expect(PUBLIC_SETTINGS_FIELDS).toEqual(["assoName", "logoPath", "brandColor"]);
  });
});
