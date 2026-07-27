/**
 * Bandeau unifié (M10-09 §A/B/C) — bandeau unique, identité de la brasserie,
 * badge de l'utilisateur actif. Monté par `App` et sa route (jamais le
 * composant seul) : c'est la navigation et l'atteignabilité réelle qu'on
 * éprouve, pas seulement le rendu isolé (cf. #273/#274/#276).
 */

import type { PublicSettings } from "@brasso/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "@/App";
import type { BatchDetail, StockAlert, StockItem, User } from "@/lib/api";
import { useSession } from "@/stores/session";

function buildUser(roles: string[], over: Partial<User> = {}): User {
  return {
    id: "u1",
    email: "u@brasso.test",
    displayName: "Testeur",
    roles,
    ...over,
  };
}

const ISO = new Date("2026-07-20T10:00:00Z").toISOString();

const BATCH: BatchDetail = {
  id: "b1",
  batchNumber: 7,
  recipeId: "r1",
  recipeVersion: 1,
  equipmentProfileId: null,
  status: "EN_BRASSAGE",
  plannedAt: ISO,
  brewedAt: ISO,
  fermentedAt: null,
  packagedAt: null,
  completedAt: null,
  createdAt: ISO,
  updatedAt: ISO,
  recipeSnapshot: { name: "IPA maison", steps: [] },
  reservations: [],
};

let currentUser: User | null;
let publicSettings: PublicSettings;
let publicSettingsFails: boolean;
let calls: { method: string; path: string }[];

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
      calls.push({ method, path });

      if (path.endsWith("/auth/me")) {
        return currentUser
          ? Promise.resolve(json(200, { user: currentUser, authMethod: "PASSWORD" }))
          : Promise.resolve(
              json(401, {
                error: { code: "UNAUTHENTICATED", message: "Authentification requise" },
              }),
            );
      }
      if (path.endsWith("/api/settings/public") && method === "GET") {
        if (publicSettingsFails) {
          return Promise.reject(new TypeError("Failed to fetch"));
        }
        return Promise.resolve(json(200, publicSettings));
      }
      if (path.endsWith("/api/alerts") && method === "GET") {
        return Promise.resolve(json(200, { alerts: [] }));
      }
      if (path.endsWith("/auth/logout") && method === "POST") {
        currentUser = null;
        return Promise.resolve(json(200, { ok: true }));
      }
      if (path.endsWith("/api/stock/items") && method === "GET") {
        return Promise.resolve(json(200, { items: [] as StockItem[] }));
      }
      if (path.endsWith("/api/stock/alerts") && method === "GET") {
        return Promise.resolve(json(200, { items: [] as StockAlert[] }));
      }
      if (path.endsWith("/api/batches/b1") && method === "GET") {
        return Promise.resolve(json(200, { batch: BATCH }));
      }
      if (path.endsWith("/api/batches/b1/day") && method === "GET") {
        return Promise.resolve(
          json(404, { error: { code: "NOT_FOUND", message: "aucune session" } }),
        );
      }
      return Promise.resolve(json(404, { error: { code: "NOT_FOUND", message: "introuvable" } }));
    }),
  );
}

function renderApp(path = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const homeReady = () => screen.findByRole("heading", { name: /^Bonjour/ });
const stockReady = () => screen.findByRole("heading", { name: "Stock" });
const loginReady = () => screen.findByRole("heading", { name: /connexion/i });
const dayReady = () => screen.findByText(/Jour J — Batch nº 7/);

beforeEach(() => {
  calls = [];
  currentUser = buildUser(["brasseur"]);
  publicSettings = { assoName: null, logoPath: null, brandColor: null };
  publicSettingsFails = false;
  window.localStorage.clear();
  installFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.setState({ user: null, authMethod: null, locked: false });
  window.localStorage.clear();
});

describe("bandeau unifié (M10-09)", () => {
  describe("A. bandeau unique", () => {
    it("un seul `banner` sur le hub", async () => {
      renderApp("/");
      await homeReady();

      expect(screen.getAllByRole("banner")).toHaveLength(1);
    });

    it("un seul `banner` sur un autre écran authentifié (/stock)", async () => {
      renderApp("/stock");
      await stockReady();

      expect(screen.getAllByRole("banner")).toHaveLength(1);
    });

    it("le hub n'a plus d'en-tête propre : un seul bouton « Déconnexion » dans le document", async () => {
      renderApp("/");
      await homeReady();

      expect(screen.getAllByRole("button", { name: /déconnexion/i })).toHaveLength(1);
    });

    it("le bouton Déconnexion du bandeau fonctionne toujours depuis le hub", async () => {
      const user = userEvent.setup();
      renderApp("/");
      await homeReady();

      await user.click(screen.getByRole("button", { name: /déconnexion/i }));

      expect(await loginReady()).toBeInTheDocument();
    });
  });

  describe("B. identité", () => {
    it("nom + logo affichés quand l'instance est configurée", async () => {
      publicSettings = {
        assoName: "Brasserie du Coin",
        logoPath: "logos/abc.png",
        brandColor: null,
      };
      const view = renderApp("/");
      await homeReady();

      expect(await screen.findByText("Brasserie du Coin")).toBeInTheDocument();
      const img = view.container.querySelector("img");
      expect(img).not.toBeNull();
      expect(img?.getAttribute("src")).toContain("/api/settings/logo");
    });

    it("instance non configurée → repli « Brasso », aucune image, bandeau tout de même rendu", async () => {
      publicSettings = { assoName: null, logoPath: null, brandColor: null };
      const view = renderApp("/");
      await homeReady();

      expect(await screen.findByText("Brasso")).toBeInTheDocument();
      expect(view.container.querySelector("img")).toBeNull();
      // Aucun trou : le reste du bandeau est bien là.
      expect(screen.getByRole("button", { name: /déconnexion/i })).toBeInTheDocument();
    });

    it("hors ligne : l'identité mémorisée s'affiche sans attendre le réseau", async () => {
      window.localStorage.setItem(
        "brasso.identity",
        JSON.stringify({ assoName: "Brasserie Mémorisée", logoPath: null, brandColor: null }),
      );
      publicSettingsFails = true;
      renderApp("/");
      await homeReady();

      // `getByText`, pas `findByText` : la valeur doit déjà être là au moment où
      // le hub apparaît, sans attendre la résolution (rejetée) du réseau —
      // c'est `initialData` qui la sert, immédiatement.
      expect(screen.getByText("Brasserie Mémorisée")).toBeInTheDocument();
      // Le reste de l'écran est bien rendu (pas un bandeau cassé qui aurait
      // fait planter le reste du hub).
      expect(screen.getByRole("link", { name: "Recettes" })).toBeInTheDocument();
    });

    it("affichée sur l'écran de connexion (route publique, avant authentification)", async () => {
      currentUser = null;
      publicSettings = { assoName: "Brasserie du Coin", logoPath: null, brandColor: null };
      renderApp("/login");
      await loginReady();

      expect(await screen.findByText("Brasserie du Coin")).toBeInTheDocument();
    });

    it("affichée sur le Jour J plein écran", async () => {
      publicSettings = { assoName: "Brasserie Atelier", logoPath: null, brandColor: null };
      renderApp("/batches/b1/day");
      await dayReady();

      expect(await screen.findByText("Brasserie Atelier")).toBeInTheDocument();
    });
  });

  describe("B bis. filet de marque sur le bandeau (M10-11, ADR-14 §2/§6)", () => {
    it("couleur de marque configurée → le bandeau porte un aplat --brand", async () => {
      publicSettings = { assoName: "Brasserie du Coin", logoPath: null, brandColor: "#2E7D32" };
      renderApp("/");
      await homeReady();

      const banner = screen.getByRole("banner");
      await waitFor(() =>
        expect(document.documentElement.style.getPropertyValue("--brand")).not.toBe(""),
      );
      expect(banner.querySelector(".bg-brand")).not.toBeNull();
    });

    it("aucune couleur configurée → aucun filet de marque (repli neutre)", async () => {
      publicSettings = { assoName: "Brasserie du Coin", logoPath: null, brandColor: null };
      renderApp("/");
      await homeReady();

      const banner = screen.getByRole("banner");
      expect(banner.querySelector(".bg-brand")).toBeNull();
    });
  });

  describe("C. badge de l'utilisateur actif", () => {
    it("nom + rôles affichés sur le hub", async () => {
      currentUser = buildUser(["admin", "brasseur"], { displayName: "Cerise Dupont" });
      renderApp("/");
      await homeReady();

      expect(await screen.findByLabelText(/^Connecté : Cerise Dupont —/)).toBeInTheDocument();
    });

    it("nom + rôles affichés sur un écran interne (/stock)", async () => {
      currentUser = buildUser(["admin"], { displayName: "Cerise Dupont" });
      renderApp("/stock");
      await stockReady();

      expect(await screen.findByLabelText(/^Connecté : Cerise Dupont —/)).toBeInTheDocument();
    });

    it("nom + rôles affichés sur le Jour J plein écran", async () => {
      currentUser = buildUser(["brasseur"], { displayName: "Cerise Dupont" });
      renderApp("/batches/b1/day");
      await dayReady();

      expect(await screen.findByLabelText(/^Connecté : Cerise Dupont —/)).toBeInTheDocument();
    });

    it("le rôle `caisse` s'affiche « Trésorier / Caisse » ; la clé brute n'apparaît nulle part", async () => {
      currentUser = buildUser(["caisse"], { displayName: "Basile" });
      renderApp("/");
      await homeReady();

      // Scopé au badge (§C) : le libellé est aussi repris par la carte « Bonjour »
      // du hub (fait attendu, cf. home.test.tsx §E) — un `getByText` non scopé
      // trouverait les deux occurrences.
      const badge = await screen.findByLabelText(/^Connecté : Basile —/);
      expect(within(badge).getByText("Trésorier / Caisse")).toBeInTheDocument();
      expect(screen.queryByText(/^caisse$/)).not.toBeInTheDocument();
    });

    it("un compte sans rôle : le badge dit « Aucun rôle »", async () => {
      currentUser = buildUser([], { displayName: "Sans Rôle" });
      renderApp("/");
      await homeReady();

      expect(await screen.findByText("Aucun rôle")).toBeInTheDocument();
    });

    it("aria-label du badge : « Connecté : <nom> — <rôles> »", async () => {
      currentUser = buildUser(["admin", "caisse"], { displayName: "Cerise Dupont" });
      renderApp("/");
      await homeReady();

      expect(
        await screen.findByLabelText(
          "Connecté : Cerise Dupont — Administrateur, Trésorier / Caisse",
        ),
      ).toBeInTheDocument();
    });
  });
});
