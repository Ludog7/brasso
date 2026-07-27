/**
 * Amorçage du thème **avant le premier rendu** (ADR-14 §5, §D du ticket) :
 * mode clair/sombre déjà posé par le seul import de `./store` (effet de bord
 * dans son initialiseur), puis couleur de marque dérivée depuis l'identité
 * **mémorisée** (`brasso.identity`, déjà écrite par `features/shell/identity`)
 * — jamais depuis le réseau, sans quoi un rechargement hors ligne afficherait
 * un aplat par défaut avant la réponse (ou jamais, hors ligne).
 *
 * Appelée une seule fois, en tête de `main.tsx`, avant `createRoot(...).render()`.
 */

import { readStoredIdentity } from "@/features/shell/identity";

import { applyBrandTokens } from "./brandTokens";
import { useThemeStore } from "./store";

export function bootstrapTheme(): void {
  const mode = useThemeStore.getState().mode;
  const cached = readStoredIdentity();
  applyBrandTokens(cached?.brandColor ?? null, mode);
}
