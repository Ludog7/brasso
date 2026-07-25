/**
 * Schémas Zod du module `settings` (M10-05) — options générales de l'instance.
 * Les formes vivent dans `@brasso/core` (ADR-04) : l'API et l'écran d'options
 * appliquent les mêmes bornes. Ce fichier ne fait que les re-exporter sous le
 * nom attendu par les routes, comme le module `mapping` (M7-04).
 */

import { settingsUpdateSchema } from "@brasso/core";
import type { z } from "zod";

/** Corps de `PATCH /api/settings` — partiel, `.strict()`, au moins un champ. */
export const settingsUpdateBody = settingsUpdateSchema;
export type SettingsUpdateBody = z.infer<typeof settingsUpdateBody>;
