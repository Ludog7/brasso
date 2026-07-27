/**
 * Bascule d'utilisateur par PIN (M10-09 §D, ADR-13) — sélecteur, saisie,
 * messages non divulgants, renouvellement imposé, verrouillage automatique,
 * hors ligne. Monté par `App` et sa route, jamais le composant seul.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "@/App";
import type { PinSelectorUser, User } from "@/lib/api";
import { useSession } from "@/stores/session";

function buildUser(roles: string[], over: Partial<User> = {}): User {
  return {
    id: "u1",
    email: "u@brasso.test",
    displayName: "Admin Principal",
    roles,
    ...over,
  };
}

const SWITCHED_USER: User = {
  id: "u2",
  email: "basile@brasso.test",
  displayName: "Basile Relève",
  roles: ["caisse"],
};

type SwitchOutcome = "success" | "invalid" | "locked" | "renewal";
type RenewOutcome = "success" | "format" | "trivial";
type LoginOutcome = "success" | "renewal";

let activeUser: User | null;
let selectorUsers: PinSelectorUser[];
let switchOutcome: SwitchOutcome;
let lockRetryAfterSeconds: number;
let renewOutcome: RenewOutcome;
let loginOutcome: LoginOutcome;
let alertsShould401: boolean;
let publicBrandColor: string | null;
let calls: { method: string; path: string; body: unknown }[];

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
      const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path, body });

      if (path.endsWith("/auth/me")) {
        return activeUser
          ? Promise.resolve(json(200, { user: activeUser, authMethod: "PASSWORD" }))
          : Promise.resolve(
              json(401, {
                error: { code: "UNAUTHENTICATED", message: "Authentification requise" },
              }),
            );
      }
      if (path.endsWith("/api/settings/public") && method === "GET") {
        return Promise.resolve(
          json(200, { assoName: "Brasserie Test", logoPath: null, brandColor: publicBrandColor }),
        );
      }
      if (path.endsWith("/api/alerts") && method === "GET") {
        return alertsShould401
          ? Promise.resolve(
              json(401, {
                error: { code: "UNAUTHENTICATED", message: "Authentification requise" },
              }),
            )
          : Promise.resolve(json(200, { alerts: [] }));
      }

      if (path.endsWith("/auth/pin/users") && method === "GET") {
        return Promise.resolve(json(200, { users: selectorUsers }));
      }
      if (path.endsWith("/auth/pin/switch") && method === "POST") {
        if (switchOutcome === "invalid") {
          return Promise.resolve(
            json(401, { error: { code: "INVALID_PIN", message: "Code invalide." } }),
          );
        }
        if (switchOutcome === "locked") {
          return Promise.resolve(
            json(429, {
              error: {
                code: "PIN_LOCKED",
                message: "Compte temporairement verrouillé",
                details: { retryAfterSeconds: lockRetryAfterSeconds },
              },
            }),
          );
        }
        if (switchOutcome === "renewal") {
          return Promise.resolve(
            json(409, {
              error: { code: "PIN_RENEWAL_REQUIRED", message: "Renouvellement requis" },
            }),
          );
        }
        activeUser = SWITCHED_USER;
        return Promise.resolve(json(200, { user: SWITCHED_USER, authMethod: "PIN" }));
      }
      if (path.endsWith("/auth/pin/renew") && method === "POST") {
        if (renewOutcome === "format") {
          return Promise.resolve(
            json(400, {
              error: {
                code: "PIN_FORMAT",
                message: "Format de code invalide",
                details: { requiredLength: 6 },
              },
            }),
          );
        }
        if (renewOutcome === "trivial") {
          return Promise.resolve(
            json(400, {
              error: {
                code: "PIN_TRIVIAL",
                message: "Code trop simple",
                details: { rejection: "UNCHANGED" },
              },
            }),
          );
        }
        activeUser = SWITCHED_USER;
        return Promise.resolve(json(200, { user: SWITCHED_USER, authMethod: "PIN" }));
      }
      if (path.endsWith("/auth/login") && method === "POST") {
        if (loginOutcome === "renewal") {
          return Promise.resolve(
            json(409, {
              error: { code: "PIN_RENEWAL_REQUIRED", message: "Renouvellement requis" },
            }),
          );
        }
        activeUser = buildUser(["admin"]);
        return Promise.resolve(json(200, { user: activeUser }));
      }
      if (path.endsWith("/auth/logout") && method === "POST") {
        activeUser = null;
        return Promise.resolve(json(200, { ok: true }));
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
const loginReady = () => screen.findByRole("heading", { name: /connexion/i });

async function openSwitchDialog(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(screen.getByRole("button", { name: /changer d'utilisateur/i }));
  return screen.getByRole("dialog");
}

async function pickUser(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
  displayName: string,
): Promise<void> {
  await user.click(await within(dialog).findByRole("button", { name: displayName }));
}

async function typeDigits(
  user: ReturnType<typeof userEvent.setup>,
  container: HTMLElement,
  pin: string,
): Promise<void> {
  for (const digit of pin) {
    await user.click(within(container).getByRole("button", { name: digit }));
  }
}

beforeEach(() => {
  calls = [];
  activeUser = buildUser(["admin"]);
  selectorUsers = [{ id: "u2", displayName: "Basile Relève" }];
  switchOutcome = "success";
  lockRetryAfterSeconds = 300;
  renewOutcome = "success";
  loginOutcome = "success";
  alertsShould401 = false;
  publicBrandColor = null;
  installFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.setState({ user: null, authMethod: null, locked: false });
});

describe("bascule d'utilisateur par PIN (M10-09 §D, ADR-13)", () => {
  describe("D. bascule en 2 clics", () => {
    it("liste des comptes : noms d'affichage seuls (ni courriel, ni rôle, ni état de verrouillage)", async () => {
      const user = userEvent.setup();
      renderApp("/");
      await homeReady();
      const dialog = await openSwitchDialog(user);

      expect(
        await within(dialog).findByRole("button", { name: "Basile Relève" }),
      ).toBeInTheDocument();
      expect(within(dialog).queryByText(/@/)).not.toBeInTheDocument();
      expect(within(dialog).queryByText(/verrouill/i)).not.toBeInTheDocument();
      expect(
        within(dialog).queryByText(/administrateur|brasseur|caisse|rgpd/i),
      ).not.toBeInTheDocument();
      expect(calls.some((c) => c.path.endsWith("/auth/pin/users"))).toBe(true);
    });

    it("parcours nominal à 4 chiffres : session adoptée, modale fermée", async () => {
      const user = userEvent.setup();
      renderApp("/");
      await homeReady();
      const dialog = await openSwitchDialog(user);
      await pickUser(user, dialog, "Basile Relève");
      await typeDigits(user, dialog, "1234");
      await user.click(within(dialog).getByRole("button", { name: "Valider" }));

      expect(await screen.findByLabelText(/^Connecté : Basile Relève —/)).toBeInTheDocument();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      const switchCall = calls.filter((c) => c.path.endsWith("/auth/pin/switch")).at(-1);
      expect(switchCall?.body).toMatchObject({ userId: "u2", pin: "1234" });
    });

    it("parcours à 6 chiffres : soumission automatique, un seul POST", async () => {
      const user = userEvent.setup();
      renderApp("/");
      await homeReady();
      const dialog = await openSwitchDialog(user);
      await pickUser(user, dialog, "Basile Relève");
      await typeDigits(user, dialog, "917342");

      await screen.findByLabelText(/^Connecté : Basile Relève —/);
      expect(calls.filter((c) => c.path.endsWith("/auth/pin/switch"))).toHaveLength(1);
    });

    it("« Valider » indisponible avant 4 chiffres, disponible à partir de 4", async () => {
      const user = userEvent.setup();
      renderApp("/");
      await homeReady();
      const dialog = await openSwitchDialog(user);
      await pickUser(user, dialog, "Basile Relève");

      const validate = within(dialog).getByRole("button", { name: "Valider" });
      expect(validate).toBeDisabled();

      await typeDigits(user, dialog, "123");
      expect(validate).toBeDisabled();

      await typeDigits(user, dialog, "4");
      expect(validate).toBeEnabled();
    });

    it("les chiffres saisis ne sont jamais rendus en clair ; le compte est annoncé", async () => {
      const user = userEvent.setup();
      renderApp("/");
      await homeReady();
      const dialog = await openSwitchDialog(user);
      await pickUser(user, dialog, "Basile Relève");
      await typeDigits(user, dialog, "12");

      expect(within(dialog).getByRole("status")).toHaveAccessibleName("2 chiffres saisis");
      expect(within(dialog).queryByText("12")).not.toBeInTheDocument();
    });

    it("cibles tactiles ≥ 48 px (min-h-14, size lg)", async () => {
      const user = userEvent.setup();
      renderApp("/");
      await homeReady();
      const dialog = await openSwitchDialog(user);
      await pickUser(user, dialog, "Basile Relève");

      expect(within(dialog).getByRole("button", { name: "1" })).toHaveClass("min-h-14");
    });

    it("bascule réussie : /auth/me est refetché après coup et fait autorité", async () => {
      const user = userEvent.setup();
      renderApp("/");
      await homeReady();
      const meBefore = calls.filter((c) => c.path.endsWith("/auth/me")).length;

      const dialog = await openSwitchDialog(user);
      await pickUser(user, dialog, "Basile Relève");
      await typeDigits(user, dialog, "1234");
      await user.click(within(dialog).getByRole("button", { name: "Valider" }));

      await screen.findByLabelText(/^Connecté : Basile Relève —/);
      const meAfter = calls.filter((c) => c.path.endsWith("/auth/me")).length;
      expect(meAfter).toBeGreaterThan(meBefore);
    });

    it("aucun scintillement de thème : classe .dark et --brand inchangés pendant la bascule (M10-11, ADR-14 §5)", async () => {
      // Le thème (mode + couleur de marque) ne dépend que du poste et de
      // l'identité publique — ni de `user` ni de la session — donc une
      // relève de compte ne doit produire aucune repeinte de l'écran.
      publicBrandColor = "#2E7D32";
      const user = userEvent.setup();
      renderApp("/");
      await homeReady();
      await waitFor(() =>
        expect(document.documentElement.style.getPropertyValue("--brand")).not.toBe(""),
      );

      const classBefore = document.documentElement.className;
      const brandBefore = document.documentElement.style.getPropertyValue("--brand");

      const dialog = await openSwitchDialog(user);
      await pickUser(user, dialog, "Basile Relève");
      await typeDigits(user, dialog, "1234");
      await user.click(within(dialog).getByRole("button", { name: "Valider" }));
      await screen.findByLabelText(/^Connecté : Basile Relève —/);

      expect(document.documentElement.className).toBe(classBefore);
      expect(document.documentElement.style.getPropertyValue("--brand")).toBe(brandBefore);
    });
  });

  describe("E. messages non divulgants", () => {
    it("401 INVALID_PIN → « Code invalide. » exactement, aucun compteur", async () => {
      switchOutcome = "invalid";
      const user = userEvent.setup();
      renderApp("/");
      await homeReady();
      const dialog = await openSwitchDialog(user);
      await pickUser(user, dialog, "Basile Relève");
      await typeDigits(user, dialog, "1234");
      await user.click(within(dialog).getByRole("button", { name: "Valider" }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Code invalide.");
      expect(alert.textContent).not.toMatch(/essai|tentative|restant/i);
    });

    it("deux échecs successifs produisent le même message", async () => {
      switchOutcome = "invalid";
      const user = userEvent.setup();
      renderApp("/");
      await homeReady();
      const dialog = await openSwitchDialog(user);
      await pickUser(user, dialog, "Basile Relève");

      await typeDigits(user, dialog, "1111");
      await user.click(within(dialog).getByRole("button", { name: "Valider" }));
      const first = (await screen.findByRole("alert")).textContent;

      const dialogAgain = screen.getByRole("dialog");
      await typeDigits(user, dialogAgain, "2222");
      await user.click(within(dialogAgain).getByRole("button", { name: "Valider" }));
      const second = (await screen.findByRole("alert")).textContent;

      expect(first).toBe("Code invalide.");
      expect(second).toBe("Code invalide.");
    });

    it("429 PIN_LOCKED (300 s) → « réessayez dans 5 minutes », jamais « contactez un administrateur »", async () => {
      switchOutcome = "locked";
      lockRetryAfterSeconds = 300;
      const user = userEvent.setup();
      renderApp("/");
      await homeReady();
      const dialog = await openSwitchDialog(user);
      await pickUser(user, dialog, "Basile Relève");
      await typeDigits(user, dialog, "1234");
      await user.click(within(dialog).getByRole("button", { name: "Valider" }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(/réessayez dans 5 minutes/i);
      expect(alert.textContent).not.toMatch(/contactez/i);
    });

    it("429 PIN_LOCKED (30 s) → « moins d'une minute »", async () => {
      switchOutcome = "locked";
      lockRetryAfterSeconds = 30;
      const user = userEvent.setup();
      renderApp("/");
      await homeReady();
      const dialog = await openSwitchDialog(user);
      await pickUser(user, dialog, "Basile Relève");
      await typeDigits(user, dialog, "1234");
      await user.click(within(dialog).getByRole("button", { name: "Valider" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(/moins d'une minute/i);
    });
  });

  describe("F. renouvellement imposé (ADR-13 §5)", () => {
    it("depuis la bascule : 409 bascule sur le renouvellement, sans échappatoire, session ouverte au bout", async () => {
      switchOutcome = "renewal";
      renewOutcome = "success";
      const user = userEvent.setup();
      renderApp("/");
      await homeReady();
      const dialog = await openSwitchDialog(user);
      await pickUser(user, dialog, "Basile Relève");
      await typeDigits(user, dialog, "1234");
      await user.click(within(dialog).getByRole("button", { name: "Valider" }));

      expect(await screen.findByText(/doit être renouvelé/i)).toBeInTheDocument();

      // Sans échappatoire : ni Échap...
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      expect(screen.getByText(/doit être renouvelé/i)).toBeInTheDocument();

      // ...ni clic sur le fond.
      fireEvent.click(screen.getByRole("dialog").parentElement as HTMLElement);
      expect(screen.getByRole("dialog")).toBeInTheDocument();

      // Nouveau code à 6 chiffres, non trivial → renouvellement, session ouverte.
      await typeDigits(user, screen.getByRole("dialog"), "482915");

      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      const renewCall = calls.filter((c) => c.path.endsWith("/auth/pin/renew")).at(-1);
      expect(renewCall?.body).toMatchObject({ userId: "u2", pin: "1234", newPin: "482915" });
      expect(await screen.findByLabelText(/^Connecté : Basile Relève —/)).toBeInTheDocument();
    });

    it("depuis la connexion par mot de passe : 409 bascule l'écran vers le renouvellement, session ouverte, retour à /", async () => {
      activeUser = null;
      loginOutcome = "renewal";
      renewOutcome = "success";
      const user = userEvent.setup();
      renderApp("/login");
      await loginReady();

      await user.type(screen.getByLabelText(/e-mail/i), "admin@brasso.test");
      await user.type(screen.getByLabelText(/mot de passe/i), "correct-horse");
      await user.click(screen.getByRole("button", { name: /se connecter/i }));

      expect(
        await screen.findByRole("heading", { name: "Nouveau code exigé" }),
      ).toBeInTheDocument();

      await typeDigits(user, document.body, "482915");

      expect(await screen.findByRole("heading", { name: /^Bonjour/ })).toBeInTheDocument();
      const renewCall = calls.filter((c) => c.path.endsWith("/auth/pin/renew")).at(-1);
      expect(renewCall?.body).toMatchObject({
        email: "admin@brasso.test",
        password: "correct-horse",
        newPin: "482915",
      });
    });

    it("nouveau code trivial (123456, 111111) → refusé côté client, aucun appel serveur", async () => {
      switchOutcome = "renewal";
      const user = userEvent.setup();
      renderApp("/");
      await homeReady();
      const dialog = await openSwitchDialog(user);
      await pickUser(user, dialog, "Basile Relève");
      await typeDigits(user, dialog, "1234");
      await user.click(within(dialog).getByRole("button", { name: "Valider" }));
      await screen.findByText(/doit être renouvelé/i);

      await typeDigits(user, screen.getByRole("dialog"), "123456");
      expect(await screen.findByText(/se suivent/i)).toBeInTheDocument();
      expect(calls.some((c) => c.path.endsWith("/auth/pin/renew"))).toBe(false);

      await typeDigits(user, screen.getByRole("dialog"), "111111");
      expect(await screen.findByText(/identiques/i)).toBeInTheDocument();
      expect(calls.some((c) => c.path.endsWith("/auth/pin/renew"))).toBe(false);
    });

    it("400 PIN_FORMAT (requiredLength 6) → « Le code doit comporter exactement 6 chiffres. »", async () => {
      switchOutcome = "renewal";
      renewOutcome = "format";
      const user = userEvent.setup();
      renderApp("/");
      await homeReady();
      const dialog = await openSwitchDialog(user);
      await pickUser(user, dialog, "Basile Relève");
      await typeDigits(user, dialog, "1234");
      await user.click(within(dialog).getByRole("button", { name: "Valider" }));
      await screen.findByText(/doit être renouvelé/i);

      await typeDigits(user, screen.getByRole("dialog"), "482915");

      expect(
        await screen.findByText("Le code doit comporter exactement 6 chiffres."),
      ).toBeInTheDocument();
    });

    it("400 PIN_TRIVIAL renvoyé par le serveur → motif traduit en clair", async () => {
      switchOutcome = "renewal";
      renewOutcome = "trivial";
      const user = userEvent.setup();
      renderApp("/");
      await homeReady();
      const dialog = await openSwitchDialog(user);
      await pickUser(user, dialog, "Basile Relève");
      await typeDigits(user, dialog, "1234");
      await user.click(within(dialog).getByRole("button", { name: "Valider" }));
      await screen.findByText(/doit être renouvelé/i);

      await typeDigits(user, screen.getByRole("dialog"), "482915");

      expect(await screen.findByText(/identique au précédent/i)).toBeInTheDocument();
    });
  });

  describe("G. verrouillage automatique", () => {
    it("un vrai 401 hors /auth/* déclenche la modale « Session verrouillée »", async () => {
      alertsShould401 = true;
      renderApp("/");
      await homeReady();

      expect(
        await screen.findByRole("heading", { name: "Session verrouillée" }),
      ).toBeInTheDocument();
    });

    it("l'écran de travail reste monté derrière la modale de verrouillage", async () => {
      alertsShould401 = true;
      renderApp("/");
      await homeReady();
      await screen.findByRole("heading", { name: "Session verrouillée" });

      expect(screen.getByRole("heading", { name: /^Bonjour/ })).toBeInTheDocument();
    });

    it("un 401 sur /auth/me (non connecté) ne déclenche pas la modale", async () => {
      activeUser = null;
      renderApp("/");
      await loginReady();

      expect(
        screen.queryByRole("heading", { name: "Session verrouillée" }),
      ).not.toBeInTheDocument();
      expect(useSession.getState().locked).toBe(false);
    });

    it("une bascule réussie depuis la modale de verrouillage la referme et rend la main à l'écran conservé", async () => {
      alertsShould401 = true;
      const user = userEvent.setup();
      renderApp("/");
      await homeReady();
      await screen.findByRole("heading", { name: "Session verrouillée" });
      const dialog = screen.getByRole("dialog");

      // Le poste vient de se ré-authentifier : le serveur ne refuse plus les
      // requêtes suivantes (sans quoi la relève elle-même relèverait le verrou).
      alertsShould401 = false;
      await pickUser(user, dialog, "Basile Relève");
      await typeDigits(user, dialog, "1234");
      await user.click(within(dialog).getByRole("button", { name: "Valider" }));

      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(screen.getByRole("heading", { name: /^Bonjour/ })).toBeInTheDocument();
    });
  });

  describe("H. hors ligne", () => {
    it("bascule indisponible hors ligne : ni pavé ni liste, aucun appel à /auth/pin/users", async () => {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      const user = userEvent.setup();
      renderApp("/");
      await homeReady();

      expect(screen.getByRole("button", { name: /changer d'utilisateur/i })).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: /changer d'utilisateur/i }));

      expect(await screen.findByText(/indisponible hors ligne/i)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "1" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Basile Relève" })).not.toBeInTheDocument();
      expect(calls.some((c) => c.path.endsWith("/auth/pin/users"))).toBe(false);
    });

    it("le reste du bandeau (identité, badge) continue de fonctionner hors ligne", async () => {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      renderApp("/");
      await homeReady();

      expect(await screen.findByText("Brasserie Test")).toBeInTheDocument();
      expect(await screen.findByLabelText(/^Connecté : Admin Principal —/)).toBeInTheDocument();
    });
  });
});
