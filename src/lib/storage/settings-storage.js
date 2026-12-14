/**
 * SideTimeTable - Settings Storage
 *
 * Functions for persisting and retrieving extension settings and calendar selections.
 *
 * Enforces domain constraints on top of StorageHelper: `saveSettings()` drops
 * keys absent from `DEFAULT_SETTINGS`, and `loadSettings()` merges defaults for
 * missing keys. Prefer these wrappers over direct StorageHelper access when
 * touching settings or calendar selections (see storage-helper.js for the
 * wrapper vs. direct usage criteria).
 */

import { StorageHelper } from './storage-helper.js';
import { DEFAULT_SETTINGS } from '../constants.js';
import { isGroupColorId } from '../google/group-colors.js';

/**
 * Save the settings
 * @param {Object} settings - The settings object to save
 * @returns {Promise} A promise for the save process
 */
export function saveSettings(settings) {
    // Only persist keys present in DEFAULT_SETTINGS (drop unknown keys)
    const filtered = {};
    for (const key of Object.keys(settings)) {
        if (key in DEFAULT_SETTINGS) {
            filtered[key] = settings[key];
        }
    }
    return StorageHelper.set(filtered);
}

/**
 * Load the settings
 * @param {Object} defaultSettings - The default settings (uses DEFAULT_SETTINGS if omitted)
 * @returns {Promise<Object>} A promise that returns the settings object
 */
export function loadSettings(defaultSettings = DEFAULT_SETTINGS) {
    return StorageHelper.get(defaultSettings, defaultSettings);
}

/**
 * Save the selected calendars
 * @param {Array<string>} selectedCalendars - An array of the selected calendar IDs
 * @returns {Promise} A promise for the save process
 */
export function saveSelectedCalendars(selectedCalendars) {
    return StorageHelper.set({ selectedCalendars });
}

/**
 * Load the selected calendars
 * @returns {Promise<Array<string>>} A promise that returns an array of the selected calendar IDs
 */
export async function loadSelectedCalendars() {
    const result = await StorageHelper.get(['selectedCalendars'], { selectedCalendars: [] });
    const raw = result.selectedCalendars;
    return Array.isArray(raw) ? raw.filter(id => typeof id === 'string') : [];
}

/**
 * Save the calendar groups
 * @param {Array<Object>} calendarGroups - An array of group objects
 * @returns {Promise} A promise for the save process
 */
export function saveCalendarGroups(calendarGroups) {
    return StorageHelper.set({ calendarGroups });
}

/**
 * Load the calendar groups
 * @returns {Promise<Array<Object>>} A promise that returns an array of group objects
 */
export async function loadCalendarGroups() {
    const result = await StorageHelper.get(['calendarGroups'], { calendarGroups: [] });
    return sanitizeCalendarGroups(result.calendarGroups);
}

/**
 * Sanitize calendar groups loaded from storage to prevent crashes from malformed data
 * @param {*} raw - Raw value from storage
 * @returns {Array<Object>} Validated array of group objects
 */
function sanitizeCalendarGroups(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
        .filter(g => g && typeof g === 'object' && typeof g.id === 'string' && g.id !== '')
        .map(g => ({
            id: g.id,
            name: (typeof g.name === 'string' ? g.name : 'Group').slice(0, 50),
            calendarIds: Array.isArray(g.calendarIds) ? g.calendarIds.filter(id => typeof id === 'string') : [],
            collapsed: typeof g.collapsed === 'boolean' ? g.collapsed : false,
            // Left out when the group has no colour (or an unknown one)
            ...(isGroupColorId(g.color) ? { color: g.color } : {})
        }));
}

// Which groups are folded in the side panel's calendar filter. Kept apart
// from calendarGroups[].collapsed (the settings page's own folding) and in
// local storage, since it is view state of this device's panel.
const FILTER_COLLAPSED_GROUPS_KEY = 'calendarFilterCollapsedGroups';

/**
 * Load the ids of the groups folded in the side panel's calendar filter
 * (the "Ungrouped" section is UNGROUPED_FILTER_ID)
 * @returns {Promise<Array<string>>}
 */
export async function loadFilterCollapsedGroups() {
    const result = await StorageHelper.getLocal([FILTER_COLLAPSED_GROUPS_KEY], { [FILTER_COLLAPSED_GROUPS_KEY]: [] });
    const raw = result[FILTER_COLLAPSED_GROUPS_KEY];
    return Array.isArray(raw) ? raw.filter(id => typeof id === 'string' && id !== '') : [];
}

/**
 * Save the ids of the groups folded in the side panel's calendar filter
 * @param {Array<string>} groupIds
 * @returns {Promise<void>}
 */
export function saveFilterCollapsedGroups(groupIds) {
    return StorageHelper.setLocal({ [FILTER_COLLAPSED_GROUPS_KEY]: [...new Set(groupIds)] });
}
