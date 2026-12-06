import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"

// Toasts (audit/v2 SPEC §2.5, §2.10; lead: text-small): elev-2 paper, rounded-xl (16 px), Manrope text-small,
// bottom centre, 4 s, no blur. Archa has one theme, the light deck look, so it is fixed (no next-themes).
// Sonner injects its own stylesheet outside the cascade layers, so the few overrides are marked important (!):
// an important rule in Tailwind's utilities layer outranks Sonner's plain rules. Without font-sans! the toasts
// would fall back to Sonner's system-ui stack.
const Toaster = ({ ...props }: ToasterProps) => {
  return (
    <Sonner
      theme="light"
      position="bottom-center"
      duration={4000}
      className="toaster group font-sans!"
      icons={{
        success: <CircleCheckIcon className="size-4 text-forest" />,
        info: <InfoIcon className="size-4 text-ink-2" />,
        warning: <TriangleAlertIcon className="size-4 text-ink-2" />,
        error: <OctagonXIcon className="size-4 text-danger" />,
        loading: <Loader2Icon className="size-4 animate-spin text-ink-2" />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "cn-toast elev-2! rounded-xl! text-small! text-ink!",
          description: "text-ink-2!",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
