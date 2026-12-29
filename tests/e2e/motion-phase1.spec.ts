import { expect, test } from '@playwright/test';

test.describe('Phase 1 Motion Basics Verification', () => {
  test('Tabs slide highlight cleanly, money updates to exact formatted currency, and desktop primary button leans without moving click hitbox', async ({
    page,
  }) => {
    // 1. Sliding tabs on Today (Daily Protocol -> 30-Day Scorecard -> Daily Protocol)
    await page.goto('/');
    const dismissTour = page.getByRole('button', { name: /Skip Tour/i });
    if (await dismissTour.isVisible().catch(() => false)) {
      await dismissTour.click();
    }

    const protocolTab = page.getByRole('tab', { name: /Daily Protocol/i });
    const scorecardTab = page.getByRole('tab', { name: /30-Day Scorecard/i });
    await expect(protocolTab).toHaveAttribute('aria-selected', 'true');
    await scorecardTab.click();
    await expect(scorecardTab).toHaveAttribute('aria-selected', 'true');
    await protocolTab.click();
    await expect(protocolTab).toHaveAttribute('aria-selected', 'true');

    // 2. Money count-up/down in /ledger settles on exact formatted value
    await page.goto('/ledger');
    const firstRow = page.locator('table tbody tr').first();
    const firstQtyInput = firstRow.locator('input[type="number"]').first();
    const priceInput = firstRow.locator('input[type="number"]').nth(1);
    const unitPrice = Number(await priceInput.inputValue());
    await firstQtyInput.fill('9');
    const expectedSubtotal = new Intl.NumberFormat('en-IN', {
      minimumFractionDigits: (9 * unitPrice) % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(9 * unitPrice);
    await expect(firstRow.locator('td').nth(3)).toContainText(`₹${expectedSubtotal}`, {
      timeout: 3000,
    });

    // 3. Desktop magnetic primary button leans visual surface toward cursor while <button> hitbox stays anchored
    await page.goto('/body');
    await page.getByRole('complementary', { name: 'AI Performance Coach Drawer' }).waitFor();
    const recordBtn = page.getByRole('button', { name: /Record Week/i });
    await recordBtn.scrollIntoViewIfNeeded();
    await expect(recordBtn).toBeVisible();
    await page.waitForTimeout(150);
    const beforeBox = await recordBtn.boundingBox();
    expect(beforeBox).not.toBeNull();

    // Hover near right-bottom edge of button
    await page.mouse.move(
      beforeBox!.x + beforeBox!.width - 6,
      beforeBox!.y + beforeBox!.height - 4
    );
    await page.waitForTimeout(250);

    const afterHoverBox = await recordBtn.boundingBox();
    expect(Math.abs(afterHoverBox!.x - beforeBox!.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterHoverBox!.y - beforeBox!.y)).toBeLessThanOrEqual(1);

    const hoverDisplacement = await recordBtn.locator('span').first().evaluate((el) => {
      const t = window.getComputedStyle(el).transform;
      if (!t || t === 'none') return 0;
      const m = new DOMMatrixReadOnly(t);
      return Math.max(Math.abs(m.m41), Math.abs(m.m42));
    });
    expect(hoverDisplacement).toBeGreaterThan(1.2);

    // Reset smoothly back near (0, 0) on leave
    await page.mouse.move(0, 0);
    await expect
      .poll(async () => {
        return recordBtn.locator('span').first().evaluate((el) => {
          const t = window.getComputedStyle(el).transform;
          if (!t || t === 'none') return 0;
          const m = new DOMMatrixReadOnly(t);
          return Math.max(Math.abs(m.m41), Math.abs(m.m42));
        });
      })
      .toBeLessThan(0.25);
  });
});
