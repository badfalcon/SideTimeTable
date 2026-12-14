/**
 * Keyboard shortcuts for the side panel:
 *   ← / →  previous / next day
 *   T      today
 *   N      new event
 *
 * Single keys only, so they stay out of the way while typing: nothing fires
 * in a text field, a select or anything editable, with Ctrl / ⌘ / Alt held,
 * during IME composition, or while the panel says something else has the
 * keyboard (a dialog, a popover, a drag — see `isBlocked`).
 */

/** Action names, in the order of the keys above */
export const SHORTCUT_ACTIONS = Object.freeze({
    PREV_DAY: 'prevDay',
    NEXT_DAY: 'nextDay',
    TODAY: 'today',
    NEW_EVENT: 'newEvent'
});

/** What each key shows in a tooltip and in `aria-keyshortcuts` */
export const SHORTCUT_KEYS = Object.freeze({
    [SHORTCUT_ACTIONS.PREV_DAY]: { hint: '←', aria: 'ArrowLeft' },
    [SHORTCUT_ACTIONS.NEXT_DAY]: { hint: '→', aria: 'ArrowRight' },
    [SHORTCUT_ACTIONS.TODAY]: { hint: 'T', aria: 'T' },
    [SHORTCUT_ACTIONS.NEW_EVENT]: { hint: 'N', aria: 'N' }
});

// Controls that use the arrow keys (or any key) themselves
const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const KEY_OWNING_ROLES = '[role="textbox"], [role="combobox"], [role="listbox"], '
    + '[role="grid"], [role="slider"], [role="spinbutton"], [role="menu"], '
    + '[role="radiogroup"], [role="tablist"], [role="dialog"], [aria-modal="true"]';

/**
 * Whether the key press belongs to the element that has it: a field,
 * something editable, or a widget that uses the keys itself.
 * @param {EventTarget|null} target
 * @returns {boolean}
 */
export function isEditableTarget(target) {
    if (!target || typeof target !== 'object') return false;
    if (EDITABLE_TAGS.has(target.tagName)) return true;
    if (target.isContentEditable) return true;
    if (typeof target.closest === 'function' && target.closest(KEY_OWNING_ROLES)) {
        return true;
    }
    return false;
}

/**
 * The shortcut a key press asks for, or null.
 * @param {KeyboardEvent} event
 * @returns {string|null} one of SHORTCUT_ACTIONS
 */
export function resolveShortcut(event) {
    if (!event || event.defaultPrevented || event.isComposing) return null;
    // Keep Chrome's and the OS's own shortcuts (Alt+← is "Back", ⌘T a new tab)
    if (event.ctrlKey || event.metaKey || event.altKey) return null;
    if (isEditableTarget(event.target)) return null;

    switch (event.key) {
        case 'ArrowLeft':
            return event.shiftKey ? null : SHORTCUT_ACTIONS.PREV_DAY;
        case 'ArrowRight':
            return event.shiftKey ? null : SHORTCUT_ACTIONS.NEXT_DAY;
        case 't':
        case 'T':
            // Holding the key opens nothing twice
            return event.repeat ? null : SHORTCUT_ACTIONS.TODAY;
        case 'n':
        case 'N':
            return event.repeat ? null : SHORTCUT_ACTIONS.NEW_EVENT;
        default:
            return null;
    }
}

/**
 * Listen for the shortcuts on a document.
 * @param {Object} options
 * @param {Document} [options.target=document]
 * @param {Object<string, Function>} options.handlers action → handler
 * @param {Function} [options.isBlocked] true while something else has the
 *   keyboard (a dialog, a popover, a drag)
 * @returns {Function} removes the listener
 */
export function installKeyboardShortcuts({ target = document, handlers = {}, isBlocked = () => false } = {}) {
    const onKeyDown = (event) => {
        const action = resolveShortcut(event);
        if (!action || typeof handlers[action] !== 'function') return;
        if (isBlocked()) return;
        event.preventDefault();
        handlers[action]();
    };
    target.addEventListener('keydown', onKeyDown);
    return () => target.removeEventListener('keydown', onKeyDown);
}

/**
 * Show a shortcut on a control: `aria-keyshortcuts`, and the key after the
 * tooltip ("Previous day (←)"). `data-shortcut-hint` keeps it there when the
 * page is localized again.
 * @param {HTMLElement|null} element
 * @param {string} action one of SHORTCUT_ACTIONS
 */
export function markShortcut(element, action) {
    const keys = SHORTCUT_KEYS[action];
    if (!element || !keys) return;
    element.setAttribute('aria-keyshortcuts', keys.aria);
    element.setAttribute('data-shortcut-hint', keys.hint);
    if (element.title) {
        element.title = withShortcutHint(element.title, keys.hint);
    }
}

/**
 * "Previous day" + "←" → "Previous day (←)"
 * @param {string} title
 * @param {string|null|undefined} hint
 * @returns {string}
 */
export function withShortcutHint(title, hint) {
    if (!hint) return title;
    const suffix = ` (${hint})`;
    return title.endsWith(suffix) ? title : `${title}${suffix}`;
}
