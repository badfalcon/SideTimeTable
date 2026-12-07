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
 *
 * The modal DOM is stubbed out (`_buildGroupModal`) so these tests exercise
 * the state wiring — which array the submit handler mutates — without needing
 * a full DOM environment.
 */

import {
    CalendarGroupManager,
    normalizeGroupName,
    validateGroupName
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
            submitHandler = (name, checkboxes) => onSubmit(name, checkboxes, editingGroup);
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
            global.confirm = jest.fn(() => true);

            await manager.handleDeleteGroup('group_1', calendarGroups);

            expect(callbacks.setCalendarGroups).toHaveBeenLastCalledWith(calendarGroups);
            expect(callbacks.onSaveError).toHaveBeenCalled();
            delete global.confirm;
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
