/**
 * Bascule d'utilisateur sur poste partagé (M10-09 §D, ADR-13).
 *
 * Deux points d'entrée, un seul composant :
 * - **relève de poste** : bouton du bandeau, modale fermable ;
 * - **reprise après verrouillage** (`locked`) : la session a été refusée par le
 *   serveur après 10 min d'inactivité. La modale devient alors **sans
 *   échappatoire** — mais l'écran de travail reste monté derrière elle, ce qui
 *   est exactement la différence entre « reprendre » et « avoir tout perdu ».
 *
 * Trois étapes : sélection du compte → saisie du code → (le cas échéant)
 * renouvellement imposé. Le PIN saisi ne vit que dans l'état du composant : ni
 * cache, ni clé de requête, ni stockage.
 */

import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { useAdoptSession, useLogout } from "@/hooks/useAuth";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { ApiError, type PinSelectorUser } from "@/lib/api";
import { useSession } from "@/stores/session";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { DialogShell } from "@/ui/dialog-shell";
import { EmptyState } from "@/ui/empty-state";
import { ErrorState } from "@/ui/error-state";
import { LoadingState } from "@/ui/loading-state";

import { usePinSelectorUsers, useSwitchUser } from "./hooks";
import { switchErrorMessage } from "./messages";
import { PIN_MAX_LENGTH, PIN_MIN_LENGTH, PinPad } from "./PinPad";
import { PinRenewal } from "./PinRenewal";

type Step =
  | { kind: "select" }
  | { kind: "pin"; user: PinSelectorUser }
  /** Le code saisi est conservé : le serveur le redemande pour ré-authentifier. */
  | { kind: "renew"; user: PinSelectorUser; pin: string };

export function SwitchUserDialog({
  onClose,
  locked = false,
}: {
  onClose: () => void;
  /** Reprise imposée après verrouillage : aucune sortie sans s'authentifier. */
  locked?: boolean;
}) {
  const online = useOnlineStatus();
  const navigate = useNavigate();
  const adopt = useAdoptSession();
  const logout = useLogout();
  const clearSession = useSession((s) => s.clear);

  const [step, setStep] = useState<Step>({ kind: "select" });
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);

  const users = usePinSelectorUsers(online);
  const switchUser = useSwitchUser();
  const busy = switchUser.isPending;

  /** Sortie par la connexion habituelle (ADR-13 §5 : « se connecter autrement »). */
  const goToLogin = (): void => {
    logout.mutate(undefined, {
      // `onSettled` : hors ligne la requête échoue, mais l'intention de quitter
      // ce compte ne se discute pas — sans quoi on resterait bloqué sur une
      // session que le serveur a déjà refusée.
      onSettled: () => {
        clearSession();
        navigate("/login", { replace: true });
      },
    });
  };

  const submitPin = (candidate: string): void => {
    setError(null);
    if (step.kind !== "pin") {
      return;
    }
    const user = step.user;
    switchUser.mutate(
      { userId: user.id, pin: candidate },
      {
        onSuccess: (session) => {
          adopt(session);
          onClose();
        },
        onError: (err) => {
          // Renouvellement imposé : ce n'est pas un échec, c'est le passage
          // obligé d'ADR-13 §5. Le code présenté reste nécessaire — le serveur
          // le redemande pour ré-authentifier, il n'existe aucun jeton
          // intermédiaire à conserver à la place.
          if (err instanceof ApiError && err.code === "PIN_RENEWAL_REQUIRED") {
            setStep({ kind: "renew", user, pin: candidate });
            setPin("");
            return;
          }
          setPin("");
          setError(switchErrorMessage(err));
        },
      },
    );
  };

  const title = locked ? "Session verrouillée" : "Changer d'utilisateur";
  const description = locked
    ? "Le poste est resté inactif : la session a été refermée. Votre écran de travail est conservé derrière cette fenêtre."
    : "Reprenez le poste sous votre compte, avec votre code.";

  return (
    <DialogShell
      title={title}
      description={description}
      onClose={onClose}
      busy={busy}
      // Deux raisons distinctes de ne pas pouvoir sortir, et il faut les deux :
      // la reprise après verrouillage (rien derrière à atteindre), et l'étape de
      // **renouvellement imposé** — ADR-13 §5 exige « ni plus tard, ni fermeture,
      // ni navigation latérale », quel que soit le point d'entrée. Ne regarder
      // que `locked` laissait Échap annuler un renouvellement ouvert depuis le
      // bouton de bascule ordinaire.
      dismissible={!locked && step.kind !== "renew"}
    >
      {!online ? (
        <div className="flex flex-col gap-4">
          <Callout tone="warning" role="alert">
            Bascule indisponible hors ligne : elle exige une ré-authentification auprès du serveur.
            Reconnectez le poste au réseau, puis reprenez la main.
          </Callout>
          {locked ? null : (
            <Button type="button" variant="outline" onClick={onClose}>
              Fermer
            </Button>
          )}
        </div>
      ) : step.kind === "select" ? (
        <SelectStep
          onPick={(user) => {
            setPin("");
            setError(null);
            setStep({ kind: "pin", user });
          }}
          onLogin={goToLogin}
          query={users}
        />
      ) : step.kind === "renew" ? (
        <div className="flex flex-col gap-4">
          <PinRenewal
            credential={{ userId: step.user.id, pin: step.pin }}
            onOpened={(session) => {
              adopt(session);
              onClose();
            }}
          />
          <Button type="button" variant="ghost" onClick={goToLogin}>
            Se connecter autrement
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            Compte : <span className="font-medium text-foreground">{step.user.displayName}</span>
          </p>

          <PinPad
            value={pin}
            onChange={setPin}
            onSubmit={submitPin}
            minLength={PIN_MIN_LENGTH}
            maxLength={PIN_MAX_LENGTH}
            busy={busy}
          />

          {error !== null ? (
            <Callout tone="destructive" role="alert" density="compact">
              {error}
            </Callout>
          ) : null}

          <div className="flex flex-col gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setPin("");
                setError(null);
                setStep({ kind: "select" });
              }}
            >
              Choisir un autre compte
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={goToLogin}>
              Se connecter autrement
            </Button>
          </div>
        </div>
      )}
    </DialogShell>
  );
}

/**
 * Liste des comptes porteurs d'un code (ADR-13 §4). L'énumération est **assumée
 * par l'ADR** : sur une appliance de local associatif, la liste des bénévoles
 * n'est pas un secret, et exiger un identifiant au clavier tactile à chaque
 * relève rétablirait le frein que la fonctionnalité supprime. La charge est
 * bornée au nom d'affichage — ni rôle, ni courriel, ni état de verrouillage.
 */
function SelectStep({
  query,
  onPick,
  onLogin,
}: {
  query: ReturnType<typeof usePinSelectorUsers>;
  onPick: (user: PinSelectorUser) => void;
  onLogin: () => void;
}) {
  if (query.isPending) {
    return <LoadingState label="Chargement des comptes…" />;
  }
  if (query.isError) {
    return (
      <ErrorState
        message="Impossible de charger la liste des comptes."
        onRetry={() => void query.refetch()}
      />
    );
  }
  if (query.data.length === 0) {
    return (
      <EmptyState
        title="Aucun compte avec code"
        description="Personne n'a encore posé de code de bascule sur cette instance. La connexion par mot de passe reste la voie normale."
        action={
          <Button type="button" variant="outline" onClick={onLogin}>
            Se connecter autrement
          </Button>
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {query.data.map((user) => (
        <Button
          key={user.id}
          type="button"
          variant="outline"
          className="justify-start"
          onClick={() => onPick(user)}
        >
          {user.displayName}
        </Button>
      ))}
      <Button type="button" variant="ghost" onClick={onLogin}>
        Se connecter autrement
      </Button>
    </div>
  );
}
