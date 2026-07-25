import { hash, verify } from "@node-rs/argon2";

/**
 * Hachage des secrets d'authentification — **mot de passe et PIN partagent ces
 * paramètres** (ADR-13 §2 : « mêmes paramètres que les mots de passe »).
 *
 * Proches des recommandations OWASP : 19 MiB de mémoire, 2 itérations,
 * parallélisme 1. `@node-rs/argon2` utilise Argon2id par défaut (l'enum
 * `Algorithm` est un const enum incompatible avec verbatimModuleSyntax) ; le
 * préfixe `$argon2id$` du hash produit le confirme (vérifié).
 */
export const ARGON2_OPTIONS = {
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

/** Hache un secret (mot de passe ou PIN) avec les paramètres ci-dessus. */
export function hashSecret(secret: string): Promise<string> {
  return hash(secret, ARGON2_OPTIONS);
}

/** Vérifie un secret ; un hash illisible vaut un refus, jamais une exception. */
export async function verifySecret(storedHash: string, secret: string): Promise<boolean> {
  try {
    return await verify(storedHash, secret);
  } catch {
    return false;
  }
}

/** Hash factice partagé, calculé une seule fois par processus. */
let dummyHash: string | undefined;

/**
 * Consomme un temps comparable à une vérification réelle quand il n'y a **rien
 * à vérifier** : compte inconnu, compte inactif, compte sans PIN.
 *
 * Sans cela, la réponse arriverait nettement plus vite dans ces cas — et un
 * message d'erreur constant (spec E de M10-06) ne servirait à rien, puisque le
 * **temps de réponse** dirait ce que le message refuse de dire.
 */
export async function equalizeTiming(secret: string): Promise<void> {
  dummyHash ??= await hashSecret("timing-equalization-dummy");
  await verifySecret(dummyHash, secret);
}
