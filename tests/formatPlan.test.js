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

    test('lists what is done under its section, then what is left in order, without notes, in plain ASCII', () => {
        const done = {done: true, doneAt: TODAY};
        const inReviews = {doneSectionID: '# PR reviews', doneSectionHTML: '# PR reviews'};
        const items = [
            item(`Review <a href="${url}">App#107174</a> & <b>test</b>`, {priority: 'Daily'}),
            item('a working note', {indent: 1}),
            item('# PR reviews'),
            item('Reply to Ionatan’s café — “today” 🎉', {indent: 1}),
            item('deeper note', {indent: 2}),
            item('Second review left', {indent: 1}),
            item('Outside any section'),
            item('## Nothing left'),
            item('# <b>Tasks</b>'),
            item('Last task', {indent: 1}),
            item('First review', {...done, ...inReviews}),
            item('its note', {indent: 1}),
            item('Shipped this morning', done),
            item('Second review', {...done, ...inReviews}),
            item('From a deleted section', {
                ...done,
                doneSectionID: 'gone',
                doneSectionHTML: '# Old',
            }),
            item('Finished yesterday', {done: true, doneAt: '2026-12-02'}),
        ];

        expect(FormatPlan.formatPlan(items, {}, TODAY, true)).toBe(
            [
                '10am',
                'Done:',
                '[x] Shipped this morning',
                '*PR reviews*',
                '[x] First review',
                '[x] Second review',
                '*Old*',
                '[x] From a deleted section',
                'To do:',
                `1. Review [App#107174](${url}) & *test* (Daily)`,
                '2. *PR reviews*',
                '- Reply to Ionatan\'s cafe - "today"',
                '- Second review left',
                '3. Outside any section',
                '4. *Tasks*',
                '- Last task',
            ].join('\n'),
        );
        expect(FormatPlan.formatPlan(items, {}, TODAY, false).split('<br />')).toEqual([
            '10am',
            'Done:',
            '[x] Shipped this morning',
            '<strong>PR reviews</strong>',
            '[x] First review',
            '[x] Second review',
            '<strong>Old</strong>',
            '[x] From a deleted section',
            'To do:',
            `1. Review <a href="${url}" target="_blank" rel="noreferrer noopener">App#107174</a> &amp; <strong>test</strong> (Daily)`,
            '2. <strong>PR reviews</strong>',
            '- Reply to Ionatan&#x27;s cafe - &quot;today&quot;',
            '- Second review left',
            '3. Outside any section',
            '4. <strong>Tasks</strong>',
            '- Last task',
        ]);
    });

    test('a plan with nothing done yet has no section headings', () => {
        expect(FormatPlan.formatPlan([item('Only task')], {}, TODAY, true)).toBe(
            '10am\n1. Only task',
        );
    });
});
