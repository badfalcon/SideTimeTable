/**
 * google-shim.js - Loaded right after scripts/lp-demo/chrome-shim.js on the
 * "Google connected" test pages (/google/, the panel built without the demo
 * data, and /options/, the settings page). It
 * answers the side panel's messages the way the service worker does with a
 * Google account, from the calendars and events the test gives:
 *
 *   window.__e2eGoogle = { calendars: [...], events: [...], fail: {action: 'error'} }
 *
 * (set before the page loads; see googleSetup() in ../fixtures.js). Events
 * are in the Calendar API's shape with `calendarId`; the shim adds what the
 * service worker adds (calendar name and colours, isOwnedCalendar,
 * isWritableCalendar) and leaves out what it leaves out (cancelled events,
 * ones I declined).
 * Writes change its copy, so the panel sees them when it loads again, and
 * every message is kept in window.__e2eGoogleRequests.
 */
(function () {
    'use strict';

    const setup = window.__e2eGoogle || {};
    const calendars = (setup.calendars || []).map(function (c) { return Object.assign({}, c); });
    let events = (setup.events || []).map(function (e) { return JSON.parse(JSON.stringify(e)); });
    const fail = setup.fail || {};
    const requests = [];
    window.__e2eGoogleRequests = requests;

    const calendarById = function (id) { return calendars.find(function (c) { return c.id === id; }); };
    const writable = function (c) { return !!c && (c.accessRole === 'owner' || c.accessRole === 'writer'); };
    const clone = function (v) { return JSON.parse(JSON.stringify(v)); };

    function sameLocalDay(event, day) {
        const start = event.start && (event.start.dateTime || event.start.date);
        if (!start) return false;
        const d = event.start.dateTime ? new Date(start) : new Date(start + 'T00:00:00');
        return d.toDateString() === day.toDateString();
    }

    function stamped(event) {
        const calendar = calendarById(event.calendarId) || {};
        return Object.assign(clone(event), {
            calendarName: calendar.summary,
            calendarBackgroundColor: calendar.backgroundColor,
            calendarForegroundColor: calendar.foregroundColor,
            isOwnedCalendar: calendar.accessRole === 'owner',
            isWritableCalendar: writable(calendar)
        });
    }

    function eventsFor(targetDate, calendarIds) {
        const day = targetDate ? new Date(targetDate) : new Date();
        return events
            .filter(function (e) { return sameLocalDay(e, day); })
            // As the service worker does: no cancelled events, none I declined
            .filter(function (e) { return e.status !== 'cancelled'; })
            .filter(function (e) {
                return !(e.attendees || []).some(function (a) { return a.self && a.responseStatus === 'declined'; });
            })
            .filter(function (e) { return !calendarIds || calendarIds.indexOf(e.calendarId) !== -1; })
            .map(stamped);
    }

    let nextId = 1;
    function answer(message) {
        const action = message && message.action;
        if (fail[action]) return { success: false, error: fail[action] };
        switch (action) {
            case 'checkGoogleAuth': return { authenticated: true };
            case 'disconnectGoogle':
            case 'resetGoogleAuth':
                return { success: true };
            case 'getCalendarList': return { calendars: clone(calendars), requestId: message.requestId };
            case 'getEvents': return { events: eventsFor(message.targetDate), requestId: message.requestId };
            case 'getEventsForCalendars':
                return { events: eventsFor(message.targetDate, message.calendarIds || []), requestId: message.requestId };
            case 'createEvent': {
                const created = Object.assign(clone(message.event), {
                    id: 'e2e-created-' + nextId++,
                    calendarId: message.calendarId,
                    organizer: { self: true },
                    status: 'confirmed'
                });
                events.push(created);
                return { success: true, event: stamped(created) };
            }
            case 'updateEvent': {
                const event = events.find(function (e) { return e.id === message.eventId; });
                if (!event) return { success: false, error: 'Not Found' };
                Object.assign(event, clone(message.event));
                return { success: true, event: stamped(event) };
            }
            case 'deleteEvent':
                events = events.filter(function (e) { return e.id !== message.eventId; });
                return { success: true };
            case 'respondToEvent': {
                const event = events.find(function (e) { return e.id === message.eventId; });
                const me = event && (event.attendees || []).find(function (a) { return a.self; });
                if (!me) return { success: false, error: 'Not Found' };
                me.responseStatus = message.response;
                return { success: true, event: stamped(event) };
            }
            default: return { success: true };
        }
    }

    // The settings page's shortcut card reads the keyboard shortcut
    chrome.commands = {
        getAll: function (cb) {
            const commands = [{ name: '_execute_action', shortcut: setup.shortcut || 'Ctrl+Shift+S', description: '' }];
            if (typeof cb === 'function') { setTimeout(function () { cb(commands); }, 0); return undefined; }
            return Promise.resolve(commands);
        }
    };

    chrome.runtime.sendMessage = function (message, cb) {
        requests.push(clone(message));
        const reply = Promise.resolve(answer(message));
        if (typeof cb === 'function') { reply.then(cb); return undefined; }
        return reply;
    };

    // Signed in, showing the given calendars (all of them unless the test says)
    chrome.storage.sync.set({
        googleIntegrated: true,
        selectedCalendars: setup.selectedCalendars || calendars.map(function (c) { return c.id; })
    });
})();
