/**
 * Libellés FR du volet « Options générales » (M10-08).
 *
 * Les trois tables sont typées `Record<Role | Resource | Action, string>` sur les
 * unions de `@brasso/core` : ajouter une ressource à la matrice (ADR-13 pose
 * déjà `taches` et `agenda` pour M13) **casse la compilation du front** tant que
 * son libellé n'est pas écrit. C'est la seule façon d'éviter qu'un écran de
 * restitution affiche un jour une matrice incomplète en silence — et c'est
 * précisément le mode de défaillance de ce projet (#273/#274/#276).
 */

import type { Action, Resource, Role } from "@brasso/core";

/**
 * Libellés des rôles. `caisse` s'affiche « **Trésorier / Caisse** » (§9.2,
 * tranché le 2026-07-18) : le brief nomme le profil « trésorier », le code et la
 * base portent la clé `caisse`. Seul l'affichage change — **`Role.key` reste
 * `caisse`**, aucune migration, aucun impact RBAC. Les trois autres reprennent
 * le `label` du seed (`packages/db/seed/data/settings.ts`).
 */
export const ROLE_LABELS: Record<Role, string> = {
  admin: "Administrateur",
  brasseur: "Brasseur",
  caisse: "Trésorier / Caisse",
  rgpd: "Référent RGPD",
};

/** Libellés des ressources protégées, dans les mots des écrans qu'elles gardent. */
export const RESOURCE_LABELS: Record<Resource, string> = {
  recettes: "Recettes & brassins",
  stocks: "Stocks",
  membres: "Membres",
  transactions: "Transactions de caisse",
  mapping: "Mappings SKU",
  affichage: "Écrans d'affichage",
  parametres: "Comptes & paramètres",
  options: "Options générales",
  auditLog: "Journal d'audit",
};

/** Libellés des actions (CRUD + les deux actions RGPD de la §3.4). */
export const ACTION_LABELS: Record<Action, string> = {
  create: "Créer",
  read: "Lire",
  update: "Modifier",
  delete: "Supprimer",
  export: "Exporter",
  anonymize: "Anonymiser",
};

/** Cellule sans aucun droit — écrit en toutes lettres, jamais un tiret muet. */
export const NO_RIGHT_LABEL = "Aucun droit";
