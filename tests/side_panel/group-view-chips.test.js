/**
 * Tests for the sideways scrolling of the group view chips under the header
 * (many groups): faded edges where chips are hidden, the wheel scrolling
 * sideways, and the pressed chip kept in view.
 */

import { attachChipScroller, revealPressedChip } from '../../src/side_panel/components/timeline/group-view-chips.js';

function makeRow({ scrollWidth = 600, clientWidth = 300, scrollLeft = 0 } = {}) {
  const classes = new Set();
  const listeners = {};
  return {
    scrollWidth, clientWidth, scrollLeft,
    classList: {
      toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
      remove: (...names) => names.forEach(n => classes.delete(n)),
      contains: (name) => classes.has(name),
    },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener: (type) => { delete listeners[type]; },
    fire: (type, e) => listeners[type]?.(e),
    listeners,
  };
}

describe('attachChipScroller', () => {
  test('fades the right edge at the start and both edges in the middle', () => {
    const row = makeRow();
    const scroller = attachChipScroller(row);
    expect(row.classList.contains('can-scroll-left')).toBe(false);
    expect(row.classList.contains('can-scroll-right')).toBe(true);

    row.scrollLeft = 100;
    scroller.update();
    expect(row.classList.contains('can-scroll-left')).toBe(true);
    expect(row.classList.contains('can-scroll-right')).toBe(true);

    row.scrollLeft = 300;
    scroller.update();
    expect(row.classList.contains('can-scroll-right')).toBe(false);
  });

  test('no fading when everything fits', () => {
    const row = makeRow({ scrollWidth: 300, clientWidth: 300 });
    attachChipScroller(row);
    expect(row.classList.contains('can-scroll-left')).toBe(false);
    expect(row.classList.contains('can-scroll-right')).toBe(false);
  });

  test('a vertical wheel scrolls sideways', () => {
    const row = makeRow();
    attachChipScroller(row);
    const e = { deltaX: 0, deltaY: 80, preventDefault: jest.fn() };
    row.fire('wheel', e);
    expect(row.scrollLeft).toBe(80);
    expect(e.preventDefault).toHaveBeenCalled();
  });

  test('a sideways swipe and a row that fits are left alone', () => {
    const row = makeRow();
    attachChipScroller(row);
    const swipe = { deltaX: 50, deltaY: 5, preventDefault: jest.fn() };
    row.fire('wheel', swipe);
    expect(swipe.preventDefault).not.toHaveBeenCalled();

    const fits = makeRow({ scrollWidth: 300, clientWidth: 300 });
    attachChipScroller(fits);
    const wheel = { deltaX: 0, deltaY: 80, preventDefault: jest.fn() };
    fits.fire('wheel', wheel);
    expect(wheel.preventDefault).not.toHaveBeenCalled();
    expect(fits.scrollLeft).toBe(0);
  });

  test('destroy removes the listeners and the fading', () => {
    const row = makeRow();
    const scroller = attachChipScroller(row);
    scroller.destroy();
    expect(row.listeners.wheel).toBeUndefined();
    expect(row.classList.contains('can-scroll-right')).toBe(false);
  });
});

describe('revealPressedChip', () => {
  const rowWith = (chipLeft, chipRight) => ({
    scrollLeft: 100,
    getBoundingClientRect: () => ({ left: 0, right: 300 }),
    querySelector: () => (chipLeft === null ? null : {
      getBoundingClientRect: () => ({ left: chipLeft, right: chipRight }),
    }),
  });

  test('scrolls right to a chip past the right edge', () => {
    const row = rowWith(320, 400);
    revealPressedChip(row);
    expect(row.scrollLeft).toBe(100 + (400 - 276));
  });

  test('scrolls left to a chip before the left edge', () => {
    const row = rowWith(-50, 30);
    revealPressedChip(row);
    expect(row.scrollLeft).toBe(100 - 74);
  });

  test('leaves a visible chip, or no pressed chip, alone', () => {
    const visible = rowWith(100, 160);
    revealPressedChip(visible);
    expect(visible.scrollLeft).toBe(100);
    const none = rowWith(null);
    revealPressedChip(none);
    expect(none.scrollLeft).toBe(100);
  });
});
