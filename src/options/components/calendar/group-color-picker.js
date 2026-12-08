/**
 * The colour choice in the group dialog: "None" and the palette as a row of
 * round swatches. They are radio buttons, so Tab reaches the row once and
 * the arrow keys move along it.
 */

import { GROUP_COLORS, isGroupColorId, groupColorLabelKey } from '../../../lib/google/group-colors.js';

const msg = (key, fallback) => window.getLocalizedMessage?.(key) || fallback;

const FALLBACK_NAMES = {
    groupColorNone: 'None',
    groupColorRed: 'Red',
    groupColorOrange: 'Orange',
    groupColorYellow: 'Yellow',
    groupColorGreen: 'Green',
    groupColorTeal: 'Teal',
    groupColorBlue: 'Blue',
    groupColorPurple: 'Purple',
    groupColorPink: 'Pink'
};

/**
 * @param {string|null} initial - The colour id chosen at first, or null for none
 * @returns {{element: HTMLElement, getValue: () => (string|null)}}
 */
export function createGroupColorPicker(initial) {
    const element = document.createElement('div');
    element.className = 'group-color-field';

    const label = document.createElement('div');
    label.className = 'settings-field-label';
    label.id = 'create-group-color-label';
    label.textContent = msg('groupColorLabel', 'Color');
    element.appendChild(label);

    const row = document.createElement('div');
    row.className = 'group-color-options';
    row.setAttribute('role', 'radiogroup');
    row.setAttribute('aria-labelledby', 'create-group-color-label');

    const inputs = [];
    const choices = [{ id: null, hex: null }, ...GROUP_COLORS];
    const selected = isGroupColorId(initial) ? initial : null;

    for (const choice of choices) {
        const swatch = document.createElement('label');
        swatch.className = 'group-color-swatch';
        const key = groupColorLabelKey(choice.id);
        const name = msg(key, FALLBACK_NAMES[key]);
        swatch.title = name;
        if (choice.hex) {
            // The palette colour is data (the same in both themes)
            swatch.style.setProperty('--group-color', choice.hex);
        } else {
            swatch.classList.add('is-none');
        }

        const input = document.createElement('input');
        input.type = 'radio';
        input.name = 'create-group-color';
        input.className = 'group-color-input';
        input.value = choice.id || '';
        input.checked = choice.id === selected;
        input.setAttribute('aria-label', name);

        const mark = document.createElement('span');
        mark.className = 'group-color-mark';
        mark.setAttribute('aria-hidden', 'true');

        swatch.appendChild(input);
        swatch.appendChild(mark);
        row.appendChild(swatch);
        inputs.push(input);
    }

    element.appendChild(row);

    const getValue = () => {
        const checked = inputs.find(input => input.checked);
        return checked && isGroupColorId(checked.value) ? checked.value : null;
    };

    return { element, getValue };
}
