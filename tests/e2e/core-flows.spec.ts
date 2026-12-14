import { expect, test } from '@playwright/test';

test.describe('LeanBulk OS End-to-End Core Flows', () => {
  test('Today check-in 8/8 unlocks S-Rank and persists across reload', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('DAILY HABITS')).toBeVisible();

    const slugs = [
      'workout',
      'surplus',
      'protein',
      'eggs_milk',
      'pre_gym_snack',
      'mobility',
      'hydration',
      'sleep',
    ];
    for (const slug of slugs) {
      await page.getByTestId(`habit-row-${slug}`).locator('button').first().click();
    }

    await expect(page.getByTestId('day-rank-badge')).toHaveText(/S-Rank/i);
    await expect(page.getByTestId('today-xp-display')).toHaveText('115/115');

    await page.reload();
    await expect(page.getByTestId('day-rank-badge')).toHaveText(/S-Rank/i);
    await expect(page.getByTestId('today-xp-display')).toHaveText('115/115');
  });

  test('Extra Food text logger estimates and rolls calories into /fuel totals', async ({ page }) => {
    await page.goto('/fuel');
    await expect(page.getByRole('heading', { name: 'QUICK-ADD EXTRA FOOD' })).toBeVisible();

    const input = page.getByLabel('Extra food text and quantity');
    await input.fill('2 masala dosa + 1 filter coffee');
    await page.getByRole('button', { name: 'ESTIMATE' }).click();

    await expect(page.getByText(/DETECTED ITEMS/i)).toBeVisible();
    await page.getByRole('button', { name: /Confirm & Add to Today/i }).click();

    await expect(page.getByText(/Masala Dosa/i).first()).toBeVisible();
  });

  test('AI Coach budget shortfall Confirm-First card applies swap and Undo restores', async ({
    page,
  }) => {
    await page.goto('/ledger');
    await expect(page.getByRole('heading', { name: 'MONTHLY BUDGET' })).toBeVisible();
    await expect(page.getByText('₹4,596.50 spent')).toBeVisible();

    await page.getByRole('button', { name: /Ask AI Coach to Optimize Budget/i }).click();
    await expect(page.getByRole('button', { name: /Confirm Change/i })).toBeVisible({
      timeout: 10000,
    });
    await page.getByRole('button', { name: /Confirm Change/i }).click();

    await expect(page.getByRole('button', { name: /Undo/i }).first()).toBeVisible();
    await page.getByRole('button', { name: /Undo/i }).first().click();

    await expect(page.getByText('₹4,596.50 spent')).toBeVisible();
  });

  test('Workout Lab, Body Biometrics, Settings unit switch, and PWA assets work cleanly', async ({
    page,
    request,
  }) => {
    const manifestRes = await request.get('/manifest.webmanifest');
    expect(manifestRes.status()).toBe(200);
    const swRes = await request.get('/sw.js');
    expect(swRes.status()).toBe(200);

    await page.goto('/workout');
    await expect(page.getByRole('heading', { name: 'WORKOUT LAB' })).toBeVisible();
    await page.getByRole('tab', { name: /MON/i }).click();
    await expect(page.getByText(/\+2.5 kg step/i).first()).toBeVisible();

    await page.goto('/settings');
    await page.getByRole('button', { name: 'lb', exact: true }).click();
    await page.goto('/body');
    await expect(page.getByRole('heading', { name: 'ATHLETE BIOMETRICS' })).toBeVisible();
    await expect(page.getByText(/lb/i).first()).toBeVisible();

    await page.goto('/nonexistent-route-check');
    await expect(page.getByRole('heading', { name: 'PAGE NOT FOUND' })).toBeVisible();
  });
});
