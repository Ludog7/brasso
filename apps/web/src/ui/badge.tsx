import { cva, type VariantProps } from "class-variance-authority";
import { type HTMLAttributes } from "react";

import { cn } from "@/lib/utils";

const badgeVariants = cva("inline-flex items-center rounded-md px-2.5 py-0.5 text-xs font-medium", {
  variants: {
    tone: {
      neutral: "bg-muted text-muted-foreground",
      accent: "bg-primary/15 text-foreground",
      success: "bg-success/15 text-success",
      warning: "bg-warning/15 text-warning",
      // Signale ce qui appelle une action immédiate (échéance dépassée, M9-10).
      // Aligné sur les autres tonalités depuis que `--destructive` porte le rôle
      // **texte** (M10-07) : 5,73:1 en clair, 6,41:1 en sombre. La surcharge
      // `dark:` qui palliait le bug #292 n'a plus de raison d'être.
      destructive: "bg-destructive/15 text-destructive",
      muted: "border border-border text-muted-foreground",
    },
  },
  defaultVariants: { tone: "neutral" },
});

export interface BadgeProps
  extends HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, tone, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone, className }))} {...props} />;
}
