/**
 * Préférence de thème clair/sombre — **par poste**, pas par utilisateur
 * (ADR-14 §5). Stockée en `localStorage`, jamais en base : sur un poste
 * partagé où tous les rôles basculent par PIN (ADR-13), rattacher le thème au
 * compte repeindrait l'écran à chaque relève.
 *
 * La classe `.dark` est appliquée **dès la création du store** — donc dès son
 * premier import, avant tout rendu React — pour qu'aucun flash de thème
 * incorrect n'apparaisse (ADR-14 §5). C'est `main.tsx` qui garantit l'ordre en
 * l'important avant `createRoot(...).render(...)`.
 */

import { create } from "zustand";

export type ThemeMode = "light" | "dark";

const STORAGE_KEY = "brasso.theme";

/** Défaut ADR-14 §1 : clair, y compris quand rien n'est encore enregistré. */
function readStoredMode(): ThemeMode {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

function persistMode(mode: ThemeMode): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // Stockage indisponible : le thème reste appliqué pour la session en
    // cours, simplement pas retrouvé au prochain chargement.
  }
}

function applyModeClass(mode: ThemeMode): void {
  document.documentElement.classList.toggle("dark", mode === "dark");
}

interface ThemeState {
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
}

export const useThemeStore = create<ThemeState>((set) => {
  const initial = readStoredMode();
  // Effet de bord dans l'initialiseur (et non dans un `useEffect`) : c'est ce
  // qui rend la classe posée **avant** le premier rendu React, dès que ce
  // module est importé.
  applyModeClass(initial);
  return {
    mode: initial,
    setMode: (mode) => {
      applyModeClass(mode);
      persistMode(mode);
      set({ mode });
    },
  };
});
