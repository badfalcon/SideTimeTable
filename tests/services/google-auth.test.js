import {
    buildAuthUrl,
    getAuthToken,
    getWebClientId,
    isGoogleChrome,
    parseAuthResponse,
    signOutWebAuth,
    WEB_AUTH_CONNECTED_KEY,
    WEB_AUTH_TOKEN_KEY
} from '../../src/services/google-auth.js';
import { GOOGLE_WEB_OAUTH_CLIENT_IDS } from '../../src/lib/constants.js';

const brands = (...names) => ({ userAgentData: { brands: names.map(brand => ({ brand, version: '131' })) } });

// ---------------------------------------------------------------
// SPEC: Which sign-in a browser gets
// - Google Chrome keeps chrome.identity.getAuthToken
// - Other Chromium browsers (Brave, Edge, ...) use the web flow, because
//   Google rejects their getAuthToken with "Error 400: invalid_request"
// ---------------------------------------------------------------
describe('SPEC: isGoogleChrome', () => {
    test('Google Chrome is recognised by its brand', () => {
        expect(isGoogleChrome(brands('Google Chrome', 'Chromium', 'Not_A Brand'))).toBe(true);
    });

    test('Brave, Edge and plain Chromium are not Google Chrome', () => {
        expect(isGoogleChrome(brands('Brave', 'Chromium', 'Not_A Brand'))).toBe(false);
        expect(isGoogleChrome(brands('Microsoft Edge', 'Chromium', 'Not_A Brand'))).toBe(false);
        expect(isGoogleChrome(brands('Chromium', 'Not_A Brand'))).toBe(false);
    });

    test('without a brand list the Chrome sign-in is kept', () => {
        expect(isGoogleChrome({})).toBe(true);
    });
});

describe('SPEC: getWebClientId', () => {
    test('an extension ID with no client set up has none', () => {
        expect(getWebClientId('unknown-extension-id')).toBeNull();
    });

    test('the store and development builds both have an entry', () => {
        expect(Object.keys(GOOGLE_WEB_OAUTH_CLIENT_IDS)).toEqual(expect.arrayContaining([
            'pnknjjpncnciijkpdfgfiikmhlmamaid',
            'bedfejojgkcepnocfhogadlhbojefood'
        ]));
    });
});

describe('SPEC: buildAuthUrl', () => {
    const base = {
        clientId: 'web-client.apps.googleusercontent.com',
        redirectUri: 'https://abc.chromiumapp.org/',
        scopes: ['scope-a', 'scope-b']
    };

    test('asks for a token for the given client, redirect and scopes', () => {
        const url = new URL(buildAuthUrl({ ...base, interactive: true }));
        expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
        expect(url.searchParams.get('client_id')).toBe(base.clientId);
        expect(url.searchParams.get('response_type')).toBe('token');
        expect(url.searchParams.get('redirect_uri')).toBe(base.redirectUri);
        expect(url.searchParams.get('scope')).toBe('scope-a scope-b');
        expect(url.searchParams.has('prompt')).toBe(false);
    });

    test('a silent refresh asks Google to show nothing', () => {
        const url = new URL(buildAuthUrl({ ...base, interactive: false }));
        expect(url.searchParams.get('prompt')).toBe('none');
    });
});

describe('SPEC: parseAuthResponse', () => {
    test('reads the token and when it expires from the fragment', () => {
        const result = parseAuthResponse(
            'https://abc.chromiumapp.org/#access_token=tok123&token_type=Bearer&expires_in=3599',
            1000
        );
        expect(result).toEqual({ token: 'tok123', expiresAt: 1000 + 3599 * 1000 });
    });

    test('an error answer throws with Google\'s error code', () => {
        expect(() => parseAuthResponse('https://abc.chromiumapp.org/#error=interaction_required'))
            .toThrow('interaction_required');
        expect(() => parseAuthResponse('https://abc.chromiumapp.org/?error=access_denied'))
            .toThrow('access_denied');
    });

    test('an answer with no token throws', () => {
        expect(() => parseAuthResponse('https://abc.chromiumapp.org/')).toThrow();
    });
});

// ---------------------------------------------------------------
// SPEC: getAuthToken outside Google Chrome
// ---------------------------------------------------------------
describe('SPEC: getAuthToken with the web flow', () => {
    const EXT_ID = 'test-web-ext';
    let originalNavigator;

    beforeEach(() => {
        GOOGLE_WEB_OAUTH_CLIENT_IDS[EXT_ID] = 'web-client.apps.googleusercontent.com';
        chrome.runtime.id = EXT_ID;
        chrome.runtime.getManifest = () => ({ oauth2: { scopes: ['scope-a'] } });
        chrome.identity.getRedirectURL = () => 'https://test-web-ext.chromiumapp.org/';
        chrome.identity.launchWebAuthFlow = jest.fn((details, callback) => {
            callback('https://test-web-ext.chromiumapp.org/#access_token=fresh&expires_in=3600');
        });
        originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
        Object.defineProperty(globalThis, 'navigator', {
            value: brands('Brave', 'Chromium'),
            configurable: true
        });
        return new Promise(resolve => chrome.storage.local.remove(
            [WEB_AUTH_TOKEN_KEY, WEB_AUTH_CONNECTED_KEY], resolve));
    });

    afterEach(() => {
        delete GOOGLE_WEB_OAUTH_CLIENT_IDS[EXT_ID];
        delete chrome.runtime.id;
        delete chrome.identity.launchWebAuthFlow;
        if (originalNavigator) {
            Object.defineProperty(globalThis, 'navigator', originalNavigator);
        }
    });

    test('an interactive sign-in opens the web flow and keeps the token', async () => {
        await expect(getAuthToken(true)).resolves.toBe('fresh');
        expect(chrome.identity.launchWebAuthFlow).toHaveBeenCalledTimes(1);
        expect(chrome.identity.launchWebAuthFlow.mock.calls[0][0].interactive).toBe(true);

        // The kept token is reused without another flow
        await expect(getAuthToken(false)).resolves.toBe('fresh');
        expect(chrome.identity.launchWebAuthFlow).toHaveBeenCalledTimes(1);
    });

    test('a background call never starts a sign-in for someone who has not signed in', async () => {
        await expect(getAuthToken(false)).rejects.toThrow();
        expect(chrome.identity.launchWebAuthFlow).not.toHaveBeenCalled();
    });

    test('an expired token is renewed silently after a sign-in', async () => {
        await new Promise(resolve => chrome.storage.local.set({
            [WEB_AUTH_TOKEN_KEY]: { token: 'old', expiresAt: Date.now() - 1000 },
            [WEB_AUTH_CONNECTED_KEY]: true
        }, resolve));

        await expect(getAuthToken(false)).resolves.toBe('fresh');
        const details = chrome.identity.launchWebAuthFlow.mock.calls[0][0];
        expect(details.interactive).toBe(false);
        expect(new URL(details.url).searchParams.get('prompt')).toBe('none');
    });

    test('parallel calls share one sign-in window', async () => {
        await Promise.all([getAuthToken(true), getAuthToken(true), getAuthToken(true)]);
        expect(chrome.identity.launchWebAuthFlow).toHaveBeenCalledTimes(1);
    });

    test('signing out stops silent renewals', async () => {
        global.fetch = jest.fn().mockResolvedValue({ ok: true });
        await getAuthToken(true);
        await signOutWebAuth();

        expect(global.fetch).toHaveBeenCalledWith(
            expect.stringContaining('https://oauth2.googleapis.com/revoke?token=fresh'),
            expect.objectContaining({ method: 'POST' })
        );
        await expect(getAuthToken(false)).rejects.toThrow();
    });
});

describe('SPEC: getAuthToken in Google Chrome', () => {
    test('uses chrome.identity.getAuthToken', async () => {
        chrome.identity.getAuthToken.mockClear();
        await expect(getAuthToken(false)).resolves.toBe('mock-token');
        expect(chrome.identity.getAuthToken).toHaveBeenCalledWith({ interactive: false }, expect.any(Function));
    });
});
