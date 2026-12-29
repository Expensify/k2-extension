import React, {useState} from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import * as Todo from '../../lib/actions/Todo';

function WorkdayPREvidence({pr, children}) {
    const [evidence, setEvidence] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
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
};
export default WorkdayPREvidence;
