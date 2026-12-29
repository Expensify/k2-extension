import React, {useCallback, useLayoutEffect, useEffect, useRef, useState} from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import * as FormatPlan from '../../lib/todo/formatPlan';
import * as IssueTitle from '../../lib/issueTitle';
import * as TodoList from '../../lib/todo/todoList';
import * as Todo from '../../lib/actions/Todo';
import ChatChip from './ChatChip';
import ChatPicker from './ChatPicker';

const propTypes = {
    /** The to-do item */
    item: PropTypes.shape({
        id: PropTypes.string.isRequired,
        html: PropTypes.string.isRequired,
        done: PropTypes.bool,
        indent: PropTypes.number,
        priority: PropTypes.string,
        chats: PropTypes.arrayOf(PropTypes.object),
    }).isRequired,

    /** Whether the item is in the Done section, where items can't be added, nested, or reordered */
    isInDoneSection: PropTypes.bool,

    /** Whether this item moves with the item being dragged, as it or one of its sub-items */
    isInDraggedBlock: PropTypes.bool,

    /** Whether this item is one of several rows selected by dragging across them */
    isSelected: PropTypes.bool,

    /** Whether the AI chat companion is running, so a chat can be linked to this task */
    canLinkChats: PropTypes.bool,

    /** The IDs of the items above and below this one, for moving the keyboard focus */
    previousID: PropTypes.string,
    nextID: PropTypes.string,

    /** Priority by lowercase GitHub URL */
    gitHubPriorities: PropTypes.objectOf(PropTypes.object).isRequired,

    /** Whether this item should take the keyboard focus, and where to put the caret */
    focusRequest: PropTypes.shape({
        id: PropTypes.string,
        isAtStart: PropTypes.bool,
    }),

    /** Asks the list to focus an item after the next render */
    onRequestFocus: PropTypes.func.isRequired,

    /** The IDs of the items being dragged: one item, or the selected rows */
    draggingIDs: PropTypes.arrayOf(PropTypes.string),

    /** Called when dragging starts or ends, with the ID of the item the drag started on, or null */
    onDrag: PropTypes.func.isRequired,

    /** Shows a short message to the user */
    onNotice: PropTypes.func.isRequired,
};

const defaultProps = {
    isInDoneSection: false,
    isInDraggedBlock: false,
    isSelected: false,
    canLinkChats: false,
    previousID: null,
    nextID: null,
    focusRequest: null,
    draggingIDs: [],
};

function TodoItem(props) {
    const textRef = useRef(null);
    const saveTimer = useRef(null);

    // Whether the user changed the text since it was last saved. Only their changes are saved, so leaving a row
    // never writes back text that a newer update, such as an AI chat's status, has replaced.
    const isDirty = useRef(false);
    const [dropPosition, setDropPosition] = useState(null);
    const [isPickingChat, setIsPickingChat] = useState(false);
    const closeChatPicker = useCallback(() => setIsPickingChat(false), []);
    const {item} = props;
    const isHeading = TodoList.isHeading(item);

    // The text is edited in place, so it is only replaced from the store while the user isn't typing in it
    useLayoutEffect(() => {
        const text = textRef.current;
        if (text && document.activeElement !== text && text.innerHTML !== item.html) {
            text.innerHTML = item.html;
        }
    }, [item.html]);

    useLayoutEffect(() => {
        const text = textRef.current;
        if (!props.focusRequest || props.focusRequest.id !== item.id || !text) {
            return;
        }
        text.focus();
        const range = document.createRange();
        range.selectNodeContents(text);
        range.collapse(!!props.focusRequest.isAtStart);
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(range);
    }, [props.focusRequest, item.id]);

    useEffect(() => () => clearTimeout(saveTimer.current), []);

    function saveText() {
        clearTimeout(saveTimer.current);
        if (!isDirty.current || !textRef.current) {
            return;
        }
        isDirty.current = false;
        Todo.updateItem(item.id, {html: textRef.current.innerHTML});
    }

    function onBlur() {
        saveText();
        const text = textRef.current;
        if (text && !isDirty.current && text.innerHTML !== item.html) {
            text.innerHTML = item.html;
        }
    }

    function onKeyDown(event) {
        if (event.nativeEvent.isComposing) {
            return;
        }
        const indent = item.indent || 0;
        if (
            props.isInDoneSection &&
            (event.key === 'Enter' || event.key === 'Tab' || event.altKey)
        ) {
            event.preventDefault();
            return;
        }
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            saveText();
            // A new line under a heading starts the section's first task
            props.onRequestFocus(
                Todo.insertItem(item.id, '', isHeading ? indent + 1 : indent),
                false,
            );
        } else if (
            event.key === 'Enter' &&
            window.getSelection().rangeCount &&
            TodoList.isCaretAtStart(textRef.current, window.getSelection().getRangeAt(0))
        ) {
            // Shift+Enter with the caret at the start adds a task above this one, at its indent
            event.preventDefault();
            saveText();
            props.onRequestFocus(Todo.insertItem(props.previousID, '', indent), false);
        } else if (
            event.key === 'Backspace' &&
            textRef.current.textContent === '' &&
            !textRef.current.querySelector('a')
        ) {
            event.preventDefault();
            clearTimeout(saveTimer.current);
            Todo.deleteItem(item.id);
            props.onRequestFocus(props.previousID || props.nextID, false);
        } else if (event.key === 'Tab') {
            event.preventDefault();
            if (isHeading) {
                return;
            }
            saveText();
            Todo.updateItem(item.id, {indent: indent + (event.shiftKey ? -1 : 1)});
            props.onRequestFocus(item.id, false);
        } else if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
            event.preventDefault();
            saveText();
            Todo.shiftBlock(item.id, event.key === 'ArrowUp');
            props.onRequestFocus(item.id, false);
        } else if (event.key === 'Escape') {
            textRef.current.blur();
        }
    }

    function onPaste(event) {
        event.preventDefault();
        const html = event.clipboardData.getData('text/html');
        const text = event.clipboardData.getData('text/plain');
        if (html) {
            document.execCommand('insertHTML', false, TodoList.sanitizeHTML(html));
        } else {
            document.execCommand('insertText', false, text.replace(/\s+/g, ' '));
        }
    }

    // Links open with a click, so editing a link's text needs Alt+click to place the caret. Control+click is a
    // right-click on a Mac.
    function onMouseDown(event) {
        const link = event.target.closest('a');
        if (!link || event.button !== 0 || event.altKey || event.ctrlKey) {
            return;
        }
        event.preventDefault();
        Todo.openLink(link.getAttribute('href'));
    }

    // Right-clicking a link selects all of it, ready to copy as a Markdown link
    function onContextMenu(event) {
        const link = event.target.closest('a');
        if (!link) {
            return;
        }
        const range = document.createRange();
        range.selectNode(link);
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(range);
    }

    // Links are copied as Markdown, like [App#123](https://github.com/...), to paste into GitHub, Slack, or a chat
    function onCopy(event) {
        const selection = window.getSelection();
        const markdown =
            selection.rangeCount && TodoList.getSelectionMarkdown(selection.getRangeAt(0));
        if (!markdown) {
            return;
        }
        event.preventDefault();
        event.clipboardData.setData('text/plain', markdown);
        if (event.type === 'cut' && textRef.current.isContentEditable) {
            document.execCommand('delete');
        }
    }

    // A drag starts on the ⋮⋮ handle, or anywhere on a selected row, and moves all the selected rows
    function onDragStart(event) {
        const isOnHandle =
            event.target instanceof Element && event.target.closest('.k2-todo-handle');
        if (props.isInDoneSection || (!isOnHandle && !props.isSelected)) {
            return;
        }
        event.dataTransfer.setData('text/plain', item.id);

        // Pressing a selected row focuses its text, and nothing stays focused while rows are selected
        if (props.isSelected) {
            document.activeElement.blur();
        }

        // The image under the cursor shows every row that moves: the dragged items with their sub-items. The
        // browser takes its picture right away, so the copy can be removed on the next tick.
        const row = event.currentTarget;
        const image = document.createElement('ul');
        image.className = 'k2-todo-items k2-todo-drag-image';
        image.style.width = `${row.offsetWidth}px`;
        const heads = props.isSelected
            ? [...row.parentNode.querySelectorAll('.k2-todo-item.selected')]
            : [row];
        const movingRows = new Set();
        heads.forEach(head => {
            let blockRow = head;
            do {
                movingRows.add(blockRow);
                blockRow = blockRow.nextElementSibling;
            } while (blockRow && Number(blockRow.dataset.indent) > Number(head.dataset.indent));
        });
        _.each([...row.parentNode.children], listRow => {
            if (!movingRows.has(listRow)) {
                return;
            }
            image.appendChild(listRow.cloneNode(true));
        });
        row.closest('.k2-todo').appendChild(image);
        event.dataTransfer.setDragImage(image, 10, 10);
        setTimeout(() => image.remove());
        props.onDrag(item.id);
    }

    function onDragOver(event) {
        if (!props.draggingIDs.length || props.isInDoneSection) {
            return;
        }
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        setDropPosition(event.clientY > rect.top + rect.height / 2 ? 'after' : 'before');
    }

    function onDrop(event) {
        event.preventDefault();
        const isAfter = dropPosition === 'after';
        setDropPosition(null);
        if (!props.draggingIDs.length) {
            return;
        }
        Todo.dropRows(props.draggingIDs, item.id, isAfter);
        props.onDrag(null);
    }

    const priority = FormatPlan.getItemPriority(item, props.gitHubPriorities);
    const gitHubURL = TodoList.getGitHubURL(item);
    const issueLabel = !isHeading && IssueTitle.issueNumberLabel(gitHubURL);
    const gitHubPriority = gitHubURL && props.gitHubPriorities[gitHubURL.toLowerCase()];
    const autoLabel =
        gitHubPriority && gitHubPriority.priority
            ? `Auto (${gitHubPriority.priority} on GitHub)`
            : 'Auto';
    const priorityTitle = priority
        ? `Priority: ${priority}${item.priority ? '' : ' (from GitHub)'}`
        : 'Set a priority';

    return (
        <li
            className={`k2-todo-item${item.done ? ' done' : ''}${isHeading ? ' heading' : ''}${props.isSelected ? ' selected' : ''}${props.isInDraggedBlock ? ' dragging' : ''}${dropPosition ? ` drop-${dropPosition}` : ''}`}
            data-id={item.id}
            data-indent={item.indent || 0}
            draggable={props.isSelected}
            onDragStart={onDragStart}
            onDragEnd={() => props.onDrag(null)}
            onDragOver={onDragOver}
            onDragLeave={() => setDropPosition(null)}
            onDrop={onDrop}
        >
            <span
                className="k2-todo-handle"
                draggable={!props.isInDoneSection}
                title={props.isInDoneSection ? undefined : 'Drag to reorder'}
            >
                {props.isInDoneSection ? '' : '⋮⋮'}
            </span>
            {!isHeading && (
                <input
                    type="checkbox"
                    checked={!!item.done}
                    aria-label="Done"
                    onChange={event => Todo.updateItem(item.id, {done: event.target.checked})}
                />
            )}
            {issueLabel && <span>{issueLabel}</span>}
            <div
                ref={textRef}
                className="k2-todo-text"
                // A selected row can be dragged from anywhere, so its text can't be edited until the selection ends
                contentEditable={!props.isSelected}
                suppressContentEditableWarning
                spellCheck
                role="textbox"
                tabIndex={0}
                aria-label={isHeading ? 'Section' : 'Task'}
                onInput={() => {
                    isDirty.current = true;
                    clearTimeout(saveTimer.current);
                    saveTimer.current = setTimeout(saveText, 600);
                }}
                onBlur={onBlur}
                onKeyDown={onKeyDown}
                onPaste={onPaste}
                onMouseDown={onMouseDown}
                onContextMenu={onContextMenu}
                onCopy={onCopy}
                onCut={onCopy}
            />
            {_.map(item.chats, chat => (
                <ChatChip key={chat.session} chat={chat} onNotice={props.onNotice} />
            ))}
            {props.canLinkChats && !isHeading && !props.isInDoneSection && (
                <button
                    type="button"
                    className={`k2-todo-link-chat${isPickingChat ? ' open' : ''}`}
                    title="Link an AI chat to this task"
                    aria-expanded={isPickingChat}
                    // The picker closes on any press outside it, so this press shouldn't reopen it
                    onMouseDown={event => isPickingChat && event.stopPropagation()}
                    onClick={() => setIsPickingChat(!isPickingChat)}
                >
                    Link chat
                </button>
            )}
            {isPickingChat && <ChatPicker itemID={item.id} onClose={closeChatPicker} />}
            {!isHeading && (
                <span
                    className={`k2-todo-priority${priority ? '' : ' unset'}`}
                    title={priorityTitle}
                >
                    {priority ? (
                        <span className={`k2-todo-priority-name ${priority.toLowerCase()}`}>
                            {priority}
                        </span>
                    ) : (
                        <span className="k2-todo-priority-placeholder">Priority</span>
                    )}
                    <select
                        aria-label="Priority"
                        value={item.priority || ''}
                        onChange={event =>
                            Todo.updateItem(item.id, {priority: event.target.value || null})
                        }
                    >
                        <option value="">{autoLabel}</option>
                        {_.map(FormatPlan.PRIORITIES, option => (
                            <option key={option} value={option}>
                                {option}
                            </option>
                        ))}
                        <option value="none">No priority</option>
                    </select>
                </span>
            )}
            <button
                type="button"
                className="k2-todo-delete"
                title="Delete"
                onClick={() => Todo.deleteItem(item.id)}
            >
                ×
            </button>
        </li>
    );
}

TodoItem.propTypes = propTypes;
TodoItem.defaultProps = defaultProps;
TodoItem.displayName = 'TodoItem';

export default TodoItem;
