const assert = require('node:assert/strict');
const {describe, test} = require('node:test');
const {JSDOM} = require('jsdom');

const {window} = new JSDOM();
globalThis.document = window.document;
globalThis.DOMParser = window.DOMParser;
const _ = require('underscore');
const requireSource = require('./requireSource');

const TodoList = requireSource('../src/js/lib/todo/todoList');

const SESSION = '8e522fdb-8848-4b49-b6ff-a3849b15dc65';
const TODAY = '2026-12-03';

function item(html, fields = {}) {
    return {id: html, html, done: false, indent: 0, chats: [], ...fields};
}

function outline(items) {
    return _.map(items, ({html, indent, done}) => [html, indent, done]);
}

describe('editing', () => {
    test('insert, update, move, and delete', () => {
        let items = [item('A'), item('B')];

        const inserted = TodoList.insertItem(items, 'A', 'C <script>x</script>', 1);
        items = TodoList.updateItem(
            inserted.items,
            'B',
            {html: '<div>B <b>bold</b></div>', priority: 'Weekly'},
            TODAY,
        );
        items = TodoList.moveBlock(items, 'B', 'A');
        items = TodoList.deleteItem(items, 'A');

        assert.deepStrictEqual(outline(items), [
            ['B <b>bold</b>', 0, false],
            ['C', 1, false],
        ]);
        assert.strictEqual(items[0].priority, 'Weekly');
        assert.strictEqual(items[1].id, inserted.id);
    });

    test('lines starting with # are section headings, which stay unchecked and top-level', () => {
        let items = TodoList.insertItem([], null, '# PR reviews', 1).items;
        const heading = items[0].id;

        items = TodoList.updateItem(items, heading, {done: true}, TODAY);
        items = TodoList.settleDone(TodoList.updateItem(items, heading, {indent: 1}, TODAY));
        assert.deepStrictEqual(outline(items), [['# PR reviews', 0, false]]);
        assert.strictEqual(TodoList.isHeading(items[0]), true);
        assert.strictEqual(TodoList.isHeading(item('#1 priority')), false);
        assert.strictEqual(TodoList.getSectionName('## <b>PR</b> reviews'), '<b>PR</b> reviews');
    });

    test('indenting several selected rows', () => {
        let items = [
            item('# PR reviews'),
            item('A', {indent: 1}),
            item('a note', {indent: 2}),
            item('B'),
            item('C', {indent: 3}),
            item('Untouched'),
            item('Finished', {done: true}),
        ];

        // Dragging up from C to the heading selects the rows between them, and a range can't reach into Done
        assert.deepStrictEqual(TodoList.getRangeIDs(items, 'C', '# PR reviews'), [
            '# PR reviews',
            'A',
            'a note',
            'B',
            'C',
        ]);
        assert.deepStrictEqual(TodoList.getRangeIDs(items, 'B', 'Finished'), []);

        items = TodoList.indentItems(items, TodoList.getRangeIDs(items, 'C', '# PR reviews'), 1);
        assert.deepStrictEqual(outline(items), [
            ['# PR reviews', 0, false],
            ['A', 2, false],
            ['a note', 3, false],
            ['B', 1, false],
            ['C', 3, false],
            ['Untouched', 0, false],
            ['Finished', 0, true],
        ]);

        items = TodoList.indentItems(items, ['A', 'a note', 'B'], -1);
        items = TodoList.indentItems(items, ['B'], -1);
        assert.deepStrictEqual(_.pluck(items, 'indent'), [0, 1, 2, 0, 3, 0, 0]);
    });

    test('checked tasks move to Done, and show there under their section in list order', () => {
        let items = [
            item('Urgent'),
            item('# PR reviews'),
            item('A', {indent: 1}),
            item('B', {indent: 1}),
            item('B note', {indent: 2}),
            item('C', {indent: 1}),
            item('# Tasks'),
            item('Task', {indent: 1}),
            item('Later'),
        ];
        const order = () => _.map(items, ({html, done}) => `${done ? 'x ' : ''}${html}`);
        const groups = () =>
            _.map(TodoList.getDoneGroups(items), group => [
                group.sectionHTML,
                _.map(group.blocks, block => _.pluck(block, 'html')),
            ]);

        // Checking off a section's last task finishes the section, so its heading leaves the list
        items = TodoList.updateItem(items, 'B', {done: true}, TODAY);
        items = TodoList.updateItem(items, 'Task', {done: true}, TODAY);
        items = TodoList.updateItem(items, 'Urgent', {done: true}, TODAY);
        items = TodoList.updateItem(items, 'A', {done: true}, TODAY);
        items = TodoList.updateItem(items, 'Later', {done: true}, TODAY);
        assert.deepStrictEqual(order(), [
            '# PR reviews',
            'C',
            'x B',
            'B note',
            'x Task',
            'x Urgent',
            'x A',
            'x Later',
        ]);
        assert.strictEqual(TodoList.getDoneStart(items), 2);
        assert.strictEqual(items[2].doneAt, TODAY);
        assert.deepStrictEqual(_.pluck(items, 'indent'), [0, 1, 0, 1, 0, 0, 0, 0]);
        assert.deepStrictEqual(groups(), [
            [null, [['Urgent'], ['Later']]],
            ['# PR reviews', [['B', 'B note'], ['A']]],
            ['# Tasks', [['Task']]],
        ]);

        // A renamed section shows its new name, and a finished one its last name, after the others
        items = TodoList.updateItem(items, '# PR reviews', {html: '# Reviews'}, TODAY);
        assert.deepStrictEqual(_.pluck(TodoList.getDoneGroups(items), 'sectionHTML'), [
            null,
            '# Reviews',
            '# Tasks',
        ]);

        // Unchecked tasks go back to the end of their section, or above the first section without one. A task
        // from a section that's no longer on the list brings the section back at the end of the list.
        items = TodoList.updateItem(items, 'A', {done: false}, TODAY);
        items = TodoList.updateItem(items, 'Urgent', {done: false}, TODAY);
        items = TodoList.updateItem(items, 'Task', {done: false}, TODAY);
        assert.deepStrictEqual(order(), [
            'Urgent',
            '# Reviews',
            'C',
            'A',
            '# Tasks',
            'Task',
            'x B',
            'B note',
            'x Later',
        ]);
        assert.deepStrictEqual(_.pluck(items, 'indent'), [0, 0, 1, 1, 0, 1, 0, 1, 0]);
        assert.strictEqual(items[3].doneSectionID, undefined);
        assert.strictEqual(items[4].id, '# Tasks');
    });

    test('a checked note moves below its unchecked siblings, and back above them when unchecked', () => {
        let items = [
            item('Task'),
            item('a', {indent: 1}),
            item('a detail', {indent: 2}),
            item('b', {indent: 1}),
            item('c', {indent: 1}),
            item('Next'),
        ];

        items = TodoList.updateItem(items, 'a', {done: true}, TODAY);
        items = TodoList.updateItem(items, 'b', {done: true}, TODAY);
        assert.deepStrictEqual(outline(items), [
            ['Task', 0, false],
            ['c', 1, false],
            ['a', 1, true],
            ['a detail', 2, false],
            ['b', 1, true],
            ['Next', 0, false],
        ]);
        assert.strictEqual(items[2].doneAt, TODAY);
        assert.strictEqual(TodoList.getDoneStart(items), 6);

        items = TodoList.updateItem(items, 'b', {done: false}, TODAY);
        assert.deepStrictEqual(outline(items), [
            ['Task', 0, false],
            ['c', 1, false],
            ['b', 1, false],
            ['a', 1, true],
            ['a detail', 2, false],
            ['Next', 0, false],
        ]);
        assert.strictEqual(items[2].doneAt, null);

        items = TodoList.updateItem(items, 'Next', {done: true}, TODAY);
        items = TodoList.updateItem(items, 'Task', {done: true}, TODAY);
        items = TodoList.updateItem(items, 'a', {done: false}, TODAY);
        assert.deepStrictEqual(outline(items), [
            ['Next', 0, true],
            ['Task', 0, true],
            ['c', 1, false],
            ['b', 1, false],
            ['a', 1, false],
            ['a detail', 2, false],
        ]);
    });

    test('earlier lists are settled into the Done section, and days before today are cleared', () => {
        let items = [
            item('# PR reviews'),
            item('A', {indent: 1, done: true, doneAt: TODAY}),
            item('B', {indent: 1}),
            item('step', {indent: 2, done: true, doneAt: TODAY}),
            item('Old', {done: true, doneAt: '2026-12-02'}),
            item('its note', {indent: 1}),
            item('Task'),
        ];

        items = TodoList.settleDone(items);
        assert.deepStrictEqual(_.pluck(items, 'html'), [
            '# PR reviews',
            'B',
            'step',
            'Task',
            'A',
            'Old',
            'its note',
        ]);
        assert.strictEqual(items[4].doneSectionID, '# PR reviews');
        assert.strictEqual(items[5].doneSectionID, undefined);

        items = TodoList.dropEarlierDone(items, TODAY);
        assert.deepStrictEqual(_.pluck(items, 'html'), ['# PR reviews', 'B', 'step', 'Task', 'A']);
    });

    test('a PR added from the dashboard goes under its issue when the issue is on the list', () => {
        const issue = 'https://github.com/Expensify/App/issues/5';
        const finishedIssue = 'https://github.com/Expensify/App/issues/6';
        let items = [
            item('Other'),
            item(`<a href="${issue}#top">App#5</a> Fix it`),
            item('its note', {indent: 1}),
            item('Next'),
            item(`<a href="${finishedIssue}">App#6</a>`, {done: true, doneAt: TODAY}),
        ];

        items = TodoList.addAllToPlan(items, [
            {
                url: 'https://github.com/Expensify/App/pull/9',
                title: 'Fix <it>',
                issueURLs: ['https://github.com/expensify/app/issues/77', issue.toLowerCase()],
            },
        ]);
        items = TodoList.addAllToPlan(items, [
            {url: 'https://github.com/Expensify/App/pull/9#top', title: 'Again', issueURLs: []},
        ]);
        items = TodoList.addAllToPlan(items, [
            {
                url: 'https://github.com/Expensify/App/pull/10',
                title: 'Other fix',
                issueURLs: [finishedIssue],
            },
        ]);

        assert.deepStrictEqual(outline(items), [
            ['<a href="https://github.com/Expensify/App/pull/10">App#10</a> Other fix', 0, false],
            ['Other', 0, false],
            [`<a href="${issue}#top">App#5</a> Fix it`, 0, false],
            ['its note', 1, false],
            [
                '<a href="https://github.com/Expensify/App/pull/9">App#9</a> Fix &lt;it&gt;',
                1,
                false,
            ],
            ['Next', 0, false],
            [`<a href="${finishedIssue}">App#6</a>`, 0, true],
        ]);
    });

    test('adding a whole dashboard section keeps its order', () => {
        const issue = 'https://github.com/Expensify/App/issues/5';
        let items = [item('Existing'), item(`<a href="${issue}">App#5</a> Fix it`)];

        items = TodoList.addAllToPlan(items, [
            {url: 'https://github.com/Expensify/App/issues/1', title: 'First'},
            {url: 'https://github.com/Expensify/App/pull/2', title: 'Second', issueURLs: [issue]},
            {url: issue, title: 'Already there'},
            {url: 'https://github.com/Expensify/App/issues/3', title: 'Third'},
            {url: 'https://github.com/Expensify/App/pull/4', title: 'Fourth', issueURLs: [issue]},
            {
                url: 'https://github.com/Expensify/App/pull/6',
                title: 'Under First',
                issueURLs: ['https://github.com/Expensify/App/issues/1'],
            },
            {url: 'https://github.com/Expensify/App/issues/7', title: 'Last'},
        ]);

        assert.deepStrictEqual(outline(items), [
            ['<a href="https://github.com/Expensify/App/issues/1">App#1</a> First', 0, false],
            ['<a href="https://github.com/Expensify/App/pull/6">App#6</a> Under First', 1, false],
            ['<a href="https://github.com/Expensify/App/issues/3">App#3</a> Third', 0, false],
            ['<a href="https://github.com/Expensify/App/issues/7">App#7</a> Last', 0, false],
            ['Existing', 0, false],
            [`<a href="${issue}">App#5</a> Fix it`, 0, false],
            ['<a href="https://github.com/Expensify/App/pull/2">App#2</a> Second', 1, false],
            ['<a href="https://github.com/Expensify/App/pull/4">App#4</a> Fourth', 1, false],
        ]);
    });
});

describe('copying rows', () => {
    test('selected rows copy as a Markdown checklist, indented from the least indented row', () => {
        const items = [
            item('Before'),
            item('# PR reviews'),
            item('<a href="https://github.com/Expensify/App/pull/1">App#1</a> Fix <b>it</b>', {
                indent: 1,
            }),
            item('a <i>note</i> with <s>old</s> <code>code</code>', {indent: 2, done: true}),
            item('', {indent: 2}),
            item('<a href="https://example.com/a b">https://example.com/a b</a>', {indent: 1}),
            item('After'),
        ];

        assert.strictEqual(
            TodoList.getRowsMarkdown(items, _.pluck(items.slice(1, 6), 'id')),
            [
                '# PR reviews',
                '- [ ] [App#1](https://github.com/Expensify/App/pull/1) Fix **it**',
                '  - [x] a _note_ with ~~old~~ `code`',
                '- [ ] https://example.com/a%20b',
            ].join('\n'),
        );
        assert.strictEqual(
            TodoList.getRowsMarkdown(items, _.pluck(items.slice(2, 4), 'id')),
            [
                '- [ ] [App#1](https://github.com/Expensify/App/pull/1) Fix **it**',
                '  - [x] a _note_ with ~~old~~ `code`',
            ].join('\n'),
        );
    });
});

describe('replacing the list', () => {
    test('a replace event swaps in the given items, in order', () => {
        const items = [item('Old task')];
        const chat = {session: SESSION, client: 'vscode', time: '09:05'};

        const replaced = TodoList.applyCompanionEvent(items, {
            type: 'replace',
            items: [
                {html: 'First <script>x</script>', chats: [chat]},
                {html: 'its status', indent: 1, auto: true},
                {html: 'Done one', done: true, doneAt: TODAY},
            ],
        });

        assert.deepStrictEqual(outline(replaced), [
            ['First', 0, false],
            ['its status', 1, false],
            ['Done one', 0, true],
        ]);
        assert.deepStrictEqual(replaced[0].chats, [chat]);
        assert.strictEqual(replaced[1].auto, true);
        assert.strictEqual(replaced[2].doneAt, TODAY);
    });
});

describe('moving', () => {
    test('an item moves with its sub-items, past whole neighboring blocks', () => {
        let items = [
            item('P'),
            item('c', {indent: 1}),
            item('Q'),
            item('q', {indent: 1}),
            item('R'),
        ];
        const order = () => _.pluck(items, 'html');

        items = TodoList.shiftBlock(items, 'P', false);
        assert.deepStrictEqual(order(), ['Q', 'q', 'P', 'c', 'R']);

        items = TodoList.shiftBlock(items, 'P', true);
        assert.deepStrictEqual(order(), ['P', 'c', 'Q', 'q', 'R']);

        items = TodoList.moveBlock(items, 'P', 'R');
        assert.deepStrictEqual(order(), ['Q', 'q', 'P', 'c', 'R']);

        items = TodoList.moveBlock(items, 'P', null);
        assert.deepStrictEqual(order(), ['Q', 'q', 'R', 'P', 'c']);

        items = TodoList.moveBlock(items, 'P', 'c');
        items = TodoList.shiftBlock(items, 'Q', true);
        assert.deepStrictEqual(order(), ['Q', 'q', 'R', 'P', 'c']);

        // A drop next to another task lands outside that task's notes, so they stay with it
        items = [
            item('B'),
            item('b note', {indent: 1}),
            item('C'),
            item('D'),
            item('d note', {indent: 1}),
        ];
        items = TodoList.dropRows(items, ['C'], 'B', true);
        assert.deepStrictEqual(order(), ['B', 'b note', 'C', 'D', 'd note']);
        items = TodoList.dropRows(items, ['C'], 'd note', true);
        assert.deepStrictEqual(order(), ['B', 'b note', 'D', 'd note', 'C']);
        items = TodoList.dropRows(items, ['D'], 'b note', false);
        assert.deepStrictEqual(order(), ['D', 'd note', 'B', 'b note', 'C']);

        // A note can still be dropped between other notes
        items = TodoList.dropRows(items, ['d note'], 'b note', false);
        assert.deepStrictEqual(order(), ['D', 'B', 'd note', 'b note', 'C']);

        // A task dropped next to a section's task joins the section, and one dropped next to a top-level task leaves it
        items = [
            item('Triage'),
            item('triage note', {indent: 1}),
            item('# Update PRs'),
            item('PR 1', {indent: 1}),
            item('pr note', {indent: 2}),
            item('PR 2', {indent: 1}),
            item('Later'),
        ];
        items = TodoList.dropRows(items, ['Triage'], 'pr note', true);
        assert.deepStrictEqual(outline(items), [
            ['# Update PRs', 0, false],
            ['PR 1', 1, false],
            ['pr note', 2, false],
            ['Triage', 1, false],
            ['triage note', 2, false],
            ['PR 2', 1, false],
            ['Later', 0, false],
        ]);
        items = TodoList.dropRows(items, ['PR 1'], 'Later', true);
        assert.deepStrictEqual(outline(items).slice(-2), [
            ['PR 1', 0, false],
            ['pr note', 1, false],
        ]);

        // Dropped just below a heading, a task becomes the section's first task; just above it, it's outside
        items = TodoList.dropRows(items, ['Later'], '# Update PRs', true);
        items = TodoList.dropRows(items, ['PR 2'], '# Update PRs', false);
        assert.deepStrictEqual(outline(items), [
            ['PR 2', 0, false],
            ['# Update PRs', 0, false],
            ['Later', 1, false],
            ['Triage', 1, false],
            ['triage note', 2, false],
            ['PR 1', 0, false],
            ['pr note', 1, false],
        ]);

        // A dragged heading takes its section's tasks with it, and ⌥↑/⌥↓ keep a task inside its section
        items = TodoList.dropRows(items, ['# Update PRs'], 'pr note', true);
        assert.deepStrictEqual(order(), [
            'PR 2',
            'PR 1',
            'pr note',
            '# Update PRs',
            'Later',
            'Triage',
            'triage note',
        ]);
        items = TodoList.shiftBlock(items, 'Later', true);
        items = TodoList.shiftBlock(items, 'Triage', false);
        assert.deepStrictEqual(order(), [
            'PR 2',
            'PR 1',
            'pr note',
            '# Update PRs',
            'Later',
            'Triage',
            'triage note',
        ]);

        // Several selected rows move together with their notes, in order, keeping their levels relative to each other
        items = [
            item('A'),
            item('B'),
            item('b note', {indent: 1}),
            item('C'),
            item('# Section'),
            item('S1', {indent: 1}),
            item('Later'),
        ];
        items = TodoList.dropRows(items, ['B', 'C'], 'Later', true);
        assert.deepStrictEqual(outline(items), [
            ['A', 0, false],
            ['# Section', 0, false],
            ['S1', 1, false],
            ['Later', 0, false],
            ['B', 0, false],
            ['b note', 1, false],
            ['C', 0, false],
        ]);
        items = TodoList.dropRows(items, ['B', 'b note', 'C'], 'S1', true);
        assert.deepStrictEqual(outline(items), [
            ['A', 0, false],
            ['# Section', 0, false],
            ['S1', 1, false],
            ['B', 1, false],
            ['b note', 2, false],
            ['C', 1, false],
            ['Later', 0, false],
        ]);

        // A drop on one of the moving rows, or right next to them, leaves the list as it is
        assert.deepStrictEqual(TodoList.dropRows(items, ['B', 'C'], 'b note', true), items);
        assert.deepStrictEqual(TodoList.dropRows(items, ['B', 'C'], 'S1', true), items);

        // Moving down never carries an item into the Done section
        items = [item('Q'), item('q', {indent: 1}), item('R'), item('P'), item('c', {indent: 1})];
        items = TodoList.updateItem(items, 'P', {done: true}, TODAY);
        items = TodoList.shiftBlock(items, 'R', false);
        assert.deepStrictEqual(order(), ['Q', 'q', 'R', 'P', 'c']);
    });

    test('a reorder event lays out every item in the given order and indents, keeping their fields', () => {
        const chat = {session: SESSION, client: 'vscode', time: '09:05'};
        const items = [
            item('A', {priority: 'Daily', chats: [chat]}),
            item('a note', {indent: 1}),
            item('B'),
            item('# PR reviews'),
            item('R1', {indent: 1}),
            item('r1 status', {indent: 2, auto: true}),
            item('R2', {indent: 1}),
            item('C'),
            item('Done', {done: true, doneAt: TODAY}),
        ];

        const reordered = TodoList.applyCompanionEvent(items, {
            type: 'reorder',
            items: [
                {id: '# PR reviews', indent: 0},
                {id: 'R2', indent: 1},
                {id: 'a note', indent: 2},
                {id: 'B', indent: 1},
                {id: 'A', indent: 0},
                {id: 'R1', indent: 0},
                {id: 'r1 status', indent: 1},
                {id: 'C', indent: 0},
                {id: 'Done', indent: 0},
            ],
        });

        assert.deepStrictEqual(outline(reordered), [
            ['# PR reviews', 0, false],
            ['R2', 1, false],
            ['a note', 2, false],
            ['B', 1, false],
            ['A', 0, false],
            ['R1', 0, false],
            ['r1 status', 1, false],
            ['C', 0, false],
            ['Done', 0, true],
        ]);
        assert.deepStrictEqual(_.findWhere(reordered, {id: 'A'}), items[0]);
        assert.deepStrictEqual(_.findWhere(reordered, {id: 'r1 status'}), {...items[5], indent: 1});
    });

    test('a reorder event keeps items it leaves out on top and fixes impossible indents', () => {
        const items = [
            item('New'),
            item('A'),
            item('B'),
            item('# Section'),
            item('T', {indent: 1}),
        ];

        const reordered = TodoList.applyCompanionEvent(items, {
            type: 'reorder',
            items: [
                {id: 'A', indent: 2},
                {id: 'missing', indent: 0},
                {id: 'B', indent: 5},
                {id: 'B', indent: 0},
                {id: '# Section', indent: 0},
                {id: 'T', indent: 1},
            ],
        });

        assert.deepStrictEqual(outline(reordered), [
            ['New', 0, false],
            ['A', 1, false],
            ['B', 2, false],
            ['# Section', 0, false],
            ['T', 1, false],
        ]);
    });
});

describe('sanitizeHTML', () => {
    test('keeps links and basic formatting only', () => {
        const dirty =
            '<div style="x"><b>Fix</b> <a href="https://github.com/Expensify/App/pull/1" onclick="evil()">PR</a> <a href="javascript:alert(1)">bad</a><img src=x onerror=y></div>';

        assert.strictEqual(
            TodoList.sanitizeHTML(dirty),
            '<b>Fix</b> <a href="https://github.com/Expensify/App/pull/1">PR</a> bad',
        );
    });

    test('links bare URLs with short GitHub names', () => {
        const text =
            'Review https://github.com/Expensify/Web-Expensify/pull/59249#top and https://example.com/a?b=1&amp;c=2.';

        assert.strictEqual(
            TodoList.sanitizeHTML(text),
            'Review <a href="https://github.com/Expensify/Web-Expensify/pull/59249#top">Web-Expensify#59249</a> and ' +
                '<a href="https://example.com/a?b=1&amp;c=2">https://example.com/a?b=1&amp;c=2</a>.',
        );
    });

    test('links Markdown links with their text', () => {
        const text =
            'Review [App#123 \\[draft\\]](https://github.com/Expensify/App/pull/123) and [x](javascript:alert(1))';

        assert.strictEqual(
            TodoList.sanitizeHTML(text),
            'Review <a href="https://github.com/Expensify/App/pull/123">App#123 [draft]</a> and [x](javascript:alert(1))',
        );
    });
});

describe('getSelectionMarkdown', () => {
    function select(html, getRange) {
        const text = document.createElement('div');
        text.innerHTML = html;
        const range = document.createRange();
        getRange(range, text);
        return range;
    }

    test('writes a selected link as a Markdown link', () => {
        const range = select(
            'Review <a href="https://github.com/Expensify/App/pull/123">App#123 [draft]</a> today',
            (selection, text) => selection.selectNode(text.querySelector('a')),
        );

        assert.strictEqual(
            TodoList.getSelectionMarkdown(range),
            '[App#123 \\[draft\\]](https://github.com/Expensify/App/pull/123)',
        );
    });

    test('writes the links in a selected task as Markdown, and the rest as plain text', () => {
        const range = select(
            '<b>Fix</b> <a href="https://example.com/a (b)">https://example.com/a (b)</a> then <a href="https://example.com/c">C</a>',
            (selection, text) => selection.selectNodeContents(text),
        );

        assert.strictEqual(
            TodoList.getSelectionMarkdown(range),
            'Fix https://example.com/a%20%28b%29 then [C](https://example.com/c)',
        );
    });

    test('keeps the link of text selected inside it', () => {
        const range = select('<a href="https://example.com/c">Check C</a>', (selection, text) => {
            selection.setStart(text.querySelector('a').firstChild, 6);
            selection.setEnd(text.querySelector('a').firstChild, 7);
        });

        assert.strictEqual(TodoList.getSelectionMarkdown(range), '[C](https://example.com/c)');
    });

    test('leaves a selection without links to the browser', () => {
        const range = select('<b>Fix</b> it', (selection, text) =>
            selection.selectNodeContents(text),
        );

        assert.strictEqual(TodoList.getSelectionMarkdown(range), null);
    });
});

describe('getPastedMarkdown', () => {
    test('a link copied from a web page', () => {
        const html =
            '<meta charset=\'utf-8\'><a href="https://github.com/Expensify/App/pull/109859#top" class="title" style="color: red">Keep [violation] expenses selected</a>';

        const markdown = TodoList.getPastedMarkdown(html, 'Keep [violation] expenses selected');

        assert.strictEqual(
            markdown,
            '[Keep \\[violation\\] expenses selected](https://github.com/Expensify/App/pull/109859#top)',
        );
        assert.strictEqual(
            TodoList.insertItem([], null, TodoList.escapeHTML(markdown), 0).items[0].html,
            '<a href="https://github.com/Expensify/App/pull/109859#top">Keep [violation] expenses selected</a>',
        );

        // Words the link shares with the plain text before it stay plain
        assert.strictEqual(
            TodoList.getPastedMarkdown(
                'Run the test, then read the <a href="https://example.com/doc">test</a> doc',
                'Run the test, then read the test doc',
            ),
            'Run the test, then read the [test](https://example.com/doc) doc',
        );

        // A bare URL before the link isn't read by its short name
        assert.strictEqual(
            TodoList.getPastedMarkdown(
                'https://github.com/Expensify/App/pull/5 then <a href="https://example.com/doc">#5</a>',
                'https://github.com/Expensify/App/pull/5 then #5',
            ),
            'https://github.com/Expensify/App/pull/5 then [#5](https://example.com/doc)',
        );
    });

    test('a row selected across lines the page lays out with CSS, with an image link and an email link', () => {
        const html =
            '<a href="https://github.com/Expensify/App/pull/1"><img src="avatar.png"></a>' +
            '<a href="https://github.com/Expensify/App/pull/1">\n  <span>Fix bug</span>\n</a>' +
            '<span>#1</span><span>opened by <a href="mailto:author@example.com">Author</a></span>' +
            '<span>see https://example.com/a</span>';

        const markdown = TodoList.getPastedMarkdown(
            html,
            'Fix bug\n#1\nopened by Author\nsee https://example.com/a',
        );

        assert.strictEqual(
            markdown,
            '[Fix bug](https://github.com/Expensify/App/pull/1) #1 opened by [Author](mailto:author@example.com) see https://example.com/a',
        );
        assert.strictEqual(
            TodoList.insertItem([], null, TodoList.escapeHTML(markdown), 0).items[0].html,
            '<a href="https://github.com/Expensify/App/pull/1">Fix bug</a> #1 opened by <a href="mailto:author@example.com">Author</a> ' +
                'see <a href="https://example.com/a">https://example.com/a</a>',
        );
    });

    test('text without a link', () => {
        assert.strictEqual(TodoList.getPastedMarkdown('<b>Fix</b> it', 'Fix it'), null);
        assert.strictEqual(TodoList.getPastedMarkdown('', ''), null);
    });
});

describe('isCaretAtStart', () => {
    test('the caret is at the start only before all of the text, including inside a leading link', () => {
        const text = document.createElement('div');
        text.innerHTML = '<a href="https://example.com/c">Check C</a> today';
        const link = text.querySelector('a');
        const at = (node, offset, endOffset = offset) => {
            const range = document.createRange();
            range.setStart(node, offset);
            range.setEnd(node, endOffset);
            return TodoList.isCaretAtStart(text, range);
        };

        assert.strictEqual(at(text, 0), true);
        assert.strictEqual(at(link.firstChild, 0), true);
        assert.strictEqual(at(link.firstChild, 1), false);
        assert.strictEqual(at(text.lastChild, 0), false);
        assert.strictEqual(at(link.firstChild, 0, 5), false);
    });
});

describe('AI chat links', () => {
    const chat = {session: SESSION, client: 'vscode', cwd: '/repo', time: '09:05'};

    test('a new link goes to the top, an unsafe one is skipped, and a link already on the list gets the chat once', () => {
        const pr =
            '<a href="https://github.com/Expensify/Web-Expensify/pull/59249#top">Web-E#59249</a>';
        let items = [item('Other'), item(`Update ${pr}`)];
        const url = 'https://github.com/Expensify/Web-Expensify/pull/59249';

        items = TodoList.addLink(items, {url, title: 'unused', chat});
        items = TodoList.addLink(items, {url, title: 'unused', chat: {...chat, time: '10:00'}});
        items = TodoList.addLink(items, {url: 'data:text/html,bad', title: 'bad'});
        items = TodoList.addLink(items, {
            url: 'https://expensify.slack.com/archives/C03U7DCU4/p1796240319745769',
            title: 'Help Greg <tags>',
        });

        assert.deepStrictEqual(_.pluck(items, 'html'), [
            '<a href="https://expensify.slack.com/archives/C03U7DCU4/p1796240319745769">Help Greg &lt;tags&gt;</a>',
            'Other',
            `Update ${pr}`,
        ]);
        assert.deepStrictEqual(items[2].chats, [chat]);
    });

    test('a chat matched to a task without a link', () => {
        let items = [item('Other'), item('Check GH notifications')];

        items = TodoList.applyCompanionEvent(items, {
            type: 'link',
            itemID: 'Check GH notifications',
            ...chat,
            status: 'triaging GitHub notifications',
            statusAt: '2026-12-04T07:30:00',
        });
        assert.deepStrictEqual(outline(items), [
            ['Other', 0, false],
            ['Check GH notifications', 0, false],
            ['triaging GitHub notifications', 1, false],
        ]);
        assert.deepStrictEqual(items[2].chats, [{...chat, statusAt: '2026-12-04T07:30:00'}]);

        // A task deleted before the event arrives isn't added back
        const unchanged = TodoList.applyCompanionEvent(items, {
            type: 'link',
            itemID: 'Deleted',
            ...chat,
        });
        assert.deepStrictEqual(outline(unchanged), outline(items));
    });

    test('a new link with a status puts the chat on a status sub-item', () => {
        const url = 'https://github.com/Expensify/App/pull/107174';

        const items = TodoList.addLink([item('Other')], {
            url,
            title: '',
            chat,
            status: 'running the manual tests',
            statusAt: '2026-12-03T09:05:00',
        });

        assert.deepStrictEqual(outline(items), [
            [`<a href="${url}">App#107174</a>`, 0, false],
            ['running the manual tests', 1, false],
            ['Other', 0, false],
        ]);
        assert.deepStrictEqual(items[0].chats, []);
        assert.strictEqual(items[1].auto, true);
        assert.deepStrictEqual(items[1].chats, [{...chat, statusAt: '2026-12-03T09:05:00'}]);
    });

    test('later prompts update the status sub-item, ignoring older summaries', () => {
        let items = [
            item('Auth PR', {chats: [chat]}),
            item('my own note', {indent: 1, done: true}),
            item('Next task'),
        ];

        items = TodoList.setChatStatus(
            items,
            'unlinked-session',
            'unlinked chat',
            '2026-12-03T09:30:00',
        );
        items = TodoList.setChatStatus(
            items,
            SESSION,
            'addressing a comment from Ionatan',
            '2026-12-03T10:00:00',
        );
        assert.deepStrictEqual(outline(items), [
            ['Auth PR', 0, false],
            ['addressing a comment from Ionatan', 1, false],
            ['my own note', 1, true],
            ['Next task', 0, false],
        ]);
        assert.deepStrictEqual(items[0].chats, []);

        items = TodoList.updateItem(items, items[1].id, {done: true}, TODAY);
        items = TodoList.setChatStatus(items, SESSION, 'checking CI', '2026-12-03T11:00:00');
        items = TodoList.setChatStatus(items, SESSION, 'stale summary', '2026-12-03T10:30:00');
        assert.deepStrictEqual(outline(items), [
            ['Auth PR', 0, false],
            ['checking CI', 1, false],
            ['my own note', 1, true],
            ['Next task', 0, false],
        ]);
    });

    test('linking a chat from K2 moves it to the task, dropping the status note it leaves empty', () => {
        const other = {session: 'other', client: 'claude', time: '08:00'};
        let items = [
            item('Slack ask'),
            item('creating an issue', {indent: 1, auto: true, chats: [chat]}),
            item('Issue', {chats: [other]}),
            item('my note', {indent: 1, chats: [chat]}),
        ];

        items = TodoList.linkChat(
            items,
            'Issue',
            {
                ...chat,
                title: 'iPad selection issue',
                state: 'working',
                stateAt: '2026-12-03T09:10:00',
                subagents: 2,
                appSession: 'local_96be4341',
                lastActive: '2026-12-03T09:10:00',
            },
            '14:30',
        );
        items = TodoList.linkChat(items, 'missing', other, '14:31');

        assert.deepStrictEqual(outline(items), [
            ['Slack ask', 0, false],
            ['Issue', 0, false],
            ['my note', 1, false],
        ]);
        assert.deepStrictEqual(items[1].chats, [
            other,
            {
                ...chat,
                time: '14:30',
                state: 'working',
                stateAt: '2026-12-03T09:10:00',
                subagents: 2,
                appSession: 'local_96be4341',
            },
        ]);
        assert.deepStrictEqual(items[2].chats, []);
        assert.strictEqual(TodoList.getChatTask(items, SESSION).id, 'Issue');
        assert.strictEqual(TodoList.getChatTask(items, 'nowhere'), undefined);
        assert.strictEqual(
            TodoList.getChatTask(
                [item('Task'), item('its status', {indent: 1, auto: true, chats: [chat]})],
                SESSION,
            ).id,
            'Task',
        );
    });

    test('state applies to every link of the chat unless a newer state was set', () => {
        let items = [
            item('A', {chats: [chat]}),
            item('B', {chats: [chat, {session: 'other', time: '08:00'}]}),
        ];
        const states = () =>
            _.flatten(
                _.map(items, ({chats}) => _.map(chats, ({session, state}) => [session, state])),
                true,
            );

        items = TodoList.setChatState(items, SESSION, 'working', '2026-12-03T10:00:00.000002');
        items = TodoList.setChatState(items, SESSION, 'ready', '2026-12-03T10:00:00.000001');
        assert.deepStrictEqual(states(), [
            [SESSION, 'working'],
            [SESSION, 'working'],
            ['other', undefined],
        ]);

        items = TodoList.setChatState(items, SESSION, 'needs_input', '2026-12-03T10:05:00.000000');
        assert.deepStrictEqual(states(), [
            [SESSION, 'needs_input'],
            [SESSION, 'needs_input'],
            ['other', undefined],
        ]);
    });

    test('companion events link chats, set states and subagent counts, and add plain items', () => {
        let items = [];
        const events = [
            {type: 'item', html: 'waiting on CI', indent: 1, auto: true},
            {type: 'item', html: 'Write the <b>design doc</b>', done: true, doneAt: TODAY},
            {
                type: 'link',
                url: 'https://github.com/Expensify/App/issues/5',
                title: 'Fix it',
                ...chat,
                status: 'reproducing the bug',
                statusAt: '2026-12-03T09:00:00',
            },
            {type: 'state', session: SESSION, state: 'ready', stateAt: '2026-12-03T09:10:00'},
            {
                type: 'status',
                session: SESSION,
                status: 'opening a PR',
                statusAt: '2026-12-03T09:20:00',
            },
            {type: 'subagents', session: SESSION, subagents: 2},
            {type: 'subagents', session: 'other', subagents: 5},
            {
                type: 'state',
                session: SESSION,
                state: 'working',
                stateAt: '2026-12-03T09:30:00',
                appSession: 'local_96be4341',
            },
            {type: 'unknown'},
        ];

        events.forEach(event => {
            items = TodoList.applyCompanionEvent(items, event);
        });

        assert.deepStrictEqual(outline(items), [
            ['<a href="https://github.com/Expensify/App/issues/5">Fix it</a>', 0, false],
            ['opening a PR', 1, false],
            ['Write the <b>design doc</b>', 0, true],
            ['waiting on CI', 1, false],
        ]);
        assert.deepStrictEqual(items[1].chats, [
            {
                ...chat,
                state: 'working',
                stateAt: '2026-12-03T09:30:00',
                statusAt: '2026-12-03T09:20:00',
                subagents: 2,
                appSession: 'local_96be4341',
            },
        ]);
        assert.strictEqual(items[2].doneAt, TODAY);
        assert.strictEqual(items[2].auto, undefined);
        assert.strictEqual(items[3].auto, true);
    });

    test('chat links open the app each chat runs in', () => {
        assert.strictEqual(
            TodoList.getChatURL(chat),
            `vscode://anthropic.claude-code/open?session=${SESSION}`,
        );
        assert.strictEqual(TodoList.getChatURL({...chat, client: 'claude'}), null);
        assert.strictEqual(TodoList.getChatURL({...chat, client: 'opencode'}), null);
        assert.strictEqual(
            TodoList.getChatURL({...chat, client: 'desktop', appSession: 'local_96be4341'}),
            'claude://code/continue?session=local_96be4341',
        );
        assert.strictEqual(
            TodoList.getChatURL({...chat, client: 'desktop'}),
            `claude://resume?session=${SESSION}`,
        );
        assert.strictEqual(
            TodoList.getChatURL({...chat, client: 'codex'}),
            `codex://threads/${SESSION}`,
        );
    });
});
