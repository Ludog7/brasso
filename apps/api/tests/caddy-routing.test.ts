import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * Garde de routage Caddy (M10-13 §F, ticket DoD : « vérifié, pas supposé »).
 *
 * Ce test lit le `Caddyfile` **réel** du dépôt et vérifie que les deux routes de
 * logo tombent sous un motif effectivement redirigé vers l'API. Il ne rejoue
 * pas Caddy — il lit sa configuration déclarative — mais il échoue si quelqu'un
 * déplace une route hors de `/api/*` ou retire `/api/*` de la liste `@api`
 * : c'est le mode de défaillance de #215, qu'aucun test applicatif ne voyait
 * (Caddy n'est pas dans le chemin des tests API/E2E internes).
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const CADDYFILE_PATH = path.resolve(here, "../../../Caddyfile");

/** Traduit un motif Caddy simple (`/api/*`, `/health`) en test de correspondance. */
function matchesCaddyPathPattern(pattern: string, route: string): boolean {
  if (pattern.endsWith("/*")) {
    const prefix = pattern.slice(0, -1); // conserve le slash final du préfixe
    return route.startsWith(prefix);
  }
  return pattern === route;
}

describe("Caddyfile — routage de /api/settings/logo (M10-13 §F)", () => {
  const content = readFileSync(CADDYFILE_PATH, "utf8");
  const match = content.match(/^\s*@api\s+path\s+(.+)$/m);

  it("la ligne `@api path …` existe dans le Caddyfile", () => {
    expect(match, "ligne `@api path …` introuvable dans le Caddyfile").not.toBeNull();
  });

  const patterns = match ? match[1]!.trim().split(/\s+/) : [];
  const routeCovered = (route: string): boolean =>
    patterns.some((pattern) => matchesCaddyPathPattern(pattern, route));

  it("POST /api/settings/logo (dépôt) est couvert par un motif @api", () => {
    expect(routeCovered("/api/settings/logo")).toBe(true);
  });

  it("GET /api/settings/logo (service public) est couvert par le même motif", () => {
    expect(routeCovered("/api/settings/logo")).toBe(true);
  });

  it("GET/PATCH /api/settings reste couvert (garde de non-régression)", () => {
    expect(routeCovered("/api/settings")).toBe(true);
  });

  it("une route hypothétique à la racine (hors /api/*, /auth/*, /health, /webhooks/*) n'est PAS couverte — preuve que le test discrimine réellement", () => {
    expect(routeCovered("/settings/logo")).toBe(false);
  });
});
