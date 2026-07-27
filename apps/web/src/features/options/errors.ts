/**
 * Traduction des refus de l'API en message d'écran (M10-08).
 *
 * Le module `settings` rédige déjà ses messages **en français et à destination de
 * l'admin** (« Fichier trop volumineux : 1024 Kio au maximum », « SVG refusé :
 * … »). Les relayer tels quels est délibéré : les réécrire ici créerait deux
 * formulations du même refus, et c'est celle du serveur qui énonce la borne
 * réellement appliquée.
 *
 * Deux cas échappent à cette règle, parce que le message serveur n'y apprend
 * rien à l'utilisateur : le refus RBAC (403) et la panne réseau.
 */

import { ApiError } from "@/lib/api";

export function optionsErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 0) {
      return "Serveur injoignable. Réessayez.";
    }
    if (error.status === 403) {
      return "Modification réservée à l'administration.";
    }
    // Les 5xx portent un message technique : on ne le montre pas.
    if (error.status < 500 && error.message.trim() !== "") {
      return error.message;
    }
  }
  return "Enregistrement impossible. Réessayez.";
}
