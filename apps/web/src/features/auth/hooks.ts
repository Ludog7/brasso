/**
 * Accès aux routes de bascule par PIN (M10-09, ADR-13).
 *
 * Les trois routes sont **non authentifiées** — elles s'exécutent avant qu'une
 * session existe. Aucune n'est mise en cache au-delà du sélecteur, et le PIN
 * saisi ne quitte jamais la mémoire du composant : il n'est ni stocké, ni
 * journalisé, ni placé dans une clé de requête.
 */

import { useMutation, useQuery } from "@tanstack/react-query";

import { type AuthSession, pinApi, type PinRenewalInput } from "@/lib/api";

export const pinKeys = {
  selectorUsers: ["auth", "pin", "users"] as const,
};

/**
 * Comptes du sélecteur. `enabled` reste piloté par l'appelant : hors ligne, on
 * n'interroge pas — la bascule est annoncée indisponible, pas tentée puis ratée.
 *
 * `staleTime` court : la liste change quand quelqu'un pose ou efface un PIN,
 * et le sélecteur est justement l'écran où l'on découvrirait l'oubli.
 */
export function usePinSelectorUsers(enabled = true) {
  return useQuery({
    queryKey: pinKeys.selectorUsers,
    queryFn: () => pinApi.selectorUsers(),
    enabled,
    staleTime: 30_000,
    retry: false,
  });
}

/** Bascule d'utilisateur. L'adoption de la session est laissée à l'appelant. */
export function useSwitchUser() {
  return useMutation({
    mutationFn: ({ userId, pin }: { userId: string; pin: string }) => pinApi.switch(userId, pin),
  });
}

/** Renouvellement imposé (ADR-13 §5) — seule voie qui ouvre la session. */
export function useRenewPin() {
  return useMutation({
    mutationFn: (input: PinRenewalInput): Promise<AuthSession> => pinApi.renew(input),
  });
}
