/**
 * GoogleCalendarClient - Google Calendar API client
 *
 * Encapsulates all Google Calendar API interactions including
 * authentication, calendar listing, event fetching, and RSVP.
 */
import { StorageHelper } from '../lib/storage/storage-helper.js';
import { isWritableCalendar } from '../lib/google/google-event-utils.js';
import { getAuthToken, removeCachedToken, signOutWebAuth } from './google-auth.js';

const CALENDAR_API_BASE = 'https://www.googleapis.com/calendar/v3';
const CALENDAR_LIST_URL = `${CALENDAR_API_BASE}/users/me/calendarList?maxResults=250`;
// The most events Google gives in one page (default 250), so a day is one request
const EVENTS_PAGE_SIZE = 2500;
// A stop for a list that keeps handing back a next page
const MAX_LIST_PAGES = 20;

// events.insert's sendUpdates values (who Google emails about the change)
export const SEND_UPDATES_VALUES = ['all', 'externalOnly', 'none'];

/**
 * Custom error for authentication failures (token expired, revoked, etc.)
 */
export class AuthenticationError extends Error {
    constructor(message) {
        super(message);
        this.name = 'AuthenticationError';
    }
}

export class GoogleCalendarClient {

    /**
     * Get an OAuth2 auth token (Chrome's sign-in in Google Chrome, a web
     * sign-in elsewhere — see google-auth.js).
     * @param {boolean} interactive - Whether to show a login prompt
     * @returns {Promise<string>} The auth token
     * @private
     */
    async _getAuthToken(interactive = true) {
        try {
            return await getAuthToken(interactive);
        } catch (error) {
            throw new AuthenticationError(error.message || String(error));
        }
    }

    /**
     * Perform an authenticated fetch against the Google Calendar API.
     * @param {string} url - The full URL to fetch
     * @param {Object} [options={}] - Additional fetch options (method, body, etc.)
     * @returns {Promise<Response>} The fetch Response object
     * @private
     */
    async _fetchWithAuth(url, options = {}) {
        const token = await this._getAuthToken(
            options._interactive !== undefined ? options._interactive : false
        );
        const { _interactive, ...fetchOptions } = options;
        const headers = {
            Authorization: 'Bearer ' + token,
            ...(fetchOptions.headers || {})
        };
        return fetch(url, { ...fetchOptions, headers });
    }

    /**
     * Check an API response and throw an appropriate error if not ok.
     * Throws AuthenticationError for 401/403, generic Error otherwise.
     * @param {Response} response - The fetch Response object
     * @param {string} label - A label for error messages (e.g. 'CalendarList API')
     * @private
     */
    async _checkResponse(response, label) {
        if (response.ok) return;
        // Do not log the response body: Google error bodies can echo submitted
        // event fields (PII) and must not reach the production console.
        const msg = `${label} error: ${response.status} ${response.statusText}`;
        if (response.status === 401 || response.status === 403) {
            console.warn(`${label} auth error:`, response.status);
            const authError = new AuthenticationError(msg);
            authError.status = response.status;
            throw authError;
        }
        console.error(`${label} error:`, response.status, response.statusText);
        const error = new Error(msg);
        error.status = response.status;
        throw error;
    }

    /**
     * Read every page of a list request: Google can cut a page short (even
     * one under maxResults) and hands back a nextPageToken for the rest.
     * @param {string} url - The first page's URL (with or without a query)
     * @param {function(string): Promise<Object>} fetchPage - Reads one page's JSON
     * @returns {Promise<Array>} The items of all pages
     * @private
     */
    async _collectPages(url, fetchPage) {
        const items = [];
        let pageToken = null;
        for (let page = 0; page < MAX_LIST_PAGES; page++) {
            const pageUrl = pageToken
                ? `${url}${url.includes('?') ? '&' : '?'}pageToken=${encodeURIComponent(pageToken)}`
                : url;
            const data = await fetchPage(pageUrl);
            items.push(...(data?.items || []));
            pageToken = data?.nextPageToken;
            if (!pageToken) break;
        }
        return items;
    }

    /**
     * Every calendar in the user's calendar list (all pages).
     * @param {boolean} [interactive] - Passed to the token request
     * @returns {Promise<Array>} calendarList entries
     * @private
     */
    async _fetchCalendarListItems(interactive) {
        return this._collectPages(CALENDAR_LIST_URL, async (pageUrl) => {
            const response = await this._fetchWithAuth(pageUrl,
                interactive === undefined ? {} : { _interactive: interactive });
            await this._checkResponse(response, 'CalendarList API');
            return response.json();
        });
    }

    /**
     * Get Google Calendar list
     * @returns {Promise<Array>} A promise that returns the calendar list
     */
    async getCalendarList() {
        const listItems = await this._fetchCalendarListItems();
        const calendars = listItems
            .filter(cal => cal.accessRole && cal.accessRole !== 'none')
            .map(cal => ({
                id: cal.id,
                summary: cal.summary,
                primary: cal.primary || false,
                accessRole: cal.accessRole,
                backgroundColor: cal.backgroundColor,
                foregroundColor: cal.foregroundColor
            }));

        // Auto-select only the primary calendar if no calendars are currently selected
        try {
            const existing = await StorageHelper.get(['selectedCalendars'], { selectedCalendars: [] });
            const existingIds = existing.selectedCalendars || [];
            if (existingIds.length === 0) {
                const primaryCalendar = calendars.find(cal => cal.primary);
                if (primaryCalendar) {
                    await StorageHelper.set({ selectedCalendars: [primaryCalendar.id] });
                }
            }
        } catch (error) {
            console.error('Primary calendar selection setting error:', error);
        }

        return calendars;
    }

    /**
     * Get events from Google Calendar (multi-calendar)
     * @param {Date|null} targetDate - The target date (today if omitted)
     * @returns {Promise<Array>} A promise that returns an array of events
     */
    async getCalendarEvents(targetDate = null) {
        // Get the list of the selected calendars
        const storageData = await StorageHelper.get(['selectedCalendars'], { selectedCalendars: [] });
        const selectedCalendarIds = storageData.selectedCalendars || [];

        if (selectedCalendarIds.length === 0) {
            // Fallback: resolve calendars from the calendarList API
            const allCalendars = await this._fetchCalendarListItems();
            const selectedCalendars = allCalendars.filter(cal => cal.selected);
            const accessibleCalendars = selectedCalendars.filter(cal => cal.accessRole && cal.accessRole !== 'none');

            const calendarsToReturn = [...accessibleCalendars];
            const primaryCalendar = allCalendars.find(cal => cal.primary);

            if (primaryCalendar && !calendarsToReturn.some(cal => cal.id === primaryCalendar.id)) {
                calendarsToReturn.unshift(primaryCalendar);
            }

            const resolvedIds = calendarsToReturn.length === 0
                ? ['primary']
                : calendarsToReturn.map(c => c.id);

            return this._fetchEventsForCalendarIds(targetDate, resolvedIds);
        }

        return this._fetchEventsForCalendarIds(targetDate, selectedCalendarIds);
    }

    /**
     * Get events from specific Google Calendars by their IDs
     * @param {Date|null} targetDate - The target date (today if omitted)
     * @param {Array<string>} calendarIds - The calendar IDs to fetch events from
     * @returns {Promise<Array>} A promise that returns an array of events
     */
    async getCalendarEventsForIds(targetDate, calendarIds) {
        if (!calendarIds || calendarIds.length === 0) return [];
        return this._fetchEventsForCalendarIds(targetDate, calendarIds);
    }

    /**
     * Core logic: fetch events for the given calendar IDs
     * @param {Date|null} targetDate - The target date (today if omitted)
     * @param {Array<string>} calendarIds - The calendar IDs to fetch events from
     * @returns {Promise<Array>} A promise that returns an array of events
     * @private
     */
    async _fetchEventsForCalendarIds(targetDate, calendarIds) {
        if (!calendarIds || calendarIds.length === 0) return [];

        const token = await this._getAuthToken(false);

        // Set the target date range
        const targetDay = targetDate || new Date();
        const startOfDay = new Date(targetDay);
        startOfDay.setHours(0, 0, 0, 0);
        const endOfDay = new Date(targetDay);
        endOfDay.setHours(23, 59, 59, 999);

        // Fetch calendarList once and reuse for color info
        const listData = { items: await this._fetchCalendarListItems(false) };

        // Fetch events from each calendar in parallel
        const baseUrl = `${CALENDAR_API_BASE}/calendars`;

        const fetches = calendarIds.map(calId => {
            const url = `${baseUrl}/${encodeURIComponent(calId)}/events?timeMin=${startOfDay.toISOString()}&timeMax=${endOfDay.toISOString()}&singleEvents=true&orderBy=startTime&maxResults=${EVENTS_PAGE_SIZE}`;
            return this._collectPages(url, pageUrl => fetch(pageUrl, {
                headers: { Authorization: 'Bearer ' + token }
            }).then(res => {
                if (!res.ok) {
                    // For individual calendar errors, just log and skip
                    console.warn(`Failed to get calendar(${calId}): ${res.status} ${res.statusText}`);
                    return { items: [] };
                }
                return res.json();
            }))
            .then(events => {
                // Add the calendar ID to each event
                events.forEach(event => {
                    event.calendarId = calId;
                });
                return { calendarId: calId, events };
            })
            .catch(err => {
                console.warn(`Skip exception when getting calendar(${calId}):`, err);
                return { calendarId: calId, events: [] };
            });
        });

        const resultsPerCalendar = await Promise.all(fetches);

        // Build color map from the already-fetched calendarList data
        try {
            const calendarColors = {};
            const ownedCalendarIds = new Set(
                (listData.items || []).filter(cal => cal.accessRole === 'owner').map(cal => cal.id)
            );
            const writableCalendarIds = new Set(
                (listData.items || []).filter(isWritableCalendar).map(cal => cal.id)
            );
            listData.items?.forEach(cal => {
                calendarColors[cal.id] = {
                    backgroundColor: cal.backgroundColor,
                    foregroundColor: cal.foregroundColor,
                    summary: cal.summary
                };
            });

            // Flatten the results and add the color information
            const allEvents = [];
            resultsPerCalendar.forEach(result => {
                if (result.events) {
                    result.events.forEach(event => {
                        // Skip the cancelled events
                        if (event.status === 'cancelled') {
                            return;
                        }

                        // Skip the declined events
                        if (event.attendees && event.attendees.some(attendee =>
                            attendee.self && attendee.responseStatus === 'declined'
                        )) {
                            return;
                        }

                        const calendarInfo = calendarColors[event.calendarId];
                        if (calendarInfo) {
                            event.calendarBackgroundColor = calendarInfo.backgroundColor;
                            event.calendarForegroundColor = calendarInfo.foregroundColor;
                            event.calendarName = calendarInfo.summary;
                        }
                        event.isOwnedCalendar = ownedCalendarIds.has(event.calendarId);
                        event.isWritableCalendar = writableCalendarIds.has(event.calendarId);
                        allEvents.push(event);
                    });
                }
            });

            return allEvents;
        } catch (colorError) {
            console.warn('Calendar color information acquisition error:', colorError);
            // Return the events even without color information (excluding the cancelled and declined events)
            const merged = resultsPerCalendar.flatMap(r =>
                (r.events || []).filter(event => {
                    // Exclude the cancelled events
                    if (event.status === 'cancelled') {
                        return false;
                    }
                    // Exclude the declined events
                    return !(event.attendees && event.attendees.some(attendee =>
                        attendee.self && attendee.responseStatus === 'declined'
                    ));
                })
            );
            return merged;
        }
    }

    /**
     * Get events from PRIMARY Google Calendar only (for reminders)
     * @param {Date|null} targetDate - The target date (today if omitted)
     * @returns {Promise<Array>} A promise that returns an array of events
     */
    async getPrimaryCalendarEvents(targetDate = null) {
        // Set the target date range
        const targetDay = targetDate || new Date();
        const startOfDay = new Date(targetDay);
        startOfDay.setHours(0, 0, 0, 0);
        const endOfDay = new Date(targetDay);
        endOfDay.setHours(23, 59, 59, 999);

        // Fetch from PRIMARY calendar only
        const url = `${CALENDAR_API_BASE}/calendars/primary/events?timeMin=${startOfDay.toISOString()}&timeMax=${endOfDay.toISOString()}&singleEvents=true&orderBy=startTime&maxResults=${EVENTS_PAGE_SIZE}`;

        const events = await this._collectPages(url, async (pageUrl) => {
            const response = await this._fetchWithAuth(pageUrl, { _interactive: false });
            await this._checkResponse(response, 'Primary calendar API');
            return response.json();
        });

        // Filter out cancelled and declined events
        return events.filter(event => {
            // Skip cancelled events
            if (event.status === 'cancelled') {
                return false;
            }
            // Skip declined events
            return !(event.attendees && event.attendees.some(attendee =>
                attendee.self && attendee.responseStatus === 'declined'
            ));
        });
    }

    /**
     * Check Google account authentication status
     * @returns {Promise<boolean>} A promise that returns the authentication status
     */
    async checkAuth() {
        try {
            const token = await this._getAuthToken(false);
            if (!token) return false;
            // Verify the token is actually valid by making a lightweight API call
            const url = `${CALENDAR_API_BASE}/users/me/calendarList?maxResults=1&fields=kind`;
            const response = await fetch(url, {
                headers: { Authorization: 'Bearer ' + token }
            });
            if (response.status === 401 || response.status === 403) {
                // Token is cached but revoked/expired — clear it
                await removeCachedToken(token);
                return false;
            }
            return response.ok;
        } catch (_error) {
            return false;
        }
    }

    /**
     * Reset the Identity API's state for this extension: every cached
     * OAuth2 token, the account preference and the granted auth flows. For
     * sign-in that keeps failing (Google answering "invalid_request" and
     * the like); the next sign-in starts from scratch.
     * @returns {Promise<void>}
     */
    async resetAuth() {
        // The web sign-in used outside Google Chrome keeps its own token
        await signOutWebAuth();
        return new Promise((resolve, reject) => {
            if (typeof chrome.identity?.clearAllCachedAuthTokens !== 'function') {
                reject(new Error('chrome.identity.clearAllCachedAuthTokens is not available'));
                return;
            }
            chrome.identity.clearAllCachedAuthTokens(() => {
                const error = chrome.runtime.lastError;
                if (error) {
                    reject(new Error(error.message || String(error)));
                } else {
                    resolve();
                }
            });
        });
    }

    /**
     * Respond to a Google Calendar event (accept/decline/tentative)
     * @param {string} calendarId - The calendar ID
     * @param {string} eventId - The event ID
     * @param {string} response - The RSVP response ('accepted', 'declined', 'tentative')
     * @returns {Promise<Object>} The updated event object
     */
    async respondToEvent(calendarId, eventId, response) {
        if (!calendarId || !eventId || !response) {
            throw new Error('Missing required parameters');
        }

        // Validate response status
        const validStatuses = new Set(['accepted', 'declined', 'tentative']);
        if (!validStatuses.has(response)) {
            throw new Error('Invalid response status');
        }

        const baseUrl = `${CALENDAR_API_BASE}/calendars`;
        const eventUrl = `${baseUrl}/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`;

        // First, get the current event to find the self attendee
        const getRes = await this._fetchWithAuth(eventUrl);
        await this._checkResponse(getRes, 'Get Event API');
        const eventData = await getRes.json();

        // Update the self attendee's response status
        const attendees = eventData.attendees || [];
        const selfAttendee = attendees.find(a => a.self);
        if (!selfAttendee) {
            throw new Error('Self attendee not found in event');
        }
        selfAttendee.responseStatus = response;

        // PATCH the event with updated attendees
        const patchRes = await this._fetchWithAuth(eventUrl, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ attendees })
        });

        await this._checkResponse(patchRes, 'Update Event API');

        return await patchRes.json();
    }

    /**
     * Create a new event on a Google Calendar (events.insert)
     * @param {string} calendarId - The target calendar ID (defaults to 'primary')
     * @param {Object} eventResource - The event resource in Google Calendar API format
     *   (must contain summary, start and end)
     * @param {Object} [options]
     * @param {string} [options.sendUpdates] - Who Google emails about the new
     *   event: 'all', 'externalOnly' or 'none'. Omitted, the API sends nothing.
     * @returns {Promise<Object>} The created event object
     */
    async createEvent(calendarId, eventResource, { sendUpdates } = {}) {
        if (!eventResource || !eventResource.summary || !eventResource.start || !eventResource.end) {
            throw new Error('Missing required parameters');
        }
        if (sendUpdates !== undefined && !SEND_UPDATES_VALUES.includes(sendUpdates)) {
            throw new Error('Invalid sendUpdates');
        }

        const targetCalendarId = calendarId || 'primary';
        const params = new URLSearchParams();
        // conferenceData.createRequest (Google Meet) is only honored when the
        // insert is sent with conferenceDataVersion=1.
        if (eventResource.conferenceData) {
            params.set('conferenceDataVersion', '1');
        }
        if (sendUpdates) {
            params.set('sendUpdates', sendUpdates);
        }
        const query = params.toString() ? `?${params}` : '';
        const eventsUrl = `${CALENDAR_API_BASE}/calendars/${encodeURIComponent(targetCalendarId)}/events${query}`;

        const res = await this._fetchWithAuth(eventsUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(eventResource)
        });

        await this._checkResponse(res, 'Insert Event API');

        return await res.json();
    }

    /**
     * Partially update an event on a Google Calendar (events.patch).
     * Only the fields present in `patchResource` are changed; omitted fields
     * keep their current values (so callers must send explicit '' to clear
     * a text field).
     * @param {string} calendarId - The calendar the event lives on
     * @param {string} eventId - The event to update
     * @param {Object} patchResource - The fields to change, in Google Calendar API format
     * @returns {Promise<Object>} The updated event object
     */
    async patchEvent(calendarId, eventId, patchResource) {
        if (!calendarId || !eventId || !patchResource) {
            throw new Error('Missing required parameters');
        }

        const eventUrl = `${CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`;

        const res = await this._fetchWithAuth(eventUrl, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(patchResource)
        });

        await this._checkResponse(res, 'Update Event API');

        return await res.json();
    }

    /**
     * Delete an event from a Google Calendar (events.delete).
     * The API responds 204 No Content, so the body is never parsed.
     * @param {string} calendarId - The calendar the event lives on
     * @param {string} eventId - The event to delete
     * @returns {Promise<void>}
     */
    async deleteEvent(calendarId, eventId) {
        if (!calendarId || !eventId) {
            throw new Error('Missing required parameters');
        }

        const eventUrl = `${CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`;

        const res = await this._fetchWithAuth(eventUrl, {
            method: 'DELETE'
        });

        // 404/410 mean the event is already gone (deleted in another client) —
        // that is the outcome the user wanted, so treat it as success.
        if (res.status === 404 || res.status === 410) {
            return;
        }

        await this._checkResponse(res, 'Delete Event API');
    }
}
