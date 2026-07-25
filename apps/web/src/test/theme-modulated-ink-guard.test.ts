import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// Garde anti-régression (M10-07, complément post-revue) : l'opacité module les
// **fonds et les filets**, jamais le **texte** — la hiérarchie se porte à la
// taille et à la graisse (règle posée dans `apps/web/src/index.css`, § warning/
// success). Un utilitaire `text-<ton>/<opacité>` pose de l'encre atténuée sur un
// aplat teinté du même jeton : mesuré à 3,74:1 en clair pour `text-warning/80`
// sur `bg-warning/10`, sous le seuil AA (4,5:1). M10-07 en a retiré 3
// occurrences ; ce test est la seule garde qui empêche leur retour. Il doit
// nommer le fichier ET la ligne fautifs dans son message d'échec (Vitest
// imprime le diff du tableau `violations`).
//
// Périmètre **volontairement limité** aux trois tons `warning`, `success`,
// `destructive`. `text-muted-foreground/60` et `/40` subsistent légitimement
// dans `apps/web/src/features/day/PhaseProgress.tsx` : une occurrence est
// `aria-hidden` (décorative), l'autre grise une phase inactive — et
// `--muted-foreground` est déjà le jeton « secondaire », l'atténuer ne prétend
// pas rester à AA sur un aplat teinté. Élargir la garde à `muted-foreground`
// ferait donc échouer du code sain : ne pas le faire.
const MODULATED_INK_RE = /(?:[\w-]+:)*text-(?:warning|success|destructive)\/\d{1,3}(?![\w-])/g;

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

/** Pure : liste les utilitaires d'encre modulée présents dans `content`, sous forme
 *  `"<relPath>:<ligne> → <utilitaire>"`. Séparée de la lecture disque pour être testable
 *  sur une fixture en mémoire (cf. test de sensibilité ci-dessous). */
function violationsInContent(relPath: string, content: string): string[] {
  const violations: string[] = [];
  const lines = content.split(/\r?\n/);
  lines.forEach((line, idx) => {
    const matches = line.match(MODULATED_INK_RE);
    if (matches) {
      for (const match of matches) {
        violations.push(`${relPath}:${idx + 1} → ${match}`);
      }
    }
  });
  return violations;
}

function findModulatedInkViolations(files: string[]): string[] {
  const violations: string[] = [];
  for (const file of files) {
    const content = readFileSync(file, "utf8");
    const relPath = path.relative(SRC_ROOT, file).split(path.sep).join("/");
    violations.push(...violationsInContent(relPath, content));
  }
  return violations;
}

describe("garde anti-régression : encre modulée par opacité sur les tons sémantiques (M10-07)", () => {
  it("aucun fichier apps/web/src/**/*.tsx ne porte un utilitaire text-<warning|success|destructive>/<opacité>", () => {
    const files = collectTsxFiles(SRC_ROOT);
    const violations = findModulatedInkViolations(files);

    // Si ce tableau n'est pas vide, Vitest affiche chaque entrée dans le diff
    // d'échec : "<fichier>:<ligne> → <utilitaire>" identifie directement le fautif.
    expect(violations).toEqual([]);
  });

  it("sensibilité du garde : détecte l'encre modulée réintroduite, laisse passer fonds/filets modulés et encre pleine", () => {
    // Fixture en mémoire — ne touche à aucun fichier réel. Reproduit exactement le
    // motif retiré par M10-07 (encre atténuée par opacité sur un aplat teinté).
    const regressed = [
      "export function Warn() {",
      "  return (",
      '    <p className="rounded-md border border-warning/40 bg-warning/10 text-warning/80">',
      "      Attention",
      "    </p>",
      "  );",
      "}",
      "",
    ].join("\n");

    const found = violationsInContent("fixture.tsx", regressed);
    expect(found).toEqual(["fixture.tsx:3 → text-warning/80"]);

    // Variante avec les deux autres tons couverts, dont un sous modificateur de
    // variante (`dark:`).
    const otherTones = 'className="text-destructive/70" ; dark:text-success/60 remains flagged';
    expect(violationsInContent("fixture2.tsx", otherTones)).toEqual([
      "fixture2.tsx:1 → text-destructive/70",
      "fixture2.tsx:1 → dark:text-success/60",
    ]);

    // Modulations légitimes de fond et de filet : laissées passer, l'opacité y
    // est autorisée par la règle posée dans index.css.
    const legitimateSurfaces = [
      'className="bg-warning/10"',
      'className="border-destructive/40"',
      'className="bg-success/15"',
    ].join("\n");
    expect(violationsInContent("fixture3.tsx", legitimateSurfaces)).toEqual([]);

    // Encre pleine (le remplacement attendu) : ni `text-warning`/`text-destructive`
    // nus, ni le jeton d'affordance pleine `text-destructive-solid-foreground` ne
    // déclenchent le garde — ce dernier ne doit pas être confondu avec
    // `text-destructive/<n>` par une frontière de mot trop permissive.
    const fullInk = [
      'className="text-warning"',
      'className="text-destructive"',
      'className="text-destructive-solid-foreground"',
    ].join("\n");
    expect(violationsInContent("fixture4.tsx", fullInk)).toEqual([]);
  });
});
