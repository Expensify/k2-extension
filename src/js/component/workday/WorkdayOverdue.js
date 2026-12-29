import React, {useEffect, useRef, useState} from 'react';
import _ from 'underscore';
import * as API from '../../lib/api';
import * as IssueTitle from '../../lib/issueTitle';
import * as Todo from '../../lib/actions/Todo';
import buildRow from '../../lib/workdayOverdue';

function OverdueRow({row, draft, onEdit, edited}) {
    const [copyStatus, setCopyStatus] = useState('');
    const {issue, local, mine, updatedToday, basis, comments, prs, changes} = row;
    async function copy() {
        try {
            await navigator.clipboard.writeText(draft);
            setCopyStatus('Copied');
        } catch {
            setCopyStatus('Select the draft and copy it manually.');
        }
    }
    return (
        <article>
            <strong>
                <a href={issue.url} target="_blank" rel="noreferrer">
                    {IssueTitle.numberedIssueTitle(issue.title, issue.url)}
                </a>
            </strong>
            <p>
                {basis} ·{' '}
                {updatedToday
                    ? 'You commented today'
                    : 'No update from you today in recent comments'}
            </p>
            {local.handoff && <p>Local handoff: {local.handoff.reason}</p>}
            <details>
                <summary>Evidence</summary>
                {mine && (
                    <p>
                        <a href={mine.url}>Your latest visible update</a> ·{' '}
                        {new Date(mine.createdAt).toLocaleString()}
                    </p>
                )}
                {mine &&
                    (changes.length ? (
                        <p>
                            Since your update:{' '}
                            {_.map(changes, item => (
                                <a key={item.url} href={item.url}>
                                    {item.label}{' '}
                                </a>
                            ))}
                        </p>
                    ) : (
                        <p>
                            No newer substantive comment or linked PR update in the evidence
                            checked.
                        </p>
                    ))}
                {_.map(comments.slice(0, 3), c => (
                    <p key={c.url}>
                        <a href={c.url}>
                            @{c.author.login} · {new Date(c.createdAt).toLocaleString()}
                        </a>{' '}
                        {c.bodyText.slice(0, 260)}
                    </p>
                ))}
                {!comments.length && <p>No substantive comments in the recent discussion.</p>}
                {_.map(prs, pr => (
                    <p key={pr.url}>
                        <a href={pr.url}>{pr.url}</a> · {pr.state.toLowerCase()} ·{' '}
                        {new Date(pr.updatedAt).toLocaleDateString()}
                    </p>
                ))}
                {local.run && (
                    <p>
                        Latest Workday run · {new Date(local.run.at).toLocaleString()} ·{' '}
                        {local.run.status}
                        <br />
                        {local.run.headline} {local.run.next_step}
                    </p>
                )}
            </details>
            <label>
                {edited ? 'Your edited draft' : 'Proposed comment'}
                <textarea
                    placeholder="What have you decided, started, or finished on this issue?"
                    value={draft}
                    onChange={e => {
                        setCopyStatus('');
                        onEdit(e.target.value);
                    }}
                />
            </label>
            <button type="button" className="btn btn-sm" onClick={copy} disabled={!draft.trim()}>
                Copy draft
            </button>{' '}
            <span role="status">{copyStatus}</span>
        </article>
    );
}

export default function WorkdayOverdue() {
    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const [report, setReport] = useState(null);
    const [error, setError] = useState('');
    const [edits, setEdits] = useState({});
    const sequence = useRef(0);
    useEffect(
        () => () => {
            sequence.current += 1;
        },
        [],
    );
    async function load() {
        const id = ++sequence.current;
        setLoading(true);
        setError('');
        try {
            const login = API.getCurrentUser();
            const issues = await API.getOverdueIssues(login);
            const response = issues.length
                ? await Todo.workdayRequest('overdue-context', {
                      issues: _.map(issues, ({url, title}) => ({url, title})),
                  })
                : {success: true, context: {}};
            if (!response.success || !response.context) {
                throw new Error(response.error || 'Update the local companion and refresh drafts.');
            }
            const eligible = _.reject(issues, i => response.context[i.url].manual_only);
            const groups = await Promise.all(
                _.map(_.chunk(eligible, 15), async group => {
                    try {
                        return {data: await API.getOverdueEvidence(_.pluck(group, 'id'))};
                    } catch {
                        return {data: []};
                    }
                }),
            );
            const rows = [];
            const missing = [];
            _.each(groups, (group, index) => {
                const expected = eligible.slice(index * 15, (index + 1) * 15);
                missing.push(
                    ..._.reject(expected, i => _.some(group.data, data => data.id === i.id)),
                );
                _.each(group.data, issue => {
                    const local = response.context[issue.url];
                    if (
                        !local ||
                        local.manual_only ||
                        issue.state !== 'OPEN' ||
                        !_.some(issue.labels.nodes, label => label.name === 'Overdue') ||
                        !_.some(
                            issue.assignees.nodes,
                            user => user.login.toLowerCase() === login.toLowerCase(),
                        )
                    ) {
                        return;
                    }
                    rows.push(buildRow(issue, local, login));
                });
            });
            if (id === sequence.current) {
                setReport({
                    rows: _.sortBy(rows, 'updatedToday'),
                    missing,
                    skipped: issues.length - eligible.length,
                    at: new Date(),
                    login,
                });
            }
        } catch (e) {
            if (id === sequence.current) {
                setError(e.message || 'Could not load Overdue issues.');
            }
        } finally {
            if (id === sequence.current) {
                setLoading(false);
            }
        }
    }
    return (
        <>
            <button
                type="button"
                className="btn btn-sm k2-workday-history-toggle"
                aria-expanded={open}
                onClick={() => {
                    if (!open) {
                        load();
                    }
                    setOpen(!open);
                }}
            >
                {open ? 'Hide Overdue drafts' : 'Overdue drafts'}
            </button>
            {open && (
                <section className="k2-workday-overdue">
                    <h3>Overdue drafts</h3>
                    <p>
                        Review and edit each proposed comment. Edits stay in this tab until the
                        dashboard reloads.
                    </p>
                    <button type="button" className="btn btn-sm" disabled={loading} onClick={load}>
                        Refresh drafts
                    </button>
                    <span role="status">
                        {loading
                            ? ' Checking GitHub and Workday…'
                            : report &&
                              ` Checked ${report.at.toLocaleTimeString()} · ${report.rows.length} issues · ${_.filter(report.rows, row => !!row.draft).length} suggested drafts · ${_.filter(report.rows, 'updatedToday').length} already updated today`}
                    </span>
                    {error && <p role="alert">{error}</p>}
                    {report && (
                        <>
                            {report.skipped > 0 && (
                                <p>{report.skipped} personal-only issues excluded.</p>
                            )}
                            {_.map(report.missing, issue => (
                                <p key={issue.id}>
                                    <a href={issue.url}>
                                        {IssueTitle.numberedIssueTitle(issue.title, issue.url)}
                                    </a>{' '}
                                    · Evidence unavailable. Refresh to retry.
                                </p>
                            ))}
                            {_.map(report.rows, row => {
                                const key = [
                                    report.login,
                                    report.at.toDateString(),
                                    row.issue.url,
                                ].join('|');
                                return (
                                    <OverdueRow
                                        key={key}
                                        row={row}
                                        edited={edits[key] !== undefined}
                                        draft={edits[key] ?? row.draft}
                                        onEdit={value => setEdits(old => ({...old, [key]: value}))}
                                    />
                                );
                            })}
                        </>
                    )}
                </section>
            )}
        </>
    );
}
