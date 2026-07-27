import { type ReactNode, useEffect, useId, useRef } from "react";

/**
 * Coquille de modale accessible **partagée** : overlay, `role="dialog"` +
 * `aria-modal`, fermeture au clic-fond/Échap, focus initial sur le premier champ.
 * Cibles ≥ 48 px, mode sombre, zéro drag-and-drop (exigences UI §6). Utilisée par
 * les dialogues Stock (M5-07) et Membres (M6-09).
 */
export function DialogShell({
  title,
  description,
  onClose,
  busy = false,
  dismissible = true,
  children,
}: {
  title: string;
  description?: ReactNode;
  onClose: () => void;
  /** Empêche la fermeture pendant une requête en cours. */
  busy?: boolean;
  /**
   * Modale **sans échappatoire** (M10-09) : ni clic-fond, ni Échap. Distinct de
   * `busy`, qui décrit une attente passagère — ici, il n'y a rien derrière à
   * atteindre tant que la modale n'a pas été résolue. Sert à la reprise de
   * session verrouillée et au renouvellement de code imposé (ADR-13 §5), qu'un
   * appui sur Échap ne doit pas pouvoir contourner.
   */
  dismissible?: boolean;
  children: ReactNode;
}) {
  const closable = dismissible && !busy;
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Focus le premier champ interactif à l'ouverture (saisie immédiate).
    panelRef.current?.querySelector<HTMLElement>("input, select, textarea, button")?.focus();
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/70 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && closable) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && closable) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex w-full max-w-md flex-col gap-5 rounded-lg border border-border bg-background p-6 text-left shadow-xl"
      >
        <div className="flex flex-col gap-1">
          <h2 id={titleId} className="text-xl font-semibold">
            {title}
          </h2>
          {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {children}
      </div>
    </div>
  );
}
