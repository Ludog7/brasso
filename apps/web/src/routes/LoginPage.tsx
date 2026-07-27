import { Loader2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";

import { PinRenewal } from "@/features/auth/PinRenewal";
import { BrandIdentity } from "@/features/shell/BrandIdentity";
import { useAdoptSession, useLogin } from "@/hooks/useAuth";
import { ApiError } from "@/lib/api";
import { useSession } from "@/stores/session";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { Input } from "@/ui/input";
import { Label } from "@/ui/label";

export function LoginPage() {
  const user = useSession((s) => s.user);
  const navigate = useNavigate();
  const login = useLogin();
  const adopt = useAdoptSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  /**
   * Identifiant retenu pour le renouvellement imposé (ADR-13 §5). Il reste en
   * mémoire du composant le temps de l'écran : le serveur exige qu'il soit
   * re-présenté avec le nouveau code — c'est ce qui lui évite d'émettre un jeton
   * intermédiaire, et ce qui fait qu'aucun chemin ne saute cette étape.
   */
  const [renewal, setRenewal] = useState<{ email: string; password: string } | null>(null);

  if (user) {
    return <Navigate to="/" replace />;
  }

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    login.mutate(
      { email, password },
      {
        onSuccess: () => navigate("/", { replace: true }),
        onError: (error) => {
          // L'authentification a **réussi** ; la session, elle, n'est pas
          // délivrée tant que le code n'est pas renouvelé (409).
          if (error instanceof ApiError && error.code === "PIN_RENEWAL_REQUIRED") {
            setRenewal({ email, password });
          }
        },
      },
    );
  };

  const errorMessage =
    login.isError && renewal === null
      ? login.error instanceof ApiError && login.error.status === 401
        ? "Identifiants invalides."
        : "Connexion impossible. Vérifie ta connexion puis réessaie."
      : null;

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-background p-4">
      {/* Identité sur l'écran de connexion (ADR-12 §2) : servie par la route
          publique bornée à trois champs, donc avant toute session. */}
      <BrandIdentity asLink={false} />

      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>{renewal === null ? "Connexion" : "Nouveau code exigé"}</CardTitle>
          <CardDescription>
            {renewal === null
              ? "Accède à l'espace de gestion Brasso."
              : "La session s'ouvrira une fois le nouveau code enregistré."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {renewal !== null ? (
            <PinRenewal
              credential={renewal}
              onOpened={(session) => {
                adopt(session);
                navigate("/", { replace: true });
              }}
            />
          ) : (
            <form className="flex flex-col gap-5" onSubmit={onSubmit} noValidate>
              <div className="flex flex-col gap-2">
                <Label htmlFor="email">E-mail</Label>
                <Input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="username"
                  inputMode="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={login.isPending}
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="password">Mot de passe</Label>
                <Input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={login.isPending}
                />
              </div>

              {errorMessage ? (
                <Callout tone="destructive" role="alert">
                  {errorMessage}
                </Callout>
              ) : null}

              <Button type="submit" size="lg" disabled={login.isPending} className="mt-1 w-full">
                {login.isPending ? (
                  <>
                    <Loader2 className="size-5 animate-spin" aria-hidden="true" />
                    Connexion…
                  </>
                ) : (
                  "Se connecter"
                )}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
