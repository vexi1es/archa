"use client"

import * as React from "react"
import { cn } from "@/lib/utils"
import { Switch as SwitchPrimitive } from "radix-ui"

// Switch (audit/v2 SPEC §2.10): a 32 × 18 track, checked = Deep Forest, off = Satellite Gray (3.1:1 on paper),
// paper thumb. The button is 24 px tall so the hit target meets WCAG 2.5.8: 3 px transparent borders above and
// below, the track colour clipped to the padding box, and a 9/12 px elliptical radius that leaves exact 9 px
// half-circle ends on the visible track. Focus: the 2 px forest ring of the button family.
function Switch({
  className,
  size = "default",
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root> & {
  size?: "sm" | "default"
}) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        "peer group/switch relative inline-flex shrink-0 items-center border-x-0 border-y-[3px] border-transparent bg-clip-padding p-px transition-[background-color] duration-(--duration-hover) ease-out-quint outline-none after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-forest aria-invalid:bg-danger data-[size=default]:h-6 data-[size=default]:w-8 data-[size=default]:rounded-[9px/12px] data-[size=sm]:h-5 data-[size=sm]:w-6 data-[size=sm]:rounded-[7px/10px] data-checked:bg-forest data-unchecked:bg-satellite data-disabled:cursor-not-allowed data-disabled:opacity-50",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block rounded-full bg-surface ring-0 transition-transform duration-(--duration-hover) ease-out-quint group-data-[size=default]/switch:size-4 group-data-[size=sm]/switch:size-3 group-data-[size=default]/switch:data-checked:translate-x-[calc(100%-2px)] group-data-[size=sm]/switch:data-checked:translate-x-[calc(100%-2px)] group-data-[size=default]/switch:data-unchecked:translate-x-0 group-data-[size=sm]/switch:data-unchecked:translate-x-0"
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
