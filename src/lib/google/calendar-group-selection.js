/**
 * The calendars selected after a group's checkbox is ticked or unticked.
 * Shared by the side panel's calendar filter and the settings page, so the
 * two behave the same.
 *
 * - Checking adds every member that still exists in `calendars`.
 * - Unchecking removes the group's members, except the primary calendar and
 *   members of another group that is *fully* checked. A sibling member that
 *   is merely selected is not enough: it may be selected only via the group
 *   being unchecked now.
 *
 * @param {Object} params
 * @param {{id: string, calendarIds: string[]}} params.group - The toggled group
 * @param {boolean} params.checked - The group's new checkbox state
 * @param {string[]} params.selectedIds - Currently selected calendar IDs
 * @param {Array<{id: string, primary?: boolean}>} params.calendars - All known calendars
 * @param {Array<{id: string, calendarIds: string[]}>} params.calendarGroups - All groups
 * @returns {string[]} The new selection (a new array)
 */
export function toggleGroupSelection({ group, checked, selectedIds, calendars, calendarGroups }) {
    const validCalIds = new Set(calendars.map(c => c.id));

    if (checked) {
        const nextIds = [...selectedIds];
        for (const calId of group.calendarIds) {
            if (validCalIds.has(calId) && !nextIds.includes(calId)) {
                nextIds.push(calId);
            }
        }
        return nextIds;
    }

    const primaryId = calendars.find(c => c.primary)?.id;
    const groupCalIds = new Set(group.calendarIds);
    const selectedSet = new Set(selectedIds);
    const keptByOtherGroup = new Set();
    for (const g of calendarGroups) {
        if (g.id === group.id) continue;
        const memberIds = g.calendarIds.filter(id => validCalIds.has(id));
        if (memberIds.length === 0) continue;
        if (!memberIds.every(id => selectedSet.has(id))) continue;
        for (const id of memberIds) {
            keptByOtherGroup.add(id);
        }
    }

    return selectedIds.filter(id =>
        id === primaryId || !groupCalIds.has(id) || keptByOtherGroup.has(id)
    );
}
