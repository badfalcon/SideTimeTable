/**
 * Local events (src/side_panel/components/modals/local-event-modal.js and
 * delete-recurring-dialog.js): create, edit, delete with the inline
 * confirmation in both modes, the "this event / all events" choice for a
 * recurring one, and "Move to Google".
 *
 * On the page without the demo data (the demo page shows its own local
 * events instead of the ones saved), which is also signed in to Google.
 */
const { test, expect, fieldValue, googleRequests } = require('./fixtures');

const dialog = (page) => page.locator('#localEventDialog');
const block = (page, title) => page.locator('.local-event', { hasText: title });

/**
 * Make a local event with the create dialog (Wed, Oct 14, 2026).
 * @param {import('@playwright/test').Page} page
 * @param {{title: string, start: string, end: string, recurrence?: string}} event - Times as typed ("6:00 PM")
 */
async function createLocal(page, { title, start, end, recurrence }) {
    await page.locator('#addLocalEventButton').click();
    await expect(dialog(page)).toBeVisible();
    await expect(page.locator('#eventTitle')).toBeFocused();
    await page.locator('#eventTitle').fill(title);
    for (const [id, text] of [['#eventStartTime', start], ['#eventEndTime', end]]) {
        await page.locator(id).fill(text);
        await page.locator(id).press('Tab');
    }
    if (recurrence) await page.locator('#recurrenceType').selectOption(recurrence);
    await page.locator('#saveEventButton').click();
    await expect(dialog(page)).toBeHidden();
    await expect(block(page, title)).toBeVisible();
}

async function openDetails(page, title) {
    await block(page, title).click();
    await expect(dialog(page)).toBeVisible();
    await expect(page.locator('#localEventViewDeleteButton')).toBeVisible();
}

test.describe('local event dialog', () => {
    test('creates an event and shows its details', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        await createLocal(page, { title: 'Write report', start: '6:00 PM', end: '6:30 PM' });

        await expect(block(page, 'Write report')).toContainText('6:00');
        await openDetails(page, 'Write report');
        await expect(dialog(page)).toContainText('Wed, Oct 14, 6:00–6:30 PM');
        // Not on Google yet: it can be moved there
        await expect(page.locator('#localEventMoveToGoogleButton')).toBeVisible();
        expect(await googleRequests(page, 'createEvent')).toEqual([]);
    });

    test('edits an event', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        await createLocal(page, { title: 'Write report', start: '6:00 PM', end: '6:30 PM' });
        await openDetails(page, 'Write report');

        await page.locator('#localEventViewEditButton').click();
        const title = page.locator('#eventTitle');
        await expect(title).toHaveValue('Write report');
        expect(await fieldValue(page.locator('#eventStartTime'))).toBe('18:00');
        await title.fill('Write the report');
        await page.locator('#saveEventButton').click();

        // Back to the details, now with the new title
        await expect(dialog(page).getByRole('heading', { name: 'Write the report' })).toBeVisible();
        await expect(page.locator('#localEventViewEditButton')).toBeVisible();
        await expect(block(page, 'Write the report')).toBeVisible();
        await expect(page.locator('.local-event')).toHaveCount(1);
    });

    test('details: Delete asks first; Cancel gives the focus back to Delete', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        await createLocal(page, { title: 'Write report', start: '6:00 PM', end: '6:30 PM' });
        await openDetails(page, 'Write report');

        await page.locator('#localEventViewDeleteButton').click();
        await expect(page.locator('#localEventViewCancelDeleteButton')).toBeFocused();
        await page.locator('#localEventViewCancelDeleteButton').click();
        await expect(page.locator('#localEventViewDeleteButton')).toBeFocused();
        await expect(block(page, 'Write report')).toBeVisible();

        await page.locator('#localEventViewDeleteButton').click();
        await page.locator('#localEventViewConfirmDeleteButton').click();
        await expect(dialog(page)).toBeHidden();
        await expect(block(page, 'Write report')).toHaveCount(0);
    });

    test('edit form: Delete asks first, then removes the event', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        await createLocal(page, { title: 'Write report', start: '6:00 PM', end: '6:30 PM' });
        await openDetails(page, 'Write report');
        await page.locator('#localEventViewEditButton').click();

        await page.locator('#deleteEventButton').click();
        await expect(page.locator('#localEventEditCancelDeleteButton')).toBeFocused();
        await expect(page.locator('#saveEventButton')).toBeHidden();
        await page.locator('#localEventEditConfirmDeleteButton').click();

        await expect(dialog(page)).toBeHidden();
        await expect(block(page, 'Write report')).toHaveCount(0);
    });

    test('moves an event to Google', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        await createLocal(page, { title: 'Write report', start: '6:00 PM', end: '6:30 PM' });
        await openDetails(page, 'Write report');

        await page.locator('#localEventMoveToGoogleButton').click();
        await expect(page.locator('#eventTitle')).toHaveValue('Write report');
        await expect(page.locator('#keepLocalEvent')).not.toBeChecked();
        await page.locator('#saveEventButton').click();
        await expect(dialog(page)).toBeHidden();

        const [request] = await googleRequests(page, 'createEvent');
        expect(request.calendarId).toBe('me@example.com');
        expect(request.event.summary).toBe('Write report');
        expect(new Date(request.event.start.dateTime).toISOString()).toBe('2026-10-14T09:00:00.000Z');
        await expect(page.locator('.google-event', { hasText: 'Write report' })).toBeVisible();
        await expect(block(page, 'Write report')).toHaveCount(0);
    });
});

test.describe('deleting a recurring local event', () => {
    async function startDelete(page) {
        await createLocal(page, { title: 'Standup', start: '6:00 PM', end: '6:30 PM', recurrence: 'weekly' });
        await openDetails(page, 'Standup');
        await expect(dialog(page)).toContainText('Weekly (Wed)');
        await page.locator('#localEventViewDeleteButton').click();
        const choice = page.locator('.delete-recurring-dialog');
        await expect(choice).toBeVisible();
        return choice;
    }

    test('asks which to delete, with the focus on "This event"', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        const choice = await startDelete(page);

        await expect(choice).toContainText('Only Wed, Oct 14');
        await expect(choice.getByRole('radio', { name: /This event/ })).toBeFocused();
        await expect(choice.getByRole('radio', { name: /This event/ })).toBeChecked();
    });

    test('keeps Tab inside the choice', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        const choice = await startDelete(page);
        const thisEvent = choice.getByRole('radio', { name: /This event/ });
        const cancel = choice.getByRole('button', { name: 'Cancel' });
        const confirm = page.locator('#deleteRecurringConfirmButton');

        await page.keyboard.press('Tab');
        await expect(cancel).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(confirm).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(thisEvent).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await expect(confirm).toBeFocused();
    });

    test('Escape closes the choice only, and gives the focus back to Delete', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        const choice = await startDelete(page);

        await page.keyboard.press('Escape');
        await expect(choice).toHaveCount(0);
        await expect(dialog(page)).toBeVisible();
        await expect(page.locator('#localEventViewDeleteButton')).toBeFocused();
        await expect(block(page, 'Standup')).toBeVisible();
    });

    test('"This event" deletes only this day', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        await startDelete(page);

        await page.locator('#deleteRecurringConfirmButton').click();
        await expect(dialog(page)).toBeHidden();
        await expect(block(page, 'Standup')).toHaveCount(0);

        // Next Wednesday still has it
        for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowRight');
        await expect(page.locator('#currentDateLabel')).toHaveText('Wed, Oct 21');
        await expect(block(page, 'Standup')).toBeVisible();
    });

    test('"All events" deletes the series', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        const choice = await startDelete(page);

        await choice.getByRole('radio', { name: /All events/ }).check();
        await page.locator('#deleteRecurringConfirmButton').click();
        await expect(dialog(page)).toBeHidden();
        await expect(block(page, 'Standup')).toHaveCount(0);

        for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowRight');
        await expect(page.locator('#currentDateLabel')).toHaveText('Wed, Oct 21');
        await expect(block(page, 'Standup')).toHaveCount(0);
    });
});

test.describe('editing a recurring local event', () => {
    const label = (page) => page.locator('#currentDateLabel');
    const scopeDialog = (page) => page.locator('.delete-recurring-dialog');

    /** Make a weekly series on Wed, Oct 14 and open its edit form on Wed, Oct 21. */
    async function editFromNextWeek(page) {
        await createLocal(page, { title: 'Standup', start: '6:00 PM', end: '6:30 PM', recurrence: 'weekly' });
        for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowRight');
        await expect(label(page)).toHaveText('Wed, Oct 21');
        await openDetails(page, 'Standup');
        await page.locator('#localEventViewEditButton').click();
        await expect(page.locator('#eventTitle')).toHaveValue('Standup');
    }

    async function closeAndGo(page, steps) {
        await page.keyboard.press('Escape');
        await expect(dialog(page)).toBeHidden();
        const key = steps < 0 ? 'ArrowLeft' : 'ArrowRight';
        for (let i = 0; i < Math.abs(steps); i++) await page.keyboard.press(key);
    }

    test('asks which to change, with the focus on "This event"', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        await editFromNextWeek(page);
        await page.locator('#eventTitle').fill('Daily standup');
        await page.locator('#saveEventButton').click();

        await expect(scopeDialog(page)).toContainText('Edit recurring event');
        await expect(scopeDialog(page)).toContainText('Only Wed, Oct 21');
        await expect(scopeDialog(page).getByRole('radio', { name: /This event/ })).toBeFocused();

        // Escape backs out to the form, nothing saved
        await page.keyboard.press('Escape');
        await expect(scopeDialog(page)).toHaveCount(0);
        await expect(page.locator('#eventTitle')).toHaveValue('Daily standup');
        await expect(block(page, 'Standup')).toBeVisible();
    });

    test('"All events" from a later day keeps the days before it', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        await editFromNextWeek(page);
        await page.locator('#eventTitle').fill('Daily standup');
        await page.locator('#saveEventButton').click();
        await scopeDialog(page).getByRole('radio', { name: /All events/ }).check();
        await page.locator('#saveRecurringConfirmButton').click();
        await expect(dialog(page).getByRole('heading', { name: 'Daily standup' })).toBeVisible();

        // The first day, before the one it was edited from, still has it
        await closeAndGo(page, -7);
        await expect(label(page)).toHaveText('Wed, Oct 14');
        await expect(block(page, 'Daily standup')).toBeVisible();
    });

    test('"This event" changes only that day', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        await editFromNextWeek(page);
        await page.locator('#eventTitle').fill('Standup (moved)');
        await page.locator('#saveEventButton').click();
        await page.locator('#saveRecurringConfirmButton').click();

        // Now a one-off event of its own
        await expect(dialog(page).getByRole('heading', { name: 'Standup (moved)' })).toBeVisible();
        await expect(dialog(page).locator('.event-detail')).not.toContainText('Weekly');
        await expect(block(page, 'Standup (moved)')).toBeVisible();
        await expect(page.locator('.local-event')).toHaveCount(1);

        // Other weeks keep the series as it was
        await closeAndGo(page, -7);
        await expect(block(page, 'Standup')).toBeVisible();
        await closeAndGo(page, 14);
        await expect(label(page)).toHaveText('Wed, Oct 28');
        await expect(block(page, 'Standup')).toBeVisible();
        await expect(block(page, 'Standup (moved)')).toHaveCount(0);
    });

    test('turning repeating off: "All events" ends the series on that day', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        await editFromNextWeek(page);
        await page.locator('#recurrenceType').selectOption('none');
        await page.locator('#saveEventButton').click();
        await expect(scopeDialog(page)).toContainText('Stop repeating after Wed, Oct 21');
        await scopeDialog(page).getByRole('radio', { name: /All events/ }).check();
        await page.locator('#saveRecurringConfirmButton').click();
        await expect(dialog(page).getByRole('heading', { name: 'Standup' })).toBeVisible();

        await closeAndGo(page, -7);
        await expect(block(page, 'Standup')).toBeVisible();   // Oct 14: kept
        await closeAndGo(page, 7);
        await expect(block(page, 'Standup')).toBeVisible();   // Oct 21: the last one
        await closeAndGo(page, 7);
        await expect(label(page)).toHaveText('Wed, Oct 28');
        await expect(block(page, 'Standup')).toHaveCount(0); // after it: gone
    });

    test('today\'s reminder follows a change made from another day', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        // The page's alarms do nothing: keep them to look at
        await page.evaluate(() => {
            window.__alarms = {};
            chrome.alarms.create = (name, info) => { window.__alarms[name] = info.when; };
            chrome.alarms.clear = (name, cb) => { delete window.__alarms[name]; if (cb) cb(true); return Promise.resolve(true); };
            chrome.alarms.getAll = (cb) => {
                const list = Object.keys(window.__alarms).map(name => ({ name }));
                if (cb) cb(list);
                return Promise.resolve(list);
            };
        });
        const todaysReminder = () => page.evaluate(() => {
            const name = Object.keys(window.__alarms).find(n => n.startsWith('event_reminder_2026-10-14_'));
            return name ? new Date(window.__alarms[name]).toISOString() : null;
        });
        await editFromNextWeek(page);
        // 6:00 PM Tokyo, 5 minutes before
        expect(await todaysReminder()).toBe('2026-10-14T08:55:00.000Z');

        await page.locator('#eventStartTime').fill('7:00 PM');
        await page.locator('#eventStartTime').press('Tab');
        await page.locator('#eventEndTime').fill('7:30 PM');
        await page.locator('#eventEndTime').press('Tab');
        await page.locator('#saveEventButton').click();
        await scopeDialog(page).getByRole('radio', { name: /All events/ }).check();
        await page.locator('#saveRecurringConfirmButton').click();
        await expect(dialog(page).getByRole('heading', { name: 'Standup' })).toBeVisible();

        await expect.poll(todaysReminder).toBe('2026-10-14T09:55:00.000Z');
    });

    test('a changed repeat rule is about the series: no question', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        await editFromNextWeek(page);
        await page.locator('#recurrenceType').selectOption('daily');
        await page.locator('#saveEventButton').click();

        await expect(scopeDialog(page)).toHaveCount(0);
        await expect(dialog(page).locator('.event-detail')).toContainText('Daily');
        await closeAndGo(page, 1);
        await expect(label(page)).toHaveText('Thu, Oct 22');
        await expect(block(page, 'Standup')).toBeVisible();
    });
});
