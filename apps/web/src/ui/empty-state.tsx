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
 *
 * **Aucun écran ne l'emploie encore, et c'est voulu.** Contrairement à
 * `LoadingState` / `ErrorState` — adoptés dès M10-07 parce que leur reprise est
 * une substitution à texte identique — l'adopter exige d'écrire, écran par
 * écran, *pourquoi* la liste est vide : « rien n'a encore été créé » ne se dit
 * pas comme « aucun résultat pour ce filtre ». Rédiger ces libellés est le point
 * A de la DoD de **M10-12 (#291)**, qui est bloqué sur cette primitive. Si tu
 * arrives ici depuis #291 : c'est ton point d'entrée, et `description` est
 * requis exprès pour t'obliger à répondre à la question.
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
