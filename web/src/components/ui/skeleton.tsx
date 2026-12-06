import { cn } from "@/lib/utils"

// SPEC §2.8: skeleton blocks in surface-3 shaped like the content, pulse 1 → 0.6 over 1.2 s
// (animate-skeleton in index.css; static under reduced motion).
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("animate-skeleton rounded-md bg-surface-3", className)}
      {...props}
    />
  )
}

export { Skeleton }
