/**
 * Sous-volet « Accès » (M10-08 §B) — **restitution** de la matrice RBAC.
 *
 * Ce panneau ne contient **aucun contrôle de formulaire**, et l'absence est le
 * livrable : ni case à cocher grisée, ni interrupteur inerte, ni bouton
 * « bientôt ». §9.2 Q9 a tranché que la matrice n'est pas éditable — déplacer sa
 * source de vérité en base détruirait la garantie typée et le deny-by-default,
 * et un admin pourrait s'y retirer ses propres droits jusqu'à verrouiller
 * l'instance. Une case grisée serait la promesse d'une édition qu'on ne tiendra
 * pas : un écran qui ment sur ce qu'il permet est un défaut (ADR-12).
 *
 * La table affichée est **la** matrice appliquée par l'API — `RBAC_MATRIX` de
 * `@brasso/core`, lue et non recopiée (M10-08 l'y a fait descendre pour ça).
 */

import { RBAC_MATRIX, RESOURCES, type Role, ROLES } from "@brasso/core";

import { Callout } from "@/ui/callout";
import { Card, CardContent, CardDescription, CardHeader } from "@/ui/card";

import { ACTION_LABELS, NO_RIGHT_LABEL, RESOURCE_LABELS, ROLE_LABELS } from "./labels";

export function AccessPanel() {
  return (
    <Card>
      <CardHeader>
        <h2 id="options-access" className="text-xl font-semibold tracking-tight">
          Accès
        </h2>
        <CardDescription>Qui peut quoi, par rôle. Lecture seule.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Callout tone="neutral" density="compact">
          Cette matrice est la source de vérité du contrôle d'accès : l'API l'applique à chaque
          requête, et tout ce qui n'y figure pas est refusé. Elle n'évolue que par décision
          d'architecture (ADR) et ne se modifie pas depuis cet écran.
        </Callout>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">
              Droits accordés par ressource (lignes) et par rôle (colonnes)
            </caption>
            <thead>
              <tr className="text-left text-muted-foreground">
                <th scope="col" className="py-2 pr-4 font-medium">
                  Ressource
                </th>
                {ROLES.map((role) => (
                  <th key={role} scope="col" className="py-2 pr-4 font-medium">
                    {ROLE_LABELS[role]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {RESOURCES.map((resource) => (
                <tr key={resource} className="border-t border-border align-top">
                  <th scope="row" className="py-3 pr-4 text-left font-medium text-foreground">
                    {RESOURCE_LABELS[resource]}
                  </th>
                  {ROLES.map((role) => (
                    <td key={role} className="py-3 pr-4 text-muted-foreground">
                      {rightsLabel(resource, role)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * Droits d'une cellule, en toutes lettres.
 *
 * Une cellule vide s'écrit « Aucun droit » plutôt qu'un tiret : un tiret dans un
 * tableau de permissions se lit aussi bien « rien » que « non renseigné », et la
 * différence n'est pas mince quand on vérifie ce qu'un rôle peut faire.
 */
function rightsLabel(resource: (typeof RESOURCES)[number], role: Role): string {
  const actions = RBAC_MATRIX[resource][role];
  if (actions.length === 0) {
    return NO_RIGHT_LABEL;
  }
  return actions.map((action) => ACTION_LABELS[action]).join(" · ");
}
