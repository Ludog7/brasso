import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ADR-14 §5/§D : le thème (mode + couleur de marque) doit être posé **avant**
// tout rendu, depuis le stockage local seul — jamais en attendant une réponse
// réseau. On rejoue l'amorçage à chaud (`vi.resetModules`) pour vérifier que
// `bootstrapTheme()` seul, sans aucune requête, pose déjà les jetons attendus.

async function importFreshBootstrap() {
  vi.resetModules();
  return import("@/features/theme/bootstrap");
}

function readVar(name: string): string {
  return document.documentElement.style.getPropertyValue(name);
}

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.classList.remove("dark");
  document.documentElement.style.removeProperty("--brand");
  document.documentElement.style.removeProperty("--brand-foreground");
  document.documentElement.style.removeProperty("--brand-accent");
});

afterEach(() => {
  window.localStorage.clear();
  document.documentElement.classList.remove("dark");
  document.documentElement.style.removeProperty("--brand");
  document.documentElement.style.removeProperty("--brand-foreground");
  document.documentElement.style.removeProperty("--brand-accent");
});

describe("bootstrapTheme — sans flash, hors ligne (ADR-14 §5/§D)", () => {
  it("instance neuve (rien de mémorisé) : thème clair, aucun jeton de marque", async () => {
    const { bootstrapTheme } = await importFreshBootstrap();
    bootstrapTheme();

    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(readVar("--brand")).toBe("");
  });

  it("mode sombre mémorisé : la classe est posée sans attendre le réseau", async () => {
    window.localStorage.setItem("brasso.theme", "dark");
    const { bootstrapTheme } = await importFreshBootstrap();
    bootstrapTheme();

    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });

  it("identité mémorisée avec couleur de marque : --brand posé depuis le cache seul, hors ligne", async () => {
    window.localStorage.setItem(
      "brasso.identity",
      JSON.stringify({ assoName: "Brasserie du Coin", logoPath: null, brandColor: "#2E7D32" }),
    );
    const { bootstrapTheme } = await importFreshBootstrap();
    bootstrapTheme();

    expect(readVar("--brand")).not.toBe("");
  });

  it("dérive contre le bon thème : mode sombre mémorisé change le résultat de la dérivation", async () => {
    window.localStorage.setItem(
      "brasso.identity",
      JSON.stringify({ assoName: "Brasserie du Coin", logoPath: null, brandColor: "#F2C200" }),
    );

    window.localStorage.setItem("brasso.theme", "light");
    let mod = await importFreshBootstrap();
    mod.bootstrapTheme();
    const accentLight = readVar("--brand-accent");

    window.localStorage.setItem("brasso.theme", "dark");
    mod = await importFreshBootstrap();
    mod.bootstrapTheme();
    const accentDark = readVar("--brand-accent");

    expect(accentLight).not.toBe(accentDark);
  });
});
