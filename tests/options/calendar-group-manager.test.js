/**
 * Tests for CalendarGroupManager — group creation / editing flow
 *
 * Behavioral contracts tested:
 * 1. Creating a group from the "Add group" button persists a new group
 * 2. Editing an existing group persists the edited name / calendar list
 * 3. A failed save rolls back and leaves the modal usable for a retry
 * 4. An empty or duplicate name is refused with a message in the modal
 * 5. A failed save tells the person (in the modal, or via onSaveError outside it)
 * 6. The assign popover stays open while groups are checked; the list is
 *    redrawn once, when it closes
 * 7. Moving a group saves the new order, and a failed save puts the old one back
 *
 * The modal DOM is stubbed out (`_buildGroupModal`) so these tests exercise
 * the state wiring — which array the submit handler mutates — without needing
 * a full DOM environment.
 */

import {
    CalendarGroupManager,
    normalizeGroupName,
    validateGroupName,
    moveGroup,
    groupDropIndex
} from '../../src/options/components/calendar/calendar-group-manager.js';
import { loadCalendarGroups } from '../../src/lib/storage/settings-storage.js';

const ALL_CALENDARS = [
    { id: 'primary@example.com', summary: 'Primary', primary: true },
    { id: 'work@example.com', summary: 'Work' },
    { id: 'private@example.com', summary: 'Private' }
];

function makeCheckbox(value, checked) {
    return { value, checked };
}

describe('CalendarGroupManager', () => {
    let manager;
    let callbacks;
    let submitHandler;
    let showError;
    let nameInput;

    beforeEach(() => {
        resetChromeStorage();
        jest.clearAllMocks();

        global.getLocalizedMessage = jest.fn(() => null);
        global.document = {
            activeElement: null,
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
            body: { appendChild: jest.fn() }
        };

        callbacks = {
            setCalendarGroups: jest.fn(),
            setSelectedCalendarIds: jest.fn(),
            onGroupsChanged: jest.fn(),
            onSelectionChanged: jest.fn(),
            onSaveError: jest.fn()
        };
        manager = new CalendarGroupManager(callbacks);

        // Stub the modal DOM; capture the submit handler the manager wires up
        submitHandler = null;
        showError = jest.fn();
        nameInput = { focus: jest.fn() };
        manager._buildGroupModal = jest.fn((editingGroup, allCalendars, onClose, onSubmit) => {
            submitHandler = (name, checkboxes, color) => onSubmit(name, checkboxes, editingGroup, color);
            return {
                overlay: { remove: jest.fn() },
                nameInput,
                keyHandler: jest.fn(),
                showError
            };
        });
    });

    afterEach(() => {
        manager.destroy();
        delete global.document;
        delete global.getLocalizedMessage;
    });

    // ---------------------------------------------------------------
    // SPEC: "Add group" creates and persists a new group
    // Regression: the create path used to receive no group array and threw
    // ---------------------------------------------------------------
    describe('handleAddGroup', () => {
        it('creates a new group and persists it', async () => {
            const calendarGroups = [];

            manager.handleAddGroup(ALL_CALENDARS, calendarGroups);
            await submitHandler('Team', [makeCheckbox('work@example.com', true)]);

            expect(calendarGroups).toHaveLength(1);
            expect(calendarGroups[0]).toMatchObject({
                name: 'Team',
                calendarIds: ['work@example.com'],
                collapsed: false
            });

            const stored = await loadCalendarGroups();
            expect(stored).toHaveLength(1);
            expect(stored[0].name).toBe('Team');
            expect(callbacks.onGroupsChanged).toHaveBeenCalled();
        });

        it('appends to existing groups instead of replacing them', async () => {
            const calendarGroups = [
                { id: 'group_existing', name: 'Existing', calendarIds: [], collapsed: false }
            ];

            manager.handleAddGroup(ALL_CALENDARS, calendarGroups);
            await submitHandler('Second', []);

            expect(calendarGroups.map(g => g.name)).toEqual(['Existing', 'Second']);
        });

        it('refuses an empty name and keeps the modal open', async () => {
            const calendarGroups = [];

            manager.handleAddGroup(ALL_CALENDARS, calendarGroups);
            await submitHandler('   ', []);

            expect(calendarGroups).toHaveLength(0);
            expect(await loadCalendarGroups()).toHaveLength(0);
            expect(showError).toHaveBeenLastCalledWith('Enter a group name.');
            expect(nameInput.focus).toHaveBeenCalled();
            expect(callbacks.onGroupsChanged).not.toHaveBeenCalled();
        });

        it('refuses a name another group already has, ignoring case and spaces', async () => {
            const calendarGroups = [
                { id: 'group_1', name: 'Team', calendarIds: [], collapsed: false }
            ];

            manager.handleAddGroup(ALL_CALENDARS, calendarGroups);
            await submitHandler(' team ', []);

            expect(calendarGroups).toHaveLength(1);
            expect(showError).toHaveBeenLastCalledWith('A group with this name already exists.');
            expect(nameInput.focus).toHaveBeenCalled();
        });

        it('clears the message and saves once the name is fixed', async () => {
            const calendarGroups = [
                { id: 'group_1', name: 'Team', calendarIds: [], collapsed: false }
            ];

            manager.handleAddGroup(ALL_CALENDARS, calendarGroups);
            await submitHandler('Team', []);
            await submitHandler('Team 2', []);

            expect(calendarGroups.map(g => g.name)).toEqual(['Team', 'Team 2']);
            expect(showError).toHaveBeenCalledWith('');
        });

        it('shows a message in the modal when the save fails', async () => {
            const calendarGroups = [];
            const errorSpy = jest.spyOn(console, 'error').mockImplementation();
            const setSpy = jest.spyOn(chrome.storage.sync, 'set');
            setSpy.mockImplementationOnce(() => { throw new Error('quota'); });

            manager.handleAddGroup(ALL_CALENDARS, calendarGroups);
            await submitHandler('Team', []);

            expect(showError).toHaveBeenLastCalledWith('Could not save. Please try again.');
            expect(callbacks.onSaveError).not.toHaveBeenCalled();
            setSpy.mockRestore();
            errorSpy.mockRestore();
        });

        it('allows a retry after a failed save', async () => {
            const calendarGroups = [];
            const errorSpy = jest.spyOn(console, 'error').mockImplementation();
            const setSpy = jest.spyOn(chrome.storage.sync, 'set');
            setSpy.mockImplementationOnce(() => { throw new Error('quota'); });

            manager.handleAddGroup(ALL_CALENDARS, calendarGroups);
            await submitHandler('First try', []);

            // Rolled back — the failed group is not kept
            expect(calendarGroups).toHaveLength(0);

            await submitHandler('Second try', []);

            expect(calendarGroups.map(g => g.name)).toEqual(['Second try']);
            const stored = await loadCalendarGroups();
            expect(stored.map(g => g.name)).toEqual(['Second try']);
            setSpy.mockRestore();
            errorSpy.mockRestore();
        });
    });

    // ---------------------------------------------------------------
    // SPEC: a group's colour (chosen in the dialog) is saved with it
    // ---------------------------------------------------------------
    describe('group colour', () => {
        it('saves the colour chosen for a new group', async () => {
            const calendarGroups = [];
            manager.handleAddGroup(ALL_CALENDARS, calendarGroups);
            await submitHandler('Team', [], 'green');

            expect(calendarGroups[0].color).toBe('green');
            expect((await loadCalendarGroups())[0].color).toBe('green');
        });

        it('saves no colour when "None" is chosen', async () => {
            const calendarGroups = [];
            manager.handleAddGroup(ALL_CALENDARS, calendarGroups);
            await submitHandler('Team', [], null);

            expect(calendarGroups[0]).not.toHaveProperty('color');
        });

        it('changes and removes an existing group\'s colour', async () => {
            const group = { id: 'group_1', name: 'Team', calendarIds: [], collapsed: false, color: 'red' };
            const calendarGroups = [group];

            manager.handleStartRenameGroup('group_1', calendarGroups, ALL_CALENDARS);
            await submitHandler('Team', [], 'blue');
            expect(group.color).toBe('blue');

            manager.handleStartRenameGroup('group_1', calendarGroups, ALL_CALENDARS);
            await submitHandler('Team', [], null);
            expect(group).not.toHaveProperty('color');
            expect((await loadCalendarGroups())[0]).not.toHaveProperty('color');
        });

        it('puts the old colour back when the edit cannot be saved', async () => {
            const group = { id: 'group_1', name: 'Team', calendarIds: [], collapsed: false, color: 'red' };
            const errorSpy = jest.spyOn(console, 'error').mockImplementation();
            const setSpy = jest.spyOn(chrome.storage.sync, 'set');
            setSpy.mockImplementationOnce(() => { throw new Error('quota'); });

            manager.handleStartRenameGroup('group_1', [group], ALL_CALENDARS);
            await submitHandler('Team', [], 'blue');

            expect(group.color).toBe('red');
            setSpy.mockRestore();
            errorSpy.mockRestore();
        });
    });

    // ---------------------------------------------------------------
    // SPEC: editing an existing group persists the change
    // ---------------------------------------------------------------
    describe('handleStartRenameGroup', () => {
        it('updates the existing group in place', async () => {
            const calendarGroups = [
                { id: 'group_1', name: 'Old', calendarIds: ['work@example.com'], collapsed: false }
            ];

            manager.handleStartRenameGroup('group_1', calendarGroups, ALL_CALENDARS);
            await submitHandler('New name', [
                makeCheckbox('work@example.com', false),
                makeCheckbox('private@example.com', true)
            ]);

            expect(calendarGroups).toHaveLength(1);
            expect(calendarGroups[0]).toMatchObject({
                id: 'group_1',
                name: 'New name',
                calendarIds: ['private@example.com']
            });

            const stored = await loadCalendarGroups();
            expect(stored[0].name).toBe('New name');
        });

        it('keeps the same name when only the calendars change', async () => {
            const calendarGroups = [
                { id: 'group_1', name: 'Team', calendarIds: [], collapsed: false }
            ];

            manager.handleStartRenameGroup('group_1', calendarGroups, ALL_CALENDARS);
            await submitHandler('Team', [makeCheckbox('work@example.com', true)]);

            expect(calendarGroups[0].calendarIds).toEqual(['work@example.com']);
            expect(showError).not.toHaveBeenCalledWith('A group with this name already exists.');
        });

        it('refuses renaming to another group\'s name', async () => {
            const calendarGroups = [
                { id: 'group_1', name: 'Team', calendarIds: [], collapsed: false },
                { id: 'group_2', name: 'Family', calendarIds: [], collapsed: false }
            ];

            manager.handleStartRenameGroup('group_2', calendarGroups, ALL_CALENDARS);
            await submitHandler('TEAM', []);

            expect(calendarGroups[1].name).toBe('Family');
            expect(showError).toHaveBeenLastCalledWith('A group with this name already exists.');
        });

        it('rolls back and shows a message when the save fails', async () => {
            const calendarGroups = [
                { id: 'group_1', name: 'Old', calendarIds: [], collapsed: false }
            ];
            const errorSpy = jest.spyOn(console, 'error').mockImplementation();
            const setSpy = jest.spyOn(chrome.storage.sync, 'set');
            setSpy.mockImplementationOnce(() => { throw new Error('quota'); });

            manager.handleStartRenameGroup('group_1', calendarGroups, ALL_CALENDARS);
            await submitHandler('New', []);

            expect(calendarGroups[0].name).toBe('Old');
            expect(showError).toHaveBeenLastCalledWith('Could not save. Please try again.');
            setSpy.mockRestore();
            errorSpy.mockRestore();
        });

        it('does nothing for an unknown group id', () => {
            manager.handleStartRenameGroup('missing', [], ALL_CALENDARS);
            expect(manager._buildGroupModal).not.toHaveBeenCalled();
        });
    });

    // ---------------------------------------------------------------
    // SPEC: the assign popover stays open so several groups can be checked;
    // each check is saved at once, and the list is redrawn when it closes
    // Regression: every check closed the popover
    // ---------------------------------------------------------------
    describe('group assignment popover', () => {
        let popover;

        function makeGroups() {
            return [
                { id: 'group_1', name: 'A', calendarIds: [], collapsed: false },
                { id: 'group_2', name: 'B', calendarIds: [], collapsed: false }
            ];
        }

        beforeEach(() => {
            // Stand in for an open popover (its DOM is not built in this environment)
            popover = { remove: jest.fn() };
            manager._activePopover = popover;
        });

        it('saves each check and keeps the popover open', async () => {
            const calendarGroups = makeGroups();

            await expect(manager.handleCalendarGroupAssignment(
                'work@example.com', 'group_1', true, calendarGroups, ALL_CALENDARS
            )).resolves.toBe(true);
            await manager.handleCalendarGroupAssignment(
                'work@example.com', 'group_2', true, calendarGroups, ALL_CALENDARS
            );

            expect(popover.remove).not.toHaveBeenCalled();
            expect(callbacks.onGroupsChanged).not.toHaveBeenCalled();
            const stored = await loadCalendarGroups();
            expect(stored.map(g => g.calendarIds)).toEqual([['work@example.com'], ['work@example.com']]);
        });

        it('redraws the list once when the popover closes after changes', async () => {
            const calendarGroups = makeGroups();
            await manager.handleCalendarGroupAssignment(
                'work@example.com', 'group_1', true, calendarGroups, ALL_CALENDARS
            );
            await manager.handleCalendarGroupAssignment(
                'work@example.com', 'group_2', true, calendarGroups, ALL_CALENDARS
            );

            manager.closePopover();

            expect(popover.remove).toHaveBeenCalled();
            expect(callbacks.onGroupsChanged).toHaveBeenCalledTimes(1);

            // Closing again does not redraw again
            manager.closePopover();
            expect(callbacks.onGroupsChanged).toHaveBeenCalledTimes(1);
        });

        it('does not redraw when closed without changes', () => {
            manager.closePopover();
            expect(callbacks.onGroupsChanged).not.toHaveBeenCalled();
        });

        it('does not ask for a redraw when the caller redraws anyway', async () => {
            await manager.handleCalendarGroupAssignment(
                'work@example.com', 'group_1', true, makeGroups(), ALL_CALENDARS
            );
            manager.closePopover({ refresh: false });
            expect(callbacks.onGroupsChanged).not.toHaveBeenCalled();
        });

        it('redraws at once when no popover is open', async () => {
            manager._activePopover = null;
            await manager.handleCalendarGroupAssignment(
                'work@example.com', 'group_1', true, makeGroups(), ALL_CALENDARS
            );
            expect(callbacks.onGroupsChanged).toHaveBeenCalledTimes(1);
        });

        it('rolls back a failed save and keeps the popover open', async () => {
            const calendarGroups = makeGroups();
            const errorSpy = jest.spyOn(console, 'error').mockImplementation();
            const setSpy = jest.spyOn(chrome.storage.sync, 'set');
            setSpy.mockImplementationOnce(() => { throw new Error('quota'); });

            await expect(manager.handleCalendarGroupAssignment(
                'work@example.com', 'group_1', true, calendarGroups, ALL_CALENDARS
            )).resolves.toBe(false);

            expect(calendarGroups[0].calendarIds).toEqual([]);
            expect(popover.remove).not.toHaveBeenCalled();

            // Nothing was saved, so closing does not redraw
            manager.closePopover();
            expect(callbacks.onGroupsChanged).not.toHaveBeenCalled();
            setSpy.mockRestore();
            errorSpy.mockRestore();
        });

        it('never assigns the primary calendar', async () => {
            const calendarGroups = makeGroups();
            await expect(manager.handleCalendarGroupAssignment(
                'primary@example.com', 'group_1', true, calendarGroups, ALL_CALENDARS
            )).resolves.toBe(false);
            expect(calendarGroups[0].calendarIds).toEqual([]);
        });
    });

    // ---------------------------------------------------------------
    // SPEC: unchecking a group behaves like the side panel's filter —
    // a calendar shared with another group stays only if that group is
    // fully checked
    // ---------------------------------------------------------------
    describe('handleGroupToggle', () => {
        const calendars = [
            ...ALL_CALENDARS,
            { id: 'shared@example.com', summary: 'Shared' }
        ];
        const groups = [
            { id: 'a', name: 'A', calendarIds: ['work@example.com', 'shared@example.com'] },
            { id: 'b', name: 'B', calendarIds: ['private@example.com', 'shared@example.com'] }
        ];

        it('removes a shared calendar when the other group is only partly checked', async () => {
            await manager.handleGroupToggle('a', false, groups,
                ['primary@example.com', 'work@example.com', 'shared@example.com'], calendars);

            expect(callbacks.setSelectedCalendarIds).toHaveBeenCalledWith(['primary@example.com']);
            expect(callbacks.onSelectionChanged).toHaveBeenCalledWith(['primary@example.com'], {
                addedIds: [],
                removedIds: ['work@example.com', 'shared@example.com']
            });
        });

        it('keeps a shared calendar when the other group is fully checked', async () => {
            await manager.handleGroupToggle('a', false, groups,
                ['work@example.com', 'private@example.com', 'shared@example.com'], calendars);

            expect(callbacks.setSelectedCalendarIds)
                .toHaveBeenCalledWith(['private@example.com', 'shared@example.com']);
        });

        it('checking adds every member of the group', async () => {
            await manager.handleGroupToggle('a', true, groups, ['primary@example.com'], calendars);

            expect(callbacks.setSelectedCalendarIds).toHaveBeenCalledWith(
                ['primary@example.com', 'work@example.com', 'shared@example.com']
            );
        });
    });

    // ---------------------------------------------------------------
    // SPEC: saves outside the modal report failures via onSaveError
    // ---------------------------------------------------------------
    describe('save failures outside the modal', () => {
        let errorSpy;
        let setSpy;

        beforeEach(() => {
            errorSpy = jest.spyOn(console, 'error').mockImplementation();
            setSpy = jest.spyOn(chrome.storage.sync, 'set');
            setSpy.mockImplementationOnce(() => { throw new Error('quota'); });
        });

        afterEach(() => {
            setSpy.mockRestore();
            errorSpy.mockRestore();
        });

        it('reports a failed calendar assignment and rolls it back', async () => {
            const calendarGroups = [
                { id: 'group_1', name: 'Team', calendarIds: [], collapsed: false }
            ];

            await manager.handleCalendarGroupAssignment(
                'work@example.com', 'group_1', true, calendarGroups, ALL_CALENDARS);

            expect(calendarGroups[0].calendarIds).toEqual([]);
            expect(callbacks.onSaveError).toHaveBeenCalledWith('Could not save. Please try again.');
        });

        it('reports a failed delete and restores the group', async () => {
            const calendarGroups = [
                { id: 'group_1', name: 'Team', calendarIds: [], collapsed: false }
            ];
            expect(await manager.handleDeleteGroup('group_1', calendarGroups)).toBe(false);

            expect(callbacks.setCalendarGroups).toHaveBeenLastCalledWith(calendarGroups);
            expect(callbacks.onSaveError).toHaveBeenCalled();
        });

        it('reports a failed group toggle and restores the selection', async () => {
            const calendarGroups = [
                { id: 'group_1', name: 'Team', calendarIds: ['work@example.com'], collapsed: false }
            ];

            await manager.handleGroupToggle(
                'group_1', true, calendarGroups, ['primary@example.com'], ALL_CALENDARS);

            expect(callbacks.setSelectedCalendarIds).toHaveBeenLastCalledWith(['primary@example.com']);
            expect(callbacks.onSaveError).toHaveBeenCalled();
        });
    });

    describe('handleMoveGroup', () => {
        const makeGroups = () => [
            { id: 'a', name: 'A', calendarIds: [], collapsed: false },
            { id: 'b', name: 'B', calendarIds: [], collapsed: true },
            { id: 'c', name: 'C', calendarIds: [], collapsed: false }
        ];

        it('saves the new order and redraws', async () => {
            const calendarGroups = makeGroups();
            const saved = await manager.handleMoveGroup('c', 0, calendarGroups);

            expect(saved).toBe(true);
            expect(callbacks.setCalendarGroups.mock.calls[0][0].map(g => g.id)).toEqual(['c', 'a', 'b']);
            expect(callbacks.onGroupsChanged).toHaveBeenCalledTimes(1);
            expect((await loadCalendarGroups()).map(g => g.id)).toEqual(['c', 'a', 'b']);
            // Each group keeps its own state
            expect((await loadCalendarGroups()).find(g => g.id === 'b').collapsed).toBe(true);
        });

        it('does nothing when the group is already there', async () => {
            const setSpy = jest.spyOn(chrome.storage.sync, 'set');
            expect(await manager.handleMoveGroup('a', 0, makeGroups())).toBe(false);
            expect(await manager.handleMoveGroup('missing', 1, makeGroups())).toBe(false);
            expect(setSpy).not.toHaveBeenCalled();
            expect(callbacks.onGroupsChanged).not.toHaveBeenCalled();
            setSpy.mockRestore();
        });

        it('puts the old order back when the save fails', async () => {
            const calendarGroups = makeGroups();
            const errorSpy = jest.spyOn(console, 'error').mockImplementation();
            const setSpy = jest.spyOn(chrome.storage.sync, 'set');
            setSpy.mockImplementationOnce(() => { throw new Error('quota'); });

            const saved = await manager.handleMoveGroup('a', 2, calendarGroups);

            expect(saved).toBe(false);
            expect(callbacks.setCalendarGroups).toHaveBeenLastCalledWith(calendarGroups);
            expect(calendarGroups.map(g => g.id)).toEqual(['a', 'b', 'c']);
            expect(callbacks.onSaveError).toHaveBeenCalled();
            setSpy.mockRestore();
            errorSpy.mockRestore();
        });

        it('cancels a pending fold save so it cannot write the old order', async () => {
            jest.useFakeTimers();
            try {
                const calendarGroups = makeGroups();
                manager._debouncedSaveGroups(calendarGroups);
                await manager.handleMoveGroup('c', 0, calendarGroups);
                jest.advanceTimersByTime(2000);
                await Promise.resolve();
                expect((await loadCalendarGroups()).map(g => g.id)).toEqual(['c', 'a', 'b']);
            } finally {
                jest.useRealTimers();
            }
        });
    });
});

describe('moveGroup', () => {
    const groups = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
    const ids = (list) => list.map(g => g.id);

    it('moves a group up or down without touching the input', () => {
        expect(ids(moveGroup(groups, 'c', 0))).toEqual(['c', 'a', 'b', 'd']);
        expect(ids(moveGroup(groups, 'a', 2))).toEqual(['b', 'c', 'a', 'd']);
        expect(ids(groups)).toEqual(['a', 'b', 'c', 'd']);
    });

    it('clamps the position to the list', () => {
        expect(ids(moveGroup(groups, 'b', -1))).toEqual(['b', 'a', 'c', 'd']);
        expect(ids(moveGroup(groups, 'b', 99))).toEqual(['a', 'c', 'd', 'b']);
    });

    it('returns null when nothing would change', () => {
        expect(moveGroup(groups, 'a', 0)).toBeNull();
        expect(moveGroup(groups, 'd', 10)).toBeNull();
        expect(moveGroup(groups, 'x', 1)).toBeNull();
        expect(moveGroup(groups, 'a', NaN)).toBeNull();
    });
});

describe('groupDropIndex', () => {
    it('places the group before or after the one it is dropped on', () => {
        // a b c d: drag d onto a's top half -> position 0; a onto d's bottom half -> 3
        expect(groupDropIndex(3, 0, false)).toBe(0);
        expect(groupDropIndex(0, 3, true)).toBe(3);
        // a onto c's top half lands between b and c
        expect(groupDropIndex(0, 2, false)).toBe(1);
    });

    it('stays put when dropped on itself or right beside its place', () => {
        expect(groupDropIndex(1, 1, false)).toBe(1);
        expect(groupDropIndex(1, 1, true)).toBe(1);
        expect(groupDropIndex(1, 0, true)).toBe(1);
        expect(groupDropIndex(1, 2, false)).toBe(1);
    });
});

describe('validateGroupName', () => {
    const groups = [{ id: 'g1', name: 'Team' }, { id: 'g2', name: 'ﾌｧﾐﾘｰ' }];

    it('flags empty and blank names', () => {
        expect(validateGroupName('', groups)).toBe('empty');
        expect(validateGroupName('  　', groups)).toBe('empty');
    });

    it('flags names that only differ in case, spaces or width', () => {
        expect(validateGroupName(' TEAM ', groups)).toBe('duplicate');
        expect(validateGroupName('ファミリー', groups)).toBe('duplicate');
    });

    it('does not compare a group with itself', () => {
        expect(validateGroupName('Team', groups, groups[0])).toBeNull();
    });

    it('accepts a new name', () => {
        expect(validateGroupName('Work', groups)).toBeNull();
        expect(normalizeGroupName(' Ａｂ ')).toBe('ab');
    });
});
