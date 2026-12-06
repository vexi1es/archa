import { createCn } from "cn/config"

/**
 * Class merging (clsx + tailwind-merge semantics) that knows the Archa theme (audit/v2 SPEC §2.2, §2.5).
 *
 * Why: the stock engine reads unknown `text-*` names as text COLOURS, so the type-scale tokens
 * collided with colour classes: `cn("text-body", "text-ink-2")` returned "text-ink-2" and
 * `cn("text-display text-forest")` returned "text-forest" (measured in the page, 6 Dec). Declaring
 * them as font sizes keeps both. `elev-0…3` form one group: the last one wins.
 * Every component imports `cn` from here (components/ui/* included), never from "cn" directly.
 */
export const cn = createCn<"elev">({
  extend: {
    classGroups: {
      "font-size": [{ text: ["display", "heading", "title", "lead", "body", "small", "caption", "stat"] }],
      elev: [{ elev: ["0", "1", "2", "3"] }],
    },
  },
})

/**
 * Runs `fn` on the first animation frame that starts on time, and returns a cancel function.
 *
 * Why: after a long task (a screen's or a dialog's first render can block the main thread for 0.1–0.5 s), the next
 * frame still carries the time it was scheduled at. A CSS or Web Animation started in that stale frame counts from
 * the stale time, so by its first paint most of a 0.2 s fade is "over" and the element pops in. Waits at most
 * `maxFrames` frames. A hidden or headless page may draw no frames at all, so a timer runs `fn` after 1 s anyway.
 */
export function afterFreshFrame(fn: () => void, maxFrames = 10): () => void {
  let id = 0
  let frames = 0
  let done = false
  const run = () => {
    if (done) return
    done = true
    window.clearTimeout(timer)
    cancelAnimationFrame(id)
    fn()
  }
  const tick = (frameTime: number) => {
    // stale: the frame's callbacks run long after the frame began, because the main thread was busy
    if (performance.now() - frameTime > 50 && ++frames < maxFrames) id = requestAnimationFrame(tick)
    else run()
  }
  id = requestAnimationFrame(tick)
  const timer = window.setTimeout(run, 1000)
  return () => {
    done = true
    window.clearTimeout(timer)
    cancelAnimationFrame(id)
  }
}
