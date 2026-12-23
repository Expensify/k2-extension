import React from 'react';
import PropTypes from 'prop-types';
import * as TodoList from '../../lib/todo/todoList';

const propTypes = {
    /** An AI chat linked to a to-do item */
    chat: PropTypes.shape({
        /** The chat's session ID */
        session: PropTypes.string.isRequired,

        /**
         * Where the chat runs: vscode (Claude Code in VS Code), claude (Claude Code in a terminal), desktop (Claude
         * Code in the Claude app), codex (Codex in the ChatGPT app or a terminal), or opencode
         */
        client: PropTypes.string,

        /** The folder the chat runs in, needed to resume a terminal chat */
        cwd: PropTypes.string,

        /** HH:MM, when the chat was linked */
        time: PropTypes.string,

        /** working, ready, looping (waiting to wake itself up and check again), or needs_input */
        state: PropTypes.string,

        /** When the chat entered its state */
        stateAt: PropTypes.string,

        /** How many subagents the chat has running. It stays working until they finish. */
        subagents: PropTypes.number,

        /** The Claude app's ID for a chat it runs, which its links use */
        appSession: PropTypes.string,
    }).isRequired,

    /** Shows a short message to the user */
    onNotice: PropTypes.func.isRequired,
};

const STATES = {
    working: ['Working', 'In progress'],
    ready: ['Ready for review', 'Ready for your review'],
    looping: ['Looping', 'Waiting to check again on its own'],
    needs_input: ['Needs you', 'Waiting for your answer or permission'],
};

/**
 * @param {String} text
 * @returns {String}
 */
function quoteForShell(text) {
    return `'${text.replace(/'/g, "'\\''")}'`;
}

/**
 * The terminal command that resumes the chat in its folder
 *
 * @param {Object} chat
 * @returns {String}
 */
function getResumeCommand(chat) {
    const command =
        chat.client === 'opencode'
            ? `opencode -s ${quoteForShell(chat.session)}`
            : `claude --resume ${quoteForShell(chat.session)}`;
    return chat.cwd ? `cd ${quoteForShell(chat.cwd)} && ${command}` : command;
}

const APP_NAMES = {
    desktop: 'the Claude app',
    codex: 'Codex',
};

function ChatChip(props) {
    const {chat} = props;
    const [stateWord, stateMeaning] = STATES[chat.state] || [];
    const since = chat.stateAt ? ` since ${chat.stateAt.slice(11, 16)}` : '';
    const subagents = chat.subagents > 0 ? chat.subagents : 0;
    const url = TodoList.getChatURL(chat);
    const action = url
        ? `Click to open this chat in ${APP_NAMES[chat.client] || 'VS Code'}.`
        : 'Click to copy the command that resumes this chat in your terminal.';
    const content = (
        <>
            {stateWord && <span className="k2-todo-chat-dot" />}
            {stateWord && <span className="k2-todo-chat-state">{stateWord}</span>}
            {(chat.time || !stateWord) && (
                <span className="k2-todo-chat-time">{chat.time || 'Chat'}</span>
            )}
            {subagents > 0 && (
                <span className="k2-todo-chat-subagents">{`· ${subagents} agent${subagents === 1 ? '' : 's'}`}</span>
            )}
        </>
    );
    const className = `k2-todo-chat ${chat.state || ''}`;
    const running = subagents
        ? `, with ${subagents} subagent${subagents === 1 ? '' : 's'} running`
        : '';
    const title = `${stateMeaning ? `${stateMeaning}${since}${running}. ` : ''}${action}`;

    if (url) {
        return (
            <a className={className} href={url} title={title}>
                {content}
            </a>
        );
    }
    return (
        <button
            type="button"
            className={className}
            title={title}
            onClick={() => {
                const command = getResumeCommand(chat);
                navigator.clipboard.writeText(command).then(
                    () => props.onNotice(`Copied: ${command}`),
                    () => props.onNotice(`Run this to resume the chat: ${command}`),
                );
            }}
        >
            {content}
        </button>
    );
}

ChatChip.propTypes = propTypes;
ChatChip.displayName = 'ChatChip';

export default ChatChip;
