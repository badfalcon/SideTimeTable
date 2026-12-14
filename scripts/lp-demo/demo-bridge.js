/**
 * demo-bridge.js - Bundled ahead of the side panel in the landing page demo
 * (scripts/build-lp-demo.js). Hands chrome-shim.js the demo calendars, which
 * the extension gets from Google through its service worker, so the calendar
 * filter lists the same calendars the demo events come from.
 */
import { getDemoCalendars, getDemoOptionsSettings } from '../../src/lib/demo-data.js';

window.sideTimeTableDemoBridge = {
    getCalendars: getDemoCalendars
};

chrome.storage.sync.set({ selectedCalendars: getDemoOptionsSettings().selectedCalendars });
