/**
 * fixtures.js - The `test` the UI specs import, with `openPanel()`:
 *
 *   const { test, expect } = require('./fixtures');
 *   test('...', async ({ openPanel }) => {
 *       const page = await openPanel({ lang: 'en' });
 *   });
 *
 * The page is the side panel on the demo data (harness/server.js), on a fixed
 * day (the clock stands at Wed, Oct 14, 2026, 10:00 in Tokyo) so dates never
 * drift. The timeline's "now" is the demo time of day instead (`demoTime`,
 * "12:00" unless given), which the demo build reads from localStorage
 * (sideTimeTableDemoTime): setDemoTime() moves it, and the timeline picks it
 * up on its next per-minute tick (page.clock.fastForward('01:00')).
 * A JavaScript error on the page fails the test.
 */
const base = require('@playwright/test');

const FIXED_NOW = new Date('2026-10-14T10:00:00+09:00');

/** Runs in the page: the demo build's time of day ("HH:MM"). */
function setDemoTimeInPage(hhmm) {
    localStorage.setItem('sideTimeTableDemoTime', hhmm);
}

/**
 * Move the demo time of day on an open panel. The timeline shows it on its
 * next per-minute tick.
 * @param {import('@playwright/test').Page} page
 * @param {string} hhmm
 */
async function setDemoTime(page, hhmm) {
    await page.evaluate(setDemoTimeInPage, hhmm);
}

/**
 * Counts the `change` events a field sends, from now on.
 * @param {import('@playwright/test').Locator} field
 * @returns {Promise<() => Promise<number>>} Reads the count so far
 */
async function countChanges(field) {
    await field.evaluate((el) => {
        el.dataset.e2eChanges = '0';
        el.addEventListener('change', () => {
            el.dataset.e2eChanges = String(Number(el.dataset.e2eChanges) + 1);
        });
    });
    return async () => Number(await field.getAttribute('data-e2e-changes'));
}

/**
 * A time or date field's `value` ("HH:MM" / "YYYY-MM-DD"). Playwright's
 * toHaveValue() / inputValue() read the text the field shows instead.
 * @param {import('@playwright/test').Locator} field
 * @returns {Promise<string>}
 */
function fieldValue(field) {
    return field.evaluate((el) => el.value);
}

/**
 * The text a time or date field shows ("9:30 PM", "10月15日(木)"). Their
 * `value` is "HH:MM" / "YYYY-MM-DD" instead (fieldValue()).
 * @param {import('@playwright/test').Locator} field
 * @returns {Promise<string>}
 */
function shownText(field) {
    return field.evaluate((el) => Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').get.call(el));
}

const test = base.test.extend({
    timezoneId: 'Asia/Tokyo',

    openPanel: async ({ page }, use) => {
        const errors = [];
        page.on('pageerror', (err) => errors.push(err));

        /**
         * @param {{lang?: 'ja'|'en', theme?: 'light'|'dark', scenario?: string, now?: Date, demoTime?: string}} [options]
         * @returns {Promise<import('@playwright/test').Page>}
         */
        const openPanel = async ({ lang = 'ja', theme = 'light', scenario, now = FIXED_NOW, demoTime } = {}) => {
            await page.clock.install({ time: now });
            if (demoTime) await page.addInitScript(setDemoTimeInPage, demoTime);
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

module.exports = { test, expect: base.expect, FIXED_NOW, setDemoTime, countChanges, fieldValue, shownText };
