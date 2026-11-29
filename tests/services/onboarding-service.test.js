import { OnboardingService } from '../../src/services/onboarding-service.js';

function stubs({ tutorial = false, setup = false } = {}) {
    return {
        tutorial: { shouldShow: jest.fn(async () => tutorial), start: jest.fn() },
        setup: { shouldShow: jest.fn(async () => setup), start: jest.fn() },
        whatsNew: { showForVersion: jest.fn() }
    };
}

describe('OnboardingService.startOnboardingFlow', () => {
    let service;

    beforeEach(async () => {
        jest.useFakeTimers();
        await chrome.storage.sync.clear();
        await chrome.storage.local.clear();
        chrome.runtime.getManifest = jest.fn(() => ({ version: '2.0.1' }));
        service = new OnboardingService();
    });

    afterEach(() => {
        jest.useRealTimers();
        delete chrome.runtime.getManifest;
    });

    describe('reports whether it showed something', () => {
        test('tutorial', async () => {
            const s = stubs({ tutorial: true });
            await expect(service.startOnboardingFlow(s.tutorial, s.setup, s.whatsNew)).resolves.toBe(true);
        });

        test('initial setup', async () => {
            const s = stubs({ setup: true });
            await expect(service.startOnboardingFlow(s.tutorial, s.setup, s.whatsNew)).resolves.toBe(true);
        });

        test("What's New for an established user on an older version", async () => {
            await chrome.storage.sync.set({ initialSetupCompleted: true, lastSeenVersion: '2.0.0' });
            const s = stubs();
            await expect(service.startOnboardingFlow(s.tutorial, s.setup, s.whatsNew)).resolves.toBe(true);
            expect(s.whatsNew.showForVersion).toHaveBeenCalledWith('2.0.0');
        });

        test('nothing on the same version', async () => {
            await chrome.storage.sync.set({ initialSetupCompleted: true, lastSeenVersion: '2.0.1' });
            const s = stubs();
            await expect(service.startOnboardingFlow(s.tutorial, s.setup, s.whatsNew)).resolves.toBe(false);
        });

        test("nothing when What's New is turned off", async () => {
            await chrome.storage.sync.set({ initialSetupCompleted: true, lastSeenVersion: '2.0.0', whatsNewAutoShow: false });
            const s = stubs();
            await expect(service.startOnboardingFlow(s.tutorial, s.setup, s.whatsNew)).resolves.toBe(false);
            expect(s.whatsNew.showForVersion).not.toHaveBeenCalled();
        });

        test('nothing on a brand-new install', async () => {
            const s = stubs();
            await expect(service.startOnboardingFlow(s.tutorial, s.setup, s.whatsNew)).resolves.toBe(false);
        });
    });
});
