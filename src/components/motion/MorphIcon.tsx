'use client';

import type { ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { SWISS_DURATION_FAST, SWISS_EASE_OUT } from '@/lib/motion-tokens';

interface MorphIconProps {
  /** True renders activeIcon; false renders inactiveIcon. */
  active: boolean;
  inactiveIcon: ReactNode;
  activeIcon: ReactNode;
  className?: string;
}

/**
 * Restrained Swiss state-pair icon morph (Plus/X, Play/Pause, Sun/Moon, Mic/MicOff, Chevron).
 * Renders both states in a shared 1:1 layer and animates rotate + scale + opacity with zero layout shift.
 */
export function MorphIcon({
  active,
  inactiveIcon,
  activeIcon,
  className = 'w-4 h-4',
}: MorphIconProps) {
  const prefersReduced = useReducedMotion();
  const transition = prefersReduced
    ? { duration: 0 }
    : { duration: SWISS_DURATION_FAST, ease: SWISS_EASE_OUT };

  return (
    <span
      className={`relative inline-flex items-center justify-center shrink-0 ${className}`}
      aria-hidden="true"
    >
      <motion.span
        initial={false}
        animate={{
          opacity: active ? 0 : 1,
          rotate: active ? -90 : 0,
          scale: active ? 0.72 : 1,
        }}
        transition={transition}
        className="inline-flex items-center justify-center"
      >
        {inactiveIcon}
      </motion.span>
      <motion.span
        initial={false}
        animate={{
          opacity: active ? 1 : 0,
          rotate: active ? 0 : 90,
          scale: active ? 1 : 0.72,
        }}
        transition={transition}
        className="absolute inset-0 inline-flex items-center justify-center"
      >
        {activeIcon}
      </motion.span>
    </span>
  );
}
