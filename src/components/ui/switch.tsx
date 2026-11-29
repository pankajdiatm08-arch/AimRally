"use client";
import * as React from "react";
import * as SwitchPrimitives from "@radix-ui/react-switch";
import { cn } from "@/lib/utils";

/*
 * 9 Oct: ON and OFF told apart by the thumb's side AND a track that holds its
 * shape on white either way. OFF was a pale raw slate, about 1.5:1 on white,
 * so an off switch nearly vanished; it is now the field-edge token `input`
 * (3.79:1, WCAG 1.4.11). ON stays the brand fill. Disabled no longer fades
 * the control with opacity: it takes a dashed edge (and a muted fill when on),
 * so it reads as unavailable while staying visible.
 */
const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitives.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitives.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitives.Root
    ref={ref}
    className={cn(
      "peer inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 data-[state=checked]:bg-primary data-[state=unchecked]:bg-input disabled:cursor-not-allowed disabled:border-dashed disabled:border-input disabled:data-[state=checked]:bg-muted-foreground disabled:data-[state=unchecked]:bg-card",
      className
    )}
    {...props}
  >
    <SwitchPrimitives.Thumb
      className={cn(
        "pointer-events-none block h-5 w-5 rounded-full bg-card shadow-lg ring-0 transition-transform data-[state=checked]:translate-x-5 data-[state=unchecked]:translate-x-0 data-[disabled]:data-[state=unchecked]:border data-[disabled]:data-[state=unchecked]:border-input data-[disabled]:shadow-none"
      )}
    />
  </SwitchPrimitives.Root>
));
Switch.displayName = SwitchPrimitives.Root.displayName;

export { Switch };
