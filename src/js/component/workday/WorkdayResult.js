import React from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';

const propTypes = {
    run: PropTypes.shape({
        status: PropTypes.string.isRequired,
        model: PropTypes.string.isRequired,
        checkout_name: PropTypes.string,
        session_id: PropTypes.string,
        input_tokens: PropTypes.number,
        cached_input_tokens: PropTypes.number,
        output_tokens: PropTypes.number,
        estimated_usd: PropTypes.number,
        evidence_step: PropTypes.string,
        result: PropTypes.object,
        summary: PropTypes.string,
        error: PropTypes.string,
        activity: PropTypes.arrayOf(PropTypes.object),
        local_verification: PropTypes.object,
        qa_handoff: PropTypes.shape({
            status: PropTypes.string,
            required_integration: PropTypes.string,
            account: PropTypes.string,
            workspace_name: PropTypes.string,
            fixture_verified_at: PropTypes.string,
            next_action: PropTypes.string,
        }),
        qa_fixture_leads: PropTypes.object,
        code_handoff: PropTypes.shape({
            status: PropTypes.string,
            source_checkout: PropTypes.string,
            next_action: PropTypes.string,
        }),
        run_kind: PropTypes.string,
        worktree_path: PropTypes.string,
        base_sha: PropTypes.string,
    }).isRequired,
    notes: PropTypes.arrayOf(PropTypes.object),
};
const defaultProps = {notes: []};
const NEXT_OWNER_LABELS = {user: 'You', other: 'Someone else', agent: 'Agent'};
const QA_STATUS_LABELS = {
    ready: 'Verified local fixture recorded',
    review_changed: 'Issue changed; agent review needed',
    fixture_check: 'Fixture lookup needed',
};
const QA_LEAD_LABELS = {
    available: 'recorded as available; recheck the connection before QA',
    missing: 'missing in this checked workspace',
    stale: 'record older than seven days; recheck it',
    unknown: 'no verified workspace recorded',
};
const CODE_STATUS_LABELS = {
    ready: 'Source checkout identified',
    review_changed: 'Issue changed; agent review needed',
    checkout_check: 'Source checkout needed',
    running: 'Code worker running',
    patch_ready: 'Patch ready for review',
    blocked: 'Code worker blocked',
    failed: 'Code worker failed',
    interrupted: 'Code worker interrupted',
};

function WorkdayResult({run, notes}) {
    const result = run.result;
    const agentHandoff = run.qa_handoff || run.code_handoff;
    const agentBlockedFollowup =
        run.run_kind === 'implementation' &&
        result &&
        result.implementation_status === 'blocked' &&
        !result.question;
    let nextOwnerLabel = result && NEXT_OWNER_LABELS[result.next_owner];
    if (agentHandoff) {
        nextOwnerLabel = 'Agent (preflight only)';
    }
    if (run.evidence_step) {
        nextOwnerLabel = 'Agent (read-only follow-up)';
    }
    if (agentBlockedFollowup) {
        nextOwnerLabel = 'Agent (blocked follow-up)';
    }
    return (
        <div className="k2-workday-result">
            <span className="k2-workday-result-status">{run.status}</span>
            {run.run_kind === 'implementation' && <p>Isolated implementation worker</p>}
            {result ? (
                <div>
                    {result.issue_type && (
                        <p>
                            <strong>Issue type:</strong> {result.issue_type}
                        </p>
                    )}
                    <strong>{result.headline}</strong>
                    {!!result.findings.length && (
                        <ul>
                            {_.map(result.findings, finding => (
                                <li key={finding}>{finding}</li>
                            ))}
                        </ul>
                    )}
                    {(run.evidence_step || result.next_step) && (
                        <p>
                            <strong>Next step:</strong> {run.evidence_step || result.next_step}
                        </p>
                    )}
                    {nextOwnerLabel && (
                        <p>
                            <strong>Next owner:</strong> {nextOwnerLabel}
                        </p>
                    )}
                    {agentBlockedFollowup && (
                        <p>The agent must inspect the blocker; it did not ask you for input.</p>
                    )}
                    {result.question && !agentHandoff && !run.evidence_step && (
                        <p>
                            <strong>Question for you:</strong> {result.question}
                        </p>
                    )}
                    {result.question && (agentHandoff || run.evidence_step) && (
                        <details>
                            <summary>Original triage question</summary>
                            <p>{result.question}</p>
                        </details>
                    )}
                    {result.implementation_status && (
                        <div>
                            <p>{`Implementation: ${CODE_STATUS_LABELS[result.implementation_status] || result.implementation_status}`}</p>
                            {!!(result.changed_files && result.changed_files.length) && (
                                <p>{`Changed files: ${result.changed_files.join(', ')}`}</p>
                            )}
                            {!!(result.tests && result.tests.length) && (
                                <ul>
                                    {_.map(result.tests, test => (
                                        <li key={test}>{test}</li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    )}
                    {!!result.evidence_links.length && (
                        <div className="k2-workday-evidence">
                            <strong>Evidence:</strong>{' '}
                            {_.map(result.evidence_links, (url, index) => (
                                <a
                                    key={`${url}-${index}`}
                                    href={url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                >
                                    {index + 1}
                                </a>
                            ))}
                        </div>
                    )}
                </div>
            ) : (
                <p>{run.status === 'running' ? 'Work in progress' : 'No result saved'}</p>
            )}
            {run.local_verification && (
                <section>
                    <strong>Local verification</strong>
                    <p>
                        {run.local_verification.source_verified
                            ? 'Fixture found at cited revision'
                            : 'Fixture check incomplete'}{' '}
                        · PHPUnit not run
                    </p>
                    <p>
                        {run.local_verification.path} ·{' '}
                        {run.local_verification.revision.slice(0, 12)}
                    </p>
                    {typeof run.local_verification.same_fixture_at_head === 'boolean' && (
                        <p>
                            {run.local_verification.same_fixture_at_head
                                ? 'The committed fixture at local HEAD matches the cited version.'
                                : 'The committed fixture at local HEAD differs from the cited version.'}
                        </p>
                    )}
                    {run.local_verification.methods.length > 0 && (
                        <p>Test methods: {run.local_verification.methods.join(', ')}</p>
                    )}
                    <p>{run.local_verification.next_action}</p>
                </section>
            )}
            {run.qa_handoff && (
                <div className="k2-workday-qa-handoff">
                    <strong>Agent QA preflight</strong>
                    <p>{`Status: ${QA_STATUS_LABELS[run.qa_handoff.status] || 'Fixture lookup needed'}. No QA worker started.`}</p>
                    <p>{`Required integration: ${run.qa_handoff.required_integration}`}</p>
                    {_.map(['local', 'staging'], environment => {
                        const lead = run.qa_fixture_leads && run.qa_fixture_leads[environment];
                        if (!lead) {
                            return null;
                        }
                        const workspace = lead.workspace_name
                            ? `: ${lead.workspace_name} (${lead.account}), checked ${new Date(lead.verified_at).toLocaleString()} via ${lead.source}`
                            : '';
                        return (
                            <p
                                key={environment}
                            >{`${environment === 'local' ? 'Local' : 'Staging'} lead: ${QA_LEAD_LABELS[lead.status]}${workspace}`}</p>
                        );
                    })}
                    <p>{run.qa_handoff.next_action}</p>
                </div>
            )}
            {run.code_handoff && (
                <div className="k2-workday-code-handoff">
                    <strong>Agent implementation preflight</strong>
                    <p>{`Status: ${CODE_STATUS_LABELS[run.code_handoff.status] || 'Source checkout needed'}.`}</p>
                    {['ready', 'checkout_check', 'review_changed'].includes(
                        run.code_handoff.status,
                    ) && <p>No code worker started.</p>}
                    <p>{`Source checkout: ${run.code_handoff.source_checkout}`}</p>
                    <p>{run.code_handoff.next_action}</p>
                </div>
            )}
            {run.session_id && <a href={`codex://threads/${run.session_id}`}>Open Codex session</a>}
            {run.worktree_path && (
                <small>{`Local patch: ${run.worktree_path} · base ${(run.base_sha && run.base_sha.slice(0, 12)) || 'unknown'}. No PR created.`}</small>
            )}
            {run.checkout_name && (
                <small>
                    {run.checkout_name === 'triage-workspace'
                        ? 'Scope: issue-level triage; no local source checkout selected'
                        : `Source checkout: ${run.checkout_name}`}
                </small>
            )}
            {!!(run.used_note_ids && run.used_note_ids.length) && (
                <details>
                    <summary>{`Local notes included in this run (${run.used_note_ids.length})`}</summary>
                    <ul>
                        {_.map(run.used_note_ids, noteID => {
                            const note = _.findWhere(notes, {id: noteID});
                            return (
                                <li key={noteID}>{note ? note.body : `Saved note ${noteID}`}</li>
                            );
                        })}
                    </ul>
                </details>
            )}
            <small>{`Requested model: ${run.model} · ${run.input_tokens ?? 'pending'} input tokens (${run.cached_input_tokens ?? 'pending'} cached), ${run.output_tokens ?? 'pending'} output tokens`}</small>
            {run.estimated_usd !== null && run.estimated_usd !== undefined && (
                <small>{`API-equivalent estimate: $${run.estimated_usd.toFixed(4)} (not a billed charge)`}</small>
            )}
            {run.error && <p role="alert">{run.error}</p>}
            {run.summary && !run.summary.trim().startsWith('{') && (
                <details>
                    <summary>Full report</summary>
                    <pre>{run.summary}</pre>
                </details>
            )}
            {!!(run.activity && run.activity.length) && (
                <details>
                    <summary>Technical activity</summary>
                    <ol>
                        {_.map(run.activity, (event, index) => (
                            <li key={`${event.at}-${index}`}>{`${event.at}: ${event.detail}`}</li>
                        ))}
                    </ol>
                </details>
            )}
        </div>
    );
}

WorkdayResult.propTypes = propTypes;
WorkdayResult.defaultProps = defaultProps;

export default WorkdayResult;
