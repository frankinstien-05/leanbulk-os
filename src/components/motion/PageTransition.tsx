'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { motion, useReducedMotion } from 'framer-motion';
import { SWISS_ROUTE_ORDER, SWISS_SPRING_SLIDE } from '@/lib/motion-tokens';

function getRouteIndex(pathname: string): number {
  if (pathname in SWISS_ROUTE_ORDER) return SWISS_ROUTE_ORDER[pathname];
  const matched = Object.keys(SWISS_ROUTE_ORDER)
    .filter((k) => k !== '/' && pathname.startsWith(k))
    .sort((a, b) => b.length - a.length)[0];
  return matched ? SWISS_ROUTE_ORDER[matched] : 0;
}

// Tracked across page unmounts because AppShell mounts per-route under (dashboard).
let lastVisitedPathname: string | null = null;

/**
 * Directional page transition wrapper inside AppShell's main column:
 * - Going forward in nav order enters from the right (+24px -> 0).
 * - Going backward in nav order enters from the left (-24px -> 0).
 * - Immediately interruptible and collapses to zero offset when reduced motion is enabled.
 */
export function PageTransition({ children }: { children: ReactNode }) {
  const pathname = usePathname() || '/';
  const prefersReduced = useReducedMotion();

  const initialDirRef = useRef<-1 | 0 | 1 | null>(null);
  if (initialDirRef.current === null) {
    if (lastVisitedPathname && lastVisitedPathname !== pathname) {
      const prevIdx = getRouteIndex(lastVisitedPathname);
      const nextIdx = getRouteIndex(pathname);
      initialDirRef.current = nextIdx > prevIdx ? 1 : nextIdx < prevIdx ? -1 : 0;
    } else {
      initialDirRef.current = 0;
    }
  }

  useEffect(() => {
    lastVisitedPathname = pathname;
  }, [pathname]);

  const dir = initialDirRef.current ?? 0;
  const offsetX = prefersReduced || dir === 0 ? 0 : dir * 24;

  return (
    <motion.div
      key={pathname}
      data-testid="page-transition"
      data-transition-dir={dir > 0 ? 'forward' : dir < 0 ? 'back' : 'none'}
      initial={prefersReduced || dir === 0 ? false : { opacity: 0.72, x: offsetX }}
      animate={{ opacity: 1, x: 0 }}
      transition={prefersReduced ? { duration: 0 } : SWISS_SPRING_SLIDE}
      className="min-w-0"
    >
      {children}
    </motion.div>
  );
}
