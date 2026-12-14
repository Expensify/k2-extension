const assert = require('node:assert/strict');
const {describe, test} = require('node:test');
const {JSDOM} = require('jsdom');

const {window} = new JSDOM();
globalThis.document = window.document;
globalThis.DOMParser = window.DOMParser;
const requireSource = require('./requireSource');

const FormatPlan = requireSource('../src/js/lib/todo/formatPlan');

const TODAY = '2026-12-03';

function item(html, fields = {}) {
    return {id: html, html, done: false, indent: 0, chats: [], ...fields};
}

describe('priorities', () => {
    test('the most urgent label wins', () => {
        assert.strictEqual(FormatPlan.getPriorityFromLabels(['Bug', 'Monthly', 'Daily']), 'Daily');
        assert.strictEqual(FormatPlan.getPriorityFromLabels(['Bug']), null);
    });

    test('a priority set by the user overrides the one from GitHub', () => {
        const url = 'https://github.com/Expensify/App/pull/107174';
        const fromGitHub = {[url.toLowerCase()]: {priority: 'Weekly'}};
        const linked = item(`Review <a href="${url}#top">App#107174</a>`);

        assert.strictEqual(FormatPlan.getItemPriority(linked, fromGitHub), 'Weekly');
        assert.strictEqual(
            FormatPlan.getItemPriority({...linked, priority: 'Daily'}, fromGitHub),
            'Daily',
        );
        assert.strictEqual(
            FormatPlan.getItemPriority({...linked, priority: 'none'}, fromGitHub),
            null,
        );
        assert.strictEqual(FormatPlan.getItemPriority(item('No link'), fromGitHub), null);
    });
});

describe('formatPlan', () => {
    const url = 'https://github.com/Expensify/App/pull/107174';

    test('lists what is done under its section, then what is left in order, as bullets without notes, in plain ASCII', () => {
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

        assert.strictEqual(
            FormatPlan.formatPlan(items, {}, TODAY, true),
            [
                '10am',
                'Done:',
                '- Shipped this morning',
                '- *PR reviews*',
                '  - First review',
                '  - Second review',
                '- *Old*',
                '  - From a deleted section',
                'To do:',
                `- Review [App#107174](${url}) & *test* (Daily)`,
                '- *PR reviews*',
                '  - Reply to Ionatan\'s cafe - "today"',
                '  - Second review left',
                '- Outside any section',
                '- *Tasks*',
                '  - Last task',
            ].join('\n'),
        );
        assert.strictEqual(
            FormatPlan.formatPlan(items, {}, TODAY, false),
            [
                '10am<br />Done:<ul>',
                '<li>Shipped this morning</li>',
                '<li><strong>PR reviews</strong><ul><li>First review</li><li>Second review</li></ul></li>',
                '<li><strong>Old</strong><ul><li>From a deleted section</li></ul></li>',
                '</ul>To do:<ul>',
                `<li>Review <a href="${url}" target="_blank" rel="noreferrer noopener">App#107174</a> &amp; <strong>test</strong> (Daily)</li>`,
                '<li><strong>PR reviews</strong><ul>',
                '<li>Reply to Ionatan&#x27;s cafe - &quot;today&quot;</li><li>Second review left</li>',
                '</ul></li>',
                '<li>Outside any section</li>',
                '<li><strong>Tasks</strong><ul><li>Last task</li></ul></li>',
                '</ul>',
            ].join(''),
        );
    });

    test('a plan with nothing done yet has no section headings', () => {
        assert.strictEqual(
            FormatPlan.formatPlan([item('Only task')], {}, TODAY, true),
            '10am\n- Only task',
        );
        assert.strictEqual(
            FormatPlan.formatPlan([item('Only task')], {}, TODAY, false),
            '10am<ul><li>Only task</li></ul>',
        );
    });
});
