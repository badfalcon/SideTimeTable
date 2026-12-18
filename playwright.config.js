/**
 * UI tests in a real Chromium (tests/e2e/*.spec.js): npm run test:e2e
 *
 * They open the side panel as a plain page (tests/e2e/harness/server.js):
 * the demo data, and scripts/lp-demo/chrome-shim.js in place of chrome.*.
 * Pure logic stays in the Jest tests (tests/**\/*.test.js, npm test).
 *
 * Needs a Chromium for Playwright: npx playwright install chromium
 */
const { defineConfig, devices } = require('@playwright/test');

const PORT = Number(process.env.E2E_PORT) || 4173;

module.exports = defineConfig({
    testDir: 'tests/e2e',
    testMatch: '**/*.spec.js',
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 1 : 0,
    reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
    use: {
        baseURL: `http://127.0.0.1:${PORT}/`,
        // The side panel's default width in Chrome
        viewport: { width: 384, height: 800 },
        // Recorded only when a failed test is run again (CI retries once)
        trace: 'on-first-retry'
    },
    projects: [
        { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 384, height: 800 } } }
    ],
    webServer: {
        command: 'node tests/e2e/harness/server.js',
        url: `http://127.0.0.1:${PORT}/`,
        env: { E2E_PORT: String(PORT) },
        reuseExistingServer: !process.env.CI,
        timeout: 180 * 1000
    }
});
