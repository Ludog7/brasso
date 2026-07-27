/**
 * Sous-volet « Apparence » (M10-08 §A) — nom de la brasserie, logo, couleur de
 * marque, et depuis M10-11 (#289) le thème clair/sombre.
 *
 * Les bornes de saisie viennent de `@brasso/core` (ADR-04) : ce sont exactement
 * celles que la route ré-applique. Un contrôle qui n'existerait qu'ici ne
 * contrôlerait rien ; un contrôle qui n'existerait que là-bas ferait perdre la
 * saisie à l'utilisateur.
 *
 * `canEdit` ne **désactive** rien : il fait disparaître le formulaire au profit
 * d'une restitution en lecture (§E). Un champ grisé laisse croire à une
 * permission manquante et invite à la réclamer ; l'absence dit la même chose
 * sans mentir sur ce qui viendra.
 *
 * Le thème, lui, échappe à `canEdit` : ADR-14 §5 en fait un réglage **de
 * poste**, pas du compte — sur un poste partagé où tous les rôles basculent
 * par PIN (ADR-13), c'est celui qui a les mains sur l'écran qui doit pouvoir le
 * régler, pas seulement l'admin.
 */

import {
  AA_TEXT_THRESHOLD,
  assoNameSchema,
  BRAND_COLOR_PATTERN,
  brandColorSchema,
  DARK_SURFACE,
  deriveBrandForeground,
  hexToOklch,
  LIGHT_SURFACE,
  LOGO_ALLOWED_EXTENSIONS,
  LOGO_ALLOWED_MIME_TYPES,
  LOGO_MAX_BYTES,
  type SettingsOptions,
  suggestContrastDirection,
} from "@brasso/core";
import { Loader2, Moon, Sun } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";

import { useThemeStore } from "@/features/theme/store";
import { settingsApi, type SettingsUpdateInput } from "@/lib/api";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { Card, CardContent, CardDescription, CardHeader } from "@/ui/card";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";

import { optionsErrorMessage } from "./errors";
import { useUpdateSettings, useUploadLogo } from "./hooks";

const ACCEPT = [...LOGO_ALLOWED_EXTENSIONS, ...LOGO_ALLOWED_MIME_TYPES].join(",");
const MAX_KIB = Math.round(LOGO_MAX_BYTES / 1024);

interface ContrastWarning {
  theme: "clair" | "sombre";
  ratio: number;
  direction: "lighten" | "darken";
}

/**
 * Aperçu **en direct** de la saisie, avant tout enregistrement (ADR-14 §C) :
 * les deux thèmes sont vérifiés, pas seulement celui de ce poste — c'est une
 * couleur d'organisation, vue depuis des postes aux thèmes différents.
 */
function contrastWarnings(color: string): ContrastWarning[] {
  if (!BRAND_COLOR_PATTERN.test(color)) return [];
  const brand = hexToOklch(color);
  const warnings: ContrastWarning[] = [];
  for (const [theme, surface] of [
    ["clair", LIGHT_SURFACE],
    ["sombre", DARK_SURFACE],
  ] as const) {
    const result = deriveBrandForeground(brand, surface);
    if (!result.meetsTextAA) {
      warnings.push({
        theme,
        ratio: result.ratio,
        direction: suggestContrastDirection(brand, surface),
      });
    }
  }
  return warnings;
}

const ratioFmt = new Intl.NumberFormat("fr-FR", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Bascule clair/sombre — réglage de poste (ADR-14 §5), pour tous les rôles. */
function ThemeToggle() {
  const mode = useThemeStore((s) => s.mode);
  const setMode = useThemeStore((s) => s.setMode);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-6">
      <div>
        <span className="text-sm font-medium text-foreground">Thème de cet écran</span>
        <p className="text-sm text-muted-foreground">
          Réglage de cet appareil, pas du compte — chaque poste garde le sien.
        </p>
      </div>
      <div className="flex gap-2" role="group" aria-label="Thème de cet écran">
        <Button
          type="button"
          variant={mode === "light" ? "default" : "outline"}
          aria-pressed={mode === "light"}
          onClick={() => setMode("light")}
        >
          <Sun className="size-5" aria-hidden="true" />
          Clair
        </Button>
        <Button
          type="button"
          variant={mode === "dark" ? "default" : "outline"}
          aria-pressed={mode === "dark"}
          onClick={() => setMode("dark")}
        >
          <Moon className="size-5" aria-hidden="true" />
          Sombre
        </Button>
      </div>
    </div>
  );
}

/**
 * Contrôle du fichier **avant** l'envoi : taille, puis extension.
 *
 * Ce n'est pas le contrôle qui protège — le serveur lit le type dans les octets
 * et coupe la réception au dépassement (M10-13). Celui-ci évite de faire monter
 * un fichier pour l'entendre refuser trente secondes plus tard sur une liaison
 * d'atelier. Le type MIME annoncé par le navigateur n'est pas décisif : il est
 * souvent vide pour un SVG selon le système.
 */
function localLogoError(file: File): string | null {
  if (file.size > LOGO_MAX_BYTES) {
    return `Fichier trop volumineux : ${MAX_KIB} Kio au maximum.`;
  }
  const name = file.name.toLowerCase();
  if (!LOGO_ALLOWED_EXTENSIONS.some((ext) => name.endsWith(ext))) {
    return `Format attendu : ${LOGO_ALLOWED_EXTENSIONS.join(", ")}.`;
  }
  return null;
}

export function AppearancePanel({
  options,
  canEdit,
}: {
  options: SettingsOptions;
  canEdit: boolean;
}) {
  const update = useUpdateSettings();
  const upload = useUploadLogo();

  const [name, setName] = useState(options.assoName ?? "");
  const [color, setColor] = useState(options.brandColor ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);

  // Aperçu live (ADR-14 §C) : recalculé à chaque frappe, avant tout envoi.
  const warnings = useMemo(() => contrastWarnings(color), [color]);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const patch: SettingsUpdateInput = {};

    if (name.trim() !== (options.assoName ?? "")) {
      const parsed = assoNameSchema.safeParse(name);
      if (!parsed.success) {
        setFormError("Nom de la brasserie obligatoire (120 caractères au plus).");
        return;
      }
      patch.assoName = parsed.data;
    }

    // Comparaison insensible à la casse : `<input type="color">` émet des
    // minuscules quand la base stocke des majuscules — sans quoi une ouverture
    // du sélecteur sans changement serait vue comme une modification.
    const nextColor = color.trim();
    if (nextColor.toUpperCase() !== (options.brandColor ?? "")) {
      if (nextColor === "") {
        patch.brandColor = null;
      } else {
        const parsed = brandColorSchema.safeParse(nextColor);
        if (!parsed.success) {
          setFormError("Couleur de marque attendue au format hexadécimal #RRGGBB.");
          return;
        }
        patch.brandColor = parsed.data;
      }
    }

    // L'API refuse un patch vide (400) et l'audit enregistrerait les champs
    // envoyés : on n'envoie que ce qui a changé, et rien si rien n'a changé.
    if (Object.keys(patch).length === 0) {
      setFormError("Aucune modification à enregistrer.");
      return;
    }

    setFormError(null);
    update.mutate(patch);
  };

  const submitLogo = (): void => {
    if (file === null) {
      return;
    }
    const local = localLogoError(file);
    if (local !== null) {
      setLogoError(local);
      return;
    }
    setLogoError(null);
    upload.mutate(file, { onSuccess: () => setFile(null) });
  };

  return (
    <Card>
      <CardHeader>
        <h2 id="options-appearance" className="text-xl font-semibold tracking-tight">
          Apparence
        </h2>
        <CardDescription>
          Identité affichée dans l'application, sur l'écran de connexion et sur les écrans du bar.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <ThemeToggle />
        {canEdit ? (
          <form onSubmit={submit} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="options-asso-name">Nom de la brasserie</Label>
              <Input
                id="options-asso-name"
                value={name}
                maxLength={120}
                onChange={(event) => setName(event.target.value)}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="options-brand-color">Couleur de marque</Label>
              <div className="flex flex-wrap items-center gap-3">
                <Input
                  id="options-brand-color"
                  value={color}
                  placeholder="#RRGGBB"
                  className="w-40"
                  onChange={(event) => setColor(event.target.value)}
                />
                <Input
                  type="color"
                  aria-label="Sélecteur de couleur de marque"
                  className="w-20 p-1"
                  value={BRAND_COLOR_PATTERN.test(color) ? color : "#000000"}
                  onChange={(event) => setColor(event.target.value.toUpperCase())}
                />
                <span className="text-sm text-muted-foreground">
                  Laisser vide pour revenir à la couleur par défaut.
                </span>
              </div>
              {warnings.map((warning) => (
                <Callout
                  key={warning.theme}
                  tone="warning"
                  density="compact"
                  role="status"
                  indicator
                >
                  Contraste insuffisant en thème {warning.theme} : meilleur contraste atteignable{" "}
                  {ratioFmt.format(warning.ratio)}:1 (seuil {AA_TEXT_THRESHOLD}:1). Essayez une
                  couleur plus {warning.direction === "lighten" ? "claire" : "foncée"}.
                </Callout>
              ))}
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
                Apparence enregistrée.
              </Callout>
            ) : null}

            <div>
              <Button type="submit" disabled={update.isPending}>
                {update.isPending ? (
                  <Loader2 className="size-5 animate-spin" aria-hidden="true" />
                ) : null}
                Enregistrer l'apparence
              </Button>
            </div>
          </form>
        ) : (
          <dl className="flex flex-col gap-3 text-sm">
            <div className="flex flex-col gap-0.5">
              <dt className="text-muted-foreground">Nom de la brasserie</dt>
              <dd className="text-foreground">{options.assoName ?? "Non renseigné"}</dd>
            </div>
            <div className="flex flex-col gap-0.5">
              <dt className="text-muted-foreground">Couleur de marque</dt>
              <dd className="text-foreground">{options.brandColor ?? "Non renseignée"}</dd>
            </div>
          </dl>
        )}

        <div className="flex flex-col gap-3 border-t border-border pt-4">
          <span className="text-sm font-medium text-foreground">Logo</span>
          {options.logoPath === null ? (
            <p className="text-sm text-muted-foreground">Aucun logo déposé.</p>
          ) : (
            <img
              src={settingsApi.logoUrl(options.logoPath)}
              alt={`Logo de ${options.assoName ?? "la brasserie"}`}
              className="h-16 w-auto self-start"
            />
          )}

          {canEdit ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="options-logo-file">Fichier de logo</Label>
                <input
                  id="options-logo-file"
                  type="file"
                  accept={ACCEPT}
                  className="text-sm text-foreground file:mr-4 file:min-h-12 file:rounded-md file:border file:border-input file:bg-background file:px-4 file:text-sm file:text-foreground"
                  onChange={(event) => {
                    const chosen = event.target.files?.[0] ?? null;
                    setFile(chosen);
                    setLogoError(chosen === null ? null : localLogoError(chosen));
                  }}
                />
                <span className="text-sm text-muted-foreground">
                  {LOGO_ALLOWED_EXTENSIONS.join(", ")} — {MAX_KIB} Kio au maximum.
                </span>
              </div>

              {logoError !== null ? (
                <Callout tone="destructive" role="alert" density="compact">
                  {logoError}
                </Callout>
              ) : null}
              {upload.isError ? (
                <Callout tone="destructive" role="alert" density="compact">
                  {optionsErrorMessage(upload.error)}
                </Callout>
              ) : null}
              {upload.isSuccess && logoError === null ? (
                <Callout tone="success" role="status" density="compact">
                  Logo déposé.
                </Callout>
              ) : null}

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  onClick={submitLogo}
                  disabled={file === null || logoError !== null || upload.isPending}
                >
                  {upload.isPending ? (
                    <Loader2 className="size-5 animate-spin" aria-hidden="true" />
                  ) : null}
                  Déposer le logo
                </Button>
                {options.logoPath === null ? null : (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={update.isPending}
                    onClick={() => update.mutate({ logoPath: null })}
                  >
                    Retirer le logo
                  </Button>
                )}
              </div>
            </div>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
