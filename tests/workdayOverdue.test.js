const assert = require('node:assert/strict');
const {test} = require('node:test');
const buildRow = require('./requireSource')('../src/js/lib/workdayOverdue').default;

const now = new Date(2026, 11, 29, 12);
const time = hours => new Date(2026, 11, 29, hours).toISOString();
const issue = {
    title: 'Vendor update',
    url: 'https://github.com/Expensify/App/issues/1',
    updatedAt: time(8),
    labels: {nodes: []},
    closedByPullRequestsReferences: {nodes: []},
    comments: {nodes: []},
};
function comment(login, hour, text, type = 'User') {
    return {
        author: {login, kind: type},
        bodyText: text,
        createdAt: time(hour),
        url: `${issue.url}#issuecomment-${hour}`,
    };
}
test('uses dated human comments and PR activity to distinguish an existing update', () => {
    const pr = {
        state: 'OPEN',
        reviewDecision: 'CHANGES_REQUESTED',
        updatedAt: time(10),
        url: 'https://github.com/Expensify/App/pull/2',
    };
    const recent = {
        ...issue,
        comments: {
            nodes: [
                comment('Me', 8, 'Investigating'),
                comment('other', 9, 'Please retest'),
                comment('bot', 11, 'Reminder', 'Bot'),
            ],
        },
        closedByPullRequestsReferences: {nodes: [pr]},
    };
    const row = buildRow(recent, {}, 'me', now);
    assert.equal(row.updatedToday, true);
    assert.equal(row.comments.length, 2);
    assert.equal(row.changes.length, 2);
    assert.match(row.draft, /Changes were requested/);
});
test('keeps local handoff reasons and historical run text out of clipboard drafts', () => {
    const local = {
        handoff: {owner: '@teammate', reason: 'private context'},
        run: {headline: 'private summary'},
    };
    const row = buildRow(issue, local, 'me', now);
    assert.match(row.draft, /@teammate/);
    assert.doesNotMatch(row.draft, /private/);
});
test('uses an investigation draft only while its issue revision and day still match', () => {
    const run = {
        status: 'complete',
        at: time(9),
        revision: issue.updatedAt,
        draft: 'Verify the fixed selector.',
    };
    assert.equal(buildRow(issue, {run}, 'me', now).draft, run.draft);
    assert.notEqual(buildRow({...issue, updatedAt: time(11)}, {run}, 'me', now).draft, run.draft);
    assert.notEqual(buildRow(issue, {run}, 'me', new Date(2026, 11, 30)).draft, run.draft);
});
