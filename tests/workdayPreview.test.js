const assert = require('node:assert/strict');
const {test} = require('node:test');
const requireSource = require('./requireSource');

const describeIssue = requireSource('../src/js/lib/workdayPreview').default;

test('held issues stay parked even if they have a review label', () => {
    const result = describeIssue({
        title: '[Hold] Fix the receipt',
        labels: [{name: 'Reviewing'}],
    });
    assert.equal(result.actionable, false);
    assert.equal(result.state, 'On hold');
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
