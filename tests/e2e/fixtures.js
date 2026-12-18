/**
 * fixtures.js - The `test` the UI specs import, with `openPanel()`:
 *
 *   const { test, expect } = require('./fixtures');
 *   test('...', async ({ openPanel }) => {
 *       const page = await openPanel({ lang: 'en' });
 *   });
 *
 * The page is the side panel on the demo data (harness/server.js), at a fixed
 * moment (Wed, Oct 14, 2026, 10:00 in Tokyo) so dates and "now" never drift.
 * A JavaScript error on the page fails the test.
 */
const base = require('@playwright/test');

const FIXED_NOW = new Date('2026-10-14T10:00:00+09:00');

const test = base.test.extend({
    timezoneId: 'Asia/Tokyo',

    openPanel: async ({ page }, use) => {
        const errors = [];
        page.on('pageerror', (err) => errors.push(err));

        /**
         * @param {{lang?: 'ja'|'en', theme?: 'light'|'dark', scenario?: string, now?: Date}} [options]
         * @returns {Promise<import('@playwright/test').Page>}
         */
        const openPanel = async ({ lang = 'ja', theme = 'light', scenario, now = FIXED_NOW } = {}) => {
            await page.clock.install({ time: now });
            const params = new URLSearchParams({ lang });
            if (theme === 'dark') params.set('theme', 'dark');
            if (scenario) params.set('scenario', scenario);
            await page.goto('/?' + params.toString());
            // The timeline is drawn once the demo events are in
            await page.locator('.google-event').first().waitFor();
            return page;
        };

        await use(openPanel);
        base.expect(errors, 'JavaScript errors on the page').toEqual([]);
    }
});

module.exports = { test, expect: base.expect, FIXED_NOW };
