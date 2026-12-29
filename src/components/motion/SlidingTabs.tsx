'use client';

import type { ReactNode } from 'react';
import { LayoutGroup, motion, useReducedMotion, type HTMLMotionProps } from 'framer-motion';
import { SWISS_PRESS_SCALE, SWISS_SPRING_PRESS, SWISS_SPRING_TAB } from '@/lib/motion-tokens';

export function SlidingTabList({
  id,
  children,
  className = '',
  role = 'tablist',
  ...rest
}: {
  id: string;
  children: ReactNode;
  className?: string;
  role?: 'tablist' | 'group';
  'aria-label'?: string;
  'data-workout-hydrated'?: string;
}) {
  return (
    <LayoutGroup id={id}>
      <div role={role} className={className} {...rest}>
        {children}
      </div>
    </LayoutGroup>
  );
}

export interface SlidingTabButtonProps
  extends Omit<HTMLMotionProps<'button'>, 'children'> {
  active: boolean;
  layoutId: string;
  children: ReactNode;
  role?: 'tab' | 'button';
  highlightClassName?: string;
  contentClassName?: string;
}

export function SlidingTabButton({
  active,
  layoutId,
  children,
  role = 'tab',
  className = '',
  highlightClassName = 'bg-light-primary dark:bg-dark-primary',
  contentClassName = 'relative z-10 inline-flex items-center justify-center gap-1',
  ...rest
}: SlidingTabButtonProps) {
  const prefersReduced = useReducedMotion();

  return (
    <motion.button
      type="button"
      role={role}
      aria-selected={role === 'tab' ? active : undefined}
      aria-pressed={role === 'button' ? active : undefined}
      whileTap={prefersReduced ? undefined : { scale: SWISS_PRESS_SCALE }}
      transition={prefersReduced ? { duration: 0 } : SWISS_SPRING_PRESS}
      className={`relative ${className}`}
      {...rest}
    >
      {active && (
        <motion.span
          layoutId={layoutId}
          aria-hidden="true"
          transition={prefersReduced ? { duration: 0 } : SWISS_SPRING_TAB}
          className={`absolute inset-0 rounded-sm pointer-events-none ${highlightClassName}`}
        />
      )}
      <span className={contentClassName}>{children}</span>
    </motion.button>
  );
}
