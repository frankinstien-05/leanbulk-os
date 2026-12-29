'use client';

import { useEffect, useRef, useState } from 'react';
import { animate, useReducedMotion } from 'framer-motion';
import { SWISS_DURATION_MONEY, SWISS_EASE_OUT } from '@/lib/motion-tokens';
import { formatCurrency, roundTo } from '@/lib/units';
import type { CurrencySymbol } from '@/lib/types';

interface AnimatedMoneyProps {
  value: number;
  currency: CurrencySymbol;
  className?: string;
}

/**
 * Animates ONLY currency values counting smoothly up or down to the exact target.
 * Initial render displays exact formatted value; subsequent changes interrupt cleanly.
 */
export function AnimatedMoney({ value, currency, className }: AnimatedMoneyProps) {
  const prefersReduced = useReducedMotion();
  const safeTarget = Number.isFinite(value) ? value : 0;

  const [displayText, setDisplayText] = useState(() =>
    formatCurrency(safeTarget, currency)
  );
  const currentNumericRef = useRef<number>(safeTarget);
  const lastCommittedRef = useRef<{ value: number; currency: CurrencySymbol }>({
    value: safeTarget,
    currency,
  });
  const animControlsRef = useRef<{ stop: () => void } | null>(null);

  useEffect(() => {
    const prev = lastCommittedRef.current;

    if (prefersReduced || prev.currency !== currency || prev.value === safeTarget) {
      animControlsRef.current?.stop();
      animControlsRef.current = null;
      currentNumericRef.current = safeTarget;
      lastCommittedRef.current = { value: safeTarget, currency };
      setDisplayText(formatCurrency(safeTarget, currency));
      return;
    }

    const from = currentNumericRef.current;
    const decimals = Number.isInteger(safeTarget) && Number.isInteger(from) ? 0 : 2;
    lastCommittedRef.current = { value: safeTarget, currency };

    animControlsRef.current?.stop();
    const controls = animate(from, safeTarget, {
      duration: SWISS_DURATION_MONEY,
      ease: SWISS_EASE_OUT,
      onUpdate(latest) {
        const rounded = roundTo(latest, decimals);
        currentNumericRef.current = rounded;
        setDisplayText(formatCurrency(rounded, currency));
      },
      onComplete() {
        currentNumericRef.current = safeTarget;
        setDisplayText(formatCurrency(safeTarget, currency));
        animControlsRef.current = null;
      },
    });

    animControlsRef.current = controls;

    return () => {
      controls.stop();
    };
  }, [safeTarget, currency, prefersReduced]);

  return <span className={className}>{displayText}</span>;
}
