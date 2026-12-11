const assert = require('node:assert/strict');
const {mock, test} = require('node:test');
const requireSource = require('./requireSource');

const onyx = {clear: mock.fn(async () => {}), merge: mock.fn(async () => {}), connect: () => {}};
const clearGitHubAuth = mock.fn(async () => {});
globalThis.sessionFixtures = {onyx, clearGitHubAuth};
const Session = requireSource('../src/js/lib/actions/Session', {
    'react-native-onyx': 'export default globalThis.sessionFixtures.onyx;',
    '../GitHubOAuth':
        'export const clearGitHubAuth = (...args) => globalThis.sessionFixtures.clearGitHubAuth(...args);',
});

test('signing out keeps the to-do list, GitHub priorities, preferences and filters, but not legacy credentials', async () => {
    await Session.signOut();

    assert.strictEqual(clearGitHubAuth.mock.callCount(), 1);
    assert.deepStrictEqual(onyx.clear.mock.calls[0].arguments, [
        [
            'todoItems',
            'todoCompanionEvent',
            'todoGitHubPriorities',
            'preferences',
            'prsCheckboxes',
            'issueCheckboxes',
        ],
    ]);
    assert.deepStrictEqual(onyx.merge.mock.calls[0].arguments, [
        'preferences',
        {ghToken: null, auth: null},
    ]);
});
