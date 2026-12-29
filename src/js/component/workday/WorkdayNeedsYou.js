import * as IssueTitle from '../../lib/issueTitle';
import React from 'react';
import WorkdayClosingDraft from './WorkdayClosingDraft';
import _ from 'underscore';
import PropTypes from 'prop-types';
import * as API from '../../lib/api';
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
            closureIssues: {},
            reviews: [],
            examples: [],
            attentionCount: null,
            activeDecision: null,
            followupMessage: null,
            refreshing: false,
            refreshStatus: null,
            guidance: {},
            dismissReasons: {},
            actors: {},
            busy: false,
            error: null,
            needsPermission: false,
        };
        this.requestID = 0;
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
        this.requestID += 1;
    }

    async loadDecisions() {
        const requestID = ++this.requestID;
        this.setState({refreshing: true});
        try {
            let response = await Todo.workdayRequest('decisions');
            if (requestID !== this.requestID) {
                return;
            }
            if (!response.success) {
                this.setState({
                    error: response.error || 'Could not refresh requests.',
                    needsPermission: !!response.needsPermission,
                    refreshing: false,
                    refreshStatus: null,
                });
                return;
            }
            const closureIssues = {};
            let closureWarning = null;
            const candidates = _.filter(response.decisions, decision => decision.closure);
            if (candidates.length) {
                try {
                    const urls = _.uniq(_.pluck(candidates, 'issue_url'));
                    const issues = await API.getIssuesAndPullRequests(urls, true);
                    if (requestID !== this.requestID) {
                        return;
                    }
                    _.each(issues, (issue, index) => {
                        if (!issue || issue.url !== urls[index]) {
                            return;
                        }
                        closureIssues[issue.url] = issue;
                    });
                    const closed = _.filter(candidates, decision => {
                        const issue = closureIssues[decision.issue_url];
                        return issue && issue.state === 'CLOSED' && issue.closedAt;
                    });
                    if (closed.length) {
                        const reconciled = await Todo.workdayRequest('closure-sync', {
                            issues: _.map(closed, decision => {
                                const issue = closureIssues[decision.issue_url];
                                return {
                                    id: decision.id,
                                    url: issue.url,
                                    closed_at: issue.closedAt,
                                    reason: issue.stateReason,
                                };
                            }),
                        });
                        if (!reconciled.success) {
                            throw new Error(reconciled.error);
                        }
                        response = reconciled;
                    }
                } catch (error) {
                    closureWarning =
                        error.message || 'Could not refresh GitHub closure information.';
                }
            }
            if (requestID !== this.requestID) {
                return;
            }
            const reviews = response.handoff_reviews || [];
            const examples = response.routing_examples || [];
            const attentionCount = Number.isInteger(response.attention_count)
                ? response.attention_count
                : null;
            const checkedAt = new Date().toLocaleTimeString();
            this.setState(previous => {
                const unchanged =
                    previous.attentionCount === attentionCount &&
                    _.isEqual(previous.decisions, response.decisions) &&
                    _.isEqual(previous.reviews, reviews) &&
                    _.isEqual(previous.examples, examples);
                return {
                    decisions: response.decisions,
                    closureIssues,
                    examples,
                    reviews,
                    attentionCount,
                    refreshStatus: unchanged
                        ? `Checked at ${checkedAt}. No changes.`
                        : `Requests updated at ${checkedAt}.`,
                    refreshing: false,
                    error: closureWarning,
                    needsPermission: false,
                };
            });
            this.props.onCountChange(attentionCount);
        } catch (error) {
            if (requestID === this.requestID) {
                this.setState({
                    refreshing: false,
                    refreshStatus: null,
                    error: error.message || 'Could not refresh requests.',
                });
            }
        }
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

    respond(decision, choice, continueNow = false) {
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
        return snapshot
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
            .then(async response => {
                if (!response.success) {
                    throw new Error(response.error);
                }
                if (
                    continueNow &&
                    response.decision &&
                    response.decision.status === 'ready' &&
                    _.get(response.decision, ['routing', 'owner']) === 'agent' &&
                    decision.source === 'worker'
                ) {
                    await this.runEvidenceCheck(response.decision, true);
                    return;
                }
                if (continueNow) {
                    this.setState({
                        activeDecision: decision.id,
                        followupMessage:
                            _.get(response.decision, 'check_result') ||
                            'Review the updated request before continuing.',
                    });
                }
                await this.loadDecisions();
            })
            .catch(error => this.setState({error: error.message}))
            .finally(() => this.setState({busy: false}));
    }

    async runEvidenceCheck(decision, guidanceSaved = false) {
        this.setState({busy: true, error: null});
        this.setState({
            activeDecision: decision.id,
            followupMessage: 'Checking the current board and comments…',
        });
        try {
            const issue = await this.props.getIssueSnapshot(decision.issue_url);
            if (!issue || issue.state !== 'Ready for triage') {
                throw new Error('This issue is no longer ready on your board. Refresh requests.');
            }
            const comments = await API.getIssueCommentsForWorkday(issue.url);
            const response = await Todo.workdayRequest('start', {
                followup_id: decision.id,
                requested_issue_url: issue.url,
                queue: [{...issue, comments}],
                all_issue_types: true,
            });
            if (!response.success) {
                throw new Error(response.error);
            }
            this.setState({followupMessage: 'Read-only follow-up started.'});
        } catch (error) {
            this.setState({
                followupMessage: (guidanceSaved ? 'Guidance saved. ' : '') + error.message,
            });
        } finally {
            await this.loadDecisions();
            this.setState({busy: false});
        }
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
                        {IssueTitle.numberedIssueTitle(decision.title, decision.issue_url)}
                    </a>
                    <span className="k2-workday-decision-status">{decision.status}</span>
                    <span className="k2-workday-decision-status">
                        {decision.source === 'worker' ? 'Worker request' : 'Test request'}
                    </span>
                </div>
                {decision.id === this.state.activeDecision && (
                    <p role="status">{this.state.followupMessage}</p>
                )}
                {this.props.renderHandoff(decision.issue_url)}
                <p>
                    <strong>Question:</strong> {decision.question}
                </p>
                <p>
                    <strong>Proposed next step:</strong> {decision.proposed_action}
                </p>
                <p>
                    <strong>Original proposed actor:</strong> {proposedActor}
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
                {decision.routing && (
                    <div>
                        <strong>
                            Routing replay ·{' '}
                            {
                                {
                                    agent: 'Agent first',
                                    dependency: 'Waiting for prerequisite',
                                    user: 'You',
                                }[decision.routing.owner]
                            }
                        </strong>
                        <p>{decision.routing.reason}</p>
                        {decision.routing.owner === 'agent' &&
                            !(pending && actor === 'agent' && decision.source === 'worker') && (
                                <button
                                    type="button"
                                    className="btn btn-sm"
                                    disabled={this.state.busy}
                                    onClick={() => this.runEvidenceCheck(decision)}
                                >
                                    Run one read-only follow-up
                                </button>
                            )}
                    </div>
                )}
                {decision.closure && (
                    <WorkdayClosingDraft
                        decision={decision}
                        issue={this.state.closureIssues[decision.issue_url]}
                    />
                )}
                {decision.saved_closure_draft && (
                    <details>
                        <summary>Last saved closing draft</summary>
                        <p>{decision.saved_closure_draft.body}</p>
                    </details>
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
                            aria-label={`Reason to dismiss ${IssueTitle.numberedIssueTitle(decision.title, decision.issue_url)}`}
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
                                        ? 'Guidance for the read-only follow-up (optional)'
                                        : 'Clarification question (saved locally; no worker starts)'}
                                </label>
                                <textarea
                                    id={`k2-guidance-${decision.id}`}
                                    aria-label={`${actor === 'agent' ? 'Revised guidance' : 'Clarification question'} for ${IssueTitle.numberedIssueTitle(decision.title, decision.issue_url)}`}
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
                            {actor === 'agent' && decision.source === 'worker' && (
                                <button
                                    type="button"
                                    className="btn btn-sm"
                                    disabled={this.state.busy}
                                    onClick={() =>
                                        this.respond(
                                            decision,
                                            (this.state.guidance[decision.id] || '').trim()
                                                ? 'revise'
                                                : 'approve_agent',
                                            true,
                                        )
                                    }
                                >
                                    Continue with read-only follow-up
                                </button>
                            )}
                            {actor === 'agent' && decision.source !== 'worker' && (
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
                            <button
                                type="button"
                                className="btn btn-sm"
                                disabled={this.state.busy}
                                onClick={() => this.respond(decision, 'snooze_week')}
                            >
                                Snooze one week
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
        const focused = _.find(this.state.decisions, d => d.id === this.state.activeDecision);
        const [needsAnswer, other] = _.partition(
            _.filter(this.state.decisions, d => d !== focused),
            decision =>
                ['pending', 'stale', 'waiting_user'].includes(decision.status) &&
                (!decision.routing || decision.routing.owner === 'user'),
        );
        const [scheduled, history] = _.partition(other, decision =>
            ['agent', 'dependency'].includes(decision.routing && decision.routing.owner),
        );
        return (
            <section className="k2-workday-needs-you">
                <h3>{`Needs you (${this.state.attentionCount === null ? '?' : this.state.attentionCount})`}</h3>
                <p>
                    Workday checks whether an agent can gather more evidence before asking you. The
                    count includes questions and handoffs waiting on you. Agent follow-ups run
                    during Workday. Dependency checks become eligible the next day.
                </p>
                <details>
                    <summary>Evidence-first routing · past corrections</summary>
                    <p>
                        Issue guidance applies to that issue. These corrections match a reviewed
                        rule for gathering evidence before asking you.
                    </p>
                    {_.map(this.state.examples, (example, index) => (
                        <p key={index}>
                            <a href={example.issue_url}>#{example.issue_url.split('/').pop()}</a>{' '}
                            {example.reason}
                        </p>
                    ))}
                </details>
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
                    <button
                        type="button"
                        className="btn btn-sm"
                        onClick={this.loadDecisions}
                        disabled={this.state.refreshing}
                    >
                        {this.state.refreshing ? 'Refreshing requests…' : 'Refresh requests'}
                    </button>
                    <span role="status">{!this.state.refreshing && this.state.refreshStatus}</span>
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
                        <strong>Review handoff</strong>{' '}
                        <a href={row.url}>{IssueTitle.numberedIssueTitle(row.title, row.url)}</a>
                        {this.props.renderHandoff(row.url)}
                    </section>
                ))}
                {focused && <ul>{this.renderDecision(focused)}</ul>}
                <ul>{_.map(needsAnswer, decision => this.renderDecision(decision))}</ul>
                {!!scheduled.length && (
                    <details>
                        <summary>{`Agent and dependency follow-ups (${scheduled.length})`}</summary>
                        <ul>{_.map(scheduled, decision => this.renderDecision(decision))}</ul>
                    </details>
                )}
                {!!history.length && (
                    <details>
                        <summary>Other requests and past decisions</summary>
                        <ul>{_.map(history, decision => this.renderDecision(decision))}</ul>
                    </details>
                )}
            </section>
        );
    }
}

WorkdayNeedsYou.propTypes = propTypes;
WorkdayNeedsYou.defaultProps = defaultProps;

export default WorkdayNeedsYou;
