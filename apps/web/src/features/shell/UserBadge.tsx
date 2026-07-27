/**
 * Badge de l'utilisateur actif (M10-09 §C) — **permanent**, sur tous les écrans
 * authentifiés, Jour J plein écran compris.
 *
 * C'est le composant qui répond à la question « sous quel compte suis-je en
 * train d'agir ? » sur un poste que trois personnes se partagent au cours d'un
 * brassage. Sans lui, la traçabilité produite par le RBAC est juste sur le
 * papier et fausse dans les faits : le deuxième arrivant travaille sous le
 * compte du premier sans jamais s'en apercevoir.
 *
 * Les rôles sont affichés avec leurs libellés (`@/lib/roles`) : `caisse` s'y lit
 * « Trésorier / Caisse ». Un compte **sans rôle** est dit tel quel — un badge
 * qui n'afficherait rien laisserait croire à un rendu incomplet.
 */

import type { User } from "@/lib/api";
import { roleLabel } from "@/lib/roles";
import { Badge } from "@/ui/badge";

export function UserBadge({ user, compact = false }: { user: User; compact?: boolean }) {
  const roles = user.roles.map(roleLabel);

  return (
    <div
      className="flex min-w-0 items-center gap-2"
      // Une seule étiquette pour l'ensemble : un lecteur d'écran annonce
      // « Connecté : X, Brasseur » d'un bloc, plutôt que des fragments épars.
      aria-label={`Connecté : ${user.displayName}${roles.length > 0 ? ` — ${roles.join(", ")}` : " — aucun rôle"}`}
    >
      <span className="truncate text-sm font-medium text-foreground">{user.displayName}</span>
      {compact ? null : (
        <div className="flex flex-wrap gap-1" aria-hidden="true">
          {roles.length > 0 ? (
            roles.map((label) => (
              <Badge key={label} tone="accent">
                {label}
              </Badge>
            ))
          ) : (
            <Badge tone="muted">Aucun rôle</Badge>
          )}
        </div>
      )}
    </div>
  );
}
