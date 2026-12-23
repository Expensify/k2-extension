import _ from 'underscore';

/**
 * The to-do list is a flat array of items in display order, written like a markdown checklist:
 *
 * - A line starting with # is a section heading, like `# PR reviews`. The top-level tasks below it belong to
 *   that section until the next heading.
 * - An item's `indent` (0-2) nests it under the closest earlier item with a smaller indent. Indented items are
 *   notes on their task: they move with it, are checked off in place, and stay out of the 10am.
 *
 * Checked top-level tasks move, with their notes, to the Done section at the end of the array, in the order
 * they were finished. Each keeps the ID and text of its section in `doneSectionID` and `doneSectionHTML`, so it
 * shows under that section's name in Done and goes back to that section if it is unchecked.
 *
 * Item: {id, html, done, doneAt, indent, chats, auto, priority, doneSectionID, doneSectionHTML}
 * Chat: {session, client, cwd, time, state, stateAt, statusAt, subagents, appSession}
 */

const MAX_INDENT = 3;
const HEADING = /^#{1,6}\s/;
const GITHUB_URL = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/(pull|issues)\/(\d+)/i;
const SLACK_URL = /^https:\/\/[\w.-]+\.slack\.com\/archives\/([A-Z0-9]+)\/p(\d{16})/i;

// A Markdown link like [App#123](https://github.com/...), or a bare URL
const LINK_TEXT =
    /\[((?:\\.|[^\]\\])+)\]\(((?:https?:\/\/|vscode:|mailto:)[^\s()<>"]+)\)|https?:\/\/[^\s<>"]+/g;
const SAFE_HREF = /^(https?:|vscode:|mailto:)/i;
const INLINE_TAGS = {
    B: 'b',
    STRONG: 'b',
    I: 'i',
    EM: 'i',
    S: 's',
    DEL: 's',
    STRIKE: 's',
    CODE: 'code',
};

/**
 * @param {String} text
 * @returns {String}
 */
function escapeHTML(text) {
    return text.replace(
        /[&<>"]/g,
        character => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[character],
    );
}

/**
 * @returns {String}
 */
function generateID() {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * @param {String} [html]
 * @param {Number} [indent]
 * @param {Object[]} [chats]
 * @returns {Object}
 */
function createItem(html = '', indent = 0, chats = []) {
    return {id: generateID(), html, done: false, indent, chats};
}

/**
 * @param {Object[]} items
 * @returns {Object[]}
 */
function cloneItems(items) {
    return _.map(items, item => ({...item, chats: _.map(item.chats, chat => ({...chat}))}));
}

/**
 * @param {Object} item
 * @returns {Boolean}
 */
function isHeading(item) {
    return HEADING.test(item.html);
}

/**
 * A section heading's HTML without its leading #s
 *
 * @param {String} html
 * @returns {String}
 */
function getSectionName(html) {
    return html.replace(/^#{1,6}\s*/, '');
}

/**
 * The index just past the item's sub-items
 *
 * @param {Object[]} items
 * @param {Number} index
 * @returns {Number}
 */
function getBlockEnd(items, index) {
    let end = index + 1;
    while (end < items.length && items[end].indent > items[index].indent) {
        end++;
    }
    return end;
}

/**
 * The index of the item's parent, or -1 for a top-level item
 *
 * @param {Object[]} items
 * @param {Number} index
 * @returns {Number}
 */
function getParentIndex(items, index) {
    for (let parent = index - 1; parent >= 0; parent--) {
        if (items[parent].indent < items[index].indent) {
            return parent;
        }
    }
    return -1;
}

/**
 * The index of the top-level item that the item is in the block of
 *
 * @param {Object[]} items
 * @param {Number} index
 * @returns {Number}
 */
function getTopLevelIndex(items, index) {
    let top = index;
    while (getParentIndex(items, top) !== -1) {
        top = getParentIndex(items, top);
    }
    return top;
}

/**
 * Whether the item is a task: a top-level item, or one indented directly under a section heading. Anything
 * indented under a task is a note.
 *
 * @param {Object[]} items
 * @param {Number} index
 * @returns {Boolean}
 */
function isTask(items, index) {
    if (isHeading(items[index])) {
        return false;
    }
    const parent = getParentIndex(items, index);
    return parent === -1 || isHeading(items[parent]);
}

/**
 * Where the Done section starts: the index of the first of the checked top-level blocks at the end of the list
 *
 * @param {Object[]} items
 * @returns {Number}
 */
function getDoneStart(items) {
    let start = items.length;
    while (start > 0 && items[getTopLevelIndex(items, start - 1)].done) {
        start--;
    }
    return start;
}

/**
 * The index of the section heading the item is indented under, or -1 when it isn't in a section
 *
 * @param {Object[]} items
 * @param {Number} index
 * @returns {Number}
 */
function getSectionIndex(items, index) {
    const parent = getParentIndex(items, index);
    return parent !== -1 && isHeading(items[parent]) ? parent : -1;
}

/**
 * Shifts the indent of the item at `index` and its sub-items by `shift`
 *
 * @param {Object[]} items
 * @param {Number} index
 * @param {Number} shift
 * @param {Number} [end] Just past the last item to shift, when it isn't the end of the item's block
 * @returns {Object[]}
 */
function shiftIndent(items, index, shift, end = getBlockEnd(items, index)) {
    return _.map(items, (item, position) =>
        position >= index && position < end
            ? {...item, indent: Math.max(0, Math.min(MAX_INDENT, item.indent + shift))}
            : item,
    );
}

/**
 * Splits the Done section into its blocks
 *
 * @param {Object[]} doneItems
 * @returns {Object[][]}
 */
function getBlocks(doneItems) {
    const blocks = [];
    for (let index = 0; index < doneItems.length; index = getBlockEnd(doneItems, index)) {
        blocks.push(doneItems.slice(index, getBlockEnd(doneItems, index)));
    }
    return blocks;
}

/**
 * Moves a checked task, with its notes, to the end of the Done section as a top-level task, remembering its
 * section
 *
 * @param {Object[]} items
 * @param {Number} index
 * @returns {Object[]}
 */
function moveToDone(items, index) {
    const end = getBlockEnd(items, index);
    const sectionIndex = getSectionIndex(items, index);
    const block = shiftIndent(items, index, -items[index].indent).slice(index, end);
    const head = {
        ..._.omit(block[0], 'doneSectionID', 'doneSectionHTML', 'doneParentID', 'doneParentHTML'),
        ...(sectionIndex === -1
            ? {}
            : {doneSectionID: items[sectionIndex].id, doneSectionHTML: items[sectionIndex].html}),
    };
    return [...items.slice(0, index), ...items.slice(end), head, ...block.slice(1)];
}

/**
 * Keeps section headings unchecked and top-level, and moves every checked task that isn't in the Done section
 * yet into it, such as checked tasks in a list from the companion
 *
 * @param {Object[]} items
 * @returns {Object[]}
 */
function settleDone(items) {
    const next = _.map(cloneItems(items), item =>
        isHeading(item) && (item.done || item.indent)
            ? {...item, done: false, doneAt: null, indent: 0}
            : item,
    );
    const doneStart = getDoneStart(next);
    const index = _.findIndex(
        next.slice(0, doneStart),
        (item, position) => item.done && isTask(next, position),
    );
    return index === -1 ? next : settleDone(moveToDone(next, index));
}

/**
 * The Done section's tasks grouped by section, in the order the sections appear in the list: tasks without a
 * section first, and tasks whose section was deleted last. Within a section, tasks are in the order they were
 * finished.
 *
 * @param {Object[]} items
 * @returns {Array<{sectionHTML: String|null, blocks: Object[][]}>} Each block is a task followed by its notes
 */
function getDoneGroups(items) {
    const groups = [];
    _.each(getBlocks(items.slice(getDoneStart(items))), block => {
        const sectionID = block[0].doneSectionID || null;
        const group = _.findWhere(groups, {sectionID});
        if (group) {
            group.blocks.push(block);
            return;
        }
        const heading = sectionID ? _.findWhere(items, {id: sectionID}) : null;
        let position = -1;
        if (heading) {
            position = _.indexOf(items, heading);
        } else if (sectionID) {
            position = items.length;
        }
        groups.push({
            sectionID,
            sectionHTML: heading ? heading.html : block[0].doneSectionHTML || null,
            position,
            blocks: [block],
        });
    });
    return _.map(_.sortBy(groups, 'position'), group => _.pick(group, 'sectionHTML', 'blocks'));
}

/**
 * Takes the items checked off before today out of the Done section
 *
 * @param {Object[]} items
 * @param {String} today
 * @returns {Object[]}
 */
function dropEarlierDone(items, today) {
    const doneStart = getDoneStart(items);
    const blocks = _.reject(
        getBlocks(items.slice(doneStart)),
        block => block[0].done && block[0].doneAt !== today,
    );
    return cloneItems([...items.slice(0, doneStart), ..._.flatten(blocks, true)]);
}

/**
 * Unchecks an item. A task in the Done section goes back, with its notes, to the end of its section, or above
 * the first section when it wasn't in one. A section that's no longer on the list, because it was finished or
 * deleted, comes back at the end of the list with the task in it. A note is unchecked in place.
 *
 * @param {Object[]} items
 * @param {Number} index
 * @returns {Object[]}
 */
function uncheckItem(items, index) {
    if (index < getDoneStart(items) || getParentIndex(items, index) !== -1) {
        return _.map(items, (item, position) =>
            position === index ? {...item, done: false, doneAt: null} : item,
        );
    }

    const end = getBlockEnd(items, index);
    const rest = [...items.slice(0, index), ...items.slice(end)];
    let doneStart = getDoneStart(rest);
    const {doneSectionID, doneSectionHTML} = items[index];
    let sectionIndex = doneSectionID
        ? _.findIndex(rest.slice(0, doneStart), {id: doneSectionID})
        : -1;
    if (doneSectionID && sectionIndex === -1) {
        rest.splice(doneStart, 0, {...createItem(doneSectionHTML), id: doneSectionID});
        sectionIndex = doneStart;
        doneStart++;
    }
    const firstHeading = _.findIndex(rest.slice(0, doneStart), isHeading);
    let target = firstHeading === -1 ? doneStart : firstHeading;
    let shift = 0;
    if (sectionIndex !== -1) {
        target = getBlockEnd(rest, sectionIndex);
        shift = rest[sectionIndex].indent + 1;
    }
    const block = shiftIndent(items, index, shift).slice(index, end);
    const head = {
        ..._.omit(block[0], 'doneSectionID', 'doneSectionHTML'),
        done: false,
        doneAt: null,
    };
    return [...rest.slice(0, target), head, ...block.slice(1), ...rest.slice(target)];
}

/**
 * Identifies the same issue, PR, or Slack message across URL variants like #top or ?thread_ts
 *
 * @param {String} url
 * @returns {String}
 */
function getLinkKey(url) {
    const github = url.match(GITHUB_URL);
    if (github) {
        return `github:${github[1].toLowerCase()}/${github[2].toLowerCase()}/${github[4]}`;
    }
    const slack = url.match(SLACK_URL);
    if (slack) {
        return `slack:${slack[1].toUpperCase()}/${slack[2]}`;
    }
    return `url:${url.split('#')[0].replace(/\/+$/, '')}`;
}

/**
 * @param {Object} item
 * @returns {String[]}
 */
function getItemLinks(item) {
    return _.map([...item.html.matchAll(/href="([^"]*)"/g)], match =>
        match[1].replace(/&amp;/g, '&'),
    );
}

/**
 * Whether any item links to the URL or another URL for the same issue, PR, or Slack message
 *
 * @param {Object[]} items
 * @param {String} url
 * @returns {Object|undefined} The first item that does
 */
function findItemWithLink(items, url) {
    const wanted = getLinkKey(url);
    return _.find(items, item => _.some(getItemLinks(item), href => getLinkKey(href) === wanted));
}

/**
 * The first GitHub issue or PR the item links to, without anchors or query strings
 *
 * @param {Object} item
 * @returns {String|null}
 */
function getGitHubURL(item) {
    const match = _.find(_.map(getItemLinks(item), href => href.match(GITHUB_URL)));
    return match ? match[0] : null;
}

/**
 * A short name for a GitHub link, such as App#123
 *
 * @param {String} url
 * @returns {String|null}
 */
function getGitHubShortName(url) {
    const match = url.match(GITHUB_URL);
    return match ? `${match[2]}#${match[4]}` : null;
}

/**
 * Escapes text and turns Markdown links and bare URLs in it into links, naming bare GitHub links like App#123
 *
 * @param {String} text
 * @returns {String}
 */
function linkify(text) {
    let html = '';
    let position = 0;
    _.each([...text.matchAll(LINK_TEXT)], match => {
        const url = match[2] || match[0].replace(/[.,;:!?)\]]+$/, '');
        const name = match[1] ? match[1].replace(/\\(.)/g, '$1') : getGitHubShortName(url) || url;
        html += escapeHTML(text.slice(position, match.index));
        html += `<a href="${escapeHTML(url)}">${escapeHTML(name)}</a>`;
        position = match.index + (match[2] ? match[0].length : url.length);
    });
    return html + escapeHTML(text.slice(position));
}

/**
 * @param {Element} element
 * @param {Range} range
 * @returns {Boolean} Whether the range is a caret with none of the element's text before it
 */
function isCaretAtStart(element, range) {
    if (!range.collapsed) {
        return false;
    }
    const before = document.createRange();
    before.selectNodeContents(element);
    before.setEnd(range.startContainer, range.startOffset);
    return before.toString() === '';
}

/**
 * Writes a node's text as Markdown, with its links like [App#123](https://github.com/...) and a bare URL as is
 *
 * @param {Node} node
 * @param {Object} [marks] The Markdown to wrap each formatting tag's text in, like {B: '**'}; other tags are dropped
 * @returns {String}
 */
function writeMarkdown(node, marks = {}) {
    return _.map(node.childNodes, child => {
        if (child.nodeType === 3) {
            return child.textContent;
        }
        const inner = writeMarkdown(child, marks);
        const href = child.nodeName === 'A' && child.getAttribute('href');
        if (href) {
            const url = href.replace(
                /[\s()]/g,
                character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
            );
            return inner === href ? url : `[${inner.replace(/[[\]\\]/g, '\\$&')}](${url})`;
        }
        const mark = marks[child.nodeName] || '';
        return `${mark}${inner}${mark}`;
    }).join('');
}

/**
 * Writes the selected part of a task as Markdown, with its links like [App#123](https://github.com/...), so
 * copying a link pastes as a Markdown link
 *
 * @param {Range} range
 * @returns {String|null} null when the selection has no link, so the browser copies it as usual
 */
function getSelectionMarkdown(range) {
    const container = document.createElement('div');
    container.appendChild(range.cloneContents());

    // Text selected inside a link is copied without the link around it, so it is put back
    const ancestor = range.commonAncestorContainer;
    const link = (ancestor.nodeType === 1 ? ancestor : ancestor.parentElement).closest('a');
    if (link) {
        const linkCopy = link.cloneNode(false);
        linkCopy.append(...container.childNodes);
        container.appendChild(linkCopy);
    }
    return container.querySelector('a[href]') ? writeMarkdown(container) : null;
}

/**
 * Writes rows as a Markdown checklist, with section headings as they're typed. Each row is indented by how far it
 * is indented past the least indented row, not counting a copied heading it is under.
 *
 * @param {Object[]} items
 * @param {String[]} ids
 * @returns {String}
 */
function getRowsMarkdown(items, ids) {
    const indexes = _.filter(_.range(items.length), index => _.contains(ids, items[index].id));
    const minIndent = _.min(_.map(indexes, index => items[index].indent));
    const marks = {B: '**', STRONG: '**', I: '_', EM: '_', S: '~~', DEL: '~~', CODE: '`'};
    const lines = _.map(indexes, index => {
        const item = items[index];
        const text = writeMarkdown(
            new DOMParser().parseFromString(`<body>${item.html}</body>`, 'text/html').body,
            marks,
        ).trim();
        if (isHeading(item)) {
            return text;
        }
        if (!text) {
            return null;
        }
        let depth = item.indent - minIndent;
        for (
            let parent = getParentIndex(items, index);
            parent !== -1;
            parent = getParentIndex(items, parent)
        ) {
            if (isHeading(items[parent]) && _.contains(indexes, parent)) {
                depth--;
            }
        }
        return `${'  '.repeat(Math.max(0, depth))}- [${item.done ? 'x' : ' '}] ${text}`;
    });
    return _.compact(lines).join('\n');
}

/**
 * Keeps text, safe links, and bold/italic/strikethrough/code from pasted or stored HTML, on one line
 *
 * @param {String} fragment
 * @param {Boolean} [keepsURLs] Leave URLs in the text as typed instead of making them links
 * @returns {String}
 */
function sanitizeHTML(fragment, keepsURLs = false) {
    const body = new DOMParser().parseFromString(`<body>${fragment}</body>`, 'text/html').body;
    const walk = (node, isInLink) =>
        _.map(node.childNodes, child => {
            if (child.nodeType === 3) {
                return isInLink || keepsURLs
                    ? escapeHTML(child.textContent)
                    : linkify(child.textContent);
            }
            if (child.nodeType !== 1 || child.nodeName === 'SCRIPT' || child.nodeName === 'STYLE') {
                return '';
            }
            if (child.nodeName === 'BR') {
                return ' ';
            }
            const href = child.getAttribute('href') || '';
            if (child.nodeName === 'A' && !isInLink && SAFE_HREF.test(href)) {
                // Spaces at a link's ends, like the line breaks around its text in a page's HTML, go outside it so they
                // aren't underlined
                const [, before, text, after] = walk(child, true).match(/^(\s*)([\s\S]*?)(\s*)$/);
                return `${before}<a href="${escapeHTML(href)}">${text}</a>${after}`;
            }
            const tag = INLINE_TAGS[child.nodeName];
            const inner = walk(child, isInLink);
            return tag && inner ? `<${tag}>${inner}</${tag}>` : inner;
        }).join('');
    return walk(body, false).replace(/\s+/g, ' ').trim();
}

/**
 * Writes the links of a paste from a web page, which pastes as only its text in a plain text box, as Markdown links
 * in that text. The text keeps the page's line breaks, which its HTML may only lay out with CSS.
 *
 * @param {String} html The clipboard's HTML
 * @param {String} text The clipboard's text
 * @returns {String|null} null when the HTML has no link, so the browser pastes the text as usual
 */
function getPastedMarkdown(html, text) {
    const {body} = new DOMParser().parseFromString(
        `<body>${sanitizeHTML(html, true)}</body>`,
        'text/html',
    );
    const links = body.querySelectorAll('a[href]');
    if (!links.length) {
        return null;
    }
    const plainText = text.replace(/\s+/g, ' ');
    let markdown = '';
    let position = 0;
    _.each(links, link => {
        if (!link.textContent) {
            return;
        }

        // The link's text may also appear before it, so the copies the HTML has before the link are skipped
        const before = body.ownerDocument.createRange();
        before.setStart(body, 0);
        before.setEndBefore(link);
        let index = plainText.indexOf(link.textContent);
        _.times(before.toString().split(link.textContent).length - 1, () => {
            index = plainText.indexOf(link.textContent, index + link.textContent.length);
        });
        if (index < position) {
            return;
        }
        const container = document.createElement('div');
        container.appendChild(link.cloneNode(true));
        markdown += plainText.slice(position, index) + writeMarkdown(container);
        position = index + link.textContent.length;
    });
    return (markdown + plainText.slice(position)).trim();
}

/**
 * @param {Object[]} items
 * @param {String|null} afterID Insert at the top when null
 * @param {String} html
 * @param {Number} indent
 * @returns {{items: Object[], id: String}}
 */
function insertItem(items, afterID, html, indent) {
    const next = cloneItems(items);
    const item = createItem(sanitizeHTML(html), Math.max(0, Math.min(MAX_INDENT, indent)));
    const index = afterID ? _.findIndex(next, {id: afterID}) + 1 : 0;
    next.splice(index, 0, item);
    return {items: next, id: item.id};
}

/**
 * Applies edits to one item. Checking a task moves it, with its notes, to the Done section; unchecking
 * it moves it back. Notes are checked in place, and section headings can't be checked.
 *
 * @param {Object[]} items
 * @param {String} id
 * @param {Object} changes Any of html, done, indent, priority
 * @param {String} today YYYY-MM-DD, recorded as the day the item was checked
 * @returns {Object[]}
 */
function updateItem(items, id, changes, today) {
    const next = cloneItems(items);
    const index = _.findIndex(next, {id});
    if (index === -1) {
        return next;
    }
    const item = next[index];
    if (_.has(changes, 'html')) {
        item.html = sanitizeHTML(changes.html);
    }
    if (_.has(changes, 'priority')) {
        item.priority = changes.priority;
    }
    if (_.has(changes, 'indent')) {
        item.indent = Math.max(0, Math.min(MAX_INDENT, changes.indent));
    }
    if (!_.has(changes, 'done') || !!changes.done === item.done || isHeading(item)) {
        return next;
    }

    // Like a checklist in the Notes app, a checked note moves below its unchecked siblings, and an unchecked one
    // moves back above the checked ones
    const parentIndex = getParentIndex(next, index);
    if (parentIndex !== -1 && !isHeading(next[parentIndex])) {
        item.done = !!changes.done;
        item.doneAt = changes.done ? today : null;
        const parentID = next[parentIndex].id;
        const block = next.splice(index, getBlockEnd(next, index) - index);
        const newParentIndex = _.findIndex(next, {id: parentID});
        const parentEnd = getBlockEnd(next, newParentIndex);
        const firstChecked = changes.done
            ? -1
            : _.findIndex(
                  next.slice(newParentIndex + 1, parentEnd),
                  sibling => sibling.indent === item.indent && sibling.done,
              );
        next.splice(
            firstChecked === -1 ? parentEnd : newParentIndex + 1 + firstChecked,
            0,
            ...block,
        );
        return next;
    }
    if (changes.done) {
        item.done = true;
        item.doneAt = today;
        const sectionIndex = getSectionIndex(next, index);
        const moved = settleDone(moveToDone(next, index));
        if (sectionIndex === -1) {
            return moved;
        }

        // Checking off a section's last task finishes the section, so its heading leaves the list. The section
        // still names its tasks' group in Done, and comes back if one of them is unchecked.
        const headingIndex = _.findIndex(moved, {id: next[sectionIndex].id});
        return getBlockEnd(moved, headingIndex) === headingIndex + 1
            ? _.reject(moved, {id: next[sectionIndex].id})
            : moved;
    }
    return settleDone(uncheckItem(next, index));
}

/**
 * The IDs of the unchecked items from one item to another, in list order, for a selection of rows
 *
 * @param {Object[]} items
 * @param {String} fromID
 * @param {String} toID
 * @returns {String[]}
 */
function getRangeIDs(items, fromID, toID) {
    const toDoItems = items.slice(0, getDoneStart(items));
    const from = _.findIndex(toDoItems, {id: fromID});
    const to = _.findIndex(toDoItems, {id: toID});
    if (from === -1 || to === -1) {
        return [];
    }
    return _.pluck(toDoItems.slice(Math.min(from, to), Math.max(from, to) + 1), 'id');
}

/**
 * Indents or outdents each of the listed items by `shift`, like Tab on a selection of rows. Section headings
 * stay top-level.
 *
 * @param {Object[]} items
 * @param {String[]} ids
 * @param {Number} shift
 * @returns {Object[]}
 */
function indentItems(items, ids, shift) {
    return _.map(cloneItems(items), item =>
        _.contains(ids, item.id) && !isHeading(item)
            ? {...item, indent: Math.max(0, Math.min(MAX_INDENT, item.indent + shift))}
            : item,
    );
}

/**
 * Moves an item with its sub-items so it sits just before another item, or at the end
 *
 * @param {Object[]} items
 * @param {String} id
 * @param {String|null} beforeID
 * @returns {Object[]}
 */
function moveBlock(items, id, beforeID) {
    const next = cloneItems(items);
    const from = _.findIndex(next, {id});
    if (from === -1) {
        return next;
    }
    const end = getBlockEnd(next, from);
    if (_.some(next.slice(from, end), {id: beforeID})) {
        return next;
    }
    const block = next.splice(from, end - from);
    const target = beforeID ? _.findIndex(next, {id: beforeID}) : next.length;
    next.splice(target === -1 ? next.length : target, 0, ...block);
    return next;
}

/**
 * The IDs of the listed items and their sub-items, in list order: the rows that move when they're dragged
 *
 * @param {Object[]} items
 * @param {String[]} ids
 * @returns {String[]}
 */
function getMovingIDs(items, ids) {
    const moving = new Set();
    _.each(items, (item, index) => {
        if (!_.contains(ids, item.id)) {
            return;
        }
        _.each(items.slice(index, getBlockEnd(items, index)), row => moving.add(row.id));
    });
    return _.pluck(
        _.filter(items, item => moving.has(item.id)),
        'id',
    );
}

/**
 * Moves dragged items with their sub-items to just before or after the row they were dropped on, in their order
 * and keeping their levels relative to each other. A drop on another item's sub-item counts as a drop on that
 * item, and a drop after an item lands after its sub-items, so a move never splits another item from its
 * sub-items. The first dragged item decides the level: a dragged task takes the level of the task it's dropped
 * next to, so it can move into or out of a section, and a task dropped just after a heading becomes that
 * section's first task. A dragged heading takes its section's tasks with it.
 *
 * @param {Object[]} items
 * @param {String[]} ids The dragged items, such as the rows the user selected
 * @param {String} targetID The item they were dropped on
 * @param {Boolean} isAfter Whether they were dropped on the lower half of that row
 * @returns {Object[]}
 */
function dropRows(items, ids, targetID, isAfter) {
    const movingIDs = getMovingIDs(items, ids);
    const isMoving = index => _.contains(movingIDs, items[index].id);
    const from = _.findIndex(items, {id: movingIDs[0]});
    let target = _.findIndex(items, {id: targetID});
    if (from === -1 || target === -1) {
        return cloneItems(items);
    }
    const isMovingTask = isTask(items, from);
    if (isMovingTask) {
        while (!isTask(items, target) && !isHeading(items[target])) {
            target = getParentIndex(items, target);
        }
    } else {
        while (items[target].indent > items[from].indent && getParentIndex(items, target) !== -1) {
            target = getParentIndex(items, target);
        }
    }
    if (isMoving(target)) {
        return cloneItems(items);
    }

    let before = isAfter ? getBlockEnd(items, target) : target;
    let indent = isMovingTask ? items[target].indent : items[from].indent;
    if (isMovingTask && isAfter && isHeading(items[target])) {
        before = target + 1;
        indent = items[target].indent + 1;
    }
    // The moving rows can't be where they land, so they go before the first row after that which stays put
    while (before < items.length && isMoving(before)) {
        before++;
    }
    const shift = indent - items[from].indent;
    const moved = _.map(
        _.filter(items, (item, index) => isMoving(index)),
        item => ({...item, indent: Math.max(0, Math.min(MAX_INDENT, item.indent + shift))}),
    );
    const next = cloneItems(_.filter(items, (item, index) => !isMoving(index)));
    const landing = before < items.length ? _.findIndex(next, {id: items[before].id}) : next.length;
    next.splice(landing, 0, ...cloneItems(moved));
    return next;
}

/**
 * Moves an item with its sub-items up or down past the neighboring item and that item's sub-items
 *
 * @param {Object[]} items
 * @param {String} id
 * @param {Boolean} isUp
 * @returns {Object[]}
 */
function shiftBlock(items, id, isUp) {
    const index = _.findIndex(items, {id});
    if (index === -1) {
        return cloneItems(items);
    }
    const end = getBlockEnd(items, index);
    // A section's tasks stay in their section, which they can leave by Shift+Tab or drag
    const sectionIndex = isTask(items, index) ? getSectionIndex(items, index) : -1;
    if (isUp) {
        let previous = index - 1;
        while (previous > 0 && items[previous].indent > items[index].indent) {
            previous--;
        }
        return previous < 0 || previous === sectionIndex
            ? cloneItems(items)
            : moveBlock(items, id, items[previous].id);
    }
    if (
        end >= getDoneStart(items) ||
        (sectionIndex !== -1 && end >= getBlockEnd(items, sectionIndex))
    ) {
        return cloneItems(items);
    }
    const afterNext = getBlockEnd(items, end);
    return moveBlock(items, id, afterNext < items.length ? items[afterNext].id : null);
}

/**
 * Lays out the list the way an AI agent asks: each item in the given order at the given indent, keeping all its
 * other fields, so the agent only sends IDs and indents. Items the layout leaves out, such as ones added since the
 * agent read the list, stay on top. An item is indented at most one level deeper than the one above it. Saving the
 * list then makes headings top-level and moves checked tasks to the Done section, as for any change.
 *
 * For example, the layout [B 0, A 1] on the tasks A, B makes A a note of B.
 *
 * @param {Object[]} items
 * @param {Array<{id: String, indent: Number}>} layout The whole list, first to last. Unknown IDs and repeats are
 *     ignored.
 * @returns {Object[]}
 */
function reorderItems(items, layout) {
    const placed = _.uniq(
        _.filter(layout, entry => _.some(items, {id: entry.id})),
        false,
        entry => entry.id,
    );
    const placedIDs = _.pluck(placed, 'id');
    const rows = [
        ..._.reject(items, item => _.contains(placedIDs, item.id)),
        ..._.map(placed, entry => ({..._.findWhere(items, {id: entry.id}), indent: entry.indent})),
    ];
    let previousIndent = -1;
    return cloneItems(
        _.map(rows, row => {
            const indent = Math.max(
                0,
                Math.min(MAX_INDENT, previousIndent + 1, Number(row.indent) || 0),
            );
            previousIndent = indent;
            return {...row, indent};
        }),
    );
}

/**
 * @param {Object[]} items
 * @param {String} id
 * @returns {Object[]}
 */
function deleteItem(items, id) {
    return _.reject(cloneItems(items), {id});
}

/**
 * Shows what an AI chat is doing in the indented sub-item that holds its chat link. That sub-item is created
 * under the chat's task, or under `parentID` for a chat that isn't on the list yet. Statuses are summarized in
 * parallel, so an older one that finishes last is ignored.
 *
 * @param {Object[]} items
 * @param {String} session
 * @param {String} status
 * @param {String} statusAt
 * @param {String} [parentID]
 * @param {Object} [chat] The chat to link when it isn't on the list yet
 * @returns {Object[]}
 */
function setChatStatus(items, session, status, statusAt, parentID, chat) {
    const next = cloneItems(items);
    let candidates = _.range(next.length);
    const parentIndexForNewChat = parentID ? _.findIndex(next, {id: parentID}) : -1;
    if (parentIndexForNewChat !== -1) {
        candidates = _.range(parentIndexForNewChat, getBlockEnd(next, parentIndexForNewChat));
    }
    const holderIndex = _.find(candidates, index => _.some(next[index].chats, {session}));
    const html = escapeHTML(status);

    let parentIndex = parentIndexForNewChat;
    let movingChat = chat ? {...chat, statusAt} : null;
    if (holderIndex !== undefined) {
        const holder = next[holderIndex];
        movingChat = _.findWhere(holder.chats, {session});
        if ((movingChat.statusAt || '') > statusAt) {
            return next;
        }
        movingChat.statusAt = statusAt;
        if (holder.auto) {
            holder.html = html;
            return holder.done ? updateItem(next, holder.id, {done: false}) : next;
        }
        holder.chats = _.without(holder.chats, movingChat);
        parentIndex = holderIndex;
    }
    if (parentIndex === -1 || !movingChat) {
        return next;
    }

    const indent = Math.min(MAX_INDENT, next[parentIndex].indent + 1);
    const end = getBlockEnd(next, parentIndex);
    const firstChecked = _.findIndex(
        next.slice(parentIndex + 1, end),
        sibling => sibling.indent === indent && sibling.done,
    );
    const statusItem = {...createItem(html, indent, [movingChat]), auto: true};
    next.splice(firstChecked === -1 ? end : parentIndex + 1 + firstChecked, 0, statusItem);
    return next;
}

/**
 * Adds GitHub issues and PRs from the dashboard, skipping any the list already links to. A PR goes under the first
 * of its issues that is on the list and not done yet, at the end of that issue's notes. The rest go at the top of
 * the list in the order given.
 *
 * @param {Object[]} items
 * @param {Object[]} entries Each with url, title, and for a PR, issueURLs: the issues it addresses
 * @returns {Object[]}
 */
function addAllToPlan(items, entries) {
    let next = cloneItems(items);
    let lastAddedID = null;
    _.each(entries, ({url, title, issueURLs}) => {
        if (findItemWithLink(next, url)) {
            return;
        }
        const html = `<a href="${escapeHTML(url)}">${escapeHTML(getGitHubShortName(url) || url)}</a> ${escapeHTML(title)}`;
        const toDo = next.slice(0, getDoneStart(next));
        const issue = _.find(_.map(issueURLs, issueURL => findItemWithLink(toDo, issueURL)));
        if (issue) {
            const issueIndex = _.findIndex(next, {id: issue.id});
            next = insertItem(
                next,
                next[getBlockEnd(next, issueIndex) - 1].id,
                html,
                issue.indent + 1,
            ).items;
            return;
        }

        // After the last item added at the top, and any PRs added under it
        const lastAddedIndex = _.findIndex(next, {id: lastAddedID});
        const afterID = lastAddedID ? next[getBlockEnd(next, lastAddedIndex) - 1].id : null;
        const result = insertItem(next, afterID, html, 0);
        next = result.items;
        lastAddedID = result.id;
    });
    return next;
}

/**
 * Adds a link to the top of the list, or finds the item that already links to it. A chat is linked on that
 * item, or with a status, on a sub-item saying what the chat is doing. A chat the companion matched to a task
 * without a link names the task by its ID instead.
 *
 * @param {Object[]} items
 * @param {Object} link
 * @param {String} [link.url]
 * @param {String} [link.itemID] The task to link the chat on, in place of a URL
 * @param {String} [link.title]
 * @param {Object} [link.chat]
 * @param {String} [link.status]
 * @param {String} [link.statusAt]
 * @returns {Object[]}
 */
function addLink(items, {url, itemID, title, chat, status, statusAt}) {
    const next = cloneItems(items);
    if (!itemID && !/^https?:/i.test(url)) {
        return next;
    }
    const existing = itemID ? _.findWhere(next, {id: itemID}) : findItemWithLink(next, url);

    // The task may have been deleted since the companion read the list
    if (itemID && !existing) {
        return next;
    }
    if (existing) {
        if (!chat) {
            return next;
        }
        if (status) {
            return setChatStatus(next, chat.session, status, statusAt, existing.id, chat);
        }
        if (!_.some(existing.chats, {session: chat.session})) {
            existing.chats.push(chat);
        }
        return next;
    }

    const parent = createItem(
        `<a href="${escapeHTML(url)}">${escapeHTML(title || getGitHubShortName(url) || url)}</a>`,
        0,
        chat && !status ? [chat] : [],
    );
    next.unshift(parent);
    return chat && status
        ? setChatStatus(next, chat.session, status, statusAt, parent.id, chat)
        : next;
}

/**
 * The task a chat is on: the item that holds its link, or the task above the status note that does
 *
 * @param {Object[]} items
 * @param {String} session
 * @returns {Object|undefined}
 */
function getChatTask(items, session) {
    const index = _.findIndex(items, item => _.some(item.chats, {session}));
    if (index === -1) {
        return undefined;
    }
    const parentIndex = items[index].auto ? getParentIndex(items, index) : -1;
    return items[parentIndex === -1 ? index : parentIndex];
}

/**
 * Links a chat the user picked in K2 to a task. A chat belongs to one task, so it leaves any other item it was
 * on, and a status note that only held it goes too.
 *
 * @param {Object[]} items
 * @param {String} id The task
 * @param {Object} chat A recent chat from the companion: {session, client, cwd, state, stateAt, ...}
 * @param {String} time HH:MM, shown on the chat's chip
 * @returns {Object[]}
 */
function linkChat(items, id, chat, time) {
    if (!_.some(items, {id})) {
        return cloneItems(items);
    }
    const next = _.compact(
        _.map(cloneItems(items), item => {
            if (
                item.auto &&
                item.id !== id &&
                _.isEqual(_.pluck(item.chats, 'session'), [chat.session])
            ) {
                return null;
            }
            return {...item, chats: _.reject(item.chats, {session: chat.session})};
        }),
    );
    const linked = {
        ..._.pick(chat, 'session', 'client', 'cwd', 'state', 'stateAt', 'subagents', 'appSession'),
        time,
    };
    _.findWhere(next, {id}).chats.push(
        _.omit(linked, value => value === null || value === undefined),
    );
    return next;
}

/**
 * Records whether a chat is working or waiting on the user on every link to it, unless a later event
 * already set it
 *
 * @param {Object[]} items
 * @param {String} session
 * @param {String} state working, ready, or needs_input
 * @param {String} stateAt
 * @returns {Object[]}
 */
function setChatState(items, session, state, stateAt) {
    return _.map(items, item => ({
        ...item,
        chats: _.map(item.chats, chat =>
            chat.session !== session || (chat.stateAt || '') > stateAt
                ? {...chat}
                : {...chat, state, stateAt},
        ),
    }));
}

/**
 * The link that opens a chat in the app it runs in. Terminal chats have none; a command resumes them instead.
 *
 * @param {Object} chat
 * @returns {String|null}
 */
function getChatURL(chat) {
    const session = encodeURIComponent(chat.session);
    switch (chat.client) {
        case 'claude':
        case 'opencode':
            return null;
        case 'desktop':
            // The Claude app opens its own chats by its ID for them, and imports any other Claude Code chat
            return chat.appSession
                ? `claude://code/continue?session=${encodeURIComponent(chat.appSession)}`
                : `claude://resume?session=${session}`;
        case 'codex':
            // The ChatGPT app opens Codex chats from the terminal too, since they share one local server
            return `codex://threads/${session}`;
        default:
            return `vscode://anthropic.claude-code/open?session=${session}`;
    }
}

/**
 * Sets fields on every link to a chat
 *
 * @param {Object[]} items
 * @param {String} session
 * @param {Object} fields Such as {subagents: 2}
 * @returns {Object[]}
 */
function setChatFields(items, session, fields) {
    return _.map(items, item => ({
        ...item,
        chats: _.map(item.chats, chat =>
            chat.session === session ? {...chat, ...fields} : {...chat},
        ),
    }));
}

/**
 * Applies one event from the local AI chat companion
 *
 * @param {Object[]} items
 * @param {Object} event
 * @returns {Object[]}
 */
function applyCompanionEvent(items, event) {
    const chat = event.session
        ? _.pick(event, 'session', 'client', 'cwd', 'time', 'subagents', 'appSession')
        : null;
    switch (event.type) {
        case 'link':
            return addLink(items, {...event, chat});
        case 'status':
            return setChatStatus(items, event.session, event.status, event.statusAt);
        case 'state': {
            const next = setChatState(items, event.session, event.state, event.stateAt);
            return event.appSession
                ? setChatFields(next, event.session, {appSession: event.appSession})
                : next;
        }
        case 'subagents':
            return setChatFields(items, event.session, {subagents: event.subagents});
        case 'item': {
            const item = {
                ...createItem(
                    sanitizeHTML(event.html),
                    Math.max(0, Math.min(MAX_INDENT, event.indent || 0)),
                    event.chats || [],
                ),
                done: !!event.done,
                doneAt: event.done ? event.doneAt || null : null,
                ...(event.auto ? {auto: true} : {}),
            };
            return [item, ...cloneItems(items)];
        }
        case 'reorder':
            return reorderItems(items, event.items);
        case 'replace':
            // Each item event puts its item on top, so the items are added last to first
            return _.reduceRight(
                event.items,
                (list, item) => applyCompanionEvent(list, {...item, type: 'item'}),
                [],
            );
        default:
            return cloneItems(items);
    }
}

export {
    applyCompanionEvent,
    addAllToPlan,
    addLink,
    deleteItem,
    dropRows,
    dropEarlierDone,
    escapeHTML,
    findItemWithLink,
    getChatTask,
    getChatURL,
    getDoneGroups,
    getDoneStart,
    getGitHubShortName,
    getGitHubURL,
    getRangeIDs,
    getRowsMarkdown,
    getMovingIDs,
    getSectionName,
    getPastedMarkdown,
    getSelectionMarkdown,
    indentItems,
    insertItem,
    isCaretAtStart,
    isHeading,
    isTask,
    linkChat,
    moveBlock,
    sanitizeHTML,
    setChatState,
    setChatStatus,
    settleDone,
    shiftBlock,
    updateItem,
};
