/**
 * SideTimeTable - Side Panel Timetable Management (Component Version)
 *
 * Business logic delegated to service classes:
 * - EventLoadingService: event loading, debounce, scroll positioning
 * - ThemeService: color theme, dark mode, scrollbar settings
 * - OnboardingService: tutorial, initial setup, changelog
 * - DateNavigationService: current date state (existing)
 * - LocalEventService: local event CRUD (existing)
 */

import {
    SidePanelComponentManager,
    HeaderComponent,
    TimelineComponent,
    LocalEventModal,
    GoogleEventModal,
    AlertModal,
    WhatsNewModal,
    ReviewModal,
    TutorialComponent,
    InitialSetupComponent,
    MemoComponent
} from './components';

import { AllDayEventsComponent } from './components/timeline/all-day-events-component.js';
import { EventLayoutManager } from './event-layout-manager.js';
import { GoogleEventManager, LocalEventManager } from './event-managers.js';
import { LocalEventService } from '../services/local-event-service.js';
import { DateNavigationService } from '../services/date-navigation-service.js';
import { EventLoadingService } from '../services/event-loading-service.js';
import { EventFocusService } from '../services/event-focus-service.js';
import { consumePendingEventFocus } from '../lib/event-focus.js';
import { AlarmManager } from '../lib/alarm-manager.js';
import { ThemeService } from '../services/theme-service.js';
import { OnboardingService } from '../services/onboarding-service.js';
import { buildRfc3339DateTime, isSameDay, parseDateString } from '../lib/time-utils.js';
import { getFormattedDateFromDate } from '../lib/utils.js';
import { loadSettings, loadSelectedCalendars } from '../lib/storage/settings-storage.js';
import { migrateEventDataToLocal } from '../lib/storage/event-storage.js';
import { cleanupObsoleteStorageKeys } from '../lib/storage/storage-cleanup.js';
import { sendMessage } from '../lib/chrome-messaging.js';
import { setDemoMode, isDemoMode } from '../lib/demo-data.js';
import { filterWritableCalendars } from '../lib/google/google-event-utils.js';
import { pickDuplicateCalendarId, prefillFromGoogleEvent, prefillFromLocalEvent } from '../lib/event-duplicate.js';
import { refreshDisplayPrefs } from '../lib/i18n/display-prefs.js';
import { installKeyboardShortcuts, SHORTCUT_ACTIONS } from './keyboard-shortcuts.js';

// The reload message listener
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "reloadSideTimeTable") {
        sendResponse({ success: true });
        location.reload();
    }
    else if (request.action === "calendarSelectionChanged") {
        sendResponse({ success: true });
        const controller = window.sidePanelController;
        if (controller) {
            controller._handleCalendarToggle(request.changeInfo);
        }
    }
    else if (request.action === "focusEvent") {
        // Sent when a reminder notification is clicked while the panel is
        // already open (a panel that opens in response to the click picks the
        // request up from storage during startup instead).
        sendResponse({ success: true });
        const controller = window.sidePanelController;
        if (controller) {
            controller.focusPendingEvent();
        }
    }
});

/**
 * SidePanelUIController - The component-based UI management class
 */
class SidePanelUIController {
    constructor() {
        // The component management
        this.componentManager = new SidePanelComponentManager();

        // The individual component references
        this.headerComponent = null;
        this.timelineComponent = null;
        this.localEventModal = null;
        this.googleEventModal = null;
        this.alertModal = null;
        this.whatsNewModal = null;
        this.reviewModal = null;
        this.tutorialComponent = null;
        this.initialSetupComponent = null;
        this.memoComponent = null;

        // Services
        this.localEventService = new LocalEventService();
        this.dateNavService = new DateNavigationService();
        this.eventLoadingService = new EventLoadingService();
        this.eventFocusService = new EventFocusService();
        this.themeService = new ThemeService();
        this.onboardingService = new OnboardingService();

        // The state management
        this.updateInterval = null;
    }

    /**
     * Initialize
     */
    async initialize() {
        try {
            // Load locale messages based on the user's language setting
            if (window.loadLocalizedMessages) {
                await window.loadLocalizedMessages();
            }

            // The language and 12/24-hour setting times are written in
            await refreshDisplayPrefs();

            // Migrate event data from sync to local storage (one-time)
            await migrateEventDataToLocal();

            // Clean up obsolete storage keys
            await cleanupObsoleteStorageKeys();

            // Check the demo mode via the URL parameter
            const urlParams = new URLSearchParams(window.location.search);
            if (urlParams.get('demo') === 'true') {
                setDemoMode(true);
            }

            // Remove the existing DOM elements (prevent duplicates)
            this._removeExistingElements();

            // Create and register the components
            await this._createComponents();

            // Initialize the existing manager classes
            await this._initializeManagers();

            // Set up the event listeners
            this._setupEventListeners();

            // Load the initial data
            await this._loadInitialData();

            // Start the periodic updates
            this._startPeriodicUpdate();


        } catch (error) {
            console.error('Side panel UI initialization error:', error);
            this._showError(window.getLocalizedMessage?.('initializationError') || 'Initialization error', error.message);
        }
    }

    /**
     * Remove the existing DOM elements (prevent duplicates)
     * @private
     */
    _removeExistingElements() {
        // Remove the existing auth expired banner
        const existingBanner = document.getElementById('authExpiredBanner');
        if (existingBanner) {
            existingBanner.remove();
        }

        // Remove the existing header element
        const existingHeader = document.getElementById('sideTimeTableHeaderWrapper');
        if (existingHeader) {
            existingHeader.remove();
        }

        // Remove the existing all-day events section
        const existingAllDay = document.getElementById('allDayEventsSection');
        if (existingAllDay) {
            existingAllDay.remove();
        }

        // Remove the existing timetable element
        const existingTimeTable = document.getElementById('sideTimeTable');
        if (existingTimeTable) {
            existingTimeTable.remove();
        }

        // Remove the existing memo element
        const existingMemo = document.getElementById('memoPanelWrapper');
        if (existingMemo) {
            existingMemo.remove();
        }

        // Remove the existing modal elements
        const existingModals = [
            'localEventDialog',
            'googleEventDialog',
            'alertModal',
            'whatsNewModal',
            'reviewModal',
            'tutorialOverlay',
            'initialSetupOverlay'
        ];

        existingModals.forEach(modalId => {
            const modal = document.getElementById(modalId);
            if (modal) {
                modal.remove();
            }
        });

        // Remove the current time line element
        const existingTimeLine = document.getElementById('currentTimeLine');
        if (existingTimeLine) {
            existingTimeLine.remove();
        }

        // Remove the other potentially duplicate elements
        const duplicateElements = document.querySelectorAll('[id*="sideTimeTable"], [id*="EventDialog"], [id*="Modal"]');
        duplicateElements.forEach(element => element.remove());
    }

    /**
     * Create and register the components
     * @private
     */
    async _createComponents() {
        // The header component
        this.headerComponent = new HeaderComponent({
            onAddEvent: () => this._handleAddLocalEvent(),
            onDateChange: (date) => this._handleDateChange(date),
            onSettingsClick: () => this._openSettings(),
            onSyncClick: () => this._handleSyncReminders()
        });

        // The timeline component
        this.timelineComponent = new TimelineComponent({
            showCurrentTimeLine: true,
            onDragCreate: (startTime, endTime) => this._handleAddLocalEvent(startTime, endTime),
            onEventMove: (target, times) => this._handleMoveEvent(target, times),
            onCalendarChange: (changeInfo) => this._handleCalendarToggle(changeInfo),
            // The calendar filter lives in the header, beside settings
            getFilterMount: () => this.headerComponent.getFilterSlot(),
            // The group view chips, in a row under the header
            getViewBarMount: () => this.headerComponent.getGroupBarSlot(),
            // Its "Manage calendars in Settings" link
            onManageCalendars: () => this._openSettings(),
            onBackToToday: () => this.headerComponent.setToday()
        });

        // The all-day events component (between header and timeline)
        this.allDayEventsComponent = new AllDayEventsComponent();

        // The modal components
        this.localEventModal = new LocalEventModal({
            onSave: (eventData, mode, scope) => this._handleSaveLocalEvent(eventData, mode, scope),
            onSaveGoogle: (eventResource, calendarId, requestId, options) =>
                this._handleSaveGoogleEvent(eventResource, calendarId, requestId, options),
            // People from the loaded events, suggested while adding guests
            getGuestDirectory: () => this.googleEventManager?.guestDirectory || null,
            onDelete: (event, deleteType) => this._handleDeleteLocalEvent(event, deleteType),
            onCancel: () => this._handleCancelLocalEvent(),
            onDuplicate: (event, { toGoogle }) => this._handleDuplicateLocalEvent(event, toGoogle),
            canMoveToGoogle: async () => (await this._getWritableCalendars()).writable.length > 0,
            getCurrentDate: () => this.dateNavService.getDate()
        });

        this.googleEventModal = new GoogleEventModal({
            onRsvpResponse: () => this._loadEventsForCurrentDate(),
            onSaveEdit: (calendarId, eventId, patch, requestId) => this._handleUpdateGoogleEvent(calendarId, eventId, patch, requestId),
            onDelete: (calendarId, eventId, requestId) => this._handleDeleteGoogleEvent(calendarId, eventId, requestId),
            onDuplicate: (event) => this._handleDuplicateGoogleEvent(event)
        });

        this.alertModal = new AlertModal();

        this.whatsNewModal = new WhatsNewModal();

        this.reviewModal = new ReviewModal();

        this.tutorialComponent = new TutorialComponent({
            onComplete: () => this._onTutorialComplete()
        });

        this.initialSetupComponent = new InitialSetupComponent({
            onComplete: () => this._onSetupComplete()
        });

        // Register with the component manager
        this.componentManager.register('header', this.headerComponent);
        this.componentManager.register('allDayEvents', this.allDayEventsComponent);
        this.componentManager.register('timeline', this.timelineComponent);
        this.componentManager.register('localEventModal', this.localEventModal);
        this.componentManager.register('googleEventModal', this.googleEventModal);
        this.componentManager.register('alertModal', this.alertModal);
        this.componentManager.register('whatsNewModal', this.whatsNewModal);
        this.componentManager.register('reviewModal', this.reviewModal);
        this.componentManager.register('tutorial', this.tutorialComponent);
        this.componentManager.register('initialSetup', this.initialSetupComponent);

        this.memoComponent = new MemoComponent();
        this.componentManager.register('memo', this.memoComponent);

        // Add to the DOM
        const container = document.getElementById('side-panel-container') || document.body;
        this.headerComponent.appendTo(container);
        this.allDayEventsComponent.appendTo(container);
        this.timelineComponent.appendTo(container);
        this.memoComponent.appendTo(container);
        this.localEventModal.appendTo(container);
        this.googleEventModal.appendTo(container);
        this.alertModal.appendTo(container);
        this.whatsNewModal.appendTo(container);
        this.reviewModal.appendTo(container);
        this.tutorialComponent.appendTo(container);
        this.initialSetupComponent.appendTo(container);

        // Initialize all the components
        this.componentManager.initializeAll();

        // Apply localization to dynamically created elements
        if (window.localizeHtmlPageWithLang) {
            await window.localizeHtmlPageWithLang();
        }

        this._setupKeyboardShortcuts();

        // Reinitialize the managers after component initialization
        await this._reinitializeManagers();
    }

    /**
     * ← / → previous / next day, T today, N new event. They go through the
     * header's buttons, so they are off whenever those are disabled.
     * @private
     */
    _setupKeyboardShortcuts() {
        const header = this.headerComponent;
        this._removeKeyboardShortcuts = installKeyboardShortcuts({
            handlers: {
                [SHORTCUT_ACTIONS.PREV_DAY]: () => header.prevDateButton?.click(),
                [SHORTCUT_ACTIONS.NEXT_DAY]: () => header.nextDateButton?.click(),
                [SHORTCUT_ACTIONS.TODAY]: () => {
                    if (header.dateButton?.disabled || header.isToday()) return;
                    header.setToday();
                },
                [SHORTCUT_ACTIONS.NEW_EVENT]: () => header.addEventButton?.click()
            },
            isBlocked: () => this._isKeyboardTaken()
        });
    }

    /**
     * Whether a dialog, popover, overlay or drag has the keyboard, so the
     * panel's shortcuts stay quiet.
     * @private
     */
    _isKeyboardTaken() {
        const modals = [
            this.localEventModal,
            this.googleEventModal,
            this.alertModal,
            this.whatsNewModal,
            this.reviewModal
        ];
        if (modals.some(modal => modal?.isVisible())) return true;
        if (this.tutorialComponent?._isActive() || this.initialSetupComponent?._isActive()) return true;
        if (this.timelineComponent?.calendarFilter?.isOpen) return true;
        if (this.timelineComponent?.eventDragController?.isDragging()) return true;
        // The header's month calendar, time lists, the "this event / all
        // events" dialog
        return !!document.querySelector(':popover-open, .delete-recurring-overlay');
    }

    /**
     * Reinitialize managers after component initialization
     * @private
     */
    async _reinitializeManagers() {
        // Reinitialize the managers when DOM elements definitely exist
        const timeTableBase = document.getElementById('sideTimeTableBase');

        if (timeTableBase) {
            // Recreate the EventLayoutManager
            this.eventLayoutManager = new EventLayoutManager(timeTableBase);

            // Update the eventLayoutManager of event managers
            if (this.googleEventManager) {
                this.googleEventManager.eventLayoutManager = this.eventLayoutManager;
                this.googleEventManager.setAllDayEventsContainer(
                    this.allDayEventsComponent.getContainer()
                );
            }
            if (this.localEventManager) {
                this.localEventManager.eventLayoutManager = this.eventLayoutManager;

                // Set the event click callback
                this.localEventManager.setEventClickCallback((event) => {
                    this.localEventModal.showView(event);
                });
            }

            // Update the event loading service deps with the new layout manager
            this.eventLoadingService.setDeps({
                allDayEventsComponent: this.allDayEventsComponent,
                timelineComponent: this.timelineComponent,
                eventLayoutManager: this.eventLayoutManager,
                localEventManager: this.localEventManager,
                googleEventManager: this.googleEventManager
            });
        }
    }

    /**
     * Initialize existing manager classes
     * @private
     */
    async _initializeManagers() {
        // Initialize the layout manager
        const timeTableBase = document.getElementById('sideTimeTableBase') || this.timelineComponent.element?.querySelector('.side-time-table-base');
        this.eventLayoutManager = new EventLayoutManager(timeTableBase);

        // Initialize the Google event manager
        this.googleEventManager = new GoogleEventManager(
            this.timelineComponent.getGoogleEventsContainer(),
            this.eventLayoutManager
        );

        // Set auth expiry callback
        this.googleEventManager.onAuthExpired = () => {
            this._invalidateWritableCalendarsCache();
            const container = document.getElementById('side-panel-container') || document.body;
            const insertBeforeEl = this.allDayEventsComponent?.element || this.timelineComponent?.element;
            this._showAuthExpiredBanner(container, insertBeforeEl);
        };

        // Set all-day events container
        this.googleEventManager.setAllDayEventsContainer(
            this.allDayEventsComponent.getContainer()
        );

        // Initialize the local event manager
        this.localEventManager = new LocalEventManager(
            this.timelineComponent.getLocalEventsContainer(),
            this.eventLayoutManager
        );

        // Set the event click callback
        this.localEventManager.setEventClickCallback((event) => {
            this.localEventModal.showView(event);
        });

        // Inject dependencies into the event loading service
        this.eventLoadingService.setDeps({
            allDayEventsComponent: this.allDayEventsComponent,
            timelineComponent: this.timelineComponent,
            eventLayoutManager: this.eventLayoutManager,
            localEventManager: this.localEventManager,
            googleEventManager: this.googleEventManager
        });

        // Load the settings and apply initial configuration
        await this._applyInitialSettings();
    }

    /**
     * Apply initial configuration
     * @private
     */
    async _applyInitialSettings() {
        try {
            const settings = await loadSettings();

            // Set the work time background. Its colour comes from the theme
            // (--side-calendar-work-time-color), not the stored workTimeColor:
            // that copy is only as fresh as the last time settings were saved,
            // so it could paint a light band into a dark theme.
            if (settings.openTime && settings.closeTime) {
                this.timelineComponent.setWorkTimeBackground(settings.openTime, settings.closeTime);
            }

            // Apply theme and scrollbar settings via service
            await this.themeService.applyTheme(settings);
            await this.themeService.applyScrollbarSetting(settings);

            // Show the current date. Quietly: _loadInitialData() loads its
            // events, and a date change would fetch them again 300ms later
            this.headerComponent.setCurrentDate(this.dateNavService.getDate(), { notify: false });

        } catch (error) {
            console.warn('Failed to apply initial configuration:', error);
        }
    }

    /**
     * Set up event listeners
     * @private
     */
    _setupEventListeners() {
        this._setupLocalization();
    }

    /**
     * Set up localization
     * @private
     */
    _setupLocalization() {
        if (window.localizeElementText) {
            window.localizeElementText(document.body);
            this.componentManager.localizeAll();
        }
    }

    /**
     * Load initial data
     * @private
     */
    async _loadInitialData() {
        // Auto-sync reminders when side panel opens (throttled to 5 minutes)
        // Auto-sync reminders with throttle (fire-and-forget)
        sendMessage({ action: 'autoSyncReminders' }).catch(() => {});

        // Set initial date to TimelineComponent
        this.timelineComponent.setCurrentDate(this.dateNavService.getDate());

        await this._loadEventsForCurrentDate();
        this.eventLoadingService.scrollToAppropriateTime(
            this.dateNavService.isViewingToday(),
            this.timelineComponent
        );

        // If the panel was opened from a reminder notification, jump to that
        // event instead of leaving the default scroll position.
        await this.focusPendingEvent();

        // Show tutorial on first launch, then initial setup, then changelog
        const onboardingShown = await this.onboardingService.startOnboardingFlow(
            this.tutorialComponent,
            this.initialSetupComponent,
            this.whatsNewModal
        );

        // Track the panel open; ask for a review only when no other dialog opened
        await this.reviewModal.trackOpenAndMaybeShow({ allowPrompt: !onboardingShown });
    }

    // ── Event loading ────────────────────────────────────────────────

    /**
     * Load events for current date
     * @private
     */
    async _loadEventsForCurrentDate() {
        await this.eventLoadingService.loadEventsForDate(
            this.dateNavService.getDate()
        );
    }

    /**
     * Handle calendar toggle with incremental update
     * @param {Object} changeInfo
     * @private
     */
    async _handleCalendarToggle(changeInfo) {
        // The displayed-calendar set feeds the create modal's Google destination
        this._invalidateWritableCalendarsCache();
        await this.eventLoadingService.handleCalendarToggle(
            changeInfo,
            this.dateNavService.getDate(),
            () => this._loadEventsForCurrentDate()
        );
    }

    // ── Date navigation ──────────────────────────────────────────────

    /**
     * Date change handler
     * @private
     */
    _handleDateChange(date) {
        this.dateNavService.setDate(date);
        const currentDate = this.dateNavService.getDate();

        // Immediately remove the old date events
        this.allDayEventsComponent.clear();
        this.timelineComponent.clearAllEvents();

        if (this.eventLayoutManager) {
            this.eventLayoutManager.clearAllEvents();
        }

        // Set the date to TimelineComponent
        this.timelineComponent.setCurrentDate(currentDate);

        // Reload the events
        this.eventLoadingService.debounceLoadEvents(() => this._loadEventsForCurrentDate());

        // Update the current time line display
        this.timelineComponent.setCurrentTimeLineVisible(this.dateNavService.isViewingToday());

        // Adjust the scroll position
        this.eventLoadingService.scrollToAppropriateTime(
            this.dateNavService.isViewingToday(),
            this.timelineComponent
        );
    }

    /**
     * Navigate to a date and wait for its events to be on screen.
     * Unlike the header-driven date change this skips the debounce, because
     * the caller needs the events before it can act on them.
     * @param {Date} date
     * @private
     */
    async _navigateToDate(date) {
        this.dateNavService.setDate(date);
        const currentDate = this.dateNavService.getDate();

        // Quietly: this loads the events below, without the debounce
        this.headerComponent.setCurrentDate(currentDate, { notify: false });

        // Immediately remove the old date events
        this.allDayEventsComponent.clear();
        this.timelineComponent.clearAllEvents();
        if (this.eventLayoutManager) {
            this.eventLayoutManager.clearAllEvents();
        }

        this.timelineComponent.setCurrentDate(currentDate);
        this.timelineComponent.setCurrentTimeLineVisible(this.dateNavService.isViewingToday());

        await this._loadEventsForCurrentDate();
    }

    // ── Event focus ──────────────────────────────────────────────────

    /**
     * Act on a pending "show me this event" request, if one was parked by the
     * service worker (reminder notification click).
     * @returns {Promise<boolean>} whether an event was focused
     */
    async focusPendingEvent() {
        try {
            const focus = await consumePendingEventFocus();
            if (!focus) {
                return false;
            }
            return await this.focusEvent(focus);
        } catch (error) {
            console.warn('Failed to focus the requested event:', error);
            return false;
        }
    }

    /**
     * Show a specific event: switch to its date if needed, then scroll to it
     * and highlight it.
     * @param {{eventId: string, dateStr: string}} focus
     * @returns {Promise<boolean>} whether the event was found on the timeline
     */
    async focusEvent(focus) {
        if (!focus || !focus.eventId) {
            return false;
        }

        const targetDate = parseDateString(focus.dateStr);
        if (targetDate && !isSameDay(targetDate, this.dateNavService.getDate())) {
            await this._navigateToDate(targetDate);
        }

        return this.eventFocusService.focusEvent(focus.eventId, {
            timelineComponent: this.timelineComponent
        });
    }

    // ── Local event CRUD ─────────────────────────────────────────────

    /**
     * Local event addition handler
     * @private
     */
    async _handleAddLocalEvent(startTime, endTime) {
        if (!startTime) {
            const now = new Date();
            startTime = `${String(now.getHours()).padStart(2, '0')}:${String(Math.floor(now.getMinutes() / 15) * 15).padStart(2, '0')}`;
            const endHour = Math.min(now.getHours() + 1, 23);
            const endMinutes = now.getHours() >= 23 ? 59 : Math.floor(now.getMinutes() / 15) * 15;
            endTime = `${String(endHour).padStart(2, '0')}:${String(endMinutes).padStart(2, '0')}`;
        }

        await this._openCreateDialog(startTime, endTime);
    }

    /**
     * Open the create dialog, then offer the Google destination once the
     * writable calendars are known.
     * @param {string} startTime
     * @param {string} endTime
     * @param {Object} [options] - A form filled in from another event (see
     *   LocalEventModal.showCreate); `calendarOf` is the event whose calendar
     *   a Google copy should start on
     * @private
     */
    async _openCreateDialog(startTime, endTime, options = {}) {
        const { calendarOf = null, ...createOptions } = options;

        // Open immediately in local mode so the modal never waits on the network.
        this.localEventModal.showCreate(startTime, endTime, [], createOptions);

        // Enrich with the Google save destination once writable calendars resolve.
        // A token guards against a stale fetch applying to a later modal open.
        const token = (this._addEventToken = (this._addEventToken || 0) + 1);
        const { writable, hiddenWritable } = await this._getWritableCalendars();
        if (token === this._addEventToken) {
            if (calendarOf) {
                this.localEventModal.formBuilder.preferredCalendarId = pickDuplicateCalendarId(calendarOf, writable);
            }
            this.localEventModal.setGoogleAvailability(writable, { hiddenWritable });
        }
    }

    /**
     * "Duplicate" or "Move to Google" on a local event: the create form,
     * filled in from it. A move starts on Google and removes the local event
     * once the Google one is made.
     * @param {Object} event
     * @param {boolean} toGoogle
     * @private
     */
    async _handleDuplicateLocalEvent(event, toGoogle) {
        const prefill = prefillFromLocalEvent(event, this.dateNavService.getDate());
        await this._openCreateDialog(prefill.startTime, prefill.endTime, {
            prefill,
            purpose: toGoogle ? 'move' : 'duplicate',
            source: toGoogle ? 'google' : 'local',
            moveFrom: toGoogle ? event : null
        });
    }

    /**
     * "Duplicate" on a Google event: the create form filled in from it, on
     * Google and its calendar when the user can write there.
     * @param {Object} event
     * @private
     */
    async _handleDuplicateGoogleEvent(event) {
        this.googleEventModal.hide();
        const prefill = prefillFromGoogleEvent(event);
        await this._openCreateDialog(prefill.startTime, prefill.endTime, {
            prefill,
            purpose: 'duplicate',
            source: 'google',
            calendarOf: event
        });
    }

    /**
     * After creating an event: show the day it went on. Stays put (and just
     * reloads) when that is the day being viewed.
     * @param {Date|null} date
     * @private
     */
    async _showCreatedOn(date) {
        if (date && !isSameDay(date, this.dateNavService.getDate())) {
            await this._navigateToDate(date);
        } else {
            await this._loadEventsForCurrentDate();
        }
    }

    /**
     * Fetch the Google calendars the user can write to (owner/writer),
     * restricted to those currently displayed on the timeline.
     * `hiddenWritable` reports the "writable calendars exist but none are
     * displayed" case so the modal can explain why Google saving is absent.
     *
     * The result is cached briefly — the calendar list changes rarely, and
     * without a cache every "+" click costs a live Google API round-trip.
     * The cache is invalidated on calendar-selection changes and expires on
     * its own so auth/list changes are picked up quickly.
     * @returns {Promise<{writable: Array, hiddenWritable: boolean}>}
     * @private
     */
    async _getWritableCalendars() {
        const NONE = { writable: [], hiddenWritable: false };

        // Google event creation is not supported in demo mode
        if (isDemoMode()) {
            return NONE;
        }

        const CACHE_TTL_MS = 60 * 1000;
        if (this._writableCalendarsCache &&
            Date.now() - this._writableCalendarsCache.ts < CACHE_TTL_MS) {
            return this._writableCalendarsCache.result;
        }

        try {
            // Require the integration to be enabled, not just an available token:
            // the timeline only renders Google events when googleIntegrated is on
            // (GoogleEventManager.fetchEvents), so offering a Google save
            // destination without it would create events that never display.
            const settings = await loadSettings();
            if (settings.googleIntegrated !== true) {
                return NONE;
            }

            // No auth pre-flight: getCalendarList itself fails with an auth
            // error when unauthenticated, which the catch below maps to NONE.
            const requestId = `create-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            const response = await sendMessage({ action: 'getCalendarList', requestId });
            if (!response || response.error || !Array.isArray(response.calendars)) {
                return NONE;
            }

            // Only offer calendars that are both writable AND currently displayed,
            // so a newly created event is guaranteed to appear on the timeline
            // (fetchEvents renders only selectedCalendars).
            const selectedIds = await loadSelectedCalendars();
            const writable = filterWritableCalendars(response.calendars, selectedIds);
            const result = {
                writable,
                hiddenWritable: writable.length === 0 &&
                    filterWritableCalendars(response.calendars).length > 0
            };

            this._writableCalendarsCache = { result, ts: Date.now() };
            return result;
        } catch {
            return NONE;
        }
    }

    /**
     * Drop the cached writable-calendar list (selection or auth changed).
     * @private
     */
    _invalidateWritableCalendarsCache() {
        this._writableCalendarsCache = null;
    }

    /**
     * Google event save handler. Returns whether creation succeeded so the
     * modal can stay open (preserving the user's input) on failure.
     * @returns {Promise<boolean>}
     * @private
     */
    async _handleSaveGoogleEvent(eventResource, calendarId, requestId, { sendUpdates, date = null, moveFrom = null } = {}) {
        try {
            // The modal supplies a retry-stable id; fall back for older callers
            requestId = requestId || `create-evt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            const response = await sendMessage({
                action: 'createEvent',
                calendarId,
                event: eventResource,
                requestId,
                ...(sendUpdates ? { sendUpdates } : {})
            });

            if (!response || !response.success) {
                if (response && response.authExpired && this.googleEventManager) {
                    this.googleEventManager.onAuthExpired?.();
                }
                console.error('Google event create failed:', (response && response.error) || 'Unknown error');
                return false;
            }

            // Moved from a local event: that one goes now that the Google one
            // exists (on the day being viewed, where it was opened from). A
            // failure here leaves both, which is the safe side.
            if (moveFrom) {
                try {
                    await this.localEventService.deleteEvent(moveFrom, 'this', this.dateNavService.getDate());
                    await this._syncRemindersIfNeeded();
                } catch (error) {
                    console.error('Local event removal after move failed:', error);
                    this.alertModal.showError(window.getLocalizedMessage('localEventDeleteFailed'), null, { detail: error.message });
                }
            }

            // Reload events so the newly created Google event appears
            await this._showCreatedOn(date);
            return true;
        } catch (error) {
            console.error('Google event save error:', error);
            return false;
        }
    }

    /**
     * Google event update handler (events.patch). Returns whether the update
     * succeeded so the modal can stay open (preserving input) on failure.
     * @returns {Promise<boolean>}
     * @private
     */
    async _handleUpdateGoogleEvent(calendarId, eventId, patchResource, requestId) {
        try {
            requestId = requestId || `update-evt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            const response = await sendMessage({
                action: 'updateEvent',
                calendarId,
                eventId,
                event: patchResource,
                requestId
            });

            if (!response || !response.success) {
                if (response && response.authExpired && this.googleEventManager) {
                    this.googleEventManager.onAuthExpired?.();
                }
                console.error('Google event update failed:', (response && response.error) || 'Unknown error');
                return false;
            }

            // Reload events so the updated Google event is redrawn
            await this._loadEventsForCurrentDate();
            return true;
        } catch (error) {
            console.error('Google event update error:', error);
            return false;
        }
    }

    /**
     * Google event delete handler (events.delete). Returns whether the
     * deletion succeeded so the modal can stay open on failure.
     * @returns {Promise<boolean>}
     * @private
     */
    async _handleDeleteGoogleEvent(calendarId, eventId, requestId) {
        try {
            requestId = requestId || `delete-evt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            const response = await sendMessage({
                action: 'deleteEvent',
                calendarId,
                eventId,
                requestId
            });

            if (!response || !response.success) {
                if (response && response.authExpired && this.googleEventManager) {
                    this.googleEventManager.onAuthExpired?.();
                }
                console.error('Google event delete failed:', (response && response.error) || 'Unknown error');
                return false;
            }

            // Reload events so the deleted Google event disappears
            await this._loadEventsForCurrentDate();
            return true;
        } catch (error) {
            console.error('Google event delete error:', error);
            return false;
        }
    }

    /**
     * Local event save handler
     * @private
     */
    async _handleSaveLocalEvent(eventData, mode, scope = 'all') {
        try {
            if (mode === 'create') {
                const date = eventData.date || this.dateNavService.getDate();
                await this.localEventService.createEvent(eventData, date);
                if (!isSameDay(date, this.dateNavService.getDate())) {
                    // Put on another day: show that day
                    await this._navigateToDate(date);
                    await this._syncRemindersIfNeeded();
                    return;
                }
            } else if (mode === 'edit') {
                const currentEvent = this.localEventModal.currentEvent;
                await this.localEventService.updateEvent(eventData, currentEvent, this.dateNavService.getDate(), scope);
            }

            // Reload event display
            await this.localEventManager.loadLocalEvents(this.dateNavService.getDate());

            await this._syncRemindersIfNeeded();

            if (this.eventLayoutManager) {
                this.eventLayoutManager.calculateLayout();
            }

        } catch (error) {
            console.error('Local event save error:', error);
            this.alertModal.showError(window.getLocalizedMessage('localEventSaveFailed'), null, { detail: error.message });
        }
    }

    /**
     * An event block was dragged to a new time or length. Saves just the
     * start and end; the block snaps back if saving fails.
     * @param {{kind: 'local'|'google', event: Object}} target
     * @param {{startTime: string, endTime: string}} times - "HH:MM"
     * @returns {Promise<boolean>}
     * @private
     */
    async _handleMoveEvent({ kind, event }, { startTime, endTime }) {
        if (kind === 'google') {
            const date = new Date(event.start.dateTime);
            const patch = {
                start: { dateTime: buildRfc3339DateTime(date, startTime) },
                end: { dateTime: buildRfc3339DateTime(date, endTime) }
            };
            const ok = await this._handleUpdateGoogleEvent(event.calendarId, event.id, patch);
            if (!ok) {
                this.alertModal.showError(window.getLocalizedMessage('googleEventUpdateFailed'));
            }
            return ok;
        }

        try {
            await this.localEventService.updateEvent(
                { ...event, startTime, endTime, recurrence: null },
                event,
                this.dateNavService.getDate()
            );
            await this.localEventManager.loadLocalEvents(this.dateNavService.getDate());
            await this._syncRemindersIfNeeded();
            this.eventLayoutManager?.calculateLayout();
            return true;
        } catch (error) {
            console.error('Local event move error:', error);
            this.alertModal.showError(window.getLocalizedMessage('localEventSaveFailed'), null, { detail: error.message });
            return false;
        }
    }

    /**
     * Local event deletion handler
     * @private
     */
    async _handleDeleteLocalEvent(event, deleteType = null) {
        try {
            await this.localEventService.deleteEvent(event, deleteType, this.dateNavService.getDate());

            await this.localEventManager.loadLocalEvents(this.dateNavService.getDate());

            await this._syncRemindersIfNeeded();

            if (this.eventLayoutManager) {
                this.eventLayoutManager.calculateLayout();
            }

        } catch (error) {
            console.error('Local event deletion error:', error);
            this.alertModal.showError(window.getLocalizedMessage('localEventDeleteFailed'), null, { detail: error.message });
        }
    }

    /**
     * Local event cancel handler
     * @private
     */
    _handleCancelLocalEvent() {
        // No special processing (modal just closes)
    }

    // ── Reminders ────────────────────────────────────────────────────

    /**
     * Handle sync reminders button click
     * @private
     */
    async _handleSyncReminders() {
        try {
            const response = await sendMessage({ action: 'forceSyncReminders' });
            if (response.success) {
                await this._loadEventsForCurrentDate();
            } else {
                this.alertModal.showError(window.getLocalizedMessage('reminderSyncFailed'), null, { detail: response.error });
            }
        } catch (error) {
            this.alertModal.showError(window.getLocalizedMessage('reminderSyncFailed'), null, { detail: error.message });
        }
    }

    /**
     * Sync reminders for today, and for the date shown if it is in the future.
     * Today always: a recurring event changed from another day changes today's
     * occurrence too, and its reminder must not keep the old time.
     * @private
     */
    async _syncRemindersIfNeeded() {
        try {
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            await AlarmManager.setDateReminders(getFormattedDateFromDate(today));
            if (this.dateNavService.getDate() > today) {
                await AlarmManager.setDateReminders(this.dateNavService.getDateString());
            }
        } catch (_error) {
            // Silent — reminder sync is best-effort
        }
    }

    // ── Auth ─────────────────────────────────────────────────────────

    /**
     * Show the auth-expired banner at the top of the timeline.
     * @private
     */
    _showAuthExpiredBanner(container, insertBeforeEl) {
        if (document.getElementById('authExpiredBanner')) return;

        const banner = document.createElement('div');
        banner.id = 'authExpiredBanner';
        banner.className = 'auth-expired-banner';

        const icon = document.createElement('i');
        icon.className = 'fa-solid fa-triangle-exclamation';
        icon.setAttribute('aria-hidden', 'true');
        banner.appendChild(icon);

        const message = document.createElement('span');
        message.textContent = window.getLocalizedMessage?.('authExpiredMessage') || 'Google Calendar authorization has expired. Please reconnect.';
        banner.appendChild(message);

        const reconnectBtn = document.createElement('button');
        reconnectBtn.className = 'auth-expired-reconnect-btn';
        reconnectBtn.textContent = window.getLocalizedMessage?.('authExpiredReconnect') || 'Reconnect';
        reconnectBtn.addEventListener('click', () => this._handleReconnect(reconnectBtn));
        banner.appendChild(reconnectBtn);

        const dismissBtn = document.createElement('button');
        dismissBtn.className = 'auth-expired-dismiss-btn';
        dismissBtn.setAttribute('aria-label', window.getLocalizedMessage?.('dismissNotification') || 'Dismiss');
        dismissBtn.innerHTML = '<i class="fa-solid fa-xmark" aria-hidden="true"></i>';
        dismissBtn.addEventListener('click', () => banner.remove());
        banner.appendChild(dismissBtn);

        if (insertBeforeEl) {
            container.insertBefore(banner, insertBeforeEl);
        } else {
            container.appendChild(banner);
        }
    }

    /**
     * Handle reconnect button click
     * @private
     */
    async _handleReconnect(btn) {
        if (btn) btn.disabled = true;
        try {
            const response = await sendMessage({ action: 'authenticateGoogle' });
            if (response && response.success) {
                const banner = document.getElementById('authExpiredBanner');
                if (banner) banner.remove();
                await this._onReconnectSuccess();
            } else {
                if (btn) btn.disabled = false;
            }
        } catch (_error) {
            if (btn) btn.disabled = false;
        }
    }

    /**
     * Called after successful Google reconnection
     * @private
     */
    async _onReconnectSuccess() {
        if (this.googleEventManager) {
            this.googleEventManager.resetAuthState();
        }
        if (this.timelineComponent?.calendarFilter) {
            this.timelineComponent.calendarFilter.refreshVisibility();
        }
        await this._loadEventsForCurrentDate();
    }

    // ── Onboarding ───────────────────────────────────────────────────

    /**
     * Called when tutorial is completed; show initial setup next.
     * @private
     */
    _onTutorialComplete() {
        this.onboardingService.onTutorialComplete(
            this.initialSetupComponent,
            this.whatsNewModal
        );
    }

    /**
     * Called when initial setup is completed.
     * @private
     */
    _onSetupComplete() {
        location.reload();
    }

    // ── Periodic update ──────────────────────────────────────────────

    /**
     * Start periodic updates
     * @private
     */
    _startPeriodicUpdate() {
        this.updateInterval = setInterval(() => {
            if (this.dateNavService.advanceToTodayIfNeeded()) {
                const currentDate = this.dateNavService.getDate();
                // Quietly: the events are loaded just below
                this.headerComponent.setCurrentDate(currentDate, { notify: false });
                this.timelineComponent.setCurrentDate(currentDate);
                this.timelineComponent.setCurrentTimeLineVisible(true);
                this._loadEventsForCurrentDate();
            }
        }, 60000);
    }

    // ── Utilities ────────────────────────────────────────────────────

    /**
     * Get current date string for event storage
     * @returns {string}
     */
    getCurrentDateString() {
        return this.dateNavService.getDateString();
    }

    /**
     * Open settings screen
     * @private
     */
    _openSettings() {
        try {
            chrome.runtime.openOptionsPage();
        } catch (error) {
            console.warn('Failed to display settings screen:', error);
            const optionsUrl = chrome.runtime.getURL('src/options/options.html');
            window.open(optionsUrl, '_blank');
        }
    }

    /**
     * Show error
     * @param {string} message - What went wrong, for the user
     * @param {string} [detail] - Technical cause, shown smaller underneath
     * @private
     */
    _showError(message, detail) {
        if (this.alertModal) {
            this.alertModal.showError(message, null, { detail });
        } else {
            console.error(message, detail ?? '');
        }
    }

    /**
     * Clean up resources
     */
    destroy() {
        if (this.updateInterval) {
            clearInterval(this.updateInterval);
            this.updateInterval = null;
        }

        this._removeKeyboardShortcuts?.();
        this._removeKeyboardShortcuts = null;

        this.eventLoadingService.destroy();
        this.eventFocusService.destroy();

        if (this.eventLayoutManager) {
            this.eventLayoutManager.destroy();
            this.eventLayoutManager = null;
        }

        this.componentManager.destroyAll();
    }
}

// Manage instances in global scope
let uiController = null;
let isInitialized = false;

// Initialize on DOMContentLoaded
document.addEventListener('DOMContentLoaded', async () => {
    if (isInitialized) {
        console.warn('Side panel is already initialized');
        return;
    }

    try {
        isInitialized = true;
        uiController = new SidePanelUIController();
        await uiController.initialize();
        window.sidePanelController = uiController;

    } catch (error) {
        console.error('Side panel initialization failed:', error);
        isInitialized = false;
    }
});

// Clean up on page unload
window.addEventListener('beforeunload', () => {
    if (uiController) {
        uiController.destroy();
        uiController = null;
        window.sidePanelController = null;
    }
});
