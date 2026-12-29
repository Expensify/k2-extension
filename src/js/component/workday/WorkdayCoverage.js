import * as IssueTitle from '../../lib/issueTitle';
import _ from 'underscore';
import React, {useEffect, useId, useState} from 'react';

function Handoff({url, saved, save, getOwners}) {
    const [open, setOpen] = useState(false);
    const [owner, setOwner] = useState('');
    const [reason, setReason] = useState('');
    const [date, setDate] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const ownerListID = useId();
    const [owners, setOwners] = useState([]);
    const [lookupFailed, setLookupFailed] = useState(false);
    useEffect(() => {
        if (!open || saved || !getOwners) {
            return undefined;
        }
        let current = true;
        setOwners([]);
        setLookupFailed(false);
        getOwners(url)
            .then(people => {
                if (!current) {
                    return;
                }
                setOwners(people);
            })
            .catch(() => {
                if (!current) {
                    return;
                }
                setLookupFailed(true);
            });
        return () => {
            current = false;
        };
    }, [open, saved, url, getOwners]);

    async function submit(undo) {
        setBusy(true);
        setError('');
        try {
            await save({issue_url: url, owner, reason, follow_up: date, undo});
            setOpen(false);
        } catch (e) {
            setError(e.message);
        } finally {
            setBusy(false);
        }
    }
    return (
        <div>
            {saved ? (
                <>
                    <span>
                        {saved.owner || 'Parked'} · {saved.reason}{' '}
                        {saved.follow_up && `· Follow up ${saved.follow_up}`}
                    </span>{' '}
                    <button type="button" disabled={busy} onClick={() => submit(true)}>
                        Undo handoff
                    </button>
                </>
            ) : (
                <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
                    Someone else is handling this
                </button>
            )}
            {open && !saved && (
                <form
                    className="k2-workday-handoff"
                    onSubmit={event => {
                        event.preventDefault();
                        submit(false);
                    }}
                >
                    <label>
                        Owner (optional){' '}
                        <input
                            list={ownerListID}
                            placeholder="Name or @username"
                            maxLength={80}
                            value={owner}
                            onChange={e => setOwner(e.target.value)}
                        />
                    </label>{' '}
                    <datalist id={ownerListID}>
                        {_.map(owners, person => (
                            <option
                                key={person.login}
                                value={`@${person.login}`}
                                label={person.name || person.login}
                            />
                        ))}
                    </datalist>
                    {lookupFailed && (
                        <small>Owner suggestions unavailable. You can still enter a name.</small>
                    )}
                    <label>
                        Reason{' '}
                        <input
                            required
                            maxLength={500}
                            value={reason}
                            onChange={e => setReason(e.target.value)}
                        />
                    </label>{' '}
                    <label>
                        Follow-up date{' '}
                        <input type="date" value={date} onChange={e => setDate(e.target.value)} />
                    </label>{' '}
                    <button disabled={busy || !reason.trim()} type="submit">
                        Park in my Workday queue
                    </button>
                </form>
            )}
            {error && <p role="alert">{error}</p>}
        </div>
    );
}

export default function WorkdayCoverage({coverage, save, getOwners}) {
    const [filter, setFilter] = useState('');
    if (!coverage || !coverage.checked_at) {
        return <p>Waiting for a fresh board check.</p>;
    }
    const {rows, counts, handoffs} = coverage;
    const activeFilter = counts[filter] ? filter : '';
    return (
        <section>
            <h4>Board coverage</h4>
            <p>
                {rows.length} issues checked · {new Date(coverage.checked_at).toLocaleString()}
            </p>
            <p>{_.map(counts, (count, state) => `${state} (${count})`).join(' · ')}</p>
            <label>
                Show{' '}
                <select value={activeFilter} onChange={e => setFilter(e.target.value)}>
                    <option value="">All issues</option>
                    {_.map(_.keys(counts), state => (
                        <option key={state}>{state}</option>
                    ))}
                </select>
            </label>
            <ol>
                {_.map(
                    _.filter(rows, row => !activeFilter || row.disposition === activeFilter),
                    row => (
                        <li key={row.url}>
                            <strong>{row.column}</strong>{' '}
                            <a href={row.url} target="_blank" rel="noreferrer">
                                {IssueTitle.numberedIssueTitle(row.title, row.url)}
                            </a>
                            {' — '}
                            {row.disposition}
                            {row.blocker && (
                                <small>
                                    {' · '}
                                    {row.blocker}
                                </small>
                            )}
                            <Handoff
                                url={row.url}
                                saved={handoffs[row.url]}
                                save={save}
                                getOwners={getOwners}
                            />
                        </li>
                    ),
                )}
            </ol>
        </section>
    );
}

function WorkdayRunLimit({value, onChange, disabled}) {
    return (
        <label>
            Run limit{' '}
            <select
                value={value}
                disabled={disabled}
                onChange={event => onChange(event.target.value)}
            >
                <option value="four">Up to four issues</option>
                <option value="ready">All currently queued issues</option>
            </select>
        </label>
    );
}

export {Handoff, WorkdayRunLimit};
