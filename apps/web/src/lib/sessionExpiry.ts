/**
 * Signal « la session n'est plus acceptée par le serveur » (M10-09, ADR-13 §4).
 *
 * Le verrouillage par inactivité est **serveur** : l'échéance d'une session PIN
 * glisse de 10 minutes à chaque requête authentifiée (`pinSessionExpiry` dans
 * `core`). Le client ne le décide donc pas — il le **constate**, au premier 401
 * reçu alors qu'un utilisateur était en place.
 *
 * Pourquoi un émetteur plutôt qu'un appel direct au store depuis `lib/api.ts` :
 * le client HTTP est importé par toutes les fonctionnalités, et lui donner une
 * dépendance vers l'état d'application la leur donnerait à toutes. Ici, `api.ts`
 * ne connaît qu'une fonction de notification, et c'est la coquille qui décide
 * quoi en faire — afficher le sélecteur sans rien détruire de l'écran en cours.
 */

type Listener = () => void;

const listeners = new Set<Listener>();

/** Abonne un écouteur ; renvoie la fonction de désabonnement. */
export function onSessionExpired(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Signale une session refusée. Appelé par le client HTTP sur un 401 hors
 * `/auth/*` : sous `/auth`, un 401 signifie « pas (encore) connecté » ou « code
 * invalide », deux situations que l'écran concerné traite lui-même.
 */
export function notifySessionExpired(): void {
  for (const listener of listeners) {
    listener();
  }
}
