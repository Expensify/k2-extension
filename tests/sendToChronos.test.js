const assert = require('node:assert/strict');
const {beforeEach, describe, mock, test} = require('node:test');
const _ = require('underscore');
const requireSource = require('./requireSource');

const ksBrowser = {
    runtime: {onMessage: {addListener: mock.fn()}},
    scripting: {executeScript: mock.fn(async () => {})},
    tabs: {
        query: mock.fn(),
        sendMessage: mock.fn(),
        create: mock.fn(),
        remove: mock.fn(async () => {}),
    },
};
globalThis.sendToChronosFixtures = {ksBrowser};
globalThis.window = {};
const browserModule = 'export default globalThis.sendToChronosFixtures.ksBrowser;';
const sendToChronos = requireSource('../src/js/lib/sendToChronos', {
    './browser': browserModule,
}).default;
const getAPIRoot = requireSource('../src/js/newdot', {'./lib/browser': browserModule}).default;

const STAGING = 'https://staging.new.expensify.com';
const PRODUCTION = 'https://new.expensify.com';

// Each NewDot site has one open tab whose id is its origin, and the tab answers with that site's result
function mockOpenTabs(resultsByOrigin) {
    ksBrowser.tabs.query.mock.mockImplementation(async ({url}) => [{id: url.replace('/*', '')}]);
    ksBrowser.tabs.sendMessage.mock.mockImplementation(async tabID => resultsByOrigin[tabID]);
}

beforeEach(() => {
    ksBrowser.tabs.query.mock.resetCalls();
    ksBrowser.tabs.sendMessage.mock.resetCalls();
    ksBrowser.tabs.create.mock.resetCalls();
    ksBrowser.tabs.remove.mock.resetCalls();
});

describe('sendToChronos', () => {
    test('sends from staging when staging can', async () => {
        mockOpenTabs({[STAGING]: {success: true, url: `${STAGING}/r/1`}});

        assert.deepStrictEqual(await sendToChronos('<p>plan</p>'), {
            success: true,
            url: `${STAGING}/r/1`,
        });
        assert.deepStrictEqual(_.pluck(ksBrowser.tabs.sendMessage.mock.calls, 'arguments'), [
            [STAGING, {action: 'k2-send-chronos', html: '<p>plan</p>'}],
        ]);
    });

    test('falls back to production when staging fails', async () => {
        mockOpenTabs({
            [STAGING]: {success: false, error: 'K2 could not find your Chronos chat.'},
            [PRODUCTION]: {success: true, url: `${PRODUCTION}/r/1`},
        });

        assert.deepStrictEqual(await sendToChronos('<p>plan</p>'), {
            success: true,
            url: `${PRODUCTION}/r/1`,
        });

        // Both fail: the error names each site
        mockOpenTabs({
            [STAGING]: {success: false, error: 'Chat missing.'},
            [PRODUCTION]: {success: false, error: 'Sign in first.'},
        });
        assert.deepStrictEqual(await sendToChronos('<p>plan</p>'), {
            success: false,
            error: 'staging.new.expensify.com: Chat missing. new.expensify.com: Sign in first.',
        });
    });

    test('opens staging in a background tab when no NewDot tab is open', async () => {
        ksBrowser.tabs.query.mock.mockImplementation(async () => []);
        ksBrowser.tabs.create.mock.mockImplementation(async () => ({id: 7}));
        ksBrowser.tabs.sendMessage.mock.mockImplementation(async () => ({
            success: true,
            url: `${STAGING}/r/1`,
        }));

        assert.deepStrictEqual(await sendToChronos('<p>plan</p>'), {
            success: true,
            url: `${STAGING}/r/1`,
        });
        assert.deepStrictEqual(_.pluck(ksBrowser.tabs.create.mock.calls, 'arguments'), [
            [{url: `${STAGING}/`, active: false}],
        ]);
        assert.deepStrictEqual(_.pluck(ksBrowser.tabs.remove.mock.calls, 'arguments'), [[7]]);
    });
});

describe('getAPIRoot', () => {
    test('uses the API server the NewDot site calls', () => {
        assert.strictEqual(
            getAPIRoot('staging.new.expensify.com'),
            'https://staging.expensify.com/',
        );
        assert.strictEqual(
            getAPIRoot('staging.new.expensify.com', 'staging'),
            'https://staging.expensify.com/',
        );

        // Staging NewDot with its staging server switch turned off
        assert.strictEqual(
            getAPIRoot('staging.new.expensify.com', 'production'),
            'https://www.expensify.com/',
        );
        assert.strictEqual(getAPIRoot('new.expensify.com'), 'https://www.expensify.com/');
    });
});
