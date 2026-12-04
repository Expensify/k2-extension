import React, {useEffect, useRef, useState} from 'react';
import _ from 'underscore';
import moment from 'moment';
import PropTypes from 'prop-types';
import * as Todo from '../../lib/actions/Todo';
import * as TodoList from '../../lib/todo/todoList';

const propTypes = {
    /** The task to link a chat to */
    itemID: PropTypes.string.isRequired,

    /** Closes the picker */
    onClose: PropTypes.func.isRequired,
};

const CLIENT_NAMES = {
    vscode: 'VS Code',
    claude: 'Claude Code in a terminal',
    desktop: 'Claude app',
    codex: 'Codex',
    opencode: 'OpenCode',
};

/**
 * @param {String} html
 * @returns {String}
 */
function getPlainText(html) {
    return new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html').body.textContent;
}

// Lists the AI chats the companion saw recently, so the user can link one to a task without knowing its ID
function ChatPicker(props) {
    // undefined while loading, null when the companion can't be reached
    const [chats, setChats] = useState(undefined);
    const pickerRef = useRef(null);
    const {onClose} = props;

    useEffect(() => {
        let isCurrent = true;
        Todo.getRecentChats().then(result => isCurrent && setChats(result));
        return () => {
            isCurrent = false;
        };
    }, []);

    useEffect(() => {
        const closeOnOutsideClick = event => {
            if (!pickerRef.current || pickerRef.current.contains(event.target)) {
                return;
            }
            onClose();
        };
        const closeOnEscape = event => event.key === 'Escape' && onClose();
        document.addEventListener('mousedown', closeOnOutsideClick);
        document.addEventListener('keydown', closeOnEscape);
        return () => {
            document.removeEventListener('mousedown', closeOnOutsideClick);
            document.removeEventListener('keydown', closeOnEscape);
        };
    }, [onClose]);

    const items = Todo.getItems();
    let message = null;
    if (chats === undefined) {
        message = 'Loading your recent chats…';
    } else if (chats === null) {
        message = "Couldn't reach the AI chat companion. Is it running?";
    } else if (!chats.length) {
        message =
            'No chats in the last 7 days. A chat shows up here after you send it a prompt with the companion installed.';
    }

    return (
        <div className="k2-todo-chat-picker" ref={pickerRef} role="dialog" aria-label="Link a chat">
            <div className="k2-todo-chat-picker-heading">Link an AI chat to this task</div>
            {message ? (
                <p className="k2-todo-chat-picker-message">{message}</p>
            ) : (
                <ul>
                    {_.map(chats, chat => {
                        const task = TodoList.getChatTask(items, chat.session);
                        const isOnThisTask = !!task && task.id === props.itemID;
                        const details = _.compact([
                            CLIENT_NAMES[chat.client] || chat.client,
                            chat.cwd && chat.cwd.split('/').pop(),
                            moment(chat.lastActive).fromNow(),
                            isOnThisTask && 'on this task',
                            task && !isOnThisTask && `on “${getPlainText(task.html)}”`,
                        ]);
                        return (
                            <li key={chat.session}>
                                <button
                                    type="button"
                                    disabled={isOnThisTask}
                                    onClick={() => {
                                        Todo.linkChat(props.itemID, chat);
                                        onClose();
                                    }}
                                >
                                    <span className="k2-todo-chat-picker-title">
                                        {chat.title || 'Untitled chat'}
                                    </span>
                                    <span className="k2-todo-chat-picker-details">
                                        {details.join(' · ')}
                                    </span>
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
}

ChatPicker.propTypes = propTypes;
ChatPicker.displayName = 'ChatPicker';

export default ChatPicker;
