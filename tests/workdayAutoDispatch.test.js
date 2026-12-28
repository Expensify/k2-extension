const assert = require('node:assert/strict');
const {test} = require('node:test');
const requireSource = require('./requireSource');

const {default: decide} = requireSource('../src/js/lib/workdayAutoDispatch');

test('a completed tracked run starts only one automatic follow-up', () => {
    const completed = {id: 'first', status: 'complete'};
    assert.equal(decide(completed, false, 'first', 1, false), 'start');
    assert.equal(decide(completed, false, 'first', 0, false), 'stop');
    assert.equal(decide(completed, true, 'first', 1, false), 'stop');
    assert.equal(decide(completed, false, 'first', 1, true), 'wait');
    assert.equal(decide(completed, false, 'other', 1, false), 'stop');
    assert.equal(decide(null, false, 'first', 1, false), 'stop');
});

test('running, interrupted, and failed runs never start the follow-up', () => {
    assert.equal(decide({id: 'first', status: 'running'}, false, 'first', 1, false), 'wait');
    assert.equal(decide({id: 'first', status: 'interrupted'}, false, 'first', 1, false), 'stop');
    assert.equal(decide({id: 'first', status: 'failed'}, false, 'first', 1, false), 'stop');
});
