/**
 * Tient `--brand*` à jour après l'amorçage (`bootstrap.ts`) : rejoue la
 * dérivation quand la couleur de marque arrive du réseau (si elle diverge de
 * la valeur mémorisée) et quand le mode clair/sombre change en direct depuis
 * les Options — sans recharger la page (§A du ticket).
 *
 * Monté une fois, près de la racine (`App.tsx`), au même niveau que
 * `useBrandIdentity` : l'identité et sa couleur doivent être connues avant
 * toute session (écran de connexion compris).
 */

import { useEffect } from "react";

import { usePublicIdentity } from "@/features/shell/identity";

import { applyBrandTokens } from "./brandTokens";
import { useThemeStore } from "./store";

export function useSyncBrandTokens(): void {
  const mode = useThemeStore((s) => s.mode);
  const identity = usePublicIdentity();
  const brandColor = identity.data?.brandColor ?? null;

  useEffect(() => {
    applyBrandTokens(brandColor, mode);
  }, [brandColor, mode]);
}
