/**
 * Store name and store links: the listing's name carries a few words of what
 * the extension is, and every link to the store says where the visitor came
 * from (utm_source shows up in the Web Store dashboard).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const readJson = (p) => JSON.parse(read(p));

const STORE_LINK = /https:\/\/chromewebstore\.google\.com\/detail\/[^\s"')<>\]]+/g;
const ROOT_PAGES = ['docs/index.html', 'docs/privacy.html'];
const EN_PAGES = ['docs/en/index.html', 'docs/en/privacy.html'];
const LINKED_FILES = [...ROOT_PAGES, ...EN_PAGES, 'README.md'];

const storeLinks = (file) => read(file).match(STORE_LINK) || [];

describe('store listing name', () => {
    test('manifest name is localized', () => {
        const manifest = readJson('manifest.prod.json');
        expect(manifest.name).toBe('__MSG_appName__');
        expect(manifest.short_name).toBe('SideTimeTable');
    });

    test('appName per language', () => {
        const ja = readJson('_locales/ja/messages.json').appName.message;
        const en = readJson('_locales/en/messages.json').appName.message;
        expect(ja).toBe('SideTimeTable - サイドパネルの予定表（Googleカレンダー対応）');
        expect(en).toBe('SideTimeTable - Side Panel Timeline for Google Calendar');
        expect(ja.length).toBeLessThanOrEqual(75);
        expect(en.length).toBeLessThanOrEqual(75);
    });
});

describe('store links', () => {
    test.each(LINKED_FILES)('%s links to the store', (file) => {
        expect(storeLinks(file).length).toBeGreaterThan(0);
    });

    test.each(LINKED_FILES)('store links carry utm_source in %s', (file) => {
        const untagged = storeLinks(file).filter((link) => !link.includes('utm_source='));
        expect(untagged).toEqual([]);
    });

    test.each(LINKED_FILES)('no old store URLs in %s', (file) => {
        expect(read(file)).not.toContain('chrome.google.com/webstore');
    });

    test('English pages use landing_en', () => {
        EN_PAGES.forEach((file) => {
            storeLinks(file).forEach((link) => expect(link).toContain('utm_source=landing_en'));
        });
        ROOT_PAGES.forEach((file) => {
            storeLinks(file).forEach((link) => expect(link).toContain('utm_source=landing_ja'));
        });
    });

    test('README links say they come from GitHub', () => {
        storeLinks('README.md').forEach((link) => expect(link).toContain('utm_source=github'));
    });

    test('release announcement links say which site they were posted on', () => {
        const workflow = read('.github/workflows/release-announce.yml');
        const written = (file) => workflow.split('\n').find((l) => l.includes(`> ${file}`));
        const expected = {
            'link_x_ja.txt': 'utm_source=x', 'link_x_en.txt': 'utm_source=x',
            'link_linkedin.txt': 'utm_source=linkedin',
            'link_reddit_ja.txt': 'utm_source=reddit', 'link_reddit_en.txt': 'utm_source=reddit'
        };
        Object.entries(expected).forEach(([file, utm]) => {
            expect(written(file)).toContain(utm);
            expect(workflow).toContain(`$(cat ${file})`);
        });
        expect(workflow).not.toMatch(/link(_ja|_en)?\.txt/);
    });
});
