/**
 * Pavé numérique de saisie du PIN (M10-09 §D) — tactile, chiffres seuls
 * (ADR-13 §2), cibles ≥ 56 px, zéro drag-and-drop.
 *
 * **Pourquoi un bouton « Valider » alors qu'ADR-13 promet la validation au
 * dernier chiffre.** La longueur exacte dépend des rôles du compte visé (4, ou 6
 * pour `admin`), or le sélecteur n'expose **que le nom d'affichage** — ADR-13 §4
 * lui interdit de révéler le rôle, et la longueur exigée le révélerait. L'écran
 * ne peut donc pas savoir à quel chiffre s'arrêter.
 *
 * Soumettre d'office au 4ᵉ chiffre serait le pire choix : pour un compte
 * `admin`, la tentative échouerait et **consommerait un essai** sur les cinq qui
 * mènent au verrouillage. On retient donc : soumission automatique au 6ᵉ chiffre
 * (le cas `admin`, sans geste supplémentaire) et bouton « Valider » disponible
 * dès le 4ᵉ (les autres rôles, un appui de plus). Le sélecteur, lui, ne dit
 * toujours rien du rôle de personne.
 *
 * Les chiffres saisis ne sont jamais affichés : des pastilles, pas des valeurs —
 * le modèle de menace d'ADR-13 §1 est l'observation par-dessus l'épaule.
 */

import { PIN_LENGTH_ADMIN, PIN_LENGTH_STANDARD } from "@brasso/core";
import { Delete } from "lucide-react";

import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";

const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;

/**
 * Bornes de **saisie**, reprises des deux longueurs d'ADR-13 §2. La longueur
 * *exacte* attendue reste jugée par le serveur : elle dépend des rôles du
 * compte, que le sélecteur n'a pas le droit de révéler.
 */
export const PIN_MIN_LENGTH: number = PIN_LENGTH_STANDARD;
export const PIN_MAX_LENGTH: number = PIN_LENGTH_ADMIN;

export function PinPad({
  value,
  onChange,
  onSubmit,
  minLength,
  maxLength,
  busy = false,
  submitLabel = "Valider",
}: {
  value: string;
  onChange: (value: string) => void;
  /** Reçoit le code — jamais lu depuis l'état, qui serait en retard d'un chiffre. */
  onSubmit: (pin: string) => void;
  minLength: number;
  maxLength: number;
  busy?: boolean;
  submitLabel?: string;
}) {
  const append = (digit: string): void => {
    if (busy || value.length >= maxLength) {
      return;
    }
    const next = value + digit;
    onChange(next);
    if (next.length === maxLength) {
      onSubmit(next);
    }
  };

  return (
    <div className="flex flex-col items-center gap-5">
      <div
        role="status"
        aria-label={`${value.length} chiffre${value.length > 1 ? "s" : ""} saisi${value.length > 1 ? "s" : ""}`}
        className="flex items-center gap-3"
      >
        {Array.from({ length: maxLength }, (_, index) => (
          <span
            key={index}
            aria-hidden="true"
            className={cn(
              "size-4 rounded-full border-2",
              index < value.length ? "border-primary bg-primary" : "border-border",
            )}
          />
        ))}
      </div>

      <div className="grid grid-cols-3 gap-3">
        {DIGITS.map((digit) => (
          <Button
            key={digit}
            type="button"
            variant="outline"
            size="lg"
            className="w-20"
            disabled={busy}
            onClick={() => append(digit)}
          >
            {digit}
          </Button>
        ))}
        <Button
          type="button"
          variant="ghost"
          size="lg"
          className="w-20"
          disabled={busy || value.length === 0}
          onClick={() => onChange(value.slice(0, -1))}
          aria-label="Effacer le dernier chiffre"
        >
          <Delete className="size-5" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="w-20"
          disabled={busy}
          onClick={() => append("0")}
        >
          0
        </Button>
        {/* Troisième colonne laissée vide : la validation vit sous le pavé, pas
            au milieu des chiffres, pour ne pas se toucher par erreur. */}
        <span aria-hidden="true" />
      </div>

      {minLength < maxLength ? (
        <Button
          type="button"
          size="lg"
          className="w-full"
          disabled={busy || value.length < minLength}
          onClick={() => onSubmit(value)}
        >
          {submitLabel}
        </Button>
      ) : null}
    </div>
  );
}
