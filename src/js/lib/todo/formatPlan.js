import _ from 'underscore';
import CONST from '../../CONST';
import * as TodoList from './todoList';

const PRIORITIES = _.keys(CONST.PRIORITY_LETTERS);

/**
 * The most urgent priority label in a list of GitHub labels
 *
 * @param {String[]} labelNames
 * @returns {String|null}
 */
function getPriorityFromLabels(labelNames) {
    return _.find(PRIORITIES, priority => _.contains(labelNames, priority)) || null;
}

/**
 * The priority the user set on the item, or else the one GitHub gives the issue or PR it links to
 *
 * @param {Object} item
 * @param {Object} gitHubPriorities Priority by lowercase GitHub URL
 * @returns {String|null}
 */
function getItemPriority(item, gitHubPriorities) {
    if (item.priority) {
        return _.contains(PRIORITIES, item.priority) ? item.priority : null;
    }
    const url = TodoList.getGitHubURL(item);
    const cached = url && gitHubPriorities[url.toLowerCase()];
    return (cached && cached.priority) || null;
}

// Typographic characters with a plain ASCII look-alike
const ASCII_LOOKALIKES = {
    '\u2018': "'",
    '\u2019': "'",
    '\u201C': '"',
    '\u201D': '"',
    '\u2013': '-',
    '\u2014': '-',
    '\u2026': '...',
    '\u00A0': ' ',
};

/**
 * Chronos drops every character outside printable ASCII before it saves a 10am, and NewDot turns HTML entities
 * back into those characters first, so the plan is written in plain ASCII: look-alikes for quotes and dashes,
 * accented letters without their accents, and nothing for other characters like emoji.
 *
 * @param {String} text
 * @returns {String}
 */
function toASCII(text) {
    return text
        .replace(
            /[\u2018\u2019\u201C\u201D\u2013\u2014\u2026\u00A0]/g,
            character => ASCII_LOOKALIKES[character],
        )
        .normalize('NFKD')
        .replace(/[^\x20-\x7E]/g, '')
        .replace(/ {2,}/g, ' ');
}

/**
 * Converts an item's HTML into NewDot comment HTML or Expensify markdown
 *
 * @param {String} html
 * @param {Boolean} isMarkdown
 * @returns {String}
 */
function convertItemHTML(html, isMarkdown) {
    const body = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html').body;
    const htmlTags = {B: 'strong', I: 'em', S: 'del', CODE: 'code'};
    const markdownMarks = {B: '*', I: '_', S: '~', CODE: '`'};
    const walk = node =>
        _.map(node.childNodes, child => {
            if (child.nodeType === 3) {
                return isMarkdown
                    ? toASCII(child.textContent)
                    : _.escape(toASCII(child.textContent));
            }
            const inner = walk(child);
            if (child.nodeName === 'A') {
                const href = child.getAttribute('href');
                if (isMarkdown) {
                    return inner === href ? href : `[${inner}](${href})`;
                }
                return `<a href="${_.escape(href)}" target="_blank" rel="noreferrer noopener">${inner}</a>`;
            }
            if (isMarkdown) {
                const mark = markdownMarks[child.nodeName] || '';
                return `${mark}${inner}${mark}`;
            }
            const tag = htmlTags[child.nodeName];
            return tag ? `<${tag}>${inner}</${tag}>` : inner;
        }).join('');
    return walk(body);
}

/**
 * Formats today's plan as a 10am update for Chronos: bulleted lists of the tasks done so far, then the tasks left
 * in priority order, with each section's tasks nested under its name. Notes on tasks and sections with nothing
 * left to do are left out.
 *
 * @param {Object[]} items
 * @param {Object} gitHubPriorities
 * @param {String} today
 * @param {Boolean} isMarkdown Markdown to paste, or HTML to send as a NewDot comment
 * @returns {String}
 */
function formatPlan(items, gitHubPriorities, today, isMarkdown) {
    const plan = TodoList.dropEarlierDone(items, today);
    const doneStart = TodoList.getDoneStart(plan);
    const describe = item => {
        const priority = getItemPriority(item, gitHubPriorities);
        return `${convertItemHTML(item.html, isMarkdown).trim()}${priority ? ` (${priority})` : ''}`;
    };
    const describeSection = html => {
        const body = new DOMParser().parseFromString(
            `<body>${TodoList.getSectionName(html)}</body>`,
            'text/html',
        ).body;
        const name = toASCII(body.textContent).trim();
        return isMarkdown ? `*${name}*` : `<strong>${_.escape(name)}</strong>`;
    };

    // Each list entry is a task, or a section with its tasks nested under it
    const writeList = entries => {
        if (isMarkdown) {
            return _.flatten(
                _.map(entries, entry => [
                    `- ${entry.text}`,
                    ..._.map(entry.children, child => `  - ${child.text}`),
                ]),
            ).join('\n');
        }
        const writeItems = list =>
            _.map(list, entry => {
                const children = entry.children.length
                    ? `<ul>${writeItems(entry.children)}</ul>`
                    : '';
                return `<li>${entry.text}${children}</li>`;
            }).join('');
        return `<ul>${writeItems(entries)}</ul>`;
    };
    const toEntry = text => ({text, children: []});

    const doneEntries = [];
    _.each(TodoList.getDoneGroups(plan), group => {
        const tasks = _.map(group.blocks, block => toEntry(describe(block[0])));
        if (group.sectionHTML) {
            doneEntries.push({text: describeSection(group.sectionHTML), children: tasks});
            return;
        }
        doneEntries.push(...tasks);
    });

    // A section's name is written just before its first task, so a section with nothing left is skipped
    let unwrittenSection = null;
    let section = null;
    const todoEntries = [];
    _.each(plan.slice(0, doneStart), (item, index) => {
        if (TodoList.isHeading(item)) {
            unwrittenSection = item.html;
            section = null;
            return;
        }
        if (!TodoList.isTask(plan, index)) {
            return;
        }
        if (!item.indent) {
            todoEntries.push(toEntry(describe(item)));
            unwrittenSection = null;
            section = null;
            return;
        }
        if (unwrittenSection) {
            section = toEntry(describeSection(unwrittenSection));
            todoEntries.push(section);
            unwrittenSection = null;
        }
        (section ? section.children : todoEntries).push(toEntry(describe(item)));
    });

    if (isMarkdown) {
        const parts = doneEntries.length
            ? ['10am', 'Done:', writeList(doneEntries), 'To do:', writeList(todoEntries)]
            : ['10am', writeList(todoEntries)];
        return parts.join('\n');
    }

    // Lists are blocks in NewDot, so the text around them needs no line break
    return doneEntries.length
        ? `10am<br />Done:${writeList(doneEntries)}To do:${writeList(todoEntries)}`
        : `10am${writeList(todoEntries)}`;
}

export {PRIORITIES, formatPlan, getItemPriority, getPriorityFromLabels};
