/**
 * Group view chips: "All" and one chip per group, each showing only that
 * group's calendars with one tap. The same row sits under the header and at
 * the top of the calendar filter; the chip matching the current selection is
 * marked (aria-pressed), and none is when the selection was made by hand.
 */

import { ALL_VIEW_ID, activeViewId, groupMemberIds } from '../../../lib/google/group-view.js';
import { groupColorHex } from '../../../lib/google/group-colors.js';

const msg = (key, fallback) => {
    const text = window.getLocalizedMessage?.(key);
    return text && text !== key ? text : fallback;
};

/**
 * @param {Object} params
 * @param {Array} params.calendars - All calendars
 * @param {Array} params.calendarGroups - Groups, in their order
 * @param {string[]} params.selectedIds - Current selection
 * @param {Function} params.onSelect - (viewId) => void; ALL_VIEW_ID or a group id
 * @param {string} [params.className] - Extra class for the row
 * @returns {HTMLElement}
 */
export function createGroupViewChips({ calendars, calendarGroups, selectedIds, onSelect, className = '' }) {
    const row = document.createElement('div');
    row.className = `group-view-chips ${className}`.trim();
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', msg('groupViewBarLabel', 'Show calendars by group'));

    const active = activeViewId({ selectedIds, calendars, calendarGroups });

    row.appendChild(createChip({
        viewId: ALL_VIEW_ID,
        label: msg('groupViewAll', 'All'),
        hint: msg('groupViewAllHint', 'Show all calendars'),
        color: null,
        pressed: active === ALL_VIEW_ID,
        disabled: false,
        onSelect
    }));

    for (const group of calendarGroups) {
        const hint = msg('groupViewOnlyHint', 'Show only “$1”').split('$1').join(group.name);
        row.appendChild(createChip({
            viewId: group.id,
            label: group.name,
            hint,
            color: groupColorHex(group),
            pressed: active === group.id,
            // A group whose calendars are all gone has nothing to show
            disabled: groupMemberIds(group, calendars).length === 0,
            onSelect
        }));
    }

    return row;
}

/** @private */
function createChip({ viewId, label, hint, color, pressed, disabled, onSelect }) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'group-view-chip';
    chip.dataset.viewId = viewId;
    chip.title = hint;
    chip.setAttribute('aria-pressed', String(pressed));
    chip.disabled = disabled;
    if (color) {
        // The group's colour is data (the same in both themes)
        chip.style.setProperty('--group-color', color);
        chip.classList.add('has-color');
        const dot = document.createElement('span');
        dot.className = 'group-view-chip-dot';
        dot.setAttribute('aria-hidden', 'true');
        chip.appendChild(dot);
    }
    const text = document.createElement('span');
    text.className = 'group-view-chip-label';
    text.textContent = label;
    chip.appendChild(text);

    chip.addEventListener('click', () => {
        if (chip.getAttribute('aria-pressed') === 'true') return;
        onSelect(viewId);
    });
    return chip;
}

/**
 * Make a sideways-scrolling row of chips easy to use when it does not fit:
 * the edges fade where more chips are hidden (`can-scroll-left` /
 * `can-scroll-right`), and the mouse wheel scrolls it sideways.
 * Call `update()` after the chips change.
 * @param {HTMLElement} row - The scrolling element
 * @returns {{update: Function, destroy: Function}}
 */
export function attachChipScroller(row) {
    const update = () => {
        const max = row.scrollWidth - row.clientWidth;
        row.classList.toggle('can-scroll-left', max > 1 && row.scrollLeft > 1);
        row.classList.toggle('can-scroll-right', max > 1 && row.scrollLeft < max - 1);
    };

    const onWheel = (e) => {
        if (row.scrollWidth <= row.clientWidth) return;
        // A plain vertical wheel turns into sideways scrolling; a trackpad's
        // own sideways swipe is left to the browser
        if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
        e.preventDefault();
        row.scrollLeft += e.deltaY;
    };

    row.addEventListener('scroll', update, { passive: true });
    row.addEventListener('wheel', onWheel, { passive: false });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    observer?.observe(row);
    update();

    return {
        update,
        destroy() {
            row.removeEventListener('scroll', update);
            row.removeEventListener('wheel', onWheel);
            observer?.disconnect();
            row.classList.remove('can-scroll-left', 'can-scroll-right');
        }
    };
}

/**
 * Scroll a row sideways so its pressed chip is in view (without moving the
 * page up or down, which scrollIntoView could).
 * @param {HTMLElement} row - The scrolling element
 */
export function revealPressedChip(row) {
    const chip = row.querySelector('.group-view-chip[aria-pressed="true"]');
    if (!chip) return;
    const rowBox = row.getBoundingClientRect();
    const chipBox = chip.getBoundingClientRect();
    // Leave room for the faded edge
    const margin = 24;
    if (chipBox.left < rowBox.left + margin) {
        row.scrollLeft -= (rowBox.left + margin) - chipBox.left;
    } else if (chipBox.right > rowBox.right - margin) {
        row.scrollLeft += chipBox.right - (rowBox.right - margin);
    }
}
