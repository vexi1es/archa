import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

// One button family (audit/v2 SPEC §2.8). All pills; 120 ms colour on hover, 100 ms 0.98 press.
//   primary    Signal Lime, ONE per view (header Export, dialog "Export zip")
//   secondary  paper with a strong hairline: Area, Tour, card actions, Retry, downloads
//   ghost      text only until hovered: Back, Prev/Next, Reset filters, Cancel
//   link       forest text link without padding: "Why we think so", external links
// Sizes: md 36 px (default) · sm 32 px · icon 36×36 (header, rail) · icon-sm 32×32 (card).
// Old shadcn names stay as aliases until the lead's sweep: default → primary, outline → secondary,
// destructive (danger tint), lg → md, xs → sm, icon-lg → icon, icon-xs → icon-sm.
const PRIMARY = "bg-accent text-ink hover:bg-accent-hover aria-expanded:bg-accent-hover"
const SECONDARY =
  "border-line-strong bg-surface text-ink hover:bg-surface-2 aria-expanded:bg-surface-2"
const MD = "h-9 gap-1.5 px-4 text-body has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3"
const SM = "h-8 gap-1.5 px-3 text-small has-data-[icon=inline-end]:pr-2.5 has-data-[icon=inline-start]:pl-2.5"
const ICON = "size-9 [&_svg:not([class*='size-'])]:size-[18px]"
const ICON_SM = "size-8"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-full border border-transparent bg-clip-padding text-body font-semibold whitespace-nowrap outline-none select-none transition-[background-color,border-color,color,transform] duration-(--duration-hover) ease-out-quint active:scale-[0.98] active:duration-(--duration-press) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-forest disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-danger [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        primary: PRIMARY,
        secondary: SECONDARY,
        ghost: "text-ink-2 hover:bg-surface-2 hover:text-ink aria-expanded:bg-surface-2 aria-expanded:text-ink",
        link: "text-forest underline-offset-2 hover:underline",
        // aliases (old names)
        default: PRIMARY,
        outline: SECONDARY,
        destructive: "bg-danger/10 text-danger hover:bg-danger/20",
      },
      size: {
        md: MD,
        sm: SM,
        icon: ICON,
        "icon-sm": ICON_SM,
        // aliases (old names)
        default: MD,
        lg: MD,
        xs: SM,
        "icon-lg": ICON,
        "icon-xs": ICON_SM,
      },
    },
    // a link has no box: no height, no padding, no press scale
    compoundVariants: [{ variant: "link", class: "h-auto rounded-none px-0 py-0 active:scale-100" }],
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  }
)

function Button({
  className,
  variant = "primary",
  size = "md",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
