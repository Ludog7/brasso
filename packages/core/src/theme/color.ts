/**
 * Conversion OKLCH ↔ sRGB et contraste WCAG 2.1 — le socle mathématique
 * d'ADR-14 (§2). Transformation d'Ottosson (OKLab ↔ sRGB linéaire) ; formule de
 * contraste `(L_clair + 0,05) / (L_sombre + 0,05)` sur la luminance relative
 * `0,2126·R + 0,7152·V + 0,0722·B`, calculée en linéaire.
 *
 * Ces fonctions sont **génériques** (aucune couleur de thème en dur) : c'est
 * `theme/brand.ts` qui leur passe les jetons `--background`/`--foreground`
 * réels. Un seul jeu de matrices, jamais recopié.
 */

export interface OklchColor {
  l: number;
  c: number;
  h: number;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** sRGB « gamma » (0–1) → linéaire. Inverse de {@link linearToGamma}. */
function gammaToLinear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

const HEX_PATTERN = /^#?([0-9a-f]{6})$/i;

/**
 * `#RRGGBB` → OKLCH. La forme d'entrée est déjà bornée par `brandColorSchema`
 * en amont ; cette fonction reste stricte (lève plutôt que de deviner) pour ne
 * jamais dériver silencieusement une couleur à partir d'une saisie corrompue.
 */
export function hexToOklch(hex: string): OklchColor {
  const match = HEX_PATTERN.exec(hex.trim());
  if (!match?.[1]) {
    throw new Error(`Couleur hexadécimale invalide : ${hex}`);
  }
  const value = Number.parseInt(match[1], 16);
  const r = gammaToLinear(((value >> 16) & 0xff) / 255);
  const g = gammaToLinear(((value >> 8) & 0xff) / 255);
  const b = gammaToLinear((value & 0xff) / 255);

  // Linéaire sRGB → LMS (Ottosson).
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;

  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);

  // LMS' → OKLab.
  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
  const a = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
  const bb = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;

  const c = Math.sqrt(a * a + bb * bb);
  let h = (Math.atan2(bb, a) * 180) / Math.PI;
  if (h < 0) h += 360;

  return { l: L, c, h };
}

/** OKLCH → sRGB linéaire (0–1, **clampé** au gamut). Inverse de {@link hexToOklch} sans repasser par le gamma. */
function oklchToLinearSrgb({ l, c, h }: OklchColor): [number, number, number] {
  const hRad = (h * Math.PI) / 180;
  const a = c * Math.cos(hRad);
  const b = c * Math.sin(hRad);

  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;

  const ll = l_ ** 3;
  const mm = m_ ** 3;
  const ss = s_ ** 3;

  const r = 4.0767416621 * ll - 3.3077115913 * mm + 0.2309699292 * ss;
  const g = -1.2684380046 * ll + 2.6097574011 * mm - 0.3413193965 * ss;
  const bl = -0.0041960863 * ll - 0.7034186147 * mm + 1.707614701 * ss;

  // Clampe au gamut : une couleur de marque saisie par un humain, ou décalée à
  // l'extrême par la modulation de `--brand-accent`, peut sortir du gamut sRGB
  // représentable. Un dépassement signale une couleur hors gamut, pas une
  // erreur de calcul à laisser se propager en NaN/valeurs négatives.
  return [clamp01(r), clamp01(g), clamp01(bl)];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Ratio de contraste WCAG 2.1 entre deux couleurs OKLCH, ≥ 1. */
export function contrastRatio(a: OklchColor, b: OklchColor): number {
  const la = relativeLuminance(oklchToLinearSrgb(a));
  const lb = relativeLuminance(oklchToLinearSrgb(b));
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}
