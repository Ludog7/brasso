/**
 * Stockage des **médias** de l'instance (M10-13, §9.2 Q8) — le blob vit sur le
 * volume local, jamais en base.
 *
 * Port injectable, comme les repositories du projet : les tests emploient une
 * implémentation en mémoire et ne touchent pas au disque. Le contrat est
 * volontairement minuscule (écrire, lire, supprimer, préparer) — c'est tout ce
 * qu'un média immuable nommé par le serveur demande.
 */

import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export interface MediaStore {
  /** Prépare le stockage (création du répertoire). Appelé au démarrage. */
  init(): Promise<void>;
  write(name: string, bytes: Uint8Array): Promise<void>;
  /** Contenu du média, ou `null` s'il n'existe pas. */
  read(name: string): Promise<Uint8Array | null>;
  /** Supprime le média. **Idempotent** : l'absence n'est pas une erreur. */
  remove(name: string): Promise<void>;
}

/**
 * Écriture demandée sous un nom que le stockage ne gère pas → **400**.
 *
 * Ne peut être levée que par `write`, seule opération où un nom refusé est une
 * anomalie de programmation : les noms écrits sont fabriqués par le serveur
 * (`buildLogoFileName`). `read` et `remove`, elles, reçoivent le chemin **stocké
 * en base**, qui a pu être posé à la main via `PATCH /api/settings` — elles
 * traitent un nom non géré comme une absence, pas comme une faute.
 */
export class UnmanagedMediaNameError extends Error {
  readonly statusCode = 400;
  readonly code = "UNMANAGED_MEDIA_NAME";
  constructor() {
    super("Nom de média non géré par le stockage");
    this.name = "UnmanagedMediaNameError";
  }
}

/**
 * Stockage sur le système de fichiers, **cantonné** à un répertoire.
 *
 * Le stockage ne gère que des noms **plats** — c'est la seule forme que le
 * serveur fabrique. Ce choix vaut mieux qu'un support des sous-chemins : il rend
 * la traversée de répertoire impossible par construction plutôt que par
 * vérification, et il fait qu'un média déposé ailleurs sur le volume ne peut pas
 * être supprimé par un `PATCH` bien tourné.
 *
 * `logoPathSchema` (M10-05) est plus permissif : il accepte `marque/logo.png`.
 * L'écart est voulu. Un tel chemin peut être posé en base à la main, il sera
 * simplement **inconnu** du stockage : servi en 404, jamais supprimé — on ne
 * détruit pas un fichier qu'on n'a pas écrit.
 */
export class DiskMediaStore implements MediaStore {
  private readonly root: string;

  constructor(directory: string) {
    this.root = path.resolve(directory);
  }

  async init(): Promise<void> {
    await mkdir(this.root, { recursive: true });
  }

  async write(name: string, bytes: Uint8Array): Promise<void> {
    const target = this.resolveManaged(name);
    if (target === null) {
      throw new UnmanagedMediaNameError();
    }
    await mkdir(this.root, { recursive: true });
    await writeFile(target, bytes);
  }

  async read(name: string): Promise<Uint8Array | null> {
    const target = this.resolveManaged(name);
    if (target === null) {
      return null;
    }
    try {
      return await readFile(target);
    } catch (error) {
      if (isNotFound(error)) {
        return null;
      }
      throw error;
    }
  }

  async remove(name: string): Promise<void> {
    const target = this.resolveManaged(name);
    if (target === null) {
      return;
    }
    // `force: true` : supprimer un média déjà absent est un succès — l'état visé
    // (« ce média n'est plus là ») est atteint. Le remplacement d'un logo dont le
    // fichier a disparu du volume ne doit pas échouer pour autant.
    await rm(target, { force: true });
  }

  /**
   * Chemin absolu du média, ou `null` si le nom n'est pas géré. **Seul** endroit
   * du module où un chemin est construit.
   *
   * Deux verrous indépendants : le nom doit être un segment plat, **et** le
   * chemin résolu doit être un enfant direct de la racine. Le second rattrape ce
   * que le premier laisserait passer si l'on avait mal deviné les séparateurs de
   * la plateforme — la racine est la seule frontière qui compte vraiment.
   */
  private resolveManaged(name: string): string | null {
    if (name.length === 0 || /[/\\]/.test(name) || name === "." || name === "..") {
      return null;
    }
    const resolved = path.resolve(this.root, name);
    if (path.dirname(resolved) !== this.root) {
      return null;
    }
    return resolved;
  }
}

/** Erreur système « fichier absent », quelle que soit sa forme. */
function isNotFound(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ENOENT"
  );
}
