import _ from 'underscore';
import * as TodoList from './todoList';

const PRIORITIES = ['Hourly', 'Daily', 'Weekly', 'Monthly'];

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
 * Formats today's plan as a 10am update for Chronos: what is done so far, under the names of the groups it belongs
 * to, then what is left in priority order. Top-level items left to do are numbered. NewDot collapses leading
 * spaces, so the number of dashes shows how deep a sub-item is.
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
        return `${item.done ? '[x] ' : ''}${convertItemHTML(item.html, isMarkdown).trim()}${priority ? ` (${priority})` : ''}`;
    };

    let groupName = null;
    const doneLines = _.flatten(
        _.map(plan.slice(doneStart), item => {
            const line = `${'-'.repeat(item.indent + 1)} ${describe(item)}`;
            if (!item.doneParentID) {
                groupName = item.indent ? groupName : null;
                return [line];
            }
            const parent = _.findWhere(plan, {id: item.doneParentID});
            const name = convertItemHTML(
                parent ? parent.html : item.doneParentHTML,
                isMarkdown,
            ).trim();
            const lines = name === groupName ? [line] : [`- ${name}`, line];
            groupName = name;
            return lines;
        }),
    );

    let number = 0;
    const todoLines = _.map(plan.slice(0, doneStart), item => {
        if (item.indent) {
            return `${'-'.repeat(item.indent)} ${describe(item)}`;
        }
        number++;
        return `${number}. ${describe(item)}`;
    });

    const lines = doneLines.length
        ? ['10am', 'Done:', ...doneLines, 'To do:', ...todoLines]
        : ['10am', ...todoLines];
    return lines.join(isMarkdown ? '\n' : '<br />');
}

export {PRIORITIES, formatPlan, getItemPriority, getPriorityFromLabels};
