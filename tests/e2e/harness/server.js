/**
 * server.js - The page the UI tests (tests/e2e/) open: the real side panel,
 * built with the demo data and scripts/lp-demo/chrome-shim.js standing in for
 * chrome.*, served on http://127.0.0.1:<port>/ (E2E_PORT, default 4173).
 *
 * A second page, /google/, is the panel without the demo data, signed in to
 * a Google account that harness/google-shim.js stands in for.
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

(async () => {
    const built = fs.existsSync(path.join(OUT_DIR, 'index.html')) && fs.existsSync(path.join(GOOGLE_DIR, 'index.html'));
    if (process.env.E2E_SKIP_BUILD !== '1' || !built) {
        // The demo page first: it clears OUT_DIR, the Google page's parent
        await buildLpDemo({ outDir: OUT_DIR, mode: 'development', quiet: true });
        await buildGooglePage();
    } else {
        // google-shim.js is a test file: always take the current one
        fs.copyFileSync(path.join(__dirname, 'google-shim.js'), path.join(GOOGLE_DIR, 'google-shim.js'));
    }
    serve();
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
