/**
 * chrome-shim.js - Stands in for the chrome.* APIs so the side panel runs as a
 * plain web page: the hands-on demo on the landing page (docs/demo/).
 *
 * Copied to docs/demo/ by scripts/build-lp-demo.js, which also fills in the
 * version below. Loaded before every other script of the page.
 *
 * - storage: in memory, so nothing a visitor does is kept (a reload resets it)
 * - i18n / runtime.getURL: the page's own copy of the message files
 * - runtime.sendMessage: answers like a service worker with no Google account;
 *   the demo build shows the demo data instead of calling Google
 * - alarms, notifications, the toolbar badge: do nothing
 *
 * The page takes ?lang=ja|en and ?theme=dark, and listens for
 * {type: 'sidetimetable-demo', theme: 'light'|'dark'} from the landing page.
 * It tells the parent {type: 'sidetimetable-demo', ready: true} once the
 * timeline shows events.
 */
(function () {
    'use strict';

    const VERSION = '__VERSION__';
    const params = new URLSearchParams(location.search);
    const lang = params.get('lang') === 'en' ? 'en' : 'ja';
    const dark = params.get('theme') === 'dark';

    const clone = function (value) { return value === undefined ? undefined : JSON.parse(JSON.stringify(value)); };
    const done = function (cb, value) {
        if (typeof cb === 'function') { setTimeout(function () { cb(value); }, 0); return undefined; }
        return Promise.resolve(value);
    };
    const noopEvent = { addListener: function () {}, removeListener: function () {}, hasListener: function () { return false; } };

    let changeListeners = [];
    function fireChanged(changes, areaName) {
        if (!Object.keys(changes).length) return;
        changeListeners.forEach(function (fn) {
            try { fn(changes, areaName); } catch (_e) { /* a listener's own error */ }
        });
    }

    function createArea(areaName, initial) {
        const data = initial || {};
        return {
            get: function (keys, cb) {
                if (typeof keys === 'function') { cb = keys; keys = null; }
                let out = {};
                if (keys == null) {
                    out = data;
                } else if (typeof keys === 'string') {
                    if (keys in data) out[keys] = data[keys];
                } else if (Array.isArray(keys)) {
                    keys.forEach(function (k) { if (k in data) out[k] = data[k]; });
                } else {
                    Object.keys(keys).forEach(function (k) { out[k] = k in data ? data[k] : keys[k]; });
                }
                return done(cb, clone(out));
            },
            set: function (items, cb) {
                const changes = {};
                Object.keys(items).forEach(function (k) {
                    changes[k] = { oldValue: clone(data[k]), newValue: clone(items[k]) };
                    data[k] = clone(items[k]);
                });
                fireChanged(changes, areaName);
                return done(cb);
            },
            remove: function (keys, cb) {
                const changes = {};
                [].concat(keys).forEach(function (k) {
                    if (k in data) { changes[k] = { oldValue: data[k] }; delete data[k]; }
                });
                fireChanged(changes, areaName);
                return done(cb);
            },
            clear: function (cb) {
                return this.remove(Object.keys(data), cb);
            },
            getBytesInUse: function (keys, cb) {
                if (typeof keys === 'function') cb = keys;
                return done(cb, 0);
            },
            onChanged: noopEvent
        };
    }

    // Start as someone who has set the extension up and seen this version's
    // news, so the timeline shows straight away.
    const sync = createArea('sync', {
        tutorialCompleted: true,
        initialSetupCompleted: true,
        lastSeenVersion: VERSION,
        whatsNewAutoShow: false,
        language: lang,
        colorTheme: dark ? 'dark' : 'default'
    });
    // Usage stats start empty, so the store-review ask (after days of use) never comes
    const local = createArea('local');

    // What the service worker answers when no Google account is connected.
    function answer(message) {
        switch (message && message.action) {
            case 'checkGoogleAuth': return { authenticated: false };
            case 'getCalendarList': return { calendars: [] };
            default: return { success: true };
        }
    }

    window.chrome = {
        storage: {
            sync: sync,
            local: local,
            session: createArea('session'),
            onChanged: {
                addListener: function (fn) { changeListeners.push(fn); },
                removeListener: function (fn) { changeListeners = changeListeners.filter(function (f) { return f !== fn; }); },
                hasListener: function (fn) { return changeListeners.indexOf(fn) !== -1; }
            }
        },
        i18n: {
            getMessage: function () { return ''; },
            getUILanguage: function () { return lang === 'en' ? 'en-US' : 'ja'; }
        },
        runtime: {
            id: 'sidetimetable-demo',
            lastError: undefined,
            // GitHub Pages leaves out folders that start with "_", so the
            // message files are served from locales/ instead of _locales/.
            getURL: function (p) { return String(p).replace(/^\//, '').replace(/^_locales\//, 'locales/'); },
            getManifest: function () { return { version: VERSION, manifest_version: 3, name: 'SideTimeTable' }; },
            sendMessage: function (message, cb) { return done(cb, answer(message)); },
            onMessage: noopEvent,
            onInstalled: noopEvent,
            openOptionsPage: function () {},
            setUninstallURL: function () {}
        },
        alarms: {
            create: function () {},
            get: function (name, cb) { return done(cb, undefined); },
            getAll: function (cb) { return done(cb, []); },
            clear: function (name, cb) { return done(cb, true); },
            clearAll: function (cb) { return done(cb, true); },
            onAlarm: noopEvent
        },
        notifications: { create: function () {}, clear: function () {}, onClicked: noopEvent },
        action: {
            setBadgeText: function () {}, setBadgeTextColor: function () {},
            setBadgeBackgroundColor: function () {}, setTitle: function () {}
        },
        tabs: { create: function (opts) { if (opts && opts.url) window.open(opts.url, '_blank', 'noopener'); } },
        identity: {}
    };

    // The demo build's demo data, in the page's language, at a fixed noon.
    try {
        localStorage.setItem('sideTimeTableDemo', 'true');
        localStorage.setItem('sideTimeTableDemoLang', lang);
    } catch (_e) { /* storage blocked: ?demo=true in the URL still turns demo mode on */ }

    // Light / dark from the landing page
    window.addEventListener('message', function (e) {
        if (e.origin !== location.origin || !e.data || e.data.type !== 'sidetimetable-demo') return;
        if (e.data.theme !== 'light' && e.data.theme !== 'dark') return;
        sync.set({ colorTheme: e.data.theme === 'dark' ? 'dark' : 'default' }).then(function () {
            const controller = window.sidePanelController;
            if (controller && controller.themeService) controller.themeService.applyTheme();
        });
    });

    // Tell the landing page once there is something to see
    if (window.parent !== window) {
        let tries = 0;
        const timer = setInterval(function () {
            tries++;
            if (document.querySelector('.google-event, .local-event') || tries > 100) {
                clearInterval(timer);
                window.parent.postMessage({ type: 'sidetimetable-demo', ready: true }, location.origin);
            }
        }, 100);
    }
})();
