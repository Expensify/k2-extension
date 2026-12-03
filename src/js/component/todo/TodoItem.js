import React, {useLayoutEffect, useEffect, useRef} from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import * as FormatPlan from '../../lib/todo/formatPlan';
import * as TodoList from '../../lib/todo/todoList';
import * as Todo from '../../lib/actions/Todo';
import ChatChip from './ChatChip';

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

    /** The item's position in the list */
    index: PropTypes.number.isRequired,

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

    /** The ID of the item being dragged, if any */
    draggingID: PropTypes.string,

    /** The position of the item being dragged */
    draggingIndex: PropTypes.number,

    /** Called when dragging starts or ends, with the dragged item's ID or null */
    onDrag: PropTypes.func.isRequired,

    /** Shows a short message to the user */
    onNotice: PropTypes.func.isRequired,
};

const defaultProps = {
    previousID: null,
    nextID: null,
    focusRequest: null,
    draggingID: null,
    draggingIndex: -1,
};

const PRIORITY_LETTERS = {Hourly: 'H', Daily: 'D', Weekly: 'W', Monthly: 'M'};

function TodoItem(props) {
    const textRef = useRef(null);
    const saveTimer = useRef(null);
    const [dropPosition, setDropPosition] = React.useState(null);
    const {item} = props;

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
        if (textRef.current && textRef.current.innerHTML !== item.html) {
            Todo.updateItem(item.id, {html: textRef.current.innerHTML});
        }
    }

    function onKeyDown(event) {
        if (event.nativeEvent.isComposing) {
            return;
        }
        const indent = item.indent || 0;
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            saveText();
            props.onRequestFocus(Todo.insertItem(item.id, '', indent), false);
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
            saveText();
            Todo.updateItem(item.id, {indent: indent + (event.shiftKey ? -1 : 1)});
            props.onRequestFocus(item.id, false);
        } else if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
            event.preventDefault();
            const targetID = event.key === 'ArrowUp' ? props.previousID : props.nextID;
            if (!targetID) {
                return;
            }
            saveText();
            Todo.moveItem(item.id, props.index + (event.key === 'ArrowUp' ? -1 : 1));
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

    // Links open with a click, so editing a link's text needs Alt+click to place the caret
    function onMouseDown(event) {
        const link = event.target.closest('a');
        if (!link || event.button !== 0 || event.altKey) {
            return;
        }
        event.preventDefault();
        window.open(link.getAttribute('href'), '_blank', 'noopener');
    }

    function onDragOver(event) {
        if (!props.draggingID) {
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
        if (!props.draggingID || props.draggingID === item.id) {
            return;
        }
        Todo.moveItem(
            props.draggingID,
            props.index + (isAfter ? 1 : 0) - (props.draggingIndex < props.index ? 1 : 0),
        );
        props.onDrag(null);
    }

    const priority = FormatPlan.getItemPriority(item, props.gitHubPriorities);
    const gitHubURL = TodoList.getGitHubURL(item);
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
            className={`k2-todo-item${item.done ? ' done' : ''}${dropPosition ? ` drop-${dropPosition}` : ''}`}
            data-indent={item.indent || 0}
            onDragOver={onDragOver}
            onDragLeave={() => setDropPosition(null)}
            onDrop={onDrop}
        >
            <span
                className="k2-todo-handle"
                draggable
                title="Drag to reorder"
                onDragStart={event => {
                    event.dataTransfer.setData('text/plain', item.id);
                    event.dataTransfer.setDragImage(event.currentTarget.parentNode, 10, 10);
                    props.onDrag(item.id);
                }}
                onDragEnd={() => props.onDrag(null)}
            >
                ⋮⋮
            </span>
            <input
                type="checkbox"
                checked={!!item.done}
                aria-label="Done"
                onChange={event => Todo.updateItem(item.id, {done: event.target.checked})}
            />
            <span className={`k2-todo-priority${priority ? '' : ' unset'}`} title={priorityTitle}>
                {priority ? (
                    <span className={`label ${priority.toLowerCase()}`}>
                        {PRIORITY_LETTERS[priority]}
                    </span>
                ) : (
                    <span className="k2-todo-priority-placeholder">P</span>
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
            <div
                ref={textRef}
                className="k2-todo-text"
                contentEditable
                suppressContentEditableWarning
                spellCheck
                role="textbox"
                tabIndex={0}
                aria-label="Task"
                onInput={() => {
                    clearTimeout(saveTimer.current);
                    saveTimer.current = setTimeout(saveText, 600);
                }}
                onBlur={saveText}
                onKeyDown={onKeyDown}
                onPaste={onPaste}
                onMouseDown={onMouseDown}
            />
            {_.map(item.chats, chat => (
                <ChatChip key={chat.session} chat={chat} onNotice={props.onNotice} />
            ))}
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
