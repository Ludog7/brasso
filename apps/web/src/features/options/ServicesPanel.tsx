/**
 * Sous-volet « Services » (M10-08 §C) — météo (Open-Meteo) et état des services
 * à secret.
 *
 * Deux invariants portent ce panneau :
 *
 * 1. **Aucun secret n'est affiché.** Les identifiants SMTP vivent en variables
 *    d'environnement (§9.2 Q7) ; l'API n'en publie qu'un booléen « configuré »,
 *    et cet écran n'en montre pas davantage. Il n'y a donc **aucun champ de
 *    saisie** pour ces services : les renseigner est un acte d'exploitation
 *    (`docs/RUNBOOKS.md`), pas de configuration applicative.
 *
 * 2. **Un service injoignable ne bloque aucun rendu** (offline-first). Cet écran
 *    ne contacte jamais Open-Meteo : il n'écrit que des coordonnées. Et si
 *    l'état d'un service ne peut pas être établi, il s'affiche « indisponible »
 *    au lieu de faire échouer le panneau — d'où `services` optionnel.
 */

import {
  degToMicroDeg,
  LATITUDE_MICRO_DEG_MAX,
  latitudeMicroDegSchema,
  LONGITUDE_MICRO_DEG_MAX,
  longitudeMicroDegSchema,
  microDegToDeg,
  type SettingsOptions,
  type SettingsServices,
} from "@brasso/core";
import { Loader2 } from "lucide-react";
import { type FormEvent, useState } from "react";

import type { SettingsUpdateInput } from "@/lib/api";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { Card, CardContent, CardDescription, CardHeader } from "@/ui/card";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";

import { optionsErrorMessage } from "./errors";
import { useUpdateSettings } from "./hooks";

/** Coordonnée saisie : absente (`null`), valide, ou refusée. */
type ParsedCoord = { ok: true; value: number | null } | { ok: false };

/** Borne de coordonnée, vue structurellement — `zod` n'est pas une dépendance du front. */
interface MicroDegBound {
  safeParse: (value: number) => { success: boolean };
}

/**
 * Degrés décimaux saisis → micro-degrés entiers (unité interne, M10-04).
 *
 * La virgule est acceptée comme séparateur décimal : c'est ce que produit le
 * pavé numérique d'une tablette en français, et refuser « 48,8566 » sur un écran
 * francophone serait un défaut, pas une rigueur.
 */
function parseCoord(raw: string, bound: MicroDegBound): ParsedCoord {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { ok: true, value: null };
  }
  const deg = Number(trimmed.replace(",", "."));
  if (!Number.isFinite(deg)) {
    return { ok: false };
  }
  const micro = degToMicroDeg(deg);
  return bound.safeParse(micro).success ? { ok: true, value: micro } : { ok: false };
}

/** Micro-degrés stockés → texte de saisie en degrés décimaux. */
function coordText(microDeg: number | null): string {
  return microDeg === null ? "" : String(microDegToDeg(microDeg));
}

export function ServicesPanel({
  options,
  services,
  canEdit,
}: {
  options: SettingsOptions;
  services: SettingsServices | undefined;
  canEdit: boolean;
}) {
  const update = useUpdateSettings();

  const [weatherEnabled, setWeatherEnabled] = useState(options.weatherEnabled);
  const [latitude, setLatitude] = useState(coordText(options.weatherLatitudeMicroDeg));
  const [longitude, setLongitude] = useState(coordText(options.weatherLongitudeMicroDeg));
  const [formError, setFormError] = useState<string | null>(null);

  const submit = (event: FormEvent): void => {
    event.preventDefault();

    const lat = parseCoord(latitude, latitudeMicroDegSchema);
    if (!lat.ok) {
      setFormError(
        `Latitude attendue en degrés décimaux, entre -${microDegToDeg(LATITUDE_MICRO_DEG_MAX)} et ${microDegToDeg(LATITUDE_MICRO_DEG_MAX)}.`,
      );
      return;
    }
    const lon = parseCoord(longitude, longitudeMicroDegSchema);
    if (!lon.ok) {
      setFormError(
        `Longitude attendue en degrés décimaux, entre -${microDegToDeg(LONGITUDE_MICRO_DEG_MAX)} et ${microDegToDeg(LONGITUDE_MICRO_DEG_MAX)}.`,
      );
      return;
    }

    // Même règle de cohérence que le service (400 SETTINGS_WEATHER_COORDINATES_
    // REQUIRED) : une météo activée sans coordonnées ne pourrait rien afficher,
    // la tuile serait masquée en silence et le réglage mentirait à l'écran.
    if (weatherEnabled && (lat.value === null || lon.value === null)) {
      setFormError("La météo exige une latitude et une longitude.");
      return;
    }

    const patch: SettingsUpdateInput = {};
    if (weatherEnabled !== options.weatherEnabled) {
      patch.weatherEnabled = weatherEnabled;
    }
    if (lat.value !== options.weatherLatitudeMicroDeg) {
      patch.weatherLatitudeMicroDeg = lat.value;
    }
    if (lon.value !== options.weatherLongitudeMicroDeg) {
      patch.weatherLongitudeMicroDeg = lon.value;
    }
    if (Object.keys(patch).length === 0) {
      setFormError("Aucune modification à enregistrer.");
      return;
    }

    setFormError(null);
    update.mutate(patch);
  };

  return (
    <Card>
      <CardHeader>
        <h2 id="options-services" className="text-xl font-semibold tracking-tight">
          Services
        </h2>
        <CardDescription>
          Services externes de l'instance. Un service indisponible n'empêche ni la saisie ni
          l'affichage du reste de l'application.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {canEdit ? (
          <form onSubmit={submit} className="flex flex-col gap-4">
            <label className="flex items-center gap-3 text-sm">
              <input
                type="checkbox"
                className="size-5"
                checked={weatherEnabled}
                onChange={(event) => setWeatherEnabled(event.target.checked)}
              />
              Activer la météo (Open-Meteo)
            </label>

            <div className="flex flex-wrap gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="options-latitude">Latitude (degrés décimaux)</Label>
                <Input
                  id="options-latitude"
                  inputMode="decimal"
                  className="w-48"
                  placeholder="48.8566"
                  value={latitude}
                  onChange={(event) => setLatitude(event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="options-longitude">Longitude (degrés décimaux)</Label>
                <Input
                  id="options-longitude"
                  inputMode="decimal"
                  className="w-48"
                  placeholder="2.3522"
                  value={longitude}
                  onChange={(event) => setLongitude(event.target.value)}
                />
              </div>
            </div>

            {formError !== null ? (
              <Callout tone="destructive" role="alert" density="compact">
                {formError}
              </Callout>
            ) : null}
            {update.isError ? (
              <Callout tone="destructive" role="alert" density="compact">
                {optionsErrorMessage(update.error)}
              </Callout>
            ) : null}
            {update.isSuccess && formError === null ? (
              <Callout tone="success" role="status" density="compact">
                Services enregistrés.
              </Callout>
            ) : null}

            <div>
              <Button type="submit" disabled={update.isPending}>
                {update.isPending ? (
                  <Loader2 className="size-5 animate-spin" aria-hidden="true" />
                ) : null}
                Enregistrer les services
              </Button>
            </div>
          </form>
        ) : (
          <dl className="flex flex-col gap-3 text-sm">
            <div className="flex flex-col gap-0.5">
              <dt className="text-muted-foreground">Météo (Open-Meteo)</dt>
              <dd className="text-foreground">
                {options.weatherEnabled ? "Activée" : "Désactivée"}
              </dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="text-muted-foreground">Coordonnées</dt>
              <dd className="text-foreground">
                {options.weatherLatitudeMicroDeg === null ||
                options.weatherLongitudeMicroDeg === null
                  ? "Non renseignées"
                  : `${microDegToDeg(options.weatherLatitudeMicroDeg)}, ${microDegToDeg(options.weatherLongitudeMicroDeg)}`}
              </dd>
            </div>
          </dl>
        )}

        <div className="flex flex-col gap-2 border-t border-border pt-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm font-medium text-foreground">Envoi d'e-mails (SMTP)</span>
            {services === undefined ? (
              <Badge tone="muted">État indisponible</Badge>
            ) : services.email.configured ? (
              <Badge tone="success">Configuré</Badge>
            ) : (
              <Badge tone="neutral">Non configuré</Badge>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            Les identifiants SMTP vivent en variables d'environnement : leur valeur n'est ni
            affichée ici, ni stockée en base. Seule leur présence est indiquée.
          </p>
          {services === undefined ? (
            <p className="text-sm text-muted-foreground">
              L'état du service n'a pas pu être établi ; le reste de l'écran reste utilisable.
            </p>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
