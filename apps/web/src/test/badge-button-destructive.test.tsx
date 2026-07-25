import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";

// Bug #292 — badge et bouton destructifs (M10-07, plan de test point F, 24-25).

describe("Badge tone=destructive (#292)", () => {
  it("porte bg-destructive/15 text-destructive et plus aucune surcharge dark:", () => {
    render(<Badge tone="destructive">En retard</Badge>);

    const badge = screen.getByText("En retard");
    expect(badge.className).toMatch(/\bbg-destructive\/15\b/);
    expect(badge.className).toMatch(/\btext-destructive\b/);
    // Le palliatif documenté (surcharge `dark:` pour compenser le défaut de
    // contraste #292) est retiré : aucun modificateur `dark:` ne doit rester
    // sur cette tonalité.
    expect(badge.className).not.toMatch(/dark:/);
  });
});

describe("Button variant=destructive (#292)", () => {
  it("porte la paire d'aplat bg-destructive-solid / text-destructive-solid-foreground, pas l'encre", () => {
    render(<Button variant="destructive">Anonymiser définitivement</Button>);

    const button = screen.getByRole("button", { name: "Anonymiser définitivement" });
    expect(button.className).toMatch(/\bbg-destructive-solid\b/);
    expect(button.className).toMatch(/\btext-destructive-solid-foreground\b/);
    // Le jeton `--destructive` nu est une encre (texte), pas un fond : le
    // bouton ne doit pas s'en servir comme couleur de remplissage.
    expect(button.className).not.toMatch(/\bbg-destructive\b(?!-solid)/);
  });
});
