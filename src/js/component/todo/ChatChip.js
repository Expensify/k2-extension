import React from 'react';
import PropTypes from 'prop-types';

const propTypes = {
    /** An AI chat linked to a to-do item */
    chat: PropTypes.shape({
        /** The chat's session ID */
        session: PropTypes.string.isRequired,

        /** Where the chat runs: vscode (Claude Code in VS Code), claude (Claude Code in a terminal), or opencode */
        client: PropTypes.string,

        /** The folder the chat runs in, needed to resume a terminal chat */
        cwd: PropTypes.string,

        /** HH:MM, when the chat was linked */
        time: PropTypes.string,

        /** working, ready, or needs_input */
        state: PropTypes.string,

        /** When the chat entered its state */
        stateAt: PropTypes.string,
    }).isRequired,

    /** Shows a short message to the user */
    onNotice: PropTypes.func.isRequired,
};

const STATES = {
    working: ['working…', 'In progress'],
    ready: ['ready', 'Ready for your review'],
    needs_input: ['needs you', 'Waiting for your answer or permission'],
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

function ChatChip(props) {
    const {chat} = props;
    const [stateWord, stateMeaning] = STATES[chat.state] || [];
    const since = chat.stateAt ? ` since ${chat.stateAt.slice(11, 16)}` : '';
    const isVSCode = !chat.client || chat.client === 'vscode';
    const action = isVSCode
        ? 'Click to open this chat in VS Code.'
        : 'Click to copy the command that resumes this chat in your terminal.';
    const content = (
        <>
            {stateWord && <span className="k2-todo-chat-dot" />}
            {`💬 ${chat.time || ''}`}
            {stateWord && <span className="k2-todo-chat-state">{stateWord}</span>}
        </>
    );
    const className = `k2-todo-chat ${chat.state || ''}`;
    const title = `${stateMeaning ? `${stateMeaning}${since}. ` : ''}${action}`;

    if (isVSCode) {
        return (
            <a
                className={className}
                href={`vscode://anthropic.claude-code/open?session=${chat.session}`}
                title={title}
            >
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
