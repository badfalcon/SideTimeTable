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

export class CalendarGroupManager {
    /**
     * @param {Object} options
     * @param {Function} options.setCalendarGroups - Sets calendarGroups array on the parent
     * @param {Function} options.setSelectedCalendarIds - Sets selectedCalendarIds on the parent
     * @param {Function} options.onGroupsChanged - Called after group changes (triggers render)
     * @param {Function} options.onSelectionChanged - Called after selection changes with diff
     */
    constructor(options) {
        this._setCalendarGroups = options.setCalendarGroups;
        this._setSelectedCalendarIds = options.setSelectedCalendarIds;
        this._onGroupsChanged = options.onGroupsChanged;
        this._onSelectionChanged = options.onSelectionChanged;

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

        const { overlay, nameInput, keyHandler } = this._buildGroupModal(
            editingGroup,
            allCalendars,
            () => this.closeGroupModal(),
            (name, checkboxes, group) => this._submitGroupModal(name, checkboxes, group, calendarGroups)
        );

        this._createGroupModalKeyHandler = keyHandler;
        document.addEventListener('keydown', this._createGroupModalKeyHandler);

        this._createGroupModalOverlay = overlay;
        document.body.appendChild(overlay);

        setTimeout(() => nameInput.focus(), 0);
    }

    /**
     * Submit the group modal (create or edit)
     * @private
     */
    async _submitGroupModal(name, checkboxes, editingGroup, calendarGroups) {
        if (this._isSubmittingGroup) return;
        if (!Array.isArray(calendarGroups)) {
            logError('Group modal submit', new Error('calendarGroups was not provided'));
            return;
        }
        this._isSubmittingGroup = true;

        const groupName = name || (window.getLocalizedMessage('newGroupName') || 'New group');
        const selectedCalIds = checkboxes
            .filter(cb => cb.checked)
            .map(cb => cb.value);

        try {
            if (editingGroup) {
                const previousName = editingGroup.name;
                const previousCalendarIds = [...editingGroup.calendarIds];
                editingGroup.name = groupName.slice(0, 50);
                editingGroup.calendarIds = selectedCalIds;

                try {
                    await saveCalendarGroups(calendarGroups);
                    this.closeGroupModal();
                    this._onGroupsChanged();
                } catch (error) {
                    editingGroup.name = previousName;
                    editingGroup.calendarIds = previousCalendarIds;
                    logError('Edit group', error);
                }
            } else {
                const groupId = `group_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
                const newGroup = {
                    id: groupId,
                    name: groupName.slice(0, 50),
                    calendarIds: selectedCalIds,
                    collapsed: false
                };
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
        if (wasOpen) {
            const trigger = this._groupModalTrigger;
            this._groupModalTrigger = null;
            if (trigger && trigger.isConnected) {
                trigger.focus();
            }
        }
    }

    /**
     * Handle deleting a group
     */
    async handleDeleteGroup(groupId, calendarGroups) {
        const confirmMsg = window.getLocalizedMessage('deleteGroupConfirm')
            || 'Delete this group? Calendars will be moved to Ungrouped.';
        if (!confirm(confirmMsg)) return;

        const previousGroups = [...calendarGroups];
        const nextGroups = calendarGroups.filter(g => g.id !== groupId);
        this._setCalendarGroups(nextGroups);

        try {
            await saveCalendarGroups(nextGroups);
            this._onGroupsChanged();
        } catch (error) {
            this._setCalendarGroups(previousGroups);
            logError('Delete group', error);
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
        const nextIds = [...selectedCalendarIds];
        const primaryId = allCalendars.find(c => c.primary)?.id;

        if (isChecked) {
            const allCalendarIds = new Set(allCalendars.map(c => c.id));
            for (const calId of group.calendarIds) {
                if (allCalendarIds.has(calId) && !nextIds.includes(calId)) {
                    nextIds.push(calId);
                }
            }
        } else {
            const otherGroupSelectedIds = this._getOtherGroupSelectedIds(groupId, calendarGroups, nextIds);
            const filtered = nextIds.filter(id => {
                if (id === primaryId) return true;
                if (!group.calendarIds.includes(id)) return true;
                if (otherGroupSelectedIds.has(id)) return true;
                return false;
            });
            nextIds.length = 0;
            nextIds.push(...filtered);
        }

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
        }
    }

    /**
     * Get calendar IDs that are selected and belong to other active groups
     * @private
     */
    _getOtherGroupSelectedIds(excludeGroupId, calendarGroups, selectedCalendarIds) {
        const ids = new Set();
        for (const group of calendarGroups) {
            if (group.id === excludeGroupId) continue;
            for (const calId of group.calendarIds) {
                if (selectedCalendarIds.includes(calId)) {
                    ids.add(calId);
                }
            }
        }
        return ids;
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
            }
        }, 1000);
    }

    // ── Group Modal DOM Construction ─────────────────────────────────

    /**
     * Build the group modal overlay and return references.
     * @private
     */
    _buildGroupModal(editingGroup, allCalendars, onClose, onSubmit) {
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

        const { body, nameInput, checkboxes } = this._buildModalBody(allCalendars, existingCalendarIds, editingGroup);
        modal.appendChild(body);

        modal.appendChild(this._buildModalFooter(submitLabel, onClose, () => {
            onSubmit(nameInput.value.trim(), checkboxes, editingGroup);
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
            if (e.key === 'Enter') { e.preventDefault(); onSubmit(nameInput.value.trim(), checkboxes, editingGroup); }
        });

        return { overlay, nameInput, keyHandler };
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
    _buildModalBody(allCalendars, existingCalendarIds, editingGroup) {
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
        nameInput.maxLength = 50;
        if (editingGroup) nameInput.value = editingGroup.name;
        body.appendChild(nameLabel);
        body.appendChild(nameInput);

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

        return { body, nameInput, checkboxes };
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
