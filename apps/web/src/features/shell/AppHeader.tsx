/**
 * Bandeau **unique** de l'application (M10-09 §A).
 *
 * `AppShell` et `HomePage` portaient chacun le leur — même structure, deux
 * copies. Deux bandeaux à faire évoluer là où il devrait y en avoir un, c'est la
 * dette que #290 venait de payer sur les couleurs : livrer l'identité sans
 * traiter la duplication l'aurait appliquée à un écran sur deux. Il n'y a
 * désormais qu'un composant, et `HomePage` passe par `AppShell` comme les
 * autres écrans.
 *
 * Ce qu'il porte, dans cet ordre : l'identité de la brasserie (qui ?), le badge
 * de l'utilisateur actif (moi, sous quel compte ?), la bascule (relève de
 * poste), la déconnexion.
 *
 * Le filet supérieur (M10-11, ADR-14 §2/§6) porte l'aplat `--brand` — la seule
 * surface de ce bandeau où la couleur de marque s'affiche, sans texte posé
 * dessus : aucun contraste à garantir, l'aplat seul suffit à « appliquer la
 * marque au bandeau ». Absent tant qu'aucune couleur n'est configurée
 * (`--brand` retombe alors sur `transparent`, cf. index.css).
 */

import { Loader2, LogOut } from "lucide-react";

import { useBrandIdentity } from "@/features/shell/identity";
import { useLogout } from "@/hooks/useAuth";
import { useSession } from "@/stores/session";
import { Button } from "@/ui/button";

import { BrandIdentity } from "./BrandIdentity";
import { SwitchUserButton } from "./SwitchUserButton";
import { UserBadge } from "./UserBadge";

export function AppHeader() {
  const user = useSession((s) => s.user);
  const logout = useLogout();
  const identity = useBrandIdentity();

  return (
    <header className="border-b border-border">
      {identity.brandColor !== null ? <div className="h-1 bg-brand" aria-hidden="true" /> : null}
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
        <BrandIdentity />
        <div className="flex flex-wrap items-center gap-3">
          {user ? <UserBadge user={user} /> : null}
          {user ? <SwitchUserButton /> : null}
          <Button variant="outline" onClick={() => logout.mutate()} disabled={logout.isPending}>
            {logout.isPending ? (
              <Loader2 className="size-5 animate-spin" aria-hidden="true" />
            ) : (
              <LogOut className="size-5" aria-hidden="true" />
            )}
            Déconnexion
          </Button>
        </div>
      </div>
    </header>
  );
}
