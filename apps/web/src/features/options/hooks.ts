/**
 * Accès aux options générales (M10-08) — une lecture, deux écritures.
 *
 * Les deux mutations renvoient la **vue complète** (l'API la sert en réponse du
 * `PATCH` comme du dépôt de logo) : on la pose directement en cache plutôt que
 * d'invalider et de refaire un aller-retour. L'écran d'options se rafraîchit
 * donc sans requête supplémentaire — ce qui compte sur une tablette d'atelier au
 * réseau incertain.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { settingsApi, type SettingsUpdateInput, type SettingsView } from "@/lib/api";

export const optionsKeys = {
  settings: ["settings"] as const,
};

export function useSettings(enabled = true) {
  return useQuery({
    queryKey: optionsKeys.settings,
    queryFn: () => settingsApi.get(),
    enabled,
  });
}

function useCacheSettings() {
  const qc = useQueryClient();
  return (view: SettingsView) => qc.setQueryData(optionsKeys.settings, view);
}

export function useUpdateSettings() {
  const cache = useCacheSettings();
  return useMutation({
    mutationFn: (input: SettingsUpdateInput) => settingsApi.update(input),
    onSuccess: cache,
  });
}

/** Dépôt du fichier de logo (M10-13) — multipart, borné côté serveur. */
export function useUploadLogo() {
  const cache = useCacheSettings();
  return useMutation({
    mutationFn: (file: File) => settingsApi.uploadLogo(file),
    onSuccess: cache,
  });
}
