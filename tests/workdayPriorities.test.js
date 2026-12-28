const assert = require('node:assert/strict');
const {test} = require('node:test');
const requireSource = require('./requireSource');

const readPriorities = requireSource('../src/js/lib/workdayPriorities', {
    'react-native-onyx': `export default {
        connect({key, callback}) {
            queueMicrotask(() => callback(globalThis.workdayTestPriorities[key]));
            return {key};
        },
        disconnect(connection) { globalThis.workdayTestDisconnected.push(connection.key); },
    };`,
    '../ONYXKEYS': 'export default {ISSUES: {COLLECTION_PRIORITIES: "priority_"}};',
}).default;

test('Workday waits for the saved order in all three columns', async () => {
    globalThis.workdayTestPriorities = {
        priority_Daily: {first: {priority: 2}},
        priority_Weekly: {second: {priority: 0}},
    };
    globalThis.workdayTestDisconnected = [];
    assert.deepEqual(await readPriorities(), {
        Daily: {first: {priority: 2}},
        Weekly: {second: {priority: 0}},
        Monthly: {},
    });
    await Promise.resolve();
    assert.deepEqual(globalThis.workdayTestDisconnected.sort(), [
        'priority_Daily',
        'priority_Monthly',
        'priority_Weekly',
    ]);
    delete globalThis.workdayTestPriorities;
    delete globalThis.workdayTestDisconnected;
});
