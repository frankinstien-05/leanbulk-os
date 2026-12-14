'use client';

import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';

interface SRankCelebrationProps {
  active: boolean;
  onComplete?: () => void;
}

const SWISS_PIECES = [
  { id: 1, shape: 'square', color: '#D9381E', x: -80, y: -90, r: 45 },
  { id: 2, shape: 'triangle', color: '#141413', x: 75, y: -110, r: -35 },
  { id: 3, shape: 'line', color: '#1C6E42', x: -115, y: -35, r: 72 },
  { id: 4, shape: 'square', color: '#1C6E42', x: 110, y: -40, r: -60 },
  { id: 5, shape: 'triangle', color: '#D9381E', x: -45, y: -125, r: 15 },
  { id: 6, shape: 'line', color: '#141413', x: 40, y: -120, r: -75 },
  { id: 7, shape: 'square', color: '#B86B00', x: -95, y: 20, r: 30 },
  { id: 8, shape: 'triangle', color: '#D9381E', x: 95, y: 15, r: -25 },
  { id: 9, shape: 'line', color: '#1C6E42', x: 0, y: -135, r: 90 },
  { id: 10, shape: 'square', color: '#141413', x: -20, y: -95, r: 18 },
];

export function SRankCelebration({ active, onComplete }: SRankCelebrationProps) {
  const prefersReduced = useReducedMotion();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!active) return;
    setVisible(true);
    const t = setTimeout(() => {
      setVisible(false);
      onComplete?.();
    }, 1800);
    return () => clearTimeout(t);
  }, [active, onComplete]);

  return (
    <AnimatePresence>
      {visible && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center overflow-hidden"
        >
          {/* Swiss Geometric Confetti */}
          {!prefersReduced &&
            SWISS_PIECES.map((p) => (
              <motion.div
                key={p.id}
                initial={{ opacity: 1, x: 0, y: 0, scale: 0.4, rotate: 0 }}
                animate={{
                  opacity: [1, 1, 0],
                  x: p.x * 1.4,
                  y: p.y * 1.3 + 40,
                  scale: 1,
                  rotate: p.r,
                }}
                transition={{ duration: 1.1, ease: [0.16, 1, 0.3, 1] }}
                className="absolute"
              >
                {p.shape === 'square' && (
                  <span
                    className="block w-3 h-3 border border-light-border-ink"
                    style={{ backgroundColor: p.color }}
                  />
                )}
                {p.shape === 'line' && (
                  <span
                    className="block w-5 h-1"
                    style={{ backgroundColor: p.color }}
                  />
                )}
                {p.shape === 'triangle' && (
                  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                    <polygon points="7,1 13,13 1,13" fill={p.color} />
                  </svg>
                )}
              </motion.div>
            ))}

          {/* Rubber-Stamp Slam */}
          <motion.div
            initial={
              prefersReduced
                ? { opacity: 0 }
                : { opacity: 0, scale: 2.2, rotate: -14 }
            }
            animate={
              prefersReduced
                ? { opacity: 1 }
                : { opacity: 1, scale: 1, rotate: -4 }
            }
            exit={{ opacity: 0, scale: 0.95 }}
            transition={
              prefersReduced
                ? { duration: 0.15 }
                : { type: 'spring', stiffness: 420, damping: 24 }
            }
            className="editorial-card px-6 py-3 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary flex flex-col items-center"
          >
            <span className="font-mono text-label-sm uppercase tracking-widest">
              LAB CERTIFIED • 90%+
            </span>
            <span className="font-headline text-headline-lg uppercase tracking-tight">
              S-RANK DAY
            </span>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
