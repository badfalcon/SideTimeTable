/**
 * ReviewModal - Asks for a Chrome Web Store review. When to ask is decided by
 * review-schedule.js:
 *   - first ask: the panel was opened on 5 or more days, 2 of them in a row
 *     (with or without Google Calendar)
 *   - "Later": ask again 7 days later
 *   - "Write a review": ask once more, with the "again" wording, 60 days later
 *     once the panel was opened on 20 days since
 *   - "Don't ask again": never ask again
 * Not shown on a panel open that already showed the tutorial, setup or What's New.
 */
import {ModalComponent} from './modal-component.js';
import {StorageHelper} from '../../../lib/storage/storage-helper.js';
import {
    createButton,
    createCloseButton,
    createFooterSpacer,
    createIcon,
    setLocalizedText
} from './event-dialog-dom.js';
import {applyAnswer, decideReviewPrompt, recordOpen} from './review-schedule.js';

// Storage key for review tracking data
const REVIEW_STATS_KEY = 'reviewStats';

// Title and message per prompt
const PROMPT_TEXT = {
    first: {
        title: ['reviewTitle', 'How are you finding SideTimeTable?'],
        message: ['reviewMessage', "Thank you for using SideTimeTable!\nWe'd love to hear about your experience."],
        utmSource: 'review_prompt'
    },
    again: {
        title: ['reviewAgainTitle', 'Thanks for sticking with SideTimeTable'],
        message: ['reviewAgainMessage', 'With the recent updates, would you write or update your review?\nStore reviews can be edited anytime.'],
        utmSource: 'review_again'
    }
};

export class ReviewModal extends ModalComponent {
    constructor(options = {}) {
        super({
            id: 'reviewModal',
            closeOnBackdropClick: false,
            closeOnEscape: false,
            ...options
        });

        this.rateButton = null;
        this.laterButton = null;
        this.neverButton = null;
        this.titleElement = null;
        this.messageElement = null;
        this._mode = 'first';
    }

    createContent() {
        // The same header / body / footer as the other dialogs
        const content = document.createElement('div');
        content.className = 'review-dialog';

        const header = document.createElement('header');
        header.className = 'event-form-header';
        const title = document.createElement('h2');
        title.className = 'event-form-title';
        title.id = 'reviewTitle';
        setLocalizedText(title, ...PROMPT_TEXT.first.title);
        this.titleElement = title;
        header.appendChild(title);
        // Closing only puts the request away for now, like the old ×
        header.appendChild(createCloseButton(this, () => this.hide()));
        content.appendChild(header);

        const body = document.createElement('div');
        body.className = 'review-body';

        const stars = document.createElement('div');
        stars.className = 'review-stars';
        stars.setAttribute('aria-hidden', 'true');
        for (let i = 0; i < 5; i++) {
            stars.appendChild(createIcon('fas fa-star'));
        }
        body.appendChild(stars);

        const message = document.createElement('p');
        message.className = 'review-message';
        message.id = 'reviewMessage';
        setLocalizedText(message, ...PROMPT_TEXT.first.message);
        this.messageElement = message;
        body.appendChild(message);

        // A quiet way out, apart from the two answers in the footer
        this.neverButton = document.createElement('button');
        this.neverButton.type = 'button';
        this.neverButton.id = 'reviewNeverButton';
        this.neverButton.className = 'review-never';
        setLocalizedText(this.neverButton, 'reviewNever', "Don't ask again");
        body.appendChild(this.neverButton);

        content.appendChild(body);

        const footer = document.createElement('footer');
        footer.className = 'event-form-footer';
        footer.appendChild(createFooterSpacer());
        this.laterButton = createButton(this, {
            id: 'reviewLaterButton',
            variant: 'secondary',
            msgKey: 'reviewLater',
            fallback: 'Maybe Later',
            onClick: () => this._handleLater()
        });
        footer.appendChild(this.laterButton);
        this.rateButton = createButton(this, {
            id: 'reviewRateButton',
            variant: 'primary',
            msgKey: 'reviewRateNow',
            fallback: 'Write a Review',
            iconClass: 'fas fa-star',
            onClick: () => this._handleRate()
        });
        footer.appendChild(this.rateButton);
        content.appendChild(footer);

        this.addEventListener(this.neverButton, 'click', () => this._handleNever());

        return content;
    }

    createElement() {
        const element = super.createElement();
        element.setAttribute('role', 'dialog');
        element.setAttribute('aria-modal', 'true');
        element.setAttribute('aria-labelledby', 'reviewTitle');
        element.setAttribute('aria-describedby', 'reviewMessage');
        return element;
    }

    /**
     * Focus the main answer: the dialog has no input.
     * @private
     */
    _focusFirstInput() {
        setTimeout(() => this.rateButton?.focus(), 100);
    }

    /**
     * Show the given prompt's wording.
     * @param {'first'|'again'} mode
     * @private
     */
    _setMode(mode) {
        this._mode = mode;
        const text = PROMPT_TEXT[mode];
        if (this.titleElement) setLocalizedText(this.titleElement, ...text.title);
        if (this.messageElement) setLocalizedText(this.messageElement, ...text.message);
    }

    /**
     * Open the store page and record the answer
     * @private
     */
    async _handleRate() {
        try {
            const utmSource = PROMPT_TEXT[this._mode].utmSource;
            const storeUrl = `https://chromewebstore.google.com/detail/sidetimetable/${chrome.runtime.id}?utm_source=${utmSource}`;
            await chrome.tabs.create({ url: storeUrl });
        } catch (_e) {
            // Ignore errors opening the tab (e.g. in side panel context)
        }
        await this._answer('rate');
    }

    /**
     * Put it away for now - asked again after a week
     * @private
     */
    async _handleLater() {
        await this._answer('later');
    }

    /**
     * Never show again
     * @private
     */
    async _handleNever() {
        await this._answer('never');
    }

    /**
     * Save the answer to the prompt that is showing, then close.
     * @param {'rate'|'later'|'never'} answer
     * @private
     */
    async _answer(answer) {
        try {
            const stats = await this._loadStats();
            await this._saveStats(applyAnswer(stats, this._mode, answer, Date.now()));
        } catch (_error) {
            // Storage errors only mean we may ask again
        }
        this.hide();
    }

    /**
     * Load review stats from storage
     * @returns {Promise<object>}
     * @private
     */
    async _loadStats() {
        const data = await StorageHelper.getLocal([REVIEW_STATS_KEY], {
            [REVIEW_STATS_KEY]: {}
        });
        return data[REVIEW_STATS_KEY] || {};
    }

    /**
     * Save review stats to storage
     * @param {object} stats
     * @private
     */
    async _saveStats(stats) {
        await StorageHelper.setLocal({ [REVIEW_STATS_KEY]: stats });
    }

    /**
     * A local date as YYYY-MM-DD
     * @param {Date} d
     * @returns {string}
     * @private
     */
    _dateStr(d) {
        const yyyy = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        return `${yyyy}-${mm}-${dd}`;
    }

    /**
     * Record a panel open and show the review prompt when it is due.
     * Call this once each time the side panel is opened.
     * @param {{allowPrompt?: boolean}} [options] - false counts the day but
     *     shows nothing (another dialog already opened on this panel open)
     */
    async trackOpenAndMaybeShow({ allowPrompt = true } = {}) {
        try {
            const today = new Date();
            const yesterday = new Date();
            yesterday.setDate(yesterday.getDate() - 1);
            const stats = recordOpen(await this._loadStats(), this._dateStr(today), this._dateStr(yesterday));
            await this._saveStats(stats);

            if (!allowPrompt) {
                return;
            }
            const mode = decideReviewPrompt(stats, Date.now());
            if (mode) {
                this._setMode(mode);
                this.show();
            }
        } catch (_error) {
            // Silently ignore errors to avoid disrupting main UI
        }
    }
}
