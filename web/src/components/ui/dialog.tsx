import * as React from "react"
import { cn } from "@/lib/utils"
import { Dialog as DialogPrimitive } from "radix-ui"

import { Button } from "@/components/ui/button"
import { afterFreshFrame } from "@/lib/utils"
import { XIcon } from "lucide-react"

// Dialog (audit/v2 SPEC §2.5, §2.10, §3; lead decision 5). The Export dialog is the main user.
//   overlay  ink/40 dim, no blur (a blur over the repainting WebGL map costs a GPU pass every frame)
//   content  elev-3 (paper + one soft shadow, no hairline), rounded-2xl (20 px)
//   motion   in 240 ms opacity + scale 0.97 → 1 (ease-out), out 160 ms opacity only (ease-exit).
//            Reduced motion: opacity only, 160 ms both ways, no scale (SPEC §3: fades ≤ 160 ms remain;
//            the important duration outranks the global 1 ms rule because it sits in a cascade layer).
//   close    ghost icon button, 32 px, 16 px from the corner, named "Close".

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

/**
 * Holds the CSS enter animation at its first keyframe until a fresh frame (see afterFreshFrame). A dialog's first
 * render can block the main thread for 80–450 ms; started inside that block, the fade would be over before its
 * first paint and the dialog would pop in.
 */
function useEnterOnFreshFrame<T extends HTMLElement>(ref: React.Ref<T> | undefined) {
  const held = React.useRef<T | null>(null)
  return React.useCallback(
    (node: T | null) => {
      if (typeof ref === "function") ref(node)
      else if (ref) ref.current = node
      // once per mounted node: a re-render with a new ref must not restart the fade
      if (node && held.current !== node) {
        held.current = node
        node.style.animationPlayState = "paused"
        afterFreshFrame(() => {
          node.style.animationPlayState = ""
        })
      }
    },
    [ref]
  )
}

// opacity-only fades keep a short duration under reduced motion (see the header)
const REDUCED_FADE = "motion-reduce:[animation-duration:var(--duration-small)]!"

function DialogOverlay({
  className,
  ref,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  const enterRef = useEnterOnFreshFrame(ref)
  return (
    <DialogPrimitive.Overlay
      ref={enterRef}
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-ink/40 data-[state=open]:duration-(--duration-sheet) data-[state=open]:ease-out-quint data-[state=closed]:duration-(--duration-small) data-[state=closed]:ease-exit data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        REDUCED_FADE,
        className
      )}
      {...props}
    />
  )
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  ref,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
}) {
  const enterRef = useEnterOnFreshFrame(ref)
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        ref={enterRef}
        data-slot="dialog-content"
        className={cn(
          "fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-2xl elev-3 p-6 text-body text-ink outline-none sm:max-w-sm data-[state=open]:duration-(--duration-sheet) data-[state=open]:ease-out-quint data-[state=closed]:duration-(--duration-small) data-[state=closed]:ease-exit data-open:animate-in data-open:fade-in-0 data-open:zoom-in-97 motion-reduce:[--tw-enter-scale:1]! data-closed:animate-out data-closed:fade-out-0",
          REDUCED_FADE,
          className
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close data-slot="dialog-close" asChild>
            <Button variant="ghost" size="icon-sm" className="absolute top-4 right-4">
              <XIcon aria-hidden />
              <span className="sr-only">Close</span>
            </Button>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-1", className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "-mx-6 -mb-6 flex flex-col-reverse gap-2 rounded-b-2xl border-t border-line bg-surface px-6 pt-4 pb-6 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="ghost">Close</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("font-heading text-title text-ink", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-small text-ink-2 *:[a]:text-forest *:[a]:underline *:[a]:underline-offset-2",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
