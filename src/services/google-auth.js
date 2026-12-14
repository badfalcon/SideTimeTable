/**
 * GoogleAuth - OAuth2 access tokens for the Google Calendar API.
 *
 * In Google Chrome, chrome.identity.getAuthToken() signs in through the
 * browser's own Google account support. Other Chromium browsers (Brave,
 * Edge, Opera, Arc, ...) either lack it or fall back to a custom URI
 * scheme flow that Google rejects with "Error 400: invalid_request". There
 * the sign-in runs as a normal web OAuth flow in a browser window
 * (chrome.identity.launchWebAuthFlow) against a "Web application" OAuth
 * client whose redirect URI is https://<extension id>.chromiumapp.org/.
 * That flow returns a short-lived access token (about an hour) and no
 * refresh token; a new one is fetched silently (prompt=none) while the
 * user stays signed in to Google in that browser.
 */
import { GOOGLE_WEB_OAUTH_CLIENT_IDS } from '../lib/constants.js';

const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';

// Storage keys (chrome.storage.local) for the web flow
export const WEB_AUTH_TOKEN_KEY = 'googleWebAuthToken';
export const WEB_AUTH_CONNECTED_KEY = 'googleWebAuthConnected';

// Treat a token as expired a little early, so a request never starts with
// one that runs out on the way
const EXPIRY_MARGIN_MS = 60 * 1000;
const SILENT_FLOW_TIMEOUT_MS = 10 * 1000;

/**
 * Whether this browser is Google Chrome, judged from its brand list
 * (Edge, Brave, Opera and the like name themselves there).
 * @param {Object} [nav] - The navigator to read (for tests)
 * @returns {boolean}
 */
export function isGoogleChrome(nav = globalThis.navigator) {
    const brands = nav?.userAgentData?.brands;
    if (!Array.isArray(brands)) {
        // No brand list (very old Chromium): keep the Chrome sign-in
        return true;
    }
    return brands.some(entry => entry?.brand === 'Google Chrome');
}

/**
 * The web OAuth client ID for this extension build, or null when none is
 * set up (the web flow is then off and every browser uses getAuthToken).
 * @param {string} [extensionId]
 * @returns {string|null}
 */
export function getWebClientId(extensionId = globalThis.chrome?.runtime?.id) {
    return GOOGLE_WEB_OAUTH_CLIENT_IDS[extensionId] || null;
}

/**
 * Whether to sign in with the web flow instead of getAuthToken.
 * @returns {boolean}
 */
export function usesWebAuthFlow() {
    return !isGoogleChrome() && Boolean(getWebClientId())
        && typeof chrome.identity?.launchWebAuthFlow === 'function';
}

/**
 * Build the authorization URL for the implicit (token) flow.
 * @param {Object} params
 * @param {string} params.clientId
 * @param {string} params.redirectUri
 * @param {Array<string>} params.scopes
 * @param {boolean} params.interactive - false asks Google not to show any page
 * @returns {string}
 */
export function buildAuthUrl({ clientId, redirectUri, scopes, interactive }) {
    const params = new URLSearchParams({
        client_id: clientId,
        response_type: 'token',
        redirect_uri: redirectUri,
        scope: scopes.join(' '),
        include_granted_scopes: 'true'
    });
    if (!interactive) {
        params.set('prompt', 'none');
    }
    return `${AUTH_ENDPOINT}?${params.toString()}`;
}

/**
 * Read the token (or error) from the URL the flow redirected to.
 * @param {string} redirectUrl
 * @param {number} [now]
 * @returns {{token: string, expiresAt: number}}
 * @throws {Error} When Google answered with an error or no token
 */
export function parseAuthResponse(redirectUrl, now = Date.now()) {
    const url = new URL(redirectUrl);
    const params = new URLSearchParams(url.hash.replace(/^#/, '') || url.search);
    const error = params.get('error');
    if (error) {
        throw new Error(error);
    }
    const token = params.get('access_token');
    if (!token) {
        throw new Error('No access token in the sign-in response');
    }
    const expiresIn = Number(params.get('expires_in')) || 3600;
    return { token, expiresAt: now + expiresIn * 1000 };
}

function getManifestScopes() {
    return chrome.runtime.getManifest?.()?.oauth2?.scopes || [];
}

function storageGet(keys) {
    return new Promise(resolve => chrome.storage.local.get(keys, resolve));
}

function storageSet(items) {
    return new Promise(resolve => chrome.storage.local.set(items, resolve));
}

function storageRemove(keys) {
    return new Promise(resolve => chrome.storage.local.remove(keys, resolve));
}

function launchWebAuthFlow(url, interactive) {
    const details = { url, interactive };
    if (!interactive) {
        // Google's prompt=none answer may come after a page load; wait for
        // the redirect instead of giving up on the first load
        details.abortOnLoadForNonInteractive = false;
        details.timeoutMsForNonInteractive = SILENT_FLOW_TIMEOUT_MS;
    }
    return new Promise((resolve, reject) => {
        chrome.identity.launchWebAuthFlow(details, (responseUrl) => {
            const error = chrome.runtime.lastError;
            if (error || !responseUrl) {
                reject(new Error(error?.message || 'Sign-in was not completed'));
            } else {
                resolve(responseUrl);
            }
        });
    });
}

function getChromeAuthToken(interactive) {
    return new Promise((resolve, reject) => {
        chrome.identity.getAuthToken({ interactive }, (token) => {
            if (chrome.runtime.lastError || !token) {
                const original = chrome.runtime.lastError || new Error('Failed to get authentication token');
                reject(new Error(original.message || String(original)));
            } else {
                resolve(token);
            }
        });
    });
}

// One web flow at a time: parallel API calls share the same token request
let pendingWebFlow = null;

async function getWebAuthToken(interactive) {
    const stored = await storageGet([WEB_AUTH_TOKEN_KEY, WEB_AUTH_CONNECTED_KEY]);
    const cached = stored[WEB_AUTH_TOKEN_KEY];
    if (cached?.token && cached.expiresAt - EXPIRY_MARGIN_MS > Date.now()) {
        return cached.token;
    }
    // Never signed in (or disconnected): only an explicit sign-in may start one
    if (!interactive && !stored[WEB_AUTH_CONNECTED_KEY]) {
        throw new Error('Not signed in');
    }

    if (!pendingWebFlow) {
        pendingWebFlow = (async () => {
            const url = buildAuthUrl({
                clientId: getWebClientId(),
                redirectUri: chrome.identity.getRedirectURL(),
                scopes: getManifestScopes(),
                interactive
            });
            const responseUrl = await launchWebAuthFlow(url, interactive);
            const result = parseAuthResponse(responseUrl);
            await storageSet({
                [WEB_AUTH_TOKEN_KEY]: result,
                [WEB_AUTH_CONNECTED_KEY]: true
            });
            return result.token;
        })().finally(() => {
            pendingWebFlow = null;
        });
    }
    return pendingWebFlow;
}

/**
 * Get an access token.
 * @param {boolean} interactive - Whether a sign-in window may be shown
 * @returns {Promise<string>}
 * @throws {Error} When no token could be had
 */
export function getAuthToken(interactive) {
    return usesWebAuthFlow() ? getWebAuthToken(interactive) : getChromeAuthToken(interactive);
}

/**
 * Forget a token that Google refused (revoked or expired).
 * @param {string} token
 * @returns {Promise<void>}
 */
export async function removeCachedToken(token) {
    if (usesWebAuthFlow()) {
        const stored = await storageGet([WEB_AUTH_TOKEN_KEY]);
        if (stored[WEB_AUTH_TOKEN_KEY]?.token === token) {
            await storageRemove([WEB_AUTH_TOKEN_KEY]);
        }
        return;
    }
    await new Promise(resolve => chrome.identity.removeCachedAuthToken({ token }, resolve));
}

/**
 * Sign out of the web flow: drop the token and stop silent refreshes.
 * The grant itself is revoked at Google when the token is still at hand.
 * @returns {Promise<void>}
 */
export async function signOutWebAuth() {
    const stored = await storageGet([WEB_AUTH_TOKEN_KEY]);
    const token = stored[WEB_AUTH_TOKEN_KEY]?.token;
    await storageRemove([WEB_AUTH_TOKEN_KEY, WEB_AUTH_CONNECTED_KEY]);
    if (token) {
        try {
            await fetch(`${REVOKE_ENDPOINT}?token=${encodeURIComponent(token)}`, { method: 'POST' });
        } catch (_error) {
            // Signed out locally either way; the grant stays listed at Google
        }
    }
}
