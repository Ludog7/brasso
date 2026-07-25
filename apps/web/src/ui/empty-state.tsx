import { type ReactNode } from "react";

import { Card, CardContent } from "@/ui/card";

export interface EmptyStateProps {
  /** Ce qu'on regarde — court, nominal (« Aucune recette »). */
  title: string;
  /**
   * Pourquoi c'est vide. **Requis** : un tableau vide sans un mot a l'air
   * cassé, et c'est le défaut que ce composant existe pour empêcher. Distinguer
   * « rien n'a encore été créé » de « aucun résultat pour ce filtre » est ce qui
   * évite à l'utilisateur de croire à une panne.
   */
  description: ReactNode;
  /**
   * La sortie : bouton ou lien qui remplit la liste. Optionnel — sur un écran
   * en lecture seule (droit RBAC absent), il n'y a honnêtement pas d'action à
   * proposer, et en inventer une serait pire que de n'en afficher aucune.
   */
  action?: ReactNode;
  className?: string;
}

/**
 * État **vide** d'une liste ou d'une section (M10-07).
 *
 * Porte sa propre surface encadrée : un état vide sans bord flotte dans la page
 * et se lit comme un raté de rendu. Pour l'imbriquer dans une surface qui en a
 * déjà une (corps de tableau), neutraliser via `className`.
 */
export function EmptyState({ title, description, action, className }: EmptyStateProps) {
  return (
    <Card className={className}>
      <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
        <p className="text-base font-medium text-foreground">{title}</p>
        <p className="max-w-prose text-sm text-muted-foreground">{description}</p>
        {action === undefined ? null : <div className="mt-1">{action}</div>}
      </CardContent>
    </Card>
  );
}
