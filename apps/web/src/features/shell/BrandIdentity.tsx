/**
 * Identité de la brasserie dans le bandeau (M10-09 §B) — logo + nom.
 *
 * Trois états, tous rendus, aucun vide :
 * - configurée avec logo → image + nom ;
 * - configurée sans logo → nom seul ;
 * - instance neuve → « Brasso », le nom du produit. Un bandeau qui n'affiche
 *   rien tant que personne n'a configuré l'instance se lit comme un écran cassé,
 *   et c'est le premier écran que voit un nouvel arrivant.
 *
 * Le logo est servi par une route publique dont l'URL change à chaque dépôt : il
 * n'y a donc rien à invalider ici quand l'admin en change.
 */

import { Link } from "react-router-dom";

import { useBrandIdentity } from "./identity";

export function BrandIdentity({
  /** Variante dense pour les en-têtes chargés (Jour J plein écran). */
  compact = false,
  /** Rend l'identité cliquable vers l'accueil — faux sur l'écran de connexion. */
  asLink = true,
}: {
  compact?: boolean;
  asLink?: boolean;
}) {
  const identity = useBrandIdentity();

  const content = (
    <>
      {identity.logoUrl === null ? null : (
        <img
          src={identity.logoUrl}
          alt=""
          // Décoratif : le nom qui suit porte déjà l'information. Un `alt` qui
          // répéterait « Logo de X » ferait annoncer l'identité deux fois.
          aria-hidden="true"
          className={compact ? "h-6 w-auto" : "h-8 w-auto"}
        />
      )}
      <span
        className={compact ? "truncate text-base font-semibold" : "truncate text-lg font-semibold"}
      >
        {identity.name}
      </span>
    </>
  );

  const className = "flex min-w-0 items-center gap-2 text-foreground";

  return asLink ? (
    <Link to="/" className={className}>
      {content}
    </Link>
  ) : (
    <span className={className}>{content}</span>
  );
}
