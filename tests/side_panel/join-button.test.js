/**
 * Tests for join-button (the pure parts; the DOM needs jsdom)
 */
import { isJoinSoon, JOIN_SOON_MINUTES } from '../../src/side_panel/join-button.js';

const MIN = 60 * 1000;

describe('isJoinSoon', () => {
    const start = Date.UTC(2026, 11, 8, 10, 0);
    const end = start + 60 * MIN;

    test('from the lead time before the start until the end', () => {
        expect(isJoinSoon(start, end, start - JOIN_SOON_MINUTES * MIN - 1)).toBe(false);
        expect(isJoinSoon(start, end, start - JOIN_SOON_MINUTES * MIN)).toBe(true);
        expect(isJoinSoon(start, end, start + 30 * MIN)).toBe(true);
        expect(isJoinSoon(start, end, end)).toBe(false);
    });

    test('missing times → false', () => {
        expect(isJoinSoon(NaN, end, start)).toBe(false);
        expect(isJoinSoon(start, NaN, start)).toBe(false);
    });
});
