import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { ApiError, authApi, type AuthSession } from "@/lib/api";
import { onSessionExpired } from "@/lib/sessionExpiry";
import { useSession } from "@/stores/session";

const ME_KEY = ["auth", "me"] as const;

/**
 * Amorçage de session : appelle `/auth/me` au démarrage. Un 401 signifie
 * simplement « non connecté » (pas une erreur) ; les autres échecs remontent.
 *
 * Depuis M10-09, la route rend aussi la **méthode d'authentification** (ADR-13
 * §6) : le bandeau doit pouvoir dire qu'une session PIN se referme sur
 * inactivité, ce qu'une session par mot de passe ne fait pas.
 */
export function useBootstrapSession() {
  const setSession = useSession((s) => s.setSession);
  return useQuery({
    queryKey: ME_KEY,
    queryFn: async (): Promise<AuthSession | null> => {
      try {
        const session = await authApi.me();
        setSession(session);
        return session;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setSession(null);
          return null;
        }
        throw err;
      }
    },
  });
}

export function useLogin() {
  const setUser = useSession((s) => s.setUser);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ email, password }: { email: string; password: string }) =>
      authApi.login(email, password),
    onSuccess: (user) => {
      setUser(user);
      qc.setQueryData(ME_KEY, { user, authMethod: "PASSWORD" } satisfies AuthSession);
    },
  });
}

export function useLogout() {
  const clear = useSession((s) => s.clear);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => authApi.logout(),
    onSuccess: () => {
      clear();
      qc.setQueryData(ME_KEY, null);
    },
  });
}

/**
 * Branche le **verrouillage automatique** (ADR-13 §4) : au premier 401 constaté
 * hors `/auth/*`, la session passe en `locked`. L'écran reste monté et la
 * reprise se demande par-dessus — on ne démonte rien, donc on ne perd rien.
 * Monté une seule fois, dans `App`.
 */
export function useSessionLockWatcher(): void {
  const lock = useSession((s) => s.lock);
  useEffect(() => onSessionExpired(lock), [lock]);
}

/**
 * Adopte la session ouverte par une bascule (ou un renouvellement) de PIN.
 *
 * L'invalidation globale n'est pas un excès de prudence : les écrans affichent
 * des données filtrées par rôle côté serveur, et l'arrivant n'a pas
 * nécessairement les droits du partant. Sans elle, la relève de poste laisserait
 * à l'écran des lignes que le nouveau venu n'a pas le droit de voir — qui
 * disparaîtraient au premier rafraîchissement, ce qui est pire que de ne jamais
 * les avoir montrées.
 */
export function useAdoptSession(): (session: AuthSession) => void {
  const setSession = useSession((s) => s.setSession);
  const qc = useQueryClient();
  return (session: AuthSession) => {
    setSession(session);
    qc.setQueryData(ME_KEY, session);
    void qc.invalidateQueries();
  };
}
