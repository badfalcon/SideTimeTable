/**
 * Tests for NextEventBadgeService (the toolbar icon's countdown)
 */

jest.mock('../../src/lib/storage/event-storage.js', () => ({
    getRecurringEventsForDate: jest.fn().mockResolvedValue([])
}));

jest.mock('../../src/services/google-calendar-client.js', () => ({
    AuthenticationError: class AuthenticationError extends Error {}
}));

const { getRecurringEventsForDate } = require('../../src/lib/storage/event-storage.js');
const { AuthenticationError } = require('../../src/services/google-calendar-client.js');

let NextEventBadgeService;

beforeAll(async () => {
    ({ NextEventBadgeService } = await import('../../src/services/next-event-badge-service.js'));
});

const MESSAGES = {
    ja: {
        appName: { message: 'SideTimeTable' },
        nextEventBadgeMinutes: { message: '$1分' },
        nextEventBadgeNow: { message: '今' },
        nextEventTooltip: { message: '次の予定：$1（あと$2分）' },
        nextEventTooltipNow: { message: '開始しました：$1' },
        noTitle: { message: 'タイトルなし' }
    }
};

const NOW = new Date(2026, 11, 8, 9, 45, 30);
const iso = (h, m) => new Date(2026, 11, 8, h, m).toISOString();

describe('NextEventBadgeService', () => {
    let service;
    let client;

    beforeEach(() => {
        resetChromeStorage();
        jest.clearAllMocks();
        jest.useFakeTimers().setSystemTime(NOW);
        chrome.action = {
            setBadgeText: jest.fn().mockResolvedValue(),
            setBadgeBackgroundColor: jest.fn().mockResolvedValue(),
            setBadgeTextColor: jest.fn().mockResolvedValue(),
            setTitle: jest.fn().mockResolvedValue()
        };
        global.fetch = jest.fn((url) => Promise.resolve({
            json: () => Promise.resolve(url.includes('/ja/') ? MESSAGES.ja : {})
        }));
        client = { getPrimaryCalendarEvents: jest.fn().mockResolvedValue([]) };
        service = new NextEventBadgeService(client);
    });

    afterEach(() => {
        jest.useRealTimers();
        delete global.fetch;
    });

    test('counts down to the next Google event in the extension language', async () => {
        await chrome.storage.sync.set({ googleIntegrated: true, language: 'ja' });
        await service.cacheGoogleEvents([
            { summary: '定例', start: { dateTime: iso(10, 0) }, end: { dateTime: iso(11, 0) } }
        ]);

        expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '15分' });
        expect(chrome.action.setTitle).toHaveBeenLastCalledWith({ title: '次の予定：定例（あと15分）' });
        // Next change: when 15 drops to 14
        expect(chrome.alarms.create).toHaveBeenLastCalledWith('next_event_badge', {
            when: new Date(2026, 11, 8, 9, 46).getTime()
        });
    });

    test('local events count too, and an untitled one is named as such', async () => {
        await chrome.storage.sync.set({ language: 'ja' });
        await chrome.storage.local.set({ 'localEvents_2026-12-08': [{ startTime: '09:50', endTime: '10:00' }] });

        await service.update();

        expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '5分' });
        expect(chrome.action.setBadgeBackgroundColor).toHaveBeenLastCalledWith({ color: '#d93025' });
        expect(chrome.action.setTitle).toHaveBeenLastCalledWith({ title: '次の予定：タイトルなし（あと5分）' });
        expect(getRecurringEventsForDate).toHaveBeenCalled();
    });

    test('Google events from another day, or after disconnecting, are ignored', async () => {
        await chrome.storage.sync.set({ googleIntegrated: true });
        await chrome.storage.local.set({ nextEventBadgeGoogleCache: {
            date: '2026-12-07',
            entries: [{ start: new Date(2026, 11, 8, 10).getTime(), end: new Date(2026, 11, 8, 11).getTime(), title: 'x' }]
        } });
        await service.update();
        expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '' });

        await service.cacheGoogleEvents([{ summary: 'x', start: { dateTime: iso(10, 0) }, end: { dateTime: iso(11, 0) } }]);
        expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '15m' });
        await chrome.storage.sync.set({ googleIntegrated: false });
        await service.update();
        expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '' });
    });

    test('a panel load refreshes from the primary calendar, at most once a minute, and only for today', async () => {
        await chrome.storage.sync.set({ googleIntegrated: true });
        client.getPrimaryCalendarEvents.mockResolvedValue([
            { summary: 'Mine', start: { dateTime: iso(10, 0) }, end: { dateTime: iso(10, 30) } }
        ]);

        await service.refreshAfterPanelLoad(new Date(2026, 11, 9));
        expect(client.getPrimaryCalendarEvents).not.toHaveBeenCalled();

        await service.refreshAfterPanelLoad(null);
        expect(client.getPrimaryCalendarEvents).toHaveBeenCalledTimes(1);
        expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '15m' });

        jest.advanceTimersByTime(30 * 1000);
        await service.refreshAfterPanelLoad(new Date(2026, 11, 8));
        expect(client.getPrimaryCalendarEvents).toHaveBeenCalledTimes(1);

        jest.advanceTimersByTime(31 * 1000);
        await service.refreshAfterPanelLoad(new Date(2026, 11, 8));
        expect(client.getPrimaryCalendarEvents).toHaveBeenCalledTimes(2);
    });

    test('nothing within the hour: no badge, wake when the next event comes into the window', async () => {
        await chrome.storage.local.set({ 'localEvents_2026-12-08': [{ title: 'Later', startTime: '14:00', endTime: '15:00' }] });
        await service.update();
        expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '' });
        expect(chrome.alarms.create).toHaveBeenLastCalledWith('next_event_badge', {
            when: new Date(2026, 11, 8, 13, 0).getTime()
        });
    });

    test('nothing more today: wake just after midnight', async () => {
        await service.update();
        expect(chrome.alarms.create).toHaveBeenLastCalledWith('next_event_badge', {
            when: new Date(2026, 11, 9, 0, 0, 5).getTime()
        });
    });

    test('turned off: badge cleared and the alarm removed', async () => {
        await chrome.storage.sync.set({ showNextEventBadge: false });
        await chrome.storage.local.set({ 'localEvents_2026-12-08': [{ title: 'a', startTime: '09:50', endTime: '10:00' }] });
        await service.update();
        expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '' });
        expect(chrome.alarms.clear).toHaveBeenCalledWith('next_event_badge');
        expect(chrome.alarms.create).not.toHaveBeenCalled();
    });

    test('refreshGoogleEvents fetches only when connected', async () => {
        await service.refreshGoogleEvents();
        expect(client.getPrimaryCalendarEvents).not.toHaveBeenCalled();

        await chrome.storage.sync.set({ googleIntegrated: true });
        client.getPrimaryCalendarEvents.mockResolvedValue([
            { summary: 'Sync', start: { dateTime: iso(10, 0) }, end: { dateTime: iso(10, 30) } }
        ]);
        await service.refreshGoogleEvents();
        expect(client.getPrimaryCalendarEvents).toHaveBeenCalled();
        expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '15m' });
    });

    test('an expired sign-in still updates the badge from what is known', async () => {
        await chrome.storage.sync.set({ googleIntegrated: true });
        client.getPrimaryCalendarEvents.mockRejectedValue(new AuthenticationError('expired'));
        await service.refreshGoogleEvents();
        expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: '' });
    });
});
