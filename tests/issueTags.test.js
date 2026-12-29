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
        owner: 'Owner',
        statuses: [
            {text: 'Overdue', className: 'overdue'},
            {text: 'Contributor assigned', className: 'contributor-assigned'},
        ],
        cells: [
            {key: 'bounty', tags: ['$175']},
            {key: 'payment', tags: ['Payment due 15 Dec']},
            {key: 'type', tags: ['Sentry APP-PPW', 'External']},
        ],
        tags: ['$175', 'Payment due 15 Dec', 'Sentry APP-PPW', 'External'],
    });
});

test('gives no status to an issue that is only open', () => {
    assert.deepEqual(getIssueTags({title: 'Plain issue', labels: []}).statuses, []);
});

test('shows a contributor as assigned only once an external issue stops asking for help', () => {
    const texts = labels => {
        const {statuses} = getIssueTags({title: 'Plain issue', labels});
        return [statuses.length, statuses[0] && statuses[0].text];
    };
    assert.deepEqual(texts([{name: 'External'}]), [1, 'Contributor assigned']);
    assert.deepEqual(texts([{name: 'External'}, {name: 'Help Wanted'}]), [1, 'Help wanted']);
    assert.deepEqual(texts([{name: 'Task'}]), [0, undefined]);
});

test('marks an issue owned by someone else', () => {
    const {owner, tags} = getIssueTags({title: 'Plain issue', labels: [], issueHasOwner: true});
    assert.equal(owner, 'Owned by someone else');
    assert.deepEqual(tags, []);
});

test('gives no owner to an issue without one', () => {
    assert.equal(getIssueTags({title: 'Plain issue', labels: []}).owner, null);
});

test('matches an issue only when it has every active tag', () => {
    assert.equal(issueHasAllTags(issue, []), true);
    assert.equal(issueHasAllTags(issue, ['$175', 'Overdue']), true);
    assert.equal(issueHasAllTags(issue, ['$175', 'Owner']), true);
    assert.equal(issueHasAllTags(issue, ['$175', 'Task']), false);
});

test('treats the label or a payment date in the title as awaiting payment', () => {
    assert.equal(isAwaitingPayment(issue), true);
    assert.equal(isAwaitingPayment({title: 'Plain', labels: [{name: 'Awaiting Payment'}]}), true);
    assert.equal(isAwaitingPayment({title: 'Plain', labels: [{name: 'Daily'}]}), false);
});
