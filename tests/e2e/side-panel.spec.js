/**
 * The side panel opens on the demo day, in each language, and its main
 * controls work: event details open and close, the day changes.
 */
const { test, expect } = require('./fixtures');

test.describe('side panel', () => {
    test('shows the day in Japanese, with the demo events', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'ja' });

        await expect(page.locator('#currentDateLabel')).toHaveText('10月14日(水)');
        await expect(page.locator('.google-event', { hasText: 'チーム定例MTG' })).toBeVisible();
        await expect(page.locator('#addLocalEventButton')).toHaveAttribute('aria-keyshortcuts', 'N');
    });

    test('shows the day in English, with the 12-hour clock', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'en' });

        await expect(page.locator('#currentDateLabel')).toHaveText('Wed, Oct 14');
        await expect(page.locator('.google-event', { hasText: 'Weekly Team Meeting' }))
            .toContainText('9:00–10:00 AM');
    });

    test('opens a meeting\'s details and closes them with Escape', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'en' });
        const dialog = page.locator('#googleEventDialog');

        await page.locator('.google-event', { hasText: 'Weekly Team Meeting' }).click();
        await expect(dialog).toBeVisible();
        await expect(dialog).toContainText('Weekly Team Meeting');
        await expect(dialog).toContainText('Wed, Oct 14, 9:00–10:00 AM');

        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
    });

    test('moves to the next day and back with the arrow and T keys', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'en' });
        const label = page.locator('#currentDateLabel');

        await page.keyboard.press('ArrowRight');
        await expect(label).toHaveText('Thu, Oct 15');

        await page.keyboard.press('t');
        await expect(label).toHaveText('Wed, Oct 14');
    });
});
