import React, {useState} from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import * as Todo from '../../lib/actions/Todo';

function WorkdayPREvidence({pr, children, plan, related, updateSteps}) {
    const [manual, setEvidence] = useState(null);
    const [guidance, setGuidance] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const automatic = plan && plan.evidence;
    const evidence =
        manual && (!automatic || manual.checked_at > automatic.checked_at) ? manual : automatic;
    const vmTasks = (plan && plan.vmTasks) || [];
    const fixturesPassed = vmTasks.length > 0 && _.every(vmTasks, task => task.status === 'Passed');
    async function applyStep(save) {
        setBusy(true);
        setError('');
        try {
            if (save) {
                const head = pr.headRefOid || (evidence && evidence.head);
                await updateSteps('pr-step-save', {
                    url: pr.url,
                    head,
                    step: guidance,
                    issue_url: related.length === 1 ? related[0] : null,
                });
                await updateSteps('pr-step-verify', {url: pr.url, head});
            } else {
                await updateSteps('pr-step-start', {url: pr.url, head: plan.head});
            }
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(false);
        }
    }
    async function verify() {
        setBusy(true);
        setError('');
        try {
            const result = await Todo.workdayRequest('pr-evidence', {url: pr.url});
            if (
                !result.success ||
                !result.evidence ||
                result.evidence.url.toLowerCase() !== pr.url.toLowerCase()
            ) {
                throw new Error(result.error || 'Local PR evidence was unavailable.');
            }
            setEvidence(result.evidence);
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(false);
        }
    }
    const ci =
        evidence &&
        ({
            NO_CHECKS: 'No checks reported for this commit',
            UNAVAILABLE: 'Unavailable to local GitHub',
        }[evidence.ci] ||
            evidence.ci);
    return (
        <>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={verify}>
                {busy ? 'Checking local GitHub…' : 'Verify with local GitHub'}
            </button>
            {error && <p role="alert">{error}</p>}
            {plan && (
                <section aria-label="PR work queue">
                    <strong>
                        {vmTasks.length ? 'Implementation worker' : 'PR work queue'} · {plan.status}
                    </strong>
                    <p>{plan.step}</p>
                    {plan.status === 'queued' && (
                        <button
                            type="button"
                            className="btn btn-sm"
                            disabled={busy}
                            onClick={() => applyStep(false)}
                        >
                            Start queued PR step
                        </button>
                    )}
                    {plan.summary && <p>{plan.summary}</p>}
                    {plan.next_step && !fixturesPassed && <p>{plan.next_step}</p>}
                    {_.map(vmTasks, task => (
                        <p key={task.fixture}>
                            <strong>VM verification · {task.status}</strong>
                            {' · '}
                            {task.fixture.split('/').pop()}
                            {task.receipt && (
                                <>
                                    <br />
                                    {task.receipt.detail}
                                </>
                            )}
                        </p>
                    ))}
                    {fixturesPassed && (
                        <p>
                            Review the local patch in the PR worker session before applying it to
                            the draft.
                        </p>
                    )}
                    {plan.worktree_path && (
                        <p>
                            Local patch checkout: <code>{plan.worktree_path}</code>
                        </p>
                    )}
                    {plan.session_id && (
                        <a href={`codex://threads/${plan.session_id}`}>Open PR worker session</a>
                    )}
                </section>
            )}
            {!plan && pr.isDraft && (pr.headRefOid || evidence) && (
                <details>
                    <summary>Track a next step for this draft</summary>
                    <label>
                        Local implementation task{' '}
                        <textarea
                            value={guidance}
                            maxLength={2000}
                            onChange={e => setGuidance(e.target.value)}
                        />
                    </label>
                    <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busy || !guidance.trim()}
                        onClick={() => applyStep(true)}
                    >
                        Save next step and verify
                    </button>
                </details>
            )}
            {evidence ? (
                <>
                    <section aria-label="Local GitHub evidence">
                        <strong>Local GitHub evidence</strong>
                        <p>
                            Checked {new Date(evidence.checked_at).toLocaleTimeString()} for{' '}
                            <a href={`${pr.url}/commits/${evidence.head}`}>
                                {evidence.head.slice(0, 8)}
                            </a>
                        </p>
                        {pr.headRefOid && evidence.head !== pr.headRefOid && (
                            <p>
                                The PR head changed since the scan. Refresh PRs to update the
                                inventory.
                            </p>
                        )}
                        <p>
                            {evidence.state === 'OPEN' && evidence.draft ? 'Draft' : evidence.state}{' '}
                            · {evidence.mergeable} ·{' '}
                            {evidence.review || 'No review decision recorded'}
                        </p>
                        <p>
                            Requested reviewers:{' '}
                            {evidence.reviewers
                                ? _.map(evidence.reviewers, r => `@${r.name} (${r.role})`).join(
                                      ', ',
                                  ) || 'None'
                                : 'Unavailable'}
                            {evidence.more_reviewers && ' (additional reviewers omitted)'}
                        </p>
                        <p>
                            Unresolved review threads:{' '}
                            {evidence.unresolved === null ? 'Unavailable' : evidence.unresolved}
                            {evidence.more_threads && ' in the first 100 threads'}
                        </p>
                        <p>CI: {ci}</p>
                        {!!evidence.checks.length && (
                            <details>
                                <summary>Commit checks</summary>
                                <ul>
                                    {_.map(evidence.checks, (c, i) => (
                                        <li key={`${i}-${c.name}`}>
                                            {c.name} · {c.state}
                                        </li>
                                    ))}
                                </ul>
                                {evidence.more_checks && (
                                    <p>Showing the first 75 check contexts.</p>
                                )}
                            </details>
                        )}
                    </section>
                    <details>
                        <summary>Original inventory scan and suggested actions</summary>
                        {children}
                    </details>
                </>
            ) : (
                children
            )}
        </>
    );
}
WorkdayPREvidence.propTypes = {
    pr: PropTypes.object.isRequired,
    children: PropTypes.node.isRequired,
    related: PropTypes.array.isRequired,
    plan: PropTypes.object,
    updateSteps: PropTypes.func.isRequired,
};
export default WorkdayPREvidence;
