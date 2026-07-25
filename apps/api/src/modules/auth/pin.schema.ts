import { PIN_LENGTH_ADMIN, PIN_LENGTH_STANDARD } from "@brasso/core";
import { z } from "zod";

/**
 * Corps des routes de PIN (M10-06, ADR-13).
 *
 * Zod ne fait ici que du **filtrage de forme** : chiffres seuls, longueur dans
 * l'intervalle des deux longueurs admises. La longueur **exacte** dépend des
 * rôles du compte — donc de la base — et reste jugée par le service : c'est là
 * qu'ADR-13 §2 place la règle, et un schéma ne peut pas la connaître.
 */
const pinDigits = z
  .string()
  .regex(/^\d+$/, "Chiffres uniquement")
  .min(PIN_LENGTH_STANDARD)
  .max(PIN_LENGTH_ADMIN);

/** Bascule : `{ userId, pin }`. Le sélecteur fournit l'identifiant (ADR-13 §4). */
export const pinSwitchBody = z.object({
  userId: z.string().min(1),
  pin: pinDigits,
});

/** Pose ou remplacement de son propre PIN. */
export const pinSetBody = z.object({
  pin: pinDigits,
});

/**
 * Renouvellement imposé : `newPin` **plus** l'identifiant qui vient d'être
 * présenté — PIN de bascule ou couple courriel/mot de passe.
 *
 * Ré-authentifier ici évite d'inventer un jeton intermédiaire (et sa durée de
 * vie, qu'ADR-13 ne fixe pas) : la seule voie qui ouvre une session pour un
 * compte en attente de renouvellement passe par la pose du nouveau PIN.
 */
export const pinRenewBody = z.union([
  z.object({
    userId: z.string().min(1),
    pin: pinDigits,
    newPin: pinDigits,
  }),
  z.object({
    email: z.string().email(),
    password: z.string().min(1),
    newPin: pinDigits,
  }),
]);

/** Paramètre de route des actions d'administration du PIN. */
export const pinTargetParams = z.object({
  id: z.string().min(1),
});
