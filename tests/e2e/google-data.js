/**
 * google-data.js - The Google account the "Google connected" page shows
 * (harness/google-shim.js), on the fixed day Wed, Oct 14, 2026 (Tokyo).
 * Specs take these as they are, or change a copy (googleAccount()).
 */

const day = (hhmm) => `2026-10-14T${hhmm}:00+09:00`;
const ME = 'me@example.com';

/** @returns {{calendars: Object[], events: Object[]}} A fresh copy */
function googleAccount() {
    return {
        calendars: [
            { id: ME, summary: 'My Calendar', primary: true, accessRole: 'owner', backgroundColor: '#3f51b5', foregroundColor: '#ffffff' },
            { id: 'team@example.com', summary: 'Team', accessRole: 'writer', backgroundColor: '#0b8043', foregroundColor: '#ffffff' },
            { id: 'holidays@example.com', summary: 'Holidays', accessRole: 'reader', backgroundColor: '#d50000', foregroundColor: '#ffffff' }
        ],
        events: [
            {
                // Mine: can be edited and deleted
                id: 'design-sync',
                calendarId: ME,
                summary: 'Design sync',
                location: 'Room 4',
                start: { dateTime: day('11:00') },
                end: { dateTime: day('12:00') },
                eventType: 'default',
                status: 'confirmed',
                organizer: { email: ME, self: true },
                attendees: [
                    { email: ME, self: true, organizer: true, responseStatus: 'accepted' },
                    { email: 'kim@example.com', displayName: 'Kim', responseStatus: 'accepted' },
                    { email: 'lee@example.com', displayName: 'Lee', responseStatus: 'needsAction' }
                ]
            },
            {
                // Someone else's meeting I am invited to: answer only
                id: 'vendor-call',
                calendarId: ME,
                summary: 'Vendor call',
                start: { dateTime: day('14:00') },
                end: { dateTime: day('15:00') },
                eventType: 'default',
                status: 'confirmed',
                organizer: { email: 'sam@vendor.example', displayName: 'Sam' },
                attendees: [
                    { email: 'sam@vendor.example', displayName: 'Sam', organizer: true, responseStatus: 'accepted' },
                    { email: ME, self: true, responseStatus: 'needsAction' }
                ]
            },
            {
                // On a calendar I can only read
                id: 'holiday-talk',
                calendarId: 'holidays@example.com',
                summary: 'Holiday briefing',
                start: { dateTime: day('16:00') },
                end: { dateTime: day('16:30') },
                eventType: 'default',
                status: 'confirmed',
                organizer: { email: 'holidays@example.com', self: true }
            }
        ]
    };
}

module.exports = { googleAccount, ME };
