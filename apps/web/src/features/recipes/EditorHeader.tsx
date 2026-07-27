import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";

import { BrandIdentity } from "@/features/shell/BrandIdentity";
import { SwitchUserButton } from "@/features/shell/SwitchUserButton";
import { UserBadge } from "@/features/shell/UserBadge";
import type { RecipeEngine, RecipeStatus } from "@/lib/api";
import { useSession } from "@/stores/session";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";

import { ENGINE_LABELS, STATUS_LABELS, STATUS_TONE } from "./labels";

interface EditorHeaderProps {
  name: string;
  engine: RecipeEngine;
  status: RecipeStatus;
  version: number;
  /** Action du bouton retour (garde de navigation gérée par l'appelant). */
  onBack: () => void;
  /** Contenu aligné à droite (indicateur dirty, actions…). */
  right?: ReactNode;
}

/**
 * En-tête commun de l'éditeur de recette (M2-05) — réutilisé par moteur.
 *
 * Porte aussi l'identité et le badge de l'utilisateur actif (M10-09 §B/C) : cet
 * écran a son propre en-tête flèche-retour, hors `AppShell`, donc sans ce rappel
 * il resterait aveugle à qui est connecté et à quelle brasserie appartient
 * l'instance.
 */
export function EditorHeader({ name, engine, status, version, onBack, right }: EditorHeaderProps) {
  const user = useSession((s) => s.user);

  return (
    <header className="flex flex-wrap items-center gap-3 border-b border-border px-6 py-4">
      <Button variant="ghost" size="icon" onClick={onBack} aria-label="Retour aux recettes">
        <ArrowLeft className="size-5" aria-hidden="true" />
      </Button>
      <BrandIdentity compact />
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-lg font-semibold">{name}</h1>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span>{ENGINE_LABELS[engine]}</span>
          <span aria-hidden="true">·</span>
          <Badge tone={STATUS_TONE[status]}>{STATUS_LABELS[status]}</Badge>
          <Badge tone="accent">v{version}</Badge>
        </div>
      </div>
      {right}
      {user ? <UserBadge user={user} compact /> : null}
      {user ? <SwitchUserButton compact /> : null}
    </header>
  );
}
