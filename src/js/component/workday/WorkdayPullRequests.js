import React from 'react';
import PropTypes from 'prop-types';
import _ from 'underscore';
import WorkdayPREvidence from './WorkdayPREvidence';
import * as Todo from '../../lib/actions/Todo';
import * as API from '../../lib/api';

class WorkdayPullRequests extends React.Component {
    constructor(props) {
        super(props);
        this.state = {
            busy: false,
            report: null,
            error: null,
            steps: [],
            vmQueue: null,
            queueError: null,
        };
    }

    componentDidMount() {
        this.progressTimer = setInterval(() => {
            const queue = this.state.vmQueue;
            if (
                !this.props.open ||
                this.polling ||
                this.scanning ||
                (!(queue && (queue.enabled || queue.active || _.some(queue.tasks, 'retest_id'))) &&
                    !_.some(this.state.steps, step => step.status === 'running'))
            ) {
                return;
            }
            this.polling = true;
            this.updateSteps()
                .catch(error => this.setState({queueError: error.message}))
                .finally(() => {
                    this.polling = false;
                });
        }, 5000);
    }

    componentWillUnmount() {
        clearInterval(this.progressTimer);
    }

    async updateSteps(command = 'pr-steps', data = {}) {
        const result = await Todo.workdayRequest(command, data);
        if (!result.success) {
            throw new Error(result.error || 'Could not load the PR queue.');
        }
        const vmTasks = _.groupBy((result.vm_queue && result.vm_queue.tasks) || [], 'run_id');
        this.setState({
            steps: _.map(result.steps, step => ({...step, vmTasks: vmTasks[step.run_id] || []})),
            vmQueue: result.vm_queue,
            queueError: null,
        });
        return result.steps;
    }

    async checkVM() {
        this.setState({checkingVM: true});
        try {
            const result = await Todo.workdayRequest('vm-queue-health');
            this.setState({
                vmHealth: result.detail || result.error || 'Controller check unavailable.',
            });
        } catch (err) {
            this.setState({vmHealth: err.message});
        } finally {
            this.setState({checkingVM: false});
        }
    }

    async verifySavedSteps(rows) {
        const steps = await this.updateSteps();
        const eligible = _.filter(steps, plan => {
            const row = _.find(rows, item => item.pr.url === plan.url);
            return (
                row &&
                !plan.run_id &&
                row.actions[0].action !== 'On hold' &&
                (!row.pr.headRefOid || row.pr.headRefOid === plan.head) &&
                (plan.status === 'awaiting verification' || row.needsLocalEvidence)
            );
        });
        for (const plan of eligible) {
            try {
                // eslint-disable-next-line no-await-in-loop
                await this.updateSteps('pr-step-verify', {url: plan.url, head: plan.head});
            } catch (error) {
                this.setState({queueError: error.message});
            }
        }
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
            await this.verifySavedSteps(report.rows).catch(error =>
                this.setState({queueError: error.message}),
            );
        } catch (error) {
            this.setState({error: error.message});
        } finally {
            this.scanning = false;
            this.setState({busy: false});
        }
    }

    render() {
        const {open, onToggle} = this.props;
        const {report, busy, error, checked, vmQueue} = this.state;
        let vmControl = 'Start VM queue';
        if (vmQueue && vmQueue.enabled) {
            vmControl = vmQueue.paused ? 'Resume VM queue' : 'Pause VM queue';
        }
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
                        {this.state.vmQueue && (
                            <section aria-label="PR VM queue">
                                <h4>PR VM queue ({this.state.vmQueue.tasks.length})</h4>
                                <button
                                    className="btn btn-sm"
                                    type="button"
                                    onClick={() =>
                                        this.updateSteps('vm-queue-pause', {
                                            paused:
                                                this.state.vmQueue.enabled &&
                                                !this.state.vmQueue.paused,
                                        }).catch(queueError =>
                                            this.setState({queueError: queueError.message}),
                                        )
                                    }
                                >
                                    {vmControl}
                                </button>
                                <button
                                    className="btn btn-sm"
                                    type="button"
                                    disabled={this.state.checkingVM}
                                    onClick={() => this.checkVM()}
                                >
                                    {this.state.checkingVM
                                        ? 'Checking controller…'
                                        : 'Check VM controller'}
                                </button>
                                {this.state.vmHealth && <p role="status">{this.state.vmHealth}</p>}
                                <p role="status">
                                    {this.state.vmQueue.message ||
                                        'Start the queue to check eligible patches one at a time.'}
                                </p>
                                {this.state.vmQueue.active && (
                                    <p>
                                        <a href={this.state.vmQueue.active.url}>
                                            PR #{this.state.vmQueue.active.url.split('/').pop()}
                                        </a>
                                        {' · '}
                                        {this.state.vmQueue.active.detail}
                                    </p>
                                )}
                                {this.state.vmQueue.tasks.length === 0 && (
                                    <p>No focused Web integration tests queued.</p>
                                )}
                                <ol>
                                    {_.map(this.state.vmQueue.tasks, task => (
                                        <li key={task.run_id + task.fixture}>
                                            <a href={task.url}>
                                                Web-Expensify #{task.url.split('/').pop()}
                                            </a>
                                            {' · '}
                                            {task.fixture.split('/').pop()}
                                            {' · '}
                                            {task.status}
                                            {task.retest_action && (
                                                <button
                                                    className="btn btn-sm"
                                                    type="button"
                                                    onClick={() =>
                                                        this.updateSteps(
                                                            'vm-queue-retest',
                                                            task.retest_action,
                                                        ).catch(queueError =>
                                                            this.setState({
                                                                queueError: queueError.message,
                                                            }),
                                                        )
                                                    }
                                                >
                                                    Queue retest
                                                </button>
                                            )}
                                            {task.retest_id &&
                                                task.status === 'Retest queued' &&
                                                (!vmQueue.enabled ||
                                                    vmQueue.paused ||
                                                    vmQueue.workday_paused) && (
                                                    <p>
                                                        {vmQueue.workday_paused
                                                            ? 'Resume Workday'
                                                            : vmControl}{' '}
                                                        to run this retest.
                                                    </p>
                                                )}
                                            {task.receipt && (
                                                <p>
                                                    Last result: {task.receipt.status} ·{' '}
                                                    {task.receipt.detail} ·{' '}
                                                    {new Date(
                                                        task.receipt.checked_at,
                                                    ).toLocaleString()}
                                                </p>
                                            )}
                                            {task.test_history &&
                                                (task.test_history.length > 1 || !task.receipt) && (
                                                    <details>
                                                        <summary>
                                                            Test history ({task.test_history.length}
                                                            )
                                                        </summary>
                                                        <ol>
                                                            {_.map(task.test_history, receipt => (
                                                                <li
                                                                    key={
                                                                        receipt.request_id ||
                                                                        receipt.patch_sha256
                                                                    }
                                                                >
                                                                    {receipt.test_case &&
                                                                        `${receipt.test_case} · `}
                                                                    {receipt.status} ·{' '}
                                                                    {new Date(
                                                                        receipt.checked_at,
                                                                    ).toLocaleString()}{' '}
                                                                    · {receipt.detail}
                                                                </li>
                                                            ))}
                                                        </ol>
                                                    </details>
                                                )}
                                        </li>
                                    ))}
                                </ol>
                            </section>
                        )}
                        {checked && <span> Last successful scan {checked}</span>}
                        {error && <p role="alert">{error}</p>}
                        {this.state.queueError && (
                            <p role="alert">PR queue · {this.state.queueError}</p>
                        )}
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
                                        <WorkdayPREvidence
                                            key={`${pr.id}-${checked}`}
                                            pr={pr}
                                            related={related}
                                            plan={_.find(
                                                this.state.steps,
                                                entry =>
                                                    entry.url === pr.url &&
                                                    (!pr.headRefOid ||
                                                        entry.head === pr.headRefOid),
                                            )}
                                            updateSteps={(command, data) =>
                                                this.updateSteps(command, data)
                                            }
                                        >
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
