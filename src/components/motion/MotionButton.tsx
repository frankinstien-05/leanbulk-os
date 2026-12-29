'use client';

import { forwardRef, useEffect, useState, type ReactNode } from 'react';
import Link, { type LinkProps } from 'next/link';
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  type HTMLMotionProps,
} from 'framer-motion';
import {
  SWISS_DURATION_FAST,
  SWISS_MAGNETIC_MAX_PX,
  SWISS_PRESS_SCALE,
  SWISS_SPRING_MAGNETIC,
  SWISS_SPRING_PRESS,
} from '@/lib/motion-tokens';

function useDesktopFinePointer(): boolean {
  const [fine, setFine] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(hover: hover) and (pointer: fine)');
    const sync = () => setFine(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  return fine;
}

export interface MotionButtonProps
  extends Omit<HTMLMotionProps<'button'>, 'ref' | 'children'> {
  children?: ReactNode;
  /** Enables desktop-only cursor lean toward pointer while keeping click hitbox stationary. */
  magnetic?: boolean;
  /** Outer grid/flex sizing classes (e.g. "w-full", "col-span-2", "flex-1") when magnetic is enabled. */
  outerClassName?: string;
  /** Optional Swiss hover/focus-visible tooltip label for icon buttons. */
  tooltip?: string;
  /** Tooltip alignment relative to button. */
  tooltipPlacement?: 'top' | 'bottom';
}

/**
 * Shared restrained Swiss button:
 * - All pointers: shrinks slightly on press and springs back cleanly.
 * - Desktop fine pointer (`magnetic`): visual surface leans <= 4px toward cursor while outer button hitbox stays anchored with zero extra focus stops.
 * - Icon buttons (`tooltip`): reveals accessible label on hover/focus-visible on desktop fine pointers.
 */
export const MotionButton = forwardRef<HTMLButtonElement, MotionButtonProps>(
  function MotionButton(
    {
      magnetic = false,
      outerClassName = 'inline-flex',
      className = '',
      tooltip,
      tooltipPlacement = 'bottom',
      disabled,
      children,
      onPointerMove,
      onPointerDown,
      onPointerUp,
      onPointerLeave,
      onPointerCancel,
      onFocus,
      onBlur,
      onMouseEnter,
      onMouseLeave,
      whileTap,
      transition,
      ...rest
    },
    ref
  ) {
    const prefersReduced = useReducedMotion();
    const finePointer = useDesktopFinePointer();
    const rawX = useMotionValue(0);
    const rawY = useMotionValue(0);
    const springX = useSpring(rawX, SWISS_SPRING_MAGNETIC);
    const springY = useSpring(rawY, SWISS_SPRING_MAGNETIC);

    // Driven purely by the outer button so inner visual <span> never gains tabIndex="0" or intercepts clicks.
    const rawTapScale = useMotionValue(1);
    const springTapScale = useSpring(rawTapScale, SWISS_SPRING_PRESS);

    const [tooltipVisible, setTooltipVisible] = useState(false);

    const magneticActive = Boolean(magnetic && finePointer && !prefersReduced && !disabled);
    const tapActive = Boolean(!prefersReduced && !disabled);

    useEffect(() => {
      if (!magneticActive) {
        rawX.set(0);
        rawY.set(0);
      }
    }, [magneticActive, rawX, rawY]);

    useEffect(() => {
      if (!tapActive) {
        rawTapScale.set(1);
      }
    }, [tapActive, rawTapScale]);

    const tapMotion =
      prefersReduced || disabled ? undefined : (whileTap ?? { scale: SWISS_PRESS_SCALE });
    const tapTransition = prefersReduced ? { duration: 0 } : (transition ?? SWISS_SPRING_PRESS);

    const tooltipNode = tooltip ? (
      <AnimatePresence>
        {tooltipVisible && (
          <motion.span
            role="tooltip"
            initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: tooltipPlacement === 'top' ? 3 : -3 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: tooltipPlacement === 'top' ? 3 : -3 }}
            transition={{ duration: prefersReduced ? 0 : SWISS_DURATION_FAST }}
            className={`pointer-events-none hidden md:block absolute left-1/2 -translate-x-1/2 ${
              tooltipPlacement === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
            } z-[65] whitespace-nowrap px-2 py-0.5 rounded-sm bg-light-ink text-light-paper dark:bg-dark-ink dark:text-dark-paper font-mono text-[10px] font-bold uppercase tracking-wider border border-light-border dark:border-dark-border shadow-tactile-xs`}
          >
            {tooltip}
          </motion.span>
        )}
      </AnimatePresence>
    ) : null;

    if (magnetic) {
      return (
        <motion.button
          ref={ref}
          disabled={disabled}
          aria-label={rest['aria-label'] ?? tooltip}
          onPointerMove={(e) => {
            onPointerMove?.(e);
            if (!magneticActive) return;
            const rect = e.currentTarget.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) return;
            const nx = (e.clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
            const ny = (e.clientY - (rect.top + rect.height / 2)) / (rect.height / 2);
            const clampedX = Math.max(-1, Math.min(1, nx));
            const clampedY = Math.max(-1, Math.min(1, ny));
            rawX.set(clampedX * SWISS_MAGNETIC_MAX_PX);
            rawY.set(clampedY * SWISS_MAGNETIC_MAX_PX);
          }}
          onPointerDown={(e) => {
            onPointerDown?.(e);
            if (tapActive) rawTapScale.set(SWISS_PRESS_SCALE);
          }}
          onPointerUp={(e) => {
            onPointerUp?.(e);
            rawTapScale.set(1);
          }}
          onPointerLeave={(e) => {
            onPointerLeave?.(e);
            rawX.set(0);
            rawY.set(0);
            rawTapScale.set(1);
          }}
          onPointerCancel={(e) => {
            onPointerCancel?.(e);
            rawX.set(0);
            rawY.set(0);
            rawTapScale.set(1);
          }}
          onMouseEnter={(e) => {
            onMouseEnter?.(e);
            if (tooltip && finePointer) setTooltipVisible(true);
          }}
          onMouseLeave={(e) => {
            onMouseLeave?.(e);
            if (tooltip) setTooltipVisible(false);
          }}
          onFocus={(e) => {
            onFocus?.(e);
            if (tooltip && e.currentTarget.matches(':focus-visible')) setTooltipVisible(true);
          }}
          onBlur={(e) => {
            onBlur?.(e);
            rawTapScale.set(1);
            if (tooltip) setTooltipVisible(false);
          }}
          className={`relative inline-flex bg-transparent border-0 p-0 shadow-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary rounded-sm ${outerClassName}`}
          {...rest}
        >
          <motion.span
            style={{
              x: magneticActive ? springX : 0,
              y: magneticActive ? springY : 0,
              scale: tapActive ? springTapScale : 1,
            }}
            className={`pointer-events-none ${
              /\b(?:inline-)?(?:flex|grid)\b/.test(className)
                ? ''
                : 'inline-flex items-center justify-center '
            }${className}`}
          >
            {children}
          </motion.span>
          {tooltipNode}
        </motion.button>
      );
    }

    return (
      <motion.button
        ref={ref}
        disabled={disabled}
        aria-label={rest['aria-label'] ?? tooltip}
        whileTap={tapMotion}
        transition={tapTransition}
        onPointerMove={onPointerMove}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerLeave}
        onPointerCancel={onPointerCancel}
        onMouseEnter={(e) => {
          onMouseEnter?.(e);
          if (tooltip && finePointer) setTooltipVisible(true);
        }}
        onMouseLeave={(e) => {
          onMouseLeave?.(e);
          if (tooltip) setTooltipVisible(false);
        }}
        onFocus={(e) => {
          onFocus?.(e);
          if (tooltip && e.currentTarget.matches(':focus-visible')) setTooltipVisible(true);
        }}
        onBlur={(e) => {
          onBlur?.(e);
          if (tooltip) setTooltipVisible(false);
        }}
        className={`${tooltip ? 'relative ' : ''}${className}`}
        {...rest}
      >
        {children}
        {tooltipNode}
      </motion.button>
    );
  }
);

export interface MotionLinkButtonProps extends LinkProps {
  children: ReactNode;
  className?: string;
  'aria-label'?: string;
  title?: string;
  tooltip?: string;
  tooltipPlacement?: 'top' | 'bottom';
}

const MotionLinkInner = motion.create(Link);

/**
 * Tactile Next.js Link for icon/keycap navigation targets with matching press shrink + spring back
 * and optional desktop hover/focus tooltip.
 */
export function MotionLinkButton({
  children,
  className = '',
  tooltip,
  tooltipPlacement = 'bottom',
  ...props
}: MotionLinkButtonProps) {
  const prefersReduced = useReducedMotion();
  const finePointer = useDesktopFinePointer();
  const [tooltipVisible, setTooltipVisible] = useState(false);

  return (
    <MotionLinkInner
      whileTap={prefersReduced ? undefined : { scale: SWISS_PRESS_SCALE }}
      transition={prefersReduced ? { duration: 0 } : SWISS_SPRING_PRESS}
      aria-label={props['aria-label'] ?? tooltip}
      onMouseEnter={() => {
        if (tooltip && finePointer) setTooltipVisible(true);
      }}
      onMouseLeave={() => {
        if (tooltip) setTooltipVisible(false);
      }}
      onFocus={(e: React.FocusEvent<HTMLAnchorElement>) => {
        if (tooltip && e.currentTarget.matches(':focus-visible')) setTooltipVisible(true);
      }}
      onBlur={() => {
        if (tooltip) setTooltipVisible(false);
      }}
      className={`${tooltip ? 'relative ' : ''}${className}`}
      {...props}
    >
      {children}
      {tooltip && (
        <AnimatePresence>
          {tooltipVisible && (
            <motion.span
              role="tooltip"
              initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: tooltipPlacement === 'top' ? 3 : -3 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: tooltipPlacement === 'top' ? 3 : -3 }}
              transition={{ duration: prefersReduced ? 0 : SWISS_DURATION_FAST }}
              className={`pointer-events-none hidden md:block absolute left-1/2 -translate-x-1/2 ${
                tooltipPlacement === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
              } z-[65] whitespace-nowrap px-2 py-0.5 rounded-sm bg-light-ink text-light-paper dark:bg-dark-ink dark:text-dark-paper font-mono text-[10px] font-bold uppercase tracking-wider border border-light-border dark:border-dark-border shadow-tactile-xs`}
            >
              {tooltip}
            </motion.span>
          )}
        </AnimatePresence>
      )}
    </MotionLinkInner>
  );
}
