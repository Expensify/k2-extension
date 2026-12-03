import _ from 'underscore';
import * as TodoList from '../src/js/lib/todo/todoList';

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

        expect(outline(items)).toEqual([
            ['B <b>bold</b>', 0, false],
            ['C', 1, false],
        ]);
        expect(items[0].priority).toBe('Weekly');
        expect(items[1].id).toBe(inserted.id);
    });

    test('checked items move to the Done section under their group, in the order they were finished', () => {
        let items = [
            item('PR reviews'),
            item('A', {indent: 1}),
            item('B', {indent: 1}),
            item('C', {indent: 1}),
            item('Task'),
        ];
        const order = () => _.map(items, ({html, done}) => `${done ? 'x ' : ''}${html}`);

        items = TodoList.updateItem(items, 'B', {done: true}, TODAY);
        items = TodoList.updateItem(items, 'Task', {done: true}, TODAY);
        items = TodoList.updateItem(items, 'A', {done: true}, TODAY);
        expect(order()).toEqual(['PR reviews', 'C', 'x B', 'x A', 'x Task']);
        expect(TodoList.getDoneStart(items)).toBe(2);
        expect(_.pluck(items, 'doneParentID')).toEqual([
            undefined,
            undefined,
            'PR reviews',
            'PR reviews',
            undefined,
        ]);
        expect(items[2].doneAt).toBe(TODAY);

        // Unchecking a finished review puts it back at the end of its group
        items = TodoList.updateItem(items, 'A', {done: false}, TODAY);
        expect(order()).toEqual(['PR reviews', 'C', 'A', 'x B', 'x Task']);
        expect(items[2].doneAt).toBeNull();
        expect(items[2].doneParentID).toBeUndefined();

        // Checking the group puts it where its first finished review is, with its reviews in finishing order
        items = TodoList.updateItem(items, 'PR reviews', {done: true}, TODAY);
        expect(order()).toEqual(['x PR reviews', 'x B', 'C', 'A', 'x Task']);
        expect(TodoList.getDoneStart(items)).toBe(0);
        expect(_.pluck(items, 'doneParentID')).toEqual([
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
        ]);

        // An unchecked top-level item goes back to the top of the list, with its sub-items
        items = TodoList.updateItem(items, 'Task', {done: false}, TODAY);
        items = TodoList.updateItem(items, 'PR reviews', {done: false}, TODAY);
        expect(order()).toEqual(['PR reviews', 'C', 'A', 'Task', 'x B']);
    });

    test('earlier lists are settled into the Done section, and days before today are cleared', () => {
        let items = [
            item('PR reviews'),
            item('A', {indent: 1, done: true, doneAt: TODAY}),
            item('B', {indent: 1}),
            item('Old', {done: true, doneAt: '2026-12-02'}),
            item('its note', {indent: 1}),
            item('Task'),
        ];

        items = TodoList.settleDone(items);
        expect(_.pluck(items, 'html')).toEqual(['PR reviews', 'B', 'Task', 'A', 'Old', 'its note']);

        items = TodoList.dropEarlierDone(items, TODAY);
        expect(_.pluck(items, 'html')).toEqual(['PR reviews', 'B', 'Task', 'A']);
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

        expect(outline(replaced)).toEqual([
            ['First', 0, false],
            ['its status', 1, false],
            ['Done one', 0, true],
        ]);
        expect(replaced[0].chats).toEqual([chat]);
        expect(replaced[1].auto).toBe(true);
        expect(replaced[2].doneAt).toBe(TODAY);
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
        expect(order()).toEqual(['Q', 'q', 'P', 'c', 'R']);

        items = TodoList.shiftBlock(items, 'P', true);
        expect(order()).toEqual(['P', 'c', 'Q', 'q', 'R']);

        items = TodoList.moveBlock(items, 'P', 'R');
        expect(order()).toEqual(['Q', 'q', 'P', 'c', 'R']);

        items = TodoList.moveBlock(items, 'P', null);
        expect(order()).toEqual(['Q', 'q', 'R', 'P', 'c']);

        items = TodoList.moveBlock(items, 'P', 'c');
        items = TodoList.shiftBlock(items, 'Q', true);
        expect(order()).toEqual(['Q', 'q', 'R', 'P', 'c']);

        // Moving down never carries an item into the Done section
        items = TodoList.updateItem(items, 'P', {done: true}, TODAY);
        items = TodoList.shiftBlock(items, 'R', false);
        expect(order()).toEqual(['Q', 'q', 'R', 'P', 'c']);
    });
});

describe('sanitizeHTML', () => {
    test('keeps links and basic formatting only', () => {
        const dirty =
            '<div style="x"><b>Fix</b> <a href="https://github.com/Expensify/App/pull/1" onclick="evil()">PR</a> <a href="javascript:alert(1)">bad</a><img src=x onerror=y></div>';

        expect(TodoList.sanitizeHTML(dirty)).toBe(
            '<b>Fix</b> <a href="https://github.com/Expensify/App/pull/1">PR</a> bad',
        );
    });

    test('links bare URLs with short GitHub names', () => {
        const text =
            'Review https://github.com/Expensify/Web-Expensify/pull/59249#top and https://example.com/a?b=1&amp;c=2.';

        expect(TodoList.sanitizeHTML(text)).toBe(
            'Review <a href="https://github.com/Expensify/Web-Expensify/pull/59249#top">Web-Expensify#59249</a> and ' +
                '<a href="https://example.com/a?b=1&amp;c=2">https://example.com/a?b=1&amp;c=2</a>.',
        );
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

        expect(_.pluck(items, 'html')).toEqual([
            '<a href="https://expensify.slack.com/archives/C03U7DCU4/p1796240319745769">Help Greg &lt;tags&gt;</a>',
            'Other',
            `Update ${pr}`,
        ]);
        expect(items[2].chats).toEqual([chat]);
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

        expect(outline(items)).toEqual([
            [`<a href="${url}">App#107174</a>`, 0, false],
            ['running the manual tests', 1, false],
            ['Other', 0, false],
        ]);
        expect(items[0].chats).toEqual([]);
        expect(items[1].auto).toBe(true);
        expect(items[1].chats).toEqual([{...chat, statusAt: '2026-12-03T09:05:00'}]);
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
        expect(outline(items)).toEqual([
            ['Auth PR', 0, false],
            ['addressing a comment from Ionatan', 1, false],
            ['my own note', 1, true],
            ['Next task', 0, false],
        ]);
        expect(items[0].chats).toEqual([]);

        items = TodoList.updateItem(items, items[1].id, {done: true}, TODAY);
        items = TodoList.setChatStatus(items, SESSION, 'checking CI', '2026-12-03T11:00:00');
        items = TodoList.setChatStatus(items, SESSION, 'stale summary', '2026-12-03T10:30:00');
        expect(outline(items)).toEqual([
            ['Auth PR', 0, false],
            ['checking CI', 1, false],
            ['Next task', 0, false],
            ['my own note', 1, true],
        ]);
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
        expect(states()).toEqual([
            [SESSION, 'working'],
            [SESSION, 'working'],
            ['other', undefined],
        ]);

        items = TodoList.setChatState(items, SESSION, 'needs_input', '2026-12-03T10:05:00.000000');
        expect(states()).toEqual([
            [SESSION, 'needs_input'],
            [SESSION, 'needs_input'],
            ['other', undefined],
        ]);
    });

    test('companion events link chats, set states, and add plain items', () => {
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
            {type: 'unknown'},
        ];

        events.forEach(event => {
            items = TodoList.applyCompanionEvent(items, event);
        });

        expect(outline(items)).toEqual([
            ['<a href="https://github.com/Expensify/App/issues/5">Fix it</a>', 0, false],
            ['opening a PR', 1, false],
            ['Write the <b>design doc</b>', 0, true],
            ['waiting on CI', 1, false],
        ]);
        expect(items[1].chats).toEqual([
            {
                ...chat,
                state: 'ready',
                stateAt: '2026-12-03T09:10:00',
                statusAt: '2026-12-03T09:20:00',
            },
        ]);
        expect(items[2].doneAt).toBe(TODAY);
        expect(items[2].auto).toBeUndefined();
        expect(items[3].auto).toBe(true);
    });
});
