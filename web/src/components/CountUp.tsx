// A number that counts to its new value instead of jumping: from 0 on first show, then from the old value
// whenever a filter changes it. Motion writes the text outside React renders; screen readers get the final
// value from a hidden copy. Instant when the user asked for less motion.
// SPEC §3: one data beat (DUR.data, 320 ms, EASE_OUT) for the first show and for every change, in step with
// the bars and the cause split; it never holds back reading the number.
import { useEffect, useRef } from 'react';
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react';
import { DUR, EASE_OUT } from '@/lib/motion';

export function CountUp({
  value,
  format,
  className,
  duration = DUR.data,
  updateDuration = DUR.data,
}: {
  value: number;
  /** keep it stable (a module-level function): it formats every frame */
  format: (n: number) => string;
  className?: string;
  /** seconds for the first count from 0 */
  duration?: number;
  /** seconds for every later change: one data beat, in step with the bars and the cause split */
  updateDuration?: number;
}) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(reduce ? value : 0);
  const text = useTransform(mv, (n) => format(n));
  // Set once the first count has finished; an interrupted first count keeps the slower intro timing.
  const counted = useRef(false);

  useEffect(() => {
    if (reduce) {
      mv.jump(value);
      counted.current = true;
      return;
    }
    const controls = animate(mv, value, {
      duration: counted.current ? updateDuration : duration,
      ease: EASE_OUT,
      onComplete: () => {
        counted.current = true;
      },
    });
    return () => controls.stop();
  }, [value, reduce, duration, updateDuration, mv]);

  return (
    <span className={className}>
      <motion.span aria-hidden>{text}</motion.span>
      <span className="sr-only">{format(value)}</span>
    </span>
  );
}
