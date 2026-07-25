import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Callout } from "@/ui/callout";

// Composant `Callout` (M10-07) — plan de test points C (11-15) et D (16-20).

afterEach(() => {
  vi.restoreAllMocks();
});

// Classe de texte attendue par ton (`neutral` dérive de `--muted-foreground`,
// pas d'un jeton `--neutral` qui n'existe pas — cf. `calloutVariants`).
const EXPECTED_TEXT_CLASS = {
  warning: "text-warning",
  destructive: "text-destructive",
  success: "text-success",
  neutral: "text-muted-foreground",
} as const;

describe("Callout — rendu et tons sémantiques", () => {
  it.each(["warning", "destructive", "success", "neutral"] as const)(
    "ton « %s » : rend le contenu avec les classes du jeton sémantique, jamais de palette brute",
    (tone) => {
      render(<Callout tone={tone}>Message de test</Callout>);

      const node = screen.getByText("Message de test");
      // Le texte porte le jeton sémantique du ton — dérivation par opacité,
      // jamais une nuance Tailwind brute (amber/emerald/red/…).
      expect(node.className).toMatch(new RegExp(`\\b${EXPECTED_TEXT_CLASS[tone]}\\b`));
      expect(node.className).not.toMatch(/amber|emerald|red-|green-|yellow|orange|sky/);
    },
  );

  it("title rend un titre visible en plus du corps", () => {
    render(
      <Callout tone="warning" title="Attention">
        Le corps du message.
      </Callout>,
    );

    expect(screen.getByText("Attention")).toBeInTheDocument();
    expect(screen.getByText("Le corps du message.")).toBeInTheDocument();
  });

  it("role=alert est transmis et atteignable par getByRole", () => {
    render(
      <Callout tone="destructive" role="alert">
        Erreur critique
      </Callout>,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Erreur critique");
  });

  it("density=compact et la densité par défaut produisent des paddings distincts", () => {
    const { rerender } = render(
      <Callout tone="warning" density="compact" data-testid="callout">
        Compact
      </Callout>,
    );
    const compactClasses = screen.getByTestId("callout").className;

    rerender(
      <Callout tone="warning" data-testid="callout">
        Défaut
      </Callout>,
    );
    const defaultClasses = screen.getByTestId("callout").className;

    expect(compactClasses).not.toBe(defaultClasses);
    expect(compactClasses).toMatch(/px-3 py-2/);
    expect(defaultClasses).toMatch(/px-4 py-3/);
  });

  it("className et data-testid sont transmis (pass-through des props HTML)", () => {
    render(
      <Callout tone="neutral" className="mt-8" data-testid="my-callout">
        Contenu
      </Callout>,
    );

    const node = screen.getByTestId("my-callout");
    expect(node).toBeInTheDocument();
    expect(node.className).toMatch(/mt-8/);
  });
});

describe("Callout — garde de wording ADR-11 (indicateur pH/stabilisation/carbonatation)", () => {
  it("indicator + libellé contenant « conforme » → console.error mentionnant ADR-11, texte quand même rendu", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    render(
      <Callout tone="neutral" indicator>
        Le pH est conforme à la norme.
      </Callout>,
    );

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.[0]).toMatch(/ADR-11/);
    // Un encart de sécurité alimentaire muet serait pire qu'un mauvais wording :
    // le texte reste rendu malgré l'avertissement.
    expect(screen.getByText(/Le pH est conforme à la norme\./)).toBeInTheDocument();
  });

  it("indicator + libellé d'aide à la décision conforme au wording → aucun console.error", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    render(
      <Callout tone="neutral" indicator>
        Indicateur d'aide à la décision : pH mesuré à 4.2.
      </Callout>,
    );

    expect(spy).not.toHaveBeenCalled();
  });

  it("sans indicator, un libellé contenant « conforme » ne déclenche rien", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    render(<Callout tone="warning">Ce lot est conforme.</Callout>);

    expect(spy).not.toHaveBeenCalled();
  });

  it("le garde voit le texte imbriqué dans des éléments enfants, pas seulement une chaîne directe", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    render(
      <Callout tone="neutral" indicator>
        <p>
          Résultat : <strong>ce produit est sûr</strong> à la consommation.
        </p>
      </Callout>,
    );

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.[0]).toMatch(/ADR-11/);
  });

  it("pas de faux positif : « validation » ne déclenche pas le garde (borne de mot, vs « validé »)", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    render(
      <Callout tone="neutral" indicator>
        Lancer la validation du relevé avant de poursuivre.
      </Callout>,
    );

    expect(spy).not.toHaveBeenCalled();
  });

  it("le titre est également inspecté par le garde", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    render(
      <Callout tone="neutral" indicator title="Résultat garanti">
        Détail du relevé.
      </Callout>,
    );

    expect(spy).toHaveBeenCalledTimes(1);
  });
});
