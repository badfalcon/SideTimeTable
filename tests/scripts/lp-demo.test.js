/**
 * The landing page's hands-on demo (docs/demo/, built by
 * scripts/build-lp-demo.js): every file its page loads is there, and it was
 * built for the current version. Rebuild with `npm run build:lp-demo`.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const DEMO = path.join(ROOT, 'docs', 'demo');
const read = (p) => fs.readFileSync(p, 'utf8');

describe('landing page demo (docs/demo/)', () => {
    const html = read(path.join(DEMO, 'index.html'));
    const assets = [...html.matchAll(/(?:src|href)="([^"#]+)"/g)]
        .map((m) => m[1].split('?')[0]);

    test('loads the chrome.* stand-ins before any other script', () => {
        const scripts = [...html.matchAll(/<script src="([^"?]+)/g)].map((m) => m[1]);
        expect(scripts[0]).toBe('chrome-shim.js');
        expect(scripts).toEqual(expect.arrayContaining(['localize.js', 'locale-utils.js', 'side_panel.bundle.js']));
    });

    test('every file the page loads is in the folder', () => {
        expect(assets.length).toBeGreaterThan(0);
        const missing = assets.filter((a) => !fs.existsSync(path.join(DEMO, a)));
        expect(missing).toEqual([]);
    });

    test('has the message files where the stand-in looks for them (not _locales/, which GitHub Pages skips)', () => {
        for (const lang of ['en', 'ja']) {
            expect(fs.existsSync(path.join(DEMO, 'locales', lang, 'messages.json'))).toBe(true);
        }
    });

    test('is built with the demo data', () => {
        // The production stub has no demo scenarios; the demo data does
        expect(read(path.join(DEMO, 'side_panel.bundle.js'))).toContain('sales_team');
    });

    test('is built for the current version (run `npm run build:lp-demo` if this fails)', () => {
        const { version } = JSON.parse(read(path.join(ROOT, 'manifest.prod.json')));
        expect(read(path.join(DEMO, 'chrome-shim.js'))).toContain(`const VERSION = '${version}';`);
        expect(html).toContain(`side_panel.bundle.js?v=${version}`);
    });

    test('is kept out of search results', () => {
        expect(html).toContain('<meta name="robots" content="noindex">');
    });
});

describe('landing page hero embeds the demo', () => {
    test('the Japanese page shows it in Japanese, the English page in English', () => {
        expect(read(path.join(ROOT, 'docs', 'index.html'))).toContain('src="demo/?lang=ja"');
        expect(read(path.join(ROOT, 'docs', 'en', 'index.html'))).toContain('src="../demo/?lang=en"');
    });
});
