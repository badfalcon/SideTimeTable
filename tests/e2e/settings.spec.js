/**
 * The settings page (src/options/) on the test page /options/, signed in to
 * the stand-in Google account: the sections, a setting being saved, the
 * Google connection reset, calendar groups, and its layout in both
 * languages, wide and narrow, light and dark.
 */
const { test, expect, googleRequests, syncStorage } = require('./fixtures');
const { expectNoLayoutProblems } = require('./layout-check');

const tab = (page, name) => page.locator(`#tab-${name}-btn`);
const panel = (page, name) => page.locator(`#tab-${name}`);

test.describe('settings page', () => {
    test('switches sections with a click and with the arrow keys', async ({ openSettings }) => {
        const page = await openSettings();

        await expect(tab(page, 'google')).toHaveAttribute('aria-selected', 'true');
        await expect(panel(page, 'google')).toBeVisible();
        await expect(panel(page, 'display')).toBeHidden();

        await tab(page, 'display').click();
        await expect(tab(page, 'display')).toHaveAttribute('aria-selected', 'true');
        await expect(panel(page, 'display')).toBeVisible();
        await expect(panel(page, 'google')).toBeHidden();

        await page.keyboard.press('ArrowDown');
        await expect(tab(page, 'general')).toBeFocused();
        await expect(tab(page, 'general')).toHaveAttribute('aria-selected', 'true');
        await page.keyboard.press('Home');
        await expect(tab(page, 'google')).toHaveAttribute('aria-selected', 'true');
        // Only the chosen tab is in the Tab order
        await expect(tab(page, 'display')).toHaveAttribute('tabindex', '-1');
    });

    test('saves a switch as soon as it is flipped', async ({ openSettings }) => {
        const page = await openSettings();
        const row = page.locator('.setting-row', { hasText: 'Join button on events with a video call' });
        const toggle = row.getByRole('switch').or(row.locator('input[type="checkbox"]')).first();

        await expect(toggle).toBeChecked();
        await toggle.click({ force: true });
        await expect(toggle).not.toBeChecked();
        await expect.poll(async () => (await syncStorage(page, 'showJoinButton')).showJoinButton).toBe(false);
    });

    test('Reset Google connection asks first, then signs out', async ({ openSettings }) => {
        const page = await openSettings();
        const resetRow = page.locator('.setting-row', { hasText: 'Reset Google connection' });

        // Cancelled: nothing happens
        page.once('dialog', (dialog) => dialog.dismiss());
        await resetRow.getByRole('button', { name: 'Reset' }).click();
        expect(await googleRequests(page, 'resetGoogleAuth')).toEqual([]);
        await expect(page.getByText('Calendars to show')).toBeVisible();

        // Confirmed: reset, signed out, the calendar list goes away
        page.once('dialog', (dialog) => dialog.accept());
        await resetRow.getByRole('button', { name: 'Reset' }).click();
        await expect(page.getByText('The Google connection was reset.')).toBeVisible();
        expect(await googleRequests(page, 'resetGoogleAuth')).toHaveLength(1);
        await expect.poll(async () => (await syncStorage(page, 'googleIntegrated')).googleIntegrated).toBe(false);
        await expect(page.getByText('Calendars to show')).toBeHidden();
    });

    test('says so when the reset fails, and lets you try again', async ({ openSettings }) => {
        const page = await openSettings({ fail: { resetGoogleAuth: 'Network error' } });
        const reset = page.locator('.setting-row', { hasText: 'Reset Google connection' }).getByRole('button', { name: 'Reset' });

        page.once('dialog', (dialog) => dialog.accept());
        await reset.click();
        await expect(page.getByText('Could not reset the Google connection.')).toBeVisible();
        await expect(page.getByText('Network error')).toBeVisible();
        await expect(reset).toBeEnabled();
    });

    test('makes a calendar group', async ({ openSettings }) => {
        const page = await openSettings();

        await page.getByRole('button', { name: 'Add group' }).click();
        const dialog = page.locator('.create-group-modal');
        await expect(dialog).toBeVisible();
        await page.locator('#create-group-name-input').fill('Work');
        await dialog.locator('.create-group-modal-cal-item', { hasText: 'Team' }).locator('input').check();
        await dialog.locator('.settings-btn.is-primary').click();

        await expect(dialog).toHaveCount(0);
        await expect(page.locator('.calendar-group-header, .calendar-group', { hasText: 'Work' }).first()).toBeVisible();
        const { calendarGroups } = await syncStorage(page, 'calendarGroups');
        expect(calendarGroups).toEqual([expect.objectContaining({ name: 'Work', calendarIds: ['team@example.com'] })]);
    });
});

for (const lang of ['ja', 'en']) {
    for (const width of [1000, 360]) {
        for (const theme of ['light', 'dark']) {
            test(`layout: ${lang}, ${width}px, ${theme}, every section`, async ({ openSettings, page }) => {
                await page.setViewportSize({ width, height: 800 });
                await openSettings({ lang, theme });
                for (const name of ['google', 'display', 'general', 'developer']) {
                    await tab(page, name).click();
                    await expect(panel(page, name)).toBeVisible();
                    await expectNoLayoutProblems(page, '.settings-page');
                }
            });
        }
    }
}
