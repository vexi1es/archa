export { cn } from "cn"

/**
 * Runs `fn` on the first animation frame that starts on time, and returns a cancel function.
 *
 * Why: after a long task (a screen's or a dialog's first render can block the main thread for 0.1–0.5 s), the next
 * frame still carries the time it was scheduled at. A CSS or Web Animation started in that stale frame counts from
 * the stale time, so by its first paint most of a 0.2 s fade is "over" and the element pops in. Waits at most
 * `maxFrames` frames.
 */
export function afterFreshFrame(fn: () => void, maxFrames = 10): () => void {
  let id = 0
  let frames = 0
  const tick = (frameTime: number) => {
    // stale: the frame's callbacks run long after the frame began, because the main thread was busy
    if (performance.now() - frameTime > 50 && ++frames < maxFrames) id = requestAnimationFrame(tick)
    else fn()
  }
  id = requestAnimationFrame(tick)
  return () => cancelAnimationFrame(id)
}
