import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "@/App";
import { GenericEngineEditor } from "@/features/recipes/GenericEngineEditor";
import { useRecipe } from "@/features/recipes/hooks";
import { createInputForDrinkType, engineForDrinkType } from "@/features/recipes/labels";
import type { RecipeDetail, RecipeEngine } from "@/lib/api";
import { useSession } from "@/stores/session";

const USER = {
  id: "u1",
  email: "brasseur@brasso.test",
  displayName: "Brasseur Test",
  roles: ["brasseur"],
};

// ── Faux serveur recettes (état en mémoire) ──────────────────────────────────

let recipes: RecipeDetail[] = [];
let nextId = 1;
let calls: { method: string; url: string; body: unknown }[] = [];

function makeRecipe(
  over: Partial<RecipeDetail> & { engine: RecipeEngine; name: string },
): RecipeDetail {
  const id = `r${nextId++}`;
  const now = new Date("2026-07-06T10:00:00Z").toISOString();
  return {
    id,
    familyId: id,
    version: 1,
    status: "DRAFT",
    notes: null,
    createdAt: now,
    updatedAt: now,
    beerDetails: null,
    altDetails: null,
    softDetails: null,
    ingredients: [],
    steps: [],
    ...over,
  };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function installFetch() {
  const impl = vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";
    const path = url.split("?")[0] ?? url;
    const query = new URL(url, "http://localhost").searchParams;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body });

    if (path.endsWith("/auth/me")) {
      return Promise.resolve(json(200, { user: USER }));
    }

    if (path.endsWith("/api/recipes") && method === "GET") {
      const engine = query.get("engine");
      const status = query.get("status");
      const filtered = recipes.filter(
        (r) => (!engine || r.engine === engine) && (!status || r.status === status),
      );
      return Promise.resolve(json(200, { recipes: filtered }));
    }

    if (path.endsWith("/api/recipes") && method === "POST") {
      const created = makeRecipe({
        engine: body.engine,
        name: body.name,
        notes: body.notes ?? null,
      });
      recipes.push(created);
      return Promise.resolve(json(201, { recipe: created }));
    }

    const id = path.match(/\/api\/recipes\/(.+)$/)?.[1];
    if (id) {
      const found = recipes.find((r) => r.id === id);
      if (!found) {
        return Promise.resolve(json(404, { error: { code: "NOT_FOUND", message: "introuvable" } }));
      }
      if (method === "GET") {
        return Promise.resolve(json(200, { recipe: found }));
      }
      if (method === "PATCH") {
        const updated: RecipeDetail = {
          ...found,
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.notes !== undefined ? { notes: body.notes } : {}),
          updatedAt: new Date().toISOString(),
        };
        recipes = recipes.map((r) => (r.id === id ? updated : r));
        return Promise.resolve(json(200, { recipe: updated }));
      }
    }

    return Promise.resolve(json(404, { error: { code: "NOT_FOUND", message: "introuvable" } }));
  });
  vi.stubGlobal("fetch", impl);
}

function renderApp(initialEntries: string[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={initialEntries}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  recipes = [];
  nextId = 1;
  calls = [];
  useSession.setState({ user: null });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("mapping type de boisson → moteur", () => {
  it("un fermenté alternatif mappe vers ALT_FERMENTED avec baseType", () => {
    expect(engineForDrinkType("GINGER_BEER")).toBe("ALT_FERMENTED");
    expect(createInputForDrinkType("GINGER_BEER", "Ma GB")).toEqual({
      engine: "ALT_FERMENTED",
      name: "Ma GB",
      altDetails: { baseType: "GINGER_BEER" },
    });
  });

  it("bière → BEER, limonade → SOFT_DRINK (sans détail imposé)", () => {
    expect(createInputForDrinkType("BIERE", "IPA")).toEqual({ engine: "BEER", name: "IPA" });
    expect(engineForDrinkType("LIMONADE")).toBe("SOFT_DRINK");
    expect(createInputForDrinkType("LIMONADE", "Citron")).toEqual({
      engine: "SOFT_DRINK",
      name: "Citron",
    });
  });
});

describe("liste des recettes", () => {
  it("affiche les recettes renvoyées par l'API", async () => {
    recipes.push(makeRecipe({ engine: "BEER", name: "IPA maison" }));
    recipes.push(makeRecipe({ engine: "SOFT_DRINK", name: "Limonade citron" }));
    installFetch();
    renderApp(["/recipes"]);

    expect(await screen.findByText("IPA maison")).toBeInTheDocument();
    expect(screen.getByText("Limonade citron")).toBeInTheDocument();
  });

  it("liste vide → invite à créer une recette", async () => {
    installFetch();
    renderApp(["/recipes"]);

    expect(await screen.findByText(/aucune recette/i)).toBeInTheDocument();
  });
});

describe("écran recettes — chargement / erreur (M10-07, plan de test point G)", () => {
  it("affiche l'état de chargement via role=status avec son libellé, puis les recettes une fois résolues", async () => {
    let resolveRecipes: (value: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => {
      resolveRecipes = resolve;
    });
    const impl = vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const path = url.split("?")[0] ?? url;
      if (path.endsWith("/auth/me")) return Promise.resolve(json(200, { user: USER }));
      if (path.endsWith("/api/recipes") && method === "GET") return pending;
      return Promise.resolve(json(404, { error: { code: "NOT_FOUND", message: "introuvable" } }));
    });
    vi.stubGlobal("fetch", impl);

    renderApp(["/recipes"]);

    expect(await screen.findByRole("status")).toHaveTextContent("Chargement des recettes…");

    resolveRecipes(json(200, { recipes: [] }));

    expect(await screen.findByText(/aucune recette/i)).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("erreur de chargement → role=alert avec le message attendu ; « Réessayer » relance la requête", async () => {
    const user = userEvent.setup();
    let getCalls = 0;
    const impl = vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const path = url.split("?")[0] ?? url;
      if (path.endsWith("/auth/me")) return Promise.resolve(json(200, { user: USER }));
      if (path.endsWith("/api/recipes") && method === "GET") {
        getCalls += 1;
        return Promise.resolve(json(500, { error: { code: "INTERNAL", message: "boom" } }));
      }
      return Promise.resolve(json(404, { error: { code: "NOT_FOUND", message: "introuvable" } }));
    });
    vi.stubGlobal("fetch", impl);

    renderApp(["/recipes"]);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Impossible de charger les recettes.");

    const before = getCalls;
    await user.click(screen.getByRole("button", { name: /réessayer/i }));
    await waitFor(() => expect(getCalls).toBeGreaterThan(before));
  });
});

// M10-09 §A/B/C — la liste et la création ont perdu leur en-tête dupliqué au
// profit du bandeau unifié dans cette session ; aucun test au-delà de /stock
// et du Jour J (shell-header.test.tsx) ne couvrait cette migration précise.
describe("bandeau (M10-09) — identité et badge sur les écrans recettes", () => {
  it("identité et badge affichés sur la liste (/recipes)", async () => {
    installFetch();
    renderApp(["/recipes"]);

    await screen.findByRole("heading", { name: "Recettes" });
    expect(await screen.findByText("Brasso")).toBeInTheDocument();
    expect(await screen.findByLabelText(/^Connecté : Brasseur Test —/)).toBeInTheDocument();
  });

  it("identité et badge affichés sur la création (/recipes/new)", async () => {
    installFetch();
    renderApp(["/recipes/new"]);

    await screen.findByLabelText(/type de boisson/i);
    expect(await screen.findByText("Brasso")).toBeInTheDocument();
    expect(await screen.findByLabelText(/^Connecté : Brasseur Test —/)).toBeInTheDocument();
  });
});

describe("création d'une recette", () => {
  it("type ginger beer → POST moteur ALT_FERMENTED puis ouverture de l'éditeur", async () => {
    installFetch();
    const user = userEvent.setup();
    renderApp(["/recipes/new"]);

    await user.selectOptions(await screen.findByLabelText(/type de boisson/i), "GINGER_BEER");
    expect(screen.getByText("Fermenté alternatif")).toBeInTheDocument(); // moteur proposé

    await user.type(screen.getByLabelText(/nom de la recette/i), "Ginger du fût");
    await user.click(screen.getByRole("button", { name: /créer et ouvrir/i }));

    // Redirection vers l'éditeur : en-tête portant le nom de la recette créée.
    expect(await screen.findByRole("heading", { name: "Ginger du fût" })).toBeInTheDocument();

    const post = calls.find((c) => c.method === "POST" && c.url.endsWith("/api/recipes"));
    expect(post?.body).toEqual({
      engine: "ALT_FERMENTED",
      name: "Ginger du fût",
      altDetails: { baseType: "GINGER_BEER" },
    });
  });
});

/**
 * Harness du shell générique : charge la recette via `useRecipe` (comme la page
 * `RecipeEditorPage`) puis rend `GenericEngineEditor`. Reproduit la resynchro de la
 * prop après sauvegarde (`setQueryData`), nécessaire pour voir « enregistrées ».
 */
function GenericEditorHarness({ id }: { id: string }) {
  const recipe = useRecipe(id);
  return recipe.data ? <GenericEngineEditor recipe={recipe.data} /> : null;
}

describe("shell éditeur générique (repli moteur sans éditeur dédié)", () => {
  it("modifier le nom lève l'indicateur dirty puis PATCH à l'enregistrement", async () => {
    // BEER/ALT/SOFT ont désormais leur éditeur dédié : le shell générique n'est plus
    // atteint par le routage. On le teste donc en isolation (repli sanctuarisé).
    const recipe = makeRecipe({ engine: "SOFT_DRINK", name: "Limonade maison" });
    recipes.push(recipe);
    installFetch();
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <GenericEditorHarness id={recipe.id} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const nameInput = await screen.findByLabelText("Nom");
    expect(screen.queryByText(/modifications non enregistrées/i)).not.toBeInTheDocument();

    await user.clear(nameInput);
    await user.type(nameInput, "Limonade maison v2");
    expect(screen.getByText(/modifications non enregistrées/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /enregistrer/i }));

    expect(await screen.findByText(/modifications enregistrées/i)).toBeInTheDocument();
    const patch = calls.find((c) => c.method === "PATCH");
    expect(patch?.body).toMatchObject({ name: "Limonade maison v2" });
  });
});
