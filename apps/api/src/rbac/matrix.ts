/**
 * Matrice RBAC de l'API — **ré-export** de `@brasso/core` (M10-08).
 *
 * Le contenu de la matrice vivait ici jusqu'à M10-08 ; il a été déplacé dans
 * `packages/core/src/rbac/matrix.ts` pour que le sous-volet « Accès » des
 * options le **restitue** sans le recopier (ADR-12, §9.2 Q9). Le déplacement
 * n'a rien changé aux cellules ni à la sémantique.
 *
 * Ce module est conservé pour deux raisons, pas par nostalgie :
 * - les routes et le plugin `rbac` continuent d'importer la matrice depuis le
 *   vocabulaire de l'API, sans qu'un changement d'organisation de `core` ne se
 *   propage à chaque module ;
 * - il marque que l'**autorité** reste ici : `core` publie la table, l'API est
 *   seule à s'en servir pour autoriser (deny-by-default). Le web ne fait que
 *   l'afficher et masquer ce qu'un rôle ne pourrait de toute façon pas exécuter.
 */

export type { Action, Resource, Role } from "@brasso/core";
export { ACTIONS, can, isRole, RBAC_MATRIX, RESOURCES, roleCan, ROLES } from "@brasso/core";
