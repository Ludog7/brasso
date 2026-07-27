/**
 * Libellés FR des rôles RBAC — **source unique** de l'affichage d'un rôle.
 *
 * Extrait du volet Options (M10-08) en M10-09 : le badge de l'utilisateur actif
 * affiche lui aussi les rôles, et deux tables de libellés auraient divergé au
 * premier ajout. Le point sensible est `caisse` → « **Trésorier / Caisse** »
 * (§9.2, tranché le 2026-07-18) : le brief nomme le profil « trésorier », le
 * code et la base portent la clé `caisse`. **Seul l'affichage change** —
 * `Role.key` reste `caisse`, aucune migration, aucun impact RBAC.
 *
 * La table est typée sur l'union `Role` de `@brasso/core` : ajouter un rôle à la
 * matrice casse la compilation tant que son libellé n'est pas écrit.
 */

import { isRole, type Role } from "@brasso/core";

export const ROLE_LABELS: Record<Role, string> = {
  admin: "Administrateur",
  brasseur: "Brasseur",
  caisse: "Trésorier / Caisse",
  rgpd: "Référent RGPD",
};

/**
 * Libellé d'une clé de rôle venue de la base.
 *
 * Les rôles stockés sont des chaînes libres : un rôle inconnu de la matrice est
 * rendu **tel quel** plutôt que masqué. Cacher un rôle qu'on ne sait pas nommer
 * donnerait un badge qui ment par omission sur ce que porte la session.
 */
export function roleLabel(key: string): string {
  return isRole(key) ? ROLE_LABELS[key] : key;
}
