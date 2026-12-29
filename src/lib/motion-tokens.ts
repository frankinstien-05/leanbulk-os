export const SWISS_SPRING_PRESS = {
  type: 'spring' as const,
  stiffness: 540,
  damping: 32,
  mass: 0.7,
};

export const SWISS_SPRING_TAB = {
  type: 'spring' as const,
  stiffness: 460,
  damping: 34,
  mass: 0.8,
};

export const SWISS_SPRING_MAGNETIC = {
  stiffness: 320,
  damping: 24,
  mass: 0.5,
};

export const SWISS_SPRING_LAYOUT = {
  type: 'spring' as const,
  stiffness: 420,
  damping: 34,
  mass: 0.85,
};

export const SWISS_SPRING_SLIDE = {
  type: 'spring' as const,
  stiffness: 380,
  damping: 36,
  mass: 0.85,
};

export const SWISS_PRESS_SCALE = 0.965;
export const SWISS_MAGNETIC_MAX_PX = 4;
export const SWISS_DURATION_MONEY = 0.38;
export const SWISS_DURATION_FAST = 0.14;
export const SWISS_EASE_OUT = [0.16, 1, 0.3, 1] as const;

export const SWISS_ROUTE_ORDER: Record<string, number> = {
  '/': 0,
  '/workout': 1,
  '/fuel': 2,
  '/body': 3,
  '/ledger': 4,
  '/settings': 5,
};
