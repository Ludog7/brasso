/**
 * Déclencheur de la bascule d'utilisateur (M10-09 §D) — premier des « 2 clics ».
 *
 * Le bouton reste **présent hors ligne** : c'est la modale qui annonce alors
 * l'indisponibilité et n'ouvre aucun formulaire (§E). Le masquer aurait laissé
 * quelqu'un chercher une fonction qu'il a déjà vue, sans jamais lui dire
 * pourquoi elle a disparu.
 */

import { UserRoundCog } from "lucide-react";
import { useState } from "react";

import { SwitchUserDialog } from "@/features/auth/SwitchUserDialog";
import { Button } from "@/ui/button";

export function SwitchUserButton({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size={compact ? "icon" : "default"}
        onClick={() => setOpen(true)}
        aria-label={compact ? "Changer d'utilisateur" : undefined}
      >
        <UserRoundCog className="size-5" aria-hidden="true" />
        {compact ? null : "Changer d'utilisateur"}
      </Button>
      {open ? <SwitchUserDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}
