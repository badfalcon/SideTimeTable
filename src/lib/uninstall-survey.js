/**
 * uninstall-survey - Opens an optional Google Forms survey when the extension
 * is uninstalled, so we can learn why people leave.
 *
 * Only the extension version and the display language are passed (as the
 * form's prefilled answers); nothing else is sent. While formUrl is empty the
 * survey is off and nothing is registered.
 */
import { logError } from './utils.js';

/**
 * formUrl: the form's ".../viewform" address. versionEntry / languageEntry:
 * the prefill field ids ("entry.123456") from the form's "Get pre-filled link".
 */
export const UNINSTALL_SURVEY = {
    formUrl: 'https://docs.google.com/forms/d/e/1FAIpQLSeeOVRA_qWxXTJZhIVejJ5CyX4id2VYdP2o5pWSV9N0L7R4Wg/viewform',
    versionEntry: 'entry.1080739192',
    // A choice question: the value must match its options exactly ("ja" / "en")
    languageEntry: 'entry.1372862843'
};

/**
 * The survey address with the version and language prefilled.
 * @param {{formUrl: string, versionEntry?: string, languageEntry?: string}} config
 * @param {{version: string, language: 'ja'|'en'}} values
 * @returns {string} '' when there is no form
 */
export function buildUninstallSurveyUrl(config, { version, language }) {
    if (!config.formUrl) {
        return '';
    }
    const prefill = [[config.versionEntry, version], [config.languageEntry, language]]
        .filter(([entry]) => entry);
    if (prefill.length === 0) {
        return config.formUrl;
    }
    const url = new URL(config.formUrl);
    url.searchParams.set('usp', 'pp_url');
    prefill.forEach(([entry, value]) => url.searchParams.set(entry, value));
    return url.toString();
}

/**
 * The extension's display language: the language setting, or Chrome's own
 * language when it is set to automatic.
 * @returns {Promise<'ja'|'en'>}
 */
export async function resolveSurveyLanguage() {
    const { language } = await chrome.storage.sync.get(['language']);
    if (language === 'ja' || language === 'en') {
        return language;
    }
    return chrome.i18n.getUILanguage().startsWith('ja') ? 'ja' : 'en';
}

/**
 * Tell Chrome which page to open on uninstall. Does nothing while the survey
 * has no form.
 * @param {object} [config]
 * @returns {Promise<void>}
 */
export async function registerUninstallSurvey(config = UNINSTALL_SURVEY) {
    if (!config.formUrl) {
        return;
    }
    try {
        const url = buildUninstallSurveyUrl(config, {
            version: chrome.runtime.getManifest().version,
            language: await resolveSurveyLanguage()
        });
        await chrome.runtime.setUninstallURL(url);
    } catch (error) {
        logError('Uninstall survey', error);
    }
}
