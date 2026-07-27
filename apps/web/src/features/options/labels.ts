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

import type { Action, Resource } from "@brasso/core";

/**
 * Libellés des rôles — **réexportés** depuis `@/lib/roles`, qui en est la source
 * unique depuis M10-09 : le badge de l'utilisateur actif les affiche lui aussi,
 * et deux tables auraient divergé au premier ajout. C'est là que vit le libellé
 * « Trésorier / Caisse » et l'explication de pourquoi la clé, elle, ne bouge pas.
 */
export { ROLE_LABELS } from "@/lib/roles";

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
