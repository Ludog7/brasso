import { afterEach, describe, expect, it } from "vitest";

import { applyBrandTokens } from "@/features/theme/brandTokens";

function readVar(name: string): string {
  return document.documentElement.style.getPropertyValue(name);
}

/** Décompose `oklch(L C H)` posé par `applyBrandTokens` pour comparer les nombres, pas le texte. */
function parseOklchVar(value: string): [number, number, number] {
  const match = /oklch\(([\d.]+)\s+([\d.]+)\s+([\d.]+)\)/.exec(value);
  if (!match?.[1] || !match[2] || !match[3]) {
    throw new Error(`Valeur oklch() inattendue : ${value}`);
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

afterEach(() => {
  document.documentElement.style.removeProperty("--brand");
  document.documentElement.style.removeProperty("--brand-foreground");
  document.documentElement.style.removeProperty("--brand-accent");
});

describe("applyBrandTokens — pose les jetons dérivés en style inline (ADR-14 §2/§5)", () => {
  it("aucune couleur configurée → aucun jeton posé (repli neutre, pas d'aplat inventé)", () => {
    const result = applyBrandTokens(null, "light");

    expect(result).toBeNull();
    expect(readVar("--brand")).toBe("");
    expect(readVar("--brand-foreground")).toBe("");
    expect(readVar("--brand-accent")).toBe("");
  });

  it("retire les jetons déjà posés quand la couleur est effacée", () => {
    applyBrandTokens("#2E7D32", "light");
    expect(readVar("--brand")).not.toBe("");

    applyBrandTokens(null, "light");
    expect(readVar("--brand")).toBe("");
  });

  it("cas nominal #2E7D32 en thème clair : --brand inchangé, ratio ≈ 4,98:1, AA tenu", () => {
    const result = applyBrandTokens("#2E7D32", "light");

    const [l, c, h] = parseOklchVar(readVar("--brand"));
    expect(l).toBeCloseTo(0.52, 2);
    expect(c).toBeCloseTo(0.135, 2);
    expect(h).toBeCloseTo(144, 0);
    expect(result?.brandForegroundMeetsAA).toBe(true);
    expect(result?.brandForegroundRatio).toBeCloseTo(4.98, 1);
  });

  it("cas d'échec #5477B2 : ratio mesuré retourné, AA non tenu, aucun jeton omis pour autant", () => {
    const result = applyBrandTokens("#5477B2", "light");

    expect(result?.brandForegroundMeetsAA).toBe(false);
    expect(result?.brandForegroundRatio).toBeLessThan(4.5);
    // Même en échec AA, --brand-accent (seuil 3:1, jamais bloqué) est posé.
    expect(readVar("--brand-accent")).not.toBe("");
  });

  it("la même couleur dérive différemment selon le thème (recalcul par thème, ADR-14 §2)", () => {
    applyBrandTokens("#F2C200", "light");
    const lightAccent = readVar("--brand-accent");

    applyBrandTokens("#F2C200", "dark");
    const darkAccent = readVar("--brand-accent");

    expect(lightAccent).not.toBe(darkAccent);
  });

  it("--brand reste la couleur saisie, jamais modulée (rôle aplat, ADR-14 §2)", () => {
    // #F2C200 en clair force la modulation de --brand-accent (18 pas) : --brand
    // ne doit PAS suivre ce déplacement — même valeur qu'en thème sombre, où
    // aucune modulation n'a lieu.
    applyBrandTokens("#F2C200", "dark");
    const brandDark = parseOklchVar(readVar("--brand"));
    applyBrandTokens("#F2C200", "light");
    const brandLight = parseOklchVar(readVar("--brand"));

    expect(brandLight).toEqual(brandDark);
  });
});
