/**
 * Tests for keyboard-shortcuts (plain objects stand in for the DOM)
 */
import {
    SHORTCUT_ACTIONS,
    isEditableTarget,
    resolveShortcut,
    installKeyboardShortcuts,
    markShortcut,
    withShortcutHint
} from '../../src/side_panel/keyboard-shortcuts.js';

const body = { tagName: 'BODY', closest: () => null };
const key = (k, extra = {}) => ({ key: k, target: body, ...extra });

describe('resolveShortcut', () => {
    test.each([
        ['ArrowLeft', SHORTCUT_ACTIONS.PREV_DAY],
        ['ArrowRight', SHORTCUT_ACTIONS.NEXT_DAY],
        ['t', SHORTCUT_ACTIONS.TODAY],
        ['T', SHORTCUT_ACTIONS.TODAY],
        ['n', SHORTCUT_ACTIONS.NEW_EVENT],
        ['N', SHORTCUT_ACTIONS.NEW_EVENT]
    ])('%s → %s', (k, action) => {
        expect(resolveShortcut(key(k))).toBe(action);
    });

    test('other keys → null', () => {
        expect(resolveShortcut(key('ArrowUp'))).toBeNull();
        expect(resolveShortcut(key('x'))).toBeNull();
        expect(resolveShortcut(key('Escape'))).toBeNull();
    });

    test('Ctrl / ⌘ / Alt are left to Chrome and the OS', () => {
        expect(resolveShortcut(key('t', { metaKey: true }))).toBeNull();
        expect(resolveShortcut(key('n', { ctrlKey: true }))).toBeNull();
        expect(resolveShortcut(key('ArrowLeft', { altKey: true }))).toBeNull();
    });

    test('Shift+arrow (text selection) is left alone', () => {
        expect(resolveShortcut(key('ArrowLeft', { shiftKey: true }))).toBeNull();
        expect(resolveShortcut(key('ArrowRight', { shiftKey: true }))).toBeNull();
    });

    test('held arrows repeat, held T / N do not', () => {
        expect(resolveShortcut(key('ArrowRight', { repeat: true }))).toBe(SHORTCUT_ACTIONS.NEXT_DAY);
        expect(resolveShortcut(key('n', { repeat: true }))).toBeNull();
        expect(resolveShortcut(key('t', { repeat: true }))).toBeNull();
    });

    test('IME composition and handled events → null', () => {
        expect(resolveShortcut(key('n', { isComposing: true }))).toBeNull();
        expect(resolveShortcut(key('n', { defaultPrevented: true }))).toBeNull();
    });

    test('typing in a field → null', () => {
        expect(resolveShortcut(key('n', { target: { tagName: 'INPUT' } }))).toBeNull();
        expect(resolveShortcut(key('ArrowLeft', { target: { tagName: 'TEXTAREA' } }))).toBeNull();
    });

    test('missing event → null', () => {
        expect(resolveShortcut(null)).toBeNull();
    });
});

describe('isEditableTarget', () => {
    test('fields and editable content', () => {
        expect(isEditableTarget({ tagName: 'INPUT' })).toBe(true);
        expect(isEditableTarget({ tagName: 'TEXTAREA' })).toBe(true);
        expect(isEditableTarget({ tagName: 'SELECT' })).toBe(true);
        expect(isEditableTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    });

    test('inside a widget that uses the keys itself', () => {
        const inGrid = { tagName: 'BUTTON', closest: (sel) => (sel.includes('[role="grid"]') ? {} : null) };
        expect(isEditableTarget(inGrid)).toBe(true);
    });

    test('buttons and the page itself', () => {
        expect(isEditableTarget({ tagName: 'BUTTON', closest: () => null })).toBe(false);
        expect(isEditableTarget(body)).toBe(false);
        expect(isEditableTarget(null)).toBe(false);
    });
});

describe('installKeyboardShortcuts', () => {
    function fakeDocument() {
        const listeners = new Set();
        return {
            addEventListener: (type, fn) => type === 'keydown' && listeners.add(fn),
            removeEventListener: (type, fn) => listeners.delete(fn),
            press(event) {
                const e = { preventDefault: jest.fn(), ...event };
                listeners.forEach(fn => fn(e));
                return e;
            },
            get count() { return listeners.size; }
        };
    }

    test('runs the handler and takes the key', () => {
        const doc = fakeDocument();
        const nextDay = jest.fn();
        installKeyboardShortcuts({ target: doc, handlers: { nextDay } });
        const e = doc.press(key('ArrowRight'));
        expect(nextDay).toHaveBeenCalledTimes(1);
        expect(e.preventDefault).toHaveBeenCalled();
    });

    test('nothing while blocked', () => {
        const doc = fakeDocument();
        const newEvent = jest.fn();
        installKeyboardShortcuts({ target: doc, handlers: { newEvent }, isBlocked: () => true });
        const e = doc.press(key('n'));
        expect(newEvent).not.toHaveBeenCalled();
        expect(e.preventDefault).not.toHaveBeenCalled();
    });

    test('keys without a handler pass through', () => {
        const doc = fakeDocument();
        installKeyboardShortcuts({ target: doc, handlers: {} });
        expect(doc.press(key('t')).preventDefault).not.toHaveBeenCalled();
    });

    test('the returned function removes the listener', () => {
        const doc = fakeDocument();
        const remove = installKeyboardShortcuts({ target: doc, handlers: {} });
        expect(doc.count).toBe(1);
        remove();
        expect(doc.count).toBe(0);
    });
});

describe('markShortcut / withShortcutHint', () => {
    function fakeElement(title) {
        const attrs = {};
        return {
            title,
            attrs,
            setAttribute: (name, value) => { attrs[name] = value; }
        };
    }

    test('adds the key to the tooltip and aria-keyshortcuts', () => {
        const el = fakeElement('Previous day');
        markShortcut(el, SHORTCUT_ACTIONS.PREV_DAY);
        expect(el.title).toBe('Previous day (←)');
        expect(el.attrs['aria-keyshortcuts']).toBe('ArrowLeft');
        expect(el.attrs['data-shortcut-hint']).toBe('←');
    });

    test('does not add the key twice', () => {
        expect(withShortcutHint('Add event (N)', 'N')).toBe('Add event (N)');
        expect(withShortcutHint('Add event', '')).toBe('Add event');
    });

    test('unknown action or element → nothing', () => {
        const el = fakeElement('x');
        markShortcut(el, 'nope');
        expect(el.title).toBe('x');
        expect(() => markShortcut(null, SHORTCUT_ACTIONS.TODAY)).not.toThrow();
    });
});
