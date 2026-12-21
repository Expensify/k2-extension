const assert = require('node:assert/strict');
const {test} = require('node:test');
const requireSource = require('./requireSource');

const applySavedOrder = requireSource('../src/js/lib/applySavedOrder').default;

const items = [{id: 'a'}, {id: 'b'}, {id: 'c'}];

test('keeps the given order when nothing is saved', () => {
    assert.deepEqual(applySavedOrder(items, []), items);
    assert.deepEqual(applySavedOrder(items, undefined), items);
});

test('follows the saved order', () => {
    assert.deepEqual(applySavedOrder(items, ['c', 'a', 'b']), [{id: 'c'}, {id: 'a'}, {id: 'b'}]);
});

test('keeps unknown items in front and ignores saved ids that are gone', () => {
    assert.deepEqual(applySavedOrder(items, ['c', 'gone', 'a']), [{id: 'b'}, {id: 'c'}, {id: 'a'}]);
});
