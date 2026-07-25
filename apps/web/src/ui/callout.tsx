import { cva, type VariantProps } from "class-variance-authority";
import { type HTMLAttributes, isValidElement, type ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * Encart d'avertissement / d'erreur — **primitive unique** (M10-07).
 *
 * Le motif `rounded-md border border-<ton>/40 bg-<ton>/10 text-<ton>` était
 * recopié à l'identique dans 9 écrans (avertissements) et 18 autres (erreurs).
 * Chaque recopie était une occasion de rater un ton, une densité, ou le wording
 * ADR-11 — ce ticket les remplace toutes par ce composant.
 *
 * Les tons dérivent des jetons sémantiques par modulation d'opacité, jamais de
 * la palette Tailwind brute (garde de #290), et chacun est mesuré sur son fond
 * réel — la teinte de son propre jeton — dans les deux thèmes
 * (`theme-contrast.test.ts`).
 */
const calloutVariants = cva("rounded-md border", {
  variants: {
    tone: {
      warning: "border-warning/40 bg-warning/10 text-warning",
      destructive: "border-destructive/40 bg-destructive/10 text-destructive",
      success: "border-success/40 bg-success/10 text-success",
      /** Ton d'attente : indicateur rendu sans alerte (seuil non franchi). */
      neutral: "border-border bg-muted/40 text-muted-foreground",
    },
    density: {
      compact: "px-3 py-2 text-sm",
      default: "px-4 py-3 text-sm",
    },
  },
  defaultVariants: { tone: "warning", density: "default" },
});

/**
 * Lexique proscrit par l'**ADR-11** sur les écrans pH / stabilisation /
 * carbonatation : un encart d'indicateur ne délivre jamais un verdict. Les
 * bornes de mot évitent les faux positifs (« validation » n'est pas « validé »).
 */
const ADR11_FORBIDDEN =
  /\b(conforme|conformes|conformité|sûr|sûre|sûrs|sécurisé|sécurisée|garanti|garantie|validé|validée|potable)\b/i;

/** Concatène les enfants textuels — seul matériau que le garde ADR-11 peut inspecter. */
function collectText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(" ");
  if (isValidElement<{ children?: ReactNode }>(node)) return collectText(node.props.children);
  return "";
}

export interface CalloutProps
  extends Omit<HTMLAttributes<HTMLDivElement>, "title">, VariantProps<typeof calloutVariants> {
  /**
   * Titre optionnel, rendu en tête et en gras.
   *
   * Masque volontairement l'attribut HTML `title` (l'infobulle native), qui n'a
   * aucun sens sur un encart : son texte est déjà visible, et une infobulle
   * n'est pas atteignable au doigt sur la tablette d'atelier.
   */
  title?: ReactNode;
  /**
   * Marque l'encart comme **indicateur ADR-11** (pH, stabilisation,
   * carbonatation) : son libellé est alors vérifié en développement contre le
   * lexique de verdict.
   *
   * Ne rend **pas** le disclaimer alimentaire : celui-ci est une obligation
   * d'**écran** (« disclaimer permanent sur les écrans concernés »), portée une
   * fois en pied de panneau via `FOOD_SAFETY_DISCLAIMER`. Le rendre ici le
   * dupliquerait sur les écrans qui le portent déjà.
   */
  indicator?: boolean;
}

export function Callout({
  className,
  tone,
  density,
  title,
  indicator = false,
  children,
  ...props
}: CalloutProps) {
  // Garde ADR-11 : signale au développeur un libellé de verdict, sans jamais
  // casser le rendu (un encart de sécurité alimentaire muet serait pire que mal
  // formulé). Compilé hors du bundle de production.
  if (import.meta.env.DEV && indicator) {
    const offending = ADR11_FORBIDDEN.exec(`${collectText(title)} ${collectText(children)}`);
    if (offending !== null) {
      console.error(
        `[ADR-11] Encart d'indicateur : le terme « ${offending[0]} » délivre un verdict. ` +
          "Reformuler en indicateur d'aide à la décision (jamais « conforme » ni « sûr »).",
      );
    }
  }

  return (
    <div className={cn(calloutVariants({ tone, density }), className)} {...props}>
      {title === undefined ? null : <p className="font-medium">{title}</p>}
      {children}
    </div>
  );
}

export { calloutVariants };
