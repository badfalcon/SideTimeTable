import { ALL_VIEW_ID, selectionForView, activeViewId, groupMemberIds } from '../../../src/lib/google/group-view.js';

const calendars = [
    { id: 'me', primary: true },
    { id: 'a' }, { id: 'b' }, { id: 'c' }
];
const calendarGroups = [
    { id: 'g1', calendarIds: ['a', 'b', 'gone'] },
    { id: 'g2', calendarIds: ['c'] },
    { id: 'empty', calendarIds: ['gone'] }
];

describe('groupMemberIds', () => {
    test('keeps only calendars that exist, once each', () => {
        expect(groupMemberIds({ calendarIds: ['a', 'a', 'gone'] }, calendars)).toEqual(['a']);
    });
});

describe('selectionForView', () => {
    test('All shows every calendar', () => {
        expect(selectionForView(ALL_VIEW_ID, { calendars, calendarGroups })).toEqual(['me', 'a', 'b', 'c']);
    });

    test('a group shows its members and the main calendar', () => {
        expect(selectionForView('g1', { calendars, calendarGroups })).toEqual(['me', 'a', 'b']);
    });

    test('a group holding the main calendar lists it once', () => {
        const groups = [{ id: 'x', calendarIds: ['a', 'me'] }];
        expect(selectionForView('x', { calendars, calendarGroups: groups })).toEqual(['a', 'me']);
    });

    test('an unknown group gives null', () => {
        expect(selectionForView('nope', { calendars, calendarGroups })).toBeNull();
    });
});

describe('activeViewId', () => {
    test('every calendar shown is All', () => {
        expect(activeViewId({ selectedIds: ['me', 'a', 'b', 'c'], calendars, calendarGroups })).toBe(ALL_VIEW_ID);
    });

    test('the main calendar counts as shown even when not stored', () => {
        expect(activeViewId({ selectedIds: ['a', 'b'], calendars, calendarGroups })).toBe('g1');
    });

    test('a group view matches exactly', () => {
        expect(activeViewId({ selectedIds: ['me', 'c'], calendars, calendarGroups })).toBe('g2');
    });

    test('a hand-made selection matches nothing', () => {
        expect(activeViewId({ selectedIds: ['me', 'a'], calendars, calendarGroups })).toBeNull();
    });

    test('ids of calendars that are gone are ignored', () => {
        expect(activeViewId({ selectedIds: ['me', 'c', 'gone'], calendars, calendarGroups })).toBe('g2');
    });

    test('a group with no calendars never matches (only the main calendar shown)', () => {
        expect(activeViewId({ selectedIds: ['me'], calendars, calendarGroups })).toBeNull();
    });

    test('no calendars, no view', () => {
        expect(activeViewId({ selectedIds: [], calendars: [], calendarGroups })).toBeNull();
    });
});
