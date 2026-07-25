import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { EmptyState } from "@/ui/empty-state";
import { ErrorState } from "@/ui/error-state";
import { LoadingState } from "@/ui/loading-state";

// Primitives d'état (M10-07) — plan de test point E (21-23).

describe("EmptyState", () => {
  it("rend ses trois informations : titre, description, action", () => {
    render(
      <EmptyState
        title="Aucune recette"
        description="Aucune recette ne correspond à ces critères."
        action={<button type="button">Créer la première recette</button>}
      />,
    );

    expect(screen.getByText("Aucune recette")).toBeInTheDocument();
    expect(screen.getByText("Aucune recette ne correspond à ces critères.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Créer la première recette" })).toBeInTheDocument();
  });

  it("sans action, aucun bouton n'est rendu", () => {
    render(<EmptyState title="Aucun article" description="Rien à afficher pour ce filtre." />);

    expect(screen.getByText("Aucun article")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("LoadingState", () => {
  it("porte role=status et son libellé ; l'icône est aria-hidden", () => {
    const { container } = render(<LoadingState label="Chargement des recettes…" />);

    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Chargement des recettes…");

    const icon = container.querySelector("svg");
    expect(icon).not.toBeNull();
    expect(icon).toHaveAttribute("aria-hidden", "true");
  });
});

describe("ErrorState", () => {
  it("porte role=alert et son message ; le bouton Réessayer appelle onRetry", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();

    render(<ErrorState message="Impossible de charger le stock." onRetry={onRetry} />);

    expect(screen.getByRole("alert")).toHaveTextContent("Impossible de charger le stock.");

    await user.click(screen.getByRole("button", { name: /réessayer/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("sans onRetry, aucun bouton n'est rendu", () => {
    render(<ErrorState message="Impossible de charger les recettes." />);

    expect(screen.getByRole("alert")).toHaveTextContent("Impossible de charger les recettes.");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
