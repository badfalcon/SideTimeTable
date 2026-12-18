/**
 * layout-check.js - Finds what spills out of or is cut off inside a part of
 * the page (used by layout.spec.js and settings.spec.js).
 *
 * "Spills out": an element past the left or right edge of the window, or a
 * page or part that scrolls sideways. "Cut off": a field or button partly
 * hidden by the box around it, an element that hides part of its own text
 * (scrollWidth past its width) without an ellipsis, or a select whose chosen
 * option does not fit. Text clamped on purpose (event blocks) is not counted.
 */
const { expect } = require('@playwright/test');

/** Runs in the page: what spills out of or is cut off inside `root`. */
function findLayoutProblems(rootSelector) {
    const root = document.querySelector(rootSelector);
    if (!root) return [`${rootSelector} not found`];
    const problems = [];
    const width = document.documentElement.clientWidth;
    const describe = (el) => {
        const id = el.id ? `#${el.id}` : '';
        const cls = el.classList.length ? `.${[...el.classList].slice(0, 2).join('.')}` : '';
        const text = (el.textContent || el.value || '').trim().replace(/\s+/g, ' ').slice(0, 30);
        return `${el.tagName.toLowerCase()}${id}${cls} "${text}"`;
    };
    const visible = (el) => {
        const style = getComputedStyle(el);
        if (style.visibility === 'hidden' || style.display === 'none') return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
    };
    // Inside a box below the root that scrolls sideways (a row of chips) is fine
    const inScroller = (el) => {
        for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
            const ox = getComputedStyle(p).overflowX;
            if (ox === 'auto' || ox === 'scroll') return true;
        }
        return false;
    };

    // The nearest box that clips its content sideways
    const clipper = (el) => {
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
            if (['hidden', 'clip'].includes(getComputedStyle(p).overflowX)) return p;
        }
        return null;
    };
    // Hidden by a box that clips it (an event block's clamped text) and that
    // is itself inside the window: not seen, so not spilling
    const clippedInside = (el) => {
        const box = clipper(el);
        if (!box) return false;
        const r = box.getBoundingClientRect();
        return r.left >= -1 && r.right <= width + 1;
    };
    const CONTROLS = ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'];

    if (root !== document.body && root.scrollWidth > root.clientWidth + 1) {
        problems.push(`${rootSelector} scrolls sideways (${root.scrollWidth}px > ${root.clientWidth}px)`);
    }
    if (document.documentElement.scrollWidth > width + 1) {
        problems.push(`page scrolls sideways (${document.documentElement.scrollWidth}px > ${width}px)`);
    }
    for (const el of [root, ...root.querySelectorAll('*')]) {
        if (!visible(el) || el.closest('.visually-hidden')) continue;
        const rect = el.getBoundingClientRect();
        if ((rect.right > width + 1 || rect.left < -1) && !inScroller(el) && !clippedInside(el)) {
            problems.push(`outside the window: ${describe(el)} (${Math.round(rect.left)}–${Math.round(rect.right)}px)`);
            continue;
        }
        // A control half hidden by the box around it (text may be clamped, a control may not)
        if (CONTROLS.includes(el.tagName) && !inScroller(el)) {
            const box = clipper(el);
            const r = box && box.getBoundingClientRect();
            if (r && (rect.right > r.right + 1 || rect.left < r.left - 1)) {
                problems.push(`control cut off by its box: ${describe(el)} (${Math.round(rect.left)}–${Math.round(rect.right)}px in ${Math.round(r.left)}–${Math.round(r.right)}px)`);
                continue;
            }
        }
        const style = getComputedStyle(el);
        if (el.tagName === 'SELECT') {
            // The chosen option's text against the box, less the arrow
            const probe = document.createElement('span');
            probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:${style.font}`;
            probe.textContent = el.selectedOptions[0]?.textContent || '';
            document.body.appendChild(probe);
            const needed = probe.getBoundingClientRect().width;
            probe.remove();
            const room = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
            if (needed > room + 1) problems.push(`select cut off: ${describe(el)} (${Math.round(needed)}px in ${Math.round(room)}px)`);
            continue;
        }
        const clips = ['hidden', 'clip'].includes(style.overflowX) || el.tagName === 'INPUT' || el.tagName === 'BUTTON';
        const hasOwnText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
            || (el.tagName === 'INPUT' && el.value);
        if (clips && hasOwnText && el.scrollWidth > el.clientWidth + 1 && style.textOverflow !== 'ellipsis') {
            problems.push(`text cut off: ${describe(el)} (${el.scrollWidth}px in ${el.clientWidth}px)`);
        }
    }
    return problems;
}

/**
 * Expect nothing to spill out of or be cut off inside `rootSelector`.
 * @param {import('@playwright/test').Page} page
 * @param {string} rootSelector
 */
async function expectNoLayoutProblems(page, rootSelector) {
    // Let transitions and fonts settle
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(findLayoutProblems, rootSelector)).toEqual([]);
}

module.exports = { findLayoutProblems, expectNoLayoutProblems };
