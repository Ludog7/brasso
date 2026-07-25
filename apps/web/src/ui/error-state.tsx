import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";

export interface ErrorStateProps {
  /** Ce qui a échoué, côté utilisateur (« Impossible de charger le stock. »). */
  message: string;
  /**
   * Relance du chargement. Omis quand il n'y a rien à retenter (donnée absente
   * plutôt qu'illisible) — un bouton « Réessayer » qui ne peut pas aboutir
   * transforme une erreur claire en boucle.
   */
  onRetry?: () => void;
  className?: string;
}

/**
 * État d'**erreur** de chargement d'une liste ou d'une section (M10-07).
 *
 * Périmètre : l'échec d'une lecture, avec sa relance. Une erreur de
 * **soumission** dans un formulaire n'est pas un état d'écran — elle se rend
 * avec `<Callout tone="destructive" role="alert">`, au plus près du champ.
 *
 * Le texte porte `text-destructive` — le jeton de rôle **texte**, mesuré AA sur
 * les surfaces de page dans les deux thèmes. Le jeton `--destructive-solid`
 * n'irait pas ici : il est fait pour être un fond, pas une encre (#312).
 */
export function ErrorState({ message, onRetry, className }: ErrorStateProps) {
  return (
    <div className={cn("flex flex-col items-start gap-3 py-12", className)}>
      <p role="alert" className="text-destructive">
        {message}
      </p>
      {onRetry === undefined ? null : (
        <Button variant="outline" onClick={onRetry}>
          Réessayer
        </Button>
      )}
    </div>
  );
}
