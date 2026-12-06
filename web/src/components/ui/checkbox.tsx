"use client"

import * as React from "react"
import { cn } from "@/lib/utils"
import { Checkbox as CheckboxPrimitive } from "radix-ui"
import { CheckIcon } from "lucide-react"

// Checkbox (audit/v2 SPEC §2.4, §2.10): a 16 px box, rounded-sm (6 px), checked = Deep Forest with an Ivory mark
// (lime on Ivory is 1.3:1, under the 3:1 a control needs). The button itself is 24 × 24 so the hit target meets
// WCAG 2.5.8: a 4 px transparent border, the fill clipped to the padding box, the unchecked edge drawn as an inset
// line in Satellite Gray (3.1:1 on paper). Focus: the 2 px forest ring of the button family, drawn just inside.
function Checkbox({
  className,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        "peer relative grid size-6 shrink-0 place-items-center rounded-[10px] border-4 border-transparent bg-surface bg-clip-padding text-bg shadow-[inset_0_0_0_1.5px_var(--color-satellite)] transition-[background-color,box-shadow] duration-(--duration-hover) ease-out-quint outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-forest disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:shadow-[inset_0_0_0_1.5px_var(--color-danger)] data-checked:bg-forest data-checked:shadow-none data-[state=indeterminate]:bg-forest data-[state=indeterminate]:shadow-none",
        className
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="grid place-content-center text-current transition-none [&>svg]:size-3"
      >
        <CheckIcon strokeWidth={3} aria-hidden />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )
}

export { Checkbox }
