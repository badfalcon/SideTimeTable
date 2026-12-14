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
 * The page takes ?lang=ja|en, ?theme=dark and ?scenario=dev_team|sales_team|manager
 * (whose day the demo data shows), and listens for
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
    const SCENARIOS = ['dev_team', 'sales_team', 'manager'];
    const scenario = SCENARIOS.indexOf(params.get('scenario')) !== -1 ? params.get('scenario') : 'dev_team';

    function tellParent(data) {
        if (window.parent === window) return;
        const message = { type: 'sidetimetable-demo' };
        Object.keys(data).forEach(function (k) { message[k] = data[k]; });
        window.parent.postMessage(message, location.origin);
    }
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

    // What the service worker answers: no Google account, but the demo's
    // calendars (from demo-bridge.js) for the calendar filter
    function answer(message) {
        switch (message && message.action) {
            case 'checkGoogleAuth': return { authenticated: false };
            case 'getCalendarList': {
                const bridge = window.sideTimeTableDemoBridge;
                return bridge
                    ? bridge.getCalendars().then(function (calendars) { return { calendars: calendars }; })
                    : { calendars: [] };
            }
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
            sendMessage: function (message, cb) {
                const reply = Promise.resolve(answer(message));
                if (typeof cb === 'function') { reply.then(cb); return undefined; }
                return reply;
            },
            onMessage: noopEvent,
            onInstalled: noopEvent,
            // No settings page in the demo: the landing page says so
            openOptionsPage: function () { tellParent({ notice: 'settings' }); },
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
        // Links out of the demo (the store review page) are not opened
        tabs: { create: function () { tellParent({ notice: 'link' }); return Promise.resolve(); } },
        identity: {}
    };

    // The demo build's demo data, in the page's language, at a fixed noon.
    try {
        localStorage.setItem('sideTimeTableDemo', 'true');
        localStorage.setItem('sideTimeTableDemoLang', lang);
        localStorage.setItem('sideTimeTableDemoScenario', scenario);
    } catch (_e) { /* storage blocked: ?demo=true in the URL still turns demo mode on */ }

    // The landing page's feature list points at parts of the panel: show the
    // part, and outline it for a moment
    const SPOT_CLASS = 'lp-demo-spot';
    function spotlight(el) {
        if (!el) return;
        el.classList.remove(SPOT_CLASS);
        void el.offsetWidth;
        el.classList.add(SPOT_CLASS);
        setTimeout(function () { el.classList.remove(SPOT_CLASS); }, 1800);
    }
    function closeOverlays() {
        // An open event dialog or the calendar filter: both close on Escape
        const target = document.activeElement || document.body;
        target.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        const backdrop = document.querySelector('.timeline-calendar-filter-btn[aria-expanded="true"] ~ .timeline-calendar-filter-backdrop');
        if (backdrop) backdrop.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
    }
    const SHOW = {
        calendar: function () {
            const button = document.querySelector('.timeline-calendar-filter-btn');
            if (!button) return;
            if (button.getAttribute('aria-expanded') !== 'true') button.click();
            setTimeout(function () { spotlight(document.getElementById('timeline-calendar-filter-dropdown')); }, 50);
        },
        timeline: function (controller) {
            if (controller.timelineComponent) controller.timelineComponent.scrollToTime('15:00');
            spotlight(document.querySelector('.side-time-table-events'));
        },
        now: function (controller) {
            if (controller.timelineComponent) controller.timelineComponent.scrollToCurrentTime();
            spotlight(document.querySelector('.current-time-label'));
        },
        local: function () {
            const button = document.getElementById('addLocalEventButton');
            if (button) button.click();
        },
        memo: function () {
            const memo = document.getElementById('memoTextarea');
            const toggle = document.querySelector('.memo-toggle-btn[aria-expanded="false"]');
            if (toggle) toggle.click();
            if (memo) {
                memo.focus({ preventScroll: true });
                spotlight(memo);
            }
        }
    };

    window.addEventListener('message', function (e) {
        if (e.origin !== location.origin || !e.data || e.data.type !== 'sidetimetable-demo') return;
        const controller = window.sidePanelController;
        // Light / dark from the landing page
        if (e.data.theme === 'light' || e.data.theme === 'dark') {
            sync.set({ colorTheme: e.data.theme === 'dark' ? 'dark' : 'default' }).then(function () {
                if (controller && controller.themeService) controller.themeService.applyTheme();
            });
        }
        if (controller && Object.prototype.hasOwnProperty.call(SHOW, e.data.show)) {
            closeOverlays();
            setTimeout(function () { SHOW[e.data.show](controller); }, 60);
        }
    });

    // The demo's meetings, calendars and guests are made up: links out of the
    // panel (join a meeting, open in Google Calendar, mail a guest) do not
    // open, and the landing page says why
    function blockLink(e) {
        const link = e.target && e.target.closest && e.target.closest('a[href]');
        if (!link) return;
        const href = link.getAttribute('href');
        if (!href || href.charAt(0) === '#') return;
        e.preventDefault();
        if (e.type === 'click') tellParent({ notice: 'link' });
    }
    document.addEventListener('click', blockLink, true);
    document.addEventListener('auxclick', blockLink, true);
    window.open = function () {
        tellParent({ notice: 'link' });
        return null;
    };

    // Escape with nothing open in the panel closes the demo, as it does with
    // the focus on the landing page
    function overlayOpen() {
        const modalShown = Array.prototype.some.call(document.querySelectorAll('.modal'), function (m) {
            return m.style.display === 'block';
        });
        let popoverShown = false;
        try { popoverShown = !!document.querySelector(':popover-open'); } catch (_e) { /* no popover API */ }
        return modalShown || popoverShown
            || !!document.querySelector('.timeline-calendar-filter-btn[aria-expanded="true"]');
    }
    window.addEventListener('keydown', function (e) {
        // Only a real key press: closeOverlays() sends its own Escape
        if (e.key !== 'Escape' || !e.isTrusted || overlayOpen()) return;
        tellParent({ escape: true });
    }, true);

    // The outline the landing page's pointers draw
    const spotStyle = document.createElement('style');
    spotStyle.textContent = '.' + SPOT_CLASS + '{outline:2px solid var(--side-calendar-accent-color);'
        + 'outline-offset:2px;animation:lp-demo-spot 1.8s ease-out both}'
        + '@keyframes lp-demo-spot{0%,60%{outline-color:var(--side-calendar-accent-color)}'
        + '100%{outline-color:transparent}}';
    document.head.appendChild(spotStyle);

    // Tell the landing page once there is something to see
    if (window.parent !== window) {
        let tries = 0;
        const timer = setInterval(function () {
            tries++;
            if (document.querySelector('.google-event, .local-event') || tries > 100) {
                clearInterval(timer);
                tellParent({ ready: true });
            }
        }, 100);
    }
})();
