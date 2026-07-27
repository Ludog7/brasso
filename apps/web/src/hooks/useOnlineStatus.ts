/**
 * État de connexion du poste (`navigator.onLine` + événements `online`/`offline`).
 *
 * Vivait dans `features/day/hooks` depuis M4-08, où il n'alimentait que
 * l'indicateur d'atelier. Remonté ici en M10-09 : le bandeau global s'en sert
 * pour annoncer que la **bascule d'utilisateur est indisponible hors ligne**
 * (elle ré-authentifie auprès du serveur), et une coquille d'application ne
 * saurait dépendre du module Jour J. `features/day/hooks` le ré-exporte, les
 * appelants existants sont inchangés.
 *
 * Ce que le hook ne dit pas, et qu'il ne faut pas lui faire dire :
 * `navigator.onLine` atteste d'un lien réseau, **pas** de la joignabilité de
 * l'API. Il sert à ne pas proposer une action qu'on sait impossible ; il ne
 * remplace jamais le traitement de l'échec d'une requête.
 */

import { useSyncExternalStore } from "react";

function subscribeOnline(onChange: () => void): () => void {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

export function useOnlineStatus(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    // Rendu serveur / hors navigateur : on suppose connecté, l'échec de requête
    // reste le juge.
    () => true,
  );
}
