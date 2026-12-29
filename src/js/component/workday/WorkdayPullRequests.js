import React from 'react';
import PropTypes from 'prop-types';
import _ from 'underscore';
import WorkdayPREvidence from './WorkdayPREvidence';
import * as API from '../../lib/api';

class WorkdayPullRequests extends React.Component {
    constructor(props) {
        super(props);
        this.state = {busy: false, report: null, error: null};
    }

    async refresh(board) {
        if (this.scanning) {
            return;
        }
        this.scanning = true;
        this.setState({busy: true, error: null});
        try {
            const assigned = board || (await this.props.getBoard().catch(() => null));
            const report = await API.getWorkdayPRInventory(_.values(assigned || {}));
            if (!assigned) {
                report.warnings.push(
                    'Assigned issues could not be loaded. This scan covers authored PRs only.',
                );
            }
            this.setState({report, checked: new Date().toLocaleTimeString()});
        } catch (error) {
            this.setState({error: error.message});
        } finally {
            this.scanning = false;
            this.setState({busy: false});
        }
    }

    render() {
        const {open, onToggle} = this.props;
        const {report, busy, error, checked} = this.state;
        return (
            <>
                <button
                    className="btn btn-sm"
                    type="button"
                    aria-expanded={open}
                    onClick={() => {
                        onToggle();
                        if (!open && !report) {
                            this.refresh();
                        }
                    }}
                >
                    {open ? 'Hide PR readiness' : 'PR readiness'}
                    {report && ` (${report.rows.length})`}
                    {busy && ' · scanning…'}
                    {error && ' · scan failed'}
                    {!error && !busy && report && report.warnings.length > 0 && ' · partial scan'}
                </button>
                {open && (
                    <section className="k2-workday-preview-content">
                        <h3>PR readiness</h3>
                        <p>
                            Open PRs you authored in Expensify and open PRs linked or
                            cross-referenced on assigned issues. This scan reads GitHub metadata.
                        </p>
                        <button
                            className="btn btn-sm"
                            type="button"
                            disabled={busy}
                            onClick={() => this.refresh()}
                        >
                            Refresh PRs
                        </button>
                        {checked && <span> Last successful scan {checked}</span>}
                        {error && <p role="alert">{error}</p>}
                        {report && _.map(_.uniq(report.warnings), w => <p key={w}>{w}</p>)}
                        {report && !report.rows.length && (
                            <p>
                                {report.warnings.length
                                    ? 'No open PRs were visible in the available results.'
                                    : 'No matching open PRs.'}
                            </p>
                        )}
                        {report &&
                            _.map(
                                report.rows,
                                ({pr, actions, requested, linked, related, qaRecord}) => (
                                    <details key={pr.id}>
                                        <summary>
                                            {pr.repository.name} #{pr.number} · {pr.title} —{' '}
                                            {actions[0].action}
                                        </summary>
                                        <a href={pr.url} target="_blank" rel="noreferrer">
                                            Open pull request
                                        </a>
                                        <WorkdayPREvidence key={`${pr.id}-${checked}`} pr={pr}>
                                            <p>
                                                Requested reviewers:{' '}
                                                {requested
                                                    ? requested.join(', ') || 'None'
                                                    : 'Unavailable'}
                                            </p>
                                            {_.map(actions, a => (
                                                <p key={a.action}>
                                                    <strong>{a.action}</strong> · {a.reason}
                                                </p>
                                            ))}
                                            {qaRecord && (
                                                <p>
                                                    <a href={qaRecord}>Contributor checklist</a>
                                                </p>
                                            )}
                                        </WorkdayPREvidence>
                                        {_.map(linked, i => (
                                            <p key={i.url}>
                                                Fixed issue · <a href={i.url}>{i.url}</a> ·{' '}
                                                {i.state}
                                            </p>
                                        ))}
                                        {_.map(
                                            _.filter(
                                                related,
                                                url =>
                                                    !_.some(
                                                        linked,
                                                        i =>
                                                            i.url.toLowerCase() ===
                                                            url.toLowerCase(),
                                                    ),
                                            ),
                                            url => (
                                                <p key={url}>
                                                    Related board issue · <a href={url}>{url}</a>
                                                </p>
                                            ),
                                        )}
                                    </details>
                                ),
                            )}
                    </section>
                )}
            </>
        );
    }
}
WorkdayPullRequests.propTypes = {
    getBoard: PropTypes.func.isRequired,
    open: PropTypes.bool.isRequired,
    onToggle: PropTypes.func.isRequired,
};
export default WorkdayPullRequests;
