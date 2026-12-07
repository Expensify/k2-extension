const assert = require('node:assert/strict');
const {mock, test} = require('node:test');
const _ = require('underscore');
const requireSource = require('./requireSource');

const onyxCallbacks = {};
const onyx = {
    connect: ({key, callback}) => {
        onyxCallbacks[key] = callback;
    },
    merge: mock.fn(),
};
const getIssuesAndPullRequests = mock.fn(async () => []);
globalThis.todoActionsFixtures = {onyx, getIssuesAndPullRequests};
const Todo = requireSource('../src/js/lib/actions/Todo', {
    'react-native-onyx': 'export default globalThis.todoActionsFixtures.onyx;',
    '../api':
        'export const getIssuesAndPullRequests = (...args) => globalThis.todoActionsFixtures.getIssuesAndPullRequests(...args);',
    '../browser': 'export default {};',
});

test('forgets the priorities of issues no longer on the list', async () => {
    const onList = 'https://github.com/expensify/app/issues/1';
    const removed = 'https://github.com/expensify/app/issues/2';
    onyxCallbacks.todoItems([{id: '1', html: `<a href="${onList}">App#1</a>`, indent: 0}]);
    onyxCallbacks.todoGitHubPriorities({
        [onList]: {priority: 'Daily', fetchedAt: Date.now()},
        [removed]: {priority: 'Weekly', fetchedAt: Date.now()},
    });

    await Todo.refreshGitHubPriorities();

    // Onyx.merge deletes the keys set to null
    assert.deepStrictEqual(_.pluck(onyx.merge.mock.calls, 'arguments'), [
        ['todoGitHubPriorities', {[removed]: null}],
    ]);
    assert.strictEqual(getIssuesAndPullRequests.mock.callCount(), 0);
});
