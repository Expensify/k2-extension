const assert = require('node:assert/strict');
const {beforeEach, mock, test} = require('node:test');
const _ = require('underscore');
const requireSource = require('./requireSource');

let receiveMessage;
let openTabs = [];

globalThis.chrome = {
    runtime: {
        onMessage: {
            addListener: listener => {
                receiveMessage = listener;
            },
        },
    },
    tabs: {
        query: mock.fn(async () => openTabs),
        update: mock.fn(async () => {}),
        create: mock.fn(async () => {}),
    },
    windows: {
        update: mock.fn(async () => {}),
    },
};
requireSource('../src/js/events');

const k2Tab = {id: 1, windowId: 10, index: 3, url: 'https://github.com/Expensify/App#k2'};

function openLink(url) {
    return new Promise(resolve => {
        receiveMessage({action: 'open-github-link', url}, {tab: k2Tab}, resolve);
    });
}

function getCalls(fn) {
    return _.pluck(fn.mock.calls, 'arguments');
}

beforeEach(() => {
    openTabs = [k2Tab];
    chrome.tabs.update.mock.resetCalls();
    chrome.tabs.create.mock.resetCalls();
    chrome.windows.update.mock.resetCalls();
});

test('switches to the tab already showing the issue or PR, preferring the K2 window', async () => {
    openTabs = [
        k2Tab,
        {id: 2, windowId: 20, url: 'https://github.com/Expensify/App/pull/123'},
        {id: 3, windowId: 10, url: 'https://github.com/expensify/app/pull/123/files?w=1'},
    ];

    // GitHub also serves a PR at its issue URL
    assert.deepStrictEqual(await openLink('https://github.com/Expensify/App/issues/123'), {
        success: true,
    });
    assert.deepStrictEqual(getCalls(chrome.tabs.update), [[3, {active: true}]]);
    assert.deepStrictEqual(getCalls(chrome.windows.update), [[10, {focused: true}]]);
    assert.deepStrictEqual(getCalls(chrome.tabs.create), []);
});

test('opens a new tab next to K2 when no tab shows the issue or PR', async () => {
    openTabs = [k2Tab, {id: 2, windowId: 10, url: 'https://github.com/Expensify/App/pull/1234'}];

    await openLink('https://github.com/Expensify/App/pull/123');

    assert.deepStrictEqual(getCalls(chrome.tabs.update), []);
    assert.deepStrictEqual(getCalls(chrome.tabs.create), [
        [
            {
                url: 'https://github.com/Expensify/App/pull/123',
                windowId: 10,
                index: 4,
                openerTabId: 1,
            },
        ],
    ]);
});
