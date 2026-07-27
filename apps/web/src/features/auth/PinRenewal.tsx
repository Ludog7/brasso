/**
 * Renouvellement **imposé** du code (ADR-13 §5) — écran sans échappatoire.
 *
 * Il apparaît après une authentification qui a **réussi** mais n'a délivré
 * aucune session : le compte porte le marqueur de renouvellement (typiquement,
 * il vient d'être promu `admin` et son code doit passer à 6 chiffres). Ni
 * « plus tard », ni fermeture, ni navigation latérale — la session n'existe pas
 * tant que le nouveau code n'est pas accepté, et c'est le serveur qui le tient
 * ainsi : aucun chemin client ne peut sauter cette étape.
 *
 * Le même panneau sert aux deux entrées possibles — bascule par PIN et connexion
 * par mot de passe — parce que le déclencheur d'ADR-13 §5 est **toute**
 * authentification. Deux copies auraient divergé sur le message ou sur les
 * refus, et l'une des deux serait devenue le chemin faible.
 */

import { pinTrivialRejection } from "@brasso/core";
import { useState } from "react";

import type { AuthSession, PinRenewalInput } from "@/lib/api";
import { Callout } from "@/ui/callout";

import { useRenewPin } from "./hooks";
import { newPinErrorMessage, trivialPinMessage } from "./messages";
import { PIN_MAX_LENGTH, PIN_MIN_LENGTH, PinPad } from "./PinPad";

export function PinRenewal({
  credential,
  onOpened,
}: {
  /** Identifiant déjà présenté — le serveur le redemande pour ré-authentifier. */
  credential: { userId: string; pin: string } | { email: string; password: string };
  onOpened: (session: AuthSession) => void;
}) {
  const renew = useRenewPin();
  const [newPin, setNewPin] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (candidate: string): void => {
    // Pré-contrôle de trivialité avec **la règle du serveur** (`core`) : il
    // explique le refus sans aller-retour. Il ne la remplace pas — ADR-13 §2
    // place la vérification côté serveur précisément parce qu'un contrôle
    // client se contourne, et c'est la mesure principale du modèle de menace.
    const trivial = pinTrivialRejection(candidate);
    if (trivial !== null) {
      setNewPin("");
      setError(trivialPinMessage(trivial));
      return;
    }

    setError(null);
    const input: PinRenewalInput = { ...credential, newPin: candidate };
    renew.mutate(input, {
      onSuccess: onOpened,
      onError: (err) => {
        setNewPin("");
        setError(newPinErrorMessage(err));
      },
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <Callout tone="warning" density="compact">
        Ce code doit être renouvelé avant l'ouverture de la session. C'est notamment le cas quand un
        compte devient administrateur : son code passe alors à 6 chiffres.
      </Callout>

      <PinPad
        value={newPin}
        onChange={setNewPin}
        onSubmit={submit}
        minLength={PIN_MIN_LENGTH}
        maxLength={PIN_MAX_LENGTH}
        busy={renew.isPending}
        submitLabel="Enregistrer le nouveau code"
      />

      {error !== null ? (
        <Callout tone="destructive" role="alert" density="compact">
          {error}
        </Callout>
      ) : null}
    </div>
  );
}
