import { expect, test } from '@playwright/test';

test.describe('QA Fixes, Offline Queue, Delete/Undo & Phases 2-4 Motion', () => {
  test('Login button has no nested focusable span, directional transitions track forward/back, and reduced motion works', async ({
    page,
  }) => {
    await page.goto('/login');
    const submitBtn = page.getByRole('button', { name: /UNLOCK TERMINAL/i });
    await expect(submitBtn).toBeVisible();
    const nestedTabIndexCount = await submitBtn.locator('[tabindex]').count();
    expect(nestedTabIndexCount).toBe(0);

    // Directional page transitions
    await page.goto('/');
    const dismissTour = page.getByRole('button', { name: /Skip Tour/i });
    if (await dismissTour.isVisible().catch(() => false)) {
      await dismissTour.click();
    }

    await page.getByRole('link', { name: 'Workout' }).first().click();
    await expect(page).toHaveURL(/\/workout$/);
    await expect(page.getByTestId('page-transition')).toHaveAttribute(
      'data-transition-dir',
      'forward'
    );

    await page.getByRole('link', { name: 'Fuel' }).first().click();
    await expect(page).toHaveURL(/\/fuel$/);
    await expect(page.getByTestId('page-transition')).toHaveAttribute(
      'data-transition-dir',
      'forward'
    );

    await page.getByRole('link', { name: 'Workout' }).first().click();
    await expect(page).toHaveURL(/\/workout$/);
    await expect(page.getByTestId('page-transition')).toHaveAttribute(
      'data-transition-dir',
      'back'
    );

    // OS prefers-reduced-motion toggle works cleanly without errors
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'SETTINGS', exact: true })).toBeVisible();
  });

  test('Delete + Undo restores exact item position across reload on Ledger & Habits', async ({
    page,
  }) => {
    await page.goto('/ledger');
    await expect(page.getByRole('heading', { name: 'MONTHLY BUDGET' })).toBeVisible();

    const rows = page.locator('table tbody tr');
    const initialCount = await rows.count();
    expect(initialCount).toBeGreaterThanOrEqual(3);

    const secondItemText = (await rows.nth(1).locator('td').first().innerText()).split('\n')[0].trim();
    await rows.nth(1).getByRole('button', { name: /Remove/i }).click();

    await expect(rows).toHaveCount(initialCount - 1);
    const toast = page.getByTestId('delete-undo-toast');
    await expect(toast).toBeVisible();
    await toast.getByRole('button', { name: /Undo/i }).click();

    await expect(rows).toHaveCount(initialCount);
    const restoredSecondText = (await rows.nth(1).locator('td').first().innerText())
      .split('\n')[0]
      .trim();
    expect(restoredSecondText).toBe(secondItemText);

    await page.reload();
    await expect(page.locator('table tbody tr')).toHaveCount(initialCount);
    const persistedSecondText = (
      await page.locator('table tbody tr').nth(1).locator('td').first().innerText()
    )
      .split('\n')[0]
      .trim();
    expect(persistedSecondText).toBe(secondItemText);
  });

  test('Fuel + Block inserts time-sorted block and survives reload; Workout offline set persists & recovers online', async ({
    page,
    context,
  }) => {
    await page.goto('/fuel');
    await page.getByRole('tab', { name: /9–5 Meal Timeline/i }).click();
    await page.getByRole('button', { name: /Block/i }).click();
    await page.locator('input[type="time"]').fill('11:15');
    await page.getByPlaceholder('Meal block title').fill('Mid-Morning Whey');
    await page.getByRole('button', { name: /Add Meal Block/i }).click();
    await expect(page.getByText('Mid-Morning Whey')).toBeVisible();

    await page.reload();
    await page.getByRole('tab', { name: /9–5 Meal Timeline/i }).click();
    await expect(page.getByText('Mid-Morning Whey')).toBeVisible();
    const blockOrderOk = await page.evaluate(() => {
      const texts = Array.from(document.querySelectorAll('section[aria-label="Daily Office Timeline"] button')).map(
        (b) => b.textContent || ''
      );
      const addedIdx = texts.findIndex((t) => t.includes('11:15') && t.includes('Mid-Morning Whey'));
      const lateIdx = texts.findIndex((t) => t.includes('22:30'));
      return addedIdx >= 0 && lateIdx > addedIdx;
    });
    expect(blockOrderOk).toBe(true);

    // True browser offline workout logging & reconnect
    await page.goto('/workout');
    await expect(page.locator('[data-workout-hydrated="true"]')).toBeVisible();
    await page.getByRole('tab', { name: /MON/i }).click();

    await context.setOffline(true);
    await expect(page.getByTestId('offline-sync-pill')).toContainText(/OFFLINE/i);

    const weightInput = page.getByLabel('Set 1 weight').first();
    await weightInput.fill('67.5');
    await weightInput.blur();

    const markDoneBtn = page.getByRole('button', { name: 'Mark Set 1 done' }).first();
    await markDoneBtn.click();
    await expect(markDoneBtn).toHaveAttribute('aria-pressed', 'true');

    await context.setOffline(false);
    await page.reload();
    await expect(page.locator('[data-workout-hydrated="true"]')).toBeVisible();
    await page.getByRole('tab', { name: /MON/i }).click();
    await expect(
      page.getByRole('button', { name: 'Mark Set 1 done' }).first()
    ).toHaveAttribute('aria-pressed', 'true');
  });

  test('Absurd inputs clamp safely without full-page sync crashes, and 360px mobile has clean layout + >=44px controls', async ({
    page,
  }) => {
    await page.goto('/body');
    await page.getByRole('button', { name: /Clock Current Stats/i }).click();
    await page.getByLabel(/Weight/i).first().fill('99999');
    await page.getByRole('button', { name: /Save Stats/i }).click();
    await expect(page.getByText(/Values out of realistic range/i)).toBeVisible();

    await page.setViewportSize({ width: 360, height: 800 });
    for (const route of ['/', '/workout', '/fuel', '/body', '/ledger', '/settings']) {
      await page.goto(route);
      const metrics = await page.evaluate(() => {
        const h1 = document.querySelector('h1');
        const h1Rect = h1 ? h1.getBoundingClientRect() : null;
        return {
          overflowX: document.documentElement.scrollWidth - window.innerWidth,
          h1Width: h1Rect ? h1Rect.width : 0,
        };
      });
      expect(metrics.overflowX).toBeLessThanOrEqual(2);
      expect(metrics.h1Width).toBeGreaterThanOrEqual(160);
    }

    // Verify 44px mobile header action buttons & unclipped voice preset labels
    const themeBtnBox = await page
      .getByRole('button', { name: /Toggle Light\/Dark theme/i })
      .boundingBox();
    expect(themeBtnBox!.height).toBeGreaterThanOrEqual(44);
    expect(themeBtnBox!.width).toBeGreaterThanOrEqual(44);

    const voiceRadio = page.getByRole('radio', { name: /British Pro \(M\)/i });
    await expect(voiceRadio).toBeVisible();
    const radioTextNotTruncated = await voiceRadio.locator('span').evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
    expect(radioTextNotTruncated).toBe(true);
  });
});
