/**
 * Guests on the Google create form (src/side_panel/components/modals/guest-field.js):
 * suggestions from loaded events, chips, invalid addresses, and the
 * "email invitations" choice, down to the createEvent request.
 */
const { test, expect, googleRequests } = require('./fixtures');

/** Open the create dialog on Google and give the guests box. */
async function openGuests(page) {
    await page.locator('#addLocalEventButton').click();
    const dialog = page.locator('#localEventDialog');
    await expect(dialog).toBeVisible();
    await expect(page.locator('#eventTitle')).toBeFocused();
    await dialog.getByRole('button', { name: 'Google', exact: true }).click();
    const input = page.locator('#googleEventGuests');
    await expect(input).toBeVisible();
    return input;
}

const chips = (page) => page.locator('.guest-chips .guest-chip');
const suggestions = (page) => page.locator('.guest-suggest .guest-option');

test.describe('guest field', () => {
    test('suggests people from loaded events and adds the one picked with the keys', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        const input = await openGuests(page);

        await input.fill('ki');
        await expect(page.locator('.guest-suggest')).toBeVisible();
        await expect(input).toHaveAttribute('aria-expanded', 'true');
        await expect(suggestions(page)).toHaveCount(1);
        await expect(suggestions(page).first()).toContainText('kim@example.com');

        await page.keyboard.press('ArrowDown');
        await expect(suggestions(page).first()).toHaveAttribute('aria-selected', 'true');
        await page.keyboard.press('Enter');

        await expect(chips(page)).toHaveCount(1);
        await expect(chips(page).first()).toContainText('Kim');
        await expect(input).toHaveValue('');
        await expect(page.locator('#localEventDialog')).toBeVisible();
    });

    test('Escape closes the suggestions, not the dialog', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        const input = await openGuests(page);

        await input.fill('le');
        await expect(page.locator('.guest-suggest')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('.guest-suggest')).toBeHidden();
        await expect(page.locator('#localEventDialog')).toBeVisible();
    });

    test('adds typed addresses on Enter and separators, and splits a pasted list', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        const input = await openGuests(page);

        await input.fill('ana@example.com');
        await page.keyboard.press('Enter');
        await input.pressSequentially('bo@example.com,');
        await expect(chips(page)).toHaveText([/ana@example\.com/, /bo@example\.com/]);

        // A pasted list becomes one chip each
        await input.evaluate((el) => {
            const data = new DataTransfer();
            data.setData('text/plain', 'cy@example.com; dee@example.com');
            el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
        });
        await expect(chips(page)).toHaveCount(4);

        // Backspace in the empty box takes the last one off
        await page.keyboard.press('Backspace');
        await expect(chips(page)).toHaveCount(3);
        await expect(chips(page).last()).toContainText('cy@example.com');
    });

    test('keeps an invalid address as a red chip and will not save until it is fixed', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        const input = await openGuests(page);
        await page.locator('#eventTitle').fill('Planning');

        await input.fill('not-an-address');
        await page.keyboard.press('Enter');
        const bad = chips(page).filter({ hasText: 'not-an-address' });
        await expect(bad).toHaveClass(/is-invalid/);
        await expect(page.locator('#googleEventGuestError')).toBeVisible();

        await page.locator('#saveEventButton').click();
        await expect(page.locator('#localEventDialog')).toBeVisible();
        expect(await googleRequests(page, 'createEvent')).toEqual([]);

        await bad.locator('.guest-chip-remove').click();
        await expect(page.locator('#googleEventGuestError')).toBeHidden();
        await page.locator('#saveEventButton').click();
        await expect(page.locator('#localEventDialog')).toBeHidden();
        expect(await googleRequests(page, 'createEvent')).toHaveLength(1);
    });

    test('sends the guests, and whether to email them, with the new event', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        const input = await openGuests(page);
        await page.locator('#eventTitle').fill('Planning');

        const notify = page.locator('#googleEventNotifyGuests');
        await expect(notify).toBeHidden();
        await input.fill('ana@example.com');
        await page.keyboard.press('Enter');
        await expect(notify).toBeVisible();
        await expect(notify).toBeChecked();
        await notify.uncheck();

        await page.locator('#saveEventButton').click();
        await expect(page.locator('#localEventDialog')).toBeHidden();

        const [request] = await googleRequests(page, 'createEvent');
        expect(request.calendarId).toBe('me@example.com');
        expect(request.event.summary).toBe('Planning');
        expect(request.event.attendees).toEqual([expect.objectContaining({ email: 'ana@example.com' })]);
        expect(request.sendUpdates).toBe('none');

        // The new event is on the timeline
        await expect(page.locator('.google-event', { hasText: 'Planning' })).toBeVisible();
    });
});
