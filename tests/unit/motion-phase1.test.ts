import { describe, expect, it } from 'vitest';
import {
  SWISS_DURATION_MONEY,
  SWISS_MAGNETIC_MAX_PX,
  SWISS_PRESS_SCALE,
  SWISS_SPRING_MAGNETIC,
  SWISS_SPRING_PRESS,
  SWISS_SPRING_TAB,
} from '@/lib/motion-tokens';

describe('Phase 1 Swiss motion tokens', () => {
  it('defines restrained, quick, shared spring and duration values', () => {
    expect(SWISS_PRESS_SCALE).toBeGreaterThanOrEqual(0.95);
    expect(SWISS_PRESS_SCALE).toBeLessThan(1);
    expect(SWISS_MAGNETIC_MAX_PX).toBeGreaterThan(0);
    expect(SWISS_MAGNETIC_MAX_PX).toBeLessThanOrEqual(6);
    expect(SWISS_DURATION_MONEY).toBeGreaterThan(0.15);
    expect(SWISS_DURATION_MONEY).toBeLessThanOrEqual(0.5);
    expect(SWISS_SPRING_PRESS.stiffness).toBeGreaterThanOrEqual(400);
    expect(SWISS_SPRING_TAB.stiffness).toBeGreaterThanOrEqual(400);
    expect(SWISS_SPRING_MAGNETIC.stiffness).toBeGreaterThanOrEqual(200);
  });
});
