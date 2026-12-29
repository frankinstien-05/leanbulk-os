'use client';

import type { ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { SWISS_EASE_OUT, SWISS_SPRING_LAYOUT } from '@/lib/motion-tokens';

interface ExpandableSectionProps {
  open: boolean;
  children: ReactNode;
  className?: string;
  id?: string;
}

/**
 * Swiss expanding card/panel: grows from its current origin while nearby layout siblings flow smoothly.
 */
export function ExpandableSection({
  open,
  children,
  className = '',
  id,
}: ExpandableSectionProps) {
  const prefersReduced = useReducedMotion();

  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          id={id}
          layout
          initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: -6, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.985 }}
          transition={
            prefersReduced
              ? { duration: 0 }
              : {
                  ...SWISS_SPRING_LAYOUT,
                  opacity: { duration: 0.16, ease: SWISS_EASE_OUT },
                }
          }
          style={{ transformOrigin: 'top center' }}
          className={className}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
