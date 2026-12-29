const assert = require('node:assert/strict');
const {test} = require('node:test');
const buildDraft = require('./requireSource')('../src/js/lib/workdayClosingDraft').default;

const url = 'https://github.com/Expensify/App/issues/1';
const issue = {url, title: 'Project', body: '', state: 'OPEN'};
const decision = {closure: {reason: 'COMPLETED'}, evidence_links: [url, `${url}#issuecomment-12`]};

test('closing text distinguishes a checked implementation list from unfinished tracker tasks', () => {
    const checked = `## Implementation issues\n- [x] ${url}2\n## Tasks\n- [ ] Add regression tests`;
    const draft = buildDraft(decision, {...issue, body: checked});
    assert.match(draft.body, /implementation checklist is complete \(1 linked\)/);
    assert.match(draft.body, /regression tests as outstanding/);
    assert.ok(draft.body.includes(`${url}#issuecomment-12`));
    assert.equal(buildDraft(decision, {...issue, body: checked.replace('[x]', '[ ]')}).body, '');
});
test('quiet BugBot with insufficient evidence gets no claim of resolution', () => {
    assert.equal(
        buildDraft(
            {...decision, closure: {reason: ''}},
            {...issue, title: '[BugBot] Slow operation'},
        ).body,
        '',
    );
});
test('a worker closing draft keeps its cited PR and reason', () => {
    const comment = 'Removed in https://github.com/Expensify/App/pull/2.';
    const draft = buildDraft({...decision, closure: {reason: 'NOT_PLANNED', comment}}, issue);
    assert.ok(draft.body.startsWith(comment));
    assert.equal(draft.reason, 'NOT_PLANNED');
});
