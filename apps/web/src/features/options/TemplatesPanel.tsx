/**
 * Sous-volet « Templates » (M10-08 §D) — gabarit de rendu par défaut.
 *
 * L'énumération est celle qui existe déjà : `DisplayTemplate`
 * (`LIST` / `TABLE` / `CARDS`), **aucun nouveau gabarit** (§9.2 Q11). Le
 * sélecteur et les libellés sont ceux du module d'affichage (M7-12) : les
 * recopier ici aurait fait diverger deux listes du même enum au premier ajout.
 */

import type { SettingsOptions } from "@brasso/core";
import { Loader2 } from "lucide-react";
import { type FormEvent, useState } from "react";

import { TEMPLATE_LABELS } from "@/features/display/labels";
import { TemplatePicker } from "@/features/display/TemplatePicker";
import type { DisplayTemplate } from "@/lib/api";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { Card, CardContent, CardDescription, CardHeader } from "@/ui/card";

import { optionsErrorMessage } from "./errors";
import { useUpdateSettings } from "./hooks";

export function TemplatesPanel({
  options,
  canEdit,
}: {
  options: SettingsOptions;
  canEdit: boolean;
}) {
  const update = useUpdateSettings();
  const [template, setTemplate] = useState<DisplayTemplate>(options.defaultDisplayTemplate);
  const [formError, setFormError] = useState<string | null>(null);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (template === options.defaultDisplayTemplate) {
      setFormError("Aucune modification à enregistrer.");
      return;
    }
    setFormError(null);
    update.mutate({ defaultDisplayTemplate: template });
  };

  return (
    <Card>
      <CardHeader>
        <h2 id="options-templates" className="text-xl font-semibold tracking-tight">
          Templates
        </h2>
        <CardDescription>
          Gabarit de rendu retenu par défaut pour l'instance. Chaque écran d'affichage garde le sien
          ; l'identité qui s'y applique est celle du sous-volet Apparence.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {canEdit ? (
          <form onSubmit={submit} className="flex flex-col gap-4">
            <TemplatePicker
              value={template}
              onChange={setTemplate}
              name="options-default-template"
            />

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
                Gabarit enregistré.
              </Callout>
            ) : null}

            <div>
              <Button type="submit" disabled={update.isPending}>
                {update.isPending ? (
                  <Loader2 className="size-5 animate-spin" aria-hidden="true" />
                ) : null}
                Enregistrer le gabarit
              </Button>
            </div>
          </form>
        ) : (
          <dl className="flex flex-col gap-0.5 text-sm">
            <dt className="text-muted-foreground">Gabarit par défaut</dt>
            <dd className="text-foreground">{TEMPLATE_LABELS[options.defaultDisplayTemplate]}</dd>
          </dl>
        )}
      </CardContent>
    </Card>
  );
}
