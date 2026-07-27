import { describe, expect, it } from "vitest";

import { contrastRatio, hexToOklch } from "../../src/theme/color.js";

describe("hexToOklch — conversion sRGB → OKLCH (ADR-14 §2)", () => {
  // Valeurs de référence d'ADR-14 §3 : calculées avec le même algorithme
  // (transformation d'Ottosson) contre les jetons réels du thème. Elles servent
  // ici à valider la conversion elle-même, avant même la dérivation.
  it.each([
    ["#2E7D32", { l: 0.52, c: 0.135, h: 144 }],
    ["#F2C200", { l: 0.83, c: 0.17, h: 91 }],
    ["#1A237E", { l: 0.32, c: 0.151, h: 270 }],
    ["#5477B2", { l: 0.57, c: 0.1, h: 260 }],
  ] as const)("%s → oklch(%o) (±0.01)", (hex, expected) => {
    const result = hexToOklch(hex);
    expect(result.l).toBeCloseTo(expected.l, 2);
    expect(result.c).toBeCloseTo(expected.c, 2);
    expect(result.h).toBeCloseTo(expected.h, 0);
  });

  it("accepte la forme sans # initial", () => {
    expect(hexToOklch("2E7D32")).toEqual(hexToOklch("#2E7D32"));
  });

  it("est insensible à la casse", () => {
    expect(hexToOklch("#2e7d32")).toEqual(hexToOklch("#2E7D32"));
  });

  it.each(["#FFF", "#12345", "pas une couleur", "#GGGGGG"])(
    "rejette une entrée invalide : %s",
    (invalid) => {
      expect(() => hexToOklch(invalid)).toThrow();
    },
  );

  it("le noir et le blanc sont aux deux extrémités du gamut", () => {
    const black = hexToOklch("#000000");
    const white = hexToOklch("#FFFFFF");
    expect(black.l).toBeCloseTo(0, 1);
    expect(white.l).toBeCloseTo(1, 1);
  });
});

describe("contrastRatio — WCAG 2.1 (ADR-14 §2)", () => {
  it("noir sur blanc atteint le ratio maximal (21:1)", () => {
    expect(contrastRatio(hexToOklch("#000000"), hexToOklch("#FFFFFF"))).toBeCloseTo(21, 0);
  });

  it("une couleur contre elle-même donne un ratio de 1:1", () => {
    const color = hexToOklch("#2E7D32");
    expect(contrastRatio(color, color)).toBeCloseTo(1, 5);
  });

  it("est symétrique (l'ordre des arguments ne change pas le résultat)", () => {
    const a = hexToOklch("#2E7D32");
    const b = hexToOklch("#F2C200");
    expect(contrastRatio(a, b)).toBeCloseTo(contrastRatio(b, a), 10);
  });
});
