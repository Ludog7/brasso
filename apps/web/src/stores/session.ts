import { create } from "zustand";

import type { AuthMethod, AuthSession, User } from "@/lib/api";

/**
 * État de session **UI** (Zustand) : instantané de l'utilisateur courant lu par
 * les gardes de route et le layout. TanStack Query reste la source des appels
 * réseau (`/auth/*`) qui alimentent ce store.
 *
 * `locked` (M10-09) matérialise le **verrouillage automatique** d'ADR-13 §4. Il
 * est délibérément distinct de `user: null` : une session verrouillée garde
 * l'utilisateur à l'écran et le travail en cours monté **derrière** la modale de
 * reprise, là où une déconnexion démonte tout. Perdre une saisie d'atelier parce
 * que le poste est resté dix minutes sans être touché serait exactement la
 * « perte de travail silencieuse » que le ticket interdit.
 */
interface SessionState {
  user: User | null;
  /** Niveau de preuve de la session en cours (ADR-13 §6). */
  authMethod: AuthMethod | null;
  /** Session refusée par le serveur (inactivité, expiration) — écran à reprendre. */
  locked: boolean;
  setUser: (user: User | null) => void;
  /** Pose la session complète (méthode d'authentification comprise) et lève le verrou. */
  setSession: (session: AuthSession | null) => void;
  /** Constate le refus du serveur : l'écran reste, la reprise est demandée. */
  lock: () => void;
  /** Lève le verrou sans toucher à la session (reprise résolue). */
  unlock: () => void;
  clear: () => void;
}

export const useSession = create<SessionState>((set) => ({
  user: null,
  authMethod: null,
  locked: false,
  setUser: (user) => set({ user, locked: false }),
  setSession: (session) =>
    set({
      user: session?.user ?? null,
      authMethod: session?.authMethod ?? null,
      locked: false,
    }),
  lock: () => set({ locked: true }),
  unlock: () => set({ locked: false }),
  clear: () => set({ user: null, authMethod: null, locked: false }),
}));
