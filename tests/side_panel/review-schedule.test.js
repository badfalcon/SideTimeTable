import {
    REVIEW_RULES,
    recordOpen,
    decideReviewPrompt,
    applyAnswer,
    reviewStoreUrl
} from '../../src/side_panel/components/modals/review-schedule.js';

const DAY = 24 * 60 * 60 * 1000;
const now = Date.UTC(2026, 10, 29, 12, 0, 0);

describe('REVIEW_RULES', () => {
    test('match the agreed numbers', () => {
        expect(REVIEW_RULES).toEqual({
            minTotalDays: 5,
            minConsecutiveDays: 2,
            laterWaitDays: 7,
            reaskAfterDays: 60,
            reaskMinOpenDays: 20
        });
    });
});

describe('decideReviewPrompt', () => {
    test('first prompt needs 5 total days and 2 in a row', () => {
        expect(decideReviewPrompt({state: 'none', totalDays: 4, consecutiveDays: 2}, now)).toBeNull();
        expect(decideReviewPrompt({state: 'none', totalDays: 5, consecutiveDays: 1}, now)).toBeNull();
        expect(decideReviewPrompt({state: 'none', totalDays: 5, consecutiveDays: 2}, now)).toBe('first');
    });

    test('google integration is not required', () => {
        const stats = {state: 'none', totalDays: 5, consecutiveDays: 2, googleIntegrated: false};
        expect(decideReviewPrompt(stats, now)).toBe('first');
    });

    test('later shows the first prompt again after 7 days', () => {
        expect(decideReviewPrompt({state: 'later', lastLaterDate: now - 6 * DAY}, now)).toBeNull();
        expect(decideReviewPrompt({state: 'later', lastLaterDate: now - 7 * DAY}, now)).toBe('first');
    });

    test('reviewed users are re-asked after 60 days and 20 open days', () => {
        expect(decideReviewPrompt({state: 'reviewed', reviewedAt: now - 59 * DAY, openDaysSinceReviewed: 30}, now)).toBeNull();
        expect(decideReviewPrompt({state: 'reviewed', reviewedAt: now - 60 * DAY, openDaysSinceReviewed: 19}, now)).toBeNull();
        expect(decideReviewPrompt({state: 'reviewed', reviewedAt: now - 60 * DAY, openDaysSinceReviewed: 20}, now)).toBe('again');
    });

    test('legacy reviewed users are re-asked after 20 open days', () => {
        expect(decideReviewPrompt({state: 'reviewed'}, now)).toBeNull();
        expect(decideReviewPrompt({state: 'reviewed', openDaysSinceReviewed: 20}, now)).toBe('again');
    });

    test('laterAgain shows the again prompt after 7 days', () => {
        expect(decideReviewPrompt({state: 'laterAgain', lastLaterDate: now - 6 * DAY}, now)).toBeNull();
        expect(decideReviewPrompt({state: 'laterAgain', lastLaterDate: now - 7 * DAY}, now)).toBe('again');
    });

    test('done and never are final', () => {
        const busy = {totalDays: 99, consecutiveDays: 99, openDaysSinceReviewed: 99, lastLaterDate: 0};
        expect(decideReviewPrompt({...busy, state: 'done'}, now)).toBeNull();
        expect(decideReviewPrompt({...busy, state: 'never'}, now)).toBeNull();
    });
});

describe('recordOpen', () => {
    const today = '2026-11-29';
    const yesterday = '2026-11-28';

    test('opening twice on the same day counts once', () => {
        const start = {state: 'reviewed', totalDays: 3, openDaysSinceReviewed: 1, lastOpenDateStr: yesterday, consecutiveDays: 1};
        const once = recordOpen(start, today, yesterday);
        const twice = recordOpen(once, today, yesterday);
        expect(twice.totalDays).toBe(4);
        expect(twice.openDaysSinceReviewed).toBe(2);
        expect(twice.consecutiveDays).toBe(2);
    });

    test('recordOpen continues or resets the streak', () => {
        expect(recordOpen({lastOpenDateStr: yesterday, consecutiveDays: 3}, today, yesterday).consecutiveDays).toBe(4);
        expect(recordOpen({lastOpenDateStr: '2026-11-20', consecutiveDays: 3}, today, yesterday).consecutiveDays).toBe(1);
    });

    test('first open starts the counts and the state', () => {
        expect(recordOpen({}, today, yesterday)).toEqual({
            state: 'none',
            totalDays: 1,
            consecutiveDays: 1,
            lastOpenDateStr: today
        });
    });

    test('legacy reviewed users start counting open days from zero', () => {
        expect(recordOpen({state: 'reviewed', lastOpenDateStr: '2026-01-01'}, today, yesterday).openDaysSinceReviewed).toBe(1);
    });

    test('open days since reviewed only count while reviewed', () => {
        expect(recordOpen({state: 'none'}, today, yesterday).openDaysSinceReviewed).toBeUndefined();
    });

    test('does not change its input', () => {
        const start = {state: 'none', totalDays: 1, lastOpenDateStr: yesterday, consecutiveDays: 1};
        const copy = {...start};
        recordOpen(start, today, yesterday);
        expect(start).toEqual(copy);
    });
});

describe('applyAnswer', () => {
    test('first + rate starts the re-ask clock', () => {
        expect(applyAnswer({state: 'none', totalDays: 5}, 'first', 'rate', now)).toEqual({
            state: 'reviewed',
            totalDays: 5,
            reviewedAt: now,
            openDaysSinceReviewed: 0
        });
    });

    test('again + rate is final', () => {
        expect(applyAnswer({state: 'reviewed'}, 'again', 'rate', now).state).toBe('done');
    });

    test('later remembers which prompt to come back with', () => {
        expect(applyAnswer({state: 'none'}, 'first', 'later', now)).toEqual({state: 'later', lastLaterDate: now});
        expect(applyAnswer({state: 'reviewed'}, 'again', 'later', now)).toEqual({state: 'laterAgain', lastLaterDate: now});
    });

    test('never is final from either prompt', () => {
        expect(applyAnswer({state: 'none'}, 'first', 'never', now).state).toBe('never');
        expect(applyAnswer({state: 'laterAgain'}, 'again', 'never', now).state).toBe('never');
    });

    test('does not change its input', () => {
        const start = {state: 'none', totalDays: 5};
        applyAnswer(start, 'first', 'rate', now);
        expect(start).toEqual({state: 'none', totalDays: 5});
    });
});

describe('reviewStoreUrl', () => {
    test('opens the store reviews list, tagged with where the visitor came from', () => {
        expect(reviewStoreUrl('abc123', 'first')).toBe(
            'https://chromewebstore.google.com/detail/sidetimetable/abc123/reviews?utm_source=review_prompt'
        );
        expect(reviewStoreUrl('abc123', 'again')).toBe(
            'https://chromewebstore.google.com/detail/sidetimetable/abc123/reviews?utm_source=review_again'
        );
    });
});
