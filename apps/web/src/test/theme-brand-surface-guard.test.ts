import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { DARK_SURFACE, LIGHT_SURFACE } from "@brasso/core";
import { describe, expect, it } from "vitest";

// Garde anti-dérive (M10-11, #289) : `packages/core` ne peut pas lire le CSS,
// donc `LIGHT_SURFACE`/`DARK_SURFACE` recopient en constantes les jetons
// `--background`/`--foreground` d'`index.css` (ADR-14 §Conséquences le
// prévient explicitement : « si --background change, recalculer »). Ce test
// est la garde : il relit le CSS réel — même technique que
// `theme-contrast.test.ts` — et échoue si les deux divergent, plutôt que de
// laisser la dérivation de marque tourner sur des jetons obsolètes.

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const CSS_PATH = path.join(currentDir, "../index.css");
const css = readFileSync(CSS_PATH, "utf8");

type OklchTriple = [l: number, c: number, h: number];

function extractBlock(source: string, blockRe: RegExp): string {
  const captured = source.match(blockRe)?.[1];
  if (captured === undefined) {
    throw new Error(`Bloc CSS introuvable pour ${blockRe.source} dans ${CSS_PATH}`);
  }
  return captured;
}

function extractOklchTokens(block: string): Record<string, OklchTriple> {
  const tokens: Record<string, OklchTriple> = {};
  const re = /--([a-z0-9-]+):\s*oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(block)) !== null) {
    const [, name, lRaw, cRaw, hRaw] = match;
    if (name === undefined || lRaw === undefined || cRaw === undefined || hRaw === undefined) {
      continue;
    }
    tokens[name] = [Number(lRaw), Number(cRaw), Number(hRaw)];
  }
  return tokens;
}

function requireToken(tokens: Record<string, OklchTriple>, name: string): OklchTriple {
  const value = tokens[name];
  if (value === undefined) {
    throw new Error(`Jeton --${name} introuvable dans index.css`);
  }
  return value;
}

const rootBlock = extractBlock(css, /:root\s*\{([\s\S]*?)\}/);
const darkBlock = extractBlock(css, /\.dark\s*\{([\s\S]*?)\}/);

const lightTokens = extractOklchTokens(rootBlock);
const darkTokens = extractOklchTokens(darkBlock);

describe("LIGHT_SURFACE/DARK_SURFACE (@brasso/core) — synchronisées avec index.css", () => {
  it("LIGHT_SURFACE.background == --background (:root)", () => {
    const [l, c, h] = requireToken(lightTokens, "background");
    expect(LIGHT_SURFACE.background).toEqual({ l, c, h });
  });

  it("LIGHT_SURFACE.foreground == --foreground (:root)", () => {
    const [l, c, h] = requireToken(lightTokens, "foreground");
    expect(LIGHT_SURFACE.foreground).toEqual({ l, c, h });
  });

  it("DARK_SURFACE.background == --background (.dark)", () => {
    const [l, c, h] = requireToken(darkTokens, "background");
    expect(DARK_SURFACE.background).toEqual({ l, c, h });
  });

  it("DARK_SURFACE.foreground == --foreground (.dark)", () => {
    const [l, c, h] = requireToken(darkTokens, "foreground");
    expect(DARK_SURFACE.foreground).toEqual({ l, c, h });
  });
});
