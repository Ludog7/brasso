import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Le store applique la classe `.dark` **dans l'initialiseur** de `create()`,
// donc dès son premier import (M10-11, §D — pas de flash). Pour tester l'état
// initial selon ce qui est déjà en `localStorage`, il faut réimporter le
// module à chaud (`vi.resetModules`) après avoir posé le stockage — un import
// statique ne rejouerait pas l'initialisation.

async function importFreshStore() {
  vi.resetModules();
  return import("@/features/theme/store");
}

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.classList.remove("dark");
});

afterEach(() => {
  window.localStorage.clear();
  document.documentElement.classList.remove("dark");
});

describe("useThemeStore — préférence par poste (ADR-14 §5)", () => {
  it("défaut clair quand rien n'est mémorisé", async () => {
    const { useThemeStore } = await importFreshStore();
    expect(useThemeStore.getState().mode).toBe("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });

  it("retrouve le sombre déjà mémorisé, AVANT même tout rendu (posé par le seul import)", async () => {
    window.localStorage.setItem("brasso.theme", "dark");
    const { useThemeStore } = await importFreshStore();
    expect(useThemeStore.getState().mode).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });

  it("une valeur mémorisée ni 'light' ni 'dark' retombe sur le défaut clair", async () => {
    window.localStorage.setItem("brasso.theme", "corrompu");
    const { useThemeStore } = await importFreshStore();
    expect(useThemeStore.getState().mode).toBe("light");
  });

  it("setMode('dark') applique la classe et persiste immédiatement", async () => {
    const { useThemeStore } = await importFreshStore();
    useThemeStore.getState().setMode("dark");

    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(window.localStorage.getItem("brasso.theme")).toBe("dark");
    expect(useThemeStore.getState().mode).toBe("dark");
  });

  it("setMode('light') retire la classe et persiste", async () => {
    const { useThemeStore } = await importFreshStore();
    useThemeStore.getState().setMode("dark");
    useThemeStore.getState().setMode("light");

    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(window.localStorage.getItem("brasso.theme")).toBe("light");
  });

  it("un `localStorage` indisponible ne fait pas échouer la bascule (survit à la session en cours)", async () => {
    const { useThemeStore } = await importFreshStore();
    const spy = vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("quota dépassé");
    });

    expect(() => useThemeStore.getState().setMode("dark")).not.toThrow();
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    spy.mockRestore();
  });
});
