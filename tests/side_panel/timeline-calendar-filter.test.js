/**
 * Tests for TimelineCalendarFilter — group toggle behaviour with calendars
 * that belong to multiple groups.
 *
 * Regression: switching groups must not leak calendars whose only reason for
 * being selected is membership in a partially-selected sibling group.
 */

jest.mock('../../src/lib/chrome-messaging.js', () => ({
  sendMessage: jest.fn(),
}));
jest.mock('../../src/lib/storage/settings-storage.js', () => ({
  loadSelectedCalendars: jest.fn(),
  saveSelectedCalendars: jest.fn().mockResolvedValue(undefined),
  loadCalendarGroups: jest.fn(),
  loadFilterCollapsedGroups: jest.fn().mockResolvedValue([]),
  saveFilterCollapsedGroups: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../src/lib/demo-data.js', () => ({
  isDemoMode: jest.fn(() => false),
  getDemoCalendarGroups: jest.fn(),
}));

beforeAll(() => {
  global.window = global.window || {};
  global.document = global.document || {};
  global.document.createElement = jest.fn(() => ({
    className: '',
    style: {},
    dataset: {},
    setAttribute: jest.fn(),
    appendChild: jest.fn(),
    addEventListener: jest.fn(),
  }));
  global.document.getElementById = jest.fn(() => null);
});

import { TimelineCalendarFilter } from '../../src/side_panel/components/timeline/timeline-calendar-filter.js';
import {
  saveSelectedCalendars, loadSelectedCalendars, loadCalendarGroups,
  loadFilterCollapsedGroups, saveFilterCollapsedGroups
} from '../../src/lib/storage/settings-storage.js';
import { isDemoMode } from '../../src/lib/demo-data.js';
import { sendMessage } from '../../src/lib/chrome-messaging.js';

const CAL_X = { id: 'cal-x', summary: 'X', primary: false };
const CAL_Y = { id: 'cal-y', summary: 'Y', primary: false };
const CAL_Z = { id: 'cal-z', summary: 'Z', primary: false };

const GROUP_A = { id: 'group-a', name: 'A', calendarIds: ['cal-x', 'cal-y'] };
const GROUP_B = { id: 'group-b', name: 'B', calendarIds: ['cal-y', 'cal-z'] };

function buildFilter({ selectedIds, groups = [GROUP_A, GROUP_B], calendars = [CAL_X, CAL_Y, CAL_Z] }) {
  const onCalendarChange = jest.fn();
  const filter = new TimelineCalendarFilter({ onCalendarChange });
  filter.calendars = calendars;
  filter.selectedIds = [...selectedIds];
  filter.calendarGroups = groups;
  // Stub the renderer so re-render attempts don't touch DOM.
  filter.renderer = { renderCalendarList: jest.fn() };
  return { filter, onCalendarChange };
}

describe('TimelineCalendarFilter._handleGroupToggle', () => {
  beforeEach(() => {
    saveSelectedCalendars.mockClear();
    saveSelectedCalendars.mockResolvedValue(undefined);
  });

  test('checking a group adds all its members', async () => {
    const { filter, onCalendarChange } = buildFilter({ selectedIds: [] });

    await filter._handleGroupToggle(GROUP_A, [], true);

    expect([...filter.selectedIds].sort()).toEqual(['cal-x', 'cal-y']);
    expect(onCalendarChange).toHaveBeenCalledWith({
      addedIds: ['cal-x', 'cal-y'],
      removedIds: [],
    });
  });

  test('unchecking a group removes its members when no other group is fully checked', async () => {
    // Bug repro: Y is in both A and B. After only checking A and unchecking it,
    // Y must be removed (Group B was never activated).
    const { filter, onCalendarChange } = buildFilter({ selectedIds: ['cal-x', 'cal-y'] });

    await filter._handleGroupToggle(GROUP_A, [], false);

    expect(filter.selectedIds).toEqual([]);
    expect(onCalendarChange).toHaveBeenCalledWith({
      addedIds: [],
      removedIds: ['cal-x', 'cal-y'],
    });
  });

  test('unchecking a group keeps cross-group calendars when the sibling group is fully checked', async () => {
    // Both A and B fully checked → Y must remain after unchecking A,
    // because Group B (still checked) requires Y.
    const { filter, onCalendarChange } = buildFilter({ selectedIds: ['cal-x', 'cal-y', 'cal-z'] });

    await filter._handleGroupToggle(GROUP_A, [], false);

    expect([...filter.selectedIds].sort()).toEqual(['cal-y', 'cal-z']);
    expect(onCalendarChange).toHaveBeenCalledWith({
      addedIds: [],
      removedIds: ['cal-x'],
    });
  });

  test('sequentially unchecking both groups leaves nothing selected', async () => {
    const { filter, onCalendarChange } = buildFilter({ selectedIds: ['cal-x', 'cal-y', 'cal-z'] });

    await filter._handleGroupToggle(GROUP_A, [], false);
    await filter._handleGroupToggle(GROUP_B, [], false);

    expect(filter.selectedIds).toEqual([]);
    expect(onCalendarChange).toHaveBeenLastCalledWith({
      addedIds: [],
      removedIds: ['cal-y', 'cal-z'],
    });
  });

  test('primary calendar is never removed by a group toggle', async () => {
    const primary = { id: 'cal-primary', summary: 'Primary', primary: true };
    const groupWithPrimary = { id: 'group-p', name: 'P', calendarIds: ['cal-primary', 'cal-x'] };
    const { filter } = buildFilter({
      selectedIds: ['cal-primary', 'cal-x'],
      groups: [groupWithPrimary],
      calendars: [primary, CAL_X],
    });

    await filter._handleGroupToggle(groupWithPrimary, [], false);

    expect(filter.selectedIds).toEqual(['cal-primary']);
  });

  test('save failure rolls back selectedIds', async () => {
    saveSelectedCalendars.mockRejectedValueOnce(new Error('boom'));
    const { filter, onCalendarChange } = buildFilter({ selectedIds: ['cal-x', 'cal-y'] });

    await filter._handleGroupToggle(GROUP_A, [], false);

    expect(filter.selectedIds).toEqual(['cal-x', 'cal-y']);
    expect(onCalendarChange).not.toHaveBeenCalled();
  });
});

describe('TimelineCalendarFilter — concurrent toggle serialization', () => {
  beforeEach(() => {
    saveSelectedCalendars.mockClear();
    saveSelectedCalendars.mockResolvedValue(undefined);
  });

  test('rapid concurrent single toggles end in a consistent state', async () => {
    const { filter } = buildFilter({ selectedIds: [], groups: [] });
    filter.renderer = { renderCalendarList: jest.fn(), updateGroupCheckboxStates: jest.fn() };

    // Fire both toggles before either save resolves.
    const p1 = filter._handleToggle('cal-x', true);
    const p2 = filter._handleToggle('cal-y', true);
    await Promise.all([p1, p2]);

    expect([...filter.selectedIds].sort()).toEqual(['cal-x', 'cal-y']);
    // The final persisted snapshot must contain both calendars — i.e. the
    // second save did not race ahead of (or get clobbered by) the first.
    const lastSaved = saveSelectedCalendars.mock.calls.at(-1)[0];
    expect([...lastSaved].sort()).toEqual(['cal-x', 'cal-y']);
  });

  test('a failed earlier save does not clobber a later toggle', async () => {
    saveSelectedCalendars
      .mockRejectedValueOnce(new Error('boom'))   // first queued op fails
      .mockResolvedValue(undefined);              // later ops succeed
    const { filter } = buildFilter({ selectedIds: [], groups: [] });
    filter.renderer = { renderCalendarList: jest.fn(), updateGroupCheckboxStates: jest.fn() };

    const p1 = filter._handleToggle('cal-x', true);
    const p2 = filter._handleToggle('cal-y', true);
    await Promise.all([p1, p2]);

    // First op rolled back (cal-x dropped); second op still applied (cal-y kept).
    expect(filter.selectedIds).toEqual(['cal-y']);
  });

  test('concurrent group toggles serialize without losing members', async () => {
    const { filter } = buildFilter({ selectedIds: [] });

    const p1 = filter._handleGroupToggle(GROUP_A, [], true);
    const p2 = filter._handleGroupToggle(GROUP_B, [], true);
    await Promise.all([p1, p2]);

    expect([...filter.selectedIds].sort()).toEqual(['cal-x', 'cal-y', 'cal-z']);
    const lastSaved = saveSelectedCalendars.mock.calls.at(-1)[0];
    expect([...lastSaved].sort()).toEqual(['cal-x', 'cal-y', 'cal-z']);
  });

  test('a toggle queued before destroy never persists a post-destroy state', async () => {
    // destroy() clears selectedIds; a queued task that still ran would
    // overwrite the stored selection with [].
    const { filter } = buildFilter({ selectedIds: ['cal-x'], groups: [] });
    filter.renderer = { renderCalendarList: jest.fn(), updateGroupCheckboxStates: jest.fn() };

    const p = filter._handleToggle('cal-y', true);
    filter.destroy();
    await p;

    expect(saveSelectedCalendars).not.toHaveBeenCalled();
  });

  test('_fetchCalendars reloads only after a queued toggle save completes', async () => {
    // A refresh fired during a toggle must not read storage mid-write.
    const order = [];
    saveSelectedCalendars.mockImplementation(() => {
      order.push('save');
      return Promise.resolve();
    });
    loadSelectedCalendars.mockImplementation(() => {
      order.push('load');
      return Promise.resolve(['cal-x']);
    });
    loadCalendarGroups.mockResolvedValue([]);
    sendMessage.mockResolvedValue({ calendars: [CAL_X] });

    const filter = new TimelineCalendarFilter({});
    filter.calendars = [CAL_X];
    filter.selectedIds = [];
    filter.calendarGroups = [];
    filter.isOpen = true;
    filter.dropdown = { innerHTML: '', appendChild: jest.fn() };
    filter.renderer = {
      renderCalendarList: jest.fn(),
      updateGroupCheckboxStates: jest.fn(),
      renderDropdownContent: jest.fn(() => ({})),
      renderStatus: jest.fn(() => ({})),
    };

    const pToggle = filter._handleToggle('cal-x', true);
    const pFetch = filter._fetchCalendars();
    await Promise.all([pToggle, pFetch]);

    expect(order.indexOf('save')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('load')).toBeGreaterThan(order.indexOf('save'));
  });
});

describe('TimelineCalendarFilter status and settings link', () => {
  test('loading shows a busy status, a failed load an idle one so it can be retried', async () => {
    sendMessage.mockResolvedValue({ error: 'boom' });
    const filter = new TimelineCalendarFilter({});
    filter.isOpen = true;
    filter.dropdown = {};
    filter.renderer = { renderStatus: jest.fn(() => ({ refreshBtn: 'refresh' })) };

    await filter._fetchCalendars();

    const calls = filter.renderer.renderStatus.mock.calls;
    expect(calls.map(([, message]) => message)).toEqual(['calendarFilterLoading', 'calendarFilterError']);
    expect(calls[0][2]).toEqual({ busy: true });
    expect(calls[1][2]).toBeUndefined();
    expect(filter.refreshBtn).toBe('refresh');
    expect(filter.calendarList).toBeNull();
  });

  test('the settings link closes the popover, then calls onManageCalendars', () => {
    const order = [];
    const filter = new TimelineCalendarFilter({ onManageCalendars: () => order.push(`manage:${filter.isOpen}`) });
    filter.isOpen = true;
    filter.backdrop = { classList: { add: jest.fn(), remove: jest.fn() } };
    filter.dropdown = { classList: { add: jest.fn(), remove: jest.fn() } };
    filter.button = { setAttribute: jest.fn() };

    filter.renderer._onManageClick();

    expect(order).toEqual(['manage:false']);
  });

  test('without onManageCalendars the popover has no settings link', () => {
    const filter = new TimelineCalendarFilter({});
    expect(filter.renderer._onManageClick).toBeNull();
  });
});

describe('TimelineCalendarFilter group folding', () => {
  beforeEach(() => {
    saveFilterCollapsedGroups.mockClear();
    isDemoMode.mockReturnValue(false);
  });

  test('folding saves the folded groups, dropping ones that no longer exist', () => {
    const { filter } = buildFilter({ selectedIds: [] });
    filter.collapsedGroupIds = new Set(['deleted-group']);

    filter._handleGroupCollapse('group-a', true);
    expect(saveFilterCollapsedGroups).toHaveBeenLastCalledWith(['group-a']);

    filter._handleGroupCollapse('__ungrouped__', true);
    expect(saveFilterCollapsedGroups).toHaveBeenLastCalledWith(['group-a', '__ungrouped__']);

    filter._handleGroupCollapse('group-a', false);
    expect(saveFilterCollapsedGroups).toHaveBeenLastCalledWith(['__ungrouped__']);
    expect(filter.renderer.renderCalendarList).not.toHaveBeenCalled();
  });

  test('demo mode keeps folding in memory only', async () => {
    isDemoMode.mockReturnValue(true);
    const { filter } = buildFilter({ selectedIds: [] });

    filter._handleGroupCollapse('group-a', true);

    expect(saveFilterCollapsedGroups).not.toHaveBeenCalled();
    expect(await filter._loadCollapsedGroups()).toEqual(['group-a']);
  });

  test('opening the popover loads the folded groups for the renderer', async () => {
    loadSelectedCalendars.mockResolvedValue([]);
    loadCalendarGroups.mockResolvedValue([GROUP_A]);
    loadFilterCollapsedGroups.mockResolvedValue(['group-a']);
    sendMessage.mockResolvedValue({ calendars: [CAL_X] });

    const filter = new TimelineCalendarFilter({});
    filter.isOpen = true;
    filter.dropdown = { innerHTML: '', appendChild: jest.fn() };
    const realRenderer = filter.renderer;
    let foldedWhenRendered = null;
    filter.renderer = {
      renderDropdownContent: jest.fn(() => {
        foldedWhenRendered = realRenderer._isGroupCollapsed('group-a');
        return {};
      }),
      renderStatus: jest.fn(() => ({})),
    };

    await filter._fetchCalendars();

    expect(foldedWhenRendered).toBe(true);
  });

  test('a failed read opens every group', async () => {
    loadFilterCollapsedGroups.mockRejectedValueOnce(new Error('boom'));
    const { filter } = buildFilter({ selectedIds: [] });
    expect(await filter._loadCollapsedGroups()).toEqual([]);
  });
});

describe('TimelineCalendarFilter group views', () => {
  const PRIMARY = { id: 'me', summary: 'Me', primary: true };

  beforeEach(() => {
    saveSelectedCalendars.mockClear();
    sendMessage.mockClear();
    loadCalendarGroups.mockClear();
    saveSelectedCalendars.mockResolvedValue(undefined);
  });

  test('a group chip shows only that group and the main calendar', async () => {
    const { filter, onCalendarChange } = buildFilter({
      selectedIds: ['me', 'cal-z'],
      calendars: [PRIMARY, CAL_X, CAL_Y, CAL_Z],
    });

    await filter._applyView('group-a');

    expect(filter.selectedIds).toEqual(['me', 'cal-x', 'cal-y']);
    expect(saveSelectedCalendars).toHaveBeenCalledWith(['me', 'cal-x', 'cal-y']);
    expect(onCalendarChange).toHaveBeenCalledWith({ addedIds: ['cal-x', 'cal-y'], removedIds: ['cal-z'] });
  });

  test('"All" shows every calendar', async () => {
    const { filter } = buildFilter({ selectedIds: ['me'], calendars: [PRIMARY, CAL_X, CAL_Y, CAL_Z] });

    await filter._applyView('__all__');

    expect(filter.selectedIds).toEqual(['me', 'cal-x', 'cal-y', 'cal-z']);
  });

  test('an unknown group changes nothing', async () => {
    const { filter, onCalendarChange } = buildFilter({ selectedIds: ['cal-x'] });

    await filter._applyView('group-gone');

    expect(filter.selectedIds).toEqual(['cal-x']);
    expect(saveSelectedCalendars).not.toHaveBeenCalled();
    expect(onCalendarChange).not.toHaveBeenCalled();
  });

  test('a failed save puts the selection back', async () => {
    saveSelectedCalendars.mockRejectedValueOnce(new Error('quota'));
    const { filter, onCalendarChange } = buildFilter({ selectedIds: ['cal-z'] });

    await filter._applyView('group-a');

    expect(filter.selectedIds).toEqual(['cal-z']);
    expect(onCalendarChange).not.toHaveBeenCalled();
  });

  test('the row under the header stays hidden without groups', async () => {
    loadCalendarGroups.mockResolvedValueOnce([]);
    const { filter } = buildFilter({ selectedIds: [], groups: [] });
    filter.isAuthenticated = true;
    filter._authReady = Promise.resolve();
    filter.viewBar = { hidden: true, innerHTML: '', appendChild: jest.fn() };

    await filter._loadViewBar();

    expect(filter.viewBar.hidden).toBe(true);
    expect(filter.viewBar.appendChild).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'getCalendarList' }));
  });

  test('the row under the header stays hidden when Google is not connected', async () => {
    const { filter } = buildFilter({ selectedIds: [] });
    filter.isAuthenticated = false;
    filter._authReady = Promise.resolve();
    filter.viewBar = { hidden: true, innerHTML: '', appendChild: jest.fn() };

    await filter._loadViewBar();

    expect(filter.viewBar.hidden).toBe(true);
    expect(loadCalendarGroups).not.toHaveBeenCalled();
  });
});
