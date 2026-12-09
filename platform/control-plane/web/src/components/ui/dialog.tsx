import type { ComponentProps } from "react";
import { Dialog as Primitive } from "@base-ui/react/dialog";
import { cn } from "@/lib/utils";

export const Dialog = Primitive.Root;
export const DialogTitle = Primitive.Title;
export const DialogDescription = Primitive.Description;
export const DialogClose = Primitive.Close;

export function DialogContent({ className, ...props }: ComponentProps<typeof Primitive.Popup>) {
  return <Primitive.Portal>
    <Primitive.Backdrop className="fixed inset-0 z-50 bg-black/40 transition-opacity data-ending-style:opacity-0 data-starting-style:opacity-0" />
    <Primitive.Viewport className="fixed inset-0 z-50 grid place-items-center overflow-y-auto p-4">
      <Primitive.Popup
        className={cn("w-full max-w-lg rounded-xl border border-border bg-card p-5 text-card-foreground shadow-xl outline-none", className)}
        {...props}
      />
    </Primitive.Viewport>
  </Primitive.Portal>;
}
