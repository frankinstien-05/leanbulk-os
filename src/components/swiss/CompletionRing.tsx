'use client';

import { motion, useReducedMotion } from 'framer-motion';

interface CompletionRingProps {
  pct: number;
  size?: number;
}

export function CompletionRing({ pct, size = 56 }: CompletionRingProps) {
  const prefersReduced = useReducedMotion();
  const radius = 18;
  const circumference = 2 * Math.PI * radius; // ~113.1
  const clamped = Math.max(0, Math.min(100, pct));
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <div
      className="relative shrink-0 flex items-center justify-center"
      style={{ width: size, height: size }}
    >
      <svg className="w-full h-full -rotate-90" viewBox="0 0 44 44" aria-hidden="true">
        <circle
          cx="22"
          cy="22"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="4"
          className="text-light-subtle dark:text-dark-subtle"
        />
        <motion.circle
          cx="22"
          cy="22"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="4"
          strokeDasharray={circumference}
          strokeLinecap="square"
          className="text-light-primary dark:text-dark-primary"
          initial={false}
          animate={{ strokeDashoffset: offset }}
          transition={
            prefersReduced
              ? { duration: 0.05 }
              : { type: 'spring', stiffness: 300, damping: 28 }
          }
        />
      </svg>
      <span className="absolute font-mono text-label-sm tabular-nums">{Math.round(clamped)}%</span>
    </div>
  );
}
