import type { HTMLAttributes } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
const styles = cva("inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-xs font-medium", {
  variants: { variant: {
    default: "bg-primary/10 text-primary", secondary: "bg-secondary text-secondary-foreground",
    success: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
    warning: "bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
    destructive: "bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300",
    outline: "border border-border text-muted-foreground",
  } }, defaultVariants: { variant: "secondary" }
});
export function Badge({ className, variant, ...props }: HTMLAttributes<HTMLSpanElement> & VariantProps<typeof styles>) {
  return <span data-slot="badge" className={cn(styles({ variant }), className)} {...props} />;
}