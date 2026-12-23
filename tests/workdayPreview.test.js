const assert = require('node:assert/strict');
const {test} = require('node:test');
const _ = require('underscore');
const requireSource = require('./requireSource');

const {default: describeIssue, getWorkdayRows} = requireSource('../src/js/lib/workdayPreview');

test('hold titles are case insensitive and take priority over review', () => {
    for (const title of [
        '[HOLD] Fix the receipt',
        '[Hold] Fix the receipt',
        '[hold] Fix the receipt',
    ]) {
        const result = describeIssue({title, labels: [{name: 'Reviewing'}]});
        assert.equal(result.actionable, false);
        assert.equal(result.state, 'On hold');
    }
});

test('reviewing issues require a PR check before dispatch', () => {
    const result = describeIssue({title: 'Fix the receipt', labels: [{name: 'Reviewing'}]});
    assert.equal(result.actionable, false);
    assert.match(result.next, /PR feedback/);
});

test('an unheld issue without a reviewer or another owner can enter triage', () => {
    const result = describeIssue({title: 'Fix the receipt', labels: [{name: 'Daily'}]});
    assert.equal(result.actionable, true);
});

test('a held issue stays in the workday queue when the card is hidden', () => {
    const held = {
        url: 'https://github.com/Expensify/Expensify/issues/1',
        title: '[HOLD] Fix the receipt',
        labels: [{name: 'Daily'}],
    };
    const ready = {
        url: 'https://github.com/Expensify/Expensify/issues/2',
        title: 'Fix the receipt total',
        labels: [{name: 'Daily'}],
    };
    const visibleCards = _.filter(
        [held, ready],
        issue => !issue.title.toLowerCase().includes('[hold'),
    );
    assert.deepEqual(visibleCards, [ready]);

    const rows = getWorkdayRows([{name: 'Daily', issues: [held, ready]}]);
    assert.deepEqual(
        _.map(rows, row => [row.issue.url, row.state]),
        [
            [held.url, 'On hold'],
            [ready.url, 'Ready for triage'],
        ],
    );
    assert.equal(_.find(rows, row => row.actionable).issue.url, ready.url);
});
