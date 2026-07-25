import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { DiskMediaStore } from "./modules/settings/media.js";

/**
 * Bootstrap du serveur : charge la config (fail-fast), construit l'app, écoute
 * et gère l'arrêt gracieux (SIGINT/SIGTERM — arrêt propre en conteneur).
 */
export async function start(): Promise<void> {
  const config = loadConfig();

  // Répertoire des médias créé **au démarrage** (M10-13 §F). Ici, et non à la
  // construction de l'app : `buildApp` est l'unité testée, elle doit rester sans
  // effet de bord sur le disque. La correction ne dépend pas de cet appel —
  // l'écriture d'un média crée le répertoire au besoin — mais un volume monté en
  // lecture seule doit se voir **au démarrage**, pas au premier dépôt de logo.
  await new DiskMediaStore(config.MEDIA_DIR).init();

  const app = await buildApp({ config });

  const shutdown = (signal: string): void => {
    app.log.info({ signal }, "Arrêt du serveur…");
    app.close().then(
      () => process.exit(0),
      (err: unknown) => {
        app.log.error({ err }, "Échec de l'arrêt");
        process.exit(1);
      },
    );
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  try {
    await app.listen({ port: config.API_PORT, host: "0.0.0.0" });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}
