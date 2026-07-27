import { describe, expect, it } from "vitest";

import {
  AA_TEXT_THRESHOLD,
  AA_UI_THRESHOLD,
  DARK_SURFACE,
  deriveBrandAccent,
  deriveBrandForeground,
  deriveBrandTokens,
  LIGHT_SURFACE,
  suggestContrastDirection,
} from "../../src/theme/brand.js";
import { contrastRatio, hexToOklch } from "../../src/theme/color.js";

// Les quatre couleurs de référence d'ADR-14 §3 — opposables : ce fichier doit
// retrouver leurs chiffres (tolérance ±0,05 sur les ratios, l'ADR les affiche
// arrondis à 2 décimales sur des valeurs oklch elles-mêmes arrondies).

describe("deriveBrandForeground — choix discret background/foreground (ADR-14 §2)", () => {
  it("cas nominal #2E7D32 : clair choisit --background (4,98:1)", () => {
    const result = deriveBrandForeground(hexToOklch("#2E7D32"), LIGHT_SURFACE);
    expect(result.source).toBe("background");
    expect(result.ratio).toBeCloseTo(4.98, 1);
    expect(result.meetsTextAA).toBe(true);
  });

  it("cas nominal #2E7D32 : sombre choisit --foreground (4,70:1)", () => {
    const result = deriveBrandForeground(hexToOklch("#2E7D32"), DARK_SURFACE);
    expect(result.source).toBe("foreground");
    expect(result.ratio).toBeCloseTo(4.7, 1);
    expect(result.meetsTextAA).toBe(true);
  });

  it("cas d'ajustement #F2C200 : clair choisit --foreground (11,55:1)", () => {
    const result = deriveBrandForeground(hexToOklch("#F2C200"), LIGHT_SURFACE);
    expect(result.source).toBe("foreground");
    expect(result.ratio).toBeCloseTo(11.55, 0);
    expect(result.meetsTextAA).toBe(true);
  });

  it("cas d'ajustement #F2C200 : sombre choisit --background (11,55:1)", () => {
    const result = deriveBrandForeground(hexToOklch("#F2C200"), DARK_SURFACE);
    expect(result.source).toBe("background");
    expect(result.ratio).toBeCloseTo(11.55, 0);
    expect(result.meetsTextAA).toBe(true);
  });

  it("cas d'échec #5477B2 : ni clair ni sombre n'atteignent 4,5:1 (ADR-14 §4)", () => {
    const brand = hexToOklch("#5477B2");
    const clair = deriveBrandForeground(brand, LIGHT_SURFACE);
    const sombre = deriveBrandForeground(brand, DARK_SURFACE);

    expect(clair.ratio).toBeCloseTo(4.36, 0);
    expect(clair.meetsTextAA).toBe(false);
    expect(sombre.ratio).toBeCloseTo(4.33, 0);
    expect(sombre.meetsTextAA).toBe(false);

    // Aucune dérivation n'atteint le seuil texte — c'est le cas que §4 impose
    // d'avertir, jamais de bloquer l'enregistrement.
    expect(clair.ratio).toBeLessThan(AA_TEXT_THRESHOLD);
    expect(sombre.ratio).toBeLessThan(AA_TEXT_THRESHOLD);
  });

  it("choisit toujours le candidat de ratio le plus élevé", () => {
    const brand = hexToOklch("#5477B2");
    const result = deriveBrandForeground(brand, LIGHT_SURFACE);
    const bg = contrastRatio(brand, LIGHT_SURFACE.background);
    const fg = contrastRatio(brand, LIGHT_SURFACE.foreground);
    expect(result.ratio).toBeCloseTo(Math.max(bg, fg), 5);
  });
});

describe("deriveBrandAccent — modulation de luminosité (ADR-14 §2)", () => {
  it("#2E7D32 clair : déjà ≥ 3:1, reste intact", () => {
    const result = deriveBrandAccent(hexToOklch("#2E7D32"), LIGHT_SURFACE);
    expect(result.steps).toBe(0);
    expect(result.ratio).toBeCloseTo(4.98, 1);
    expect(result.color).toEqual(hexToOklch("#2E7D32"));
  });

  it("#2E7D32 sombre : déjà ≥ 3:1, reste intact (3,79:1)", () => {
    const result = deriveBrandAccent(hexToOklch("#2E7D32"), DARK_SURFACE);
    expect(result.steps).toBe(0);
    expect(result.ratio).toBeCloseTo(3.79, 1);
  });

  it("cas d'ajustement #F2C200 clair : assombrit de 18 pas, L 0,83 → 0,65 (3,13:1)", () => {
    const result = deriveBrandAccent(hexToOklch("#F2C200"), LIGHT_SURFACE);
    expect(result.steps).toBe(18);
    expect(result.color.l).toBeCloseTo(0.65, 1);
    expect(result.ratio).toBeGreaterThanOrEqual(AA_UI_THRESHOLD);
    expect(result.ratio).toBeCloseTo(3.13, 0);
    // Chroma et teinte figés — seule la luminosité a bougé (ADR-14 §2).
    expect(result.color.c).toBeCloseTo(hexToOklch("#F2C200").c, 5);
    expect(result.color.h).toBeCloseTo(hexToOklch("#F2C200").h, 5);
  });

  it("#F2C200 sombre : déjà ≥ 3:1 (11,55:1), reste intact", () => {
    const result = deriveBrandAccent(hexToOklch("#F2C200"), DARK_SURFACE);
    expect(result.steps).toBe(0);
    expect(result.ratio).toBeCloseTo(11.55, 0);
  });

  it("cas miroir #1A237E clair : déjà ≥ 3:1 (12,87:1), reste intact", () => {
    const result = deriveBrandAccent(hexToOklch("#1A237E"), LIGHT_SURFACE);
    expect(result.steps).toBe(0);
    expect(result.ratio).toBeCloseTo(12.87, 1);
  });

  it("cas miroir #1A237E sombre : éclaircit de 18 pas, L 0,32 → 0,50 (3,13:1)", () => {
    const result = deriveBrandAccent(hexToOklch("#1A237E"), DARK_SURFACE);
    expect(result.steps).toBe(18);
    expect(result.color.l).toBeCloseTo(0.5, 1);
    expect(result.ratio).toBeGreaterThanOrEqual(AA_UI_THRESHOLD);
    expect(result.ratio).toBeCloseTo(3.13, 0);
  });

  it("la direction de modulation dépend du fond, pas de la marque", () => {
    // Une couleur déjà sombre (#1A237E, L≈0,32) doit malgré tout être
    // ÉCLAIRCIE en thème sombre (fond clair aurait dû l'assombrir) — la
    // preuve que la direction suit `surface.background`, jamais `brand.l`.
    const result = deriveBrandAccent(hexToOklch("#1A237E"), DARK_SURFACE);
    expect(result.color.l).toBeGreaterThan(hexToOklch("#1A237E").l);
  });
});

describe("suggestContrastDirection — cas d'échec, ADR-14 §4 point 2", () => {
  it("#5477B2 : suggère d'assombrir en thème clair, d'éclaircir en thème sombre (cas miroir)", () => {
    const brand = hexToOklch("#5477B2");
    expect(suggestContrastDirection(brand, LIGHT_SURFACE)).toBe("darken");
    expect(suggestContrastDirection(brand, DARK_SURFACE)).toBe("lighten");
  });
});

describe("deriveBrandTokens — assemblage des trois jetons", () => {
  it("expose brand inchangé, et les deux dérivés", () => {
    const brand = hexToOklch("#2E7D32");
    const tokens = deriveBrandTokens(brand, LIGHT_SURFACE);
    expect(tokens.brand).toEqual(brand);
    expect(tokens.brandForeground.source).toBe("background");
    expect(tokens.brandAccent.steps).toBe(0);
  });
});
