/**
 * Politique d'authentification **pure** — pour l'instant le seul PIN de bascule
 * (ADR-13). Le reste de l'authentification (hachage, sessions, cookies) est de
 * l'infrastructure et vit dans `apps/api` : `core` ne porte que les règles.
 */
export * from "./pin.js";
