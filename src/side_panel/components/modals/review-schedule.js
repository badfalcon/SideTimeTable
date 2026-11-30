/**
 * review-schedule - When to ask for a Chrome Web Store review, as pure functions
 * over the stored review stats (no DOM, no chrome APIs).
 *
 * States:
 *   none       - never asked; ask ('first') after minTotalDays days with a
 *                streak of minConsecutiveDays
 *   later      - "Later" on the first ask; ask ('first') again after laterWaitDays
 *   reviewed   - "Write a review" on the first ask; ask once more ('again')
 *                reaskAfterDays later, once the panel was opened on
 *                reaskMinOpenDays days since. Users who answered before
 *                reviewedAt was recorded only need the open days.
 *   laterAgain - "Later" on the second ask; ask ('again') after laterWaitDays
 *   done       - "Write a review" on the second ask; never ask again
 *   never      - "Don't ask again"; never ask again
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export const REVIEW_RULES = {
    minTotalDays: 5,
    minConsecutiveDays: 2,
    laterWaitDays: 7,
    reaskAfterDays: 60,
    reaskMinOpenDays: 20
};

/**
 * Count a panel open. Only the first open of a day changes the counts.
 * @param {object} stats - stored review stats
 * @param {string} todayStr - today as YYYY-MM-DD (local)
 * @param {string} yesterdayStr - yesterday as YYYY-MM-DD (local)
 * @returns {object} new stats
 */
export function recordOpen(stats, todayStr, yesterdayStr) {
    const next = {...stats};
    if (!next.state) next.state = 'none';
    if (next.lastOpenDateStr === todayStr) {
        return next;
    }

    next.consecutiveDays = next.lastOpenDateStr === yesterdayStr
        ? (next.consecutiveDays || 1) + 1
        : 1;
    next.totalDays = (next.totalDays || 0) + 1;
    next.lastOpenDateStr = todayStr;
    if (next.state === 'reviewed') {
        next.openDaysSinceReviewed = (next.openDaysSinceReviewed || 0) + 1;
    }
    return next;
}

function waitedSinceLater(stats, now) {
    return now - (stats.lastLaterDate || 0) >= REVIEW_RULES.laterWaitDays * DAY_MS;
}

/**
 * Which prompt to show now, if any.
 * @param {object} stats
 * @param {number} now - ms since epoch
 * @returns {'first'|'again'|null}
 */
export function decideReviewPrompt(stats, now) {
    switch (stats.state) {
        case 'none':
            return (stats.totalDays || 0) >= REVIEW_RULES.minTotalDays
                && (stats.consecutiveDays || 0) >= REVIEW_RULES.minConsecutiveDays
                ? 'first' : null;
        case 'later':
            return waitedSinceLater(stats, now) ? 'first' : null;
        case 'reviewed': {
            const longEnough = stats.reviewedAt == null
                || now - stats.reviewedAt >= REVIEW_RULES.reaskAfterDays * DAY_MS;
            return longEnough && (stats.openDaysSinceReviewed || 0) >= REVIEW_RULES.reaskMinOpenDays
                ? 'again' : null;
        }
        case 'laterAgain':
            return waitedSinceLater(stats, now) ? 'again' : null;
        default:
            return null;
    }
}

/**
 * The stats after the user answers a prompt.
 * @param {object} stats
 * @param {'first'|'again'} mode - the prompt that was shown
 * @param {'rate'|'later'|'never'} answer
 * @param {number} now - ms since epoch
 * @returns {object} new stats
 */
export function applyAnswer(stats, mode, answer, now) {
    if (answer === 'never') {
        return {...stats, state: 'never'};
    }
    if (answer === 'later') {
        return {...stats, state: mode === 'again' ? 'laterAgain' : 'later', lastLaterDate: now};
    }
    if (mode === 'again') {
        return {...stats, state: 'done'};
    }
    return {...stats, state: 'reviewed', reviewedAt: now, openDaysSinceReviewed: 0};
}

/**
 * The store's reviews list, tagged with which prompt sent the visitor.
 * @param {string} extensionId
 * @param {'first'|'again'} mode
 * @returns {string}
 */
export function reviewStoreUrl(extensionId, mode) {
    const utmSource = mode === 'again' ? 'review_again' : 'review_prompt';
    return `https://chromewebstore.google.com/detail/sidetimetable/${extensionId}/reviews?utm_source=${utmSource}`;
}
