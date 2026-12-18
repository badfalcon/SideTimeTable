/**
 * server.js - The page the UI tests (tests/e2e/) open: the real side panel,
 * built with the demo data and scripts/lp-demo/chrome-shim.js standing in for
 * chrome.*, served on http://127.0.0.1:<port>/ (E2E_PORT, default 4173).
 *
 * Playwright starts it (playwright.config.js, webServer). It builds the page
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

(async () => {
    const skip = process.env.E2E_SKIP_BUILD === '1' && fs.existsSync(path.join(OUT_DIR, 'index.html'));
    if (!skip) await buildLpDemo({ outDir: OUT_DIR, mode: 'development', quiet: true });
    serve();
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
