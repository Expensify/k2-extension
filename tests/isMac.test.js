const assert = require('node:assert/strict');
const {test} = require('node:test');
const requireSource = require('./requireSource');

const isMac = requireSource('../src/js/lib/isMac').default;

test('a Mac platform uses Mac key names', () => {
    assert.equal(isMac({platform: 'MacIntel'}), true);
    assert.equal(isMac({userAgentData: {platform: 'macOS'}}), true);
});

test('a Linux or Windows platform does not use Mac key names', () => {
    assert.equal(isMac({platform: 'Linux x86_64'}), false);
    assert.equal(isMac({userAgentData: {platform: 'Linux'}, platform: 'MacIntel'}), false);
    assert.equal(isMac({platform: 'Win32'}), false);
});

test('a browser that hides its platform uses Mac key names', () => {
    assert.equal(isMac({}), true);
    assert.equal(isMac({platform: ''}), true);

    // Node has a navigator of its own that names the OS the tests run on
    const navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', {value: undefined, configurable: true});
    try {
        assert.equal(isMac(undefined), true);
    } finally {
        Object.defineProperty(globalThis, 'navigator', navigator);
    }
});

// vim: set expandtab tabstop=4 shiftwidth=4:
