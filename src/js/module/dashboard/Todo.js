import React, {useEffect, useRef, useState} from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import {withOnyx} from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';
import * as Todo from '../../lib/actions/Todo';
import * as TodoList from '../../lib/todo/todoList';
import TodoItem from '../../component/todo/TodoItem';

const propTypes = {
    /** The items of the to-do list, in order */
    items: PropTypes.arrayOf(PropTypes.object),

    /** Priority by lowercase GitHub URL */
    gitHubPriorities: PropTypes.objectOf(PropTypes.object),

    /** The preferences of the current user */
    preferences: PropTypes.shape({
        /** Whether the to-do list is shown */
        showTodo: PropTypes.bool,
    }),
};
const defaultProps = {
    items: [],
    gitHubPriorities: {},
    preferences: {},
};

const COMPANION_POLL_MS = 2000;
const COMPANION_SETUP_URL =
    'https://github.com/Expensify/k2-extension/blob/main/companion/README.md';

function TodoPanel(props) {
    const [isCompanionOnline, setIsCompanionOnline] = useState(null);
    const [focusRequest, setFocusRequest] = useState(null);
    const [draggingID, setDraggingID] = useState(null);
    const [notice, setNotice] = useState('');
    const [sending, setSending] = useState({phase: 'idle'});
    const noticeTimer = useRef(null);
    const isShown = props.preferences.showTodo !== false;

    useEffect(() => {
        if (!isShown) {
            return undefined;
        }
        const poll = () => {
            if (document.visibilityState !== 'visible') {
                return;
            }
            Todo.pollCompanion().then(setIsCompanionOnline);
        };
        poll();
        const interval = setInterval(poll, COMPANION_POLL_MS);
        return () => clearInterval(interval);
    }, [isShown]);

    const gitHubURLs = _.compact(_.map(props.items, TodoList.getGitHubURL)).join(' ');
    useEffect(() => {
        if (!isShown) {
            return undefined;
        }
        const refresh = () =>
            Todo.refreshGitHubPriorities().catch(error =>
                console.error('K2: could not look up to-do priorities', error),
            );
        const timeout = setTimeout(refresh, 1000);
        const interval = setInterval(refresh, 5 * 60 * 1000);
        return () => {
            clearTimeout(timeout);
            clearInterval(interval);
        };
    }, [isShown, gitHubURLs]);

    useEffect(() => () => clearTimeout(noticeTimer.current), []);

    if (!isShown) {
        return null;
    }

    function showNotice(message) {
        clearTimeout(noticeTimer.current);
        setNotice(message);
        noticeTimer.current = setTimeout(() => setNotice(''), 6000);
    }

    function send() {
        setSending({phase: 'sending'});
        Todo.send10am().then(result => {
            if (result.success) {
                setSending({phase: 'sent', url: result.url});
                return;
            }
            const markdown = Todo.formatPlan(true);
            navigator.clipboard.writeText(markdown).then(
                () =>
                    setSending({
                        phase: 'failed',
                        error: `${result.error} Your plan is copied as markdown, so you can paste it to Chronos instead.`,
                    }),
                () => setSending({phase: 'failed', error: result.error}),
            );
        });
    }

    const draggingIndex = draggingID ? _.findIndex(props.items, {id: draggingID}) : -1;
    const planPreview = sending.phase === 'preview' ? Todo.formatPlan(true) : '';

    return (
        <div className="panel k2-todo mb-3">
            <h3 className="panel-title panel-title-with-actions">
                <span>To do</span>
                <span className="k2-todo-actions">
                    {sending.phase === 'sent' && (
                        <span className="k2-todo-sent">
                            Sent to Chronos.{' '}
                            <a href={sending.url} target="_blank" rel="noreferrer noopener">
                                View in NewDot
                            </a>
                        </span>
                    )}
                    <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={!props.items.length || sending.phase === 'sending'}
                        onClick={() =>
                            setSending({phase: sending.phase === 'preview' ? 'idle' : 'preview'})
                        }
                    >
                        {sending.phase === 'sending' ? 'Sending…' : 'Send 10am'}
                    </button>
                </span>
            </h3>

            <div className="k2-todo-body">
                <p className="k2-todo-prompt">
                    Write and update your prioritized plan for the day here. When it&apos;s ready,
                    send it to Chronos as your 10am.
                </p>

                {sending.phase === 'preview' && (
                    <div className="k2-todo-preview">
                        <pre>{planPreview}</pre>
                        <button type="button" className="btn btn-sm btn-primary" onClick={send}>
                            Send to Chronos
                        </button>{' '}
                        <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => setSending({phase: 'idle'})}
                        >
                            Cancel
                        </button>
                    </div>
                )}
                {sending.phase === 'failed' && (
                    <div className="flash flash-error k2-todo-error">
                        Couldn&apos;t send your 10am: {sending.error}
                    </div>
                )}

                <ul className="k2-todo-items">
                    {_.map(props.items, (item, index) => (
                        <TodoItem
                            key={item.id}
                            item={item}
                            index={index}
                            previousID={index > 0 ? props.items[index - 1].id : null}
                            nextID={
                                index < props.items.length - 1 ? props.items[index + 1].id : null
                            }
                            gitHubPriorities={props.gitHubPriorities}
                            focusRequest={focusRequest}
                            onRequestFocus={(id, isAtStart) =>
                                setFocusRequest(id ? {id, isAtStart} : null)
                            }
                            draggingID={draggingID}
                            draggingIndex={draggingIndex}
                            onDrag={setDraggingID}
                            onNotice={showNotice}
                        />
                    ))}
                </ul>

                <input
                    className="form-control input-sm k2-todo-add"
                    placeholder="Add a task…"
                    aria-label="Add a task"
                    onKeyDown={event => {
                        if (
                            event.key !== 'Enter' ||
                            event.nativeEvent.isComposing ||
                            !event.target.value.trim()
                        ) {
                            return;
                        }
                        const lastID = props.items.length
                            ? props.items[props.items.length - 1].id
                            : null;
                        Todo.insertItem(lastID, TodoList.escapeHTML(event.target.value), 0);
                        // eslint-disable-next-line no-param-reassign -- Clearing the uncontrolled input after adding its text
                        event.target.value = '';
                    }}
                />

                <div className="k2-todo-footer">
                    {notice ? (
                        <span className="k2-todo-notice">{notice}</span>
                    ) : (
                        <>
                            <span>
                                Enter: new task · Tab / Shift+Tab: indent · ⌥↑ / ⌥↓: move · drag ⋮⋮
                                to reorder · ⌥-click a link to edit it
                            </span>
                            {isCompanionOnline === false && (
                                <span>
                                    {' · '}
                                    <a
                                        href={COMPANION_SETUP_URL}
                                        target="_blank"
                                        rel="noreferrer noopener"
                                    >
                                        Link your AI chats to this list
                                    </a>
                                </span>
                            )}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}

TodoPanel.propTypes = propTypes;
TodoPanel.defaultProps = defaultProps;
TodoPanel.displayName = 'TodoPanel';

export default withOnyx({
    items: {
        key: ONYXKEYS.TODO.ITEMS,
    },
    gitHubPriorities: {
        key: ONYXKEYS.TODO.GITHUB_PRIORITIES,
    },
    preferences: {
        key: ONYXKEYS.PREFERENCES,
    },
})(TodoPanel);
