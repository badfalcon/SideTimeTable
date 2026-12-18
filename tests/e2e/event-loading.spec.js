/**
 * How often the panel asks for a day's Google events (`getEvents`, one
 * Calendar API call per shown calendar in the service worker): once each
 * time a day is shown, never twice.
 *
 * The header's date change (`onDateChange`) loads the day 300ms later; a
 * caller that has moved to the day itself and loads it must not set off that
 * load as well (panel open, a created event's day, midnight).
 *
 * On the page signed in to Google, without the demo data.
 */
const { test, expect, googleRequests } = require('./fixtures');

/** The days asked for so far, as "YYYY-MM-DD" (the day in Tokyo). */
async function daysAsked(page) {
    const requests = await googleRequests(page, 'getEvents');
    return requests.map((r) => new Date(Date.parse(r.targetDate) + 9 * 3600 * 1000).toISOString().slice(0, 10));
}

test.describe('event loading', () => {
    test('asks for the day once when the panel opens', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        // Past the header's 300ms date-change debounce
        await page.clock.runFor(2000);

        expect(await daysAsked(page)).toEqual(['2026-10-14']);
    });

    test('asks once more for the next day', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        await page.locator('#nextDateButton').click();
        await page.clock.runFor(2000);

        await expect(page.locator('#currentDateLabel')).toHaveText('Thu, Oct 15');
        expect(await daysAsked(page)).toEqual(['2026-10-14', '2026-10-15']);
    });

    test('asks once for the day a new event went on', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        await page.locator('#addLocalEventButton').click();
        await expect(page.locator('#eventTitle')).toBeFocused();
        await page.locator('#eventTitle').fill('Dentist');
        await page.locator('#eventDate').fill('10/16');
        await page.locator('#eventDate').press('Tab');
        await page.locator('#saveEventButton').click();
        await expect(page.locator('#localEventDialog')).toBeHidden();
        await page.clock.runFor(2000);

        await expect(page.locator('#currentDateLabel')).toHaveText('Fri, Oct 16');
        await expect(page.locator('.local-event', { hasText: 'Dentist' })).toBeVisible();
        expect(await daysAsked(page)).toEqual(['2026-10-14', '2026-10-16']);
    });

    test('asks once for the new day at midnight', async ({ openGooglePanel }) => {
        const page = await openGooglePanel({ now: new Date('2026-10-14T23:59:30+09:00') });
        // The panel's per-minute check moves to the new day
        await page.clock.fastForward('01:00');
        await page.clock.runFor(2000);

        await expect(page.locator('#currentDateLabel')).toHaveText('Thu, Oct 15');
        expect(await daysAsked(page)).toEqual(['2026-10-14', '2026-10-15']);
    });
});
