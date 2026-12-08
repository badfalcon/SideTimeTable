/**
 * Tests for duplicating an event / moving a local event to Google:
 * the create-form prefill built from an existing event.
 */
import {
    canDuplicateGoogleEvent,
    pickDuplicateCalendarId,
    prefillFromGoogleEvent,
    prefillFromLocalEvent
} from '../../src/lib/event-duplicate.js';

// Local-time RFC 3339 strings, so the expectations hold in any time zone
function at(y, m, d, hh, mm) {
    const date = new Date(y, m - 1, d, hh, mm);
    const off = -date.getTimezoneOffset();
    const sign = off >= 0 ? '+' : '-';
    const pad = (n) => String(Math.abs(n)).padStart(2, '0');
    return `${y}-${pad(m)}-${pad(d)}T${pad(hh)}:${pad(mm)}:00${sign}${pad(Math.trunc(off / 60))}:${pad(off % 60)}`;
}

describe('prefillFromLocalEvent', () => {
    test('copies title, times, description and reminder onto the day viewed', () => {
        const prefill = prefillFromLocalEvent(
            { id: 'local_1', title: 'Write report', description: 'Q4', startTime: '09:00', endTime: '10:30', reminder: false },
            new Date(2026, 11, 8)
        );
        expect(prefill).toEqual({
            title: 'Write report',
            description: 'Q4',
            startTime: '09:00',
            endTime: '10:30',
            reminder: false,
            location: '',
            guests: [],
            addMeet: false,
            date: '2026-12-08'
        });
    });

    test('a recurring occurrence is copied as that one day, without its series', () => {
        const prefill = prefillFromLocalEvent(
            {
                id: 'local_2', title: 'Standup', startTime: '10:00', endTime: '10:15',
                isRecurringInstance: true, instanceDate: '2026-12-09',
                recurrence: { type: 'daily', startDate: '2026-12-01' }
            },
            new Date(2026, 11, 8)
        );
        expect(prefill.date).toBe('2026-12-09');
        expect(prefill).not.toHaveProperty('recurrence');
        expect(prefill.reminder).toBe(true);
    });
});

describe('canDuplicateGoogleEvent', () => {
    const timed = { start: { dateTime: at(2026, 12, 8, 9, 0) }, end: { dateTime: at(2026, 12, 8, 10, 0) } };

    test('a timed event on one day can be copied', () => {
        expect(canDuplicateGoogleEvent(timed)).toBe(true);
    });

    test('all-day, multi-day, absence and working location cannot', () => {
        expect(canDuplicateGoogleEvent({ start: { date: '2026-12-08' }, end: { date: '2026-12-09' } })).toBe(false);
        expect(canDuplicateGoogleEvent({ start: { dateTime: at(2026, 12, 8, 22, 0) }, end: { dateTime: at(2026, 12, 9, 1, 0) } })).toBe(false);
        expect(canDuplicateGoogleEvent({ ...timed, eventType: 'outOfOffice' })).toBe(false);
        expect(canDuplicateGoogleEvent({ ...timed, eventType: 'workingLocation' })).toBe(false);
        expect(canDuplicateGoogleEvent(null)).toBe(false);
    });

    test('a focus-time block can be copied like any event', () => {
        expect(canDuplicateGoogleEvent({ ...timed, eventType: 'focusTime' })).toBe(true);
    });
});

describe('prefillFromGoogleEvent', () => {
    test('copies time, place, description, guests and Meet', () => {
        const prefill = prefillFromGoogleEvent({
            summary: 'Design review',
            description: '<b>Agenda</b>',
            location: 'Room 3',
            start: { dateTime: at(2026, 12, 10, 14, 30) },
            end: { dateTime: at(2026, 12, 10, 15, 15) },
            hangoutLink: 'https://meet.google.com/abc-defg-hij',
            attendees: [
                { email: 'me@example.com', self: true, organizer: true },
                { email: 'dana@example.com', displayName: 'Dana' },
                { email: 'room@resource.calendar.google.com', resource: true },
                { email: 'lee@example.com' }
            ]
        });
        expect(prefill).toEqual({
            title: 'Design review',
            description: '<b>Agenda</b>',
            startTime: '14:30',
            endTime: '15:15',
            reminder: true,
            location: 'Room 3',
            guests: [
                { email: 'dana@example.com', name: 'Dana' },
                { email: 'lee@example.com', name: '' }
            ],
            addMeet: true,
            date: '2026-12-10'
        });
    });

    test('a Meet in conferenceData counts; another provider does not', () => {
        const base = { start: { dateTime: at(2026, 12, 10, 9, 0) }, end: { dateTime: at(2026, 12, 10, 9, 30) } };
        expect(prefillFromGoogleEvent({ ...base, conferenceData: { conferenceSolution: { key: { type: 'hangoutsMeet' } } } }).addMeet).toBe(true);
        expect(prefillFromGoogleEvent({ ...base, conferenceData: { conferenceSolution: { key: { type: 'addOn' } } } }).addMeet).toBe(false);
        expect(prefillFromGoogleEvent(base)).toMatchObject({ title: '', location: '', guests: [], addMeet: false });
    });
});

describe('pickDuplicateCalendarId', () => {
    const writable = [{ id: 'primary@example.com' }, { id: 'team@group.calendar.google.com' }];

    test('the original calendar when the user can write to it', () => {
        expect(pickDuplicateCalendarId({ calendarId: 'team@group.calendar.google.com' }, writable))
            .toBe('team@group.calendar.google.com');
    });

    test('none for a calendar the user cannot write to', () => {
        expect(pickDuplicateCalendarId({ calendarId: 'holidays@group.v.calendar.google.com' }, writable)).toBeNull();
        expect(pickDuplicateCalendarId({}, writable)).toBeNull();
        expect(pickDuplicateCalendarId({ calendarId: 'x' }, null)).toBeNull();
    });
});
