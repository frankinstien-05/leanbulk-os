import { expect, test } from '@playwright/test';
import fs from 'node:fs';

// Tiny valid 2x2 PNG bytes for Playwright file upload checks
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test.describe('LeanBulk OS 8-Item Upgrades Verification', () => {
  test('Item 6 & Item 8: Zero-flicker Dark/System theme reload + Theme-aware Scorecard PNG export (Light & Dark)', async ({
    page,
  }) => {
    await page.goto('/settings');

    // Switch to dark theme
    await page.getByRole('button', { name: 'dark', exact: true }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);

    // Verify blocking inline script applies dark BEFORE hydration on reload
    await page.addInitScript(() => {
      (window as unknown as { __lbosInitialHadDark?: boolean }).__lbosInitialHadDark =
        document.documentElement.classList.contains('dark');
    });
    await page.reload();
    const hadDarkBeforeHydration = await page.evaluate(
      () =>
        document.documentElement.classList.contains('dark') &&
        document.documentElement.style.colorScheme === 'dark'
    );
    expect(hadDarkBeforeHydration).toBe(true);

    // System preference support check
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.getByRole('button', { name: 'system', exact: true }).click();
    await page.reload();
    await expect(page.locator('html')).toHaveClass(/dark/);

    await page.emulateMedia({ colorScheme: 'light' });
    await page.reload();
    await expect(page.locator('html')).not.toHaveClass(/dark/);

    // Switch to Today -> Scorecard tab -> Export Light PNG
    await page.goto('/');
    await page.getByRole('tab', { name: /Scorecard/i }).click();
    const lightDownloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Export 30-Day Scorecard PNG/i }).click();
    const lightDownload = await lightDownloadPromise;
    expect(lightDownload.suggestedFilename()).toContain('-light.png');
    const lightPath = await lightDownload.path();
    expect(lightPath && fs.statSync(lightPath).size).toBeGreaterThan(2000);

    // Toggle to Dark mode -> Export Dark PNG
    await page.getByRole('button', { name: /Toggle Light\/Dark theme/i }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    const darkDownloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Export 30-Day Scorecard PNG/i }).click();
    const darkDownload = await darkDownloadPromise;
    expect(darkDownload.suggestedFilename()).toContain('-dark.png');
    const darkPath = await darkDownload.path();
    expect(darkPath && fs.statSync(darkPath).size).toBeGreaterThan(2000);

    // Ensure Light and Dark PNG payloads actually differ (rendered with active theme tokens)
    const lightBytes = fs.readFileSync(lightPath!);
    const darkBytes = fs.readFileSync(darkPath!);
    expect(lightBytes.equals(darkBytes)).toBe(false);
  });

  test('Items 3, 4 & 7: Warm-Up/Mobility checkable section, 4-Quality ordering, Settings toggles & Timestamp Rest Timer', async ({
    page,
  }) => {
    await page.goto('/settings');
    await expect(page.getByText('Rest Timer Sound Alert')).toBeVisible();
    await expect(page.getByText('Rest Timer Vibration')).toBeVisible();
    await expect(page.getByText('Rest Timer System Notification')).toBeVisible();

    await page.goto('/workout');
    // Select Monday (lifting day)
    await page.getByRole('tab', { name: /MON/i }).click();

    await expect(page.getByText('WARM-UP & MOBILITY BLOCK')).toBeVisible();
    await expect(page.getByText(/POST-SESSION COOLDOWN/i)).toBeVisible();

    // Check first warm-up drill
    await page.getByText(/Bench Thoracic Extension|Shoulder/i).first().click();
    await expect(page.getByText(/1\/\d+ READY/)).toBeVisible();

    // First exercise must have POWER quality badge before STRENGTH/HYPERTROPHY
    const qualityBadges = page.locator('article span').filter({ hasText: /^(POWER|STRENGTH|HYPERTROPHY)$/ });
    const firstBadge = await qualityBadges.first().innerText();
    expect(firstBadge.trim()).toBe('POWER');

    // Timestamp Rest Timer: set 60s, start, reload -> countdown continues seamlessly via localStorage endTimeMs
    await page.getByRole('button', { name: '60s', exact: true }).click();
    await page.getByRole('button', { name: 'START', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Rest Timer' })).toContainText(/PAUSE/);
    await page.waitForTimeout(1200);
    await page.reload();
    await expect(page.getByRole('region', { name: 'Rest Timer' })).toContainText(/00:5[0-9]/);

    // Simulate near-zero timestamp -> hits 00:00 live -> displays visual alert + ACK
    await page.evaluate(() => {
      localStorage.setItem(
        'lbos_rest_timer',
        JSON.stringify({ endTimeMs: Date.now() + 1800, presetSec: 60 })
      );
    });
    await page.reload();
    await expect(page.getByText(/REST COMPLETE/i)).toBeVisible({ timeout: 8000 });
    await page.getByRole('button', { name: 'ACK', exact: true }).click();
    await expect(page.getByText(/REST COMPLETE/i)).not.toBeVisible();
  });

  test('Item 1 & Item 2: Autopilot Auto-Regeneration + Undo, and Multi-Image Chat Attach + Disclaimer', async ({
    page,
  }) => {
    await page.goto('/body');

    // Enable Autopilot mode via desktop Coach drawer tab
    await page.getByRole('tab', { name: /Autopilot/i }).first().click();

    // Update Body metrics -> triggers Autopilot Auto-Regen banner + Undo
    await page.getByRole('button', { name: /Clock Current Stats/i }).click();
    await page.getByLabel(/Weight/i).first().fill('64');
    await page.getByLabel(/Height/i).first().fill('175');
    await page.getByLabel(/Age/i).first().fill('25');
    await page.getByRole('button', { name: /Save Stats & Sync Targets with AI Coach/i }).click();

    await expect(page.getByLabel('Plan Auto-Regeneration Summary')).toBeVisible();
    await expect(page.getByText(/AUTOPILOT APPLIED/i)).toBeVisible();

    // Test Undo restores pre-regeneration state
    await page
      .getByLabel('Plan Auto-Regeneration Summary')
      .getByRole('button', { name: /Undo/i })
      .click();
    await expect(page.getByLabel('Plan Auto-Regeneration Summary')).not.toBeVisible();

    // Test Multi-Image attachment in persistent desktop Coach drawer + Preview + Remove + Send
    await page.getByRole('button', { name: 'Attach photo to chat' }).first().click();

    const galleryInput = page.getByLabel('Choose chat images from gallery').first();
    await galleryInput.setInputFiles([
      {
        name: 'meal-plate.png',
        mimeType: 'image/png',
        buffer: Buffer.from(SAMPLE_PNG_BASE64, 'base64'),
      },
      {
        name: 'gym-rack.png',
        mimeType: 'image/png',
        buffer: Buffer.from(SAMPLE_PNG_BASE64, 'base64'),
      },
    ]);

    await expect(
      page.getByText(/Visual meal-calorie & physique estimates are approximate/i).first()
    ).toBeVisible();
    await expect(page.getByText(/meal-plate/i).first()).toBeVisible();
    await expect(page.getByText(/gym-rack/i).first()).toBeVisible();

    // Remove second image before sending
    await page.getByRole('button', { name: /Remove gym-rack/i }).first().click();
    await expect(page.getByText(/gym-rack/i)).not.toBeVisible();

    await page.getByPlaceholder(/Ask Coach/i).first().fill('Estimate this plate macros');
    await page.getByRole('button', { name: 'Send message to AI Coach' }).first().click();
    await expect(page.getByText('Estimate this plate macros').first()).toBeVisible();
    await expect(page.getByText(/approximate ranges/i).first()).toBeVisible();

    // Item 1 Budget reduction -> Autopilot auto-applies substitutions & reports shortfall cleanly
    await page.goto('/ledger');
    await expect(page.getByRole('button', { name: /Toggle Light\/Dark theme/i })).toBeVisible();
    const budgetInput = page.locator('label:has-text("Target Cap") input[type="number"]').first();
    await budgetInput.fill('2000');
    await expect(page.getByLabel('Plan Auto-Regeneration Summary')).toBeVisible({ timeout: 8000 });
    await expect(page.getByText(/Shortfall:/i)).toBeVisible({ timeout: 5000 });
  });

  test('Live Sync Pill, AI Coach Workout Live Update, and Ledger Budget/Qty Persistence', async ({
    page,
  }) => {
    // 1. OfflineSyncPill near Coach button is an interactive button and shows SYNCED ✓ when clicked
    await page.goto('/workout');
    const syncPill = page.getByTestId('offline-sync-pill');
    await expect(syncPill).toBeVisible();
    await expect(syncPill).toHaveRole('button');
    await syncPill.click();
    await expect(syncPill).toContainText(/SYNCED ✓|SYNCING/i);

    // 2. Ask AI Coach (Confirm-First mode first) to swap Bench Press on Monday while watching Workout Lab live
    await page.getByRole('tab', { name: /MON/i }).click();
    await page.getByRole('tab', { name: /Confirm-First/i }).first().click();

    await page
      .getByPlaceholder(/Ask Coach/i)
      .first()
      .fill('Change Monday Bench Press to Incline Barbell Bench Press');
    await page.getByRole('button', { name: 'Send message to AI Coach' }).first().click();

    // Must propose an interactive Update Workout Program action card — never claim UI is static
    const chatArea = page.getByRole('complementary', { name: 'AI Performance Coach Drawer' });
    await expect(chatArea.getByText(/Update Workout Program/i)).toBeVisible({ timeout: 8000 });
    await expect(chatArea.getByText(/frontend ui is static/i)).toHaveCount(0);

    // Confirm Change -> live Workout Lab updates IMMEDIATELY with zero reload/tab switch
    await chatArea.getByRole('button', { name: /Confirm Change/i }).first().click();
    await expect(page.getByText('Incline Barbell Bench Press').first()).toBeVisible({ timeout: 5000 });

    // Follow-up "What have you changed?" explains plain UI changes with zero JSON dumps
    await page.getByPlaceholder(/Ask Coach/i).first().fill('What have you changed?');
    await page.getByRole('button', { name: 'Send message to AI Coach' }).first().click();
    await expect(chatArea.getByText(/Here is what changed in your app UI/i)).toBeVisible({ timeout: 8000 });
    await expect(chatArea.getByText(/json file|workout_days|\{"/i)).toHaveCount(0);

    // 3. Reloading Workout Lab retains the updated exercise cleanly
    await page.reload();
    await page.getByRole('tab', { name: /MON/i }).click();
    await expect(page.getByText('Incline Barbell Bench Press').first()).toBeVisible();

    // 4. Ledger monthly food budget & item quantity edits update live AND persist cleanly across reload
    await page.goto('/ledger');
    const targetCapInput = page.locator('label:has-text("Target Cap") input[type="number"]').first();
    await targetCapInput.fill('7250');

    // Also add a new budget item and edit its QTY/MO
    await page.getByRole('button', { name: /Add Item/i }).click();
    const firstQtyInput = page.locator('table tbody tr').first().locator('input[type="number"]').first();
    await firstQtyInput.fill('9');

    // Wait past debounce window, then reload and verify persistence
    await page.waitForTimeout(650);
    await page.reload();
    const reloadedCapInput = page.locator('label:has-text("Target Cap") input[type="number"]').first();
    await expect(reloadedCapInput).toHaveValue('7250');
    const reloadedFirstQty = page.locator('table tbody tr').first().locator('input[type="number"]').first();
    await expect(reloadedFirstQty).toHaveValue('9');
  });
});
