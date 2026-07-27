/**
 * Volet « Options générales » (M10-08) — Apparence, Accès, Services, Templates.
 *
 * RBAC UI (ADR-12, ressource `options`) : **lecture pour les quatre rôles**,
 * écriture pour le seul `admin`. Les trois autres rôles voient les valeurs et
 * **aucun formulaire** — les actions sont absentes, pas désactivées (§E). Un
 * compte sans rôle n'atteint pas l'écran : deny-by-default.
 *
 * L'API reste l'autorité : ces gardes ne font que masquer ce qu'un rôle ne
 * pourrait de toute façon pas exécuter.
 */

import { AccessPanel } from "@/features/options/AccessPanel";
import { AppearancePanel } from "@/features/options/AppearancePanel";
import { useSettings } from "@/features/options/hooks";
import { ServicesPanel } from "@/features/options/ServicesPanel";
import { TemplatesPanel } from "@/features/options/TemplatesPanel";
import { canEditOptions, canViewOptions } from "@/lib/rbac";
import { AppShell } from "@/routes/AppShell";
import { useSession } from "@/stores/session";
import { Card, CardContent } from "@/ui/card";
import { ErrorState } from "@/ui/error-state";
import { LoadingState } from "@/ui/loading-state";

export function OptionsPage() {
  const roles = useSession((s) => s.user?.roles ?? []);
  const canView = canViewOptions(roles);
  const canEdit = canEditOptions(roles);
  const settings = useSettings(canView);

  if (!canView) {
    return (
      <AppShell>
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            <p role="alert">Accès réservé aux rôles habilités.</p>
          </CardContent>
        </Card>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <h1 className="text-2xl font-semibold tracking-tight">Options générales</h1>

      {settings.isPending ? (
        <LoadingState label="Chargement des options générales…" />
      ) : settings.isError ? (
        <ErrorState
          message="Impossible de charger les options générales."
          onRetry={() => void settings.refetch()}
        />
      ) : (
        <div className="mt-6 flex flex-col gap-6">
          <AppearancePanel options={settings.data.options} canEdit={canEdit} />
          {/* Restitution seule : ce panneau ne prend pas `canEdit` — il n'y a
              rien à éditer, pour personne, y compris l'admin (§9.2 Q9). */}
          <AccessPanel />
          <ServicesPanel
            options={settings.data.options}
            services={settings.data.services}
            canEdit={canEdit}
          />
          <TemplatesPanel options={settings.data.options} canEdit={canEdit} />
        </div>
      )}
    </AppShell>
  );
}
