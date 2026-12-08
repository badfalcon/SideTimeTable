/**
 * Tests for the time math behind moving / resizing an event block by dragging
 */
import { calcMovedRange, calcResizedRange } from '../../src/side_panel/event-drag-controller.js';

const t = (h, m = 0) => h * 60 + m;

describe('calcMovedRange', () => {
  test('moves in 15-minute steps and keeps the length', () => {
    expect(calcMovedRange(t(9), t(10), 30)).toEqual({ startMin: t(9, 30), endMin: t(10, 30) });
    expect(calcMovedRange(t(9), t(10), -60)).toEqual({ startMin: t(8), endMin: t(9) });
  });

  test('rounds the pointer travel to the nearest step', () => {
    expect(calcMovedRange(t(9), t(10), 7)).toEqual({ startMin: t(9), endMin: t(10) });
    expect(calcMovedRange(t(9), t(10), 8)).toEqual({ startMin: t(9, 15), endMin: t(10, 15) });
  });

  test('keeps an off-grid start off the grid (9:10 → 9:25)', () => {
    expect(calcMovedRange(t(9, 10), t(9, 40), 15)).toEqual({ startMin: t(9, 25), endMin: t(9, 55) });
  });

  test('stops at midnight at the top', () => {
    expect(calcMovedRange(t(0, 30), t(1, 30), -120)).toEqual({ startMin: 0, endMin: t(1) });
  });

  test('stops at 23:59 at the bottom without shortening the block', () => {
    expect(calcMovedRange(t(22), t(23), 300)).toEqual({ startMin: t(22, 59), endMin: t(23, 59) });
  });
});

describe('calcResizedRange', () => {
  test('changes only the end, in 15-minute steps', () => {
    expect(calcResizedRange(t(9), t(10), 45)).toEqual({ startMin: t(9), endMin: t(10, 45) });
    expect(calcResizedRange(t(9), t(10), -30)).toEqual({ startMin: t(9), endMin: t(9, 30) });
  });

  test('keeps at least 15 minutes', () => {
    expect(calcResizedRange(t(9), t(10), -300)).toEqual({ startMin: t(9), endMin: t(9, 15) });
  });

  test('a block already shorter than 15 minutes can keep its length', () => {
    expect(calcResizedRange(t(9), t(9, 5), -30)).toEqual({ startMin: t(9), endMin: t(9, 5) });
  });

  test('ends no later than 23:59', () => {
    expect(calcResizedRange(t(23), t(23, 30), 120)).toEqual({ startMin: t(23), endMin: t(23, 59) });
  });
});
