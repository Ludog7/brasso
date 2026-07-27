/**
 * Application des jetons `--brand`/`--brand-foreground`/`--brand-accent` au
 * document — la moitié « rendu » de la dérivation ADR-14 §2 (l'algorithme lui-
 * même vit dans `@brasso/core`, pur et testé contre les valeurs de référence).
 *
 * Pose en **style inline sur `<html>`** : ça l'emporte toujours sur les
 * défauts `:root` d'`index.css`, s'applique immédiatement (pas de classe à
 * attendre) et se recalcule aussi vite qu'un changement de thème ou de
 * couleur — exactement ce qu'exige ADR-14 §5 (pas de flash, application au
 * premier rendu).
 */

import {
  DARK_SURFACE,
  deriveBrandTokens,
  hexToOklch,
  LIGHT_SURFACE,
  type OklchColor,
} from "@brasso/core";

import type { ThemeMode } from "./store";

const VAR_BRAND = "--brand";
const VAR_BRAND_FOREGROUND = "--brand-foreground";
const VAR_BRAND_ACCENT = "--brand-accent";

function formatOklch({ l, c, h }: OklchColor): string {
  return `oklch(${l} ${c} ${h})`;
}

/** Résultat exposé à l'UI (sous-volet Apparence) pour le wording ADR-14 §4. */
export interface AppliedBrandTokens {
  brandForegroundRatio: number;
  brandForegroundMeetsAA: boolean;
}

/**
 * Dérive et pose les trois jetons pour le thème courant, ou les retire si
 * aucune couleur n'est configurée (repli neutre — aucun aplat inventé).
 * Idempotente et bon marché : peut être rappelée à chaque changement de
 * thème ou de couleur sans se soucier de « diff » l'état précédent.
 */
export function applyBrandTokens(
  brandColor: string | null,
  mode: ThemeMode,
): AppliedBrandTokens | null {
  const root = document.documentElement.style;

  if (brandColor === null) {
    root.removeProperty(VAR_BRAND);
    root.removeProperty(VAR_BRAND_FOREGROUND);
    root.removeProperty(VAR_BRAND_ACCENT);
    return null;
  }

  const surface = mode === "dark" ? DARK_SURFACE : LIGHT_SURFACE;
  const brand = hexToOklch(brandColor);
  const tokens = deriveBrandTokens(brand, surface);

  root.setProperty(VAR_BRAND, formatOklch(tokens.brand));
  root.setProperty(VAR_BRAND_FOREGROUND, formatOklch(tokens.brandForeground.color));
  root.setProperty(VAR_BRAND_ACCENT, formatOklch(tokens.brandAccent.color));

  return {
    brandForegroundRatio: tokens.brandForeground.ratio,
    brandForegroundMeetsAA: tokens.brandForeground.meetsTextAA,
  };
}
