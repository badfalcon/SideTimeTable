/**
 * Nothing spills out or gets cut off (layout-check.js), in Japanese and
 * English, at the side panel's default width (384px) and a narrow one
 * (320px), in light and dark: the timeline and each dialog state.
 */
const { test, expect } = require('./fixtures');
const { expectNoLayoutProblems } = require('./layout-check');

async function openCreate(page) {
    await page.locator('#addLocalEventButton').click();
    await expect(page.locator('#eventTitle')).toBeFocused();
}

for (const lang of ['ja', 'en']) {
    for (const width of [384, 320]) {
        for (const theme of ['light', 'dark']) {
            test.describe(`${lang}, ${width}px, ${theme}`, () => {
                test.use({ viewport: { width, height: 760 } });

                test('timeline', async ({ openPanel }) => {
                    const page = await openPanel({ lang, theme });
                    await expectNoLayoutProblems(page, 'body');
                });

                test('create dialog: local, then Google with guests', async ({ openGooglePanel }) => {
                    const page = await openGooglePanel({ lang });
                    if (theme === 'dark') await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
                    await openCreate(page);
                    await page.locator('#recurrenceType').selectOption('weekly');
                    await expectNoLayoutProblems(page, '#localEventDialog .modal-content');

                    await page.locator('#localEventDialog').getByRole('button', { name: 'Google', exact: true }).click();
                    await page.locator('#googleEventGuests').fill('kim@example.com');
                    await page.keyboard.press('Enter');
                    await page.locator('#googleEventGuests').fill('a-very-long-address-for-testing@example.com');
                    await page.keyboard.press('Enter');
                    await expectNoLayoutProblems(page, '#localEventDialog .modal-content');
                });

                test('Google event: details, edit form, delete confirmation', async ({ openGooglePanel }) => {
                    const page = await openGooglePanel({ lang });
                    if (theme === 'dark') await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
                    await page.locator('.google-event').first().click();
                    await expect(page.locator('#googleEventDialog')).toBeVisible();
                    await expectNoLayoutProblems(page, '#googleEventDialog .modal-content');

                    await page.locator('#googleEventDeleteButton').click();
                    await expectNoLayoutProblems(page, '#googleEventDialog .modal-content');
                    await page.locator('#googleEventCancelDeleteButton').click();

                    await page.locator('#googleEventEditButton').click();
                    await expect(page.locator('#googleEditTitle')).toBeFocused();
                    await expectNoLayoutProblems(page, '#googleEventDialog .modal-content');
                });

                test('Google invitation: the answer buttons', async ({ openGooglePanel }) => {
                    const page = await openGooglePanel({ lang });
                    if (theme === 'dark') await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
                    await page.locator('.google-event').nth(1).click();
                    await expect(page.locator('#googleEventDialog .event-rsvp-btn').first()).toBeVisible();
                    await expectNoLayoutProblems(page, '#googleEventDialog .modal-content');
                });
            });
        }
    }
}
