/**
 * Validation **pure** du fichier de logo (M10-13, §9.2 Q8).
 *
 * Tout ce qui décide « ce fichier est-il acceptable ? » vit ici : la décision est
 * déterministe, n'a besoin ni du disque ni du réseau, et c'est ce qui la rend
 * testable octet par octet (ADR-03). L'API n'y ajoute que les effets de bord —
 * lire le flux, écrire le fichier, supprimer l'ancien.
 *
 * Les bornes (types acceptés, taille maximale) **ne sont pas redéfinies ici** :
 * elles viennent de `schemas/settings.ts` (M10-05). Deux définitions de « 1 Mio »
 * finiraient par diverger.
 */

import { LOGO_ALLOWED_MIME_TYPES } from "../schemas/settings.js";

/** Type MIME de logo accepté — dérivé de la liste de M10-05, jamais réécrit. */
export type LogoMimeType = (typeof LOGO_ALLOWED_MIME_TYPES)[number];

/**
 * Extension associée à chaque type **réellement détecté**. Sert à fabriquer le
 * nom stocké côté serveur, et à retrouver le type au moment de servir le média
 * (l'extension est alors digne de confiance : c'est le serveur qui l'a écrite).
 *
 * `image/jpeg` → `.jpg` : une seule extension par type, sinon le même fichier
 * pourrait s'appeler `.jpg` ou `.jpeg` selon le chemin de code, et la table
 * inverse cesserait d'être une bijection.
 */
export const LOGO_EXTENSION_BY_MIME_TYPE: Record<LogoMimeType, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/svg+xml": ".svg",
};

/** Signatures binaires — les seules sources de vérité pour PNG et JPEG. */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff] as const;

function startsWithSignature(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.length < signature.length) {
    return false;
  }
  return signature.every((byte, index) => bytes[index] === byte);
}

/**
 * Retire ce qui peut légitimement précéder la racine d'un document SVG : BOM,
 * blancs, déclaration XML, DOCTYPE et commentaires. Sans ce décapage, un SVG
 * parfaitement valide produit par Inkscape (qui émet `<?xml …?>` puis un
 * commentaire de générateur) ne serait pas reconnu.
 */
function stripXmlPrologue(text: string): string {
  let rest = text.replace(/^\uFEFF/, "").trimStart();
  // Boucle : les trois formes peuvent s'enchaîner dans n'importe quel ordre.
  for (;;) {
    const next = rest
      .replace(/^<\?xml[^>]*\?>/i, "")
      .replace(/^<!DOCTYPE[^>[]*(\[[\s\S]*?\])?[^>]*>/i, "")
      .replace(/^<!--[\s\S]*?-->/, "")
      .trimStart();
    if (next === rest) {
      return next;
    }
    rest = next;
  }
}

/**
 * Type **réellement** porté par les octets, ou `null` si ce n'est aucun des
 * formats acceptés.
 *
 * Ni l'en-tête `Content-Type` de la partie multipart ni l'extension du nom
 * envoyé ne sont consultés : les deux sont sous le contrôle de l'appelant. Un
 * exécutable déclaré `image/png` et un PNG renommé `.svg` échouent donc tous
 * les deux ici.
 *
 * Le SVG est le seul format sans signature binaire — c'est du XML. Il est
 * reconnu à sa **racine** `<svg`, après décapage du prologue.
 */
export function detectLogoMimeType(bytes: Uint8Array): LogoMimeType | null {
  if (startsWithSignature(bytes, PNG_SIGNATURE)) {
    return "image/png";
  }
  if (startsWithSignature(bytes, JPEG_SIGNATURE)) {
    return "image/jpeg";
  }
  // `fatal: false` : un binaire quelconque se décode en caractères de
  // remplacement plutôt que de lever — il échouera simplement au test de racine.
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  if (/^<\s*svg[\s>]/i.test(stripXmlPrologue(text))) {
    return "image/svg+xml";
  }
  return null;
}

/**
 * Constructions qui font d'un SVG **du code plutôt qu'une image**. Chacune est
 * nommée : le message d'erreur doit dire à l'admin *ce qui* a été refusé, sinon
 * il ne peut rien faire de son fichier.
 *
 * Servi en `image/svg+xml` depuis l'origine de l'application, un SVG navigué au
 * premier plan exécute son script dans notre origine — soit un **XSS stocké**
 * ouvert à quiconque a le droit de déposer un logo.
 */
const UNSAFE_SVG_CONSTRUCTS: readonly { readonly label: string; readonly pattern: RegExp }[] = [
  { label: "élément <script>", pattern: /<\s*script[\s>/]/i },
  { label: "élément <foreignObject>", pattern: /<\s*foreignObject[\s>/]/i },
  { label: "gestionnaire d'événement (attribut on…)", pattern: /\son[a-z]+\s*=/i },
  { label: "URL javascript:", pattern: /javascript\s*:/i },
  // Entités déclarées = XXE et expansion exponentielle (« billion laughs »). Un
  // DOCTYPE sans déclaration d'entité est inoffensif et reste accepté.
  { label: "déclaration d'entité XML (<!ENTITY>)", pattern: /<!ENTITY/i },
  // Référence sortante : tout `href` qui ne pointe ni vers un fragment interne
  // (`#id`, le cas des dégradés et des `<use>`) ni vers une donnée embarquée
  // (`data:`). Cela couvre `http(s):`, `//hôte`, `file:` et les chemins relatifs.
  {
    label: "référence externe (href)",
    pattern: /(?:xlink:)?href\s*=\s*["']\s*(?!#|data:)/i,
  },
  { label: "référence externe (url() CSS)", pattern: /url\(\s*['"]?\s*(?:https?:)?\/\//i },
];

/**
 * Nomme la **première** construction dangereuse trouvée, ou `null` si le
 * document est acceptable.
 *
 * Le parti retenu est de **refuser**, jamais d'assainir. Assainir suppose de
 * réécrire correctement un document XML dont on n'a pas la grammaire complète :
 * une passe incomplète laisse un fichier qu'on croit propre, ce qui est pire
 * qu'un refus franc. Un refus, lui, est réparable par l'admin — il ré-exporte
 * son logo sans script, ce qu'aucun outil de dessin ne produit spontanément.
 *
 * Cette liste n'est pas une preuve d'innocuité, et ne prétend pas l'être : elle
 * est la **première** des deux lignes de défense, la seconde étant l'en-tête
 * `Content-Security-Policy: sandbox` posé au moment de servir le média.
 */
export function findUnsafeSvgConstruct(svgText: string): string | null {
  for (const { label, pattern } of UNSAFE_SVG_CONSTRUCTS) {
    if (pattern.test(svgText)) {
      return label;
    }
  }
  return null;
}

/**
 * Nom de fichier **fabriqué par le serveur** : identifiant opaque + extension
 * du type détecté. Jamais le nom envoyé par le client, même « nettoyé » — le
 * chemin stocké satisfait `logoPathSchema` **par construction** et non par
 * filtrage, ce qui rend la remontée d'arborescence structurellement impossible.
 *
 * Le préfixe `logo-` garantit l'initiale alphanumérique qu'exige
 * `logoPathSchema`, quelle que soit la forme de l'identifiant fourni.
 */
export function buildLogoFileName(mimeType: LogoMimeType, opaqueId: string): string {
  return `logo-${opaqueId}${LOGO_EXTENSION_BY_MIME_TYPE[mimeType]}`;
}

/**
 * Type à servir pour un chemin **écrit par le serveur**. Retourne `null` sur une
 * extension inconnue : un média dont on ne sait pas annoncer le type ne se sert
 * pas — laisser le navigateur renifler serait rouvrir la porte que la détection
 * par signature vient de fermer.
 */
export function logoMimeTypeForPath(logoPath: string): LogoMimeType | null {
  const lower = logoPath.toLowerCase();
  for (const [mimeType, extension] of Object.entries(LOGO_EXTENSION_BY_MIME_TYPE)) {
    if (lower.endsWith(extension)) {
      return mimeType as LogoMimeType;
    }
  }
  // `.jpeg` est admis par `LOGO_ALLOWED_EXTENSIONS` (M10-05) alors que le
  // serveur n'écrit que `.jpg` : un chemin posé à la main via `PATCH` peut donc
  // le porter, et il désigne bien un JPEG.
  return lower.endsWith(".jpeg") ? "image/jpeg" : null;
}
