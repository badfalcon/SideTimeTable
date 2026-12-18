/**
 * The date field and month calendar (src/lib/ui/date-field.js): the create
 * dialog's date row, and the calendar the header's date label opens.
 */
const { test, expect, countChanges, fieldValue, shownText } = require('./fixtures');

/** Open the create dialog and give its date field (Wed, Oct 14, 2026). */
async function openDateField(page) {
    await page.locator('#addLocalEventButton').click();
    await expect(page.locator('#localEventDialog')).toBeVisible();
    // The dialog puts the focus in the title just after it opens
    await expect(page.locator('#eventTitle')).toBeFocused();
    return page.locator('#eventDate');
}

const calendarOf = (page, id) => page.locator(`#${id}:popover-open`);
const activeDay = (calendar) => calendar.locator('.date-calendar-day.is-active');

test.describe('date field', () => {
    test('starts on the day being viewed, written like the header', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'ja' });
        const field = await openDateField(page);

        expect(await fieldValue(field)).toBe('2026-10-14');
        expect(await shownText(field)).toBe('10月14日(水)');
    });

    test('picks a day with the arrow keys and Enter', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'ja' });
        const field = await openDateField(page);
        const calendar = calendarOf(page, 'eventDate-calendar');

        await field.click();
        await expect(calendar).toBeVisible();
        await expect(field).toHaveAttribute('aria-expanded', 'true');
        await expect(activeDay(calendar)).toHaveText('14');
        await expect(calendar.locator('.date-calendar-day.is-selected')).toHaveText('14');

        await page.keyboard.press('ArrowRight');
        await expect(activeDay(calendar)).toHaveText('15');
        await page.keyboard.press('ArrowDown');
        await expect(activeDay(calendar)).toHaveText('22');
        await page.keyboard.press('ArrowUp');
        await page.keyboard.press('Enter');

        await expect(calendar).toHaveCount(0);
        expect(await fieldValue(field)).toBe('2026-10-15');
        expect(await shownText(field)).toBe('10月15日(木)');
    });

    test('turns the month with PageDown and the year with Shift+PageDown', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'en' });
        const field = await openDateField(page);
        const calendar = calendarOf(page, 'eventDate-calendar');
        const title = calendar.locator('.date-calendar-title');

        await field.click();
        await expect(title).toHaveText('October 2026');
        await page.keyboard.press('PageDown');
        await expect(title).toHaveText('November 2026');
        await page.keyboard.press('Shift+PageDown');
        await expect(title).toHaveText('November 2027');
        await page.keyboard.press('PageUp');
        await expect(title).toHaveText('October 2027');

        await page.keyboard.press('Enter');
        expect(await fieldValue(field)).toBe('2027-10-14');
        // Another year: the year is written out
        expect(await shownText(field)).toContain('2027');
    });

    test('picks a day with a click', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'en' });
        const field = await openDateField(page);
        const calendar = calendarOf(page, 'eventDate-calendar');

        await field.click();
        await calendar.locator('.date-calendar-day:not(.is-outside)', { hasText: /^20$/ }).click();
        await expect(calendar).toHaveCount(0);
        expect(await fieldValue(field)).toBe('2026-10-20');
        expect(await shownText(field)).toBe('Tue, Oct 20');
        await expect(field).toBeFocused();
    });

    test('Escape closes the calendar, not the dialog', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'ja' });
        const field = await openDateField(page);
        const calendar = calendarOf(page, 'eventDate-calendar');

        await field.click();
        await expect(calendar).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(calendar).toHaveCount(0);
        await expect(field).toHaveAttribute('aria-expanded', 'false');
        await expect(page.locator('#localEventDialog')).toBeVisible();
    });

    test('closes on Tab and on a click outside', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'ja' });
        const field = await openDateField(page);
        const calendar = calendarOf(page, 'eventDate-calendar');

        await field.click();
        await expect(calendar).toBeVisible();
        await page.keyboard.press('Tab');
        await expect(calendar).toHaveCount(0);

        await field.click();
        await expect(calendar).toBeVisible();
        await page.locator('#eventTitle').click();
        await expect(calendar).toHaveCount(0);
    });

    test('days before min cannot be picked', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'en' });
        const field = await openDateField(page);
        const calendar = calendarOf(page, 'eventDate-calendar');
        await field.evaluate((el) => { el.min = '2026-10-14'; });

        await field.click();
        const day13 = calendar.locator('.date-calendar-day:not(.is-outside)', { hasText: /^13$/ });
        await expect(day13).toHaveClass(/is-disabled/);
        await expect(day13).toHaveAttribute('aria-disabled', 'true');

        // Playwright will not click an aria-disabled cell on its own
        await day13.click({ force: true });
        await expect(calendar).toBeVisible();
        expect(await fieldValue(field)).toBe('2026-10-14');

        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('Enter');
        expect(await fieldValue(field)).toBe('2026-10-14');
    });

    test('reads typed dates, and goes back to its date for text that is not one', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'ja' });
        const field = await openDateField(page);

        await field.fill('10/31');
        await field.press('Tab');
        expect(await fieldValue(field)).toBe('2026-10-31');
        expect(await shownText(field)).toBe('10月31日(土)');

        await field.fill('11月3日');
        await field.press('Enter');
        expect(await fieldValue(field)).toBe('2026-11-03');

        await field.fill('そのうち');
        await field.press('Tab');
        expect(await fieldValue(field)).toBe('2026-11-03');
        expect(await shownText(field)).toBe('11月3日(火)');
    });

    test('sends one change per real change', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'en' });
        const field = await openDateField(page);
        const changes = await countChanges(field);

        await field.fill('Oct 20');
        await field.press('Tab');
        expect(await changes()).toBe(1);

        // The same day, typed another way: no change
        await field.fill('2026-10-20');
        await field.press('Tab');
        expect(await changes()).toBe(1);

        await field.click();
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('Enter');
        expect(await changes()).toBe(2);
    });
});

test.describe('header date calendar', () => {
    test('picks a day and shows it', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'ja' });
        const label = page.locator('#currentDateLabel');
        const calendar = calendarOf(page, 'headerDateCalendar');

        await label.click();
        await expect(calendar).toBeVisible();
        await expect(label).toHaveAttribute('aria-expanded', 'true');
        await calendar.locator('.date-calendar-day:not(.is-outside)', { hasText: /^20$/ }).click();

        await expect(calendar).toHaveCount(0);
        await expect(label).toHaveText('10月20日(火)');
        await expect(label).toBeFocused();
    });

    test('Escape closes it and gives the focus back to the date label', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'ja' });
        const label = page.locator('#currentDateLabel');
        const calendar = calendarOf(page, 'headerDateCalendar');

        await label.click();
        await expect(calendar).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(calendar).toHaveCount(0);
        await expect(label).toHaveAttribute('aria-expanded', 'false');
        await expect(label).toBeFocused();
        await expect(label).toHaveText('10月14日(水)');
    });
});
