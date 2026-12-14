/**
 * TimelineCalendarFilter - A button that opens a popover for quick Google
 * Calendar visibility toggling. It sits in the header (mountIn), or pinned to
 * the timeline's top-right corner (attachTo) when no header slot is given.
 * Supports calendar groups for batch toggling, and group views: "All" and a
 * chip per group that shows only that group, at the top of the popover and,
 * when a slot is given (mountViewBar), in a row under the header.
 */
import { Component } from '../base/component.js';
import { sendMessage } from '../../../lib/chrome-messaging.js';
import {
    loadSelectedCalendars, saveSelectedCalendars, loadCalendarGroups,
    loadFilterCollapsedGroups, saveFilterCollapsedGroups
} from '../../../lib/storage/settings-storage.js';
import { isDemoMode, getDemoCalendarGroups, getDemoCalendars } from '../../../lib/demo-data.js';
import { CalendarFilterRenderer, UNGROUPED_FILTER_ID } from './calendar-filter-renderer.js';
import { toggleGroupSelection } from '../../../lib/google/calendar-group-selection.js';
import { selectionForView } from '../../../lib/google/group-view.js';
import { createGroupViewChips, attachChipScroller, revealPressedChip } from './group-view-chips.js';

export class TimelineCalendarFilter extends Component {
    constructor(options = {}) {
        super({
            id: 'timelineCalendarFilter',
            className: 'timeline-calendar-filter',
            ...options
        });

        this.onCalendarChange = options.onCalendarChange || null;
        // "Manage calendars in Settings" at the bottom of the popover
        this.onManageCalendars = options.onManageCalendars || null;
        this.isOpen = false;
        this.calendars = [];
        this.selectedIds = [];
        this.calendarGroups = [];
        // Groups folded in this popover (its own, not the settings page's)
        this.collapsedGroupIds = new Set();
        this.hasFetched = false;
        this.isAuthenticated = false;
        this.searchTerm = '';

        // DOM references
        this.button = null;
        this.dropdown = null;
        this.searchInput = null;
        this.calendarList = null;
        this.refreshBtn = null;
        // The row of group view chips under the header (mountViewBar)
        this.viewBar = null;
        this._viewBarScroller = null;
        this._authReady = null;
        this._viewBarLoading = null;
        this._boundOnStorageChanged = null;

        // Bound handlers
        this._boundOnScroll = null;
        this._rafId = null;
        this._isFetching = false;

        // Serializes selection mutations: rapid or bulk (group) toggles must
        // not interleave their save/rollback steps, which would produce
        // out-of-order storage writes or a rollback clobbering a later change.
        this._opQueue = Promise.resolve();
        this._destroyed = false;

        // Renderer delegate
        this.renderer = new CalendarFilterRenderer({
            onSearchInput: (value) => {
                this.searchTerm = value;
                this.renderer.renderCalendarList(
                    this.calendars, this.selectedIds, this.calendarGroups, this.searchTerm
                );
            },
            onRefreshClick: () => this._refreshCalendars(),
            onCalendarToggle: (calendarId, checked) => this._handleToggle(calendarId, checked),
            onGroupToggle: (group, calendars, checked) => this._handleGroupToggle(group, calendars, checked),
            isGroupCollapsed: (groupId) => this.collapsedGroupIds.has(groupId),
            onGroupCollapse: (groupId, collapsed) => this._handleGroupCollapse(groupId, collapsed),
            onViewSelect: (viewId) => this._applyView(viewId),
            onManageClick: this.onManageCalendars
                ? () => {
                    this._close();
                    this.onManageCalendars();
                }
                : null,
        });
    }

    createElement() {
        const wrapper = super.createElement();
        if (wrapper.children.length > 0) {
            return wrapper;
        }

        // Filter button
        this.button = document.createElement('button');
        this.button.className = 'timeline-calendar-filter-btn';
        this.button.title = this.getMessage('calendarFilterTooltip');
        this.button.setAttribute('aria-label', this.getMessage('calendarFilterTooltip'));
        this.button.setAttribute('aria-expanded', 'false');
        this.button.type = 'button';
        this.button.innerHTML = '<i class="fa-solid fa-sliders"></i>';
        this.addEventListener(this.button, 'click', (e) => {
            e.stopPropagation();
            this._toggle();
        });

        // Dropdown popover
        this.dropdown = document.createElement('div');
        this.dropdown.className = 'timeline-calendar-filter-dropdown';
        this.dropdown.id = 'timeline-calendar-filter-dropdown';
        this.dropdown.setAttribute('role', 'region');
        this.dropdown.setAttribute('aria-label', this.getMessage('calendarFilterTitle'));
        // Takes the focus on open when there is no search box, so Escape
        // and Tab work from there
        this.dropdown.tabIndex = -1;
        this.button.setAttribute('aria-controls', 'timeline-calendar-filter-dropdown');

        // Transparent backdrop to block clicks on events behind the dropdown
        this.backdrop = document.createElement('div');
        this.backdrop.className = 'timeline-calendar-filter-backdrop';
        this.addEventListener(this.backdrop, 'mousedown', (e) => {
            e.stopPropagation();
            e.preventDefault();
            this._close();
            this.button.focus();
        });

        // Escape key closes the dropdown
        this.addEventListener(this.dropdown, 'keydown', (e) => {
            if (e.key === 'Escape') {
                this._close();
                this.button.focus();
            }
        });

        wrapper.appendChild(this.button);
        wrapper.appendChild(this.backdrop);
        wrapper.appendChild(this.dropdown);

        // Check auth and hide if not connected
        this._authReady = this._checkAuthAndVisibility();

        return wrapper;
    }

    /**
     * Mount in a static place (the header) instead of floating over the
     * timeline: no scroll tracking, and header-style button.
     * @param {HTMLElement} target
     */
    mountIn(target) {
        if (!this.element) {
            this.createElement();
        }
        this.element.classList.add('is-in-header');
        target.appendChild(this.element);
        this._listenForWindowBlur();
    }

    /**
     * Close the dropdown when the side panel loses focus (e.g., the user
     * clicks on the main page).
     * @private
     */
    _listenForWindowBlur() {
        if (this._boundOnWindowBlur) return;
        this._boundOnWindowBlur = () => {
            if (this.isOpen) this._close();
        };
        window.addEventListener('blur', this._boundOnWindowBlur);
    }

    /**
     * Attach to the timeline scroll container and sync position on scroll
     * @param {HTMLElement} scrollContainer - The .side-time-table element
     */
    attachTo(scrollContainer) {
        if (!this.element) {
            this.createElement();
        }

        this.scrollContainer = scrollContainer;
        scrollContainer.appendChild(this.element);

        // Initial position
        this._syncPosition();

        // Sync position on scroll (deduplicate rAF calls)
        this._boundOnScroll = () => {
            if (this._rafId) window.cancelAnimationFrame(this._rafId);
            this._rafId = window.requestAnimationFrame(() => {
                this._rafId = null;
                this._syncPosition();
            });
        };
        scrollContainer.addEventListener('scroll', this._boundOnScroll);

        this._listenForWindowBlur();
    }

    /**
     * Check Google auth status and hide button if not authenticated
     * @private
     */
    async _checkAuthAndVisibility() {
        if (isDemoMode()) {
            this.isAuthenticated = true;
            if (this.element) {
                this.element.style.display = '';
            }
            return;
        }

        try {
            const response = await sendMessage({ action: 'checkGoogleAuth' });
            this.isAuthenticated = !!(response && response.authenticated);
        } catch {
            this.isAuthenticated = false;
        }

        if (this.element) {
            this.element.style.display = this.isAuthenticated ? '' : 'none';
        }
    }

    /**
     * Keep button fixed to the visible top-right of the scroll container
     * @private
     */
    _syncPosition() {
        if (!this.element || !this.scrollContainer) return;
        this.element.style.top = `${this.scrollContainer.scrollTop + 8}px`;
    }

    /**
     * Toggle the dropdown open/closed
     * @private
     */
    _toggle() {
        if (this.isOpen) {
            this._close();
        } else {
            this._open();
        }
    }

    /**
     * Open the dropdown
     * @private
     */
    async _open() {
        if (this._isFetching) return;

        this.isOpen = true;
        this.backdrop.classList.add('open');
        this.dropdown.classList.add('open');
        this.button.setAttribute('aria-expanded', 'true');

        if (!this.hasFetched) {
            this._isFetching = true;
            try {
                await this._fetchCalendars();
            } finally {
                this._isFetching = false;
            }
            if (!this.isOpen) return;
            this._focusDropdown();
        } else {
            // Refresh selected state and groups each time. Run through the
            // op queue so the reload observes a settled state rather than
            // racing a toggle's in-flight save.
            this._isFetching = true;
            try {
                await this._enqueue(async () => {
                    const [selectedIds, groups, collapsedIds] = await Promise.all([
                        loadSelectedCalendars(),
                        isDemoMode() ? getDemoCalendarGroups() : loadCalendarGroups(),
                        this._loadCollapsedGroups()
                    ]);
                    if (!this.isOpen) return;
                    this.selectedIds = selectedIds;
                    this.calendarGroups = Array.isArray(groups) ? groups : [];
                    this.collapsedGroupIds = new Set(collapsedIds);
                    // Ensure primary calendar stays in selection
                    const primary = this.calendars.find(c => c.primary);
                    if (primary && !this.selectedIds.includes(primary.id)) {
                        this.selectedIds.unshift(primary.id);
                        try {
                            await saveSelectedCalendars(this.selectedIds);
                        } catch {
                            // Non-critical: primary will be re-added on next open
                        }
                    }
                    if (!this.isOpen) return;
                    this._renderDropdownContent();
                    this._renderViewBar();
                    this._focusDropdown();
                });
            } catch {
                if (this.isOpen) this._renderDropdownContent();
            } finally {
                this._isFetching = false;
            }
        }
    }

    /**
     * Focus the search box when the dropdown opens, or the dropdown itself
     * when the list is short enough to go without one
     * @private
     */
    _focusDropdown() {
        const target = this.searchInput || this.dropdown;
        target?.focus?.();
    }

    /**
     * Close the dropdown
     * @private
     */
    _close() {
        this.isOpen = false;
        this.backdrop.classList.remove('open');
        this.dropdown.classList.remove('open');
        this.button.setAttribute('aria-expanded', 'false');
        this.searchTerm = '';
    }

    /**
     * Fetch calendar list from the background service worker
     * @private
     */
    async _fetchCalendars() {
        this._renderStatus(this.getMessage('calendarFilterLoading'), { busy: true });

        // The refresh button stays, so a failed load can be retried
        const showError = () => this._renderStatus(this.getMessage('calendarFilterError'));

        try {
            const response = await this._requestCalendars();

            // Bail out if dropdown was closed while fetching
            if (!this.isOpen) return;

            if (response.error || !response.calendars) {
                showError();
                return;
            }

            // Apply the calendar/selection state through the op queue so a
            // concurrent toggle's in-flight save cannot be observed
            // half-written (which would desync the rendered checkboxes).
            await this._enqueue(async () => {
                const [selectedIds, groups, collapsedIds] = await Promise.all([
                    loadSelectedCalendars(),
                    isDemoMode() ? getDemoCalendarGroups() : loadCalendarGroups(),
                    this._loadCollapsedGroups()
                ]);
                if (!this.isOpen) return;

                this.calendars = response.calendars;
                this.selectedIds = selectedIds;
                this.calendarGroups = Array.isArray(groups) ? groups : [];
                this.collapsedGroupIds = new Set(collapsedIds);

                // Ensure primary calendar is always included in selection
                const primary = this.calendars.find(c => c.primary);
                if (primary && !this.selectedIds.includes(primary.id)) {
                    this.selectedIds.unshift(primary.id);
                    try {
                        await saveSelectedCalendars(this.selectedIds);
                    } catch {
                        // Non-critical: primary will be re-added on next open
                    }
                }

                if (!this.isOpen) return;
                this.hasFetched = true;
                this._renderDropdownContent();
                this._renderViewBar();
            });
        } catch {
            showError();
        }
    }

    /**
     * The calendar list from the service worker (the demo's own in demo mode)
     * @returns {Promise<{calendars?: Array, error?: string}>}
     * @private
     */
    async _requestCalendars() {
        if (isDemoMode()) {
            return { calendars: await getDemoCalendars() };
        }
        const requestId = `filter-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        return sendMessage({ action: 'getCalendarList', requestId });
    }

    /**
     * Show a status line (loading, error) in the dropdown.
     * @private
     */
    _renderStatus(message, options) {
        const refs = this.renderer.renderStatus(this.dropdown, message, options);
        this.searchInput = null;
        this.calendarList = null;
        this.refreshBtn = refs?.refreshBtn || null;
    }

    /**
     * Delegate rendering to CalendarFilterRenderer, then sync DOM refs back.
     * @private
     */
    _renderDropdownContent() {
        const refs = this.renderer.renderDropdownContent(
            this.dropdown, this.searchTerm, this.calendars, this.selectedIds, this.calendarGroups
        );
        this.searchInput = refs.searchInput;
        this.refreshBtn = refs.refreshBtn;
        this.calendarList = refs.calendarList;
    }

    /**
     * Run a selection-mutating task serially. Tasks are chained so concurrent
     * toggles cannot interleave their compute/save/rollback steps; each task
     * therefore observes the fully-settled state of the one before it.
     * @private
     */
    _enqueue(taskFn) {
        // Skip a queued task entirely once destroyed: its post-destroy state
        // (selectedIds === [], renderer === null) would otherwise persist an
        // empty selection and crash on the renderer.
        const guarded = () => (this._destroyed ? undefined : taskFn());
        const result = this._opQueue.then(guarded, guarded);
        // Keep the chain alive even if a task throws.
        this._opQueue = result.then(() => {}, () => {});
        return result;
    }

    /**
     * Handle group toggle in the filter dropdown
     * @private
     */
    async _handleGroupToggle(group, _calendars, checked) {
        if (group.calendarIds.length === 0) return;

        return this._enqueue(async () => {
            // Snapshot inside the queued task so it reflects any prior toggle.
            const previousIds = [...this.selectedIds];
            const nextIds = toggleGroupSelection({
                group,
                checked,
                selectedIds: this.selectedIds,
                calendars: this.calendars,
                calendarGroups: this.calendarGroups
            });

            this.selectedIds = nextIds;

            try {
                await saveSelectedCalendars(this.selectedIds);
                if (this._destroyed) return;
                this.renderer.renderCalendarList(
                    this.calendars, this.selectedIds, this.calendarGroups, this.searchTerm
                );
                this._refreshViewChips();
                if (this.onCalendarChange) {
                    const addedIds = this.selectedIds.filter(id => !previousIds.includes(id));
                    const removedIds = previousIds.filter(id => !this.selectedIds.includes(id));
                    this.onCalendarChange({ addedIds, removedIds });
                }
            } catch {
                this.selectedIds = previousIds;
                this.renderer?.renderCalendarList(
                    this.calendars, this.selectedIds, this.calendarGroups, this.searchTerm
                );
            }
        });
    }

    /**
     * The groups folded in this popover. Demo mode keeps them in memory
     * only, and a failed read just opens every group.
     * @private
     */
    async _loadCollapsedGroups() {
        if (isDemoMode()) return [...this.collapsedGroupIds];
        try {
            return await loadFilterCollapsedGroups();
        } catch {
            return [];
        }
    }

    /**
     * Remember a group being folded or opened. Ids of groups that no
     * longer exist are dropped on the way.
     * @private
     */
    _handleGroupCollapse(groupId, collapsed) {
        if (collapsed) {
            this.collapsedGroupIds.add(groupId);
        } else {
            this.collapsedGroupIds.delete(groupId);
        }
        if (isDemoMode()) return;

        const known = new Set([UNGROUPED_FILTER_ID, ...this.calendarGroups.map(g => g.id)]);
        const ids = [...this.collapsedGroupIds].filter(id => known.has(id));
        saveFilterCollapsedGroups(ids).catch(() => {
            // Non-critical: the group just opens again next time
        });
    }

    /**
     * Refresh calendars from the API
     * @private
     */
    async _refreshCalendars() {
        if (this._isFetching) return;
        // _fetchCalendars shows the loading state with a spinning refresh
        // icon. It replaces the focused button, so keep the focus in the
        // dropdown (Escape still closes it) and hand it back afterwards.
        const hadFocus = !!this.dropdown?.contains?.(document.activeElement);
        this.hasFetched = false;
        this._isFetching = true;
        try {
            const fetching = this._fetchCalendars();
            if (hadFocus) this.dropdown.focus();
            await fetching;
        } finally {
            this._isFetching = false;
        }
        if (hadFocus && this.isOpen) this.refreshBtn?.focus();
    }

    /**
     * Handle calendar toggle
     * @private
     */
    async _handleToggle(calendarId, checked) {
        return this._enqueue(async () => {
            // Snapshot inside the queued task so it reflects any prior toggle.
            const previousIds = [...this.selectedIds];

            if (checked) {
                this.selectedIds = this.selectedIds.includes(calendarId)
                    ? [...this.selectedIds]
                    : [...this.selectedIds, calendarId];
            } else {
                this.selectedIds = this.selectedIds.filter(id => id !== calendarId);
            }

            try {
                await saveSelectedCalendars(this.selectedIds);
                if (this._destroyed) return;
                // Update group header checkbox states
                this.renderer.updateGroupCheckboxStates(
                    this.calendarList, this.calendars, this.selectedIds, this.calendarGroups
                );
                this._refreshViewChips();
                if (this.onCalendarChange) {
                    this.onCalendarChange({
                        addedIds: checked ? [calendarId] : [],
                        removedIds: checked ? [] : [calendarId]
                    });
                }
            } catch {
                this.selectedIds = previousIds;
                this.renderer?.renderCalendarList(
                    this.calendars, this.selectedIds, this.calendarGroups, this.searchTerm
                );
            }
        });
    }

    // ------------------------------------------------------------------
    // Group views
    // ------------------------------------------------------------------

    /**
     * Show a group view: only that group's calendars (and the main one),
     * or every calendar for ALL_VIEW_ID. Saved as the selection, like a
     * checkbox in the popover.
     * @param {string} viewId
     * @returns {Promise<void>}
     * @private
     */
    _applyView(viewId) {
        return this._enqueue(async () => {
            const nextIds = selectionForView(viewId, {
                calendars: this.calendars,
                calendarGroups: this.calendarGroups
            });
            if (!nextIds) return;

            const previousIds = [...this.selectedIds];
            this.selectedIds = nextIds;
            try {
                await saveSelectedCalendars(this.selectedIds);
                if (this._destroyed) return;
                this.renderer.renderCalendarList(
                    this.calendars, this.selectedIds, this.calendarGroups, this.searchTerm
                );
                this._refreshViewChips();
                if (this.onCalendarChange) {
                    const addedIds = this.selectedIds.filter(id => !previousIds.includes(id));
                    const removedIds = previousIds.filter(id => !this.selectedIds.includes(id));
                    this.onCalendarChange({ addedIds, removedIds });
                }
            } catch {
                this.selectedIds = previousIds;
                this.renderer?.renderCalendarList(
                    this.calendars, this.selectedIds, this.calendarGroups, this.searchTerm
                );
                this._refreshViewChips();
            }
        });
    }

    /**
     * Bring the chips in the popover and under the header up to date with
     * the selection.
     * @private
     */
    _refreshViewChips() {
        if (this.isOpen && this.calendarList) {
            this.renderer?.renderViewChips(this.dropdown, this.calendars, this.selectedIds, this.calendarGroups);
        }
        this._renderViewBar();
    }

    /**
     * Put the group view chips in a row under the header. The row only
     * shows once there are groups and Google is connected; it follows
     * changes made on the settings page (groups, their colours and order,
     * the selection) through storage.
     * @param {HTMLElement} slot
     */
    mountViewBar(slot) {
        if (!slot) return;
        if (!this.element) {
            this.createElement();
        }
        this.viewBar = slot;
        this.viewBar.hidden = true;
        // Too many groups for one line: faded edges, wheel scrolls sideways
        this._viewBarScroller = attachChipScroller(slot);

        if (!this._boundOnStorageChanged && chrome?.storage?.onChanged) {
            this._boundOnStorageChanged = (changes, areaName) => {
                if (areaName !== 'sync') return;
                if (changes.calendarGroups || changes.selectedCalendars) {
                    this._loadViewBar();
                }
            };
            chrome.storage.onChanged.addListener(this._boundOnStorageChanged);
        }
        this._loadViewBar();
    }

    /**
     * Read the groups and the selection (and the calendars, the first
     * time), then draw the row under the header.
     * @returns {Promise<void>}
     * @private
     */
    _loadViewBar() {
        if (!this.viewBar || this._destroyed) return Promise.resolve();
        // One load at a time; a change arriving meanwhile loads again after
        if (this._viewBarLoading) {
            this._viewBarReloadWanted = true;
            return this._viewBarLoading;
        }
        this._viewBarLoading = (async () => {
            try {
                await this._authReady;
                if (this._destroyed) return;
                if (!this.isAuthenticated) {
                    this._renderViewBar();
                    return;
                }
                const groups = isDemoMode() ? await getDemoCalendarGroups() : await loadCalendarGroups();
                if (this._destroyed) return;
                if (!Array.isArray(groups) || groups.length === 0) {
                    this.calendarGroups = [];
                    this._renderViewBar();
                    return;
                }
                if (this.calendars.length === 0) {
                    const response = await this._requestCalendars();
                    if (this._destroyed) return;
                    if (response?.error || !Array.isArray(response?.calendars)) {
                        this._renderViewBar();
                        return;
                    }
                    if (this.calendars.length === 0) this.calendars = response.calendars;
                }
                await this._enqueue(async () => {
                    const selectedIds = await loadSelectedCalendars();
                    this.calendarGroups = groups;
                    this.selectedIds = Array.isArray(selectedIds) ? selectedIds : [];
                    this._refreshViewChips();
                });
            } catch {
                this._renderViewBar();
            } finally {
                this._viewBarLoading = null;
                if (this._viewBarReloadWanted && !this._destroyed) {
                    this._viewBarReloadWanted = false;
                    this._loadViewBar();
                }
            }
        })();
        return this._viewBarLoading;
    }

    /**
     * Draw (or hide) the row under the header from the current state.
     * @private
     */
    _renderViewBar() {
        const bar = this.viewBar;
        if (!bar) return;
        const show = this.isAuthenticated && this.calendarGroups.length > 0 && this.calendars.length > 0;
        bar.innerHTML = '';
        bar.hidden = !show;
        if (!show) return;
        bar.appendChild(createGroupViewChips({
            calendars: this.calendars,
            calendarGroups: this.calendarGroups,
            selectedIds: this.selectedIds,
            onSelect: (viewId) => this._applyView(viewId),
            className: 'is-in-bar'
        }));
        // Keep the chosen group in view, then refresh the faded edges
        revealPressedChip(bar);
        this._viewBarScroller?.update();
    }

    /**
     * Refresh auth visibility (e.g., after sign-in)
     */
    async refreshVisibility() {
        this._authReady = this._checkAuthAndVisibility();
        await this._authReady;
        await this._loadViewBar();
    }

    /**
     * Clean up resources
     */
    destroy() {
        this._destroyed = true;
        this.isOpen = false;
        if (this._rafId) {
            window.cancelAnimationFrame(this._rafId);
            this._rafId = null;
        }
        if (this._boundOnScroll && this.scrollContainer) {
            this.scrollContainer.removeEventListener('scroll', this._boundOnScroll);
            this._boundOnScroll = null;
        }
        if (this._boundOnWindowBlur) {
            window.removeEventListener('blur', this._boundOnWindowBlur);
            this._boundOnWindowBlur = null;
        }
        if (this._boundOnStorageChanged) {
            chrome?.storage?.onChanged?.removeListener(this._boundOnStorageChanged);
            this._boundOnStorageChanged = null;
        }
        if (this._viewBarScroller) {
            this._viewBarScroller.destroy();
            this._viewBarScroller = null;
        }
        if (this.viewBar) {
            this.viewBar.innerHTML = '';
            this.viewBar.hidden = true;
            this.viewBar = null;
        }
        this.scrollContainer = null;
        this.button = null;
        this.backdrop = null;
        this.dropdown = null;
        this.searchInput = null;
        this.calendarList = null;
        this.refreshBtn = null;
        this.calendars = [];
        this.selectedIds = [];
        this.calendarGroups = [];
        this.collapsedGroupIds = new Set();
        this.renderer = null;
        super.destroy();
    }
}
