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

test('anchors the sole assignee’s next-week plan to the date they wrote it', () => {
    const owner = comment('Beamanator', 9, 'will get to this next week');
    owner.createdAt = new Date(2026, 11, 26, 12).toISOString();
    const alert = {
        ...issue,
        title: '[Dependabot] python-libs - orjson',
        assignees: {nodes: [{login: 'Beamanator'}]},
        comments: {nodes: [owner, comment('MelvinBot', 10, 'Please update')]},
    };
    assert.equal(
        buildRow(alert, {}, 'beamanator', now).draft,
        'I’m planning to review the orjson Dependabot alerts in python-libs this week.',
    );
    assert.match(
        buildRow(alert, {}, 'beamanator', new Date(2027, 0, 5, 12)).draft,
        /I had planned.*week of Dec 28, 2026/,
    );
    assert.equal(buildRow(alert, {}, 'another-person', now).draft, '');
});
test('preserves a recent owner investigation and declines to infer progress from a reminder', () => {
    assert.equal(
        buildRow(
            {...issue, comments: {nodes: [comment('Me', 10, 'Still investigating')]}},
            {},
            'me',
            now,
        ).draft,
        'I’m investigating this.',
    );
    assert.equal(buildRow(issue, {}, 'me', now).draft, '');
});
test('recognizes my draft PR even when a newer human comment is just a reminder', () => {
    const pr = {
        url: 'https://github.com/Expensify/App/pull/2',
        state: 'OPEN',
        isDraft: true,
        updatedAt: time(8),
        author: {login: 'Me'},
    };
    const active = {
        ...issue,
        comments: {nodes: [comment('other', 10, 'Any updates?')]},
        closedByPullRequestsReferences: {nodes: [pr]},
    };
    assert.match(buildRow(active, {}, 'me', now).draft, /^I have a draft PR/);
    assert.match(buildRow(active, {}, 'other', now).draft, /^The linked PR is still a draft/);
    assert.match(
        buildRow(
            {
                ...active,
                closedByPullRequestsReferences: {
                    nodes: [{...pr, isDraft: false, reviewDecision: 'REVIEW_REQUIRED'}],
                },
            },
            {},
            'me',
            now,
        ).draft,
        /^My PR is waiting for review/,
    );
});

test('uses a verified open PR authored by the assignee that cross-references the issue', () => {
    const pr = {
        url: 'https://github.com/Expensify/App/pull/2',
        state: 'OPEN',
        isDraft: true,
        author: {login: 'ME'},
        updatedAt: time(9),
    };
    const linked = {...issue, timelineItems: {nodes: [{source: pr}]}};
    assert.match(buildRow(linked, {}, 'me', now).draft, /I have a draft PR/);
    assert.equal(buildRow(linked, {}, 'another-person', now).draft, '');
});
