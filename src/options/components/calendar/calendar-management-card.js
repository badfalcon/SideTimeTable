/**
 * CalendarManagementCard - The calendar management card component with group support
 *
 * Group CRUD and modal logic delegated to CalendarGroupManager.
 * List rendering and UI state delegated to CalendarListRenderer.
 */
import { CardComponent } from '../base/card-component.js';
import { logError } from '../../../lib/utils.js';
import { loadSelectedCalendars, saveSelectedCalendars, loadCalendarGroups } from '../../../lib/storage/settings-storage.js';
import { sendMessage } from '../../../lib/chrome-messaging.js';
import { CalendarGroupManager, groupDropIndex } from './calendar-group-manager.js';
import { CalendarListRenderer, GROUP_REORDER_HINT_ID } from './calendar-list-renderer.js';
import { calendarMatchesSearch } from '../../../lib/google/calendar-search.js';
import { createButton, createIcon, createIconButton, createNotice, msg, msgWith, setText } from '../base/settings-dom.js';

export class CalendarManagementCard extends CardComponent {
    constructor(onCalendarSelectionChange) {
        super({
            id: 'calendar-management-card',
            title: 'Calendars to show',
            titleLocalize: '__MSG_calendarFilterTitle__',
            subtitle: 'Choose the calendars shown in the side panel, and groups to switch together.',
            subtitleLocalize: '__MSG_calendarSelectionDescription__',
            icon: 'fas fa-calendar-check',
            hidden: true
        });

        this.onCalendarSelectionChange = onCalendarSelectionChange;
        this.availableCalendars = {};
        this.selectedCalendarIds = [];
        this.calendarGroups = [];
        this.hasAutoFetched = false;
        this.allCalendars = [];

        // The UI element references
        this.refreshBtn = null;
        this.loadingIndicator = null;
        this.calendarList = null;
        this.noCalendarsMsg = null;
        this.searchInput = null;
        this.clearSearchBtn = null;
        this.addGroupBtn = null;

        // Initialize group manager
        this._groupManager = new CalendarGroupManager({
            setCalendarGroups: (groups) => { this.calendarGroups = groups; },
            setSelectedCalendarIds: (ids) => { this.selectedCalendarIds = ids; },
            onGroupsChanged: () => this.render(),
            onSelectionChanged: (ids, diff) => {
                if (this.onCalendarSelectionChange) {
                    this.onCalendarSelectionChange(ids, diff);
                }
            },
            onSaveError: (message) => this._showGroupSaveError(message)
        });
        this._groupSaveNotice = null;

        // Group being dragged, and the live region that reads out a move
        this._draggingGroupId = null;
        this._groupMoveStatus = null;
        // The open "Delete this group?" question, if any
        this._deleteConfirm = null;

        // Initialize list renderer
        this._listRenderer = new CalendarListRenderer();
    }

    destroy() {
        this._groupManager.destroy();
        super.destroy();
    }

    /**
     * Show that a group change could not be saved (it has been rolled back).
     * A newer failure replaces the previous notice instead of stacking.
     * @param {string} message
     * @private
     */
    _showGroupSaveError(message) {
        if (!this.bodyElement) return;
        this._groupSaveNotice?.remove();
        this._groupSaveNotice = createNotice({
            content: message,
            tone: 'danger',
            duration: 5000,
            className: 'calendar-group-save-error'
        });
        this.bodyElement.appendChild(this._groupSaveNotice);
    }

    createElement() {
        const card = super.createElement();

        // Search, refresh and "Add group" in one toolbar
        this.addContent(this._createToolbar());

        // The calendar list container
        const listContainer = this._createListContainer();
        this.addContent(listContainer);

        this._setupEventListeners();

        return card;
    }

    /**
     * The toolbar: search box, refresh button, "Add group".
     * @private
     */
    _createToolbar() {
        const toolbar = document.createElement('div');
        toolbar.className = 'calendar-toolbar';

        // The search box, with its icon and a clear button inside
        const search = document.createElement('div');
        search.className = 'settings-search';
        search.appendChild(createIcon('fas fa-magnifying-glass settings-search-icon'));

        this.searchInput = document.createElement('input');
        this.searchInput.type = 'text';
        this.searchInput.id = 'calendar-search';
        this.searchInput.className = 'settings-input settings-search-input';
        this.searchInput.placeholder = msg('searchCalendars', 'Search calendars');
        this.searchInput.setAttribute('aria-label', msg('searchCalendars', 'Search calendars'));
        this.searchInput.setAttribute('data-localize-placeholder', '__MSG_searchCalendars__');
        this.searchInput.setAttribute('data-localize-aria-label', '__MSG_searchCalendars__');
        search.appendChild(this.searchInput);

        this.clearSearchBtn = createIconButton({
            id: 'clear-search-btn',
            icon: 'fas fa-xmark',
            labelKey: 'clearSearch',
            labelFallback: 'Clear search'
        });
        this.clearSearchBtn.classList.add('settings-search-clear');
        this.clearSearchBtn.hidden = true;
        search.appendChild(this.clearSearchBtn);

        // Refresh: the icon spins while the list loads
        this.refreshBtn = createIconButton({
            id: 'refresh-calendars-btn',
            icon: 'fas fa-arrows-rotate',
            labelKey: 'refreshCalendars',
            labelFallback: 'Refresh calendar list'
        });

        // Announces loading to screen readers (the spinning icon says it visually)
        this.loadingIndicator = document.createElement('span');
        this.loadingIndicator.id = 'calendar-loading-indicator';
        this.loadingIndicator.className = 'visually-hidden';
        this.loadingIndicator.setAttribute('role', 'status');

        this.addGroupBtn = createButton({
            labelKey: 'addGroup',
            labelFallback: 'Add group',
            icon: 'fas fa-folder-plus'
        });

        toolbar.appendChild(search);
        toolbar.appendChild(this.refreshBtn);
        toolbar.appendChild(this.addGroupBtn);
        toolbar.appendChild(this.loadingIndicator);
        return toolbar;
    }

    /**
     * Create list container
     * @private
     */
    _createListContainer() {
        const container = document.createElement('div');
        container.className = 'calendar-list-wrap';

        // The calendar list
        this.calendarList = document.createElement('div');
        this.calendarList.id = 'calendar-list';
        this.calendarList.className = 'calendar-list';

        // The not found message
        this.noCalendarsMsg = document.createElement('div');
        this.noCalendarsMsg.id = 'no-calendars-msg';
        this.noCalendarsMsg.className = 'settings-empty';
        this.noCalendarsMsg.style.display = 'none';
        setText(this.noCalendarsMsg, 'noCalendarsFound', 'No calendars found.');

        // How to move a group, read with each handle
        const reorderHint = document.createElement('span');
        reorderHint.id = GROUP_REORDER_HINT_ID;
        reorderHint.className = 'visually-hidden';
        setText(reorderHint, 'reorderGroupHint', 'Drag, or use the up and down arrow keys, to reorder');

        // Reads out where a moved group went
        this._groupMoveStatus = document.createElement('span');
        this._groupMoveStatus.className = 'visually-hidden';
        this._groupMoveStatus.setAttribute('role', 'status');

        container.appendChild(this.calendarList);
        container.appendChild(this.noCalendarsMsg);
        container.appendChild(reorderHint);
        container.appendChild(this._groupMoveStatus);

        return container;
    }

    /**
     * Setup event listeners
     * @private
     */
    _setupEventListeners() {
        // The refresh button
        this.refreshBtn?.addEventListener('click', () => this.refreshCalendars());

        // The search functionality
        this.searchInput?.addEventListener('input', () => this.render());
        this.searchInput?.addEventListener('keyup', (e) => {
            if (e.key === 'Escape') {
                this._clearSearch();
            }
        });

        this.clearSearchBtn?.addEventListener('click', () => this._clearSearch());

        // Add group button
        this.addGroupBtn?.addEventListener('click', () => this._groupManager.handleAddGroup(this.allCalendars, this.calendarGroups));

        // Handle the calendar checkbox using event delegation
        this.calendarList?.addEventListener('change', (e) => {
            const target = e.target;
            if (target.type !== 'checkbox') return;

            const groupHeader = target.closest('.calendar-group-header');
            if (groupHeader) {
                const groupId = groupHeader.dataset.groupId;
                if (groupId) {
                    this._groupManager.handleGroupToggle(
                        groupId, target.checked,
                        this.calendarGroups, this.selectedCalendarIds, this.allCalendars
                    );
                }
                return;
            }

            const calendarItem = target.closest('[data-calendar-id]');
            if (calendarItem) {
                this._handleCalendarToggle(e);
            }
        });

        // Handle group header clicks (collapse/expand)
        this.calendarList?.addEventListener('click', (e) => {
            const collapseIcon = e.target.closest('.group-collapse-icon');
            if (collapseIcon) {
                const groupHeader = collapseIcon.closest('.calendar-group-header');
                if (groupHeader) {
                    this._groupManager.handleGroupCollapse(
                        groupHeader.dataset.groupId, this.calendarList, this.calendarGroups
                    );
                }
                return;
            }

            // The move handle is for dragging and the arrow keys, not folding
            if (e.target.closest('.group-drag-handle')) return;

            // Group name click (also collapse/expand, unless clicking checkbox or actions)
            const groupHeader = e.target.closest('.calendar-group-header');
            if (groupHeader && !e.target.closest('input') && !e.target.closest('.group-actions')) {
                this._groupManager.handleGroupCollapse(
                    groupHeader.dataset.groupId, this.calendarList, this.calendarGroups
                );
                return;
            }

            // Edit group name
            const editBtn = e.target.closest('[data-group-edit]');
            if (editBtn) {
                e.stopPropagation();
                this._groupManager.handleStartRenameGroup(
                    editBtn.dataset.groupEdit, this.calendarGroups, this.allCalendars
                );
                return;
            }

            // Delete group: ask in the list first
            const deleteBtn = e.target.closest('[data-group-delete]');
            if (deleteBtn) {
                e.stopPropagation();
                this._showDeleteConfirm(deleteBtn.dataset.groupDelete);
                return;
            }
            const cancelDeleteBtn = e.target.closest('[data-group-delete-cancel]');
            if (cancelDeleteBtn) {
                this._closeDeleteConfirm({ focusDeleteButton: true });
                return;
            }
            const confirmDeleteBtn = e.target.closest('[data-group-delete-confirm]');
            if (confirmDeleteBtn) {
                this._closeDeleteConfirm();
                this._groupManager.handleDeleteGroup(confirmDeleteBtn.dataset.groupDeleteConfirm, this.calendarGroups);
                return;
            }

            // Group assign button
            const assignBtn = e.target.closest('.calendar-group-assign-btn');
            if (assignBtn) {
                e.stopPropagation();
                const calendarItem = assignBtn.closest('[data-calendar-id]');
                if (calendarItem) {
                    this._groupManager.showGroupAssignPopover(
                        calendarItem.dataset.calendarId, assignBtn,
                        this.calendarGroups, this.allCalendars
                    );
                }
            }
        });

        // Keyboard support for group headers
        this.calendarList?.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && e.target.closest?.('.calendar-group-delete-confirm')) {
                e.preventDefault();
                this._closeDeleteConfirm({ focusDeleteButton: true });
                return;
            }
            const handle = e.target.closest?.('.group-drag-handle');
            if (handle) {
                this._handleMoveKey(e, handle.dataset.groupMove);
                return;
            }
            if (e.key === 'Enter' || e.key === ' ') {
                const groupHeader = e.target.closest('.calendar-group-header');
                if (groupHeader && e.target === groupHeader) {
                    e.preventDefault();
                    this._groupManager.handleGroupCollapse(
                        groupHeader.dataset.groupId, this.calendarList, this.calendarGroups
                    );
                }
            }
        });

        this._setupGroupDragAndDrop();
    }

    /**
     * Ask, under the group's header, whether to delete it (one question at a time)
     * @private
     * @param {string} groupId
     */
    _showDeleteConfirm(groupId) {
        this._closeDeleteConfirm();
        const group = this.calendarGroups.find(g => g.id === groupId);
        const header = this.calendarList?.querySelector(
            `.calendar-group-header[data-group-id="${CSS.escape(groupId)}"]`);
        if (!group || !header) return;
        this._groupManager.closePopover();
        const { element, cancelButton } = this._listRenderer.createDeleteConfirm(group);
        element.dataset.groupId = groupId;
        header.after(element);
        header.closest('.calendar-group-section')?.classList.add('is-confirming-delete');
        this._deleteConfirm = element;
        cancelButton.focus();
    }

    /**
     * @private
     * @param {Object} [options]
     * @param {boolean} [options.focusDeleteButton=false] - Put focus back on the group's delete button
     */
    _closeDeleteConfirm({ focusDeleteButton = false } = {}) {
        const element = this._deleteConfirm;
        this._deleteConfirm = null;
        if (!element) return;
        const groupId = element.dataset.groupId;
        element.closest('.calendar-group-section')?.classList.remove('is-confirming-delete');
        element.remove();
        if (focusDeleteButton) {
            this.calendarList
                ?.querySelector(`[data-group-delete="${CSS.escape(groupId)}"]`)
                ?.focus();
        }
    }

    /**
     * Move a group with the arrow keys on its handle (Home / End: to the top / bottom)
     * @private
     * @param {KeyboardEvent} e
     * @param {string} groupId
     */
    _handleMoveKey(e, groupId) {
        const index = this.calendarGroups.findIndex(g => g.id === groupId);
        if (index === -1) return;
        const targets = {
            ArrowUp: index - 1,
            ArrowDown: index + 1,
            Home: 0,
            End: this.calendarGroups.length - 1
        };
        if (!(e.key in targets)) return;
        e.preventDefault();
        this._moveGroup(groupId, targets[e.key], { focusHandle: true });
    }

    /**
     * Move a group, then put focus back on its handle and read out where it went
     * @private
     * @param {string} groupId
     * @param {number} toIndex
     * @param {Object} [options]
     * @param {boolean} [options.focusHandle=false]
     */
    async _moveGroup(groupId, toIndex, { focusHandle = false } = {}) {
        const moved = this._groupManager.handleMoveGroup(groupId, toIndex, this.calendarGroups);
        // The list is redrawn at once (before the save finishes): find the new handle
        if (focusHandle) this._focusGroupHandle(groupId);
        const index = this.calendarGroups.findIndex(g => g.id === groupId);
        const group = this.calendarGroups[index];
        if (group && this._groupMoveStatus) {
            this._groupMoveStatus.textContent = msgWith(
                'groupMovedAnnouncement', 'Moved "$1" to position $2 of $3',
                group.name, index + 1, this.calendarGroups.length
            );
        }
        if (!(await moved) && focusHandle) this._focusGroupHandle(groupId);
    }

    /**
     * @private
     * @param {string} groupId
     */
    _focusGroupHandle(groupId) {
        this.calendarList
            ?.querySelector(`.group-drag-handle[data-group-move="${CSS.escape(groupId)}"]`)
            ?.focus();
    }

    /**
     * Drag a group header onto another group to reorder (a line shows where it will go)
     * @private
     */
    _setupGroupDragAndDrop() {
        const list = this.calendarList;
        if (!list) return;

        const clearIndicators = () => {
            list.querySelectorAll('.is-drop-before, .is-drop-after, .is-dragging').forEach(el => {
                el.classList.remove('is-drop-before', 'is-drop-after', 'is-dragging');
            });
        };

        // Where a drop at this height would put the group, anywhere in the list
        // (between sections, on a group's calendars, on "Ungrouped"): before the
        // first group whose middle is below the pointer, else after the last.
        // A whole section's middle is used, so dragging up over an open group's
        // calendars can still land above it.
        const dropTarget = (e) => {
            const sections = this.calendarGroups
                .map(g => list.querySelector(`.calendar-group-section[data-group-id="${CSS.escape(g.id)}"]`))
                .filter(Boolean);
            if (sections.length !== this.calendarGroups.length || sections.length === 0) return null;
            const index = sections.findIndex(section => {
                const rect = section.getBoundingClientRect();
                return e.clientY < rect.top + rect.height / 2;
            });
            return index === -1
                ? { section: sections[sections.length - 1], index: sections.length - 1, after: true }
                : { section: sections[index], index, after: false };
        };

        list.addEventListener('dragstart', (e) => {
            const header = e.target.closest?.('.calendar-group-header.is-reorderable');
            if (!header) return;
            this._draggingGroupId = header.dataset.groupId;
            this._groupManager.closePopover({ refresh: false });
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', this._draggingGroupId);
            header.closest('.calendar-group-section')?.classList.add('is-dragging');
        });

        list.addEventListener('dragover', (e) => {
            if (!this._draggingGroupId) return;
            const target = dropTarget(e);
            if (!target) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            // No line where the group would stay put (on itself or next to its place)
            const fromIndex = this.calendarGroups.findIndex(g => g.id === this._draggingGroupId);
            const moves = groupDropIndex(fromIndex, target.index, target.after) !== fromIndex;
            list.querySelectorAll('.is-drop-before, .is-drop-after').forEach(el => {
                if (el !== target.section || !moves) el.classList.remove('is-drop-before', 'is-drop-after');
            });
            if (!moves) return;
            target.section.classList.toggle('is-drop-before', !target.after);
            target.section.classList.toggle('is-drop-after', target.after);
        });

        list.addEventListener('dragleave', (e) => {
            if (!list.contains(e.relatedTarget)) {
                list.querySelectorAll('.is-drop-before, .is-drop-after').forEach(el => {
                    el.classList.remove('is-drop-before', 'is-drop-after');
                });
            }
        });

        list.addEventListener('drop', (e) => {
            const groupId = this._draggingGroupId;
            if (!groupId) return;
            e.preventDefault();
            const target = dropTarget(e);
            clearIndicators();
            this._draggingGroupId = null;
            if (!target) return;
            const fromIndex = this.calendarGroups.findIndex(g => g.id === groupId);
            const toIndex = groupDropIndex(fromIndex, target.index, target.after);
            if (toIndex !== fromIndex) this._moveGroup(groupId, toIndex);
        });

        list.addEventListener('dragend', () => {
            clearIndicators();
            this._draggingGroupId = null;
        });
    }

    /**
     * Load data
     */
    async loadData() {
        try {
            const [selectedIds, groups] = await Promise.all([
                loadSelectedCalendars(),
                loadCalendarGroups()
            ]);
            this.selectedCalendarIds = this._validateSelectedIds(selectedIds);
            this.calendarGroups = Array.isArray(groups) ? groups : [];
            this.render();
        } catch (error) {
            logError('Calendar data loading', error);
            this._listRenderer.showError(window.getLocalizedMessage('calendarLoadError') || 'Failed to load calendar data', this.calendarList);
        }
    }

    /**
     * Show card
     */
    show() {
        this.setVisible(true);

        // Auto-fetch the calendars on first display
        if (!this.hasAutoFetched && (!this.allCalendars || this.allCalendars.length === 0)) {
            this.hasAutoFetched = true;
            this.refreshCalendars();
        }
    }

    /**
     * Hide card
     */
    hide() {
        this.setVisible(false);
    }

    /**
     * Refresh calendar list
     */
    async refreshCalendars() {
        this._listRenderer.setLoading(true, this.loadingIndicator, this.refreshBtn);

        try {
            // Load current selections from storage to avoid overwriting with empty state
            if (this.selectedCalendarIds.length === 0) {
                const storedIds = await loadSelectedCalendars();
                this.selectedCalendarIds = this._validateSelectedIds(storedIds);
            }

            const requestId = `req-${Date.now()}-${Math.random().toString(36).slice(2,8)}`;
            const response = await sendMessage({action: 'getCalendarList', requestId});

            if (response.error) {
                const detail = response.errorType ? `${response.error} (${response.errorType})` : response.error;
                const rid = response.requestId ? ` [Request ID: ${response.requestId}]` : '';
                throw new Error(detail + rid);
            }

            if (response.calendars) {
                this.allCalendars = response.calendars;

                // Ensure the primary calendar is always included in selection
                const primaryCalendar = response.calendars.find(cal => cal.primary);
                if (primaryCalendar && !this.selectedCalendarIds.includes(primaryCalendar.id)) {
                    this.selectedCalendarIds.unshift(primaryCalendar.id);
                }

                await saveSelectedCalendars(this.selectedCalendarIds);
                this.render();
            }
        } catch (error) {
            logError('Calendar list update', error);
            this._listRenderer.showError(window.getLocalizedMessage('calendarUpdateError') || `Failed to update calendars: ${error.message || 'Unknown error'}`, this.calendarList);
        } finally {
            this._listRenderer.setLoading(false, this.loadingIndicator, this.refreshBtn);
        }
    }

    /**
     * Render calendar list with group support
     */
    render() {
        // The list is redrawn here, so the popover need not ask for another redraw
        this._groupManager.closePopover({ refresh: false });

        if (!this.allCalendars || this.allCalendars.length === 0) {
            this._listRenderer.showEmptyState(this.calendarList, this.noCalendarsMsg);
            return;
        }

        const searchTerm = this.searchInput?.value.toLowerCase().trim() || '';
        // The clear button shows with any search, including one with no results
        this._listRenderer.updateSearchUI(searchTerm, this.clearSearchBtn);
        const renderData = this._prepareRenderData(searchTerm);

        if (renderData.filteredCalendars.length === 0 && searchTerm) {
            this._listRenderer.showNoSearchResults(this.calendarList, this.noCalendarsMsg);
            return;
        }

        this._listRenderer.hideEmptyState(this.noCalendarsMsg);
        this._deleteConfirm = null;
        this.calendarList.innerHTML = '';

        // Render each group section
        for (const { group, calendars } of renderData.groupedSections) {
            const groupSection = this._listRenderer.createGroupSection(
                group, calendars, searchTerm,
                this.selectedCalendarIds, this.allCalendars, this.calendarGroups
            );
            this.calendarList.appendChild(groupSection);
        }

        // Render ungrouped calendars
        if (renderData.ungroupedCalendars.length > 0) {
            const ungroupedSection = this._listRenderer.createUngroupedSection(
                renderData.ungroupedCalendars, searchTerm,
                this.selectedCalendarIds, this.calendarGroups
            );
            this.calendarList.appendChild(ungroupedSection);
        }
    }

    /**
     * Prepare render data: filter calendars, compute grouped sections and ungrouped list.
     * @private
     * @param {string} searchTerm - Lowercased, trimmed search term
     * @returns {{ filteredCalendars: Array, groupedSections: Array<{group, calendars}>, ungroupedCalendars: Array }}
     */
    _prepareRenderData(searchTerm) {
        // Apply search filter (display name or calendar address)
        const filteredCalendars = searchTerm
            ? this.allCalendars.filter(calendar => calendarMatchesSearch(calendar, searchTerm))
            : this.allCalendars;

        // Build lookup map
        const calendarIdToCalendar = new Map();
        for (const cal of this.allCalendars) {
            calendarIdToCalendar.set(cal.id, cal);
        }

        const filteredIds = new Set(filteredCalendars.map(c => c.id));

        // Compute grouped sections
        const groupedSections = [];
        for (const group of this.calendarGroups) {
            const groupCalendars = group.calendarIds
                .map(id => calendarIdToCalendar.get(id))
                .filter(cal => cal && filteredIds.has(cal.id));

            // Skip groups with no matching calendars during search
            if (searchTerm && groupCalendars.length === 0) continue;

            groupedSections.push({ group, calendars: groupCalendars });
        }

        // Compute ungrouped calendars
        const groupedIds = new Set();
        for (const group of this.calendarGroups) {
            for (const id of group.calendarIds) {
                groupedIds.add(id);
            }
        }

        const ungroupedCalendars = filteredCalendars
            .filter(cal => !groupedIds.has(cal.id))
            .sort((a, b) => {
                if (a.primary && !b.primary) return -1;
                if (!a.primary && b.primary) return 1;
                return (a.summary || '').localeCompare(b.summary || '');
            });

        return { filteredCalendars, groupedSections, ungroupedCalendars };
    }

    /**
     * Clear search
     * @private
     */
    _clearSearch() {
        if (this.searchInput) {
            this.searchInput.value = '';
            this.render();
        }
    }

    /**
     * Toggle calendar selection
     * @private
     */
    async _handleCalendarToggle(event) {
        const calendarId = event.target.closest('[data-calendar-id]')?.dataset.calendarId;
        if (!calendarId) return;

        const previousIds = [...this.selectedCalendarIds];
        const isChecked = event.target.checked;

        if (isChecked) {
            if (!this.selectedCalendarIds.includes(calendarId)) {
                this.selectedCalendarIds.push(calendarId);
            }
        } else {
            this.selectedCalendarIds = this.selectedCalendarIds.filter(id => id !== calendarId);
        }

        try {
            await saveSelectedCalendars(this.selectedCalendarIds);
            // Notify parent via callback with diff info
            if (this.onCalendarSelectionChange) {
                this.onCalendarSelectionChange(this.selectedCalendarIds, {
                    addedIds: isChecked ? [calendarId] : [],
                    removedIds: isChecked ? [] : [calendarId]
                });
            }
            // Update group header checkbox states
            this._updateGroupCheckboxStates();
        } catch (error) {
            this.selectedCalendarIds = previousIds;
            this.render();
            logError('Calendar selection save', error);
            this._listRenderer.showError(window.getLocalizedMessage('calendarSaveError') || 'Failed to save settings', this.calendarList);
        }
    }

    /**
     * Update group header checkbox states without full re-render
     * @private
     */
    _updateGroupCheckboxStates() {
        const calendarIdToCalendar = new Map();
        for (const cal of this.allCalendars) {
            calendarIdToCalendar.set(cal.id, cal);
        }

        for (const group of this.calendarGroups) {
            const header = this.calendarList.querySelector(`.calendar-group-header[data-group-id="${CSS.escape(group.id)}"]`);
            if (!header) continue;

            const checkbox = header.querySelector('input[type="checkbox"]');
            if (!checkbox) continue;

            const validCalendars = group.calendarIds.filter(id => calendarIdToCalendar.has(id));
            const selectedCount = validCalendars.filter(id => this.selectedCalendarIds.includes(id)).length;

            checkbox.indeterminate = false;
            if (selectedCount === 0) {
                checkbox.checked = false;
                checkbox.setAttribute('aria-checked', 'false');
            } else if (selectedCount === validCalendars.length) {
                checkbox.checked = true;
                checkbox.setAttribute('aria-checked', 'true');
            } else {
                checkbox.checked = false;
                checkbox.indeterminate = true;
                checkbox.setAttribute('aria-checked', 'mixed');
            }
        }
    }

    /**
     * Validate selected IDs
     * @private
     */
    _validateSelectedIds(ids) {
        return Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : [];
    }
}
