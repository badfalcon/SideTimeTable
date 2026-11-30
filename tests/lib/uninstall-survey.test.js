import {
    UNINSTALL_SURVEY,
    buildUninstallSurveyUrl,
    resolveSurveyLanguage,
    registerUninstallSurvey
} from '../../src/lib/uninstall-survey.js';

const FORM = 'https://docs.google.com/forms/d/e/X/viewform';
const CONFIG = { formUrl: FORM, versionEntry: 'entry.1', languageEntry: 'entry.2' };

describe('uninstall survey', () => {
    beforeEach(async () => {
        await chrome.storage.sync.clear();
        chrome.runtime.setUninstallURL = jest.fn(() => Promise.resolve());
        chrome.runtime.getManifest = jest.fn(() => ({ version: '2.0.1' }));
        chrome.i18n.getUILanguage.mockReturnValue('en');
    });

    afterEach(() => {
        delete chrome.runtime.setUninstallURL;
        delete chrome.runtime.getManifest;
        chrome.i18n.getUILanguage.mockReturnValue('en');
    });

    test('ships with the survey form and its prefill fields', () => {
        expect(UNINSTALL_SURVEY).toEqual({
            formUrl: 'https://docs.google.com/forms/d/e/1FAIpQLSeeOVRA_qWxXTJZhIVejJ5CyX4id2VYdP2o5pWSV9N0L7R4Wg/viewform',
            versionEntry: 'entry.1080739192',
            languageEntry: 'entry.1372862843'
        });
    });

    test('the real form opens with the version and language filled in', () => {
        expect(buildUninstallSurveyUrl(UNINSTALL_SURVEY, { version: '2.0.1', language: 'ja' })).toBe(
            'https://docs.google.com/forms/d/e/1FAIpQLSeeOVRA_qWxXTJZhIVejJ5CyX4id2VYdP2o5pWSV9N0L7R4Wg/viewform'
            + '?usp=pp_url&entry.1080739192=2.0.1&entry.1372862843=ja'
        );
    });

    test('does nothing while the form URL is empty', async () => {
        await registerUninstallSurvey({ formUrl: '', versionEntry: 'entry.1', languageEntry: 'entry.2' });
        expect(chrome.runtime.setUninstallURL).not.toHaveBeenCalled();
    });

    test('builds nothing without a form URL', () => {
        expect(buildUninstallSurveyUrl({ formUrl: '' }, { version: '2.0.1', language: 'ja' })).toBe('');
    });

    test('prefills version and language', () => {
        const url = new URL(buildUninstallSurveyUrl(CONFIG, { version: '2.0.1', language: 'ja' }));
        expect(url.origin + url.pathname).toBe(FORM);
        expect(url.searchParams.get('usp')).toBe('pp_url');
        expect(url.searchParams.get('entry.1')).toBe('2.0.1');
        expect(url.searchParams.get('entry.2')).toBe('ja');
    });

    test('sends nothing else', () => {
        const url = new URL(buildUninstallSurveyUrl(CONFIG, { version: '2.0.1', language: 'ja' }));
        expect([...url.searchParams.keys()].sort()).toEqual(['entry.1', 'entry.2', 'usp']);
    });

    test('only the entries that are set', () => {
        const url = new URL(buildUninstallSurveyUrl({ formUrl: FORM, versionEntry: 'entry.1', languageEntry: '' }, { version: '2.0.1', language: 'en' }));
        expect([...url.searchParams.keys()].sort()).toEqual(['entry.1', 'usp']);
        expect(buildUninstallSurveyUrl({ formUrl: FORM, versionEntry: '', languageEntry: '' }, { version: '2.0.1', language: 'en' })).toBe(FORM);
    });

    test('language follows the setting, then Chrome', async () => {
        await chrome.storage.sync.set({ language: 'en' });
        chrome.i18n.getUILanguage.mockReturnValue('ja');
        await expect(resolveSurveyLanguage()).resolves.toBe('en');

        await chrome.storage.sync.set({ language: 'auto' });
        chrome.i18n.getUILanguage.mockReturnValue('ja-JP');
        await expect(resolveSurveyLanguage()).resolves.toBe('ja');

        await chrome.storage.sync.clear();
        chrome.i18n.getUILanguage.mockReturnValue('en-US');
        await expect(resolveSurveyLanguage()).resolves.toBe('en');
    });

    test('registers the built URL', async () => {
        await chrome.storage.sync.set({ language: 'ja' });
        await registerUninstallSurvey(CONFIG);
        expect(chrome.runtime.setUninstallURL).toHaveBeenCalledTimes(1);
        const url = new URL(chrome.runtime.setUninstallURL.mock.calls[0][0]);
        expect(url.searchParams.get('entry.1')).toBe('2.0.1');
        expect(url.searchParams.get('entry.2')).toBe('ja');
    });

    test('a failing registration does not throw', async () => {
        chrome.runtime.setUninstallURL = jest.fn(() => Promise.reject(new Error('nope')));
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        await expect(registerUninstallSurvey(CONFIG)).resolves.toBeUndefined();
        expect(errorSpy).toHaveBeenCalled();
        errorSpy.mockRestore();
    });
});
