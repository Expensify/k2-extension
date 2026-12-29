const assert = require('node:assert/strict');
const {test} = require('node:test');
const {
    default: parseIssueTitle,
    historySearchTerm,
    numberedIssueTitle,
} = require('../src/js/lib/issueTitle');

test('moves the bounty and payment date out of the title', () => {
    assert.deepEqual(
        parseIssueTitle(
            '[Due for payment 2026-12-11] [$175] Web: prompt repeats for every expense',
        ),
        {
            displayTitle: 'Web: prompt repeats for every expense',
            bounties: ['$175'],
            paymentDates: ['2026-12-11'],
            sentryIds: [],
        },
    );
});

test('keeps every other bracketed prefix in the title', () => {
    assert.deepEqual(parseIssueTitle('[HOLD #123] [$250] [Sentry: APP-PPW] TrackExpense fails'), {
        displayTitle: '[HOLD #123] TrackExpense fails',
        bounties: ['$250'],
        paymentDates: [],
        sentryIds: ['APP-PPW'],
    });
});

test('collects repeated payment dates regardless of case', () => {
    assert.deepEqual(
        parseIssueTitle(
            '[Due for payment 2026-12-08] [Due for Payment 2026-12-04] Expensify Card - failure screen',
        ),
        {
            displayTitle: 'Expensify Card - failure screen',
            bounties: [],
            paymentDates: ['2026-12-08', '2026-12-04'],
            sentryIds: [],
        },
    );
});

test('leaves a title without tags untouched', () => {
    assert.deepEqual(parseIssueTitle('Sync RAM-only Onyx keys across browser tabs'), {
        displayTitle: 'Sync RAM-only Onyx keys across browser tabs',
        bounties: [],
        paymentDates: [],
        sentryIds: [],
    });
});

test('falls back to the full title when nothing else is left', () => {
    assert.equal(parseIssueTitle('[$175]').displayTitle, '[$175]');
});

test('prefixes GitHub issue titles with their searchable number', () => {
    const url = 'https://github.com/Expensify/App/issues/110953';
    const title = 'Vendor briefly shows lock';
    const expected = '[#110953] Vendor briefly shows lock';
    assert.equal(numberedIssueTitle(title, `${url}#issuecomment-42`), expected);
    assert.equal(numberedIssueTitle(expected, url), expected);
    assert.equal(numberedIssueTitle(title, url.replace('/issues/', '/pull/')), title);
    for (const term of ['[#110953]', '#110953', '110953']) {
        assert.ok(expected.includes(term));
        assert.equal(historySearchTerm(term), '110953');
    }
    assert.equal(historySearchTerm('[BugBot]'), '[BugBot]');
});
