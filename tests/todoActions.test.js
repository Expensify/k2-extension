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
    set: mock.fn(),
};
const sendMessage = mock.fn();
const getIssuesAndPullRequests = mock.fn(async () => []);
globalThis.todoActionsFixtures = {onyx, getIssuesAndPullRequests, sendMessage};
const Todo = requireSource('../src/js/lib/actions/Todo', {
    'react-native-onyx': 'export default globalThis.todoActionsFixtures.onyx;',
    '../api':
        'export const getIssuesAndPullRequests = (...args) => globalThis.todoActionsFixtures.getIssuesAndPullRequests(...args);',
    '../browser':
        'export default {runtime: {sendMessage: (...args) => globalThis.todoActionsFixtures.sendMessage(...args)}};',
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

test('applies companion events as they arrive and confirms them', async () => {
    onyxCallbacks.todoItems([
        {id: 'a', html: 'A', indent: 0},
        {id: 'b', html: 'B', indent: 0},
    ]);
    const event = {
        type: 'reorder',
        items: [
            {id: 'b', indent: 0},
            {id: 'a', indent: 0},
        ],
    };
    const messages = [];
    let stop;
    await new Promise(resolve => {
        sendMessage.mock.mockImplementation(async message => {
            messages.push(message);
            if (message.action !== 'todo-companion-events') {
                return {isOnline: true};
            }
            // The tab's first request finds nothing new, the next one waits and gets an event, and then we stop
            const polls = _.where(messages, {action: 'todo-companion-events'}).length;
            if (polls === 3) {
                stop();
                resolve();
            }
            return {
                isOnline: true,
                version: 6,
                events: polls === 2 ? [event] : [],
                latest: polls === 1 ? 0 : 1,
            };
        });
        stop = Todo.listenToCompanion(() => {});
    });

    const polls = _.where(messages, {action: 'todo-companion-events'});
    assert.deepStrictEqual(_.pluck(polls, 'wait'), [0, 20, 20]);
    assert.deepStrictEqual(_.pluck(polls, 'after'), [0, 0, 1]);
    const confirmation = _.findWhere(messages, {applied: 1});
    assert.deepStrictEqual(_.pluck(confirmation.items, 'id'), ['b', 'a']);
});
