'use client';

import { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { RotateCcw, X, AlertTriangle } from 'lucide-react';
import { useAppData } from '@/lib/store/AppDataProvider';
import { MotionButton } from '@/components/motion/MotionButton';
import { SWISS_SPRING_SLIDE } from '@/lib/motion-tokens';

/**
 * Non-blocking Swiss editorial notification stack (bottom-right above mobile dock):
 * - Delete Undo toast: restores the last deleted habit, food log, or budget item at its exact position (online + offline).
 * - Inline Validation notice: surfaces HTTP 400 validation feedback without tearing down the active page.
 */
export function UndoToast() {
  const {
    lastDeletedUndo,
    triggerDeleteUndo,
    dismissDeleteUndo,
    mutationNotice,
    dismissMutationNotice,
  } = useAppData();
  const prefersReduced = useReducedMotion();
  const [restoring, setRestoring] = useState(false);

  const handleUndo = async () => {
    if (restoring) return;
    setRestoring(true);
    try {
      await triggerDeleteUndo();
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div
      className="fixed bottom-20 md:bottom-6 right-3 sm:right-6 z-[70] flex flex-col gap-2 max-w-[calc(100vw-1.5rem)] sm:max-w-sm pointer-events-none"
      aria-live="polite"
    >
      <AnimatePresence>
        {mutationNotice && (
          <motion.div
            key={mutationNotice.id}
            role="status"
            data-testid="mutation-notice"
            initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.97 }}
            transition={prefersReduced ? { duration: 0 } : SWISS_SPRING_SLIDE}
            className="pointer-events-auto flex items-center gap-2.5 px-3 py-2.5 rounded-sm bg-light-surface dark:bg-dark-surface border-[1.5px] border-light-primary dark:border-dark-primary shadow-tactile dark:shadow-tactile-dark text-xs"
          >
            <AlertTriangle className="w-4 h-4 text-light-primary dark:text-dark-primary shrink-0" />
            <span className="flex-1 min-w-0 font-mono text-[11px] text-light-ink dark:text-dark-ink break-words">
              {mutationNotice.message}
            </span>
            <MotionButton
              type="button"
              onClick={dismissMutationNotice}
              tooltip="Dismiss notice"
              tooltipPlacement="top"
              className="min-w-[44px] min-h-[44px] md:min-w-7 md:min-h-7 flex items-center justify-center rounded-sm border border-light-border/60 dark:border-dark-border/60 hover:bg-light-paper dark:hover:bg-dark-paper shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </MotionButton>
          </motion.div>
        )}

        {lastDeletedUndo && (
          <motion.div
            key={lastDeletedUndo.id}
            role="status"
            data-testid="delete-undo-toast"
            initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.97 }}
            transition={prefersReduced ? { duration: 0 } : SWISS_SPRING_SLIDE}
            className="pointer-events-auto flex items-center gap-2.5 px-3 py-2 rounded-sm bg-light-ink text-light-paper dark:bg-dark-ink dark:text-dark-paper border-[1.5px] border-light-border dark:border-dark-border shadow-tactile dark:shadow-tactile-dark"
          >
            <span className="flex-1 min-w-0 font-mono text-[11px] font-medium truncate">
              {lastDeletedUndo.label}
            </span>
            <MotionButton
              type="button"
              disabled={restoring}
              onClick={() => void handleUndo()}
              className="min-h-[44px] md:min-h-8 px-3 py-1.5 rounded-sm bg-light-primary text-light-paper dark:bg-dark-primary dark:text-dark-paper font-mono text-[11px] font-bold uppercase tracking-wider inline-flex items-center gap-1.5 shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {restoring ? 'Restoring...' : 'Undo'}
            </MotionButton>
            <MotionButton
              type="button"
              onClick={dismissDeleteUndo}
              tooltip="Dismiss"
              tooltipPlacement="top"
              className="min-w-[44px] min-h-[44px] md:min-w-8 md:min-h-8 flex items-center justify-center rounded-sm border border-light-paper/30 dark:border-dark-paper/30 hover:bg-light-paper/10 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </MotionButton>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
