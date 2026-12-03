import _ from 'underscore';

/**
 * The to-do list is a flat array of items in display order. An item's `indent` (0-2) nests it under the
 * closest earlier item with a smaller indent, so an item and the items after it with a larger indent form
 * a block that moves together.
 *
 * Checked items move to the Done section at the end of the array, in the order they were finished. A sub-item
 * checked before its parent keeps the parent's ID in `doneParentID`, so it shows under its parent's name there
 * and goes back under that parent if it is unchecked.
 *
 * Item: {id, html, done, doneAt, indent, chats, auto, priority, doneParentID, doneParentHTML}
 * Chat: {session, client, cwd, time, state, stateAt, statusAt}
 */

const MAX_INDENT = 2;
const GITHUB_URL = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/(pull|issues)\/(\d+)/i;
const SLACK_URL = /^https:\/\/[\w.-]+\.slack\.com\/archives\/([A-Z0-9]+)\/p(\d{16})/i;
const BARE_URL = /https?:\/\/[^\s<>"]+/g;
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
 * The index just past the item's sub-items
 *
 * @param {Object[]} items
 * @param {Number} index
 * @returns {Number}
 */
function getBlockEnd(items, index) {
    let end = index + 1;
    // A finished sub-item shown under its parent's name starts its own block in the Done section
    while (
        end < items.length &&
        items[end].indent > items[index].indent &&
        !items[end].doneParentID
    ) {
        end++;
    }
    return end;
}

/**
 * The index of the item's parent, or -1 for a top-level item or a finished sub-item shown under its parent's name
 *
 * @param {Object[]} items
 * @param {Number} index
 * @returns {Number}
 */
function getParentIndex(items, index) {
    if (items[index].doneParentID) {
        return -1;
    }
    for (let parent = index - 1; parent >= 0; parent--) {
        if (items[parent].indent < items[index].indent) {
            return parent;
        }
    }
    return -1;
}

/**
 * Whether the item or one of its parents is checked
 *
 * @param {Object[]} items
 * @param {Number} index
 * @returns {Boolean}
 */
function isInCheckedBlock(items, index) {
    for (let current = index; current !== -1; current = getParentIndex(items, current)) {
        if (items[current].done) {
            return true;
        }
    }
    return false;
}

/**
 * Where the Done section starts: the index of the first of the checked blocks at the end of the list
 *
 * @param {Object[]} items
 * @returns {Number}
 */
function getDoneStart(items) {
    let start = items.length;
    while (start > 0 && isInCheckedBlock(items, start - 1)) {
        start--;
    }
    return start;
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
 * Moves a checked item, with its sub-items, into the Done section. A sub-item joins the other finished sub-items
 * of its parent. A parent goes where its first finished sub-item is, followed by its finished sub-items in the
 * order they were finished and then its unfinished ones.
 *
 * @param {Object[]} items
 * @param {Number} index
 * @returns {Object[]}
 */
function moveToDone(items, index) {
    const parentIndex = getParentIndex(items, index);
    const end = getBlockEnd(items, index);
    const [head, ...subItems] = items.slice(index, end);
    const doneHead =
        parentIndex === -1
            ? head
            : {
                  ...head,
                  doneParentID: items[parentIndex].id,
                  doneParentHTML: items[parentIndex].html,
              };

    // Measured without the item, which would otherwise count as done already when it is just above the Done section
    const rest = [...items.slice(0, index), ...items.slice(end)];
    const doneStart = getDoneStart(rest);
    const blocks = getBlocks(rest.slice(doneStart));
    const isFinishedSubItem = block => block[0].doneParentID === head.id;
    const otherBlocks = _.reject(blocks, isFinishedSubItem);
    const firstFinishedSubItem = _.findIndex(blocks, isFinishedSubItem);
    const lastWithSameParent = _.findLastIndex(
        otherBlocks,
        block => !!doneHead.doneParentID && block[0].doneParentID === doneHead.doneParentID,
    );
    let position = otherBlocks.length;
    if (firstFinishedSubItem !== -1) {
        position = firstFinishedSubItem;
    } else if (lastWithSameParent !== -1) {
        position = lastWithSameParent + 1;
    }

    const group = [
        doneHead,
        ..._.map(_.flatten(_.filter(blocks, isFinishedSubItem), true), item =>
            _.omit(item, 'doneParentID', 'doneParentHTML'),
        ),
        ...subItems,
    ];
    return [
        ...rest.slice(0, doneStart),
        ..._.flatten(otherBlocks.slice(0, position), true),
        ...group,
        ..._.flatten(otherBlocks.slice(position), true),
    ];
}

/**
 * Moves every checked item that isn't in the Done section yet into it, such as checked items in a list from an
 * older version of the extension or from the companion
 *
 * @param {Object[]} items
 * @returns {Object[]}
 */
function settleDone(items) {
    const next = cloneItems(items);
    const doneStart = getDoneStart(next);
    const index = _.findIndex(
        next.slice(0, doneStart),
        (item, position) => item.done && !isInCheckedBlock(next, getParentIndex(next, position)),
    );
    return index === -1 ? next : settleDone(moveToDone(next, index));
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
 * Unchecks an item. In the Done section it goes back under its parent, after the parent's other sub-items, or to
 * the top of the list when it has no parent left to go back to.
 *
 * @param {Object[]} items
 * @param {Number} index
 * @returns {Object[]}
 */
function uncheckItem(items, index) {
    const parentIndex = getParentIndex(items, index);
    const isUnderCheckedParent = parentIndex !== -1 && isInCheckedBlock(items, parentIndex);
    if (index < getDoneStart(items) || isUnderCheckedParent) {
        return _.map(items, (item, position) =>
            position === index ? {...item, done: false, doneAt: null} : item,
        );
    }

    const end = getBlockEnd(items, index);
    const block = items.slice(index, end);
    const rest = [...items.slice(0, index), ...items.slice(end)];
    const parentPosition = block[0].doneParentID
        ? _.findIndex(rest, {id: block[0].doneParentID})
        : -1;
    const canRejoinParent = parentPosition !== -1 && parentPosition < getDoneStart(rest);
    const indent = canRejoinParent ? rest[parentPosition].indent + 1 : 0;
    const shift = indent - block[0].indent;
    const moved = _.map(block, (item, position) => ({
        ...(position === 0 ? _.omit(item, 'doneParentID', 'doneParentHTML') : item),
        ...(position === 0 ? {done: false, doneAt: null} : {}),
        indent: Math.max(0, Math.min(MAX_INDENT, item.indent + shift)),
    }));
    const target = canRejoinParent ? getBlockEnd(rest, parentPosition) : 0;
    return [...rest.slice(0, target), ...moved, ...rest.slice(target)];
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
 * Escapes text and turns bare URLs in it into links, naming GitHub links like App#123
 *
 * @param {String} text
 * @returns {String}
 */
function linkify(text) {
    let html = '';
    let position = 0;
    _.each([...text.matchAll(BARE_URL)], match => {
        const url = match[0].replace(/[.,;:!?)\]]+$/, '');
        html += escapeHTML(text.slice(position, match.index));
        html += `<a href="${escapeHTML(url)}">${escapeHTML(getGitHubShortName(url) || url)}</a>`;
        position = match.index + url.length;
    });
    return html + escapeHTML(text.slice(position));
}

/**
 * Keeps text, safe links, and bold/italic/strikethrough/code from pasted or stored HTML, on one line
 *
 * @param {String} fragment
 * @returns {String}
 */
function sanitizeHTML(fragment) {
    const body = new DOMParser().parseFromString(`<body>${fragment}</body>`, 'text/html').body;
    const walk = (node, isInLink) =>
        _.map(node.childNodes, child => {
            if (child.nodeType === 3) {
                return isInLink ? escapeHTML(child.textContent) : linkify(child.textContent);
            }
            if (child.nodeType !== 1 || child.nodeName === 'SCRIPT' || child.nodeName === 'STYLE') {
                return '';
            }
            if (child.nodeName === 'BR') {
                return ' ';
            }
            const href = child.getAttribute('href') || '';
            if (child.nodeName === 'A' && !isInLink && SAFE_HREF.test(href)) {
                return `<a href="${escapeHTML(href)}">${walk(child, true)}</a>`;
            }
            const tag = INLINE_TAGS[child.nodeName];
            const inner = walk(child, isInLink);
            return tag && inner ? `<${tag}>${inner}</${tag}>` : inner;
        }).join('');
    return walk(body, false).replace(/\s+/g, ' ').trim();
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
 * Applies edits to one item. Checking it moves it, with its sub-items, to the Done section; unchecking it moves
 * it back.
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
    if (!_.has(changes, 'done') || !!changes.done === item.done) {
        return next;
    }
    if (changes.done) {
        item.done = true;
        item.doneAt = today;
        return settleDone(moveToDone(next, index));
    }
    return settleDone(uncheckItem(next, index));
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
    if (isUp) {
        let previous = index - 1;
        while (previous > 0 && items[previous].indent > items[index].indent) {
            previous--;
        }
        return previous < 0 ? cloneItems(items) : moveBlock(items, id, items[previous].id);
    }
    if (end >= getDoneStart(items)) {
        return cloneItems(items);
    }
    const afterNext = getBlockEnd(items, end);
    return moveBlock(items, id, afterNext < items.length ? items[afterNext].id : null);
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
 * Adds a link to the top of the list, or finds the item that already links to it. A chat is linked on that
 * item, or with a status, on a sub-item saying what the chat is doing.
 *
 * @param {Object[]} items
 * @param {Object} link
 * @param {String} link.url
 * @param {String} link.title
 * @param {Object} [link.chat]
 * @param {String} [link.status]
 * @param {String} [link.statusAt]
 * @returns {Object[]}
 */
function addLink(items, {url, title, chat, status, statusAt}) {
    const next = cloneItems(items);
    if (!/^https?:/i.test(url)) {
        return next;
    }
    const existing = findItemWithLink(next, url);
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
 * Applies one event from the local AI chat companion
 *
 * @param {Object[]} items
 * @param {Object} event
 * @returns {Object[]}
 */
function applyCompanionEvent(items, event) {
    const chat = event.session ? _.pick(event, 'session', 'client', 'cwd', 'time') : null;
    switch (event.type) {
        case 'link':
            return addLink(items, {...event, chat});
        case 'status':
            return setChatStatus(items, event.session, event.status, event.statusAt);
        case 'state':
            return setChatState(items, event.session, event.state, event.stateAt);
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
    addLink,
    deleteItem,
    dropEarlierDone,
    escapeHTML,
    findItemWithLink,
    getBlockEnd,
    getDoneStart,
    getGitHubShortName,
    getGitHubURL,
    getItemLinks,
    getLinkKey,
    insertItem,
    moveBlock,
    sanitizeHTML,
    setChatState,
    setChatStatus,
    settleDone,
    shiftBlock,
    updateItem,
};
