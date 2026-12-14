/**
 * The colours a calendar group can be given (settings, group dialog), shown
 * as a dot beside the group's name in the settings list, the side panel's
 * calendar filter and the group view chips.
 *
 * A group stores the colour's id (`calendarGroups[].color`), not the hex
 * value, so the palette can be retuned later without touching saved data.
 * Like a calendar's own colour, it is data rather than theme: the same in
 * light and dark mode, so each is a mid tone that reads on both.
 */

export const GROUP_COLORS = Object.freeze([
    { id: 'red', hex: '#e06055' },
    { id: 'orange', hex: '#ef8f2f' },
    { id: 'yellow', hex: '#d9a521' },
    { id: 'green', hex: '#43a35b' },
    { id: 'teal', hex: '#1e9e94' },
    { id: 'blue', hex: '#4a86e0' },
    { id: 'purple', hex: '#8e6fd0' },
    { id: 'pink', hex: '#df6b98' }
]);

const HEX_BY_ID = new Map(GROUP_COLORS.map(c => [c.id, c.hex]));

/**
 * Whether the value is one of the palette's colour ids
 * @param {*} id
 * @returns {boolean}
 */
export function isGroupColorId(id) {
    return typeof id === 'string' && HEX_BY_ID.has(id);
}

/**
 * The hex colour a group is shown in, or null when it has none
 * @param {{color?: string}|null|undefined} group
 * @returns {string|null}
 */
export function groupColorHex(group) {
    return isGroupColorId(group?.color) ? HEX_BY_ID.get(group.color) : null;
}

/**
 * The i18n key naming a colour (for screen readers and tooltips)
 * @param {string|null} id - A colour id, or null for "no colour"
 * @returns {string}
 */
export function groupColorLabelKey(id) {
    if (!isGroupColorId(id)) return 'groupColorNone';
    return `groupColor${id.charAt(0).toUpperCase()}${id.slice(1)}`;
}

/**
 * The colour a new group starts on: the first one no group has yet, or
 * the palette going round again once every colour is taken
 * @param {Array<{color?: string}>} calendarGroups - The existing groups
 * @returns {string} A colour id
 */
export function suggestGroupColor(calendarGroups) {
    const groups = Array.isArray(calendarGroups) ? calendarGroups : [];
    const used = new Set(groups.map(g => g?.color).filter(isGroupColorId));
    const free = GROUP_COLORS.find(c => !used.has(c.id));
    return free ? free.id : GROUP_COLORS[groups.length % GROUP_COLORS.length].id;
}
