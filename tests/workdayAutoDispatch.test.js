const assert = require('node:assert/strict');
const {test} = require('node:test');
const requireSource = require('./requireSource');

const {default: decide} = requireSource('../src/js/lib/workdayAutoDispatch');

test('a durable batch resumes after reload and starts one follow-up per completed run', () => {
    const completed = {id: 'first', status: 'complete'};
    const batch = {active: true, last_run_id: 'first', remaining: 3};
    assert.equal(decide(completed, false, batch, false, null), 'start');
    assert.equal(decide(completed, false, batch, false, 'first'), 'wait');
    assert.equal(decide(completed, false, batch, true, null), 'wait');
    assert.equal(decide(completed, true, batch, false, null), 'wait');
    assert.equal(decide(completed, false, {...batch, remaining: 0}, false, null), 'wait');
    assert.equal(decide(completed, false, {...batch, active: false}, false, null), 'wait');
});

test('running, interrupted, stale, and failed runs never start a follow-up', () => {
    const batch = {active: true, last_run_id: 'first', remaining: 3};
    assert.equal(decide({id: 'first', status: 'running'}, false, batch, false, null), 'wait');
    assert.equal(decide({id: 'first', status: 'interrupted'}, false, batch, false, null), 'stop');
    assert.equal(decide({id: 'first', status: 'failed'}, false, batch, false, null), 'stop');
    assert.equal(decide({id: 'other', status: 'complete'}, false, batch, false, null), 'stop');
});
