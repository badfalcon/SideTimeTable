/**
 * Tests for AlarmManager
 *
 * Based on SPEC.md — alarm-manager section.
 */
import { AlarmManager } from '../../src/lib/alarm-manager.js';

describe('AlarmManager', () => {
    beforeEach(() => {
        resetChromeStorage();
        jest.clearAllMocks();

        chrome.alarms.clear.mockImplementation((name, callback) => {
            if (callback) { callback(true); return; }
            return Promise.resolve(true);
        });
        chrome.alarms.create.mockImplementation(() => Promise.resolve());
        chrome.alarms.getAll.mockImplementation((callback) => {
            if (callback) { callback([]); return; }
            return Promise.resolve([]);
        });
        chrome.notifications.create.mockImplementation(() => Promise.resolve());
    });

    // ---------------------------------------------------------------
    // SPEC: Reminder Timing
    // Calculation: eventStartTime - (reminderMinutes * 60 * 1000)
    // ---------------------------------------------------------------
    describe('SPEC: reminder timing', () => {
        test('10:00 event with 5min reminder → fires at 09:55', () => {
            const result = AlarmManager.calculateReminderTime('10:00', '2025-03-15', 5);
            expect(result).toBe(new Date(2025, 2, 15, 9, 55, 0).getTime());
        });

        test('12:00 event with 30min reminder → fires at 11:30', () => {
            const result = AlarmManager.calculateReminderTime('12:00', '2025-06-01', 30);
            expect(result).toBe(new Date(2025, 5, 1, 11, 30, 0).getTime());
        });

        test('00:00 event with 10min reminder → fires at 23:50 previous day', () => {
            const result = AlarmManager.calculateReminderTime('00:00', '2025-03-15', 10);
            expect(result).toBe(new Date(2025, 2, 14, 23, 50, 0).getTime());
        });

        test('Google event: ISO datetime - reminderMinutes', () => {
            const iso = '2025-06-01T14:00:00Z';
            const eventMs = new Date(iso).getTime();
            expect(AlarmManager.calculateGoogleEventReminderTime(iso, 5))
                .toBe(eventMs - 5 * 60_000);
        });
    });

    // ---------------------------------------------------------------
    // SPEC: When Reminders Are NOT Set
    // - reminder is false/missing
    // - startTime is missing
    // - reminder time is in the past
    // - Google all-day events
    // ---------------------------------------------------------------
    describe('SPEC: reminders are NOT set when', () => {
        test('event.reminder is false', async () => {
            await AlarmManager.setReminder(
                { id: '1', startTime: '10:00', reminder: false }, '2030-01-01', 5
            );
            expect(chrome.alarms.create).not.toHaveBeenCalled();
        });

        test('event.startTime is missing', async () => {
            await AlarmManager.setReminder(
                { id: '1', reminder: true }, '2030-01-01', 5
            );
            expect(chrome.alarms.create).not.toHaveBeenCalled();
        });

        test('calculated reminder time is in the past', async () => {
            await AlarmManager.setReminder(
                { id: '1', startTime: '10:00', reminder: true }, '2020-01-01', 5
            );
            expect(chrome.alarms.create).not.toHaveBeenCalled();
        });

        test('Google all-day event (start.date without start.dateTime)', async () => {
            await AlarmManager.setGoogleEventReminder(
                { id: 'g1', start: { date: '2030-03-15' } }, '2030-03-15', 5
            );
            expect(chrome.alarms.create).not.toHaveBeenCalled();
        });

        test('Google event without start property', async () => {
            await AlarmManager.setGoogleEventReminder({ id: 'g1' }, '2030-03-15', 5);
            expect(chrome.alarms.create).not.toHaveBeenCalled();
        });

        test.each(['outOfOffice', 'focusTime', 'workingLocation'])(
            'non-meeting eventType "%s" is skipped even when timed',
            async (eventType) => {
                const tomorrow = new Date();
                tomorrow.setDate(tomorrow.getDate() + 1);
                await AlarmManager.setGoogleEventReminder(
                    { id: 'g1', summary: 'OOO', eventType, start: { dateTime: tomorrow.toISOString() } },
                    '2030-03-15', 5
                );
                expect(chrome.alarms.create).not.toHaveBeenCalled();
            }
        );
    });

    // ---------------------------------------------------------------
    // SPEC: Reminders ARE set for future events
    // ---------------------------------------------------------------
    describe('SPEC: reminders ARE set for future events', () => {
        function tomorrowDateStr() {
            const d = new Date();
            d.setDate(d.getDate() + 1);
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        }

        test('future local event → alarm created', async () => {
            await AlarmManager.setReminder(
                { id: 'f1', startTime: '12:00', reminder: true },
                tomorrowDateStr(), 5
            );
            expect(chrome.alarms.create).toHaveBeenCalledTimes(1);
        });

        test('future Google event → alarm created', async () => {
            const tomorrow = new Date();
            tomorrow.setDate(tomorrow.getDate() + 1);
            await AlarmManager.setGoogleEventReminder(
                { id: 'g1', summary: 'Test', start: { dateTime: tomorrow.toISOString() } },
                tomorrowDateStr(), 5
            );
            expect(chrome.alarms.create).toHaveBeenCalledTimes(1);
        });
    });

    // ---------------------------------------------------------------
    // SPEC: Settings Integration
    // - When reminderMinutes not passed, reads from storage
    // - When not in storage either, defaults to 5
    // ---------------------------------------------------------------
    describe('SPEC: settings integration for reminderMinutes', () => {
        function nextYearDateStr() {
            return `${new Date().getFullYear() + 1}-06-15`;
        }

        test('reads reminderMinutes=15 from storage → alarm at 11:45', async () => {
            chrome.storage.sync.set({ reminderMinutes: 15 }, () => {});

            await AlarmManager.setReminder(
                { id: 't1', startTime: '12:00', reminder: true },
                nextYearDateStr()
            );

            const alarmOpts = chrome.alarms.create.mock.calls[0][1];
            const year = new Date().getFullYear() + 1;
            expect(alarmOpts.when).toBe(new Date(year, 5, 15, 11, 45, 0).getTime());
        });

        // Q4: reminderMinutes range validation (0-60)
        test('reminderMinutes=-5 → falls back to default 5', async () => {
            await AlarmManager.setReminder(
                { id: 't1', startTime: '12:00', reminder: true },
                nextYearDateStr(), -5
            );
            const alarmOpts = chrome.alarms.create.mock.calls[0][1];
            const year = new Date().getFullYear() + 1;
            // Default 5 → fires at 11:55
            expect(alarmOpts.when).toBe(new Date(year, 5, 15, 11, 55, 0).getTime());
        });

        test('reminderMinutes=61 → falls back to default 5', async () => {
            await AlarmManager.setReminder(
                { id: 't1', startTime: '12:00', reminder: true },
                nextYearDateStr(), 61
            );
            const alarmOpts = chrome.alarms.create.mock.calls[0][1];
            const year = new Date().getFullYear() + 1;
            expect(alarmOpts.when).toBe(new Date(year, 5, 15, 11, 55, 0).getTime());
        });

        test('reminderMinutes=0 → fires at event start time', async () => {
            await AlarmManager.setReminder(
                { id: 't1', startTime: '12:00', reminder: true },
                nextYearDateStr(), 0
            );
            const alarmOpts = chrome.alarms.create.mock.calls[0][1];
            const year = new Date().getFullYear() + 1;
            expect(alarmOpts.when).toBe(new Date(year, 5, 15, 12, 0, 0).getTime());
        });

        test('reminderMinutes=60 → fires 1 hour before', async () => {
            await AlarmManager.setReminder(
                { id: 't1', startTime: '12:00', reminder: true },
                nextYearDateStr(), 60
            );
            const alarmOpts = chrome.alarms.create.mock.calls[0][1];
            const year = new Date().getFullYear() + 1;
            expect(alarmOpts.when).toBe(new Date(year, 5, 15, 11, 0, 0).getTime());
        });

        test('no storage value → defaults to 5 → alarm at 11:55', async () => {
            await AlarmManager.setReminder(
                { id: 't1', startTime: '12:00', reminder: true },
                nextYearDateStr()
            );

            const alarmOpts = chrome.alarms.create.mock.calls[0][1];
            const year = new Date().getFullYear() + 1;
            expect(alarmOpts.when).toBe(new Date(year, 5, 15, 11, 55, 0).getTime());
        });
    });

    // ---------------------------------------------------------------
    // SPEC: Notification Content
    // - conferenceType 'meet' → "Join Meet" button
    // - conferenceType 'video' → "Join video conference" button
    // - no conference link → "Open SideTimeTable" button
    // - legacy data with hangoutLink → treated as 'meet'
    // - requireInteraction: true
    // - icon fallback on failure
    // - no notification for missing event data
    // ---------------------------------------------------------------
    describe('SPEC: notification content', () => {
        test('event with conferenceType=meet → first button is Join Meet', async () => {
            const data = {
                id: 'g1', title: 'Sync', startTime: '14:00',
                conferenceUrl: 'https://meet.google.com/abc',
                conferenceType: 'meet'
            };
            chrome.storage.local.set({
                'googleEventData_google_event_reminder_2025-03-15_g1': data
            }, () => {});

            await AlarmManager.showReminderNotification('google_event_reminder_2025-03-15_g1');

            const opts = chrome.notifications.create.mock.calls[0][1];
            expect(opts.buttons[0].title).toMatch(/joinMeet|Join.*Meet/i);
            expect(opts.requireInteraction).toBe(true);
        });

        test('event with conferenceType=video → first button is Join video conference', async () => {
            const data = {
                id: 'g2', title: 'Zoom call', startTime: '15:00',
                conferenceUrl: 'https://us02web.zoom.us/j/12345',
                conferenceType: 'video'
            };
            chrome.storage.local.set({
                'googleEventData_google_event_reminder_2025-03-15_g2': data
            }, () => {});

            await AlarmManager.showReminderNotification('google_event_reminder_2025-03-15_g2');

            const opts = chrome.notifications.create.mock.calls[0][1];
            expect(opts.buttons[0].title).toMatch(/joinVideoConference|Join.*video/i);
        });

        test('legacy data with hangoutLink only → treated as meet', async () => {
            const data = {
                id: 'g3', title: 'Old reminder', startTime: '16:00',
                hangoutLink: 'https://meet.google.com/legacy'
            };
            chrome.storage.local.set({
                'googleEventData_google_event_reminder_2025-03-15_g3': data
            }, () => {});

            await AlarmManager.showReminderNotification('google_event_reminder_2025-03-15_g3');

            const opts = chrome.notifications.create.mock.calls[0][1];
            expect(opts.buttons[0].title).toMatch(/joinMeet|Join.*Meet/i);
        });

        test('event without conference link → first button is Open SideTimeTable', async () => {
            const event = { id: 'e1', title: 'Meeting', startTime: '11:00' };
            chrome.storage.local.set({ 'localEvents_2025-03-15': [event] }, () => {});

            await AlarmManager.showReminderNotification('event_reminder_2025-03-15_e1');

            const opts = chrome.notifications.create.mock.calls[0][1];
            expect(opts.buttons[0].title).toMatch(/openSideTimeTable|Open.*SideTimeTable/i);
        });

        // The minutes shown in the message are passed to i18n getMessage as the
        // 2nd placeholder. The test i18n mock echoes the key, so we assert on the
        // arguments handed to getMessage instead of the rendered string.
        function startsInMinutesArg() {
            const call = chrome.i18n.getMessage.mock.calls.find(c => c[0] === 'startsInMinutes');
            return call ? call[1][1] : null;
        }

        test('late-delivered alarm shows real remaining minutes, not configured value', async () => {
            // Configured for 5 min before, but the alarm is delivered late so the
            // event actually starts in ~2 minutes. The notification must reflect 2.
            const startMs = Date.now() + 2 * 60_000;
            const data = {
                id: 'g-late', title: 'Delayed', startTime: '14:00',
                reminderMinutes: 5,
                startTimestamp: startMs
            };
            chrome.storage.local.set({
                'googleEventData_google_event_reminder_2099-01-01_g-late': data
            }, () => {});

            await AlarmManager.showReminderNotification('google_event_reminder_2099-01-01_g-late');

            expect(startsInMinutesArg()).toBe('2');
        });

        test('local event remaining minutes derived from alarm date + startTime', async () => {
            // No reminderMinutes stored on local events; remaining time is
            // reconstructed from the alarm-name date and the event startTime.
            const future = new Date(Date.now() + 10 * 60_000);
            const ds = `${future.getFullYear()}-${String(future.getMonth() + 1).padStart(2, '0')}-${String(future.getDate()).padStart(2, '0')}`;
            const startTime = `${String(future.getHours()).padStart(2, '0')}:${String(future.getMinutes()).padStart(2, '0')}`;
            const event = { id: 'loc1', title: 'Local', startTime };
            chrome.storage.local.set({ [`localEvents_${ds}`]: [event] }, () => {});

            await AlarmManager.showReminderNotification(`event_reminder_${ds}_loc1`);

            // ~10 minutes remaining (allow rounding to 9 or 10)
            expect(['9', '10']).toContain(startsInMinutesArg());
        });

        test('event already starting → uses "starting now" message, not "0 minutes"', async () => {
            // Alarm delivered late: the event start is already in the past.
            const data = {
                id: 'g-now', title: 'Now', startTime: '14:00',
                reminderMinutes: 5,
                startTimestamp: Date.now() - 30_000
            };
            chrome.storage.local.set({
                'googleEventData_google_event_reminder_2099-01-01_g-now': data
            }, () => {});

            await AlarmManager.showReminderNotification('google_event_reminder_2099-01-01_g-now');

            const startsInCall = chrome.i18n.getMessage.mock.calls.find(c => c[0] === 'startsInMinutes');
            const startingNowCall = chrome.i18n.getMessage.mock.calls.find(c => c[0] === 'eventStartingNow');
            expect(startsInCall).toBeUndefined();
            expect(startingNowCall).toBeDefined();
            expect(chrome.notifications.create).toHaveBeenCalledTimes(1);
        });

        test('1 minute remaining → uses singular message, not plural', async () => {
            const data = {
                id: 'g-one', title: 'One', startTime: '14:00',
                reminderMinutes: 5,
                startTimestamp: Date.now() + 60_000
            };
            chrome.storage.local.set({
                'googleEventData_google_event_reminder_2099-01-01_g-one': data
            }, () => {});

            await AlarmManager.showReminderNotification('google_event_reminder_2099-01-01_g-one');

            const singularCall = chrome.i18n.getMessage.mock.calls.find(c => c[0] === 'startsInOneMinute');
            const pluralCall = chrome.i18n.getMessage.mock.calls.find(c => c[0] === 'startsInMinutes');
            expect(singularCall).toBeDefined();
            expect(pluralCall).toBeUndefined();
        });

        test('no notification when event data is missing', async () => {
            await AlarmManager.showReminderNotification('event_reminder_2025-03-15_ghost');
            expect(chrome.notifications.create).not.toHaveBeenCalled();
        });

        test('no notification for malformed alarm name', async () => {
            await AlarmManager.showReminderNotification('event_reminder_bad');
            expect(chrome.notifications.create).not.toHaveBeenCalled();
        });

        test('icon failure → retries without icon', async () => {
            const event = { id: 'e2', title: 'Test', startTime: '12:00' };
            chrome.storage.local.set({ 'localEvents_2025-03-15': [event] }, () => {});
            chrome.notifications.create
                .mockRejectedValueOnce(new Error('icon not found'))
                .mockResolvedValueOnce();

            await AlarmManager.showReminderNotification('event_reminder_2025-03-15_e2');

            expect(chrome.notifications.create).toHaveBeenCalledTimes(2);
            // Second call should not have iconUrl
            const secondOpts = chrome.notifications.create.mock.calls[1][1];
            expect(secondOpts.iconUrl).toBeUndefined();
        });
    });

    // ---------------------------------------------------------------
    // SPEC: setGoogleEventReminder stores conference URL/type for notifications
    // - description-only Zoom URL → conferenceType 'video'
    // - hangoutLink only → conferenceType 'meet'
    // - both Zoom in description AND hangoutLink → Zoom wins (video)
    // - no conference link → both fields null
    // ---------------------------------------------------------------
    describe('SPEC: setGoogleEventReminder conference URL extraction', () => {
        const FUTURE_ISO = '2099-06-15T14:00:00Z';
        const DATE_STR = '2099-06-15';

        async function readSavedPayload(eventId) {
            const key = `googleEventData_google_event_reminder_${DATE_STR}_${eventId}`;
            const stored = await chrome.storage.local.get(key);
            return stored[key];
        }

        test('description with Zoom URL → conferenceType=video, conferenceUrl=zoom', async () => {
            await AlarmManager.setGoogleEventReminder({
                id: 'g-zoom',
                summary: 'Zoom call',
                start: { dateTime: FUTURE_ISO },
                description: 'Join here: https://us02web.zoom.us/j/9999?pwd=abc'
            }, DATE_STR, 5);

            const payload = await readSavedPayload('g-zoom');
            expect(payload.conferenceType).toBe('video');
            expect(payload.conferenceUrl).toBe('https://us02web.zoom.us/j/9999?pwd=abc');
        });

        test('hangoutLink only → conferenceType=meet, conferenceUrl=meet', async () => {
            await AlarmManager.setGoogleEventReminder({
                id: 'g-meet',
                summary: 'Meet only',
                start: { dateTime: FUTURE_ISO },
                hangoutLink: 'https://meet.google.com/abc-defg-hij'
            }, DATE_STR, 5);

            const payload = await readSavedPayload('g-meet');
            expect(payload.conferenceType).toBe('meet');
            expect(payload.conferenceUrl).toBe('https://meet.google.com/abc-defg-hij');
        });

        test('both Zoom in description and hangoutLink → Zoom wins', async () => {
            await AlarmManager.setGoogleEventReminder({
                id: 'g-both',
                summary: 'Both links',
                start: { dateTime: FUTURE_ISO },
                hangoutLink: 'https://meet.google.com/auto-attached',
                description: 'Real meeting at https://us02web.zoom.us/j/123'
            }, DATE_STR, 5);

            const payload = await readSavedPayload('g-both');
            expect(payload.conferenceType).toBe('video');
            expect(payload.conferenceUrl).toBe('https://us02web.zoom.us/j/123');
        });

        test('stores absolute startTimestamp for accurate remaining-time display', async () => {
            await AlarmManager.setGoogleEventReminder({
                id: 'g-ts',
                summary: 'Timestamped',
                start: { dateTime: FUTURE_ISO }
            }, DATE_STR, 5);

            const payload = await readSavedPayload('g-ts');
            expect(payload.startTimestamp).toBe(new Date(FUTURE_ISO).getTime());
        });

        test('no conference link → conferenceUrl and conferenceType are null', async () => {
            await AlarmManager.setGoogleEventReminder({
                id: 'g-bare',
                summary: 'No link',
                start: { dateTime: FUTURE_ISO }
            }, DATE_STR, 5);

            const payload = await readSavedPayload('g-bare');
            expect(payload.conferenceType).toBeNull();
            expect(payload.conferenceUrl).toBeNull();
        });
    });

    // ---------------------------------------------------------------
    // SPEC: Event Data Retrieval
    // 1. localEvents_YYYY-MM-DD in local storage
    // 2. recurringEvents in sync storage
    // 3. null if not found
    // ---------------------------------------------------------------
    describe('SPEC: event data retrieval fallback chain', () => {
        test('finds event in date-specific local storage', async () => {
            chrome.storage.local.set({
                'localEvents_2025-03-15': [{ id: 'e1', title: 'Local' }]
            }, () => {});

            const result = await AlarmManager.getEventData('e1', '2025-03-15');
            expect(result.title).toBe('Local');
        });

        test('falls back to recurring events in sync storage', async () => {
            chrome.storage.sync.set({
                recurringEvents: [{ id: 'r1', title: 'Standup' }]
            }, () => {});

            const result = await AlarmManager.getEventData('r1', '2025-03-15');
            expect(result.title).toBe('Standup');
        });

        test('returns null when not in either storage', async () => {
            expect(await AlarmManager.getEventData('ghost', '2025-03-15')).toBeNull();
        });

        test('Google event data retrieved from local storage', async () => {
            chrome.storage.local.set({
                'googleEventData_google_event_reminder_2025-03-15_g1': { title: 'GCal' }
            }, () => {});

            const result = await AlarmManager.getGoogleEventData(
                'google_event_reminder_2025-03-15_g1'
            );
            expect(result.title).toBe('GCal');
        });

        test('returns null for non-existent Google event', async () => {
            expect(await AlarmManager.getGoogleEventData('nonexistent')).toBeNull();
        });
    });

    // ---------------------------------------------------------------
    // SPEC: Date Scoping
    // - clearDateReminders only clears alarms for that date
    // - setGoogleEventReminders selectively clears only removed events' alarms
    // ---------------------------------------------------------------
    describe('SPEC: date scoping', () => {
        test('clearDateReminders only affects specified date', async () => {
            chrome.alarms.getAll.mockImplementation((cb) => {
                const list = [
                    { name: 'event_reminder_2025-03-15_a' },
                    { name: 'event_reminder_2025-03-15_b' },
                    { name: 'event_reminder_2025-03-16_c' },
                ];
                if (cb) { cb(list); return; }
                return Promise.resolve(list);
            });

            await AlarmManager.clearDateReminders('2025-03-15');

            // 2 cleared (15th), not 1 (16th)
            expect(chrome.alarms.clear).toHaveBeenCalledTimes(2);
        });

        test('clearDateReminders leaves the Google reminders of that date', async () => {
            // google_event_reminder_<date>_… contains event_reminder_<date>_
            chrome.alarms.getAll.mockImplementation((cb) => {
                const list = [
                    { name: 'event_reminder_2025-03-15_a' },
                    { name: 'google_event_reminder_2025-03-15_g1' },
                ];
                if (cb) { cb(list); return; }
                return Promise.resolve(list);
            });

            await AlarmManager.clearDateReminders('2025-03-15');

            expect(chrome.alarms.clear).toHaveBeenCalledWith('event_reminder_2025-03-15_a');
            expect(chrome.alarms.clear).not.toHaveBeenCalledWith('google_event_reminder_2025-03-15_g1');
        });

        test('setGoogleEventReminders skips all-day events', async () => {
            const spy = jest.spyOn(AlarmManager, 'setGoogleEventReminder').mockResolvedValue();

            await AlarmManager.setGoogleEventReminders([
                { id: 'g1', start: { dateTime: '2030-03-15T10:00:00Z' } },
                { id: 'g2', start: { date: '2030-03-15' } },  // all-day → skipped
                { id: 'g3', start: { dateTime: '2030-03-15T14:00:00Z' } },
            ], '2030-03-15');

            expect(spy).toHaveBeenCalledTimes(2);
            spy.mockRestore();
        });

        test('setGoogleEventReminders clears only alarms for events no longer present', async () => {
            // Selective clear: a still-present event's reminder must NOT be wiped
            // (a due-but-late reminder would otherwise be lost); only removed
            // events and non-Google alarms are left untouched/cleared respectively.
            const spy = jest.spyOn(AlarmManager, 'setGoogleEventReminder').mockResolvedValue();
            chrome.alarms.getAll.mockImplementation((cb) => {
                const list = [
                    { name: 'google_event_reminder_2030-03-15_g1' },    // still present → keep
                    { name: 'google_event_reminder_2030-03-15_gone' },  // removed → clear
                    { name: 'event_reminder_2030-03-15_local' },        // not Google → untouched
                ];
                if (cb) { cb(list); return; }
                return Promise.resolve(list);
            });

            await AlarmManager.setGoogleEventReminders([
                { id: 'g1', start: { dateTime: '2030-03-15T10:00:00Z' } },
            ], '2030-03-15');

            expect(chrome.alarms.clear).toHaveBeenCalledWith('google_event_reminder_2030-03-15_gone');
            expect(chrome.alarms.clear).not.toHaveBeenCalledWith('google_event_reminder_2030-03-15_g1');
            expect(chrome.alarms.clear).not.toHaveBeenCalledWith('event_reminder_2030-03-15_local');
            spy.mockRestore();
        });

        test('setDateReminders only sets alarms for events with reminder=true', async () => {
            const tomorrow = new Date();
            tomorrow.setDate(tomorrow.getDate() + 1);
            const ds = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;

            chrome.storage.local.set({
                [`localEvents_${ds}`]: [
                    { id: 'e1', startTime: '23:00', reminder: true },
                    { id: 'e2', startTime: '23:30', reminder: false },
                ]
            }, () => {});
            chrome.storage.sync.set({ recurringEvents: [] }, () => {});

            await AlarmManager.setDateReminders(ds);

            // Only e1 has reminder=true
            expect(chrome.alarms.create).toHaveBeenCalledTimes(1);
        });
    });

    // ---------------------------------------------------------------
    // SPEC: parseAlarmName
    // Alarm names are `${prefix}${YYYY-MM-DD}_${eventId}`; the event ID may
    // itself contain underscores.
    // ---------------------------------------------------------------
    describe('SPEC: alarm name parsing', () => {
        function nextYearDateStr() {
            return `${new Date().getFullYear() + 1}-06-15`;
        }

        test('local reminder alarm → type/date/eventId', () => {
            expect(AlarmManager.parseAlarmName('event_reminder_2025-03-15_e1')).toEqual({
                type: 'local', dateStr: '2025-03-15', eventId: 'e1'
            });
        });

        test('Google reminder alarm → type google', () => {
            expect(AlarmManager.parseAlarmName('google_event_reminder_2025-03-15_g1')).toEqual({
                type: 'google', dateStr: '2025-03-15', eventId: 'g1'
            });
        });

        test('event ID containing underscores is kept whole', () => {
            expect(AlarmManager.parseAlarmName('event_reminder_2025-03-15_evt_12_34')).toEqual({
                type: 'local', dateStr: '2025-03-15', eventId: 'evt_12_34'
            });
        });

        test('round-trips the name built by setReminder', async () => {
            const dateStr = nextYearDateStr();
            await AlarmManager.setReminder(
                { id: 'local_evt_9', startTime: '12:00', reminder: true }, dateStr
            );

            const alarmName = chrome.alarms.create.mock.calls[0][0];
            expect(AlarmManager.parseAlarmName(alarmName)).toEqual({
                type: 'local', dateStr, eventId: 'local_evt_9'
            });
        });

        test('unrelated alarm name → null', () => {
            expect(AlarmManager.parseAlarmName('daily_reminder_sync')).toBeNull();
        });

        test('missing event ID → null', () => {
            expect(AlarmManager.parseAlarmName('event_reminder_2025-03-15')).toBeNull();
            expect(AlarmManager.parseAlarmName('event_reminder_2025-03-15_')).toBeNull();
        });

        test('malformed date → null', () => {
            expect(AlarmManager.parseAlarmName('event_reminder_15-03-2025_e1')).toBeNull();
        });

        test('non-string input → null', () => {
            expect(AlarmManager.parseAlarmName(undefined)).toBeNull();
            expect(AlarmManager.parseAlarmName(null)).toBeNull();
        });
    });

    // ---------------------------------------------------------------
    // SPEC: formatTimeFromDateTime
    // ---------------------------------------------------------------
    describe('SPEC: time extraction from ISO datetime', () => {
        test('14:30 local → "14:30"', () => {
            const d = new Date(2025, 2, 15, 14, 30, 0);
            expect(AlarmManager.formatTimeFromDateTime(d.toISOString())).toBe('14:30');
        });

        test('09:05 local → "09:05" (zero-padded)', () => {
            const d = new Date(2025, 0, 1, 9, 5, 0);
            expect(AlarmManager.formatTimeFromDateTime(d.toISOString())).toBe('09:05');
        });

        test('00:00 local → "00:00"', () => {
            const d = new Date(2025, 5, 1, 0, 0, 0);
            expect(AlarmManager.formatTimeFromDateTime(d.toISOString())).toBe('00:00');
        });
    });
});
