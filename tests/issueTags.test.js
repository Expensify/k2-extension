const assert = require('node:assert/strict');
const {test} = require('node:test');
const {getIssueTags, issueHasAllTags, isAwaitingPayment} = require('../src/js/lib/issueTags');

const issue = {
    title: '[Due for payment 2026-12-15] [$175] [Sentry: APP-PPW] TrackExpense fails',
    labels: [{name: 'Overdue'}, {name: 'External'}, {name: 'Daily'}],
    issueHasOwner: true,
    currentUserIsOwner: true,
};

test('lists the statuses and tags of an issue', () => {
    assert.deepEqual(getIssueTags(issue), {
        displayTitle: 'TrackExpense fails',
        statuses: [{text: 'Overdue', className: 'overdue'}],
        cells: [
            {key: 'bounty', tags: ['$175']},
            {key: 'payment', tags: ['Payment due 15 Dec']},
            {key: 'type', tags: ['Sentry APP-PPW', 'External']},
            {key: 'owner', tags: ['Owner']},
        ],
        tags: ['$175', 'Payment due 15 Dec', 'Sentry APP-PPW', 'External', 'Owner'],
    });
});

test('gives no status to an issue that is only open', () => {
    assert.deepEqual(getIssueTags({title: 'Plain issue', labels: []}).statuses, []);
});

test('marks an issue owned by someone else', () => {
    assert.deepEqual(getIssueTags({title: 'Plain issue', labels: [], issueHasOwner: true}).tags, [
        'Owned by someone else',
    ]);
});

test('matches an issue only when it has every active tag', () => {
    assert.equal(issueHasAllTags(issue, []), true);
    assert.equal(issueHasAllTags(issue, ['$175', 'Overdue']), true);
    assert.equal(issueHasAllTags(issue, ['$175', 'Task']), false);
});

test('treats the label or a payment date in the title as awaiting payment', () => {
    assert.equal(isAwaitingPayment(issue), true);
    assert.equal(isAwaitingPayment({title: 'Plain', labels: [{name: 'Awaiting Payment'}]}), true);
    assert.equal(isAwaitingPayment({title: 'Plain', labels: [{name: 'Daily'}]}), false);
});
