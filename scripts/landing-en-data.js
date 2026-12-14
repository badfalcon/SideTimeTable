/**
 * landing-en-data.js - English dictionary and config for the static landing
 * page generator (scripts/build-landing-en.js) and its staleness test
 * (tests/docs/landing-en.test.js).
 *
 * The Japanese root pages (docs/index.html, docs/privacy.html) are the source
 * of truth for Japanese copy and carry data-i18n* annotations. The generator
 * applies the English strings below to produce docs/en/. There is no runtime
 * language swap: each URL serves one language, and the root pages redirect
 * non-Japanese visitors to /en/.
 *
 * After editing this file OR the Japanese copy in the root pages, regenerate:
 *   npm run build:landing
 */

'use strict';

const SITE = 'https://sidetimetable.com';
const STORAGE_KEY = 'sideTimeTableLang';

// Keys whose values contain trusted static markup (line breaks, spans) and
// must be applied via innerHTML rather than textContent.
const HTML_KEYS = ['hero.title', 'hero.desc'];

const EN = {
    'index.title': 'SideTimeTable - Manage your day in the side panel',
    'index.description': 'SideTimeTable - A Chrome extension that shows Google Calendar and local events as a timeline in Chrome’s side panel',

    'nav.features': 'Features',
    'nav.screenshots': 'Screenshots',
    'nav.install': 'Install',
    'nav.privacy': 'Privacy',
    'nav.cta': 'Add to Chrome',

    'hero.badge': 'Chrome extension · Free',
    'hero.title': 'Your whole day<br>in the side panel,<br>at a glance',
    'hero.desc': 'Shows your Google Calendar events and the ones you add yourself as a timeline beside the tab you are working in. A red line marks the current time.',
    'hero.btnPrimary': 'Add from Chrome Web Store',
    'hero.btnGhost': 'See features',

    'mock.date': 'Wed, Jan 15',
    'mock.h9': '9 AM',
    'mock.h10': '10 AM',
    'mock.h11': '11 AM',
    'mock.h12': '12 PM',
    'mock.h13': '1 PM',
    'mock.h14': '2 PM',
    'mock.h15': '3 PM',
    'mock.h16': '4 PM',
    'mock.now': '1:20 PM',
    'mock.ev1Name': 'Team Meeting',
    'mock.ev1Dur': '9:00–10:00 AM · Room 1',
    'mock.ev2Name': 'Code Review',
    'mock.ev2Dur': '10:30 AM',
    'mock.ev3Name': 'Design notes',
    'mock.ev3Dur': '11:00 AM–12:30 PM',
    'mock.ev4Name': 'Interview',
    'mock.ev4Dur': '11:30 AM · Online',
    'mock.ev5Name': '1:1 Meeting',
    'mock.ev5Dur': '2:00–2:45 PM',
    'mock.ev6Name': 'Weekly Retro',
    'mock.ev6Dur': '4:00–5:00 PM',
    'mock.memo': 'Memo',

    'demo.open': 'Try the demo',
    'demo.launcher': 'Open the demo',
    'demo.panelLabel': 'SideTimeTable demo',
    'demo.tag': 'Demo · nothing is saved',
    'demo.themeLabel': 'Theme',
    'demo.light': 'Light',
    'demo.dark': 'Dark',
    'demo.close': 'Close',
    'demo.closeDemo': 'Close the demo',
    'demo.heroNote': 'That is the real SideTimeTable on the right, with sample events. Think of this page as the tab you are working in: open an event, or step to another day.',
    'demo.try': 'Try it in the panel',
    'demo.noSettings': 'The demo has no settings page. See the settings in the screenshots.',
    'demo.seeShots': 'Screenshots',
    'demo.noLinks': 'The demo events are made up, so links to meetings and calendars do not open.',
    'demo.scenarioLabel': 'Whose day',
    'demo.scenarioDev': 'Dev team',
    'demo.scenarioSales': 'Sales',
    'demo.scenarioManager': 'Manager',

    'features.title': 'What the side panel does',
    'features.sub': 'Check, add and note down today’s plans without leaving the tab you are in',
    'features.calendarTitle': 'Google Calendar',
    'features.calendarDesc': 'Syncs several calendars. Group them and switch between work and personal in one click.',
    'features.timelineTitle': 'Timeline view',
    'features.timelineDesc': 'Lays your events out along a time axis. Overlapping events sit side by side, so the day reads at a glance.',
    'features.nowLineTitle': 'Current time line',
    'features.nowLineDesc': 'A red line always marks the current time, so you can see what is left of your day.',
    'features.localTitle': 'Local events',
    'features.localDesc': 'Add your own events without Google Calendar. They can repeat daily, weekly, monthly or on weekdays.',
    'features.reminderTitle': 'Reminders',
    'features.reminderDesc': 'Get a notification before an event. Clicking it opens the side panel on that event.',
    'features.customTitle': 'Settings',
    'features.customDesc': 'Choose the display, colour scheme and working hours. Includes colour-blind-friendly presets, in English and Japanese.',
    'features.memoTitle': 'Memo',
    'features.memoDesc': 'A memo that folds away at the bottom of the panel. Resize it freely; your notes save automatically.',

    'shots.title': 'The real panel',
    'shots.alt1': 'The side panel timeline and memo',
    'shots.alt2': 'Creating a Google Calendar event with guests',
    'shots.alt3': 'Meeting details with Google Meet and RSVPs',
    'shots.alt4': 'The settings page and the side panel in the dark theme',
    'shots.alt5': 'Google connection and calendar settings',
    'shots.close': 'Close',
    'shots.prev': 'Previous image',
    'shots.next': 'Next image',

    'install.title': 'Get started in a minute',
    'install.sub': 'Three steps to get the side panel up and running',
    'install.step1Title': 'Open the Web Store',
    'install.step1Desc': 'Use the badge below to open the Chrome Web Store page',
    'install.step2Title': 'Click “Add to Chrome”',
    'install.step2Desc': 'Click “Add to Chrome” at the top right of the page',
    'install.step3Title': 'Open the side panel',
    'install.step3Desc': 'Click the toolbar icon and start right away',
    'install.badgeAlt': 'Available in the Chrome Web Store',

    'footer.features': 'Features',
    'footer.screenshots': 'Screenshots',
    'footer.install': 'Install',
    'footer.privacy': 'Privacy Policy',
    'footer.trademark': 'Google Calendar, Google Meet and Chrome are trademarks of Google LLC.',

    'privacy.title': 'Privacy Policy - SideTimeTable',
    'privacy.description': 'SideTimeTable Privacy Policy',
    'privacy.heroTitle': 'Privacy Policy',
    'privacy.heroSub': 'How SideTimeTable handles your privacy',
    'privacy.lead': 'This Privacy Policy explains how the SideTimeTable extension and related services handle your privacy.',
    'privacy.collectTitle': 'Information Collection',
    'privacy.collectDesc': 'SideTimeTable does not collect any personal information. The extension accesses only the minimum information required to sync with Google Calendar, and this data is processed locally on your device — it is never sent to external servers.',
    'privacy.accessTitle': 'Access to Google User Data',
    'privacy.accessDesc': 'SideTimeTable accesses Google user data to sync with Google Calendar. The data accessed includes:',
    'privacy.accessItem1': 'Event titles, dates, times, and locations',
    'privacy.accessItem2': 'Attendee information',
    'privacy.accessItem3': 'Google Meet links',
    'privacy.accessItem4': 'Your list of calendars (read-only)',
    'privacy.accessNote': 'The extension also uses write access to calendar events to create, edit, and delete events from the side panel and to respond to invitations (RSVP). Writes happen only when you take these actions; the extension never changes your calendar on its own.',
    'privacy.retentionTitle': 'Retention and Deletion of Google User Data',
    'privacy.retentionDesc': 'SideTimeTable keeps Google user data only on your local device and never stores it on external servers. When you uninstall the extension or disconnect your Google account, all Google user data is deleted from your device.',
    'privacy.useTitle': 'Use of Information',
    'privacy.useDesc': 'Collected information is used solely to provide and improve the extension. Information is anonymized and cannot be used to identify individuals.',
    'privacy.shareTitle': 'Information Sharing',
    'privacy.shareDesc': 'SideTimeTable never shares your information with third parties, nor does it sell or lease it.',
    'privacy.uninstallTitle': 'Uninstall Survey',
    'privacy.uninstallDesc': 'When you uninstall the extension, an optional survey (Google Forms) opens to help us improve it. Only the extension\'s version and display language are filled in on the form; nothing else is sent. Answering is up to you.',
    'privacy.protectTitle': 'Data Protection',
    'privacy.protectDesc': 'Strict security measures are in place to protect your privacy. The extension stores your data locally and does not transfer it to external servers.',
    'privacy.contactTitle': 'Contact',
    'privacy.contactDesc': 'If you have any questions or concerns about privacy, feel free to contact us at the email address below.',
    'privacy.changesTitle': 'Changes to This Privacy Policy',
    'privacy.changesDesc': 'This Privacy Policy may be updated from time to time. Any changes will be announced on this page.',
    'privacy.back': '← Back to top'
};

// One entry per root page. jaUrl/enUrl use the canonical directory form for the
// homepage. jaBackHref is the English page's link back to the Japanese page
// (?lang=ja tells the root snippet to stay Japanese and remember the choice).
// enSelfHref: the English page's own address in canonical (directory) form —
// './' for the home page so internal links match the /en/ canonical rather
// than producing a duplicate /en/index.html.
const PAGES = [
    {
        src: 'index.html',
        jaUrl: `${SITE}/`,
        enUrl: `${SITE}/en/`,
        ogImage: `${SITE}/img/image_1_en.png`,
        jaBackHref: '../index.html?lang=ja',
        enSelfHref: './'
    },
    {
        src: 'privacy.html',
        jaUrl: `${SITE}/privacy.html`,
        enUrl: `${SITE}/en/privacy.html`,
        ogImage: `${SITE}/img/image_1_en.png`,
        jaBackHref: '../privacy.html?lang=ja',
        enSelfHref: 'privacy.html'
    }
];

module.exports = { SITE, STORAGE_KEY, HTML_KEYS, EN, PAGES };
