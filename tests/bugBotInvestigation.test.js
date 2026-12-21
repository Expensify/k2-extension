const assert = require('node:assert/strict');
const {test} = require('node:test');
const requireSource = require('./requireSource');

const {getBugBotInvestigationURL, isBugBotIssue} = requireSource(
    '../src/js/lib/bugBotInvestigation',
);

test('recognizes BugBot titles without case sensitivity', () => {
    assert.strictEqual(isBugBotIssue('[BugBot] Failed to load task'), true);
    assert.strictEqual(isBugBotIssue('[BUGBOT] Failed to load task'), true);
    assert.strictEqual(isBugBotIssue('Fix a different bot report'), false);
});

test('opens a Codex chat with the skill and canonical issue URL in its draft prompt', () => {
    const link = getBugBotInvestigationURL(
        'https://github.com/Expensify/Expensify/issues/718218?view=all',
    );
    const url = new URL(link);
    const prompt = url.searchParams.get('prompt');
    assert.strictEqual(url.protocol, 'codex:');
    assert.strictEqual(url.hostname, 'threads');
    assert.strictEqual(url.pathname, '/new');
    assert.match(
        prompt,
        /^\$investigate-bugbot-issue Investigate https:\/\/github\.com\/Expensify\/Expensify\/issues\/718218\./,
    );
    assert.doesNotMatch(prompt, /view=all/);
});

test('does not build a launcher for non-issue URLs', () => {
    assert.strictEqual(getBugBotInvestigationURL('https://example.com/issues/1'), null);
    assert.strictEqual(getBugBotInvestigationURL('https://github.com/Expensify/App/pull/1'), null);
});
