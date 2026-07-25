import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { type ButtonHTMLAttributes, forwardRef } from "react";

import { cn } from "@/lib/utils";

// Cibles tactiles atelier : hauteur mini 48 px (défaut) / 56 px (lg).
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-base font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-60",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:opacity-90",
        outline: "border border-input bg-transparent hover:bg-muted",
        ghost: "hover:bg-muted",
        // Action irréversible (anonymisation RGPD…). Emploie la paire d'aplat
        // `--destructive-solid`, seule calibrée pour porter du texte dessus :
        // 5,50:1 au repos, et le survol `/90` reste au-dessus de AA dans les
        // deux thèmes (5,07:1 en clair) — c'est ce qui a fixé la luminosité du
        // jeton, cf. index.css. Le jeton `--destructive` nu est une encre, pas
        // un fond (#312).
        destructive:
          "bg-destructive-solid text-destructive-solid-foreground hover:bg-destructive-solid/90",
      },
      size: {
        default: "min-h-12 px-5 py-3",
        lg: "min-h-14 px-7 text-lg",
        icon: "size-12",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp ref={ref} className={cn(buttonVariants({ variant, size, className }))} {...props} />
    );
  },
);
Button.displayName = "Button";

export { buttonVariants };
