/**
 * The time field (src/lib/ui/time-field.js) in the create dialog: the list of
 * times, the keys, typed times, and one `change` per real change.
 */
const { test, expect, countChanges, fieldValue, shownText } = require('./fixtures');

/** Open the create dialog and give its start time field. */
async function openStartTime(page) {
    await page.locator('#addLocalEventButton').click();
    await expect(page.locator('#localEventDialog')).toBeVisible();
    // The dialog puts the focus in the title just after it opens
    await expect(page.locator('#eventTitle')).toBeFocused();
    const field = page.locator('#eventStartTime');
    await field.fill('10:00');
    await field.press('Tab');
    return field;
}

const openList = (page) => page.locator('.time-field-list:popover-open');
const activeOption = (page) => page.locator('.time-field-list:popover-open .time-field-option.is-active');

test.describe('time field', () => {
    test('opens the list on the field\'s time; Escape closes the list, then the dialog', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'ja' });
        const field = await openStartTime(page);

        await field.click();
        await expect(openList(page)).toBeVisible();
        await expect(field).toHaveAttribute('aria-expanded', 'true');
        await expect(activeOption(page)).toHaveText('10:00');
        await expect(activeOption(page)).toBeInViewport();

        await page.keyboard.press('Escape');
        await expect(openList(page)).toHaveCount(0);
        await expect(field).toHaveAttribute('aria-expanded', 'false');
        await expect(page.locator('#localEventDialog')).toBeVisible();

        await page.keyboard.press('Escape');
        await expect(page.locator('#localEventDialog')).toBeHidden();
    });

    test('picks with the arrow keys, PageDown and Enter', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'ja' });
        const field = await openStartTime(page);

        await field.focus();
        await page.keyboard.press('ArrowDown');
        await expect(openList(page)).toBeVisible();
        await page.keyboard.press('ArrowDown');
        await expect(activeOption(page)).toHaveText('10:15');
        await page.keyboard.press('PageDown');
        await expect(activeOption(page)).toHaveText('11:15');
        await page.keyboard.press('ArrowUp');
        await expect(activeOption(page)).toHaveText('11:00');

        await page.keyboard.press('Enter');
        await expect(openList(page)).toHaveCount(0);
        expect(await fieldValue(field)).toBe('11:00');
    });

    test('picks a time with a click', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'en' });
        const field = await openStartTime(page);

        await field.click();
        await openList(page).getByRole('option', { name: '10:30 AM' }).click();
        await expect(openList(page)).toHaveCount(0);
        expect(await fieldValue(field)).toBe('10:30');
        expect(await shownText(field)).toBe('10:30 AM');
        await expect(field).toBeFocused();
    });

    test('reads typed times in the panel\'s language and clock', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'en' });
        const field = await openStartTime(page);

        await field.fill('930pm');
        await field.press('Tab');
        expect(await fieldValue(field)).toBe('21:30');
        expect(await shownText(field)).toBe('9:30 PM');
    });

    test('reads Japanese times', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'ja' });
        const field = await openStartTime(page);

        await field.fill('午後3時半');
        await field.press('Enter');
        expect(await fieldValue(field)).toBe('15:30');
        expect(await shownText(field)).toBe('15:30');
    });

    test('goes back to its time when the text is not a time', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'ja' });
        const field = await openStartTime(page);

        await field.fill('あとで');
        await field.press('Tab');
        expect(await fieldValue(field)).toBe('10:00');
        expect(await shownText(field)).toBe('10:00');
    });

    test('sends one change per real change', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'ja' });
        const field = await openStartTime(page);
        const changes = await countChanges(field);

        await field.click();
        await openList(page).getByRole('option', { name: '11:00', exact: true }).click();
        expect(await changes()).toBe(1);

        // The same time again, typed another way: no change
        await field.fill('1100');
        await field.press('Tab');
        expect(await changes()).toBe(1);

        await field.fill('11:30');
        await field.press('Tab');
        expect(await changes()).toBe(2);
    });

    test('closes the list on Tab and when the dialog scrolls', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'ja' });
        const field = await openStartTime(page);

        await field.click();
        await expect(openList(page)).toBeVisible();
        await page.keyboard.press('Tab');
        await expect(openList(page)).toHaveCount(0);

        await field.click();
        await expect(openList(page)).toBeVisible();
        await page.locator('#localEventDialog').evaluate((dialog) => {
            dialog.dispatchEvent(new Event('scroll'));
        });
        await expect(openList(page)).toHaveCount(0);
    });
});
