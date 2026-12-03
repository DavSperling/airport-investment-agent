'use client';
// From motion-primitives (MIT), trimmed to a span: the upstream version builds its element type during render,
// which React 19's rules reject.
import { cn } from '@/lib/utils';
import { motion, type SpringOptions, useSpring, useTransform } from 'motion/react';
import { useEffect } from 'react';

export type AnimatedNumberProps = {
  value: number;
  className?: string;
  springOptions?: SpringOptions;
};

/** A number that glides to its new value instead of jumping. */
export function AnimatedNumber({ value, className, springOptions }: AnimatedNumberProps) {
  const spring = useSpring(value, springOptions);
  const display = useTransform(spring, (current) => Math.round(current).toLocaleString('en-US'));

  useEffect(() => {
    spring.set(value);
  }, [spring, value]);

  return <motion.span className={cn('tabular-nums', className)}>{display}</motion.span>;
}
