import React from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import * as Todo from '../../lib/actions/Todo';

const propTypes = {
    latestRun: PropTypes.shape({
        id: PropTypes.string,
        issue_url: PropTypes.string,
        status: PropTypes.string,
    }),
    getIssueSnapshot: PropTypes.func.isRequired,
};
const defaultProps = {latestRun: null};

class WorkdayNeedsYou extends React.Component {
    constructor(props) {
        super(props);
        this.state = {
            decisions: [],
            guidance: {},
            busy: false,
            error: null,
            needsPermission: false,
        };
        this.loadDecisions = this.loadDecisions.bind(this);
        this.createDemo = this.createDemo.bind(this);
        this.respond = this.respond.bind(this);
    }

    componentDidMount() {
        this.loadDecisions();
        this.interval = setInterval(this.loadDecisions, 60000);
    }

    componentWillUnmount() {
        clearInterval(this.interval);
    }

    loadDecisions() {
        Todo.workdayRequest('decisions').then(response => {
            if (!response.success) {
                this.setState({error: response.error, needsPermission: !!response.needsPermission});
                return;
            }
            this.setState({
                decisions: response.decisions,
                error: null,
                needsPermission: false,
            });
        });
    }

    createDemo() {
        const run = this.props.latestRun;
        if (!run || run.status !== 'complete') {
            this.setState({error: 'Open a completed Workday run before trying the input handoff.'});
            return;
        }
        this.setState({busy: true, error: null});
        this.props
            .getIssueSnapshot(run.issue_url)
            .then(issue => {
                if (!issue) {
                    throw new Error(
                        'The issue is no longer in your Daily, Weekly, or Monthly queue.',
                    );
                }
                return Todo.workdayRequest('decision-demo', {run_id: run.id, issue});
            })
            .then(response => {
                if (!response.success) {
                    throw new Error(response.error);
                }
                this.loadDecisions();
            })
            .catch(error => this.setState({error: error.message}))
            .finally(() => this.setState({busy: false}));
    }

    respond(decision, choice) {
        const guidance = this.state.guidance[decision.id] || '';
        if (choice === 'revise' && !guidance.trim()) {
            this.setState({error: 'Enter revised guidance before sending it.'});
            return;
        }
        this.setState({busy: true, error: null});
        const snapshot = ['approve', 'revise'].includes(choice)
            ? this.props.getIssueSnapshot(decision.issue_url)
            : Promise.resolve(null);
        snapshot
            .then(issue =>
                Todo.workdayRequest('decision-respond', {
                    id: decision.id,
                    choice,
                    guidance: choice === 'revise' ? guidance : '',
                    issue,
                }),
            )
            .then(response => {
                if (!response.success) {
                    throw new Error(response.error);
                }
                this.loadDecisions();
            })
            .catch(error => this.setState({error: error.message}))
            .finally(() => this.setState({busy: false}));
    }

    renderDecision(decision) {
        const pending = decision.status === 'pending';
        const snoozed = decision.status === 'snoozed';
        return (
            <li key={decision.id} className="k2-workday-decision">
                <div>
                    <a href={decision.issue_url} target="_blank" rel="noopener noreferrer">
                        {decision.title}
                    </a>
                    <span className="k2-workday-decision-status">{decision.status}</span>
                </div>
                <p>
                    <strong>Question:</strong> {decision.question}
                </p>
                <p>
                    <strong>Proposed next step:</strong> {decision.proposed_action}
                </p>
                {!!decision.evidence_links.length && (
                    <p>
                        <strong>Evidence:</strong>{' '}
                        {_.map(decision.evidence_links, (url, index) => (
                            <a
                                key={`${url}-${index}`}
                                href={url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="k2-workday-decision-evidence"
                            >
                                {index + 1}
                            </a>
                        ))}
                    </p>
                )}
                {decision.session_id && (
                    <a href={`codex://threads/${decision.session_id}`}>
                        Open original Codex session
                    </a>
                )}
                {decision.check_result && <p>{decision.check_result}</p>}
                {decision.guidance && (
                    <p>
                        <strong>Your guidance:</strong> {decision.guidance}
                    </p>
                )}
                {snoozed && (
                    <p>{`Snoozed until ${new Date(decision.snoozed_until).toLocaleString()}`}</p>
                )}
                {pending && (
                    <div className="k2-workday-decision-input">
                        <label htmlFor={`k2-guidance-${decision.id}`}>
                            Revised guidance (required to send)
                        </label>
                        <textarea
                            id={`k2-guidance-${decision.id}`}
                            aria-label={`Revised guidance for ${decision.title}`}
                            placeholder="What should change about the proposed next step?"
                            value={this.state.guidance[decision.id] || ''}
                            onChange={event => {
                                const value = event.target.value;
                                this.setState(prevState => ({
                                    guidance: {...prevState.guidance, [decision.id]: value},
                                    error:
                                        prevState.error ===
                                        'Enter revised guidance before sending it.'
                                            ? null
                                            : prevState.error,
                                }));
                            }}
                        />
                        <div>
                            <button
                                type="button"
                                className="btn btn-sm"
                                disabled={this.state.busy}
                                onClick={() => this.respond(decision, 'approve')}
                            >
                                Approve next step
                            </button>
                            <button
                                type="button"
                                className="btn btn-sm"
                                disabled={this.state.busy}
                                onClick={() => this.respond(decision, 'revise')}
                            >
                                Send revised guidance
                            </button>
                            <button
                                type="button"
                                className="btn btn-sm"
                                disabled={this.state.busy}
                                onClick={() => this.respond(decision, 'snooze')}
                            >
                                Snooze one day
                            </button>
                        </div>
                    </div>
                )}
                {snoozed && (
                    <button
                        type="button"
                        className="btn btn-sm"
                        disabled={this.state.busy}
                        onClick={() => this.respond(decision, 'reopen')}
                    >
                        Reopen now
                    </button>
                )}
                <details>
                    <summary>Decision activity</summary>
                    <ol>
                        {_.map(decision.events, (event, index) => (
                            <li
                                key={`${event.at}-${index}`}
                            >{`${new Date(event.at).toLocaleString()}: ${event.detail}`}</li>
                        ))}
                    </ol>
                </details>
            </li>
        );
    }

    render() {
        const pendingCount = _.filter(
            this.state.decisions,
            item => item.status === 'pending',
        ).length;
        return (
            <section className="k2-workday-needs-you">
                <h3>{`Needs you (${pendingCount})`}</h3>
                <p>
                    Local simulation: these choices are saved with the original investigation. They
                    do not run Codex, send messages, or execute a query.
                </p>
                <div className="k2-workday-needs-you-controls">
                    <button
                        type="button"
                        className="btn btn-sm"
                        disabled={
                            this.state.busy ||
                            !this.props.latestRun ||
                            this.props.latestRun.status !== 'complete'
                        }
                        onClick={this.createDemo}
                    >
                        Create test request from latest run
                    </button>
                    <button type="button" className="btn btn-sm" onClick={this.loadDecisions}>
                        Refresh requests
                    </button>
                </div>
                {this.state.error && <p role="alert">{this.state.error}</p>}
                {this.state.needsPermission && (
                    <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => Todo.requestPermission('companion')}
                    >
                        Allow local companion
                    </button>
                )}
                {!this.state.decisions.length && <p>No input requests yet.</p>}
                <ul>{_.map(this.state.decisions, decision => this.renderDecision(decision))}</ul>
            </section>
        );
    }
}

WorkdayNeedsYou.propTypes = propTypes;
WorkdayNeedsYou.defaultProps = defaultProps;

export default WorkdayNeedsYou;
