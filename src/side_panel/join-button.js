/**
 * SideTimeTable - Join button on event blocks
 *
 * A Google event with a video call (Meet, Zoom, Teams, Webex) gets a small
 * "Join" button in the top right of its block, so the call is one click away
 * without opening the event. From a few minutes before the start until the
 * end it is filled in (`is-join-soon`, kept current by the timeline's
 * per-minute tick), and it goes away once the event has ended (`is-past`).
 */

import { conferenceLinkLabel } from '../lib/google/conference-url-utils.js';

/** The button is filled in from this many minutes before the start */
export const JOIN_SOON_MINUTES = 10;

const MINUTE_MS = 60 * 1000;

/**
 * Whether the call is about to start or under way.
 * @param {number} startMs
 * @param {number} endMs
 * @param {number} nowMs
 * @returns {boolean}
 */
export function isJoinSoon(startMs, endMs, nowMs) {
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return false;
    return nowMs >= startMs - JOIN_SOON_MINUTES * MINUTE_MS && nowMs < endMs;
}

/**
 * Create the join button (a link that opens the call in a new tab).
 * Its clicks and presses stay on the button, so they neither open the
 * event's dialog nor start dragging the block.
 * @param {Object} options
 * @param {string} options.url - The call's URL
 * @param {'meet'|'video'} options.type - Google Meet or another service
 * @param {string} options.eventTitle - For the accessible name
 * @returns {HTMLAnchorElement}
 */
export function createJoinButton({ url, type, eventTitle }) {
    const msg = (key, fallback) => (typeof window.getLocalizedMessage === 'function'
        && window.getLocalizedMessage(key)) || fallback;

    const link = document.createElement('a');
    link.className = 'event-join';
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';

    const action = type === 'meet'
        ? msg('joinGoogleMeet', 'Join Google Meet')
        : msg('joinVideoConference', 'Join video conference');
    const where = conferenceLinkLabel(url);
    link.title = where ? `${action} (${where})` : action;
    link.setAttribute('aria-label', eventTitle ? `${action}: ${eventTitle}` : action);

    const icon = document.createElement('i');
    icon.className = 'fa-solid fa-video event-join-icon';
    icon.setAttribute('aria-hidden', 'true');
    link.appendChild(icon);

    const label = document.createElement('span');
    label.className = 'event-join-label';
    label.textContent = msg('joinCallShort', 'Join');
    link.appendChild(label);

    const keep = (e) => e.stopPropagation();
    link.addEventListener('click', keep);
    link.addEventListener('mousedown', keep);
    link.addEventListener('pointerdown', keep);
    link.addEventListener('touchstart', keep, { passive: true });
    link.addEventListener('keydown', keep);

    return link;
}

/**
 * Keep the filled-in state of every join button current.
 * @param {HTMLElement} container - The timeline's events layer
 * @param {number} nowMs
 */
export function markJoinSoon(container, nowMs) {
    container.querySelectorAll('.event.has-join').forEach((el) => {
        el.classList.toggle('is-join-soon', isJoinSoon(Number(el.dataset.startMs), Number(el.dataset.endMs), nowMs));
    });
}
