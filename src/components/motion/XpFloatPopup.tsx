'use client';

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';

interface XpFloatItem {
  id: string;
  xp: number;
}

export function XpFloatPopup({ items }: { items: XpFloatItem[] }) {
  const prefersReduced = useReducedMotion();

  return (
    <div className="pointer-events-none absolute right-3 -top-2 z-20 flex flex-col items-end">
      <AnimatePresence>
        {items.map((item) => (
          <motion.span
            key={item.id}
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.9 }}
            animate={prefersReduced ? { opacity: 1 } : { opacity: 1, y: -24, scale: 1.05 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReduced ? 0.1 : 0.65, ease: [0.16, 1, 0.3, 1] }}
            className="editorial-border px-2 py-0.5 rounded-sm bg-light-success text-light-on-success dark:bg-dark-success dark:text-dark-on-success font-mono text-label-sm tabular-nums"
          >
            +{item.xp} XP
          </motion.span>
        ))}
      </AnimatePresence>
    </div>
  );
}
