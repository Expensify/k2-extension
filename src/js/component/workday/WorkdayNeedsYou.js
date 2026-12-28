import React from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import * as Todo from '../../lib/actions/Todo';

const propTypes = {
    renderHandoff: PropTypes.func.isRequired,
    latestRun: PropTypes.shape({
        id: PropTypes.string,
        issue_url: PropTypes.string,
        status: PropTypes.string,
    }),
    getIssueSnapshot: PropTypes.func.isRequired,
    onCountChange: PropTypes.func.isRequired,
};
const defaultProps = {latestRun: null};

class WorkdayNeedsYou extends React.Component {
    constructor(props) {
        super(props);
        this.state = {
            decisions: [],
            reviews: [],
            attentionCount: null,
            guidance: {},
            dismissReasons: {},
            actors: {},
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
                reviews: response.handoff_reviews || [],
                attentionCount: Number.isInteger(response.attention_count)
                    ? response.attention_count
                    : null,
                error: null,
                needsPermission: false,
            });
            this.props.onCountChange(
                Number.isInteger(response.attention_count) ? response.attention_count : null,
            );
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

    nextActor(decision) {
        return (
            this.state.actors[decision.id] ||
            (['agent', 'user'].includes(decision.next_owner) ? decision.next_owner : '')
        );
    }

    respond(decision, choice) {
        const guidance =
            choice === 'dismiss'
                ? this.state.dismissReasons[decision.id] || ''
                : this.state.guidance[decision.id] || '';
        const actor = this.nextActor(decision);
        if (['revise', 'ask_clarification'].includes(choice) && !guidance.trim()) {
            this.setState({
                error:
                    choice === 'revise'
                        ? 'Enter revised guidance before sending it.'
                        : 'Enter a clarification question before saving it.',
            });
            return;
        }
        if (choice === 'dismiss' && !guidance.trim()) {
            this.setState({error: 'Enter a reason before dismissing this request.'});
            return;
        }
        this.setState({busy: true, error: null});
        const snapshot = ['approve_agent', 'revise', 'user_take', 'ask_clarification'].includes(
            choice,
        )
            ? this.props.getIssueSnapshot(decision.issue_url)
            : Promise.resolve(null);
        snapshot
            .then(issue =>
                Todo.workdayRequest('decision-respond', {
                    id: decision.id,
                    choice,
                    actor,
                    guidance: ['revise', 'ask_clarification', 'dismiss'].includes(choice)
                        ? guidance
                        : '',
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
        const actor = this.nextActor(decision);
        const proposedActor =
            {agent: 'Agent', user: 'You', other: 'Someone else'}[decision.next_owner] ||
            'Not identified in this run';
        const guidanceLabel =
            {
                ask_clarification: 'Your clarification question:',
                dismiss: 'Why you dismissed it:',
            }[decision.response_kind] || 'Your revised guidance:';
        return (
            <li key={decision.id} className="k2-workday-decision">
                <div>
                    <a href={decision.issue_url} target="_blank" rel="noopener noreferrer">
                        {decision.title}
                    </a>
                    <span className="k2-workday-decision-status">{decision.status}</span>
                    <span className="k2-workday-decision-status">
                        {decision.source === 'worker' ? 'Worker request' : 'Test request'}
                    </span>
                </div>
                {this.props.renderHandoff(decision.issue_url)}
                <p>
                    <strong>Question:</strong> {decision.question}
                </p>
                <p>
                    <strong>Proposed next step:</strong> {decision.proposed_action}
                </p>
                <p>
                    <strong>Proposed next actor:</strong> {proposedActor}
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
                {decision.chosen_owner && (
                    <p>
                        <strong>You chose:</strong>{' '}
                        {decision.chosen_owner === 'agent'
                            ? 'Agent works next'
                            : 'You handle the next step'}
                    </p>
                )}
                {decision.guidance && (
                    <p>
                        <strong>{guidanceLabel}</strong> {decision.guidance}
                    </p>
                )}
                {snoozed && (
                    <p>{`Snoozed until ${new Date(decision.snoozed_until).toLocaleString()}`}</p>
                )}
                {['pending', 'snoozed'].includes(decision.status) && (
                    <details>
                        <summary>Dismiss unnecessary request</summary>
                        <label htmlFor={`k2-dismiss-${decision.id}`}>Reason for dismissal</label>
                        <textarea
                            id={`k2-dismiss-${decision.id}`}
                            aria-label={`Reason to dismiss ${decision.title}`}
                            value={this.state.dismissReasons[decision.id] || ''}
                            onChange={event => {
                                const value = event.target.value;
                                this.setState(prevState => ({
                                    dismissReasons: {
                                        ...prevState.dismissReasons,
                                        [decision.id]: value,
                                    },
                                    error:
                                        prevState.error ===
                                        'Enter a reason before dismissing this request.'
                                            ? null
                                            : prevState.error,
                                }));
                            }}
                        />
                        <button
                            type="button"
                            className="btn btn-sm"
                            disabled={this.state.busy}
                            onClick={() => this.respond(decision, 'dismiss')}
                        >
                            Dismiss as unnecessary
                        </button>
                    </details>
                )}
                {pending && (
                    <div className="k2-workday-decision-input">
                        <label htmlFor={`k2-actor-${decision.id}`}>Who should act next?</label>
                        <select
                            id={`k2-actor-${decision.id}`}
                            value={actor}
                            onChange={event => {
                                const value = event.target.value;
                                this.setState(prevState => ({
                                    actors: {...prevState.actors, [decision.id]: value},
                                    guidance: {...prevState.guidance, [decision.id]: ''},
                                    error: null,
                                }));
                            }}
                        >
                            <option value="">Choose who acts next</option>
                            <option value="agent">Agent works next</option>
                            <option value="user">I handle the next step</option>
                        </select>
                        {actor && (
                            <div>
                                <label htmlFor={`k2-guidance-${decision.id}`}>
                                    {actor === 'agent'
                                        ? 'Revised guidance (required to send a revision)'
                                        : 'Clarification question (required to request an answer)'}
                                </label>
                                <textarea
                                    id={`k2-guidance-${decision.id}`}
                                    aria-label={`${actor === 'agent' ? 'Revised guidance' : 'Clarification question'} for ${decision.title}`}
                                    placeholder={
                                        actor === 'agent'
                                            ? 'What should change about the proposed next step?'
                                            : 'What do you need explained before you do this?'
                                    }
                                    value={this.state.guidance[decision.id] || ''}
                                    onChange={event => {
                                        const value = event.target.value;
                                        this.setState(prevState => ({
                                            guidance: {...prevState.guidance, [decision.id]: value},
                                            error: [
                                                'Enter revised guidance before sending it.',
                                                'Enter a clarification question before saving it.',
                                            ].includes(prevState.error)
                                                ? null
                                                : prevState.error,
                                        }));
                                    }}
                                />
                            </div>
                        )}
                        <div>
                            {actor === 'agent' && (
                                <>
                                    <button
                                        type="button"
                                        className="btn btn-sm"
                                        disabled={this.state.busy}
                                        onClick={() => this.respond(decision, 'approve_agent')}
                                    >
                                        Approve agent work
                                    </button>
                                    <button
                                        type="button"
                                        className="btn btn-sm"
                                        disabled={this.state.busy}
                                        onClick={() => this.respond(decision, 'revise')}
                                    >
                                        Send revised guidance
                                    </button>
                                </>
                            )}
                            {actor === 'user' && (
                                <>
                                    <button
                                        type="button"
                                        className="btn btn-sm"
                                        disabled={this.state.busy}
                                        onClick={() => this.respond(decision, 'user_take')}
                                    >
                                        I’ll handle it
                                    </button>
                                    <button
                                        type="button"
                                        className="btn btn-sm"
                                        disabled={this.state.busy}
                                        onClick={() => this.respond(decision, 'ask_clarification')}
                                    >
                                        Save clarification request
                                    </button>
                                </>
                            )}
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
                {['waiting_user', 'stale'].includes(decision.status) && (
                    <button
                        type="button"
                        className="btn btn-sm"
                        disabled={this.state.busy}
                        onClick={() => this.respond(decision, 'complete')}
                    >
                        {decision.status === 'stale'
                            ? 'Dismiss stale request'
                            : 'Mark your step done'}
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
        return (
            <section className="k2-workday-needs-you">
                <h3>{`Needs you (${this.state.attentionCount === null ? '?' : this.state.attentionCount})`}</h3>
                <p>
                    Worker questions appear here automatically. You can also create a test request
                    from a saved run. Responses are saved, but this pilot does not resume Codex,
                    send messages, or execute a query.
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
                {_.map(this.state.reviews, row => (
                    <section key={row.url}>
                        <strong>Review handoff</strong> <a href={row.url}>{row.title}</a>
                        {this.props.renderHandoff(row.url)}
                    </section>
                ))}
                <ul>{_.map(this.state.decisions, decision => this.renderDecision(decision))}</ul>
            </section>
        );
    }
}

WorkdayNeedsYou.propTypes = propTypes;
WorkdayNeedsYou.defaultProps = defaultProps;

export default WorkdayNeedsYou;
