/**
 * Câblage bascule Options → jetons de marque en direct (M10-11, #289).
 *
 * Les tests existants couvrent séparément la fonction pure de dérivation
 * (`packages/core/tests/theme`), la pose des jetons (`theme-brand-tokens.test.ts`)
 * et le clic sur Clair/Sombre côté aria (`options.test.tsx` H2). Aucun ne
 * ferme la boucle : cliquer « Sombre » dans les Options **réellement montées**
 * doit recalculer `--brand-accent`/`--brand-foreground` sur `<html>`, sans
 * rechargement — c'est `useSyncBrandTokens` (monté dans `App`) qui doit
 * réagir au changement de `useThemeStore`. C'est exactement le mode de
 * défaillance « câblage inventé » que #273/#274/#276 ont révélé : une fonction
 * juste et testée qu'aucun écran n'atteint réellement.
 *
 * Couleur de test : `#F2C200`, cas d'ajustement d'ADR-14 §3 — miroir net entre
 * les deux thèmes (18 pas de modulation en clair, 0 en sombre), donc un test
 * qui resterait vert par accident (jetons non recalculés, valeur figée au
 * premier rendu) est peu probable.
 */

import type { PublicSettings, SettingsOptions, SettingsServices } from "@brasso/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "@/App";
import { useThemeStore } from "@/features/theme/store";
import type { SettingsView, User } from "@/lib/api";
import { useSession } from "@/stores/session";

const BRAND_COLOR = "#F2C200";

const publicSettings: PublicSettings = {
  assoName: "Brasserie du Coin",
  logoPath: null,
  brandColor: BRAND_COLOR,
};

const settingsOptions: SettingsOptions = {
  assoName: "Brasserie du Coin",
  logoPath: null,
  brandColor: BRAND_COLOR,
  weatherEnabled: false,
  weatherLatitudeMicroDeg: null,
  weatherLongitudeMicroDeg: null,
  defaultDisplayTemplate: "CARDS",
};

const services: SettingsServices = { email: { configured: false } };
const settingsView: SettingsView = { options: settingsOptions, services };

const adminUser: User = {
  id: "u1",
  email: "admin@brasso.test",
  displayName: "Admin Test",
  roles: ["admin"],
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function installFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const path = url.split("?")[0] ?? url;

      if (path.endsWith("/auth/me")) return Promise.resolve(json(200, { user: adminUser }));
      if (path.endsWith("/api/settings/public") && method === "GET") {
        return Promise.resolve(json(200, publicSettings));
      }
      if (path.endsWith("/api/settings") && method === "GET") {
        return Promise.resolve(json(200, settingsView));
      }

      return Promise.resolve(json(404, { error: { code: "NOT_FOUND", message: "introuvable" } }));
    }),
  );
}

function readVar(name: string): string {
  return document.documentElement.style.getPropertyValue(name);
}

function parseOklchL(value: string): number {
  const match = /oklch\(([\d.]+)\s+([\d.]+)\s+([\d.]+)\)/.exec(value);
  if (!match?.[1]) {
    throw new Error(`Valeur oklch() inattendue : ${value}`);
  }
  return Number(match[1]);
}

function renderAtOptions() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/options"]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  useSession.setState({ user: adminUser });
  useThemeStore.getState().setMode("light");
  window.localStorage.clear();
  installFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
  useSession.setState({ user: null });
  useThemeStore.getState().setMode("light");
  document.documentElement.style.removeProperty("--brand");
  document.documentElement.style.removeProperty("--brand-foreground");
  document.documentElement.style.removeProperty("--brand-accent");
  window.localStorage.clear();
});

describe("bascule Options → jetons de marque en direct (M10-11, ADR-14 §2/§5)", () => {
  it("cliquer Sombre recalcule --brand-accent sans rechargement (câblage useSyncBrandTokens)", async () => {
    renderAtOptions();
    await screen.findByRole("heading", { name: "Apparence" });

    // Attend que l'identité publique ait résolu et posé les jetons en clair
    // (ADR-14 §3, #F2C200 clair : 18 pas, L 0,83 → 0,65).
    await waitFor(() => expect(readVar("--brand-accent")).not.toBe(""));
    const lightAccentL = parseOklchL(readVar("--brand-accent"));
    expect(lightAccentL).toBeCloseTo(0.65, 1);
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /sombre/i }));

    // Sombre : #F2C200 dépasse déjà 3:1 contre le fond sombre → --brand-accent
    // reste la couleur saisie, intacte (ADR-14 §3, L 0,83).
    await waitFor(() => expect(parseOklchL(readVar("--brand-accent"))).toBeCloseTo(0.83, 1));
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });
});
