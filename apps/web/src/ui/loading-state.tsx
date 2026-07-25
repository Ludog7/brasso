import { Loader2 } from "lucide-react";

import { cn } from "@/lib/utils";

export interface LoadingStateProps {
  /**
   * Ce qui charge, au singulier de l'objet attendu (« Chargement des recettes… »).
   * **Requis** : un « Chargement… » nu ne dit pas à l'utilisateur de l'atelier
   * si l'écran attend ses données ou s'est figé.
   */
  label: string;
  className?: string;
}

/**
 * État de **chargement** d'une liste ou d'une section (M10-07).
 *
 * `role="status"` (donc `aria-live="polite"`) : le lecteur d'écran annonce
 * l'attente sans interrompre. Le sablier est décoratif — le texte porte le sens.
 */
export function LoadingState({ label, className }: LoadingStateProps) {
  return (
    <div
      role="status"
      className={cn("flex items-center gap-3 py-12 text-muted-foreground", className)}
    >
      <Loader2 className="size-6 animate-spin" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}
