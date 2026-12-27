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
        result: PropTypes.object,
        summary: PropTypes.string,
        error: PropTypes.string,
        activity: PropTypes.arrayOf(PropTypes.object),
    }).isRequired,
};
const NEXT_OWNER_LABELS = {user: 'You', other: 'Someone else', agent: 'Agent'};

function WorkdayResult({run}) {
    const result = run.result;
    return (
        <div className="k2-workday-result">
            <span className="k2-workday-result-status">{run.status}</span>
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
                    {result.next_step && (
                        <p>
                            <strong>Next step:</strong> {result.next_step}
                        </p>
                    )}
                    {NEXT_OWNER_LABELS[result.next_owner] && (
                        <p>
                            <strong>Next owner:</strong> {NEXT_OWNER_LABELS[result.next_owner]}
                        </p>
                    )}
                    {result.question && (
                        <p>
                            <strong>Question for you:</strong> {result.question}
                        </p>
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
            {run.session_id && <a href={`codex://threads/${run.session_id}`}>Open Codex session</a>}
            {run.checkout_name && (
                <small>
                    {run.checkout_name === 'triage-workspace'
                        ? 'Scope: issue-level triage; no local source checkout selected'
                        : `Source checkout: ${run.checkout_name}`}
                </small>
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

export default WorkdayResult;
