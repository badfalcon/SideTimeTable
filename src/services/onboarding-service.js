/**
 * OnboardingService - Manages first-launch tutorial, initial setup, and changelog flow.
 *
 * Sequential progression: tutorial → initial setup → What's New changelog.
 * DOM-free: delegates show/start to component instances passed as parameters.
 */

import { StorageHelper } from '../lib/storage/storage-helper.js';
import { findPreviousReleaseVersion } from '../lib/release-notes.js';

export class OnboardingService {

    /**
     * Start the onboarding flow: tutorial → setup → changelog.
     * @param {Object} tutorialComponent - TutorialComponent instance
     * @param {Object} initialSetupComponent - InitialSetupComponent instance
     * @param {Object} whatsNewModal - WhatsNewModal instance
     * @returns {Promise<boolean>} true when it started the tutorial or setup, or showed What's New
     */
    async startOnboardingFlow(tutorialComponent, initialSetupComponent, whatsNewModal) {
        try {
            const shouldShow = await tutorialComponent.shouldShow();
            if (shouldShow) {
                setTimeout(() => {
                    tutorialComponent.start();
                }, 500);
                return true;
            }

            // Tutorial already done, check initial setup
            return await this._checkInitialSetup(initialSetupComponent, whatsNewModal);
        } catch (error) {
            console.warn('Failed to check tutorial state:', error);
            return await this._checkInitialSetup(initialSetupComponent, whatsNewModal);
        }
    }

    /**
     * Called when tutorial is completed; check initial setup next.
     * @param {Object} initialSetupComponent
     * @param {Object} whatsNewModal
     * @returns {Promise<boolean>} whether it showed something
     */
    async onTutorialComplete(initialSetupComponent, whatsNewModal) {
        return await this._checkInitialSetup(initialSetupComponent, whatsNewModal);
    }

    /**
     * Check if initial setup should be shown and start it if needed.
     * @param {Object} initialSetupComponent
     * @param {Object} whatsNewModal
     * @returns {Promise<boolean>} whether it showed something
     * @private
     */
    async _checkInitialSetup(initialSetupComponent, whatsNewModal) {
        try {
            const shouldShowSetup = await initialSetupComponent.shouldShow();
            if (shouldShowSetup) {
                setTimeout(() => {
                    initialSetupComponent.start();
                }, 300);
                // Don't show changelog yet - it will show after page reload
                return true;
            }

            // Setup not needed, show changelog if applicable
            return await this.checkForUpdateNotification(whatsNewModal);
        } catch (error) {
            console.warn('Failed to check initial setup state:', error);
            return false;
        }
    }

    /**
     * Check if there are unseen updates and show What's New modal.
     * @param {Object} whatsNewModal
     * @returns {Promise<boolean>} whether What's New was shown
     */
    async checkForUpdateNotification(whatsNewModal) {
        try {
            const currentVersion = chrome.runtime.getManifest().version;
            const data = await StorageHelper.get(
                ['lastSeenVersion', 'whatsNewAutoShow', 'initialSetupCompleted'],
                { whatsNewAutoShow: true }
            );

            // Brand-new install (setup not yet completed): record version silently,
            // never show the modal — the user is going through the setup flow instead.
            if (!data.initialSetupCompleted) {
                if (!data.lastSeenVersion) {
                    await StorageHelper.set({ lastSeenVersion: currentVersion });
                }
                return false;
            }

            if (data.lastSeenVersion === currentVersion) {
                return false;
            }

            if (data.whatsNewAutoShow === false) {
                // User opted out of auto-popup; advance the version pointer silently
                await StorageHelper.set({ lastSeenVersion: currentVersion });
                return false;
            }

            // Established user. If lastSeenVersion is missing (e.g., cleared via
            // DevTools for testing, or a legacy install predating this field),
            // fall back to the previous release so the current version's notes show.
            const lastSeenVersion = data.lastSeenVersion || findPreviousReleaseVersion(currentVersion);
            if (!lastSeenVersion) {
                await StorageHelper.set({ lastSeenVersion: currentVersion });
                return false;
            }

            whatsNewModal.showForVersion(lastSeenVersion);
            return true;
        } catch (error) {
            console.warn('Failed to check for update notification:', error);
            return false;
        }
    }
}
