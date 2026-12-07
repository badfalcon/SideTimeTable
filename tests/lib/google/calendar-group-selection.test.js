import { toggleGroupSelection } from '../../../src/lib/google/calendar-group-selection.js';

const CALENDARS = [
    { id: 'primary', primary: true },
    { id: 'work' },
    { id: 'family' },
    { id: 'shared' }
];
const GROUP_A = { id: 'a', calendarIds: ['work', 'shared'] };
const GROUP_B = { id: 'b', calendarIds: ['family', 'shared'] };
const GROUPS = [GROUP_A, GROUP_B];

function toggle(group, checked, selectedIds, overrides = {}) {
    return toggleGroupSelection({
        group, checked, selectedIds, calendars: CALENDARS, calendarGroups: GROUPS, ...overrides
    });
}

describe('toggleGroupSelection', () => {
    test('checking adds the members that still exist, once each', () => {
        const group = { id: 'x', calendarIds: ['work', 'shared', 'deleted'] };
        expect(toggle(group, true, ['shared'])).toEqual(['shared', 'work']);
    });

    test('unchecking removes a shared calendar when the other group is only partly checked', () => {
        expect(toggle(GROUP_A, false, ['work', 'shared'])).toEqual([]);
    });

    test('unchecking keeps a shared calendar when the other group is fully checked', () => {
        expect(toggle(GROUP_A, false, ['work', 'family', 'shared'])).toEqual(['family', 'shared']);
    });

    test('a deleted calendar in the other group does not stop it counting as fully checked', () => {
        const groups = [GROUP_A, { id: 'b', calendarIds: ['family', 'shared', 'deleted'] }];
        expect(toggle(GROUP_A, false, ['work', 'family', 'shared'], { calendarGroups: groups }))
            .toEqual(['family', 'shared']);
    });

    test('unchecking never removes the primary calendar or calendars outside the group', () => {
        const group = { id: 'p', calendarIds: ['primary', 'work'] };
        expect(toggle(group, false, ['primary', 'work', 'family'])).toEqual(['primary', 'family']);
    });

    test('does not mutate the input selection', () => {
        const selected = ['work', 'shared'];
        toggle(GROUP_A, false, selected);
        toggle(GROUP_B, true, selected);
        expect(selected).toEqual(['work', 'shared']);
    });
});
