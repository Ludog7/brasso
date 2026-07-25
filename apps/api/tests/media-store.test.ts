import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DiskMediaStore, UnmanagedMediaNameError } from "../src/modules/settings/media.js";

// Formes de nom qui doivent être rejetées : chacune contient un séparateur de
// chemin (/ ou \), ou vaut exactement `.`/`..` — les seuls cas que
// `resolveManaged` (media.ts) rejette explicitement. Un nom qui ne fait que
// *contenir* la sous-chaîne « .. » sans séparateur (ex. `logo..png`) n'est pas
// une remontée d'arborescence : `path.resolve` ne le traite pas spécialement,
// il désigne bien un fichier plat dans le répertoire — ce n'est donc pas testé
// comme un cas de rejet ici (voir « Cas du plan non couverts » du rapport).
const FORBIDDEN_NAMES = [".", "..", "../evil.png", "..\\evil.png", "sub/evil.png", "sub\\evil.png"];

describe("DiskMediaStore — cantonnement au répertoire (M10-13)", () => {
  let baseDir: string;
  let mediaDir: string;

  beforeEach(async () => {
    baseDir = await mkdtemp(path.join(os.tmpdir(), "brasso-media-"));
    mediaDir = path.join(baseDir, "media");
  });

  afterEach(async () => {
    await rm(baseDir, { recursive: true, force: true });
  });

  it("init crée le répertoire, y compris les parents manquants ; réappelé, il ne lève pas", async () => {
    const nested = path.join(baseDir, "a", "b", "media");
    const store = new DiskMediaStore(nested);
    await store.init();
    const info = await stat(nested);
    expect(info.isDirectory()).toBe(true);

    await expect(store.init()).resolves.toBeUndefined();
  });

  it("write puis read restituent les octets à l'identique ; read d'un nom absent → null", async () => {
    const store = new DiskMediaStore(mediaDir);
    await store.init();
    const bytes = Uint8Array.from([1, 2, 3, 4, 250, 251, 0]);

    await store.write("logo-abc123.png", bytes);
    const read = await store.read("logo-abc123.png");
    // `readFile` renvoie un `Buffer` (sous-classe de `Uint8Array`) : comparer
    // les octets bruts plutôt que la structure de l'objet, qui diffère entre
    // les deux implémentations.
    expect(read).not.toBeNull();
    expect(Buffer.compare(Buffer.from(read!), Buffer.from(bytes))).toBe(0);

    expect(await store.read("jamais-ecrit.png")).toBeNull();
  });

  it("remove supprime ; remove d'un nom absent ne lève pas (idempotence)", async () => {
    const store = new DiskMediaStore(mediaDir);
    await store.init();
    await store.write("logo-remove.png", Uint8Array.from([9, 9]));

    await store.remove("logo-remove.png");
    expect(await store.read("logo-remove.png")).toBeNull();

    // Ré-appel sur un média déjà absent : ne lève pas.
    await expect(store.remove("logo-remove.png")).resolves.toBeUndefined();
    // Nom jamais écrit : ne lève pas non plus.
    await expect(store.remove("jamais-ecrit.png")).resolves.toBeUndefined();
  });

  describe("cantonnement — noms non gérés", () => {
    it.each(FORBIDDEN_NAMES)("write(%j) lève UnmanagedMediaNameError", async (name) => {
      const store = new DiskMediaStore(mediaDir);
      await store.init();
      await expect(store.write(name, Uint8Array.from([1]))).rejects.toBeInstanceOf(
        UnmanagedMediaNameError,
      );
    });

    it.each(FORBIDDEN_NAMES)("read(%j) → null (sans lever)", async (name) => {
      const store = new DiskMediaStore(mediaDir);
      await store.init();
      await expect(store.read(name)).resolves.toBeNull();
    });

    it.each(FORBIDDEN_NAMES)("remove(%j) ne fait rien (sans lever)", async (name) => {
      const store = new DiskMediaStore(mediaDir);
      await store.init();
      await expect(store.remove(name)).resolves.toBeUndefined();
    });

    it("aucun de ces noms n'écrit ni ne supprime hors du répertoire géré", async () => {
      // Fichier témoin dans le PARENT du répertoire de médias — hors du
      // périmètre du store. S'il survit, aucune opération n'a atteint le disque
      // en dehors de `mediaDir`.
      const sentinelPath = path.join(baseDir, "sentinel.png");
      await writeFile(sentinelPath, "temoin-intact");

      const store = new DiskMediaStore(mediaDir);
      await store.init();

      for (const name of ["../sentinel.png", "..\\sentinel.png"]) {
        await expect(store.write(name, Uint8Array.from([0]))).rejects.toBeInstanceOf(
          UnmanagedMediaNameError,
        );
        await expect(store.remove(name)).resolves.toBeUndefined();
      }

      const survivor = await readFile(sentinelPath, "utf8");
      expect(survivor).toBe("temoin-intact");
    });
  });
});
