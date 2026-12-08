/**
 * SideTimeTable - Next event
 *
 * Pure functions behind the toolbar icon's badge ("15分" / "15m" until the
 * next event). The service worker gathers today's events, these pick the next
 * one, say what the badge shows and when it next changes, so the badge stays
 * right with the side panel closed and without waking up every minute all day.
 *
 * Entries are plain { start, end, title } with times in epoch milliseconds,
 * so Google events and local events can be mixed and kept in storage.
 */

export const NEXT_EVENT_BADGE = {
    // The badge appears this many minutes before an event starts
    WINDOW_MINUTES: 60,
    // For this long after an event starts it still shows "now" (late joiners)
    STARTED_GRACE_MINUTES: 5,
    // From this many minutes before the start the badge turns red
    URGENT_MINUTES: 5,
    // A zero-length event is treated as this long
    ZERO_DURATION_MINUTES: 15,
    // Badge background colours (chrome.action, not CSS: the toolbar has no theme variables)
    COLORS: {
        NORMAL: '#1a73e8',
        URGENT: '#d93025',
        TEXT: '#ffffff'
    }
};

const MINUTE_MS = 60 * 1000;

// Event types that are not something to attend (same as the reminders')
const NON_MEETING_EVENT_TYPES = ['outOfOffice', 'focusTime', 'workingLocation'];

/**
 * Google Calendar events → entries. All-day events and absences, focus time
 * and working location are left out: the badge is for things to be at.
 * @param {Array<Object>} events
 * @returns {Array<{start: number, end: number, title: string}>}
 */
export function googleEventsToEntries(events) {
    if (!Array.isArray(events)) return [];
    const entries = [];
    for (const event of events) {
        if (!event?.start?.dateTime || NON_MEETING_EVENT_TYPES.includes(event.eventType)) continue;
        const start = new Date(event.start.dateTime).getTime();
        let end = event.end?.dateTime ? new Date(event.end.dateTime).getTime() : start;
        if (!Number.isFinite(start)) continue;
        if (!Number.isFinite(end) || end <= start) {
            end = start + NEXT_EVENT_BADGE.ZERO_DURATION_MINUTES * MINUTE_MS;
        }
        entries.push({ start, end, title: event.summary || '' });
    }
    return entries;
}

/**
 * Local events ("HH:MM" times on one date) → entries.
 * @param {Array<Object>} events - Local and recurring events for the date
 * @param {Date} date - The day they are on
 * @returns {Array<{start: number, end: number, title: string}>}
 */
export function localEventsToEntries(events, date) {
    if (!Array.isArray(events)) return [];
    const at = (hhmm) => {
        const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm || '');
        if (!match) return NaN;
        const d = new Date(date.getFullYear(), date.getMonth(), date.getDate(), Number(match[1]), Number(match[2]));
        return d.getTime();
    };
    const entries = [];
    for (const event of events) {
        const start = at(event?.startTime);
        if (!Number.isFinite(start)) continue;
        let end = at(event.endTime);
        if (!Number.isFinite(end) || end <= start) {
            end = start + NEXT_EVENT_BADGE.ZERO_DURATION_MINUTES * MINUTE_MS;
        }
        entries.push({ start, end, title: event.title || '' });
    }
    return entries;
}

/**
 * The event the badge is about: the earliest one that has not ended and
 * started no more than the grace period ago.
 * @param {Array<{start: number, end: number}>} entries
 * @param {number} nowMs
 * @returns {Object|null}
 */
export function findNextEvent(entries, nowMs) {
    const graceMs = NEXT_EVENT_BADGE.STARTED_GRACE_MINUTES * MINUTE_MS;
    let next = null;
    for (const entry of entries || []) {
        if (entry.end <= nowMs || entry.start <= nowMs - graceMs) continue;
        if (!next || entry.start < next.start) next = entry;
    }
    return next;
}

/**
 * What the badge says about an entry, or null when it says nothing (no next
 * event, or it is more than the window away).
 * @param {Object|null} entry
 * @param {number} nowMs
 * @returns {{minutes: number, started: boolean, urgent: boolean}|null}
 */
export function getBadgeState(entry, nowMs) {
    if (!entry) return null;
    const diff = entry.start - nowMs;
    if (diff <= 0) {
        return { minutes: 0, started: true, urgent: true };
    }
    const minutes = Math.ceil(diff / MINUTE_MS);
    if (minutes > NEXT_EVENT_BADGE.WINDOW_MINUTES) return null;
    return { minutes, started: false, urgent: minutes <= NEXT_EVENT_BADGE.URGENT_MINUTES };
}

/**
 * The badge text for a state.
 * @param {Object|null} state - From getBadgeState()
 * @param {{minutes: string, now: string}} labels - "$1分" / "$1m", and "今" / "now"
 * @returns {string} Empty when there is no badge
 */
export function formatBadgeText(state, labels) {
    if (!state) return '';
    if (state.started) return labels.now;
    return labels.minutes.replace('$1', String(state.minutes));
}

/**
 * When the badge next changes, so the service worker can sleep until then:
 * the next whole minute before the start while it counts down, the end of the
 * "now" period once started, or the moment the next event comes into the
 * window. Null when nothing more happens today.
 * @param {Array<{start: number, end: number}>} entries
 * @param {number} nowMs
 * @returns {number|null}
 */
export function nextBadgeUpdateAt(entries, nowMs) {
    const next = findNextEvent(entries, nowMs);
    const state = getBadgeState(next, nowMs);
    if (state) {
        if (state.started) {
            return Math.min(next.start + NEXT_EVENT_BADGE.STARTED_GRACE_MINUTES * MINUTE_MS, next.end);
        }
        const diff = next.start - nowMs;
        return nowMs + (diff % MINUTE_MS || MINUTE_MS);
    }
    if (!next) return null;
    return next.start - NEXT_EVENT_BADGE.WINDOW_MINUTES * MINUTE_MS;
}
