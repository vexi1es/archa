// A whole number that counts up once, from 0 to its value, when `run` turns true (e.g. when it scrolls
// into view). The final value is always what assistive tech reads; the counting digits are aria-hidden.
// With "reduce motion" the value shows at once.
import { useEffect, useState } from 'react';
import { animate, useReducedMotion } from 'motion/react';
import { EASE_OUT } from '@/lib/motion';

export function CountUp({
  value,
  run,
  delay = 0,
  duration = 0.6,
  linear = false,
  format = String,
  className,
}: {
  value: number;
  run: boolean;
  /** seconds */
  delay?: number;
  /** seconds; a one-time count-up may take a little longer than a panel */
  duration?: number;
  /** linear pacing, to keep step with a row of pictograms filling one by one */
  linear?: boolean;
  format?: (n: number) => string;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(0);

  useEffect(() => {
    if (!run || reduce) return;
    const controls = animate(0, value, {
      duration,
      delay,
      ease: linear ? 'linear' : EASE_OUT,
      onUpdate: (x) => setShown(Math.round(x)),
    });
    return () => controls.stop();
  }, [run, reduce, value, duration, delay, linear]);

  // Before the run the final value is rendered (the caller keeps it hidden until then), so a page that
  // never runs the animation, e.g. a printout, still shows the right number.
  const display = !run || reduce ? value : shown;
  return (
    <span className={className}>
      <span aria-hidden>{format(display)}</span>
      <span className="sr-only">{format(value)}</span>
    </span>
  );
}
