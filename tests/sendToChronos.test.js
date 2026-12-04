import ksBrowser from '../src/js/lib/browser';
import sendToChronos from '../src/js/lib/sendToChronos';
import {getAPIRoot} from '../src/js/newdot';

jest.mock('../src/js/lib/browser', () => ({
    runtime: {onMessage: {addListener: jest.fn()}},
    scripting: {executeScript: jest.fn()},
    tabs: {query: jest.fn(), sendMessage: jest.fn(), create: jest.fn(), remove: jest.fn()},
}));

const STAGING = 'https://staging.new.expensify.com';
const PRODUCTION = 'https://new.expensify.com';

// Each NewDot site has one open tab whose id is its origin, and the tab answers with that site's result
function mockOpenTabs(resultsByOrigin) {
    ksBrowser.tabs.query.mockImplementation(({url}) =>
        Promise.resolve([{id: url.replace('/*', '')}]),
    );
    ksBrowser.tabs.sendMessage.mockImplementation(tabID => Promise.resolve(resultsByOrigin[tabID]));
}

beforeEach(() => {
    jest.resetAllMocks();
});

describe('sendToChronos', () => {
    test('sends from staging when staging can', async () => {
        mockOpenTabs({[STAGING]: {success: true, url: `${STAGING}/r/1`}});

        await expect(sendToChronos('<p>plan</p>')).resolves.toEqual({
            success: true,
            url: `${STAGING}/r/1`,
        });
        expect(ksBrowser.tabs.sendMessage).toHaveBeenCalledTimes(1);
        expect(ksBrowser.tabs.sendMessage).toHaveBeenCalledWith(STAGING, {
            action: 'k2-send-chronos',
            html: '<p>plan</p>',
        });
    });

    test('falls back to production when staging fails', async () => {
        mockOpenTabs({
            [STAGING]: {success: false, error: 'K2 could not find your Chronos chat.'},
            [PRODUCTION]: {success: true, url: `${PRODUCTION}/r/1`},
        });

        await expect(sendToChronos('<p>plan</p>')).resolves.toEqual({
            success: true,
            url: `${PRODUCTION}/r/1`,
        });

        // Both fail: the error names each site
        mockOpenTabs({
            [STAGING]: {success: false, error: 'Chat missing.'},
            [PRODUCTION]: {success: false, error: 'Sign in first.'},
        });
        await expect(sendToChronos('<p>plan</p>')).resolves.toEqual({
            success: false,
            error: 'staging.new.expensify.com: Chat missing. new.expensify.com: Sign in first.',
        });
    });

    test('opens staging in a background tab when no NewDot tab is open', async () => {
        ksBrowser.tabs.query.mockResolvedValue([]);
        ksBrowser.tabs.create.mockResolvedValue({id: 7});
        ksBrowser.tabs.sendMessage.mockResolvedValue({success: true, url: `${STAGING}/r/1`});

        await expect(sendToChronos('<p>plan</p>')).resolves.toEqual({
            success: true,
            url: `${STAGING}/r/1`,
        });
        expect(ksBrowser.tabs.create).toHaveBeenCalledTimes(1);
        expect(ksBrowser.tabs.create).toHaveBeenCalledWith({url: `${STAGING}/`, active: false});
        expect(ksBrowser.tabs.remove).toHaveBeenCalledWith(7);
    });
});

describe('getAPIRoot', () => {
    test('uses the API server the NewDot site calls', () => {
        expect(getAPIRoot('staging.new.expensify.com')).toBe('https://staging.expensify.com/');
        expect(getAPIRoot('staging.new.expensify.com', 'staging')).toBe(
            'https://staging.expensify.com/',
        );

        // Staging NewDot with its staging server switch turned off
        expect(getAPIRoot('staging.new.expensify.com', 'production')).toBe(
            'https://www.expensify.com/',
        );
        expect(getAPIRoot('new.expensify.com')).toBe('https://www.expensify.com/');
    });
});
