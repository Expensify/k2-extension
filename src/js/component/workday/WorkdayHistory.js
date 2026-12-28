import React from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import * as Todo from '../../lib/actions/Todo';
import WorkdayResult from './WorkdayResult';

const propTypes = {
    onContinueSource: PropTypes.func.isRequired,
    onRecheckComments: PropTypes.func.isRequired,
    onPrepareQA: PropTypes.func.isRequired,
    onPrepareCode: PropTypes.func.isRequired,
    onStartCode: PropTypes.func.isRequired,
    latestRun: PropTypes.shape({
        id: PropTypes.string,
        status: PropTypes.string,
        issue_url: PropTypes.string,
    }),
};
const defaultProps = {latestRun: null};

function formatTime(value) {
    return new Date(value).toLocaleString();
}

function codeWorkerButtonLabel(run, busy) {
    if (busy) {
        return 'Refreshing source and issue…';
    }
    return run.code_handoff && run.code_handoff.status === 'failed'
        ? 'Retry isolated code worker'
        : 'Start isolated code worker';
}

class WorkdayHistory extends React.Component {
    constructor(props) {
        super(props);
        this.state = {
            searchInput: '',
            search: '',
            issues: [],
            issueTotal: 0,
            issueOffset: 0,
            selectedURL: null,
            notes: [],
            noteDraft: '',
            noteSaving: false,
            noteError: null,
            runs: [],
            runTotal: 0,
            runOffset: 0,
            loading: false,
            issueLoading: false,
            error: null,
            needsPermission: false,
            continuingRunID: null,
            continuationMessage: null,
            qaFixtures: [],
            fixtureError: null,
        };
        this.historyRequestID = 0;
        this.issueRequestID = 0;
        this.loadHistory = this.loadHistory.bind(this);
        this.loadIssue = this.loadIssue.bind(this);
        this.search = this.search.bind(this);
        this.loadFixtures = this.loadFixtures.bind(this);
        this.saveNote = this.saveNote.bind(this);
    }

    componentDidMount() {
        this.loadHistory();
        this.loadFixtures();
    }

    componentDidUpdate(prevProps) {
        const previous = prevProps.latestRun;
        const current = this.props.latestRun;
        if (
            previous &&
            current &&
            previous.id === current.id &&
            previous.status === current.status
        ) {
            return;
        }
        if (!previous && !current) {
            return;
        }
        this.loadHistory();
        if (this.state.selectedURL && current && this.state.selectedURL === current.issue_url) {
            this.loadIssue(current.issue_url);
        }
    }

    loadHistory(offset = 0, search = this.state.search) {
        const requestID = ++this.historyRequestID;
        this.setState(prevState => ({
            loading: true,
            error: null,
            issues: offset ? prevState.issues : [],
        }));
        Todo.workdayRequest('history', {search, offset}).then(response => {
            if (requestID !== this.historyRequestID) {
                return;
            }
            if (!response.success) {
                this.setState({
                    loading: false,
                    error: response.error,
                    needsPermission: !!response.needsPermission,
                });
                return;
            }
            this.setState(prevState => ({
                loading: false,
                needsPermission: false,
                issues: offset ? [...prevState.issues, ...response.issues] : response.issues,
                issueTotal: response.total,
                issueOffset: response.next_offset,
            }));
        });
    }

    loadIssue(url, offset = 0) {
        const requestID = ++this.issueRequestID;
        this.setState(prevState => ({
            selectedURL: url,
            error: null,
            issueLoading: true,
            runs: offset ? prevState.runs : [],
            notes: prevState.selectedURL === url ? prevState.notes : [],
            noteDraft: prevState.selectedURL === url ? prevState.noteDraft : '',
            noteSaving: prevState.selectedURL === url && prevState.noteSaving,
            noteError: null,
        }));
        Todo.workdayRequest('issue', {url, offset}).then(response => {
            if (requestID !== this.issueRequestID) {
                return;
            }
            if (!response.success) {
                this.setState({
                    error: response.error,
                    issueLoading: false,
                    needsPermission: !!response.needsPermission,
                });
                return;
            }
            this.setState(prevState => ({
                issueLoading: false,
                needsPermission: false,
                runs: offset ? [...prevState.runs, ...response.runs] : response.runs,
                runTotal: response.total,
                runOffset: response.next_offset,
                notes: response.notes || [],
            }));
        });
    }

    saveNote(event) {
        event.preventDefault();
        const issueURL = this.state.selectedURL;
        const body = this.state.noteDraft.trim();
        if (!body) {
            this.setState({noteError: 'Enter a note before saving.'});
            return;
        }
        this.setState({noteSaving: true, noteError: null});
        Todo.workdayRequest('note-add', {issue_url: issueURL, body})
            .then(response => {
                if (this.state.selectedURL !== issueURL) {
                    return;
                }
                if (!response.success) {
                    this.setState({noteSaving: false, noteError: response.error});
                    return;
                }
                this.setState(prevState => ({
                    noteSaving: false,
                    noteDraft: '',
                    notes: [response.note, ...prevState.notes],
                }));
            })
            .catch(error => {
                if (this.state.selectedURL !== issueURL) {
                    return;
                }
                this.setState({noteSaving: false, noteError: error.message});
            });
    }

    search(event) {
        event.preventDefault();
        const search = this.state.searchInput.trim();
        this.issueRequestID += 1;
        this.setState({
            search,
            selectedURL: null,
            runs: [],
            notes: [],
            noteDraft: '',
            noteSaving: false,
        });
        this.loadHistory(0, search);
    }

    loadFixtures() {
        Todo.workdayRequest('qa-fixtures').then(response => {
            if (!response.success) {
                this.setState({fixtureError: response.error});
                return;
            }
            this.setState({qaFixtures: response.fixtures, fixtureError: null});
        });
    }

    render() {
        return (
            <section className="k2-workday-history">
                <h3>Workday history</h3>
                <details>
                    <summary>{`QA fixture memory (${this.state.qaFixtures.length})`}</summary>
                    <p>
                        Verified workspace metadata only. Recheck a connection before live QA; no
                        credentials are stored here.
                    </p>
                    <button type="button" className="btn btn-sm" onClick={this.loadFixtures}>
                        Refresh fixtures
                    </button>
                    {this.state.fixtureError && <p role="alert">{this.state.fixtureError}</p>}
                    {!this.state.qaFixtures.length && <p>No verified QA fixtures recorded yet.</p>}
                    <ul>
                        {_.map(this.state.qaFixtures, fixture => (
                            <li
                                key={`${fixture.environment}-${fixture.account}-${fixture.workspace_id}-${fixture.integration}`}
                            >
                                {`${fixture.environment} · ${fixture.integration} · ${fixture.workspace_name} (${fixture.account}) · ${fixture.status} · checked ${formatTime(fixture.verified_at)} via ${fixture.source}`}
                            </li>
                        ))}
                    </ul>
                </details>
                <form onSubmit={this.search}>
                    <input
                        type="search"
                        aria-label="Search Workday history"
                        placeholder="Search issue title or number"
                        value={this.state.searchInput}
                        onChange={event => this.setState({searchInput: event.target.value})}
                    />
                    <button type="submit" className="btn btn-sm">
                        Search
                    </button>
                </form>
                {this.state.error && !this.state.selectedURL && (
                    <p role="alert">{this.state.error}</p>
                )}
                {this.state.continuationMessage && !this.state.selectedURL && (
                    <p role="status">{this.state.continuationMessage}</p>
                )}
                {this.state.needsPermission && (
                    <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => Todo.requestPermission('companion')}
                    >
                        Allow local companion
                    </button>
                )}
                {!this.state.loading && !this.state.error && this.state.issueTotal === 0 && (
                    <p>No Workday issues match this search.</p>
                )}
                <p>{`${this.state.issueTotal} issue${this.state.issueTotal === 1 ? '' : 's'} in history`}</p>
                <button type="button" className="btn btn-sm" onClick={() => this.loadHistory()}>
                    Refresh history
                </button>
                <ul className="k2-workday-history-list">
                    {_.map(this.state.issues, issue => (
                        <li key={issue.issue_url}>
                            <button
                                type="button"
                                className="k2-workday-history-link"
                                onClick={() => this.loadIssue(issue.issue_url)}
                            >
                                {issue.title}
                            </button>
                            <span>{issue.status}</span>
                            {issue.result && <p>{issue.result.headline}</p>}
                            <small>{formatTime(issue.started_at)}</small>
                        </li>
                    ))}
                </ul>
                {this.state.issueOffset < this.state.issueTotal && (
                    <button
                        type="button"
                        className="btn btn-sm"
                        disabled={this.state.loading}
                        onClick={() => this.loadHistory(this.state.issueOffset)}
                    >
                        Show older issues
                    </button>
                )}
                {this.state.selectedURL && (
                    <div className="k2-workday-history-detail">
                        <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                                this.issueRequestID += 1;
                                this.setState({
                                    selectedURL: null,
                                    notes: [],
                                    noteDraft: '',
                                    noteSaving: false,
                                });
                            }}
                        >
                            Close details
                        </button>
                        <h4>
                            <a
                                href={this.state.selectedURL}
                                target="_blank"
                                rel="noopener noreferrer"
                            >
                                {this.state.selectedURL}
                            </a>
                        </h4>
                        <section className="k2-workday-issue-notes">
                            <h5>Local notes</h5>
                            <p>
                                Saved on this computer. These notes are not sent to workers or
                                GitHub.
                            </p>
                            <form onSubmit={this.saveNote}>
                                <textarea
                                    aria-label="Add an issue note or correction"
                                    placeholder="Add a note or correction"
                                    maxLength={2000}
                                    value={this.state.noteDraft}
                                    onChange={event =>
                                        this.setState({noteDraft: event.target.value})
                                    }
                                />
                                <button
                                    type="submit"
                                    className="btn btn-sm"
                                    disabled={this.state.noteSaving}
                                >
                                    {this.state.noteSaving ? 'Saving…' : 'Save note'}
                                </button>
                            </form>
                            {this.state.noteError && <p role="alert">{this.state.noteError}</p>}
                            {this.state.notes.length > 0 && (
                                <ul>
                                    {_.map(this.state.notes, note => (
                                        <li key={note.id}>
                                            <small>{formatTime(note.created_at)}</small>
                                            <p style={{whiteSpace: 'pre-wrap'}}>{note.body}</p>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </section>
                        {this.state.error && <p role="alert">{this.state.error}</p>}
                        {this.state.continuationMessage && (
                            <p role="status">{this.state.continuationMessage}</p>
                        )}
                        {this.state.issueLoading && <p>Loading issue history…</p>}
                        {_.map(this.state.runs, run => (
                            <div key={run.id} className="k2-workday-history-run">
                                <small>{formatTime(run.started_at)}</small>
                                <WorkdayResult run={run} />
                                {run.can_prepare_qa && (
                                    <button
                                        type="button"
                                        className="btn btn-sm"
                                        disabled={!!this.state.continuingRunID}
                                        onClick={() => {
                                            this.setState({
                                                continuingRunID: run.id,
                                                error: null,
                                                continuationMessage: null,
                                            });
                                            this.props
                                                .onPrepareQA(run)
                                                .then(() => {
                                                    this.setState({
                                                        continuationMessage:
                                                            'Agent QA preflight saved. No worker started or tokens spent.',
                                                    });
                                                    this.loadIssue(run.issue_url);
                                                    this.loadHistory();
                                                    this.loadFixtures();
                                                })
                                                .catch(error =>
                                                    this.setState({error: error.message}),
                                                )
                                                .finally(() =>
                                                    this.setState({continuingRunID: null}),
                                                );
                                        }}
                                    >
                                        {this.state.continuingRunID === run.id
                                            ? 'Checking QA handoff…'
                                            : 'Prepare agent QA preflight'}
                                    </button>
                                )}
                                {run.can_prepare_code && (
                                    <button
                                        type="button"
                                        className="btn btn-sm"
                                        disabled={!!this.state.continuingRunID}
                                        onClick={() => {
                                            this.setState({
                                                continuingRunID: run.id,
                                                error: null,
                                                continuationMessage: null,
                                            });
                                            this.props
                                                .onPrepareCode(run)
                                                .then(() => {
                                                    this.setState({
                                                        continuationMessage:
                                                            'Agent implementation preflight saved. No code worker started or tokens spent.',
                                                    });
                                                    this.loadIssue(run.issue_url);
                                                    this.loadHistory();
                                                })
                                                .catch(error =>
                                                    this.setState({error: error.message}),
                                                )
                                                .finally(() =>
                                                    this.setState({continuingRunID: null}),
                                                );
                                        }}
                                    >
                                        {this.state.continuingRunID === run.id
                                            ? 'Checking implementation handoff…'
                                            : 'Prepare agent implementation preflight'}
                                    </button>
                                )}
                                {run.can_start_code && (
                                    <button
                                        type="button"
                                        className="btn btn-sm"
                                        disabled={!!this.state.continuingRunID}
                                        onClick={() => {
                                            this.setState({
                                                continuingRunID: run.id,
                                                error: null,
                                                continuationMessage: null,
                                            });
                                            this.props
                                                .onStartCode(run)
                                                .then(() => {
                                                    this.setState({
                                                        continuationMessage:
                                                            'Isolated code worker started. Open Preview workday to watch it; no PR will be created.',
                                                    });
                                                    this.loadIssue(run.issue_url);
                                                    this.loadHistory();
                                                })
                                                .catch(error =>
                                                    this.setState({error: error.message}),
                                                )
                                                .finally(() =>
                                                    this.setState({continuingRunID: null}),
                                                );
                                        }}
                                    >
                                        {codeWorkerButtonLabel(
                                            run,
                                            this.state.continuingRunID === run.id,
                                        )}
                                    </button>
                                )}
                                {run.status === 'complete' && run.source_checkout && (
                                    <button
                                        type="button"
                                        className="btn btn-sm"
                                        disabled={!!this.state.continuingRunID}
                                        onClick={() => {
                                            this.setState({
                                                continuingRunID: run.id,
                                                error: null,
                                                continuationMessage: null,
                                            });
                                            this.props
                                                .onContinueSource(run)
                                                .then(() =>
                                                    this.setState({
                                                        continuationMessage:
                                                            'Source worker started. Open Preview workday to watch it.',
                                                    }),
                                                )
                                                .catch(error =>
                                                    this.setState({error: error.message}),
                                                )
                                                .finally(() =>
                                                    this.setState({continuingRunID: null}),
                                                );
                                        }}
                                    >
                                        {this.state.continuingRunID === run.id
                                            ? 'Checking issue and budget…'
                                            : `Continue source inspection in ${run.source_checkout}`}
                                    </button>
                                )}
                                {run.can_recheck_comments && (
                                    <button
                                        type="button"
                                        className="btn btn-sm"
                                        disabled={!!this.state.continuingRunID}
                                        onClick={() => {
                                            this.setState({
                                                continuingRunID: run.id,
                                                error: null,
                                                continuationMessage: null,
                                            });
                                            this.props
                                                .onRecheckComments(run)
                                                .then(() =>
                                                    this.setState({
                                                        continuationMessage:
                                                            'Comment recheck started. Open Preview workday to watch it.',
                                                    }),
                                                )
                                                .catch(error =>
                                                    this.setState({error: error.message}),
                                                )
                                                .finally(() =>
                                                    this.setState({continuingRunID: null}),
                                                );
                                        }}
                                    >
                                        {this.state.continuingRunID === run.id
                                            ? 'Checking discussion and budget…'
                                            : 'Recheck with issue comments'}
                                    </button>
                                )}
                            </div>
                        ))}
                        {this.state.runOffset < this.state.runTotal && (
                            <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() =>
                                    this.loadIssue(this.state.selectedURL, this.state.runOffset)
                                }
                            >
                                Show older runs
                            </button>
                        )}
                    </div>
                )}
            </section>
        );
    }
}

WorkdayHistory.propTypes = propTypes;
WorkdayHistory.defaultProps = defaultProps;

export default WorkdayHistory;
