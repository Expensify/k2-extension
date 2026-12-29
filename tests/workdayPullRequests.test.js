const _ = require('underscore');
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {assessPull, fixedIssues} = require('./requireSource')('../src/js/lib/workdayPullRequests');

const roles = {engineering: new Set(['engineer']), contributors: new Set(['tester'])};
const url = 'https://github.com/Expensify/App/issues/1234';
const nodes = (...values) => ({nodes: values, pageInfo: {}});
const base = {
    title: 'Expense edit',
    body: '### Tests\n1. Open the report and verify the new name.',
    repository: {name: 'Auth'},
    headRefOid: 'abc',
    closingIssuesReferences: nodes({url, state: 'OPEN'}),
    reviewRequests: nodes({requestedReviewer: {login: 'engineer'}}),
    latestReviews: nodes(),
    comments: nodes(),
    commits: nodes({commit: {statusCheckRollup: {state: 'SUCCESS'}}}),
    reviewThreads: nodes(),
    labels: nodes(),
};
function actions(changes) {
    return _.map(assessPull({...base, ...changes}, new Map(), roles).actions, a => a.action);
}
test('healthy internal request waits while draft, failed checks and feedback stay actionable', () => {
    assert.deepEqual(actions({}), ['Waiting for internal review']);
    assert.ok(actions({isDraft: true}).includes('Finish draft'));
    assert.ok(actions({title: '[hOlD until rollout] Foo'})[0] === 'On hold');
    assert.ok(actions({reviewDecision: 'CHANGES_REQUESTED'}).includes('Address review feedback'));
    assert.ok(actions({reviewRequests: nodes()}).includes('Prepare for review'));
});
test('closed linked issues and missing links require reconciliation', () => {
    assert.ok(
        actions({closingIssuesReferences: nodes({url, state: 'CLOSED'})}).includes(
            'Reconcile closed issues',
        ),
    );
    assert.ok(actions({closingIssuesReferences: nodes()}).includes('Identify the issue'));
    assert.deepEqual(fixedIssues(`<!-- $ ${url} -->\n$ ${url}\n$ ${url}`), [url]);
});
test('external requests and approvals do not substitute for internal review or App QA', () => {
    const change = {
        repository: {name: 'App'},
        reviewRequests: nodes({requestedReviewer: {login: 'tester'}}),
    };
    assert.ok(actions(change).includes('Waiting on contributor review'));
    assert.ok(actions(change).includes('Collect App QA evidence'));
    assert.ok(
        actions({
            ...change,
            latestReviews: nodes({
                state: 'APPROVED',
                commit: {oid: 'abc'},
                author: {login: 'tester'},
            }),
        }).includes('Hand off to internal review'),
    );
    assert.ok(
        actions({reviewRequests: nodes({requestedReviewer: {login: 'unknown'}})}).includes(
            'Verify reviewer role',
        ),
    );
});
test('template instructions do not count as test steps', () => {
    assert.ok(
        actions({
            body: '## Tests\n<!-- 1. Run it -->\n- [ ] Verify that no errors appear in the JS console\n## QA\nSomething',
        }).includes('Fill in test steps'),
    );
});
