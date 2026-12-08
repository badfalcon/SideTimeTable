/**
 * CalendarGroupManager - Group CRUD operations, modal, and popover management
 *
 * Extracted from CalendarManagementCard to handle all group-related business
 * logic independently from the card UI lifecycle.
 *
 * Read-side state (calendarGroups, selectedCalendarIds, allCalendars) is
 * passed directly to methods as parameters. The manager only retains
 * setter/event callbacks for propagating mutations back to the parent.
 */

import { logError } from '../../../lib/utils.js';
import { saveCalendarGroups, saveSelectedCalendars } from '../../../lib/storage/settings-storage.js';
import { calendarMatchesSearch } from '../../../lib/google/calendar-search.js';
import { toggleGroupSelection } from '../../../lib/google/calendar-group-selection.js';
import { isGroupColorId, suggestGroupColor } from '../../../lib/google/group-colors.js';
import { createGroupColorPicker } from './group-color-picker.js';

/** Longest group name the modal accepts (matches the input's maxlength) */
const MAX_GROUP_NAME_LENGTH = 50;

/**
 * Compare group names the way a person reads them: ignoring surrounding
 * spaces, letter case and full-width/half-width differences.
 * @param {string} name
 * @returns {string}
 */
export function normalizeGroupName(name) {
    return String(name || '').normalize('NFKC').trim().toLowerCase();
}

/**
 * Why a group name cannot be saved, or null when it can.
 * @param {string} name - The name as typed
 * @param {Array} calendarGroups - Existing groups
 * @param {Object|null} editingGroup - The group being edited (not compared with itself)
 * @returns {'empty'|'duplicate'|null}
 */
export function validateGroupName(name, calendarGroups, editingGroup = null) {
    const normalized = normalizeGroupName(String(name || '').slice(0, MAX_GROUP_NAME_LENGTH));
    if (!normalized) return 'empty';
    const taken = calendarGroups.some(group =>
        group !== editingGroup && normalizeGroupName(group.name) === normalized
    );
    return taken ? 'duplicate' : null;
}

/**
 * The groups with one moved to a new position (the others keep their order).
 * @param {Array} calendarGroups
 * @param {string} groupId - The group to move
 * @param {number} toIndex - Its position afterwards (clamped to the list)
 * @returns {Array|null} A new array, or null when nothing would change
 */
export function moveGroup(calendarGroups, groupId, toIndex) {
    const fromIndex = calendarGroups.findIndex(g => g.id === groupId);
    if (fromIndex === -1 || !Number.isFinite(toIndex)) return null;
    const target = Math.max(0, Math.min(calendarGroups.length - 1, Math.trunc(toIndex)));
    if (target === fromIndex) return null;
    const next = [...calendarGroups];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(target, 0, moved);
    return next;
}

/**
 * The position a dragged group ends up at when dropped before or after another.
 * @param {number} fromIndex - The dragged group's position now
 * @param {number} targetIndex - The group it is dropped on
 * @param {boolean} after - Dropped below that group's middle
 * @returns {number} Its position afterwards (fromIndex when it would not move)
 */
export function groupDropIndex(fromIndex, targetIndex, after) {
    const toIndex = after ? targetIndex + 1 : targetIndex;
    return fromIndex < toIndex ? toIndex - 1 : toIndex;
}

export class CalendarGroupManager {
    /**
     * @param {Object} options
     * @param {Function} options.setCalendarGroups - Sets calendarGroups array on the parent
     * @param {Function} options.setSelectedCalendarIds - Sets selectedCalendarIds on the parent
     * @param {Function} options.onGroupsChanged - Called after group changes (triggers render)
     * @param {Function} options.onSelectionChanged - Called after selection changes with diff
     * @param {Function} [options.onSaveError] - Called with a message to show when a save
     *   outside the group modal fails (the change has already been rolled back)
     */
    constructor(options) {
        this._setCalendarGroups = options.setCalendarGroups;
        this._setSelectedCalendarIds = options.setSelectedCalendarIds;
        this._onGroupsChanged = options.onGroupsChanged;
        this._onSelectionChanged = options.onSelectionChanged;
        this._onSaveError = options.onSaveError || null;

        // Active popover reference
        this._activePopover = null;
        this._popoverCloseHandler = null;
        this._popoverKeyHandler = null;
        this._popoverTimerId = null;
        // Assignments saved while the popover is open; the list is redrawn when it closes
        this._popoverHasChanges = false;

        // Debounced save for collapse state
        this._collapseSaveTimer = null;

        // Create-group modal references
        this._createGroupModalOverlay = null;
        this._createGroupModalKeyHandler = null;
        this._isSubmittingGroup = false;
        this._groupModalTrigger = null;
        this._groupModalNameInput = null;
        this._groupModalShowError = null;
    }

    /**
     * Tell the person a save failed (outside the group modal)
     * @private
     */
    _reportSaveError() {
        if (this._onSaveError) {
            this._onSaveError(window.getLocalizedMessage('groupSaveFailed')
                || 'Could not save. Please try again.');
        }
    }

    /**
     * Show a message under the group name in the open modal
     * @param {string} message
     * @param {boolean} focusName - Move focus back to the name field
     * @private
     */
    _showGroupModalError(message, focusName) {
        if (this._groupModalShowError) this._groupModalShowError(message);
        if (focusName && this._groupModalNameInput) this._groupModalNameInput.focus();
    }

    destroy() {
        this.closePopover({ refresh: false });
        this.closeGroupModal();
        if (this._collapseSaveTimer) {
            clearTimeout(this._collapseSaveTimer);
            this._collapseSaveTimer = null;
        }
    }

    /**
     * Show group assignment popover for a calendar
     */
    showGroupAssignPopover(calendarId, anchorElement, calendarGroups, allCalendars) {
        // Closing a popover with saved changes redraws the list, which replaces the anchor
        const anchorGroupId = this._findSectionGroupId(anchorElement);
        this.closePopover();
        if (!anchorElement.isConnected) {
            anchorElement = this._findAssignButton(calendarId, anchorGroupId);
            if (!anchorElement) return;
        }

        const popover = document.createElement('div');
        popover.className = 'calendar-group-assign-popover';
        popover.setAttribute('role', 'dialog');
        popover.setAttribute('aria-label', window.getLocalizedMessage('assignToGroups') || 'Assign to groups');

        if (calendarGroups.length === 0) {
            popover.textContent = window.getLocalizedMessage('noGroupsAvailable') || 'No groups available';
            popover.setAttribute('tabindex', '-1');
        } else {
            calendarGroups.forEach(group => {
                // A row like the list's: the group's name, its checkbox on the right
                const wrapper = document.createElement('label');
                wrapper.className = 'calendar-group-assign-item';

                const checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.className = 'calendar-checkbox';
                checkbox.id = `assign-${calendarId}-${group.id}`;
                checkbox.checked = group.calendarIds.includes(calendarId);
                checkbox.addEventListener('change', async () => {
                    const assigned = checkbox.checked;
                    const saved = await this._handleCalendarGroupAssignment(
                        calendarId, group.id, assigned, calendarGroups, allCalendars
                    );
                    // A failed save is rolled back: show the box as it was
                    if (!saved) checkbox.checked = !assigned;
                });

                const name = document.createElement('span');
                name.className = 'calendar-name';
                name.textContent = group.name;

                wrapper.appendChild(name);
                wrapper.appendChild(checkbox);
                popover.appendChild(wrapper);
            });
        }

        // Position popover using fixed positioning to avoid overflow clipping
        const rect = anchorElement.getBoundingClientRect();
        popover.style.top = `${rect.bottom + 4}px`;
        popover.style.right = `${document.documentElement.clientWidth - rect.right}px`;
        document.body.appendChild(popover);

        this._activePopover = popover;

        // Escape key closes popover
        this._popoverKeyHandler = (e) => {
            if (e.key === 'Escape') {
                this.closePopover();
                // A redraw on close replaces the button: focus the new one
                const focusAnchor = anchorElement.isConnected
                    ? anchorElement
                    : this._findAssignButton(calendarId, anchorGroupId);
                focusAnchor?.focus();
            }
        };
        document.addEventListener('keydown', this._popoverKeyHandler);

        // Focus first interactive element in popover
        const focusTarget = popover.querySelector('input[type="checkbox"]') || popover;
        setTimeout(() => focusTarget.focus(), 0);

        this._popoverCloseHandler = (e) => {
            if (!this._activePopover) return;
            if (!popover.contains(e.target) && !anchorElement.contains(e.target)) {
                this.closePopover();
            }
        };
        this._popoverTimerId = setTimeout(() => {
            this._popoverTimerId = null;
            if (this._activePopover === popover) {
                document.addEventListener('click', this._popoverCloseHandler);
            }
        }, 0);
    }

    /**
     * Find the group id of the list section an element is in
     * @private
     * @param {Element} element
     * @returns {string|null}
     */
    _findSectionGroupId(element) {
        const section = element?.closest?.('.calendar-group-section');
        return section?.querySelector('.calendar-group-header')?.dataset.groupId ?? null;
    }

    /**
     * Find a calendar's assign button in the list, preferring the given group's section
     * (a calendar in several groups has a row in each)
     * @private
     * @param {string} calendarId
     * @param {string|null} groupId
     * @returns {Element|null}
     */
    _findAssignButton(calendarId, groupId) {
        const buttons = [...document.querySelectorAll('.calendar-group-assign-btn')]
            .filter(btn => btn.closest('[data-calendar-id]')?.dataset.calendarId === calendarId);
        return buttons.find(btn => this._findSectionGroupId(btn) === groupId) || buttons[0] || null;
    }

    /**
     * Close active popover
     * @param {Object} [options]
     * @param {boolean} [options.refresh=true] - Redraw the list if assignments changed while it was open.
     *   Pass false when the caller redraws anyway (render) or is tearing down.
     */
    closePopover({ refresh = true } = {}) {
        if (this._popoverTimerId) {
            clearTimeout(this._popoverTimerId);
            this._popoverTimerId = null;
        }
        if (this._popoverKeyHandler) {
            document.removeEventListener('keydown', this._popoverKeyHandler);
            this._popoverKeyHandler = null;
        }
        if (this._activePopover) {
            this._activePopover.remove();
            this._activePopover = null;
        }
        if (this._popoverCloseHandler) {
            document.removeEventListener('click', this._popoverCloseHandler);
            this._popoverCloseHandler = null;
        }
        const hadChanges = this._popoverHasChanges;
        this._popoverHasChanges = false;
        if (hadChanges && refresh) {
            this._onGroupsChanged();
        }
    }

    /**
     * Handle calendar group assignment change
     */
    async handleCalendarGroupAssignment(calendarId, groupId, assigned, calendarGroups, allCalendars) {
        return this._handleCalendarGroupAssignment(calendarId, groupId, assigned, calendarGroups, allCalendars);
    }

    /**
     * Save one assignment. While the popover is open it stays open, so several
     * groups can be checked in a row; the list is redrawn when it closes.
     * @private
     * @returns {Promise<boolean>} false if nothing was saved (the change was rolled back)
     */
    async _handleCalendarGroupAssignment(calendarId, groupId, assigned, calendarGroups, allCalendars) {
        const primaryCalendar = allCalendars.find(c => c.primary);
        if (primaryCalendar && primaryCalendar.id === calendarId) return false;
        const group = calendarGroups.find(g => g.id === groupId);
        if (!group) return false;

        const previousCalendarIds = [...group.calendarIds];

        if (assigned) {
            if (!group.calendarIds.includes(calendarId)) {
                group.calendarIds.push(calendarId);
            }
        } else {
            group.calendarIds = group.calendarIds.filter(id => id !== calendarId);
        }

        try {
            await saveCalendarGroups(calendarGroups);
        } catch (error) {
            group.calendarIds = previousCalendarIds;
            logError('Calendar group assignment save', error);
            this._reportSaveError();
            return false;
        }

        if (this._activePopover) {
            this._popoverHasChanges = true;
        } else {
            this._onGroupsChanged();
        }
        return true;
    }

    /**
     * Handle adding a new group — opens modal
     * @param {Array} allCalendars - All available calendars
     * @param {Array} calendarGroups - Current calendar groups (the new group is appended to it)
     */
    handleAddGroup(allCalendars, calendarGroups) {
        this.showGroupModal(null, allCalendars, calendarGroups);
    }

    /**
     * Show the group modal for create or edit
     * @param {Object|null} editingGroup - existing group to edit, or null for create
     * @param {Array} allCalendars - All available calendars
     * @param {Array} calendarGroups - Current calendar groups
     */
    showGroupModal(editingGroup, allCalendars, calendarGroups) {
        this._groupModalTrigger = document.activeElement;
        this.closePopover();
        this.closeGroupModal();
        this._isSubmittingGroup = false;

        const { overlay, nameInput, keyHandler, showError } = this._buildGroupModal(
            editingGroup,
            allCalendars,
            () => this.closeGroupModal(),
            (name, checkboxes, group, color) => this._submitGroupModal(name, checkboxes, group, calendarGroups, color),
            calendarGroups
        );

        this._createGroupModalKeyHandler = keyHandler;
        document.addEventListener('keydown', this._createGroupModalKeyHandler);

        this._createGroupModalOverlay = overlay;
        this._groupModalNameInput = nameInput;
        this._groupModalShowError = showError || null;
        document.body.appendChild(overlay);

        setTimeout(() => nameInput.focus(), 0);
    }

    /**
     * Submit the group modal (create or edit)
     * @private
     */
    async _submitGroupModal(name, checkboxes, editingGroup, calendarGroups, color) {
        if (this._isSubmittingGroup) return;
        if (!Array.isArray(calendarGroups)) {
            logError('Group modal submit', new Error('calendarGroups was not provided'));
            return;
        }

        const nameProblem = validateGroupName(name, calendarGroups, editingGroup);
        if (nameProblem === 'empty') {
            this._showGroupModalError(
                window.getLocalizedMessage('groupNameRequired') || 'Enter a group name.', true);
            return;
        }
        if (nameProblem === 'duplicate') {
            this._showGroupModalError(
                window.getLocalizedMessage('groupNameDuplicate') || 'A group with this name already exists.', true);
            return;
        }

        this._isSubmittingGroup = true;
        this._showGroupModalError('', false);

        const groupName = name.trim().slice(0, MAX_GROUP_NAME_LENGTH);
        const saveFailedMessage = window.getLocalizedMessage('groupSaveFailed')
            || 'Could not save. Please try again.';
        const selectedCalIds = checkboxes
            .filter(cb => cb.checked)
            .map(cb => cb.value);
        // undefined keeps a group's colour as it is; null takes it away
        const applyColor = (group) => {
            if (color === undefined) return;
            if (isGroupColorId(color)) {
                group.color = color;
            } else {
                delete group.color;
            }
        };

        try {
            if (editingGroup) {
                const previousName = editingGroup.name;
                const previousCalendarIds = [...editingGroup.calendarIds];
                const hadColor = Object.prototype.hasOwnProperty.call(editingGroup, 'color');
                const previousColor = editingGroup.color;
                editingGroup.name = groupName;
                editingGroup.calendarIds = selectedCalIds;
                applyColor(editingGroup);

                try {
                    await saveCalendarGroups(calendarGroups);
                    this.closeGroupModal();
                    this._onGroupsChanged();
                } catch (error) {
                    editingGroup.name = previousName;
                    editingGroup.calendarIds = previousCalendarIds;
                    if (hadColor) {
                        editingGroup.color = previousColor;
                    } else {
                        delete editingGroup.color;
                    }
                    logError('Edit group', error);
                    this._showGroupModalError(saveFailedMessage, false);
                }
            } else {
                const groupId = `group_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
                const newGroup = {
                    id: groupId,
                    name: groupName,
                    calendarIds: selectedCalIds,
                    collapsed: false
                };
                applyColor(newGroup);
                calendarGroups.push(newGroup);

                try {
                    await saveCalendarGroups(calendarGroups);
                    this.closeGroupModal();
                    this._onGroupsChanged();
                } catch (error) {
                    // Roll back in place: the modal keeps a reference to this array,
                    // so a retry must not see the failed group.
                    const index = calendarGroups.indexOf(newGroup);
                    if (index !== -1) calendarGroups.splice(index, 1);
                    this._setCalendarGroups(calendarGroups);
                    logError('Add group', error);
                    this._showGroupModalError(saveFailedMessage, false);
                }
            }
        } finally {
            this._isSubmittingGroup = false;
        }
    }

    /**
     * Close the group modal
     */
    closeGroupModal() {
        const wasOpen = !!this._createGroupModalOverlay;
        if (this._createGroupModalKeyHandler) {
            document.removeEventListener('keydown', this._createGroupModalKeyHandler);
            this._createGroupModalKeyHandler = null;
        }
        if (this._createGroupModalOverlay) {
            this._createGroupModalOverlay.remove();
            this._createGroupModalOverlay = null;
        }
        this._groupModalNameInput = null;
        this._groupModalShowError = null;
        if (wasOpen) {
            const trigger = this._groupModalTrigger;
            this._groupModalTrigger = null;
            if (trigger && trigger.isConnected) {
                trigger.focus();
            }
        }
    }

    /**
     * Delete a group (the card has already asked, in the list)
     * @returns {Promise<boolean>} true if the deletion was saved
     */
    async handleDeleteGroup(groupId, calendarGroups) {
        if (!calendarGroups.some(g => g.id === groupId)) return false;

        const previousGroups = [...calendarGroups];
        const nextGroups = calendarGroups.filter(g => g.id !== groupId);
        this._setCalendarGroups(nextGroups);

        try {
            await saveCalendarGroups(nextGroups);
            this._onGroupsChanged();
            return true;
        } catch (error) {
            this._setCalendarGroups(previousGroups);
            this._onGroupsChanged();
            logError('Delete group', error);
            this._reportSaveError();
            return false;
        }
    }

    /**
     * Move a group to a new position and save the order (the side panel's
     * calendar filter lists groups in the same order).
     * @param {string} groupId
     * @param {number} toIndex - Its position afterwards
     * @param {Array} calendarGroups - Current calendar groups
     * @returns {Promise<boolean>} true if the new order was saved
     */
    async handleMoveGroup(groupId, toIndex, calendarGroups) {
        const nextGroups = moveGroup(calendarGroups, groupId, toIndex);
        if (!nextGroups) return false;

        this.closePopover({ refresh: false });
        // A pending fold save would write the old order; this save carries the
        // same group objects, so their fold state goes with it
        if (this._collapseSaveTimer) {
            clearTimeout(this._collapseSaveTimer);
            this._collapseSaveTimer = null;
        }
        this._setCalendarGroups(nextGroups);
        this._onGroupsChanged();

        try {
            await saveCalendarGroups(nextGroups);
            return true;
        } catch (error) {
            this._setCalendarGroups(calendarGroups);
            this._onGroupsChanged();
            logError('Move group', error);
            this._reportSaveError();
            return false;
        }
    }

    /**
     * Open edit modal for a group
     */
    handleStartRenameGroup(groupId, calendarGroups, allCalendars) {
        const group = calendarGroups.find(g => g.id === groupId);
        if (!group) return;
        this.showGroupModal(group, allCalendars, calendarGroups);
    }

    /**
     * Handle group toggle (select/deselect all calendars in group)
     */
    async handleGroupToggle(groupId, isChecked, calendarGroups, selectedCalendarIds, allCalendars) {
        const group = calendarGroups.find(g => g.id === groupId);
        if (!group || group.calendarIds.length === 0) return;

        const previousIds = [...selectedCalendarIds];
        const nextIds = toggleGroupSelection({
            group,
            checked: isChecked,
            selectedIds: selectedCalendarIds,
            calendars: allCalendars,
            calendarGroups
        });

        this._setSelectedCalendarIds(nextIds);

        try {
            await saveSelectedCalendars(nextIds);
            const addedIds = nextIds.filter(id => !previousIds.includes(id));
            const removedIds = previousIds.filter(id => !nextIds.includes(id));
            this._onSelectionChanged(nextIds, { addedIds, removedIds });
            this._onGroupsChanged();
        } catch (error) {
            this._setSelectedCalendarIds(previousIds);
            this._onGroupsChanged();
            logError('Group toggle save', error);
            this._reportSaveError();
        }
    }

    /**
     * Handle group collapse/expand
     * @param {string} groupId
     * @param {HTMLElement} calendarList - The calendar list DOM element
     * @param {Array} calendarGroups - Current calendar groups
     */
    async handleGroupCollapse(groupId, calendarList, calendarGroups) {
        if (groupId === '__ungrouped__') {
            const header = calendarList.querySelector('.calendar-group-header[data-group-id="__ungrouped__"]');
            if (header) {
                const body = header.nextElementSibling;
                const icon = header.querySelector('.group-collapse-icon');
                if (body) body.classList.toggle('collapsed');
                if (icon) icon.classList.toggle('collapsed');
                const expanded = !body?.classList.contains('collapsed');
                header.setAttribute('aria-expanded', String(expanded));
            }
            return;
        }

        const group = calendarGroups.find(g => g.id === groupId);
        if (!group) return;

        group.collapsed = !group.collapsed;

        // Update UI directly without full re-render
        const header = calendarList.querySelector(`.calendar-group-header[data-group-id="${CSS.escape(groupId)}"]`);
        if (header) {
            const body = header.nextElementSibling;
            const icon = header.querySelector('.group-collapse-icon');
            if (body) body.classList.toggle('collapsed', group.collapsed);
            if (icon) icon.classList.toggle('collapsed', group.collapsed);
            header.setAttribute('aria-expanded', group.collapsed ? 'false' : 'true');
        }

        this._debouncedSaveGroups(calendarGroups);
    }

    /**
     * Debounced save for calendar groups (used for collapse state)
     * @private
     */
    _debouncedSaveGroups(calendarGroups) {
        if (this._collapseSaveTimer) {
            clearTimeout(this._collapseSaveTimer);
        }
        this._collapseSaveTimer = setTimeout(async () => {
            try {
                await saveCalendarGroups(calendarGroups);
            } catch (error) {
                logError('Group save (debounced)', error);
                this._reportSaveError();
            }
        }, 1000);
    }

    // ── Group Modal DOM Construction ─────────────────────────────────

    /**
     * Build the group modal overlay and return references.
     * @private
     */
    _buildGroupModal(editingGroup, allCalendars, onClose, onSubmit, calendarGroups = []) {
        const isEdit = !!editingGroup;
        const modalTitle = isEdit
            ? (window.getLocalizedMessage('editGroupTitle') || 'Edit group')
            : (window.getLocalizedMessage('createGroupTitle') || 'Create group');
        const submitLabel = isEdit
            ? (window.getLocalizedMessage('saveGroupButton') || 'Save')
            : (window.getLocalizedMessage('createGroupButton') || 'Create');
        const existingCalendarIds = isEdit ? new Set(editingGroup.calendarIds) : new Set();

        const overlay = document.createElement('div');
        overlay.className = 'create-group-modal-overlay';

        const modal = document.createElement('div');
        modal.className = 'create-group-modal';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-label', modalTitle);

        modal.appendChild(this._buildModalHeader(modalTitle, onClose));

        const { body, nameInput, nameError, checkboxes, getColor } =
            this._buildModalBody(allCalendars, existingCalendarIds, editingGroup, calendarGroups);
        modal.appendChild(body);

        modal.appendChild(this._buildModalFooter(submitLabel, onClose, () => {
            onSubmit(nameInput.value.trim(), checkboxes, editingGroup, getColor());
        }));

        overlay.appendChild(modal);

        const keyHandler = (e) => {
            if (e.key === 'Escape') { onClose(); return; }
            if (e.key === 'Tab') {
                const focusable = Array.from(modal.querySelectorAll(
                    'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
                )).filter(el => el.offsetParent !== null);
                if (focusable.length === 0) return;
                const first = focusable[0];
                const last = focusable[focusable.length - 1];
                if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
                else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
            }
        };

        overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) onClose(); });
        nameInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); onSubmit(nameInput.value.trim(), checkboxes, editingGroup, getColor()); }
        });

        const showError = (message) => {
            nameError.textContent = message;
            nameError.hidden = !message;
            if (message) {
                nameInput.setAttribute('aria-invalid', 'true');
            } else {
                nameInput.removeAttribute('aria-invalid');
            }
        };

        // Clear a name message as soon as the person edits the name
        nameInput.addEventListener('input', () => {
            if (nameInput.getAttribute('aria-invalid') === 'true') showError('');
        });

        return { overlay, nameInput, keyHandler, showError };
    }

    /** @private */
    _buildModalHeader(title, onClose) {
        const header = document.createElement('div');
        header.className = 'create-group-modal-header';
        const heading = document.createElement('h2');
        heading.className = 'create-group-modal-title';
        heading.textContent = title;
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'settings-icon-btn';
        closeBtn.setAttribute('aria-label', window.getLocalizedMessage('close') || 'Close');
        closeBtn.innerHTML = '<i class="fas fa-xmark" aria-hidden="true"></i>';
        closeBtn.addEventListener('click', () => onClose());
        header.appendChild(heading);
        header.appendChild(closeBtn);
        return header;
    }

    /** @private */
    _buildModalBody(allCalendars, existingCalendarIds, editingGroup, calendarGroups = []) {
        const body = document.createElement('div');
        body.className = 'create-group-modal-body';

        const nameLabel = document.createElement('label');
        nameLabel.className = 'settings-field-label';
        nameLabel.htmlFor = 'create-group-name-input';
        nameLabel.textContent = window.getLocalizedMessage('groupNameLabel') || 'Group name';
        const nameInput = document.createElement('input');
        nameInput.type = 'text';
        nameInput.id = 'create-group-name-input';
        nameInput.className = 'settings-input create-group-name-input';
        nameInput.placeholder = window.getLocalizedMessage('groupNamePlaceholder') || 'Enter group name';
        nameInput.maxLength = MAX_GROUP_NAME_LENGTH;
        nameInput.setAttribute('aria-describedby', 'create-group-name-error');
        if (editingGroup) nameInput.value = editingGroup.name;

        // Why the name (or the save) was refused, read out when it appears
        const nameError = document.createElement('div');
        nameError.id = 'create-group-name-error';
        nameError.className = 'create-group-name-error';
        nameError.setAttribute('role', 'alert');
        nameError.hidden = true;

        body.appendChild(nameLabel);
        body.appendChild(nameInput);
        body.appendChild(nameError);

        // A new group starts on the first colour no other group has yet
        const initialColor = editingGroup
            ? (isGroupColorId(editingGroup.color) ? editingGroup.color : null)
            : suggestGroupColor(calendarGroups);
        const colorPicker = createGroupColorPicker(initialColor);
        body.appendChild(colorPicker.element);

        const calLabel = document.createElement('label');
        calLabel.className = 'settings-field-label';
        calLabel.textContent = window.getLocalizedMessage('selectCalendarsLabel') || 'Select calendars';
        body.appendChild(calLabel);

        const chipArea = document.createElement('div');
        chipArea.className = 'create-group-modal-chip-area';
        body.appendChild(chipArea);

        const searchInput = document.createElement('input');
        searchInput.type = 'text';
        searchInput.className = 'settings-input create-group-modal-search';
        searchInput.placeholder = window.getLocalizedMessage('searchCalendars') || 'Search calendars...';
        searchInput.setAttribute('aria-label', window.getLocalizedMessage('searchCalendars') || 'Search calendars');
        body.appendChild(searchInput);

        const calList = document.createElement('div');
        calList.className = 'create-group-modal-calendar-list';

        const sortedCalendars = allCalendars.filter(c => !c.primary)
            .sort((a, b) => (a.summary || '').localeCompare(b.summary || ''));

        const calendarInfoMap = new Map();
        for (const cal of sortedCalendars) {
            calendarInfoMap.set(cal.id, { name: cal.summary || cal.id, color: cal.backgroundColor || '' });
        }

        const checkboxes = [];
        const calItems = [];

        const renderChips = () => {
            chipArea.innerHTML = '';
            const selectedIds = checkboxes.filter(cb => cb.checked).map(cb => cb.value);
            if (selectedIds.length === 0) { chipArea.style.display = 'none'; return; }
            chipArea.style.display = '';
            for (const id of selectedIds) {
                const info = calendarInfoMap.get(id);
                if (!info) continue;
                chipArea.appendChild(this._buildModalChip(info, id, checkboxes, renderChips));
            }
        };

        if (sortedCalendars.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'settings-empty';
            empty.textContent = window.getLocalizedMessage('noCalendarsToAdd') || 'No calendars available. Refresh the calendar list first.';
            calList.appendChild(empty);
        } else {
            for (const cal of sortedCalendars) {
                // Same row as the calendar list: colour, name, checkbox on the right
                const wrapper = document.createElement('label');
                wrapper.className = 'create-group-modal-cal-item';
                const checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.className = 'calendar-checkbox';
                checkbox.id = `create-group-cal-${cal.id}`;
                checkbox.value = cal.id;
                if (existingCalendarIds.has(cal.id)) checkbox.checked = true;
                checkbox.addEventListener('change', () => renderChips());
                const colorDot = document.createElement('span');
                colorDot.className = 'calendar-color-indicator';
                colorDot.setAttribute('aria-hidden', 'true');
                if (cal.backgroundColor) colorDot.style.setProperty('--calendar-color', cal.backgroundColor);
                const nameSpan = document.createElement('span');
                nameSpan.className = 'calendar-name';
                nameSpan.textContent = cal.summary || cal.id;
                wrapper.appendChild(colorDot);
                wrapper.appendChild(nameSpan);
                wrapper.appendChild(checkbox);
                calList.appendChild(wrapper);
                checkboxes.push(checkbox);
                calItems.push({ element: wrapper, calendar: cal });
            }
        }

        body.appendChild(calList);
        renderChips();

        searchInput.addEventListener('input', () => {
            // Matches the display name or the calendar address (email)
            const term = searchInput.value;
            for (const item of calItems) {
                item.element.style.display = calendarMatchesSearch(item.calendar, term) ? '' : 'none';
            }
        });

        return { body, nameInput, nameError, checkboxes, getColor: colorPicker.getValue };
    }

    /** @private */
    _buildModalChip(info, id, checkboxes, renderChips) {
        const chip = document.createElement('span');
        chip.className = 'create-group-modal-chip';
        if (info.color) {
            const dot = document.createElement('span');
            dot.className = 'calendar-color-indicator';
            dot.setAttribute('aria-hidden', 'true');
            dot.style.setProperty('--calendar-color', info.color);
            chip.appendChild(dot);
        }
        const nameText = document.createElement('span');
        nameText.textContent = info.name;
        chip.appendChild(nameText);
        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'create-group-modal-chip-remove';
        removeBtn.setAttribute('aria-label', `${window.getLocalizedMessage('removeCalendar') || 'Remove'} ${info.name}`);
        removeBtn.innerHTML = '<i class="fas fa-xmark" aria-hidden="true"></i>';
        removeBtn.addEventListener('click', () => {
            const cb = checkboxes.find(c => c.value === id);
            if (cb) cb.checked = false;
            renderChips();
        });
        chip.appendChild(removeBtn);
        return chip;
    }

    /** @private */
    _buildModalFooter(submitLabel, onClose, onSubmitClick) {
        const footer = document.createElement('div');
        footer.className = 'create-group-modal-footer';
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'settings-btn';
        cancelBtn.textContent = window.getLocalizedMessage('cancelButton') || 'Cancel';
        cancelBtn.addEventListener('click', () => onClose());
        const submitBtn = document.createElement('button');
        submitBtn.type = 'button';
        submitBtn.className = 'settings-btn is-primary';
        submitBtn.textContent = submitLabel;
        submitBtn.addEventListener('click', onSubmitClick);
        footer.appendChild(cancelBtn);
        footer.appendChild(submitBtn);
        return footer;
    }
}
