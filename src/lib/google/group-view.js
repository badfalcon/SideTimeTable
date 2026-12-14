/**
 * Group views: one tap shows only one group's calendars, or all of them.
 * Used by the side panel's group chips (under the header and at the top of
 * the calendar filter). A view is just a calendar selection, so it is saved
 * as `selectedCalendars` like any other change in the filter.
 *
 * The main calendar is always shown (the filter cannot untick it), so a
 * group's view is its members plus the main calendar.
 */

// The "All" view's id (group ids are generated as `group_…`)
export const ALL_VIEW_ID = '__all__';

/**
 * The calendars of a group that still exist
 * @param {{calendarIds: string[]}} group
 * @param {Array<{id: string}>} calendars
 * @returns {string[]}
 */
export function groupMemberIds(group, calendars) {
    const known = new Set(calendars.map(c => c.id));
    return [...new Set(group.calendarIds)].filter(id => known.has(id));
}

/**
 * The selection a view shows
 * @param {string} viewId - ALL_VIEW_ID or a group id
 * @param {Object} params
 * @param {Array<{id: string, primary?: boolean}>} params.calendars - All calendars
 * @param {Array<{id: string, calendarIds: string[]}>} params.calendarGroups
 * @returns {string[]|null} The calendar ids, or null for an unknown group
 */
export function selectionForView(viewId, { calendars, calendarGroups }) {
    if (viewId === ALL_VIEW_ID) {
        return calendars.map(c => c.id);
    }
    const group = calendarGroups.find(g => g.id === viewId);
    if (!group) return null;
    const primaryId = calendars.find(c => c.primary)?.id;
    const members = groupMemberIds(group, calendars);
    return primaryId && !members.includes(primaryId) ? [primaryId, ...members] : members;
}

/**
 * Which view the current selection is, if any: "All" when every calendar
 * is shown, else the first group whose view it matches exactly. A hand-made
 * selection matches none.
 * @param {Object} params
 * @param {string[]} params.selectedIds
 * @param {Array<{id: string, primary?: boolean}>} params.calendars
 * @param {Array<{id: string, calendarIds: string[]}>} params.calendarGroups
 * @returns {string|null} ALL_VIEW_ID, a group id, or null
 */
export function activeViewId({ selectedIds, calendars, calendarGroups }) {
    if (calendars.length === 0) return null;
    const primaryId = calendars.find(c => c.primary)?.id;
    const known = new Set(calendars.map(c => c.id));
    // The main calendar counts as shown whether or not it is stored
    const shown = new Set(selectedIds.filter(id => known.has(id)));
    if (primaryId) shown.add(primaryId);

    const sameAs = (ids) => ids.length === shown.size && ids.every(id => shown.has(id));

    if (sameAs(calendars.map(c => c.id))) return ALL_VIEW_ID;
    for (const group of calendarGroups) {
        if (groupMemberIds(group, calendars).length === 0) continue;
        if (sameAs(selectionForView(group.id, { calendars, calendarGroups }))) return group.id;
    }
    return null;
}
