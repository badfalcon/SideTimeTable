/**
 * EventDragController - move an event block by dragging it, and change its
 * length by dragging its bottom edge.
 *
 * Renderers mark the blocks that may be changed with `makeEventDraggable()`
 * (non-recurring local events, editable Google events). The controller
 * listens on the timeline's events layer, moves the block itself while the
 * pointer is down (snapping in 15-minute steps), and hands the new
 * start / end to `onEventMove` on release. A press that does not move past
 * the click threshold stays a click, so the event dialog still opens.
 */

import { formatStartTime, formatTimeRange, minutesToTimeString } from '../lib/time-utils.js';
import { applyEventHeight, TIMELINE_OFFSET } from './event-element-factory.js';

/** Minutes per snap step (1px is one minute on the timeline). */
export const DRAG_SNAP_MINUTES = 15;

/** Pointer travel (px) before a press becomes a drag; matches onClickOnly. */
export const DRAG_THRESHOLD_PX = 5;

/** Latest end a block can have: local events store "HH:MM" on one day. */
const MAX_END_MINUTES = 23 * 60 + 59;

/** Distance (px) from the visible top / bottom edge that scrolls the timeline. */
const AUTO_SCROLL_EDGE_PX = 32;
const AUTO_SCROLL_MAX_STEP_PX = 12;

const draggableBlocks = new WeakMap();

/**
 * Let a block be moved and resized by dragging.
 *
 * @param {HTMLElement} eventDiv - The event block
 * @param {Object} target
 * @param {'local'|'google'} target.kind
 * @param {Object} target.event - The event data the block was drawn from
 * @param {number} target.startMin - Start, minutes since midnight
 * @param {number} target.endMin - End, minutes since midnight
 * @param {string} target.locale - For the time shown while dragging
 * @param {string} target.timeFormat - '12h' or '24h'
 */
export function makeEventDraggable(eventDiv, target) {
    draggableBlocks.set(eventDiv, target);
    eventDiv.classList.add('is-draggable');

    const handle = document.createElement('div');
    handle.className = 'event-resize-handle';
    handle.setAttribute('aria-hidden', 'true');
    eventDiv.appendChild(handle);
}

/**
 * @param {HTMLElement} eventDiv
 * @returns {Object|undefined} What makeEventDraggable stored for the block
 */
export function getDragTarget(eventDiv) {
    return draggableBlocks.get(eventDiv);
}

const snap = (deltaPx) => Math.round(deltaPx / DRAG_SNAP_MINUTES) * DRAG_SNAP_MINUTES;

/**
 * Where a block lands when moved by `deltaPx`: the same length, shifted in
 * 15-minute steps (so 9:10 moves to 9:25, not onto the grid), kept inside
 * the day.
 *
 * @param {number} startMin
 * @param {number} endMin
 * @param {number} deltaPx - Pointer travel since the press (1px = 1 minute)
 * @returns {{startMin: number, endMin: number}}
 */
export function calcMovedRange(startMin, endMin, deltaPx) {
    const duration = endMin - startMin;
    const latestStart = Math.max(0, MAX_END_MINUTES - duration);
    const newStart = Math.max(0, Math.min(latestStart, startMin + snap(deltaPx)));
    return { startMin: newStart, endMin: Math.min(MAX_END_MINUTES, newStart + duration) };
}

/**
 * Where the end lands when the bottom edge is dragged by `deltaPx`: in
 * 15-minute steps, at least 15 minutes after the start (or the block's own
 * length if it was already shorter), and no later than 23:59.
 *
 * @param {number} startMin
 * @param {number} endMin
 * @param {number} deltaPx
 * @returns {{startMin: number, endMin: number}}
 */
export function calcResizedRange(startMin, endMin, deltaPx) {
    const shortest = Math.min(DRAG_SNAP_MINUTES, endMin - startMin);
    const newEnd = Math.max(startMin + shortest, Math.min(MAX_END_MINUTES, endMin + snap(deltaPx)));
    return { startMin, endMin: newEnd };
}

export class EventDragController {
    /**
     * @param {Object} options
     * @param {HTMLElement} options.eventsLayer - Where the blocks are
     * @param {HTMLElement} options.scrollContainer - The scrolling timeline
     * @param {Function} options.onEventMove - (target, {startTime, endTime}) => Promise<boolean>
     */
    constructor({ eventsLayer, scrollContainer, onEventMove }) {
        this.eventsLayer = eventsLayer;
        this.scrollContainer = scrollContainer;
        this.onEventMove = onEventMove;
        this._session = null;

        this._onMouseDown = (e) => this._handleMouseDown(e);
        this._onMouseMove = (e) => this._handleMouseMove(e);
        this._onMouseUp = (e) => this._handleMouseUp(e);
        this._onKeyDown = (e) => {
            if (e.key === 'Escape' && this._session) {
                e.preventDefault();
                this._cancel();
            }
        };
        this._onScroll = () => this._update();

        this.eventsLayer.addEventListener('mousedown', this._onMouseDown);
    }

    /** @returns {boolean} Whether a block is being dragged right now */
    isDragging() {
        return !!this._session?.active;
    }

    _handleMouseDown(e) {
        if (e.button !== 0 || this._session) return;
        const block = e.target.closest('.event.is-draggable');
        const target = block && getDragTarget(block);
        if (!target || block.classList.contains('is-saving')) return;

        this._session = {
            block,
            target,
            mode: e.target.closest('.event-resize-handle') ? 'resize' : 'move',
            startX: e.clientX,
            startY: e.clientY,
            startScroll: this.scrollContainer?.scrollTop || 0,
            lastY: e.clientY,
            active: false,
            range: { startMin: target.startMin, endMin: target.endMin },
            saved: null,
            label: null,
            scrollFrame: null
        };
        // Keep the press from selecting text; the click still fires
        e.preventDefault();
        document.addEventListener('mousemove', this._onMouseMove);
        document.addEventListener('mouseup', this._onMouseUp);
    }

    _handleMouseMove(e) {
        const s = this._session;
        if (!s) return;
        s.lastY = e.clientY;
        if (!s.active) {
            const dx = e.clientX - s.startX;
            const dy = e.clientY - s.startY;
            if (dx * dx + dy * dy <= DRAG_THRESHOLD_PX * DRAG_THRESHOLD_PX) return;
            this._begin();
        }
        this._update();
        this._autoScroll();
    }

    _begin() {
        const s = this._session;
        const { block } = s;
        s.active = true;
        s.saved = {
            top: block.style.top,
            height: block.style.height,
            lines: block.style.getPropertyValue('--event-lines'),
            classes: block.className,
            texts: [...block.querySelectorAll('.event-time-range, .event-time-start, .event-time-place')]
                .map(el => [el, el.textContent])
        };
        block.classList.add('is-dragging', 'no-transition');
        document.body.classList.add(s.mode === 'resize' ? 'event-resizing' : 'event-moving');

        const label = document.createElement('div');
        label.className = 'event-drag-time';
        label.setAttribute('role', 'status');
        this.eventsLayer.appendChild(label);
        s.label = label;

        this.scrollContainer?.addEventListener('scroll', this._onScroll);
        document.addEventListener('keydown', this._onKeyDown, true);
    }

    _update() {
        const s = this._session;
        if (!s?.active) return;
        const scrolled = (this.scrollContainer?.scrollTop || 0) - s.startScroll;
        const deltaPx = s.lastY - s.startY + scrolled;
        const { startMin, endMin } = s.target;
        s.range = s.mode === 'resize'
            ? calcResizedRange(startMin, endMin, deltaPx)
            : calcMovedRange(startMin, endMin, deltaPx);
        this._paint(s.range);
    }

    _paint({ startMin, endMin }) {
        const s = this._session;
        const { block, target, label } = s;
        const top = startMin + TIMELINE_OFFSET;
        block.style.top = `${top}px`;
        applyEventHeight(block, endMin - startMin);

        const start = minutesToTimeString(startMin);
        const end = minutesToTimeString(endMin);
        const range = formatTimeRange(start, end, target.timeFormat, target.locale);
        for (const [el] of s.saved.texts) {
            if (el.classList.contains('event-time-range')) {
                el.textContent = range;
            } else if (el.classList.contains('event-time-start')) {
                el.textContent = formatStartTime(start, target.timeFormat);
            } else {
                const place = el.textContent.split(' · ').slice(1).join(' · ');
                el.textContent = place ? `${range} · ${place}` : range;
            }
        }

        if (label) {
            label.textContent = range;
            label.style.top = `${top}px`;
            label.style.left = `${block.offsetLeft}px`;
        }
    }

    _autoScroll() {
        const s = this._session;
        const container = this.scrollContainer;
        if (!s?.active || !container || s.scrollFrame) return;

        const step = () => {
            s.scrollFrame = null;
            if (this._session !== s || !s.active) return;
            const rect = container.getBoundingClientRect();
            let delta = 0;
            if (s.lastY < rect.top + AUTO_SCROLL_EDGE_PX) {
                delta = -Math.ceil(AUTO_SCROLL_MAX_STEP_PX * Math.min(1, (rect.top + AUTO_SCROLL_EDGE_PX - s.lastY) / AUTO_SCROLL_EDGE_PX));
            } else if (s.lastY > rect.bottom - AUTO_SCROLL_EDGE_PX) {
                delta = Math.ceil(AUTO_SCROLL_MAX_STEP_PX * Math.min(1, (s.lastY - rect.bottom + AUTO_SCROLL_EDGE_PX) / AUTO_SCROLL_EDGE_PX));
            }
            if (delta === 0) return;
            const before = container.scrollTop;
            container.scrollTop = before + delta;
            if (container.scrollTop !== before) {
                s.scrollFrame = window.requestAnimationFrame(step);
            }
        };
        s.scrollFrame = window.requestAnimationFrame(step);
    }

    async _handleMouseUp() {
        const s = this._session;
        if (!s) return;
        if (!s.active) {
            this._end();
            return;
        }

        // The release fires a click on the block; it must not open the dialog
        swallowNextClick();

        const { startMin, endMin } = s.range;
        const unchanged = startMin === s.target.startMin && endMin === s.target.endMin;
        if (unchanged || !this.onEventMove) {
            this._restore();
            this._end();
            return;
        }

        const { block, target } = s;
        this._end({ keepPosition: true });
        block.classList.add('is-saving');

        let ok;
        try {
            ok = await this.onEventMove(target, {
                startTime: minutesToTimeString(startMin),
                endTime: minutesToTimeString(endMin)
            });
        } catch {
            ok = false;
        }

        // On success the panel redraws the events and this block is replaced;
        // on failure, put it back where it was.
        if (block.isConnected) {
            block.classList.remove('is-saving');
            if (!ok) {
                this._restoreBlock(block, s.saved);
            }
        }
    }

    _cancel() {
        this._restore();
        this._end();
        swallowNextClick();
    }

    _restore() {
        const s = this._session;
        if (s?.saved) this._restoreBlock(s.block, s.saved);
    }

    _restoreBlock(block, saved) {
        block.style.top = saved.top;
        block.style.height = saved.height;
        block.style.setProperty('--event-lines', saved.lines);
        block.className = saved.classes;
        for (const [el, text] of saved.texts) el.textContent = text;
    }

    _end({ keepPosition = false } = {}) {
        const s = this._session;
        if (!s) return;
        document.removeEventListener('mousemove', this._onMouseMove);
        document.removeEventListener('mouseup', this._onMouseUp);
        document.removeEventListener('keydown', this._onKeyDown, true);
        this.scrollContainer?.removeEventListener('scroll', this._onScroll);
        if (s.scrollFrame) window.cancelAnimationFrame(s.scrollFrame);
        s.label?.remove();
        s.block.classList.remove('is-dragging');
        if (!keepPosition) s.block.classList.remove('no-transition');
        document.body.classList.remove('event-moving', 'event-resizing');
        this._session = null;
    }

    destroy() {
        if (this._session) {
            this._restore();
            this._end();
        }
        this.eventsLayer?.removeEventListener('mousedown', this._onMouseDown);
    }
}

/**
 * Drop the click that a mouse release right after a drag produces, so the
 * block's dialog does not open. Cleared on the next tick if no click comes
 * (the release landed outside the block).
 */
function swallowNextClick() {
    const stop = (e) => {
        e.stopPropagation();
        e.preventDefault();
    };
    window.addEventListener('click', stop, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0);
}
