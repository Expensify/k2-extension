import * as FormatPlan from '../src/js/lib/todo/formatPlan';

const TODAY = '2026-12-03';

function item(html, fields = {}) {
    return {id: html, html, done: false, indent: 0, chats: [], ...fields};
}

describe('priorities', () => {
    test('the most urgent label wins', () => {
        expect(FormatPlan.getPriorityFromLabels(['Bug', 'Monthly', 'Daily'])).toBe('Daily');
        expect(FormatPlan.getPriorityFromLabels(['Bug'])).toBeNull();
    });

    test('a priority set by the user overrides the one from GitHub', () => {
        const url = 'https://github.com/Expensify/App/pull/107174';
        const fromGitHub = {[url.toLowerCase()]: {priority: 'Weekly'}};
        const linked = item(`Review <a href="${url}#top">App#107174</a>`);

        expect(FormatPlan.getItemPriority(linked, fromGitHub)).toBe('Weekly');
        expect(FormatPlan.getItemPriority({...linked, priority: 'Daily'}, fromGitHub)).toBe(
            'Daily',
        );
        expect(FormatPlan.getItemPriority({...linked, priority: 'none'}, fromGitHub)).toBeNull();
        expect(FormatPlan.getItemPriority(item('No link'), fromGitHub)).toBeNull();
    });
});

describe('formatPlan', () => {
    const url = 'https://github.com/Expensify/App/pull/107174';

    test('lists what is done under its group, then what is left in order, in plain ASCII', () => {
        const items = [
            item('PR reviews', {priority: 'Daily'}),
            item(`Review <a href="${url}">App#107174</a> & <b>test</b>`, {indent: 1}),
            item('Reply to Ionatan’s café — “today” 🎉'),
            item('deeper', {indent: 1}),
            item('even deeper', {indent: 2}),
            item('First review', {
                indent: 1,
                done: true,
                doneAt: TODAY,
                doneParentID: 'PR reviews',
            }),
            item('Second review', {
                indent: 1,
                done: true,
                doneAt: TODAY,
                doneParentID: 'PR reviews',
            }),
            item('Shipped this morning', {done: true, doneAt: TODAY}),
            item('its note', {indent: 1}),
            item('Finished yesterday', {done: true, doneAt: '2026-12-02'}),
        ];

        expect(FormatPlan.formatPlan(items, {}, TODAY, true)).toBe(
            [
                '10am',
                'Done:',
                '- PR reviews',
                '-- [x] First review',
                '-- [x] Second review',
                '- [x] Shipped this morning',
                '-- its note',
                'To do:',
                '1. PR reviews (Daily)',
                `- Review [App#107174](${url}) & *test*`,
                '2. Reply to Ionatan\'s cafe - "today"',
                '- deeper',
                '-- even deeper',
            ].join('\n'),
        );
        expect(FormatPlan.formatPlan(items, {}, TODAY, false).split('<br />').slice(0, 9)).toEqual([
            '10am',
            'Done:',
            '- PR reviews',
            '-- [x] First review',
            '-- [x] Second review',
            '- [x] Shipped this morning',
            '-- its note',
            'To do:',
            '1. PR reviews (Daily)',
        ]);
        expect(FormatPlan.formatPlan(items, {}, TODAY, false)).toContain(
            `- Review <a href="${url}" target="_blank" rel="noreferrer noopener">App#107174</a> &amp; <strong>test</strong><br />2. Reply to Ionatan&#x27;s cafe - &quot;today&quot;`,
        );
    });

    test('a plan with nothing done yet has no section headings', () => {
        expect(FormatPlan.formatPlan([item('Only task')], {}, TODAY, true)).toBe(
            '10am\n1. Only task',
        );
    });
});
