/**
 * A Google event's details (src/side_panel/components/modals/google-event-modal.js)
 * on the "Google connected" page: which actions show, editing, deleting
 * with the inline confirmation, and answering an invitation — down to the
 * request the panel sends and what the timeline shows after.
 */
const { test, expect, googleRequests } = require('./fixtures');

const block = (page, title) => page.locator('.google-event', { hasText: title });

async function openDetails(page, title) {
    await block(page, title).click();
    const dialog = page.locator('#googleEventDialog');
    await expect(dialog).toBeVisible();
    return dialog;
}

test.describe('Google event details', () => {
    test('my own event: details, guests, and Edit / Delete', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        const dialog = await openDetails(page, 'Design sync');

        await expect(dialog).toContainText('Wed, Oct 14, 11:00 AM–12:00 PM');
        await expect(dialog).toContainText('My Calendar');
        await expect(dialog).toContainText('Room 4');
        await expect(dialog).toContainText('3 guests');
        await expect(page.locator('#googleEventEditButton')).toBeVisible();
        await expect(page.locator('#googleEventDeleteButton')).toBeVisible();
        // Edit / Delete have the footer, so my own answer sits in the body
        await expect(dialog.locator('.event-detail-rsvp .event-rsvp-btn')).toHaveCount(3);
        await expect(dialog.locator('.event-rsvp-footer')).toBeHidden();
    });

    test('a calendar I can only read: no Edit, no Delete', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        await openDetails(page, 'Holiday briefing');

        await expect(page.locator('#googleEventEditButton')).toBeHidden();
        await expect(page.locator('#googleEventDeleteButton')).toBeHidden();
    });

    test('edits the title and time, and the timeline shows the change', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        await openDetails(page, 'Design sync');

        await page.locator('#googleEventEditButton').click();
        const title = page.locator('#googleEditTitle');
        // The form puts the focus in the title just after it opens
        await expect(title).toBeFocused();
        await expect(title).toHaveValue('Design sync');
        await title.fill('Design review');
        const start = page.locator('#googleEditStartTime');
        await start.fill('11:30 AM');
        await start.press('Tab');
        await page.locator('#googleEditSaveButton').click();

        await expect(page.locator('#googleEventDialog')).toBeHidden();
        const [request] = await googleRequests(page, 'updateEvent');
        expect(request).toMatchObject({ calendarId: 'me@example.com', eventId: 'design-sync' });
        expect(request.event.summary).toBe('Design review');
        expect(new Date(request.event.start.dateTime).toISOString()).toBe('2026-10-14T02:30:00.000Z');

        await expect(block(page, 'Design review')).toContainText('11:30');
        await expect(block(page, 'Design sync')).toHaveCount(0);
    });

    test('Cancel in the edit form changes nothing', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        const dialog = await openDetails(page, 'Design sync');

        await page.locator('#googleEventEditButton').click();
        await expect(page.locator('#googleEditTitle')).toBeFocused();
        await page.locator('#googleEditTitle').fill('Something else');
        await page.locator('#googleEditCancelButton').click();

        await expect(dialog).toContainText('Design sync');
        await expect(page.locator('#googleEventEditButton')).toBeVisible();
        expect(await googleRequests(page, 'updateEvent')).toEqual([]);
    });

    test('Delete asks first; Cancel keeps the event, Delete removes it', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        const dialog = await openDetails(page, 'Design sync');

        await page.locator('#googleEventDeleteButton').click();
        await expect(dialog).toContainText('Delete this event from Google Calendar?');
        // The safe choice has the focus
        await expect(page.locator('#googleEventCancelDeleteButton')).toBeFocused();

        await page.locator('#googleEventCancelDeleteButton').click();
        await expect(page.locator('#googleEventDeleteButton')).toBeVisible();
        expect(await googleRequests(page, 'deleteEvent')).toEqual([]);

        await page.locator('#googleEventDeleteButton').click();
        await page.locator('#googleEventConfirmDeleteButton').click();
        await expect(dialog).toBeHidden();
        expect(await googleRequests(page, 'deleteEvent')).toEqual([
            expect.objectContaining({ calendarId: 'me@example.com', eventId: 'design-sync' })
        ]);
        await expect(block(page, 'Design sync')).toHaveCount(0);
    });

    test('an invitation: answers it from the footer', async ({ openGooglePanel }) => {
        const page = await openGooglePanel();
        const dialog = await openDetails(page, 'Vendor call');

        await expect(page.locator('#googleEventEditButton')).toBeHidden();
        await expect(page.locator('#googleEventDeleteButton')).toBeHidden();
        const yes = dialog.locator('.event-rsvp-btn.is-accepted');
        await expect(yes).toBeVisible();

        await yes.click();
        await expect.poll(() => googleRequests(page, 'respondToEvent')).toEqual([
            expect.objectContaining({ calendarId: 'me@example.com', eventId: 'vendor-call', response: 'accepted' })
        ]);
        await expect(yes).toHaveAttribute('aria-pressed', 'true');
    });

    test('says so when Google refuses the change', async ({ openGooglePanel }) => {
        const page = await openGooglePanel({ fail: { deleteEvent: 'Forbidden' } });
        const dialog = await openDetails(page, 'Design sync');

        await page.locator('#googleEventDeleteButton').click();
        await page.locator('#googleEventConfirmDeleteButton').click();

        await expect(dialog).toBeVisible();
        await expect(dialog.locator('[role="alert"], .event-form-status').filter({ hasText: /\S/ }).first()).toBeVisible();
        await expect(block(page, 'Design sync')).toBeVisible();
    });
});
