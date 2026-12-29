'use client';

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { MotionButton } from '@/components/motion/MotionButton';
import type { AthleteTier } from '@/lib/scoring';

interface LevelUpPosterModalProps {
  open: boolean;
  tier: AthleteTier;
  totalXp: number;
  onClose: () => void;
}

export function LevelUpPosterModal({
  open,
  tier,
  totalXp,
  onClose,
}: LevelUpPosterModalProps) {
  const prefersReduced = useReducedMotion();

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={`Level ${tier.level} ${tier.title} unlocked`}
          initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          transition={
            prefersReduced
              ? { duration: 0.15 }
              : { type: 'spring', stiffness: 360, damping: 30 }
          }
          className="fixed inset-0 z-50 bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary p-6 md:p-10 flex flex-col justify-between"
        >
          <div className="max-w-lg w-full mx-auto flex flex-col justify-between h-full">
            <div className="flex items-center justify-between border-b border-current/30 pb-3">
              <span className="font-mono text-label-sm uppercase tracking-widest">
                LEANBULK OS • LAB CERTIFICATION
              </span>
              <span className="font-mono text-label-sm uppercase tabular-nums">
                {totalXp.toLocaleString()} XP TOTAL
              </span>
            </div>

            <div className="flex flex-col gap-5 my-auto py-8">
              <span className="editorial-border inline-block self-start px-2.5 py-1 rounded-sm bg-light-on-primary text-light-primary dark:bg-dark-on-primary dark:text-dark-primary font-mono text-label-sm uppercase">
                MILESTONE UNLOCKED
              </span>
              <h2 className="font-headline text-4xl md:text-5xl font-bold uppercase leading-none tracking-tight">
                LV {tier.level} • {tier.title}
              </h2>
              <p className="font-body text-base opacity-95">
                Consistent surplus, progressive overload, and daily discipline across consecutive
                training blocks.
              </p>

              {/* Animated XP Sweep */}
              <div className="w-full h-3 rounded-sm border border-current overflow-hidden bg-black/15">
                <motion.div
                  initial={{ width: '0%' }}
                  animate={{ width: '100%' }}
                  transition={{ duration: prefersReduced ? 0.1 : 0.85, ease: [0.16, 1, 0.3, 1] }}
                  className="h-full bg-light-surface dark:bg-dark-canvas"
                />
              </div>

              <div className="editorial-border rounded-sm bg-black/10 p-4 flex items-center justify-between font-mono text-mono-md tabular-nums">
                <span>RANK PERK</span>
                <span className="font-bold uppercase">{tier.perk}</span>
              </div>
            </div>

            <MotionButton
              type="button"
              magnetic
              outerClassName="w-full"
              onClick={onClose}
              className="tactile-keycap w-full py-3.5 rounded bg-light-surface text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface font-headline text-headline-md-mobile uppercase tracking-wider inline-flex items-center justify-center"
            >
              LOCK IT IN
            </MotionButton>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
