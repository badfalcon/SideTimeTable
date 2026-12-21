/**
 * SideTimeTable - Local Event Service
 *
 * Encapsulates CRUD operations for local events (both date-specific and recurring).
 * DOM-free: only handles data persistence and alarm management.
 */

import { RECURRENCE_TYPES } from '../lib/constants.js';
import {
    loadLocalEventsForDate, saveLocalEventsForDate,
    loadRecurringEvents, saveRecurringEvents,
    addRecurringEventException, deleteRecurringEvent
} from '../lib/storage/event-storage.js';
import { getFormattedDateFromDate } from '../lib/utils.js';
import { AlarmManager } from '../lib/alarm-manager.js';

export class LocalEventService {
    /**
     * Generate a unique local event ID
     * @returns {string}
     */
    static generateId() {
        return `local_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    }

    /**
     * The ID of an occurrence taken out of a series to be changed on its own
     * ("This event" when saving an edit). Fixed by series and day, so the
     * dialog can show the saved event without waiting for the save.
     * @param {string} seriesId - The recurring event's ID
     * @param {string} dateStr - The occurrence's day (YYYY-MM-DD)
     * @returns {string}
     */
    static detachedOccurrenceId(seriesId, dateStr) {
        return `${seriesId}_${dateStr}`;
    }

    /**
     * Create a new local event
     * @param {Object} eventData - The event form data
     * @param {Date} currentDate - The date to associate the event with
     */
    async createEvent(eventData, currentDate) {
        if (!eventData.title || !eventData.startTime) {
            throw new Error('title and startTime are required');
        }
        const isRecurring = eventData.recurrence && eventData.recurrence.type !== RECURRENCE_TYPES.NONE;

        const newEvent = {
            id: LocalEventService.generateId(),
            title: eventData.title,
            description: eventData.description || '',
            startTime: eventData.startTime,
            endTime: eventData.endTime,
            reminder: eventData.reminder !== false
        };

        if (isRecurring) {
            newEvent.recurrence = eventData.recurrence;
            const recurringEvents = await loadRecurringEvents();
            recurringEvents.push(newEvent);
            await saveRecurringEvents(recurringEvents);
        } else {
            const localEvents = await loadLocalEventsForDate(currentDate);
            const nonRecurringEvents = localEvents.filter(e => !e.isRecurringInstance);
            nonRecurringEvents.push(newEvent);
            await saveLocalEventsForDate(nonRecurringEvents, currentDate);

            if (newEvent.reminder) {
                const dateStr = getFormattedDateFromDate(currentDate);
                await AlarmManager.setReminder(newEvent, dateStr);
            }
        }
    }

    /**
     * Update an existing local event
     * @param {Object} eventData - The updated form data
     * @param {Object} currentEvent - The event being edited
     * @param {Date} currentDate - The current date context
     * @param {'this'|'all'} [scope='all'] - For a recurring event: change only
     *   the occurrence on currentDate, or the series. A series that no longer
     *   repeats ends on currentDate (the days before it keep it).
     */
    async updateEvent(eventData, currentEvent, currentDate, scope = 'all') {
        const isRecurring = eventData.recurrence && eventData.recurrence.type !== RECURRENCE_TYPES.NONE;

        if (currentEvent.isRecurringInstance || currentEvent.recurrence) {
            if (scope === 'this') {
                return await this._detachOccurrence(eventData, currentEvent, currentDate);
            }
            return await this._editRecurringEvent(eventData, currentEvent, isRecurring, currentDate);
        } else {
            return await this._editDateSpecificEvent(eventData, currentEvent, isRecurring, currentDate);
        }
    }

    /**
     * Delete a local event
     * @param {Object} event - The event to delete
     * @param {string|null} deleteType - 'this' for single instance, 'all' for entire series
     * @param {Date} currentDate - The current date context
     */
    async deleteEvent(event, deleteType, currentDate) {
        if (event.isRecurringInstance || event.recurrence) {
            const eventId = event.originalId || event.id;

            if (deleteType === 'all') {
                await deleteRecurringEvent(eventId);
            } else {
                const dateStr = event.instanceDate || getFormattedDateFromDate(currentDate);
                await addRecurringEventException(eventId, dateStr);
            }
        } else {
            const localEvents = await loadLocalEventsForDate(currentDate);
            const nonRecurringEvents = localEvents.filter(e => !e.isRecurringInstance);

            if (event.id) {
                const dateStr = getFormattedDateFromDate(currentDate);
                await AlarmManager.clearReminder(event.id, dateStr);
            }

            const updatedEvents = nonRecurringEvents.filter(e => e.id !== event.id);
            await saveLocalEventsForDate(updatedEvents, currentDate);
        }
    }

    /**
     * Change one occurrence on its own: the series skips that day, and the day
     * gets a one-off event with the edited fields.
     * @private
     */
    async _detachOccurrence(eventData, currentEvent, currentDate) {
        const recurringEvents = await loadRecurringEvents();
        const seriesId = currentEvent.originalId || currentEvent.id;
        if (!recurringEvents.some(e => e.id === seriesId)) return false;

        const dateStr = currentEvent.instanceDate || getFormattedDateFromDate(currentDate);
        await addRecurringEventException(seriesId, dateStr);

        const localEvents = await loadLocalEventsForDate(currentDate);
        const nonRecurringEvents = localEvents.filter(e => !e.isRecurringInstance);
        nonRecurringEvents.push({
            id: LocalEventService.detachedOccurrenceId(seriesId, dateStr),
            title: eventData.title,
            description: eventData.description || '',
            startTime: eventData.startTime,
            endTime: eventData.endTime,
            reminder: eventData.reminder !== false
        });
        await saveLocalEventsForDate(nonRecurringEvents, currentDate);
    }

    /**
     * Edit a recurring event (update entire series). Turning repeating off
     * ends the series on the day being viewed.
     * @private
     */
    async _editRecurringEvent(eventData, currentEvent, isRecurring, currentDate) {
        const recurringEvents = await loadRecurringEvents();
        const eventId = currentEvent.originalId || currentEvent.id;
        const eventIndex = recurringEvents.findIndex(e => e.id === eventId);

        if (eventIndex === -1) return false;

        const existing = recurringEvents[eventIndex];
        const dateStr = currentEvent.instanceDate || getFormattedDateFromDate(currentDate);
        const startDate = existing.recurrence?.startDate;

        recurringEvents[eventIndex] = {
            ...existing,
            title: eventData.title,
            description: eventData.description || '',
            startTime: eventData.startTime,
            endTime: eventData.endTime,
            reminder: eventData.reminder !== false,
            recurrence: isRecurring
                ? eventData.recurrence
                // No longer repeats: keep the days up to this one
                : { ...existing.recurrence, endDate: dateStr }
        };

        if (!isRecurring && (!startDate || startDate >= dateStr)) {
            // Ended on its first day: that is a one-off event
            const removedEvent = recurringEvents.splice(eventIndex, 1)[0];
            await saveRecurringEvents(recurringEvents);

            const localEvents = await loadLocalEventsForDate(currentDate);
            const nonRecurringEvents = localEvents.filter(e => !e.isRecurringInstance);
            nonRecurringEvents.push({
                id: removedEvent.id,
                title: eventData.title,
                description: eventData.description || '',
                startTime: eventData.startTime,
                endTime: eventData.endTime,
                reminder: eventData.reminder !== false
            });
            await saveLocalEventsForDate(nonRecurringEvents, currentDate);
        } else {
            await saveRecurringEvents(recurringEvents);
        }
    }

    /**
     * Edit a date-specific (non-recurring) event
     * @private
     */
    async _editDateSpecificEvent(eventData, currentEvent, isRecurring, currentDate) {
        const localEvents = await loadLocalEventsForDate(currentDate);
        const nonRecurringEvents = localEvents.filter(e => !e.isRecurringInstance);
        const eventIndex = nonRecurringEvents.findIndex(e => e.id === currentEvent.id);

        if (eventIndex === -1) return false;

        const existingEvent = nonRecurringEvents[eventIndex];
        const dateStr = getFormattedDateFromDate(currentDate);

        // Clear old reminder
        if (existingEvent.id) {
            await AlarmManager.clearReminder(existingEvent.id, dateStr);
        }

        if (isRecurring) {
            // Convert date-specific → recurring
            const newRecurringEvent = {
                id: existingEvent.id || LocalEventService.generateId(),
                title: eventData.title,
                description: eventData.description || '',
                startTime: eventData.startTime,
                endTime: eventData.endTime,
                reminder: eventData.reminder !== false,
                recurrence: eventData.recurrence
            };

            nonRecurringEvents.splice(eventIndex, 1);
            await saveLocalEventsForDate(nonRecurringEvents, currentDate);

            const recurringEvents = await loadRecurringEvents();
            recurringEvents.push(newRecurringEvent);
            await saveRecurringEvents(recurringEvents);
        } else {
            // Update as regular event
            nonRecurringEvents[eventIndex] = {
                id: existingEvent.id || LocalEventService.generateId(),
                title: eventData.title,
                description: eventData.description || '',
                startTime: eventData.startTime,
                endTime: eventData.endTime,
                reminder: eventData.reminder !== false
            };

            await saveLocalEventsForDate(nonRecurringEvents, currentDate);

            if (nonRecurringEvents[eventIndex].reminder) {
                await AlarmManager.setReminder(nonRecurringEvents[eventIndex], dateStr);
            }
        }
    }
}
