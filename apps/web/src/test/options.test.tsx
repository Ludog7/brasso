/**
 * Volet « Options générales » (M10-08) — monté via `App` et sa route `/options`
 * (jamais le seul composant), comme `home.test.tsx` et `audit.test.tsx` : la
 * garde de session, le masquage RBAC et l'atteignabilité font partie de ce
 * qu'on vérifie (#273/#274/#276).
 *
 * Piège de synchronisation (vérifié) : le `h1` « Options générales » est rendu
 * **pendant** le chargement — on attend toujours un titre de sous-volet
 * (« Apparence ») avant d'asserter sur les panneaux.
 */

import {
  LOGO_ALLOWED_EXTENSIONS,
  LOGO_MAX_BYTES,
  type Resource,
  RESOURCES,
  type Role,
  ROLES,
  type SettingsOptions,
  type SettingsServices,
} from "@brasso/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "@/App";
import { useThemeStore } from "@/features/theme/store";
import type { SettingsView, User } from "@/lib/api";
import { useSession } from "@/stores/session";

const ASSO_NAME = "Brasso Test";
const BRAND_COLOR = "#2E7D32";
const LOGO_PATH = "logos/actuel.png";

const BASE_OPTIONS: SettingsOptions = {
  assoName: ASSO_NAME,
  logoPath: LOGO_PATH,
  brandColor: BRAND_COLOR,
  weatherEnabled: false,
  weatherLatitudeMicroDeg: null,
  weatherLongitudeMicroDeg: null,
  defaultDisplayTemplate: "CARDS",
};

function buildOptions(over: Partial<SettingsOptions> = {}): SettingsOptions {
  return { ...BASE_OPTIONS, ...over };
}

/**
 * `services: null` construit une vue **sans clé `services`** (cas F2) — un
 * `undefined` explicite ne conviendrait pas ici : un paramètre par défaut JS se
 * substitue à un argument explicitement `undefined`, ce qui masquerait le cas.
 */
function buildView(
  overOptions: Partial<SettingsOptions> = {},
  services: SettingsServices | null = { email: { configured: false } },
): SettingsView {
  return services === null
    ? { options: buildOptions(overOptions) }
    : { options: buildOptions(overOptions), services };
}

function buildUser(roles: string[]): User {
  return { id: "u1", email: "u@brasso.test", displayName: "Testeur", roles };
}

interface Call {
  method: string;
  path: string;
  body?: unknown;
  isFormData?: boolean;
  hasHeaders?: boolean;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

let currentUser: User;
let calls: Call[];
let settingsView: SettingsView;
let logoStatus: number;
let logoErrorBody: unknown;

/**
 * Faux serveur : `/auth/me` (bootstrap), `GET/PATCH /api/settings`,
 * `POST /api/settings/logo`. Les réponses de mutation renvoient la **même**
 * vue complète (comme le fait l'API réelle) — les assertions portent sur ce
 * qui a été **envoyé** (`calls`), pas sur un état re-synthétisé côté client.
 */
function installFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const path = url.split("?")[0] ?? url;

      if (path.endsWith("/auth/me")) return Promise.resolve(json(200, { user: currentUser }));

      if (path.endsWith("/api/settings/logo") && method === "POST") {
        calls.push({
          method,
          path,
          isFormData: init?.body instanceof FormData,
          hasHeaders: init?.headers !== undefined,
        });
        if (logoStatus !== 200) {
          return Promise.resolve(json(logoStatus, logoErrorBody));
        }
        return Promise.resolve(json(200, settingsView));
      }

      if (path.endsWith("/api/settings") && method === "PATCH") {
        const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
        calls.push({ method, path, body });
        return Promise.resolve(json(200, settingsView));
      }

      if (path.endsWith("/api/settings") && method === "GET") {
        calls.push({ method, path });
        return Promise.resolve(json(200, settingsView));
      }

      return Promise.resolve(json(404, { error: { code: "NOT_FOUND", message: "introuvable" } }));
    }),
  );
}

function renderOptions() {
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

/** Point de synchronisation : un titre de **sous-volet**, jamais le seul `h1`
 * (celui-ci est rendu pendant le chargement — piège identifié par le plan). */
const appearanceReady = () => screen.findByRole("heading", { name: "Apparence" });

const patchCalls = () =>
  calls.filter((c) => c.method === "PATCH" && c.path.endsWith("/api/settings"));
const logoCalls = () =>
  calls.filter((c) => c.method === "POST" && c.path.endsWith("/api/settings/logo"));

function cellText(table: HTMLElement, resource: Resource, role: Role): string {
  const row = table.querySelectorAll("tbody tr")[RESOURCES.indexOf(resource)];
  if (!row) throw new Error(`Ligne introuvable pour la ressource ${resource}`);
  const cell = row.querySelectorAll("td")[ROLES.indexOf(role)];
  if (!cell) throw new Error(`Cellule introuvable pour ${resource}/${role}`);
  return cell.textContent?.trim() ?? "";
}

beforeEach(() => {
  calls = [];
  currentUser = buildUser(["admin"]);
  useSession.setState({ user: currentUser });
  settingsView = buildView();
  logoStatus = 200;
  logoErrorBody = { error: { code: "ERROR", message: "Erreur serveur" } };
  installFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
  useSession.setState({ user: null });
  // H2 bascule le thème : le store est un singleton de module, il survivrait
  // sans ça aux tests suivants du même fichier (H4, I1…).
  useThemeStore.getState().setMode("light");
});

describe("volet Options générales (M10-08)", () => {
  // ───────────────────────────────────────────────────────────────────────
  // C. Écran monté via App + route /options, par rôle.
  // ───────────────────────────────────────────────────────────────────────
  describe("C. écran par rôle", () => {
    it("C1. admin : les 4 sous-volets sont présents, le formulaire d'apparence est rendu", async () => {
      renderOptions();
      await appearanceReady();

      for (const title of ["Apparence", "Accès", "Services", "Templates"]) {
        expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
      }
      expect(screen.getByLabelText("Nom de la brasserie")).toBeInTheDocument();
    });

    for (const role of ["brasseur", "caisse", "rgpd"] as const) {
      it(`C2. ${role} : consultable, aucune action d'écriture, aucun contrôle désactivé`, async () => {
        currentUser = buildUser([role]);
        useSession.setState({ user: currentUser });
        const { container } = renderOptions();
        await appearanceReady();

        // Valeurs restituées en toutes lettres.
        expect(screen.getByText(ASSO_NAME)).toBeInTheDocument();
        expect(screen.getByText(BRAND_COLOR)).toBeInTheDocument();

        // Aucune action d'écriture.
        expect(screen.queryByLabelText("Nom de la brasserie")).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /^Enregistrer /i })).not.toBeInTheDocument();
        expect(container.querySelectorAll('input[type="file"]')).toHaveLength(0);

        // La DoD exige des actions absentes, pas grisées.
        expect(container.querySelectorAll("[disabled], [aria-disabled='true']")).toHaveLength(0);
      });
    }

    it("C3. utilisateur sans rôle : Accès réservé, aucun appel à /api/settings", async () => {
      currentUser = buildUser([]);
      useSession.setState({ user: currentUser });
      renderOptions();

      expect(await screen.findByText(/Accès réservé/i)).toBeInTheDocument();
      expect(calls.some((c) => c.path.endsWith("/api/settings"))).toBe(false);
    });

    it("C4. chargement annoncé (role=status) puis erreur 500 → message + Réessayer qui relance réellement", async () => {
      // Tableau plutôt qu'un `let` réassigné dans la closure de l'exécuteur de
      // promesse : un `let` capturé de la sorte se fait rétrécir par TypeScript
      // à `null` au point de lecture (TS2349), alors que l'assignation a bien
      // eu lieu de manière synchrone dans l'exécuteur.
      const resolvers: Array<() => void> = [];
      let getCount = 0;
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
          const url = typeof input === "string" ? input : input.toString();
          const method = init?.method ?? "GET";
          const path = url.split("?")[0] ?? url;
          if (path.endsWith("/auth/me")) return Promise.resolve(json(200, { user: currentUser }));
          if (path.endsWith("/api/settings") && method === "GET") {
            getCount += 1;
            if (getCount === 1) {
              return new Promise<Response>((resolve) => {
                resolvers.push(() =>
                  resolve(json(500, { error: { code: "ERROR", message: "boom" } })),
                );
              });
            }
            return Promise.resolve(json(200, settingsView));
          }
          return Promise.resolve(
            json(404, { error: { code: "NOT_FOUND", message: "introuvable" } }),
          );
        }),
      );

      renderOptions();
      expect(await screen.findByRole("status")).toBeInTheDocument();

      resolvers[0]?.();
      expect(
        await screen.findByText("Impossible de charger les options générales."),
      ).toBeInTheDocument();

      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: "Réessayer" }));

      await appearanceReady();
      expect(getCount).toBe(2);
    });
  });

  // ───────────────────────────────────────────────────────────────────────
  // D. Sous-volet « Accès » — restitution seule.
  // ───────────────────────────────────────────────────────────────────────
  describe("D. sous-volet Accès (restitution seule)", () => {
    it("D1. la table restitue toutes les ressources et tous les rôles (dérivés de @brasso/core)", async () => {
      renderOptions();
      await appearanceReady();

      const table = screen.getByRole("table");
      const headerRow = table.querySelector("thead tr");
      expect(headerRow).not.toBeNull();
      // "Ressource" + un en-tête par rôle.
      expect(headerRow!.querySelectorAll("th")).toHaveLength(ROLES.length + 1);

      const bodyRows = table.querySelectorAll("tbody tr");
      expect(bodyRows).toHaveLength(RESOURCES.length);
      for (const row of Array.from(bodyRows)) {
        expect(row.querySelector("th")?.textContent?.trim()).toBeTruthy();
        expect(row.querySelectorAll("td")).toHaveLength(ROLES.length);
      }
    });

    it("D2. cellules confrontées à RBAC_MATRIX : options/brasseur, parametres/caisse, membres/rgpd", async () => {
      renderOptions();
      await appearanceReady();
      const table = screen.getByRole("table");

      expect(cellText(table, "options", "brasseur")).toBe("Lire");
      expect(cellText(table, "parametres", "caisse")).toBe("Aucun droit");
      expect(cellText(table, "membres", "rgpd")).toContain("Anonymiser");
    });

    it("D3. aucun contrôle de formulaire dans le panneau Accès, y compris pour l'admin", async () => {
      renderOptions();
      await appearanceReady();

      const heading = screen.getByRole("heading", { name: "Accès" });
      // h2 → CardHeader (div) → Card (div) : racine du panneau Accès.
      const accessRoot = heading.parentElement?.parentElement;
      expect(accessRoot).not.toBeNull();
      expect(accessRoot!.querySelectorAll("input, button, select, textarea")).toHaveLength(0);
    });

    it("D4. la phrase d'explication (matrice non éditable, évolue par décision d'architecture) est présente", async () => {
      renderOptions();
      await appearanceReady();

      expect(screen.getByText(/n'évolue que par décision d'architecture/i)).toBeInTheDocument();
    });

    it("D5. caisse s'affiche « Trésorier / Caisse » ; aucun en-tête ne dit « caisse » nu", async () => {
      renderOptions();
      await appearanceReady();

      const table = screen.getByRole("table");
      const headerTexts = Array.from(table.querySelectorAll("thead th")).map((th) =>
        th.textContent?.trim(),
      );
      expect(headerTexts).toContain("Trésorier / Caisse");
      expect(headerTexts).not.toContain("caisse");
    });
  });

  // ───────────────────────────────────────────────────────────────────────
  // E. Sous-volet « Apparence » (admin).
  // ───────────────────────────────────────────────────────────────────────
  describe("E. sous-volet Apparence (admin)", () => {
    it("E1. les valeurs de l'API sont pré-remplies", async () => {
      renderOptions();
      await appearanceReady();

      expect(screen.getByLabelText("Nom de la brasserie")).toHaveValue(ASSO_NAME);
      expect(screen.getByLabelText("Couleur de marque")).toHaveValue(BRAND_COLOR);
    });

    it("E2. modifier le seul nom → PATCH exactement { assoName }", async () => {
      renderOptions();
      await appearanceReady();
      const user = userEvent.setup();

      await user.clear(screen.getByLabelText("Nom de la brasserie"));
      await user.type(screen.getByLabelText("Nom de la brasserie"), "Nouveau Nom");
      await user.click(screen.getByRole("button", { name: "Enregistrer l'apparence" }));

      await screen.findByText("Apparence enregistrée.");
      expect(patchCalls()).toHaveLength(1);
      expect(patchCalls()[0]!.body).toEqual({ assoName: "Nouveau Nom" });
    });

    it("E3. couleur invalide (#GGG) → message d'erreur, aucun PATCH", async () => {
      renderOptions();
      await appearanceReady();
      const user = userEvent.setup();

      await user.clear(screen.getByLabelText("Couleur de marque"));
      await user.type(screen.getByLabelText("Couleur de marque"), "#GGG");
      await user.click(screen.getByRole("button", { name: "Enregistrer l'apparence" }));

      expect(
        await screen.findByText("Couleur de marque attendue au format hexadécimal #RRGGBB."),
      ).toBeInTheDocument();
      expect(patchCalls()).toHaveLength(0);
    });

    it("E4. couleur vidée → PATCH { brandColor: null }", async () => {
      renderOptions();
      await appearanceReady();
      const user = userEvent.setup();

      await user.clear(screen.getByLabelText("Couleur de marque"));
      await user.click(screen.getByRole("button", { name: "Enregistrer l'apparence" }));

      await screen.findByText("Apparence enregistrée.");
      expect(patchCalls()).toHaveLength(1);
      expect(patchCalls()[0]!.body).toEqual({ brandColor: null });
    });

    it("E5. soumission sans modification → message dédié, aucun PATCH", async () => {
      renderOptions();
      await appearanceReady();
      const user = userEvent.setup();

      await user.click(screen.getByRole("button", { name: "Enregistrer l'apparence" }));

      expect(await screen.findByText("Aucune modification à enregistrer.")).toBeInTheDocument();
      expect(patchCalls()).toHaveLength(0);
    });

    it("E6. logo trop volumineux ou d'extension refusée → refus client, aucun POST", async () => {
      renderOptions();
      await appearanceReady();
      // `applyAccept: false` : on veut éprouver le contrôle **applicatif**
      // (`localLogoError`), pas le filtrage simulé du sélecteur de fichiers du
      // navigateur (qui masquerait un .exe avant même qu'il n'atteigne le champ).
      const user = userEvent.setup({ applyAccept: false });
      const input = screen.getByLabelText("Fichier de logo");

      const tooBig = new File([new Uint8Array(LOGO_MAX_BYTES + 1)], "grand.png", {
        type: "image/png",
      });
      await user.upload(input, tooBig);
      const maxKib = Math.round(LOGO_MAX_BYTES / 1024);
      expect(
        await screen.findByText(`Fichier trop volumineux : ${maxKib} Kio au maximum.`),
      ).toBeInTheDocument();
      expect(logoCalls()).toHaveLength(0);

      const badExt = new File(["x"], "virus.exe", { type: "application/octet-stream" });
      await user.upload(input, badExt);
      expect(
        await screen.findByText(`Format attendu : ${LOGO_ALLOWED_EXTENSIONS.join(", ")}.`),
      ).toBeInTheDocument();
      expect(logoCalls()).toHaveLength(0);
    });

    it("E7. dépôt d'un PNG valide → POST multipart (FormData), aucun en-tête content-type forcé", async () => {
      renderOptions();
      await appearanceReady();
      const user = userEvent.setup();
      const input = screen.getByLabelText("Fichier de logo");

      await user.upload(input, new File(["fake-png-bytes"], "logo.png", { type: "image/png" }));
      await user.click(screen.getByRole("button", { name: "Déposer le logo" }));

      await screen.findByText("Logo déposé.");
      expect(logoCalls()).toHaveLength(1);
      expect(logoCalls()[0]!.isFormData).toBe(true);
      expect(logoCalls()[0]!.hasHeaders).toBe(false);
    });

    it("E8. Retirer le logo → PATCH { logoPath: null }", async () => {
      renderOptions();
      await appearanceReady();
      const user = userEvent.setup();

      await user.click(screen.getByRole("button", { name: "Retirer le logo" }));

      await screen.findByText("Apparence enregistrée.");
      expect(patchCalls()).toHaveLength(1);
      expect(patchCalls()[0]!.body).toEqual({ logoPath: null });
    });

    it("E8bis. le bouton « Retirer le logo » est absent quand logoPath === null", async () => {
      settingsView = buildView({ logoPath: null });
      renderOptions();
      await appearanceReady();

      expect(screen.queryByRole("button", { name: "Retirer le logo" })).not.toBeInTheDocument();
    });

    it("E9. refus serveur 413 LOGO_TOO_LARGE → message du serveur affiché tel quel", async () => {
      logoStatus = 413;
      logoErrorBody = {
        error: {
          code: "LOGO_TOO_LARGE",
          message: "Fichier trop volumineux : 1024 Kio au maximum.",
        },
      };
      renderOptions();
      await appearanceReady();
      const user = userEvent.setup();
      const input = screen.getByLabelText("Fichier de logo");

      await user.upload(input, new File(["ok"], "logo.png", { type: "image/png" }));
      await user.click(screen.getByRole("button", { name: "Déposer le logo" }));

      expect(
        await screen.findByText("Fichier trop volumineux : 1024 Kio au maximum."),
      ).toBeInTheDocument();
    });

    it("E9bis. refus serveur 400 LOGO_UNSAFE_SVG → message du serveur affiché tel quel", async () => {
      logoStatus = 400;
      logoErrorBody = {
        error: { code: "LOGO_UNSAFE_SVG", message: "SVG refusé : contenu dangereux détecté." },
      };
      renderOptions();
      await appearanceReady();
      const user = userEvent.setup();
      const input = screen.getByLabelText("Fichier de logo");

      await user.upload(input, new File(["<svg></svg>"], "logo.svg", { type: "image/svg+xml" }));
      await user.click(screen.getByRole("button", { name: "Déposer le logo" }));

      expect(
        await screen.findByText("SVG refusé : contenu dangereux détecté."),
      ).toBeInTheDocument();
    });
  });

  // ───────────────────────────────────────────────────────────────────────
  // F. Sous-volet « Services ».
  // ───────────────────────────────────────────────────────────────────────
  describe("F. sous-volet Services", () => {
    it("F1. email non configuré → « Non configuré », aucun secret affiché", async () => {
      settingsView = buildView({}, { email: { configured: false } });
      renderOptions();
      await appearanceReady();

      expect(await screen.findByText("Non configuré")).toBeInTheDocument();
      expect(screen.queryByLabelText(/smtp|mot de passe|password/i)).not.toBeInTheDocument();
    });

    it("F1bis. email configuré → « Configuré »", async () => {
      settingsView = buildView({}, { email: { configured: true } });
      renderOptions();
      await appearanceReady();

      expect(await screen.findByText("Configuré")).toBeInTheDocument();
    });

    it("F2. réponse sans clé services → État indisponible, et les 4 sous-volets restent rendus", async () => {
      settingsView = buildView({}, null);
      renderOptions();
      await appearanceReady();

      expect(await screen.findByText("État indisponible")).toBeInTheDocument();
      for (const title of ["Apparence", "Accès", "Services", "Templates"]) {
        expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
      }
    });

    it("F3. météo activée + coordonnée vidée → refus local, aucun PATCH", async () => {
      renderOptions();
      await appearanceReady();
      const user = userEvent.setup();

      await user.click(screen.getByLabelText("Activer la météo (Open-Meteo)"));
      await user.click(screen.getByRole("button", { name: "Enregistrer les services" }));

      expect(
        await screen.findByText("La météo exige une latitude et une longitude."),
      ).toBeInTheDocument();
      expect(patchCalls()).toHaveLength(0);
    });

    it("F4. saisie « 48,8566 » (virgule décimale) → PATCH { weatherLatitudeMicroDeg: 48856600 }", async () => {
      renderOptions();
      await appearanceReady();
      const user = userEvent.setup();

      await user.type(screen.getByLabelText("Latitude (degrés décimaux)"), "48,8566");
      await user.click(screen.getByRole("button", { name: "Enregistrer les services" }));

      await screen.findByText("Services enregistrés.");
      expect(patchCalls()).toHaveLength(1);
      expect(patchCalls()[0]!.body).toEqual({ weatherLatitudeMicroDeg: 48_856_600 });
    });

    it("F5. latitude hors bornes (91) → refus local, aucun PATCH", async () => {
      renderOptions();
      await appearanceReady();
      const user = userEvent.setup();

      await user.type(screen.getByLabelText("Latitude (degrés décimaux)"), "91");
      await user.click(screen.getByRole("button", { name: "Enregistrer les services" }));

      expect(await screen.findByText(/Latitude attendue en degrés décimaux/i)).toBeInTheDocument();
      expect(patchCalls()).toHaveLength(0);
    });

    it("F6. aucune requête n'est émise vers un hôte externe (open-meteo)", async () => {
      renderOptions();
      await appearanceReady();

      expect(calls.some((c) => c.path.toLowerCase().includes("open-meteo"))).toBe(false);
    });
  });

  // ───────────────────────────────────────────────────────────────────────
  // G. Sous-volet « Templates ».
  // ───────────────────────────────────────────────────────────────────────
  describe("G. sous-volet Templates", () => {
    it("G1. exactement 3 gabarits proposés : LIST/TABLE/CARDS", async () => {
      const { container } = renderOptions();
      await appearanceReady();

      const radios = Array.from(
        container.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
      );
      expect(radios).toHaveLength(3);
      expect(radios.map((r) => r.value).sort()).toEqual(["CARDS", "LIST", "TABLE"]);
    });

    it("G2. changer de gabarit → PATCH { defaultDisplayTemplate: 'LIST' }", async () => {
      renderOptions();
      await appearanceReady();
      const user = userEvent.setup();

      await user.click(screen.getByRole("radio", { name: "Liste" }));
      await user.click(screen.getByRole("button", { name: "Enregistrer le gabarit" }));

      await screen.findByText("Gabarit enregistré.");
      expect(patchCalls()).toHaveLength(1);
      expect(patchCalls()[0]!.body).toEqual({ defaultDisplayTemplate: "LIST" });
    });

    it("G3. rôle non-admin : gabarit affiché en toutes lettres, aucun bouton radio", async () => {
      currentUser = buildUser(["brasseur"]);
      useSession.setState({ user: currentUser });
      renderOptions();
      await appearanceReady();

      expect(screen.getByText("Cartes")).toBeInTheDocument();
      expect(screen.queryAllByRole("radio")).toHaveLength(0);
    });
  });

  // ───────────────────────────────────────────────────────────────────────
  // H. Thème et couleur de marque (M10-11, ADR-14).
  // ───────────────────────────────────────────────────────────────────────
  describe("H. thème et couleur de marque (M10-11)", () => {
    it("H1. bascule visible pour un rôle non-admin (réglage de poste, pas du compte — ADR-14 §5)", async () => {
      currentUser = buildUser(["caisse"]);
      useSession.setState({ user: currentUser });
      renderOptions();
      await appearanceReady();

      expect(screen.getByRole("group", { name: "Thème de cet écran" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /clair/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /sombre/i })).toBeInTheDocument();
    });

    it("H2. cliquer Sombre l'annonce enfoncé, Clair ne l'est plus", async () => {
      renderOptions();
      await appearanceReady();
      const user = userEvent.setup();

      const clair = screen.getByRole("button", { name: /clair/i });
      const sombre = screen.getByRole("button", { name: /sombre/i });
      expect(clair).toHaveAttribute("aria-pressed", "true");

      await user.click(sombre);

      expect(sombre).toHaveAttribute("aria-pressed", "true");
      expect(clair).toHaveAttribute("aria-pressed", "false");
    });

    it("H3. couleur qui échoue l'AA (#5477B2) → avertissement avec ratio mesuré, aucun mot de conformité", async () => {
      renderOptions();
      await appearanceReady();
      const user = userEvent.setup();

      await user.clear(screen.getByLabelText("Couleur de marque"));
      await user.type(screen.getByLabelText("Couleur de marque"), "#5477B2");

      const warnings = await screen.findAllByRole("status");
      const text = warnings.map((w) => w.textContent).join(" ");
      expect(text).toMatch(/contraste insuffisant/i);
      expect(text).toMatch(/4[,.]3\d:1/);
      expect(text).not.toMatch(/\b(conforme|accessible|sûr|sûre|validé|validée)\b/i);
    });

    it("H4. couleur qui tient l'AA (#2E7D32) → aucun avertissement affiché", async () => {
      renderOptions();
      await appearanceReady();
      const user = userEvent.setup();

      await user.clear(screen.getByLabelText("Couleur de marque"));
      await user.type(screen.getByLabelText("Couleur de marque"), "#2E7D32");

      expect(screen.queryByText(/contraste insuffisant/i)).not.toBeInTheDocument();
    });
  });

  // ───────────────────────────────────────────────────────────────────────
  // I. Wording ADR-11.
  // ───────────────────────────────────────────────────────────────────────
  describe("I. wording ADR-11", () => {
    it("I1. aucun terme de verdict dans le texte rendu de l'écran d'options", async () => {
      const { container } = renderOptions();
      await appearanceReady();

      const forbidden =
        /\b(conforme|conformes|conformité|sûr|sûre|sûrs|sécurisé|sécurisée|validé|validée|garanti|garantie)\b/i;
      expect(forbidden.test(container.textContent ?? "")).toBe(false);
    });
  });
});
