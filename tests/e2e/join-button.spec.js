/**
 * The "Join" button on a Google event block with a video call
 * (src/side_panel/join-button.js): filled in from 10 minutes before the start
 * until the end, gone once the event is past, and a click on it does not open
 * the event's details.
 *
 * Demo day (English): "Design Check-in" 14:00–14:15 with Meet,
 * "Weekly Team Meeting" 9:00–10:00 with Meet, "Out of office" from 13:00.
 */
const { test, expect, setDemoTime } = require('./fixtures');

const block = (page, title) => page.locator('.google-event', { hasText: title });

test.describe('join button', () => {
    test('opens the call in a new tab, with the event in its name', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'en', demoTime: '12:00' });
        const join = block(page, 'Design Check-in').locator('.event-join');

        await expect(join).toBeVisible();
        await expect(join).toHaveText('Join');
        await expect(join).toHaveAttribute('href', /^https:\/\/meet\.google\.com\//);
        await expect(join).toHaveAttribute('target', '_blank');
        await expect(join).toHaveAttribute('rel', /noopener/);
        await expect(join).toHaveAttribute('aria-label', 'Join Google Meet: Design Check-in');
    });

    test('a click on it does not open the event\'s details', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'en', demoTime: '12:00' });

        // The demo page stops the link itself (its meetings are made up)
        await block(page, 'Design Check-in').locator('.event-join').click();
        await expect(page.locator('#googleEventDialog')).toBeHidden();

        // A click on the rest of the block still does
        await block(page, 'Design Check-in').click({ position: { x: 8, y: 8 } });
        await expect(page.locator('#googleEventDialog')).toBeVisible();
    });

    test('is filled in from 10 minutes before the start', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'en', demoTime: '13:49' });
        const event = block(page, 'Design Check-in');

        await expect(event).toHaveClass(/has-join/);
        await expect(event).not.toHaveClass(/is-join-soon/);

        // The timeline's per-minute tick picks up the new time
        await setDemoTime(page, '13:50');
        await page.clock.fastForward('01:00');
        await expect(event).toHaveClass(/is-join-soon/);
    });

    test('is filled in during the call and gone once it ends', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'en', demoTime: '14:10' });
        const event = block(page, 'Design Check-in');

        await expect(event).toHaveClass(/is-join-soon/);
        await expect(event.locator('.event-join')).toBeVisible();

        await setDemoTime(page, '14:15');
        await page.clock.fastForward('01:00');
        await expect(event).not.toHaveClass(/is-join-soon/);
        await expect(event).toHaveClass(/is-past/);
        await expect(event.locator('.event-join')).toBeHidden();
    });

    test('is not on an earlier call or an absence', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'en', demoTime: '12:00' });

        await expect(block(page, 'Weekly Team Meeting').locator('.event-join')).toBeHidden();
        await expect(block(page, 'Out of office').locator('.event-join')).toHaveCount(0);
    });

    test('is not filled in on another day', async ({ openPanel }) => {
        const page = await openPanel({ lang: 'en', demoTime: '13:55' });
        await expect(block(page, 'Design Check-in')).toHaveClass(/is-join-soon/);

        await page.keyboard.press('ArrowRight');
        await expect(page.locator('#currentDateLabel')).toHaveText('Thu, Oct 15');
        const tomorrow = page.locator('.google-event.has-join').first();
        await expect(tomorrow).toBeVisible();
        await expect(page.locator('.google-event.is-join-soon')).toHaveCount(0);
    });
});
