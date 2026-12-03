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
    const items = [
        item(`Review <a href="${url}">App#107174</a> & <b>test</b>`, {priority: 'Daily'}),
        item('running the manual tests', {indent: 1, auto: true}),
        item('Reply to Ionatan’s café — “today” 🎉'),
        item('deeper', {indent: 2}),
        item('Shipped this morning', {done: true, doneAt: TODAY}),
        item('Finished yesterday', {done: true, doneAt: '2026-12-02'}),
        item('its leftover sub-item', {indent: 1}),
    ];

    test('markdown numbers top-level items and indents sub-items', () => {
        expect(FormatPlan.formatPlan(items, {}, TODAY, true)).toBe(
            [
                '10am',
                `1. Review [App#107174](${url}) & *test* (Daily)`,
                '    - running the manual tests',
                '2. Reply to Ionatan\'s cafe - "today"',
                '        - deeper',
                '3. [x] Shipped this morning',
            ].join('\n'),
        );
    });

    test('NewDot HTML is plain ASCII with dashes for sub-items, since Chronos drops other characters', () => {
        expect(FormatPlan.formatPlan(items, {}, TODAY, false)).toBe(
            [
                '10am',
                `1. Review <a href="${url}" target="_blank" rel="noreferrer noopener">App#107174</a> &amp; <strong>test</strong> (Daily)`,
                '- running the manual tests',
                '2. Reply to Ionatan&#x27;s cafe - &quot;today&quot;',
                '-- deeper',
                '3. [x] Shipped this morning',
            ].join('<br />'),
        );
    });
});
