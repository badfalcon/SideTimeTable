/**
 * NextEventBadgeService - The toolbar icon's countdown to the next event
 *
 * Runs in the service worker, so the badge stays current with the side panel
 * closed. Today's events on the primary Google calendar (the user's own, as
 * for the reminders) are kept in local storage, refreshed when the side panel
 * loads today and on the reminder sync alarms; local events are read from
 * storage each time. Other calendars shown in the panel are left out. A single alarm wakes the worker only when
 * the badge text is due to change (see nextBadgeUpdateAt()).
 */
import { StorageHelper } from '../lib/storage/storage-helper.js';
import { getRecurringEventsForDate } from '../lib/storage/event-storage.js';
import { STORAGE_KEYS } from '../lib/constants.js';
import { getFormattedDateFromDate, logError } from '../lib/utils.js';
import {
    NEXT_EVENT_BADGE,
    googleEventsToEntries,
    localEventsToEntries,
    findNextEvent,
    getBadgeState,
    formatBadgeText,
    nextBadgeUpdateAt
} from '../lib/next-event.js';
import { AuthenticationError } from './google-calendar-client.js';

const FALLBACK_MESSAGES = {
    appName: { message: 'SideTimeTable' },
    nextEventBadgeMinutes: { message: '$1m' },
    nextEventBadgeNow: { message: 'now' },
    nextEventTooltip: { message: 'Next: $1 (in $2 min)' },
    nextEventTooltipNow: { message: 'Started: $1' },
    noTitle: { message: 'No title' }
};

export class NextEventBadgeService {
    static ALARM_NAME = 'next_event_badge';
    static CACHE_KEY = 'nextEventBadgeGoogleCache';
    static SETTING_KEY = 'showNextEventBadge';

    /**
     * @param {import('./google-calendar-client.js').GoogleCalendarClient} calendarClient
     */
    constructor(calendarClient) {
        this._calendarClient = calendarClient;
        this._messages = null;
        this._messagesLang = null;
    }

    // A panel that reloads often (date flips, refreshes) fetches at most this often
    static PANEL_REFRESH_MIN_INTERVAL_MS = 60 * 1000;

    /**
     * Keep today's primary-calendar events.
     * @param {Array<Object>} events - Events of the primary calendar
     */
    async cacheGoogleEvents(events) {
        await StorageHelper.setLocal({
            [NextEventBadgeService.CACHE_KEY]: {
                date: getFormattedDateFromDate(new Date()),
                fetchedAt: Date.now(),
                entries: googleEventsToEntries(events)
            }
        });
        await this.update();
    }

    /**
     * The side panel just loaded a day: when it is today, refresh from the
     * primary calendar (not from what the panel loaded, which covers the
     * calendars it shows), unless that was done within the last minute.
     * @param {Date|null} targetDate - The day loaded (null: today)
     */
    async refreshAfterPanelLoad(targetDate = null) {
        const today = getFormattedDateFromDate(new Date());
        if (targetDate && getFormattedDateFromDate(targetDate) !== today) return;
        const stored = await chrome.storage.local.get(NextEventBadgeService.CACHE_KEY);
        const cache = stored[NextEventBadgeService.CACHE_KEY];
        if (cache?.date === today
            && Date.now() - (cache.fetchedAt || 0) < NextEventBadgeService.PANEL_REFRESH_MIN_INTERVAL_MS) {
            return;
        }
        await this.refreshGoogleEvents();
    }

    /**
     * Fetch today's events on the primary Google calendar and update the
     * badge. Quietly does nothing when Google is not connected.
     */
    async refreshGoogleEvents() {
        try {
            const settings = await StorageHelper.get(
                [NextEventBadgeService.SETTING_KEY, 'googleIntegrated'],
                { [NextEventBadgeService.SETTING_KEY]: true, googleIntegrated: false }
            );
            if (settings[NextEventBadgeService.SETTING_KEY] && settings.googleIntegrated) {
                const events = await this._calendarClient.getPrimaryCalendarEvents(new Date());
                await this.cacheGoogleEvents(events);
                return;
            }
        } catch (error) {
            if (!(error instanceof AuthenticationError)) {
                logError('Next event badge refresh', error);
            }
        }
        await this.update();
    }

    /** Forget the cached Google events (Google disconnected). */
    async clearGoogleEvents() {
        await chrome.storage.local.remove(NextEventBadgeService.CACHE_KEY);
        await this.update();
    }

    /**
     * Work out the badge from today's events and show it, then set the alarm
     * for its next change.
     * @param {Date} [now]
     */
    async update(now = new Date()) {
        try {
            const settings = await StorageHelper.get(
                [NextEventBadgeService.SETTING_KEY, 'googleIntegrated', 'language'],
                { [NextEventBadgeService.SETTING_KEY]: true, googleIntegrated: false, language: 'auto' }
            );
            if (!settings[NextEventBadgeService.SETTING_KEY]) {
                await this._clearBadge();
                return;
            }

            const entries = await this._loadTodayEntries(now, settings.googleIntegrated);
            const nowMs = now.getTime();
            const next = findNextEvent(entries, nowMs);
            const state = getBadgeState(next, nowMs);
            const messages = await this._loadMessages(settings.language);
            const msg = (key) => (messages[key] || FALLBACK_MESSAGES[key]).message;

            const text = formatBadgeText(state, {
                minutes: msg('nextEventBadgeMinutes'),
                now: msg('nextEventBadgeNow')
            });
            await chrome.action.setBadgeText({ text });

            if (state) {
                await chrome.action.setBadgeBackgroundColor({
                    color: state.urgent ? NEXT_EVENT_BADGE.COLORS.URGENT : NEXT_EVENT_BADGE.COLORS.NORMAL
                });
                if (chrome.action.setBadgeTextColor) {
                    await chrome.action.setBadgeTextColor({ color: NEXT_EVENT_BADGE.COLORS.TEXT });
                }
                const title = next.title || msg('noTitle');
                const tooltip = state.started
                    ? msg('nextEventTooltipNow').replace('$1', title)
                    : msg('nextEventTooltip').replace('$1', title).replace('$2', String(state.minutes));
                await chrome.action.setTitle({ title: tooltip });
            } else {
                await chrome.action.setTitle({ title: msg('appName') });
            }

            await this._scheduleNextUpdate(entries, now);
        } catch (error) {
            logError('Next event badge update', error);
        }
    }

    /**
     * Today's Google (cached) and local events as entries.
     * @private
     */
    async _loadTodayEntries(now, googleIntegrated) {
        const dateStr = getFormattedDateFromDate(now);
        const localKey = `${STORAGE_KEYS.LOCAL_EVENTS_PREFIX}${dateStr}`;
        const stored = await chrome.storage.local.get([localKey, NextEventBadgeService.CACHE_KEY]);

        const cache = stored[NextEventBadgeService.CACHE_KEY];
        const googleEntries = googleIntegrated && cache?.date === dateStr ? cache.entries || [] : [];

        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const recurring = await getRecurringEventsForDate(today).catch(() => []);
        const localEntries = localEventsToEntries([...recurring, ...(stored[localKey] || [])], today);
        return [...googleEntries, ...localEntries];
    }

    /**
     * Wake up when the badge next changes, or at the start of tomorrow.
     * @private
     */
    async _scheduleNextUpdate(entries, now) {
        const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
        const at = nextBadgeUpdateAt(entries, now.getTime());
        const when = Math.min(at ?? Infinity, tomorrow.getTime());
        // chrome.alarms.create replaces the alarm of the same name
        await chrome.alarms.create(NextEventBadgeService.ALARM_NAME, { when });
    }

    /** @private */
    async _clearBadge() {
        await chrome.action.setBadgeText({ text: '' });
        const messages = await this._loadMessages('auto');
        await chrome.action.setTitle({ title: (messages.appName || FALLBACK_MESSAGES.appName).message });
        await chrome.alarms.clear(NextEventBadgeService.ALARM_NAME);
    }

    /**
     * The messages in the extension's language (the setting, not Chrome's:
     * chrome.i18n only knows Chrome's language).
     * @param {string} languageSetting - auto / en / ja
     * @returns {Promise<Object>}
     * @private
     */
    async _loadMessages(languageSetting) {
        let lang = languageSetting;
        if (lang !== 'en' && lang !== 'ja') {
            lang = chrome.i18n.getUILanguage().toLowerCase().startsWith('ja') ? 'ja' : 'en';
        }
        if (this._messages && this._messagesLang === lang) return this._messages;
        try {
            const response = await fetch(chrome.runtime.getURL(`/_locales/${lang}/messages.json`));
            this._messages = await response.json();
            this._messagesLang = lang;
        } catch {
            return FALLBACK_MESSAGES;
        }
        return this._messages;
    }
}
