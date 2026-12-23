const assert = require('node:assert/strict');
const {test} = require('node:test');
const extractQuotedTitleTerms = require('../src/js/lib/extractQuotedTitleTerms').default;

test('keeps a quoted phrase as one case-insensitive inclusion', () => {
    const {remaining, includeTerms, excludeTerms} = extractQuotedTitleTerms('"Red Flag"');
    assert.equal(remaining.trim(), '');
    assert.deepEqual(includeTerms, ['red flag']);
    assert.deepEqual(excludeTerms, []);
});

test('keeps a negated quoted phrase as one exclusion', () => {
    const {remaining, includeTerms, excludeTerms} = extractQuotedTitleTerms('urgent -"Red Flag"');
    assert.equal(remaining.trim(), 'urgent');
    assert.deepEqual(includeTerms, []);
    assert.deepEqual(excludeTerms, ['red flag']);
});

test('leaves label syntax outside a quoted title for issue filtering', () => {
    const {remaining, includeTerms, excludeTerms} = extractQuotedTitleTerms(
        '"fix label:bug today" label:"needs review"',
    );
    assert.equal(remaining.trim(), 'label:"needs review"');
    assert.deepEqual(includeTerms, ['fix label:bug today']);
    assert.deepEqual(excludeTerms, []);
});

test('leaves malformed and empty quotes for the existing whitespace parser', () => {
    for (const searchText of ['"red flag"tail', '-"red flag"-c', '"red flag', '""']) {
        assert.deepEqual(extractQuotedTitleTerms(searchText), {
            remaining: searchText,
            includeTerms: [],
            excludeTerms: [],
        });
    }
    assert.deepEqual(extractQuotedTitleTerms('"   "'), {
        remaining: ' ',
        includeTerms: [],
        excludeTerms: [],
    });
});
