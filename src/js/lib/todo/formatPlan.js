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

/**
 * The items in today's plan: everything not checked off before today. Items checked off on an earlier day
 * drop out with their sub-items.
 *
 * @param {Object[]} items
 * @param {String} today YYYY-MM-DD
 * @returns {Object[]}
 */
function getPlanItems(items, today) {
    const planItems = [];
    let index = 0;
    while (index < items.length) {
        const item = items[index];
        if (item.done && item.doneAt !== today) {
            index = TodoList.getBlockEnd(items, index);
        } else {
            planItems.push(item);
            index++;
        }
    }
    return planItems;
}

/**
 * Chronos drops every character outside printable ASCII before it reads a 10am, so other characters are
 * sent as HTML entities
 *
 * @param {String} text
 * @returns {String}
 */
function encodeNonASCII(text) {
    return text.replace(/[^\x20-\x7E]/gu, character => `&#${character.codePointAt(0)};`);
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
                return isMarkdown ? child.textContent : encodeNonASCII(_.escape(child.textContent));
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
 * Formats today's plan as a 10am update for Chronos. Top-level items are numbered in priority order, sub-items
 * are indented under them, and checked items are marked [x].
 *
 * @param {Object[]} items
 * @param {Object} gitHubPriorities
 * @param {String} today
 * @param {Boolean} isMarkdown Markdown to paste, or HTML to send as a NewDot comment
 * @returns {String}
 */
function formatPlan(items, gitHubPriorities, today, isMarkdown) {
    let number = 0;
    const lines = _.map(getPlanItems(items, today), item => {
        const priority = getItemPriority(item, gitHubPriorities);
        const text = `${item.done ? '[x] ' : ''}${convertItemHTML(item.html, isMarkdown)}${priority ? ` (${priority})` : ''}`;
        if (!item.indent) {
            number++;
            return `${number}. ${text}`;
        }
        const space = isMarkdown ? ' ' : '&nbsp;';
        return `${space.repeat(4 * item.indent)}- ${text}`;
    });
    return ['10am', ...lines].join(isMarkdown ? '\n' : '<br />');
}

export {PRIORITIES, formatPlan, getItemPriority, getPlanItems, getPriorityFromLabels};
