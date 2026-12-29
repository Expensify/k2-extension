import * as IssueTitle from './lib/issueTitle';
import _ from 'underscore';
import React, {useCallback, useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import WorkdayCoverage, {WorkdayRunLimit} from './component/workday/WorkdayCoverage';

async function request(action, data) {
    const response = await fetch(`/api/workday/${action}`, {
        method: data ? 'POST' : 'GET',
        headers: {'X-K2-Todo': '1', 'Content-Type': 'application/json'},
        body: data ? JSON.stringify(data) : undefined,
    });
    const result = await response.json();
    if (!response.ok) {
        throw new Error(result.error || response.statusText);
    }
    return result;
}

function TestNotes({url}) {
    const [text, setText] = useState('');
    const [notes, setNotes] = useState([]);
    const [error, setError] = useState('');
    const refresh = useCallback(async () => {
        setNotes((await request(`issue?url=${encodeURIComponent(url)}`)).notes);
    }, [url]);
    useEffect(() => {
        refresh().catch(e => setError(e.message));
    }, [refresh]);
    async function change(route, data) {
        try {
            await request(route, data);
            setText('');
            setError('');
            await refresh();
        } catch (e) {
            setError(e.message);
        }
    }
    return (
        <details>
            <summary>Notes for the first sample issue</summary>
            <label>
                Local note <input value={text} onChange={e => setText(e.target.value)} />
            </label>
            <button
                type="button"
                disabled={!text.trim()}
                onClick={() => change('notes', {issue_url: url, body: text})}
            >
                Save note
            </button>
            <ul>
                {_.map(notes, note => (
                    <li key={note.id}>
                        {note.body}{' '}
                        <button
                            type="button"
                            onClick={() =>
                                change('notes/share', {
                                    issue_url: url,
                                    note_id: note.id,
                                    shared: !note.shared_with_workers,
                                })
                            }
                        >
                            {note.shared_with_workers
                                ? 'Stop sharing'
                                : 'Share with Workday agents'}
                        </button>
                    </li>
                ))}
            </ul>
            {error && <p role="alert">{error}</p>}
        </details>
    );
}

function TestPage() {
    const [scope, setScope] = useState('four');
    const [coverage, setCoverage] = useState(null);
    const [status, setStatus] = useState('');
    const [count, setCount] = useState(0);
    const [history, setHistory] = useState(null);
    const [error, setError] = useState('');
    async function refresh() {
        const [board, worker, inbox] = await Promise.all(
            _.map(['coverage', 'status', 'decisions'], action => request(action)),
        );
        setCoverage(board);
        setStatus(worker.paused ? 'Paused' : (worker.run && worker.run.status) || 'Ready');
        setCount(inbox.attention_count);
    }
    useEffect(() => {
        const poll = () => refresh().catch(e => setError(e.message));
        poll();
        const timer = setInterval(poll, 1000);
        return () => clearInterval(timer);
    }, []);
    async function perform(action) {
        try {
            await action();
            await refresh();
            setError('');
        } catch (e) {
            setError(e.message);
        }
    }
    return (
        <main>
            <h1>Workday test board</h1>
            <p>Sample issues · simulated worker · temporary history</p>
            <WorkdayRunLimit value={scope} onChange={setScope} disabled={status === 'running'} />
            <button
                type="button"
                onClick={() => perform(() => request('simulate', {dispatch_scope: scope}))}
            >
                Start simulated worker
            </button>{' '}
            <button type="button" onClick={() => perform(() => request('pause-now', {}))}>
                Pause now
            </button>{' '}
            <button
                type="button"
                onClick={() =>
                    perform(async () =>
                        setHistory(history ? null : (await request('history')).issues),
                    )
                }
            >
                {history ? 'Hide history' : 'Workday history'}
            </button>
            <p role="status">
                {status} · Needs you ({count})
            </p>
            {history && (
                <ul>
                    {_.map(history, run => (
                        <li key={run.id}>
                            {IssueTitle.numberedIssueTitle(run.title, run.issue_url)} · {run.status}
                        </li>
                    ))}
                </ul>
            )}
            {error && <p role="alert">{error}</p>}
            {coverage && coverage.rows.length > 0 && <TestNotes url={coverage.rows[0].url} />}
            <WorkdayCoverage
                coverage={coverage}
                save={async data => {
                    await request('handoff', data);
                    await refresh();
                }}
            />
        </main>
    );
}
createRoot(document.getElementById('root')).render(<TestPage />);
