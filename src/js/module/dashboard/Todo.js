import React, {useEffect, useRef, useState, useSyncExternalStore} from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import {withOnyx} from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';
import * as Todo from '../../lib/actions/Todo';
import * as TodoList from '../../lib/todo/todoList';
import * as Preferences from '../../lib/actions/Preferences';
import TodoGuide from '../../component/todo/TodoGuide';
import TodoItem from '../../component/todo/TodoItem';
import isMac from '../../lib/isMac';

const propTypes = {
    /** Priority by lowercase GitHub URL */
    gitHubPriorities: PropTypes.objectOf(PropTypes.object),

    /** The preferences of the current user */
    preferences: PropTypes.shape({
        /** Whether the to-do list is shown */
        showTodo: PropTypes.bool,

        /** Whether the user closed the getting-started guide */
        todoGuideDismissed: PropTypes.bool,
    }),
};
const defaultProps = {
    gitHubPriorities: {},
    preferences: {},
};

const COMPANION_POLL_MS = 2000;

/**
 * @param {String} html
 * @returns {String}
 */
function getPlainText(html) {
    return new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html').body.textContent;
}

function TodoPanel(props) {
    const items = useSyncExternalStore(Todo.subscribe, Todo.getItems);
    const [companionStatus, setCompanionStatus] = useState(null);
    const [focusRequest, setFocusRequest] = useState(null);
    const [draggingIDs, setDraggingIDs] = useState([]);
    const [notice, setNotice] = useState('');
    const [tenAM, setTenAM] = useState({isOpen: false, phase: 'idle'});
    const [isGuideOpen, setIsGuideOpen] = useState(false);

    // Rows selected by dragging across them: from the row the drag started on to the row under the pointer
    const [rowSelection, setRowSelection] = useState(null);
    const listRef = useRef(null);
    const noticeTimer = useRef(null);
    const isShown = props.preferences.showTodo !== false;
    const isGuideShown = isGuideOpen || !props.preferences.todoGuideDismissed;

    useEffect(() => {
        if (!isShown) {
            return undefined;
        }
        const poll = () => {
            if (document.visibilityState !== 'visible') {
                return;
            }
            Todo.dropEarlierDone();
            Todo.pollCompanion().then(setCompanionStatus);
        };
        poll();
        const interval = setInterval(poll, COMPANION_POLL_MS);
        return () => clearInterval(interval);
    }, [isShown]);

    const gitHubURLs = _.compact(_.map(items, TodoList.getGitHubURL)).join(' ');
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

    // Tab and Shift+Tab indent the selected rows, and Cmd/Ctrl+C copies them as Markdown. Nothing is focused while rows
    // are selected, so these listen on the page, before GitHub's own shortcuts. Any other key or click ends the
    // selection. A press on a selected
    // row may start dragging the selection, so there the selection ends on the click instead, which also puts
    // the caret in that row.
    useEffect(() => {
        if (!rowSelection) {
            return undefined;
        }
        const onKeyDown = event => {
            if (event.key === 'Tab') {
                event.preventDefault();
                event.stopPropagation();
                Todo.indentItems(
                    TodoList.getRangeIDs(
                        Todo.getItems(),
                        rowSelection.anchorID,
                        rowSelection.focusID,
                    ),
                    event.shiftKey ? -1 : 1,
                );
            } else if (
                !_.contains(['Shift', 'Alt', 'Control', 'Meta'], event.key) &&
                !((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'c')
            ) {
                setRowSelection(null);
            }
        };
        const onCopy = event => {
            event.preventDefault();
            event.stopPropagation();
            event.clipboardData.setData(
                'text/plain',
                TodoList.getRowsMarkdown(
                    Todo.getItems(),
                    TodoList.getRangeIDs(
                        Todo.getItems(),
                        rowSelection.anchorID,
                        rowSelection.focusID,
                    ),
                ),
            );
        };
        const onMouseDown = event => {
            if (
                event.button === 0 &&
                event.target.closest('.k2-todo-item.selected') &&
                !event.target.closest('input, select, button, a')
            ) {
                return;
            }
            setRowSelection(null);
        };
        const onClick = event => {
            const row = event.target.closest('.k2-todo-item.selected');
            if (!row) {
                return;
            }
            setRowSelection(null);
            setFocusRequest({id: row.dataset.id, isAtStart: false});
        };
        document.addEventListener('keydown', onKeyDown, true);
        document.addEventListener('copy', onCopy, true);
        document.addEventListener('mousedown', onMouseDown, true);
        document.addEventListener('click', onClick, true);
        return () => {
            document.removeEventListener('keydown', onKeyDown, true);
            document.removeEventListener('copy', onCopy, true);
            document.removeEventListener('mousedown', onMouseDown, true);
            document.removeEventListener('click', onClick, true);
        };
    }, [rowSelection]);

    if (!isShown) {
        return null;
    }

    function showNotice(message) {
        clearTimeout(noticeTimer.current);
        setNotice(message);
        noticeTimer.current = setTimeout(() => setNotice(''), 6000);
    }

    // Each row is edited on its own, and the browser keeps a text selection inside the row it started in. So a
    // drag that crosses into another row selects whole rows instead. Rows are found by the pointer's height, so
    // a drag can start or pass anywhere across the panel's width, like in the space left of an indented row.
    function startRowSelection(event) {
        const getRowAt = clientY =>
            listRef.current &&
            _.find(listRef.current.children, listRow => {
                const rect = listRow.getBoundingClientRect();
                return clientY >= rect.top && clientY < rect.bottom;
            });
        const row = getRowAt(event.clientY);
        if (
            event.button !== 0 ||
            !row ||
            event.target.closest('.k2-todo-handle, .k2-todo-item.selected, input, select, button')
        ) {
            return;
        }
        const anchorID = row.dataset.id;
        let isSelectingRows = false;
        const onMouseMove = moveEvent => {
            const overRow = getRowAt(moveEvent.clientY);
            if (!overRow) {
                return;
            }
            const focusID = overRow.dataset.id;
            const next = focusID === anchorID ? null : {anchorID, focusID};
            isSelectingRows = !!next;
            setRowSelection(current =>
                next && current && current.focusID === focusID ? current : next,
            );
        };
        const onMouseUp = () => {
            document.removeEventListener('mousemove', onMouseMove);
            document.removeEventListener('mouseup', onMouseUp);
            if (!isSelectingRows) {
                return;
            }
            // Drops the hidden text selection left in the first row, so typing can't change it. This waits for
            // the browser to finish handling the mouseup, which can still move the selection.
            setTimeout(() => {
                window.getSelection().removeAllRanges();
                document.activeElement.blur();
            });
        };
        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
    }

    function send() {
        setTenAM({isOpen: true, phase: 'sending'});
        Todo.send10am().then(result => {
            if (result.success) {
                setTenAM({isOpen: true, phase: 'sent', url: result.url});
            } else if (result.needsPermission) {
                setTenAM({isOpen: true, phase: 'needsPermission'});
            } else {
                setTenAM({isOpen: true, phase: 'failed', error: result.error});
            }
        });
    }

    function copy() {
        navigator.clipboard.writeText(Todo.formatPlan(true)).then(
            () => setTenAM({isOpen: true, phase: 'copied'}),
            () => setTenAM({isOpen: true, phase: 'failed', error: 'Your browser blocked copying.'}),
        );
    }

    // Done shows its tasks grouped by section, so its rows are in a different order than the stored list
    const doneStart = TodoList.getDoneStart(items);
    const doneGroups = TodoList.getDoneGroups(items);
    const rows = [
        ...items.slice(0, doneStart),
        ..._.flatten(
            _.map(doneGroups, group => _.flatten(group.blocks, true)),
            true,
        ),
    ];
    const draggedIDs = TodoList.getMovingIDs(items, draggingIDs);
    const selectedIDs = rowSelection
        ? TodoList.getRangeIDs(items, rowSelection.anchorID, rowSelection.focusID)
        : [];
    const renderItem = item => {
        const index = _.indexOf(rows, item);
        const isInDoneSection = index >= doneStart;
        return (
            <TodoItem
                key={item.id}
                item={item}
                isInDoneSection={isInDoneSection}
                previousID={index > 0 ? rows[index - 1].id : null}
                nextID={index < rows.length - 1 ? rows[index + 1].id : null}
                gitHubPriorities={props.gitHubPriorities}
                focusRequest={focusRequest}
                onRequestFocus={(id, isAtStart) => setFocusRequest(id ? {id, isAtStart} : null)}
                draggingIDs={draggingIDs}
                isInDraggedBlock={_.contains(draggedIDs, item.id)}
                isSelected={_.contains(selectedIDs, item.id)}
                onDrag={id => {
                    if (!id) {
                        setDraggingIDs([]);
                        return;
                    }
                    setDraggingIDs(_.contains(selectedIDs, id) ? selectedIDs : [id]);
                }}
                onNotice={showNotice}
                canLinkChats={companionStatus === Todo.COMPANION_STATUS.ONLINE}
            />
        );
    };

    const doneRows = _.flatten(
        _.map(doneGroups, group => [
            group.sectionHTML ? (
                <li key={`section-${group.blocks[0][0].id}`} className="k2-todo-done-group">
                    {getPlainText(TodoList.getSectionName(group.sectionHTML))}
                </li>
            ) : null,
            ..._.map(_.flatten(group.blocks, true), renderItem),
        ]),
        true,
    );

    return (
        <div className="panel k2-todo mb-3">
            <h3 className="panel-title panel-title-with-actions">
                <span>To do</span>
                <span className="k2-todo-actions">
                    <button
                        type="button"
                        className="btn btn-sm"
                        aria-expanded={isGuideShown}
                        onClick={() => setIsGuideOpen(!isGuideShown)}
                    >
                        Help
                    </button>
                    <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={!items.length}
                        aria-expanded={tenAM.isOpen}
                        onClick={() => setTenAM({isOpen: !tenAM.isOpen, phase: 'idle'})}
                    >
                        Preview 10am
                    </button>
                </span>
            </h3>

            {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- Selecting rows by dragging is a mouse shortcut. From the keyboard, each row indents with Tab. */}
            <div className="k2-todo-body" onMouseDown={startRowSelection}>
                {isGuideShown ? (
                    <TodoGuide
                        companionStatus={companionStatus}
                        onClose={() => {
                            setIsGuideOpen(false);
                            Preferences.dismissTodoGuide();
                        }}
                    />
                ) : (
                    <p className="k2-todo-prompt">
                        Write your plan for the day, most important first, and work through it from
                        the top. <code># PR reviews</code> starts a section, with its tasks indented
                        under it. Tab indents a note under a task.
                    </p>
                )}

                {tenAM.isOpen && (
                    <div className="k2-todo-preview">
                        <p className="k2-todo-preview-help">
                            This is your 10am: what you&apos;ve done so far, then what&apos;s left
                            in order. Send it to your Chronos chat in NewDot, or copy it and send it
                            yourself.
                        </p>
                        <pre>{Todo.formatPlan(true)}</pre>
                        <div className="k2-todo-preview-actions">
                            <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                disabled={tenAM.phase === 'sending' || tenAM.phase === 'sent'}
                                onClick={send}
                            >
                                {tenAM.phase === 'sending' ? 'Sending…' : 'Send to Chronos'}
                            </button>
                            <button type="button" className="btn btn-sm" onClick={copy}>
                                Copy
                            </button>
                            <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => setTenAM({isOpen: false, phase: 'idle'})}
                            >
                                Close
                            </button>
                            {tenAM.phase === 'sent' && (
                                <span className="k2-todo-preview-status">
                                    Sent to Chronos.{' '}
                                    <a href={tenAM.url} target="_blank" rel="noreferrer noopener">
                                        View in NewDot
                                    </a>
                                </span>
                            )}
                            {tenAM.phase === 'copied' && (
                                <span className="k2-todo-preview-status">
                                    Copied. Paste it in your Chronos chat.
                                </span>
                            )}
                            {tenAM.phase === 'needsPermission' && (
                                <span className="k2-todo-preview-status">
                                    K2 needs your OK to post in NewDot.{' '}
                                    <button
                                        type="button"
                                        className="btn-link"
                                        onClick={() => Todo.requestPermission('chronos')}
                                    >
                                        Allow it
                                    </button>
                                    , then click Send to Chronos again.
                                </span>
                            )}
                            {tenAM.phase === 'failed' && (
                                <span className="k2-todo-preview-status error">
                                    Couldn&apos;t send it: {tenAM.error} You can copy it instead.
                                </span>
                            )}
                        </div>
                    </div>
                )}

                <input
                    className="form-control input-sm k2-todo-add"
                    placeholder="Add a task, or # and a section name…"
                    aria-label="Add a task"
                    onKeyDown={event => {
                        if (
                            event.key !== 'Enter' ||
                            event.nativeEvent.isComposing ||
                            !event.target.value.trim()
                        ) {
                            return;
                        }
                        Todo.insertItem(null, TodoList.escapeHTML(event.target.value), 0);
                        // eslint-disable-next-line no-param-reassign -- Clearing the uncontrolled input after adding its text
                        event.target.value = '';
                    }}
                    onPaste={event => {
                        const markdown = TodoList.getPastedMarkdown(
                            event.clipboardData.getData('text/html'),
                            event.clipboardData.getData('text/plain'),
                        );
                        if (!markdown) {
                            return;
                        }
                        event.preventDefault();
                        document.execCommand('insertText', false, markdown);
                    }}
                />

                <ul
                    ref={listRef}
                    className={`k2-todo-items${selectedIDs.length ? ' selecting-rows' : ''}`}
                >
                    {_.map(items.slice(0, doneStart), renderItem)}
                </ul>

                {doneRows.length > 0 && (
                    <>
                        <h4 className="k2-todo-done-heading">Done</h4>
                        <ul className="k2-todo-items">{doneRows}</ul>
                    </>
                )}

                <div className="k2-todo-footer">
                    {notice ? (
                        <span className="k2-todo-notice">{notice}</span>
                    ) : (
                        <>
                            <span>
                                Enter: new task · Shift+Enter at the start of a task: new task above
                                · Tab / Shift+Tab: indent · drag ⋮⋮ to reorder · drag across tasks
                                to select several, then Tab to indent them or drag to move them ·
                                {isMac() ? '⌥-click' : 'Alt+click'} a link to edit it
                            </span>
                            {companionStatus &&
                                companionStatus !== Todo.COMPANION_STATUS.ONLINE && (
                                    <span>
                                        {' · '}
                                        <button
                                            type="button"
                                            className="btn-link"
                                            onClick={() => setIsGuideOpen(true)}
                                        >
                                            {companionStatus === Todo.COMPANION_STATUS.OUTDATED
                                                ? 'Update the AI chat companion'
                                                : 'Link your AI chats to this list'}
                                        </button>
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
    gitHubPriorities: {
        key: ONYXKEYS.TODO.GITHUB_PRIORITIES,
    },
    preferences: {
        key: ONYXKEYS.PREFERENCES,
    },
})(TodoPanel);
