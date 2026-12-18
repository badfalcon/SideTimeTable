/**
 * fixtures.js - The `test` the UI specs import, with `openPanel()`:
 *
 *   const { test, expect } = require('./fixtures');
 *   test('...', async ({ openPanel }) => {
 *       const page = await openPanel({ lang: 'en' });
 *   });
 *
 * and `openGooglePanel()`, the panel signed in to a Google account
 * (harness/google-shim.js, the calendars and events in google-data.js), and
 * `openSettings()`, the settings page with the same account.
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
const { googleAccount } = require('./google-data');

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

/**
 * Runs in the page before its scripts: notes when event blocks were last
 * added or removed, so a test can wait for the timeline to settle (the panel
 * may draw the day more than once as it loads).
 */
function watchTimelineInPage() {
    window.__e2eLastRender = 0;
    const isEvent = (n) => n.nodeType === 1 && n.classList.contains('event');
    const observer = new MutationObserver((mutations) => {
        if (mutations.some((m) => [...m.addedNodes, ...m.removedNodes].some(isEvent))) {
            window.__e2eLastRender = performance.now();
        }
    });
    document.addEventListener('DOMContentLoaded', () => {
        observer.observe(document.body, { childList: true, subtree: true });
    });
}

/**
 * Wait until event blocks are on the timeline and have not been redrawn for
 * half a second.
 * @param {import('@playwright/test').Page} page
 */
async function waitForTimeline(page) {
    await page.waitForFunction(() => document.querySelector('.event')
        && performance.now() - window.__e2eLastRender > 500);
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
            await page.addInitScript(watchTimelineInPage);
            await page.goto('/?' + params.toString());
            await waitForTimeline(page);
            return page;
        };

        await use(openPanel);
        base.expect(errors, 'JavaScript errors on the page').toEqual([]);
    },

    openGooglePanel: async ({ page }, use) => {
        const errors = [];
        page.on('pageerror', (err) => errors.push(err));

        /**
         * The panel signed in to a Google account (harness/google-shim.js),
         * without the demo data. The timeline's "now" is the clock.
         * @param {{lang?: 'ja'|'en', account?: {calendars: Object[], events: Object[]}, selectedCalendars?: string[], fail?: Object<string, string>, now?: Date}} [options]
         * @returns {Promise<import('@playwright/test').Page>}
         */
        const openGooglePanel = async ({ lang = 'en', account = googleAccount(), selectedCalendars, fail, now = FIXED_NOW } = {}) => {
            await page.clock.install({ time: now });
            await page.addInitScript((setup) => { window.__e2eGoogle = setup; },
                { ...account, selectedCalendars, fail });
            await page.addInitScript(watchTimelineInPage);
            await page.goto('/google/?' + new URLSearchParams({ lang }).toString());
            if (account.events.some((e) => e.start.dateTime)) {
                await waitForTimeline(page);
            } else {
                await page.locator('#currentDateLabel').waitFor();
            }
            return page;
        };

        await use(openGooglePanel);
        base.expect(errors, 'JavaScript errors on the page').toEqual([]);
    },

    openSettings: async ({ page }, use) => {
        const errors = [];
        page.on('pageerror', (err) => errors.push(err));

        /**
         * The settings page (/options/), signed in to the same stand-in
         * Google account as openGooglePanel().
         * @param {{lang?: 'ja'|'en', theme?: 'light'|'dark', account?: {calendars: Object[], events: Object[]}, fail?: Object<string, string>}} [options]
         * @returns {Promise<import('@playwright/test').Page>}
         */
        const openSettings = async ({ lang = 'en', theme = 'light', account = googleAccount(), fail } = {}) => {
            await page.addInitScript((setup) => { window.__e2eGoogle = setup; }, { ...account, fail });
            const params = new URLSearchParams({ lang });
            if (theme === 'dark') params.set('theme', 'dark');
            await page.goto('/options/?' + params.toString());
            // The page shows itself once its settings are in
            await base.expect(page.locator('body')).toHaveCSS('opacity', '1');
            await base.expect(page.locator('#settings-version')).not.toBeEmpty();
            return page;
        };

        await use(openSettings);
        base.expect(errors, 'JavaScript errors on the page').toEqual([]);
    }
});

/**
 * What the page's (stand-in) chrome.storage.sync holds.
 * @param {import('@playwright/test').Page} page
 * @param {string|string[]} keys
 * @returns {Promise<Object>}
 */
function syncStorage(page, keys) {
    return page.evaluate((k) => chrome.storage.sync.get(k), keys);
}

/**
 * The messages the panel has sent to the (stand-in) service worker.
 * @param {import('@playwright/test').Page} page
 * @param {string} [action] - Only these
 * @returns {Promise<Object[]>}
 */
async function googleRequests(page, action) {
    const all = await page.evaluate(() => window.__e2eGoogleRequests || []);
    return action ? all.filter((r) => r.action === action) : all;
}

module.exports = { test, expect: base.expect, FIXED_NOW, googleRequests, syncStorage, setDemoTime, countChanges, fieldValue, shownText };
