/**
 * Tests for next-event (the toolbar icon's countdown)
 */
import {
    NEXT_EVENT_BADGE,
    googleEventsToEntries,
    localEventsToEntries,
    findNextEvent,
    getBadgeState,
    formatBadgeText,
    nextBadgeUpdateAt
} from '../../src/lib/next-event.js';

const MIN = 60 * 1000;
const at = (h, m = 0, s = 0) => new Date(2026, 11, 8, h, m, s).getTime();
const entry = (sh, sm, eh, em, title = 'x') => ({ start: at(sh, sm), end: at(eh, em), title });

describe('googleEventsToEntries', () => {
    test('timed events become entries with epoch times and titles', () => {
        const start = new Date(2026, 11, 8, 10, 0).toISOString();
        const end = new Date(2026, 11, 8, 11, 0).toISOString();
        expect(googleEventsToEntries([{ summary: 'Standup', start: { dateTime: start }, end: { dateTime: end } }]))
            .toEqual([{ start: at(10), end: at(11), title: 'Standup' }]);
    });

    test('all-day events, absences, focus time and working location are left out', () => {
        const dt = { dateTime: new Date(2026, 11, 8, 10).toISOString() };
        const events = [
            { start: { date: '2026-12-08' }, end: { date: '2026-12-09' } },
            { eventType: 'outOfOffice', start: dt, end: dt },
            { eventType: 'focusTime', start: dt, end: dt },
            { eventType: 'workingLocation', start: dt, end: dt }
        ];
        expect(googleEventsToEntries(events)).toEqual([]);
    });

    test('a zero-length event lasts the default length', () => {
        const dt = { dateTime: new Date(2026, 11, 8, 10).toISOString() };
        const [e] = googleEventsToEntries([{ start: dt, end: dt }]);
        expect(e.end - e.start).toBe(NEXT_EVENT_BADGE.ZERO_DURATION_MINUTES * MIN);
        expect(e.title).toBe('');
    });

    test('not an array → no entries', () => {
        expect(googleEventsToEntries(null)).toEqual([]);
    });
});

describe('localEventsToEntries', () => {
    test('"HH:MM" times are placed on the given day', () => {
        const day = new Date(2026, 11, 8);
        expect(localEventsToEntries([{ title: 'Lunch', startTime: '12:00', endTime: '13:00' }], day))
            .toEqual([{ start: at(12), end: at(13), title: 'Lunch' }]);
    });

    test('events without a valid start are skipped, a missing end gets the default length', () => {
        const day = new Date(2026, 11, 8);
        const entries = localEventsToEntries([{ title: 'a' }, { title: 'b', startTime: '9:30' }], day);
        expect(entries).toEqual([{ start: at(9, 30), end: at(9, 45), title: 'b' }]);
    });
});

describe('findNextEvent', () => {
    const entries = [entry(9, 0, 10, 0, 'early'), entry(13, 0, 14, 0, 'late'), entry(11, 0, 12, 0, 'mid')];

    test('the earliest event still to start', () => {
        expect(findNextEvent(entries, at(10, 30)).title).toBe('mid');
    });

    test('an event that started within the grace period is still the next one', () => {
        expect(findNextEvent(entries, at(11, 4)).title).toBe('mid');
        expect(findNextEvent(entries, at(11, 5)).title).toBe('late');
    });

    test('nothing left today → null', () => {
        expect(findNextEvent(entries, at(15))).toBeNull();
        expect(findNextEvent([], at(9))).toBeNull();
    });

    test('a short event that ended within the grace period is not next', () => {
        expect(findNextEvent([entry(9, 0, 9, 2)], at(9, 3))).toBeNull();
    });
});

describe('getBadgeState', () => {
    const e = entry(10, 0, 11, 0);

    test('minutes are rounded up', () => {
        expect(getBadgeState(e, at(9, 45, 30))).toEqual({ minutes: 15, started: false, urgent: false });
        expect(getBadgeState(e, at(9, 59, 59)).minutes).toBe(1);
    });

    test('red from the urgent threshold', () => {
        expect(getBadgeState(e, at(9, 55)).urgent).toBe(true);
        expect(getBadgeState(e, at(9, 54)).urgent).toBe(false);
    });

    test('nothing more than the window away', () => {
        expect(getBadgeState(e, at(9, 0))).toEqual({ minutes: 60, started: false, urgent: false });
        expect(getBadgeState(e, at(8, 59))).toBeNull();
    });

    test('started', () => {
        expect(getBadgeState(e, at(10, 0))).toEqual({ minutes: 0, started: true, urgent: true });
    });

    test('no event → null', () => {
        expect(getBadgeState(null, at(10))).toBeNull();
    });
});

describe('formatBadgeText', () => {
    const labels = { minutes: '$1分', now: '今' };
    test('minutes, now, nothing', () => {
        expect(formatBadgeText({ minutes: 15, started: false }, labels)).toBe('15分');
        expect(formatBadgeText({ minutes: 0, started: true }, labels)).toBe('今');
        expect(formatBadgeText(null, labels)).toBe('');
    });
});

describe('nextBadgeUpdateAt', () => {
    test('counting down: when the minute count next drops', () => {
        const entries = [entry(10, 0, 11, 0)];
        expect(nextBadgeUpdateAt(entries, at(9, 45, 30))).toBe(at(9, 46));
        expect(nextBadgeUpdateAt(entries, at(9, 46))).toBe(at(9, 47));
        expect(nextBadgeUpdateAt(entries, at(9, 59, 10))).toBe(at(10, 0));
    });

    test('started: at the end of the grace period, or the end if sooner', () => {
        expect(nextBadgeUpdateAt([entry(10, 0, 11, 0)], at(10, 1))).toBe(at(10, 5));
        expect(nextBadgeUpdateAt([entry(10, 0, 10, 3)], at(10, 1))).toBe(at(10, 3));
    });

    test('next event beyond the window: when it comes into the window', () => {
        expect(nextBadgeUpdateAt([entry(14, 0, 15, 0)], at(9))).toBe(at(13));
    });

    test('nothing more today → null', () => {
        expect(nextBadgeUpdateAt([entry(9, 0, 10, 0)], at(12))).toBeNull();
    });
});
