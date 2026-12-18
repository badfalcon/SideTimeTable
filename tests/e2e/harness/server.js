/**
 * server.js - The page the UI tests (tests/e2e/) open: the real side panel,
 * built with the demo data and scripts/lp-demo/chrome-shim.js standing in for
 * chrome.*, served on http://127.0.0.1:<port>/ (E2E_PORT, default 4173).
 *
 * A second page, /google/, is the panel without the demo data, signed in to
 * a Google account that harness/google-shim.js stands in for, and a third,
 * /options/, is the settings page with the same stand-ins.
 *
 * Playwright starts it (playwright.config.js, webServer). It builds the pages
 * fresh from src/ into .e2e-build/ first, unless E2E_SKIP_BUILD=1 (reuse the
 * last build while writing tests that do not change src/).
 */

'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const { buildLpDemo } = require('../../../scripts/build-lp-demo.js');

const ROOT = path.join(__dirname, '..', '..', '..');
const OUT_DIR = path.join(ROOT, '.e2e-build');
const GOOGLE_DIR = path.join(OUT_DIR, 'google');
const OPTIONS_DIR = path.join(OUT_DIR, 'options');
const SRC = (p) => path.join(ROOT, 'src', p);
const PORT = Number(process.env.E2E_PORT) || 4173;

const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.woff2': 'font/woff2',
    '.svg': 'image/svg+xml',
    '.png': 'image/png'
};

function serve() {
    const server = http.createServer((req, res) => {
        const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
        const file = path.join(OUT_DIR, urlPath.endsWith('/') ? urlPath + 'index.html' : urlPath);
        if (!file.startsWith(OUT_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
            res.writeHead(404);
            res.end('Not found');
            return;
        }
        res.writeHead(200, {
            'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
            'Cache-Control': 'no-store'
        });
        fs.createReadStream(file).pipe(res);
    });
    server.listen(PORT, '127.0.0.1', () => {
        console.log(`UI test page on http://127.0.0.1:${PORT}/`);
    });
}

/** The panel without the demo data, with google-shim.js after chrome-shim.js. */
async function buildGooglePage() {
    await buildLpDemo({ outDir: GOOGLE_DIR, mode: 'development', demo: false, quiet: true });
    fs.copyFileSync(path.join(__dirname, 'google-shim.js'), path.join(GOOGLE_DIR, 'google-shim.js'));
    const htmlPath = path.join(GOOGLE_DIR, 'index.html');
    const html = fs.readFileSync(htmlPath, 'utf8');
    const withShim = html.replace(/(<script src="chrome-shim\.js[^"]*"><\/script>)/, '$1\n    <script src="google-shim.js"></script>');
    if (withShim === html) throw new Error('index.html has no chrome-shim.js script: update tests/e2e/harness/server.js');
    fs.writeFileSync(htmlPath, withShim);
}

/** Build the settings page's bundle (no demo data) into a folder. */
function buildOptionsBundle(outDir) {
    const webpack = require('webpack');
    const makeConfig = require(path.join(ROOT, 'webpack.config.js'));
    const config = makeConfig({ demo: false }, { mode: 'development' });
    config.mode = 'development';
    config.devtool = false;
    config.entry = { options: './src/options/options.js' };
    config.context = ROOT;
    config.output = { ...config.output, path: outDir, clean: false };
    // Leave manifest.json alone: this is not an extension build
    config.plugins = config.plugins.filter((p) => p.constructor.name !== 'CopyManifestPlugin');
    return new Promise((resolve, reject) => {
        webpack(config, (err, stats) => {
            if (err) return reject(err);
            if (stats.hasErrors()) return reject(new Error(stats.toString('errors-only')));
            resolve();
        });
    });
}

/** The settings page, with chrome-shim.js and google-shim.js before its scripts. */
async function buildOptionsPage() {
    fs.rmSync(OPTIONS_DIR, { recursive: true, force: true });
    fs.mkdirSync(OPTIONS_DIR, { recursive: true });
    await buildOptionsBundle(OPTIONS_DIR);

    let html = fs.readFileSync(SRC('options/options.html'), 'utf8');
    const swaps = [
        ['href="../vendor/fontawesome/fontawesome.css"', 'href="vendor/fontawesome/fontawesome.css"'],
        ['<script src="../lib/i18n/localize.js"></script>',
            '<script src="chrome-shim.js"></script>\n    <script src="google-shim.js"></script>\n    <script src="localize.js"></script>'],
        ['src="../lib/i18n/locale-utils.js"', 'src="locale-utils.js"'],
        ['src="../../dist/options.bundle.js"', 'src="options.bundle.js"']
    ];
    for (const [from, to] of swaps) {
        if (!html.includes(from)) throw new Error(`options.html no longer has ${from}: update tests/e2e/harness/server.js`);
        html = html.replace(from, to);
    }
    fs.writeFileSync(path.join(OPTIONS_DIR, 'index.html'), html);
    // The stand-ins and the rest as the panel's test page has them
    for (const file of ['chrome-shim.js', 'localize.js', 'locale-utils.js']) {
        fs.copyFileSync(path.join(GOOGLE_DIR, file), path.join(OPTIONS_DIR, file));
    }
    fs.copyFileSync(path.join(__dirname, 'google-shim.js'), path.join(OPTIONS_DIR, 'google-shim.js'));
    for (const css of ['settings-tokens.css', 'options.css', 'google_button.css']) {
        fs.copyFileSync(SRC(`options/${css}`), path.join(OPTIONS_DIR, css));
    }
    fs.cpSync(path.join(GOOGLE_DIR, 'vendor'), path.join(OPTIONS_DIR, 'vendor'), { recursive: true });
    fs.cpSync(path.join(GOOGLE_DIR, 'locales'), path.join(OPTIONS_DIR, 'locales'), { recursive: true });
}

(async () => {
    const built = [OUT_DIR, GOOGLE_DIR, OPTIONS_DIR].every((dir) => fs.existsSync(path.join(dir, 'index.html')));
    if (process.env.E2E_SKIP_BUILD !== '1' || !built) {
        // The demo page first: it clears OUT_DIR, the Google page's parent
        await buildLpDemo({ outDir: OUT_DIR, mode: 'development', quiet: true });
        await buildGooglePage();
        await buildOptionsPage();
    } else {
        // google-shim.js is a test file: always take the current one
        for (const dir of [GOOGLE_DIR, OPTIONS_DIR]) {
            fs.copyFileSync(path.join(__dirname, 'google-shim.js'), path.join(dir, 'google-shim.js'));
        }
    }
    serve();
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
