const assert = require('node:assert/strict');
const {test} = require('node:test');
const parseIssueTitle = require('../src/js/lib/issueTitle').default;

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
