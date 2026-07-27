/**
 * Dérivation du thème depuis une couleur de marque — algorithme, seuils et
 * jetons fixés par ADR-14 §2/§3 (docs/adr/ADR-14-theme-clair-defaut-couleur-marque.md).
 * Implémentée ici (M10-11, #289) parce qu'ADR-14 l'exige « pure et testée », et
 * que le calcul est déterministe et réutilisable — donc `packages/core`, pas
 * `apps/web`.
 *
 * Trois jetons, trois rôles distincts (ADR-14 §2 — ne jamais les confondre) :
 * - `--brand` : la couleur saisie, **inchangée**. N'a pas de fonction ici : elle
 *   n'est pas dérivée, seulement recopiée par l'appelant.
 * - `--brand-foreground` (texte posé sur l'aplat) : choix **discret** entre
 *   `--background` et `--foreground` du thème, celui qui maximise le contraste.
 *   Aucune modulation — si les deux échouent l'AA texte, rien ne peut plus être
 *   ajusté (cas d'échec ADR-14 §4, ex. `#5477B2`).
 * - `--brand-accent` (élément d'interface sur le fond du thème) : `--brand`
 *   lui-même s'il atteint déjà 3:1 contre `--background`, sinon sa **seule
 *   luminosité** est modulée par pas de 0,01 (chroma et teinte figés) jusqu'au
 *   premier pas qui atteint 3:1.
 */

import { contrastRatio, type OklchColor } from "./color.js";

/** Seuil AA — texte courant (`--brand-foreground`). */
export const AA_TEXT_THRESHOLD = 4.5;
/** Seuil AA — grand texte et éléments d'interface (`--brand-accent`). */
export const AA_UI_THRESHOLD = 3;

const ACCENT_LIGHTNESS_STEP = 0.01;
/** Garde-fou de boucle : couvre tout l'intervalle [0, 1] par pas de 0,01. */
const MAX_ACCENT_STEPS = 100;

/** Fond et texte du thème courant — c'est contre eux que la marque se dérive. */
export interface ThemeSurface {
  background: OklchColor;
  foreground: OklchColor;
}

/**
 * Jetons `--background`/`--foreground` des deux thèmes (`apps/web/src/index.css`
 * `:root` / `.dark`). Recopiés ici en constantes car `packages/core` n'a pas
 * accès au CSS — ADR-14 §Conséquences l'assume explicitement et prévient du
 * risque : si `index.css` change ces valeurs, celles-ci doivent être mises à
 * jour à la main. Un test côté `apps/web` (qui lit le CSS réel, comme
 * `theme-contrast.test.ts`) asservit cette synchronisation.
 */
export const LIGHT_SURFACE: ThemeSurface = {
  background: { l: 0.99, c: 0, h: 0 },
  foreground: { l: 0.16, c: 0.01, h: 260 },
};

export const DARK_SURFACE: ThemeSurface = {
  background: { l: 0.16, c: 0.012, h: 260 },
  foreground: { l: 0.97, c: 0.003, h: 260 },
};

export interface BrandForegroundResult {
  /** Lequel des deux jetons du thème a été retenu. */
  source: "background" | "foreground";
  color: OklchColor;
  ratio: number;
  /** `false` → cas d'échec ADR-14 §4 : afficher le ratio, avertir, ne jamais bloquer. */
  meetsTextAA: boolean;
}

/**
 * `--brand-foreground` : celui de `background`/`foreground` qui maximise le
 * ratio contre `brand`. Choix discret, sans modulation — voir le commentaire
 * de tête du fichier.
 */
export function deriveBrandForeground(
  brand: OklchColor,
  surface: ThemeSurface,
): BrandForegroundResult {
  const backgroundRatio = contrastRatio(brand, surface.background);
  const foregroundRatio = contrastRatio(brand, surface.foreground);
  const useForeground = foregroundRatio > backgroundRatio;
  const ratio = useForeground ? foregroundRatio : backgroundRatio;
  return {
    source: useForeground ? "foreground" : "background",
    color: useForeground ? surface.foreground : surface.background,
    ratio,
    meetsTextAA: ratio >= AA_TEXT_THRESHOLD,
  };
}

export interface BrandAccentResult {
  color: OklchColor;
  ratio: number;
  /** Nombre de pas de 0,01 appliqués à la luminosité ; 0 si `brand` est resté intact. */
  steps: number;
}

/**
 * `--brand-accent` contre `--background` (jamais `--foreground` : c'est un
 * élément d'interface posé sur le fond du thème, pas du texte). Assombrit sur
 * fond clair, éclaircit sur fond sombre — direction fixée par la luminosité du
 * **fond**, pas celle de la marque (ADR-14 §2, cas miroirs #F2C200/#1A237E).
 */
export function deriveBrandAccent(brand: OklchColor, surface: ThemeSurface): BrandAccentResult {
  const baseRatio = contrastRatio(brand, surface.background);
  if (baseRatio >= AA_UI_THRESHOLD) {
    return { color: brand, ratio: baseRatio, steps: 0 };
  }

  const darken = surface.background.l >= 0.5;
  let color = brand;
  let ratio = baseRatio;
  let steps = 0;

  while (ratio < AA_UI_THRESHOLD && steps < MAX_ACCENT_STEPS) {
    steps += 1;
    const offset = steps * ACCENT_LIGHTNESS_STEP;
    const nextL = darken ? Math.max(0, brand.l - offset) : Math.min(1, brand.l + offset);
    color = { l: nextL, c: brand.c, h: brand.h };
    ratio = contrastRatio(color, surface.background);
    if (nextL <= 0 || nextL >= 1) break;
  }

  return { color, ratio, steps };
}

export type ContrastDirection = "lighten" | "darken";

/** Meilleur ratio atteignable pour `brand` (C, h figés) à une luminosité donnée. */
function bestRatioAtLightness(l: number, brand: OklchColor, surface: ThemeSurface): number {
  const candidate: OklchColor = { l, c: brand.c, h: brand.h };
  return Math.max(
    contrastRatio(candidate, surface.background),
    contrastRatio(candidate, surface.foreground),
  );
}

/**
 * Cas d'échec ADR-14 §4, point 2 : « indique la direction utile — éclaircir
 * ou assombrir ». Sonde le ratio à ±0,05 de luminosité (C, h figés, comme
 * `deriveBrandAccent`) et retient la direction qui l'améliore le plus — pas
 * une constante de bande de mi-luminosité, qui daterait mal si les jetons
 * `--background`/`--foreground` changent.
 */
export function suggestContrastDirection(
  brand: OklchColor,
  surface: ThemeSurface,
): ContrastDirection {
  const probe = 0.05;
  const lighter = bestRatioAtLightness(Math.min(1, brand.l + probe), brand, surface);
  const darker = bestRatioAtLightness(Math.max(0, brand.l - probe), brand, surface);
  return lighter >= darker ? "lighten" : "darken";
}

export interface DerivedBrandTokens {
  brand: OklchColor;
  brandForeground: BrandForegroundResult;
  brandAccent: BrandAccentResult;
}

/** Les trois jetons dérivés pour un thème donné — point d'entrée unique côté `apps/web`. */
export function deriveBrandTokens(brand: OklchColor, surface: ThemeSurface): DerivedBrandTokens {
  return {
    brand,
    brandForeground: deriveBrandForeground(brand, surface),
    brandAccent: deriveBrandAccent(brand, surface),
  };
}
