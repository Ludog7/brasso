/**
 * Identité de la brasserie affichée par le bandeau et l'écran de connexion
 * (M10-09 §B), lue sur la route **publique** bornée à trois champs (ADR-12 §2).
 *
 * Pourquoi la route publique et non `GET /api/settings` : le bandeau doit
 * s'afficher **avant** toute session (écran de connexion) et pour **tout**
 * compte, y compris un compte sans rôle à qui `options:read` serait refusé. Une
 * identité qui disparaît selon qui regarde n'est pas une identité.
 *
 * Deux comportements sont imposés par la DoD et portés ici :
 *
 * - **instance non configurée** → repli neutre, jamais un bandeau vide ni cassé ;
 * - **hors ligne** → l'identité *déjà connue* s'affiche sans attendre le réseau.
 *   Le cache mémoire de TanStack Query ne suffit pas : au rechargement d'une
 *   page hors ligne il est vide, et c'est précisément le cas d'usage (ADR-08,
 *   la tablette d'atelier qui redémarre sans wifi). On garde donc la dernière
 *   identité connue en `localStorage`, et elle amorce la requête.
 */

import type { PublicSettings } from "@brasso/core";
import { useQuery } from "@tanstack/react-query";

import { settingsApi } from "@/lib/api";

/** Nom affiché tant qu'aucun n'est configuré — le produit, pas un vide. */
export const FALLBACK_BRAND_NAME = "Brasso";

const STORAGE_KEY = "brasso.identity";

export const identityKeys = {
  public: ["settings", "public"] as const,
};

/** Identité résolue, prête à afficher : jamais de champ à trous. */
export interface BrandIdentity {
  name: string;
  /** URL du logo, ou `null` — l'absence de logo est un état normal. */
  logoUrl: string | null;
  /** `false` tant que l'instance n'a pas de nom : l'écran peut le signaler. */
  configured: boolean;
  /** `#RRGGBB` saisi en Apparence, ou `null` — consommé par la dérivation de thème (M10-11). */
  brandColor: string | null;
}

/**
 * Dernière identité connue. Toute erreur de lecture (mode privé, quota, JSON
 * corrompu) rend `undefined` : une identité de bandeau ne vaut pas un écran
 * blanc, et l'appel réseau reste la voie normale.
 *
 * Exportée : c'est aussi la source lue par le bootstrap de thème
 * (`features/theme/bootstrap.ts`) pour dériver `--brand*` **avant** le premier
 * rendu, hors ligne compris (ADR-14 §5) — sans dupliquer cette lecture.
 */
export function readStoredIdentity(): PublicSettings | undefined {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) {
      return undefined;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return undefined;
    }
    const { assoName, logoPath, brandColor } = parsed as Record<string, unknown>;
    return {
      assoName: typeof assoName === "string" ? assoName : null,
      logoPath: typeof logoPath === "string" ? logoPath : null,
      brandColor: typeof brandColor === "string" ? brandColor : null,
    };
  } catch {
    return undefined;
  }
}

function storeIdentity(settings: PublicSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Stockage indisponible : l'identité reste servie par le réseau. Un bandeau
    // qui perd sa mémoire de secours n'est pas un incident.
  }
}

/**
 * Identité publique de l'instance. `retry: false` : hors ligne, on ne fait pas
 * patienter un bandeau — la valeur mémorisée prend le relais immédiatement.
 */
export function usePublicIdentity() {
  return useQuery({
    queryKey: identityKeys.public,
    queryFn: async (): Promise<PublicSettings> => {
      const settings = await settingsApi.getPublic();
      storeIdentity(settings);
      return settings;
    },
    initialData: readStoredIdentity,
    // Sans cela, une `initialData` venue du stockage serait considérée fraîche
    // pendant `staleTime` et l'instance ne verrait jamais un changement de nom.
    initialDataUpdatedAt: 0,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** Projette la réponse publique sur ce que le bandeau sait afficher. */
export function resolveIdentity(settings: PublicSettings | undefined): BrandIdentity {
  const name = settings?.assoName?.trim();
  return {
    name: name === undefined || name === "" ? FALLBACK_BRAND_NAME : name,
    logoUrl: settings?.logoPath ? settingsApi.logoUrl(settings.logoPath) : null,
    configured: name !== undefined && name !== "",
    brandColor: settings?.brandColor ?? null,
  };
}

/** Identité prête à afficher — repli neutre compris. */
export function useBrandIdentity(): BrandIdentity {
  const query = usePublicIdentity();
  return resolveIdentity(query.data);
}
