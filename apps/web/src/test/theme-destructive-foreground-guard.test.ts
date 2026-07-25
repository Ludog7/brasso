import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// Garde anti-régression (#312, plan de test M10-07 point B) : le jeton
// `--destructive-foreground` a été RETIRÉ d'index.css (M10-07, bug #292) parce
// qu'il servait à la fois de couleur de texte et de couleur d'aplat — confusion
// qui peignait le texte dans la couleur du fond (1,00:1 en clair, #312). La
// nouvelle paire d'aplat s'appelle `--destructive-solid-foreground`.
//
// Rien dans le compilateur/lint n'empêche de réécrire `text-destructive-foreground`
// dans un futur écran (le nom "a l'air" toujours valide côté autocomplétion CSS
// si le jeton était réintroduit par erreur) : ce test est la seule garde. Il
// nomme le fichier ET la ligne fautifs, sur le modèle de
// `theme-raw-palette-guard.test.ts` (#290).
//
// Le motif cible précisément `destructive-foreground` en bordure de mot, pour
// laisser passer `destructive-solid-foreground` (le remplaçant légitime) : dans
// cette chaîne, "solid-" casse la contiguïté "destructive"+"foreground", donc
// aucune regex correcte ne doit la confondre avec le jeton retiré.
const FORBIDDEN_TOKEN_RE = /(?:[\w-]+:)*(?:text|bg|border)-destructive-foreground\b/g;

// `new URL("../", import.meta.url)` littéral serait reconnu par Vite comme une
// référence d'asset et réécrit vers une URL servie plutôt qu'un chemin fichier
// (cf. theme-contrast.test.ts) — on passe par `path.join` pour l'éviter.
const SRC_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "../");

function collectTsxFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTsxFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".tsx")) {
      files.push(fullPath);
    }
  }
  return files;
}

/** Pure : liste les usages du jeton retiré présents dans `content`, sous forme
 *  `"<relPath>:<ligne> → <utilitaire>"`. Séparée de la lecture disque pour être
 *  testable sur une fixture en mémoire (cf. test de sensibilité ci-dessous). */
function violationsInContent(relPath: string, content: string): string[] {
  const violations: string[] = [];
  const lines = content.split(/\r?\n/);
  lines.forEach((line, idx) => {
    const matches = line.match(FORBIDDEN_TOKEN_RE);
    if (matches) {
      for (const match of matches) {
        violations.push(`${relPath}:${idx + 1} → ${match}`);
      }
    }
  });
  return violations;
}

function findViolations(files: string[]): string[] {
  const violations: string[] = [];
  for (const file of files) {
    const content = readFileSync(file, "utf8");
    const relPath = path.relative(SRC_ROOT, file).split(path.sep).join("/");
    violations.push(...violationsInContent(relPath, content));
  }
  return violations;
}

describe("garde anti-régression : jeton retiré --destructive-foreground (#312, M10-07)", () => {
  it("aucun fichier apps/web/src/**/*.tsx ne référence text|bg|border-destructive-foreground", () => {
    const files = collectTsxFiles(SRC_ROOT);
    const violations = findViolations(files);

    // Si ce tableau n'est pas vide, Vitest affiche chaque entrée dans le diff
    // d'échec : "<fichier>:<ligne> → <utilitaire>" identifie directement le fautif.
    expect(violations).toEqual([]);
  });

  it("sensibilité du garde : détecte le jeton retiré réintroduit, laisse passer -solid-foreground et --destructive nu", () => {
    // Fixture en mémoire — ne touche à aucun fichier réel. Reproduit le motif
    // d'avant M10-07 (80 occurrences de #312) pour prouver que le détecteur
    // l'attraperait s'il était réintroduit.
    const regressed = [
      "export function Warn() {",
      "  return (",
      '    <p className="text-destructive-foreground">Erreur</p>',
      "  );",
      "}",
      "",
    ].join("\n");
    expect(violationsInContent("fixture.tsx", regressed)).toEqual([
      "fixture.tsx:3 → text-destructive-foreground",
    ]);

    // Variante avec modificateurs (dark:, hover:) — cf. garde #290 pour le même
    // principe sur la palette brute.
    const withModifiers =
      'className="hover:bg-destructive-foreground dark:text-destructive-foreground"';
    expect(violationsInContent("fixture2.tsx", withModifiers)).toEqual([
      "fixture2.tsx:1 → hover:bg-destructive-foreground",
      "fixture2.tsx:1 → dark:text-destructive-foreground",
    ]);

    // Le remplaçant légitime (paire d'aplat) ne déclenche rien.
    expect(
      violationsInContent(
        "fixture3.tsx",
        '<button className="bg-destructive-solid text-destructive-solid-foreground hover:bg-destructive-solid/90">Anonymiser</button>',
      ),
    ).toEqual([]);

    // Le jeton texte nu (le remplacement attendu pour l'encre) ne déclenche rien
    // non plus.
    expect(
      violationsInContent("fixture4.tsx", '<p className="text-destructive">Erreur</p>'),
    ).toEqual([]);
  });
});
