// A number that counts to its new value instead of jumping: from 0 on first show, then from the old value
// whenever a filter changes it. Motion writes the text outside React renders; screen readers get the final
// value from a hidden copy. Instant when the user asked for less motion.
import { useEffect } from 'react';
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react';
import { EASE_OUT } from '@/lib/motion';

export function CountUp({
  value,
  format,
  className,
  duration = 0.7,
}: {
  value: number;
  /** keep it stable (a module-level function): it formats every frame */
  format: (n: number) => string;
  className?: string;
  duration?: number;
}) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(reduce ? value : 0);
  const text = useTransform(mv, (n) => format(n));

  useEffect(() => {
    if (reduce) {
      mv.jump(value);
      return;
    }
    const controls = animate(mv, value, { duration, ease: EASE_OUT });
    return () => controls.stop();
  }, [value, reduce, duration, mv]);

  return (
    <span className={className}>
      <motion.span aria-hidden>{text}</motion.span>
      <span className="sr-only">{format(value)}</span>
    </span>
  );
}
