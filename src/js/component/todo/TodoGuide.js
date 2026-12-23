import React, {useState} from 'react';
import PropTypes from 'prop-types';
import * as Todo from '../../lib/actions/Todo';

const propTypes = {
    /** One of Todo.COMPANION_STATUS, or null while K2 is still checking */
    companionStatus: PropTypes.string,

    /** Closes the guide */
    onClose: PropTypes.func.isRequired,
};
const defaultProps = {
    companionStatus: null,
};

const COMPANION_URL = 'https://raw.githubusercontent.com/Expensify/k2-extension/main/companion';
const INSTALL_COMMAND = [
    `curl -fsSL ${COMPANION_URL}/k2_todo.py -o /tmp/k2_todo.py`,
    `curl -fsSL ${COMPANION_URL}/opencode-plugin.js -o /tmp/opencode-plugin.js`,
    'python3 /tmp/k2_todo.py install',
].join(' && ');
const COMPANION_README_URL =
    'https://github.com/Expensify/k2-extension/blob/main/companion/README.md';

// Shown the first time someone opens the to-do list, and again from its Help button
function TodoGuide(props) {
    const [copyResult, setCopyResult] = useState('');

    function copyInstallCommand() {
        navigator.clipboard.writeText(INSTALL_COMMAND).then(
            () => setCopyResult('Copied. Paste it in a terminal.'),
            () => setCopyResult('Your browser blocked copying. Select the command and copy it.'),
        );
    }

    return (
        <div className="k2-todo-guide">
            <h4>How the to-do list works</h4>
            <ol>
                <li>
                    <strong>Write your plan for the day</strong>, most important first, one task per
                    line. Start a line with <code>#</code> to make a section, like{' '}
                    <code># PR reviews</code>. The tasks indented under it are in the section, and
                    you can drag tasks in or out. Press Tab to indent a note under a task. Notes are
                    for you, and stay out of your 10am.
                </li>
                <li>
                    <strong>Work through it from the top.</strong> Checked tasks move to Done, under
                    their section. To add an issue or PR from the dashboard, drag it here, or hover
                    over it and click <strong>+ Add to plan</strong>. A PR goes under its issue when
                    the issue is on your list.
                </li>
                <li>
                    <strong>Send your 10am.</strong> Click <strong>Preview 10am</strong> to see what
                    you&apos;ve done and what&apos;s left, then send it to your Chronos chat or copy
                    it.
                </li>
                <li>
                    <strong>Link your AI chats (optional).</strong> With the K2 companion installed,
                    Claude Code (in VS Code, the Claude app, or a terminal), Codex (in the ChatGPT
                    app or a terminal), and OpenCode chats show on your tasks. A chat links itself
                    to the first GitHub issue, PR, or Slack message you send it, or click{' '}
                    <strong>Link chat</strong> on a task to pick one of your recent chats. Its chip
                    shows whether the chat is working, ready, looping, or waiting on you, and
                    clicking it takes you back to the chat. A chat stays working while its subagents
                    run, and looping while it&apos;s scheduled to check on something again, as with
                    /loop.
                    {props.companionStatus === Todo.COMPANION_STATUS.ONLINE ? (
                        <p className="k2-todo-guide-ok">The companion is running.</p>
                    ) : (
                        <ol className="k2-todo-guide-steps">
                            <li>
                                {props.companionStatus === Todo.COMPANION_STATUS.OUTDATED
                                    ? 'Your companion is out of date. Update it by running this in a terminal:'
                                    : 'Install it by running this in a terminal (macOS or Linux, Python 3):'}
                                <code className="k2-todo-guide-command">{INSTALL_COMMAND}</code>
                                <button
                                    type="button"
                                    className="btn btn-sm"
                                    onClick={copyInstallCommand}
                                >
                                    Copy command
                                </button>{' '}
                                <a
                                    href={COMPANION_README_URL}
                                    target="_blank"
                                    rel="noreferrer noopener"
                                >
                                    More about the companion
                                </a>
                                {copyResult && (
                                    <span className="k2-todo-guide-copied"> {copyResult}</span>
                                )}
                            </li>
                            {props.companionStatus === Todo.COMPANION_STATUS.NEEDS_PERMISSION && (
                                <li>
                                    Let K2 connect to it:{' '}
                                    <button
                                        type="button"
                                        className="btn btn-sm"
                                        onClick={() => Todo.requestPermission('companion')}
                                    >
                                        Allow
                                    </button>
                                </li>
                            )}
                            <li>
                                Restart chats that were open before, so they load the companion.
                            </li>
                        </ol>
                    )}
                </li>
            </ol>
            <button type="button" className="btn btn-sm btn-primary" onClick={props.onClose}>
                Got it
            </button>
            <span className="k2-todo-guide-hint">
                Reopen this anytime from Help. Hide the whole list from the Menu.
            </span>
        </div>
    );
}

TodoGuide.propTypes = propTypes;
TodoGuide.defaultProps = defaultProps;
TodoGuide.displayName = 'TodoGuide';

export default TodoGuide;
