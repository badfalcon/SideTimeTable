/**
 * Duplicating an event, and moving a local event to Google Calendar.
 *
 * Both open the create dialog filled in from an existing event. These pure
 * functions turn a local or Google event into that "prefill": what the form
 * shows, on which day, and which save destination it starts on.
 */

/**
 * "YYYY-MM-DD" for a Date, in local time.
 * @param {Date} date
 * @returns {string}
 */
function toYmd(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

/**
 * "HH:MM" for a Date, in local time.
 * @param {Date} date
 * @returns {string}
 */
function toHm(date) {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/**
 * The form contents for a copy of a local event. A recurring event is copied
 * as the one occurrence on the day it was opened from, so the copy never
 * starts a second series.
 * @param {Object} event - A local event (or recurring instance)
 * @param {Date} date - The day it was opened on
 * @returns {Object} prefill
 */
export function prefillFromLocalEvent(event, date) {
    return {
        title: event.title || '',
        description: event.description || '',
        startTime: event.startTime || '',
        endTime: event.endTime || '',
        reminder: event.reminder !== false,
        location: '',
        guests: [],
        addMeet: false,
        date: event.instanceDate || toYmd(date)
    };
}

/**
 * Whether a Google event can be copied with the create dialog: a timed event
 * that starts and ends on the same day. An absence or working location has a
 * shape the create form only partly covers, and an all-day or multi-day event
 * has no single start and end time to put in it.
 * @param {Object} event - A Google Calendar event
 * @returns {boolean}
 */
export function canDuplicateGoogleEvent(event) {
    if (!event || !event.start?.dateTime || !event.end?.dateTime) return false;
    if (event.eventType === 'outOfOffice' || event.eventType === 'workingLocation') return false;
    const start = new Date(event.start.dateTime);
    const end = new Date(event.end.dateTime);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return false;
    return toYmd(start) === toYmd(end);
}

/**
 * Whether the event has a Google Meet of its own (so the copy gets a new one).
 * @param {Object} event
 * @returns {boolean}
 */
function hasGoogleMeet(event) {
    if (event.hangoutLink) return true;
    const solution = event.conferenceData?.conferenceSolution?.key?.type;
    return solution === 'hangoutsMeet';
}

/**
 * The form contents for a copy of a Google event: its title, time, place,
 * description, guests and whether it has a Meet. The user themselves and
 * rooms are left out of the guests (Google adds the organizer itself, and a
 * room booking is not something to copy without asking).
 * @param {Object} event - A Google Calendar event (canDuplicateGoogleEvent)
 * @returns {Object} prefill
 */
export function prefillFromGoogleEvent(event) {
    const start = new Date(event.start.dateTime);
    const end = new Date(event.end.dateTime);
    const guests = (event.attendees || [])
        .filter(a => a && a.email && !a.self && !a.resource)
        .map(a => ({ email: a.email, name: a.displayName || '' }));

    return {
        title: event.summary || '',
        description: event.description || '',
        startTime: toHm(start),
        endTime: toHm(end),
        reminder: true,
        location: event.location || '',
        guests,
        addMeet: hasGoogleMeet(event),
        date: toYmd(start)
    };
}

/**
 * The calendar a Google copy goes to: the original's when the user can write
 * to it (and it is shown), otherwise none — the picker's own default applies.
 * @param {Object} event
 * @param {Array<{id: string}>} writableCalendars
 * @returns {string|null}
 */
export function pickDuplicateCalendarId(event, writableCalendars) {
    const id = event?.calendarId;
    if (!id || !Array.isArray(writableCalendars)) return null;
    return writableCalendars.some(cal => cal.id === id) ? id : null;
}
