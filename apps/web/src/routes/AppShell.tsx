/**
 * Coquille de page authentifiée partagée : le **bandeau unique** (identité de la
 * brasserie, badge de l'utilisateur actif, bascule de poste, déconnexion) et le
 * conteneur `main`.
 *
 * Depuis M10-09, `HomePage` passe par ici comme tous les autres écrans : elle
 * portait jusque-là un en-tête dupliqué, que l'identité aurait fait diverger.
 */

import type { ReactNode } from "react";

import { AppHeader } from "@/features/shell/AppHeader";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <AppHeader />
      <main className="mx-auto max-w-5xl p-6">{children}</main>
    </div>
  );
}
