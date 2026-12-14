import {
    GROUP_COLORS, isGroupColorId, groupColorHex, groupColorLabelKey, suggestGroupColor
} from '../../../src/lib/google/group-colors.js';

describe('group colours', () => {
    test('palette ids are unique and the values are hex', () => {
        const ids = GROUP_COLORS.map(c => c.id);
        expect(new Set(ids).size).toBe(ids.length);
        GROUP_COLORS.forEach(c => expect(c.hex).toMatch(/^#[0-9a-f]{6}$/));
    });

    test('isGroupColorId only takes palette ids', () => {
        expect(isGroupColorId('blue')).toBe(true);
        expect(isGroupColorId('#4a86e0')).toBe(false);
        expect(isGroupColorId(undefined)).toBe(false);
    });

    test('groupColorHex gives the colour or null', () => {
        expect(groupColorHex({ color: 'red' })).toBe('#e06055');
        expect(groupColorHex({ color: 'nope' })).toBeNull();
        expect(groupColorHex({})).toBeNull();
        expect(groupColorHex(null)).toBeNull();
    });

    test('groupColorLabelKey names each colour, with every key in both languages', () => {
        const en = require('../../../_locales/en/messages.json');
        const ja = require('../../../_locales/ja/messages.json');
        const keys = [null, ...GROUP_COLORS.map(c => c.id)].map(groupColorLabelKey);
        expect(keys[0]).toBe('groupColorNone');
        expect(groupColorLabelKey('teal')).toBe('groupColorTeal');
        keys.forEach(key => {
            expect(en[key]).toBeDefined();
            expect(ja[key]).toBeDefined();
        });
    });

    test('suggestGroupColor picks the first colour not taken', () => {
        expect(suggestGroupColor([])).toBe('red');
        expect(suggestGroupColor([{ color: 'red' }, { color: 'blue' }, {}])).toBe('orange');
    });

    test('suggestGroupColor goes round once every colour is taken', () => {
        const all = GROUP_COLORS.map(c => ({ color: c.id }));
        expect(suggestGroupColor(all)).toBe(GROUP_COLORS[0].id);
        expect(suggestGroupColor([...all, {}])).toBe(GROUP_COLORS[1].id);
    });

    test('suggestGroupColor copes with a missing list', () => {
        expect(suggestGroupColor(undefined)).toBe('red');
    });
});
