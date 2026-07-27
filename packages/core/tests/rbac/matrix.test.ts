import { describe, expect, it } from "vitest";

import {
  type Action,
  ACTIONS,
  can,
  isRole,
  RBAC_MATRIX,
  type Resource,
  RESOURCES,
  type Role,
  roleCan,
  ROLES,
} from "../../src/rbac/matrix.js";

// ─────────────────────────────────────────────────────────────────────────────
// M10-08, plan de test §A — la matrice a migré depuis `apps/api` vers `core`
// (ADR-12) pour que le front la restitue. Ce fichier porte sa couverture
// **propre** à `core` (80 % avant ce fichier, cf. rapport testeur) ; la
// non-régression du déplacement reste asservie par `apps/api/tests/rbac.test.ts`
// (inchangé), qui teste désormais la même table via le ré-export.
// ─────────────────────────────────────────────────────────────────────────────

// A1. Univers de la matrice — valeurs exactes.
describe("A1 — univers de la matrice", () => {
  it("ROLES = les 4 rôles V1, dans cet ordre", () => {
    expect(ROLES).toEqual(["admin", "brasseur", "caisse", "rgpd"]);
    expect(ROLES).toHaveLength(4);
  });

  it("RESOURCES = les 9 ressources protégées, dont `options` (ADR-12)", () => {
    expect(RESOURCES).toEqual([
      "recettes",
      "stocks",
      "membres",
      "transactions",
      "mapping",
      "affichage",
      "parametres",
      "options",
      "auditLog",
    ]);
    expect(RESOURCES).toHaveLength(9);
    expect(RESOURCES).toContain("options");
  });

  it("ACTIONS = CRUD + export + anonymize (6 actions)", () => {
    expect(ACTIONS).toEqual(["create", "read", "update", "delete", "export", "anonymize"]);
    expect(ACTIONS).toHaveLength(6);
  });
});

// A2. RBAC_MATRIX cellule par cellule — restatement écrit indépendamment (même
// précaution que `apps/api/tests/rbac.test.ts` : ne pas tester la matrice
// contre elle-même).
const CRUD: Action[] = ["create", "read", "update", "delete"];

const EXPECTED: Record<Resource, Record<Role, Action[]>> = {
  recettes: { admin: CRUD, brasseur: CRUD, caisse: ["read"], rgpd: [] },
  stocks: { admin: CRUD, brasseur: CRUD, caisse: ["read"], rgpd: [] },
  membres: {
    admin: CRUD,
    brasseur: [],
    caisse: [],
    rgpd: ["create", "read", "update", "delete", "export", "anonymize"],
  },
  transactions: { admin: CRUD, brasseur: ["read"], caisse: ["read"], rgpd: [] },
  mapping: { admin: CRUD, brasseur: ["read"], caisse: CRUD, rgpd: [] },
  affichage: { admin: CRUD, brasseur: ["read", "update"], caisse: ["read", "update"], rgpd: [] },
  parametres: { admin: CRUD, brasseur: [], caisse: [], rgpd: [] },
  // ADR-12 : lecture pour les 4 rôles, écriture pour le seul admin.
  options: { admin: CRUD, brasseur: ["read"], caisse: ["read"], rgpd: ["read"] },
  auditLog: { admin: ["read"], brasseur: [], caisse: [], rgpd: ["read"] },
};

describe("A2 — RBAC_MATRIX cellule par cellule (§3.5 + ADR-12)", () => {
  it("chaque cellule (ressource × rôle) contient exactement les actions attendues", () => {
    for (const resource of RESOURCES) {
      for (const role of ROLES) {
        expect(RBAC_MATRIX[resource][role], `${resource}/${role}`).toEqual(
          EXPECTED[resource][role],
        );
      }
    }
  });

  it("options (ADR-12) : admin CRUD ; brasseur/caisse/rgpd en lecture seule", () => {
    expect(RBAC_MATRIX.options.admin).toEqual(CRUD);
    expect(RBAC_MATRIX.options.brasseur).toEqual(["read"]);
    expect(RBAC_MATRIX.options.caisse).toEqual(["read"]);
    expect(RBAC_MATRIX.options.rgpd).toEqual(["read"]);
  });

  it("parametres reste strictement inchangé par ADR-12 : admin CRUD, rien pour les trois autres", () => {
    expect(RBAC_MATRIX.parametres.admin).toEqual(CRUD);
    expect(RBAC_MATRIX.parametres.brasseur).toEqual([]);
    expect(RBAC_MATRIX.parametres.caisse).toEqual([]);
    expect(RBAC_MATRIX.parametres.rgpd).toEqual([]);
  });

  it("membres/rgpd : CRUD + export + anonymize (séparation des pouvoirs §3.4)", () => {
    expect(RBAC_MATRIX.membres.rgpd).toEqual([
      "create",
      "read",
      "update",
      "delete",
      "export",
      "anonymize",
    ]);
  });
});

// A3. isRole.
describe("A3 — isRole", () => {
  it("vrai pour les 4 clés connues", () => {
    for (const role of ROLES) {
      expect(isRole(role), role).toBe(true);
    }
  });

  it("faux pour une casse différente, une chaîne vide, ou un libellé métier non-clé", () => {
    expect(isRole("Admin")).toBe(false);
    expect(isRole("")).toBe(false);
    expect(isRole("trésorier")).toBe(false);
  });
});

// A4. roleCan — deny-by-default.
describe("A4 — roleCan (deny-by-default)", () => {
  it("rôle inconnu → refusé, quelle que soit la ressource/action", () => {
    expect(roleCan("ghost", "recettes", "read")).toBe(false);
    expect(roleCan("Admin", "options", "read")).toBe(false);
  });

  it("cellule vide → refusé", () => {
    expect(roleCan("rgpd", "recettes", "read")).toBe(false);
    expect(roleCan("caisse", "parametres", "read")).toBe(false);
  });

  it("action hors cellule → refusé", () => {
    // admin/membres = CRUD seul : export/anonymize sont réservés à rgpd (§3.4).
    expect(roleCan("admin", "membres", "export")).toBe(false);
    // brasseur/options = lecture seule (ADR-12) : update refusé.
    expect(roleCan("brasseur", "options", "update")).toBe(false);
  });
});

// A5. can — union des droits.
describe("A5 — can (union des rôles cumulés)", () => {
  it("autorisé si au moins un rôle du cumul le permet", () => {
    // brasseur seul n'a que `read` sur mapping ; caisse a CRUD → l'union autorise create.
    expect(can(["brasseur", "caisse"], "mapping", "create")).toBe(true);
  });

  it("liste de rôles vide → refusé", () => {
    expect(can([], "options", "read")).toBe(false);
  });
});
