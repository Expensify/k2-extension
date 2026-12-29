import * as IssueTitle from '../../lib/issueTitle';
import React from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import {withOnyx} from 'react-native-onyx';
import * as Issues from '../../lib/actions/Issues';
import * as Todo from '../../lib/actions/Todo';
import * as API from '../../lib/api';
import PanelIssues, {getOrderedFilteredIssues} from '../../component/panel/PanelIssues';
import ONYXKEYS from '../../ONYXKEYS';
import IssuePropTypes from '../../component/list-item/IssuePropTypes';
import SortableGroup from '../../component/sortable-group/SortableGroup';
import TableViewToggle from '../../component/table-toggle/TableViewToggle';
import Dropdown from '../../component/dropdown/Dropdown';
import FilterChip from '../../component/filter-chip/FilterChip';
import TagFilterContext from '../../component/list-item/ItemContext';
import * as IssueTags from '../../lib/issueTags';
import extractQuotedTitleTerms from '../../lib/extractQuotedTitleTerms';
import * as WorkdayPreview from '../../lib/workdayPreview';
import workdayAutoDispatch from '../../lib/workdayAutoDispatch';
import readWorkdayPriorities from '../../lib/workdayPriorities';
import WorkdayCoverage, {Handoff, WorkdayRunLimit} from '../../component/workday/WorkdayCoverage';
import WorkdayPullRequests from '../../component/workday/WorkdayPullRequests';
import WorkdayOverdue from '../../component/workday/WorkdayOverdue';
import WorkdayHistory from '../../component/workday/WorkdayHistory';
import WorkdayNeedsYou from '../../component/workday/WorkdayNeedsYou';
import WorkdayResult from '../../component/workday/WorkdayResult';

const propTypes = {
    /** The number of milliseconds to refresh the data */
    pollInterval: PropTypes.number.isRequired,

    /** All the GH issues assigned to the current user */
    issues: PropTypes.objectOf(IssuePropTypes),

    dailyPriorities: PropTypes.objectOf(PropTypes.object),
    weeklyPriorities: PropTypes.objectOf(PropTypes.object),
    monthlyPriorities: PropTypes.objectOf(PropTypes.object),

    /** The other panels of the side column. No Priority joins them there because it shares the filters of this list. */
    sidePanels: PropTypes.arrayOf(
        PropTypes.shape({
            id: PropTypes.string.isRequired,
            node: PropTypes.node,
            label: PropTypes.string.isRequired,
            tableKey: PropTypes.string,
        }),
    ),

    checkboxes: PropTypes.shape({
        /** Should issues that are on HOLD be hidden? */
        shouldHideOnHold: PropTypes.bool,

        /** Should issues with "reviewing" label be hidden? */
        shouldHideUnderReview: PropTypes.bool,

        /** Should issues owned by someone else be hidden? */
        shouldHideOwnedBySomeoneElse: PropTypes.bool,

        /** Should issues that are not overdue be hidden? */
        shouldHideNotOverdue: PropTypes.bool,

        /** Should issues that are only waiting to be paid out be hidden? */
        shouldHideAwaitingPayment: PropTypes.bool,
    }),
};
const defaultProps = {
    issues: null,
    sidePanels: [],
    dailyPriorities: {},
    weeklyPriorities: {},
    monthlyPriorities: {},
    checkboxes: {
        shouldHideOnHold: false,
        shouldHideUnderReview: false,
        shouldHideOwnedBySomeoneElse: false,
        shouldHideNotOverdue: false,
        shouldHideAwaitingPayment: false,
    },
};

class ListIssuesAssigned extends React.Component {
    constructor(props) {
        super(props);
        this.prPanel = React.createRef();
        this.state = {
            shouldHideHeldIssues: props.checkboxes.shouldHideOnHold,
            shouldHideUnderReviewIssues: props.checkboxes.shouldHideUnderReview,
            shouldHideOwnedBySomeoneElseIssues: props.checkboxes.shouldHideOwnedBySomeoneElse,
            shouldHideNotOverdueIssues: props.checkboxes.shouldHideNotOverdue,
            shouldHideAwaitingPaymentIssues: props.checkboxes.shouldHideAwaitingPayment,

            // searchInputText is the immediate value shown in the input field
            // searchText is the debounced value used for filtering
            searchInputText: '',
            searchText: '',

            // The statuses and tags the user clicked on a card to show only matching issues.
            // Kept as one object so the context value only changes when the filter does.
            tagFilter: {activeTags: [], toggleTag: tag => this.toggleTag(tag)},
            workdayPanel: null,
            needsYouCount: null,
            coverage: null,
            handoffVersion: 0,
            workdayCheckedAt: null,
            workdayError: null,
            workdayStartError: null,
            workdayStartStage: null,
            workdayAutoMessage: null,
            workdayNeedsPermission: false,
            workdayStatus: null,
            workdayBusy: false,
            workdayBudget: null,
            workdayBudgetError: null,
            workdayBudgetBusy: false,
            workdaySpendInput: '',
            workdayScope: 'four',
            workdayRepository: '',
        };
        this.needsYouRequestID = 0;
        this.dispatchAttemptRunID = null;
        this.dispatchRequestInFlight = false;
        this.fetch = this.fetch.bind(this);
        this.previewWorkday = this.previewWorkday.bind(this);
        this.getWorkdayIssueSnapshot = this.getWorkdayIssueSnapshot.bind(this);
        this.pollNeedsYouCount = this.pollNeedsYouCount.bind(this);
        this.pollWorkday = this.pollWorkday.bind(this);
        this.pollWorkdayBudget = this.pollWorkdayBudget.bind(this);
        this.approveWorkdaySpend = this.approveWorkdaySpend.bind(this);
        this.startWorkday = this.startWorkday.bind(this);
        this.continueWorkdaySource = this.continueWorkdaySource.bind(this);
        this.pauseWorkday = this.pauseWorkday.bind(this);
        this.toggleHeldFilter = this.toggleHeldFilter.bind(this);
        this.toggleUnderReviewFilter = this.toggleUnderReviewFilter.bind(this);
        this.toggleOwnedBySomeoneElseFilter = this.toggleOwnedBySomeoneElseFilter.bind(this);
        this.toggleNotOverdueFilter = this.toggleNotOverdueFilter.bind(this);
        this.toggleAwaitingPaymentFilter = this.toggleAwaitingPaymentFilter.bind(this);
        this.applySearchFilter = this.applySearchFilter.bind(this);
        this.applyDebouncedSearchFilter = _.debounce(
            this.applyDebouncedSearchFilter.bind(this),
            300,
        );
    }

    componentDidMount() {
        this.fetch();
        this.pollNeedsYouCount();
        this.refreshCoverage().catch(() => {});
        this.pollWorkday();
        this.needsYouInterval = setInterval(this.pollNeedsYouCount, 30000);
        this.workdayInterval = setInterval(() => {
            if (
                !['preview', 'history', 'requests'].includes(this.state.workdayPanel) &&
                !(
                    this.state.workdayStatus &&
                    this.state.workdayStatus.dispatch &&
                    this.state.workdayStatus.dispatch.active
                )
            ) {
                return;
            }
            this.pollWorkday();
            if (this.state.workdayPanel === 'preview') {
                this.pollWorkdayBudget();
                this.refreshCoverage().catch(error => this.setState({workdayError: error.message}));
            }
        }, 5000);
        if (!this.props.pollInterval || this.interval) {
            return;
        }
        this.interval = setInterval(this.fetch, this.props.pollInterval);
    }

    componentWillUnmount() {
        if (this.interval) {
            clearInterval(this.interval);
        }
        clearInterval(this.workdayInterval);
        clearInterval(this.needsYouInterval);

        // Cancel any pending debounced search
        this.applyDebouncedSearchFilter.cancel();
    }

    applySearchFilter(event) {
        const value = event.target.value;

        // Update input text immediately for responsive UI
        this.setState({searchInputText: value});

        // Debounce the actual filtering
        this.applyDebouncedSearchFilter(value);
    }

    applyDebouncedSearchFilter(value) {
        this.setState({searchText: value});
    }

    toggleHeldFilter() {
        this.setState(prevState => ({shouldHideHeldIssues: !prevState.shouldHideHeldIssues}));
        Issues.saveCheckboxes({shouldHideOnHold: !this.state.shouldHideHeldIssues});
    }

    toggleAwaitingPaymentFilter() {
        this.setState(prevState => ({
            shouldHideAwaitingPaymentIssues: !prevState.shouldHideAwaitingPaymentIssues,
        }));
        Issues.saveCheckboxes({
            shouldHideAwaitingPayment: !this.state.shouldHideAwaitingPaymentIssues,
        });
    }

    toggleNotOverdueFilter() {
        this.setState(prevState => ({
            shouldHideNotOverdueIssues: !prevState.shouldHideNotOverdueIssues,
        }));
        Issues.saveCheckboxes({shouldHideNotOverdue: !this.state.shouldHideNotOverdueIssues});
    }

    toggleOwnedBySomeoneElseFilter() {
        this.setState(prevState => ({
            shouldHideOwnedBySomeoneElseIssues: !prevState.shouldHideOwnedBySomeoneElseIssues,
        }));
        Issues.saveCheckboxes({
            shouldHideOwnedBySomeoneElse: !this.state.shouldHideOwnedBySomeoneElseIssues,
        });
    }

    toggleUnderReviewFilter() {
        this.setState(prevState => ({
            shouldHideUnderReviewIssues: !prevState.shouldHideUnderReviewIssues,
        }));
        Issues.saveCheckboxes({shouldHideUnderReview: !this.state.shouldHideUnderReviewIssues});
    }

    fetch() {
        Issues.getAllAssigned();
    }

    previewWorkday() {
        if (this.state.workdayPanel === 'preview') {
            this.setState({workdayPanel: null});
            return;
        }
        this.setState({
            workdayPanel: 'preview',
            workdayCheckedAt: null,
            workdayError: null,
        });
        this.pollWorkday();
        this.pollWorkdayBudget();
        Promise.all([Issues.getAllAssigned(true), readWorkdayPriorities()])
            .then(
                async ([issues, priorities]) => {
                    if (!issues) {
                        this.setState({
                            workdayError: 'Could not refresh assigned issues. Try again.',
                        });
                        return;
                    }
                    await this.refreshCoverage(
                        this.coverageRows(this.buildWorkdayRows(issues, priorities)),
                    );
                    this.setState({workdayCheckedAt: new Date(), workdayError: null});
                },
                () =>
                    this.setState({workdayError: 'Could not refresh assigned issues. Try again.'}),
            )
            .catch(error => this.setState({workdayError: error.message}));
    }

    buildWorkdayRows(issues, savedPriorities = null) {
        return WorkdayPreview.getWorkdayRows(
            _.map(
                [
                    {
                        name: 'Daily',
                        priorities: savedPriorities
                            ? savedPriorities.Daily
                            : this.props.dailyPriorities,
                    },
                    {
                        name: 'Weekly',
                        priorities: savedPriorities
                            ? savedPriorities.Weekly
                            : this.props.weeklyPriorities,
                    },
                    {
                        name: 'Monthly',
                        priorities: savedPriorities
                            ? savedPriorities.Monthly
                            : this.props.monthlyPriorities,
                    },
                ],
                column => ({
                    name: column.name,
                    issues: getOrderedFilteredIssues({
                        issues: _.filter(issues || {}, issue =>
                            _.some(issue.labels, label => label.name === column.name),
                        ),
                        priorities: column.priorities || {},
                    }),
                }),
            ),
        );
    }

    getWorkdayIssueSnapshot(url) {
        return Issues.getAllAssigned(true).then(issues => {
            if (!issues) {
                throw new Error('Could not refresh assigned issues. No decision was saved.');
            }
            const row = _.find(this.buildWorkdayRows(issues), item => item.issue.url === url);
            return row
                ? {
                      url: row.issue.url,
                      title: row.issue.title,
                      body: row.issue.body || '',
                      column: row.column,
                      state: row.state,
                  }
                : null;
        });
    }

    coverageRows(rows) {
        return _.map(rows, ({issue, column, state}) => ({
            url: issue.url,
            title: issue.title,
            column,
            state,
            updatedAt: issue.updatedAt,
        }));
    }

    async refreshCoverage(queue) {
        const id = (this.coverageRequestID || 0) + 1;
        this.coverageRequestID = id;
        const response = queue
            ? await Todo.workdayRequest('coverage-save', {queue})
            : await Todo.workdayRequest('coverage');
        if (!response.success) {
            throw new Error(response.error);
        }
        if (id === this.coverageRequestID) {
            this.setState({coverage: response});
        }
    }

    saveHandoff = async data => {
        const response = await Todo.workdayRequest('handoff', data);
        if (!response.success) {
            throw new Error(response.error);
        }
        await this.refreshCoverage();
        this.setState(previous => ({handoffVersion: previous.handoffVersion + 1}));
        this.pollNeedsYouCount();
    };

    renderHandoff = url =>
        this.state.coverage && (
            <Handoff
                key={url}
                url={url}
                saved={this.state.coverage.handoffs[url]}
                getOwners={API.getWorkdayHandoffOwners}
                save={this.saveHandoff}
            />
        );

    pollNeedsYouCount() {
        const requestID = ++this.needsYouRequestID;
        Todo.workdayRequest('decisions').then(response => {
            if (requestID !== this.needsYouRequestID) {
                return;
            }
            this.setState({
                needsYouCount:
                    response.success && Number.isInteger(response.attention_count)
                        ? response.attention_count
                        : null,
            });
        });
    }

    pollWorkday() {
        Todo.workdayRequest('status').then(response => {
            if (response.success) {
                this.setState({
                    workdayStatus: response,
                    workdayError: null,
                    workdayNeedsPermission: false,
                });
                const run = response.run;
                const dispatch = response.dispatch;
                const autoAction = workdayAutoDispatch(
                    run,
                    response.paused,
                    dispatch,
                    this.state.workdayBusy || this.dispatchRequestInFlight,
                    this.dispatchAttemptRunID,
                );
                if (autoAction === 'start') {
                    this.dispatchAttemptRunID = run.id;
                    this.startWorkday(run.id, dispatch.id);
                } else if (autoAction === 'stop') {
                    this.setState({
                        workdayAutoMessage: 'Workday batch stopped because the latest run changed.',
                    });
                } else if (dispatch && dispatch.id && !this.state.workdayBusy) {
                    this.setState({
                        workdayAutoMessage: dispatch.active
                            ? `Workday batch: ${dispatch.started} of ${dispatch.max_runs} issues started.`
                            : `Workday batch stopped: ${dispatch.reason || 'review history before starting again'}.`,
                    });
                }
            } else {
                this.setState({
                    workdayError: response.error,
                    workdayNeedsPermission: !!response.needsPermission,
                    workdayAutoMessage:
                        'Workday is waiting for the local companion connection. No new issue was started.',
                });
            }
        });
    }

    pollWorkdayBudget() {
        Todo.workdayRequest('budget').then(response => {
            if (!response.success) {
                this.setState({workdayBudgetError: response.error});
                return;
            }
            this.setState({
                workdayBudget: response,
                workdayBudgetError: null,
            });
        });
    }

    approveWorkdaySpend(event) {
        event.preventDefault();
        this.setState({workdayBudgetBusy: true, workdayBudgetError: null});
        Todo.workdayRequest('approve-spend', {additional_usd: this.state.workdaySpendInput})
            .then(response => {
                if (!response.success) {
                    throw new Error(response.error);
                }
                this.setState({workdayBudget: response, workdaySpendInput: ''});
            })
            .catch(error => this.setState({workdayBudgetError: error.message}))
            .finally(() => this.setState({workdayBudgetBusy: false}));
    }

    startWorkday(automaticAfterRunID = null, dispatchID = null) {
        if (!automaticAfterRunID) {
            this.dispatchAttemptRunID = null;
        }
        const scope = automaticAfterRunID ? 'four' : this.state.workdayScope;
        this.dispatchRequestInFlight = true;
        this.setState({
            workdayBusy: true,
            workdayError: null,
            workdayStartError: null,
            workdayStartStage: 'refreshing',
            workdayAutoMessage: automaticAfterRunID
                ? 'Refreshing the queue for the next issue…'
                : 'Checking the board before starting Workday.',
        });
        Promise.all([Issues.getAllAssigned(true), readWorkdayPriorities()])
            .then(async ([issues, savedPriorities]) => {
                if (!issues) {
                    throw new Error('Could not refresh assigned issues. No worker started.');
                }
                const rows = this.buildWorkdayRows(issues, savedPriorities);
                if (!automaticAfterRunID && this.prPanel.current) {
                    this.prPanel.current.refresh(_.values(issues));
                }
                await this.refreshCoverage(this.coverageRows(rows));
                const dashboardLogin = API.getCurrentUser();
                const queue = _.map(rows, row => ({
                    url: row.issue.url,
                    title: row.issue.title,
                    body: row.issue.body,
                    dashboardLogin,
                    assigneeLogins: _.pluck(row.issue.assignees, 'login'),
                    overdue: _.some(row.issue.labels, label => label.name === 'Overdue'),
                    updatedAt: row.issue.updatedAt,
                    column: row.column,
                    state: row.state,
                }));
                this.setState({workdayCheckedAt: new Date(), workdayStartStage: 'selecting'});
                return Todo.workdayRequest('next', {
                    queue,
                    all_issue_types: true,
                    allow_empty: true,
                }).then(selection => {
                    if (!selection.success) {
                        throw new Error(selection.error);
                    }
                    if (selection.exhausted) {
                        const reason = 'Board checked. No eligible issues remain today.';
                        const status = automaticAfterRunID
                            ? Todo.workdayRequest('dispatch-stop', {
                                  dispatch_id: dispatchID,
                                  expected_run_id: automaticAfterRunID,
                                  reason,
                              })
                            : Todo.workdayRequest('status');
                        return status.then(result => ({...result, queueMessage: reason}));
                    }
                    if (selection.active) {
                        return Todo.workdayRequest('status').then(status => ({
                            ...status,
                            alreadyActive: true,
                        }));
                    }
                    this.setState({workdayStartStage: 'comments'});
                    return API.getIssueCommentsForWorkday(selection.issue_url).then(comments => {
                        const selectedQueue = _.map(queue, issue =>
                            issue.url === selection.issue_url ? {...issue, comments} : issue,
                        );
                        this.setState({workdayStartStage: 'starting'});
                        return Todo.workdayRequest('start', {
                            repository: this.state.workdayRepository.trim() || null,
                            all_issue_types: true,
                            automatic_after_run_id: automaticAfterRunID,
                            dispatch: !automaticAfterRunID,
                            dispatch_scope: scope,
                            requested_issue_url: selection.issue_url,
                            queue: selectedQueue,
                        });
                    });
                });
            })
            .then(response => {
                if (!response.success) {
                    this.setState({workdayNeedsPermission: !!response.needsPermission});
                    throw new Error(response.error);
                }
                this.setState({
                    workdayStatus: response,
                    workdayNeedsPermission: false,
                    workdayRepository: '',
                    workdayAutoMessage:
                        response.queueMessage ||
                        (response.dispatch && response.dispatch.active
                            ? `Workday batch: ${response.dispatch.started} of ${response.dispatch.max_runs} issues started.`
                            : 'Another Workday run is already active.'),
                });
                this.pollWorkdayBudget();
            })
            .catch(async error => {
                let status;
                if (automaticAfterRunID && dispatchID) {
                    try {
                        status = await Todo.workdayRequest('dispatch-stop', {
                            dispatch_id: dispatchID,
                            expected_run_id: automaticAfterRunID,
                            reason: `Fresh queue check failed: ${error.message}`,
                        });
                    } catch (stopError) {
                        status = {success: false, error: stopError.message};
                    }
                }
                let autoMessage = automaticAfterRunID
                    ? 'Workday batch stopped before starting another issue.'
                    : 'No Workday batch was started.';
                if (status && !status.success) {
                    autoMessage =
                        'Could not confirm the batch stopped. Use Pause now before leaving K2.';
                } else if (status && status.dispatch && status.dispatch.active) {
                    autoMessage =
                        'Another K2 tab advanced the batch. This tab will follow its status.';
                }
                this.setState({
                    workdayStartError: error.message,
                    workdayStatus: status && status.success ? status : this.state.workdayStatus,
                    workdayAutoMessage: autoMessage,
                });
            })
            .finally(() => {
                this.dispatchRequestInFlight = false;
                this.setState({workdayBusy: false, workdayStartStage: null});
            });
    }

    continueWorkdaySource(run) {
        return this.getWorkdayIssueSnapshot(run.issue_url)
            .then(issue => {
                if (!issue) {
                    throw new Error('The issue is no longer in your assigned Workday queue.');
                }
                return Todo.workdayRequest('continue-source', {run_id: run.id, issue});
            })
            .then(response => {
                if (!response.success) {
                    throw new Error(response.error);
                }
                this.setState({
                    workdayStatus: response,
                    workdayError: null,
                    workdayStartError: null,
                });
                this.pollWorkdayBudget();
                this.pollNeedsYouCount();
            });
    }

    recheckWorkdayComments(run) {
        return Promise.all([
            this.getWorkdayIssueSnapshot(run.issue_url),
            API.getIssueCommentsForWorkday(run.issue_url),
        ])
            .then(([issue, comments]) => {
                if (!issue) {
                    throw new Error('The issue is no longer in your assigned Workday queue.');
                }
                if (!comments.length) {
                    throw new Error('No recent issue comments were found. No worker started.');
                }
                return Todo.workdayRequest('recheck-comments', {
                    run_id: run.id,
                    issue: {...issue, comments},
                });
            })
            .then(response => {
                if (!response.success) {
                    throw new Error(response.error);
                }
                this.setState({
                    workdayStatus: response,
                    workdayError: null,
                    workdayStartError: null,
                });
                this.pollWorkdayBudget();
                this.pollNeedsYouCount();
            });
    }

    prepareWorkdayQA(run, command = 'qa-prepare') {
        return this.getWorkdayIssueSnapshot(run.issue_url)
            .then(issue => {
                if (!issue) {
                    throw new Error('The issue is no longer in your assigned Workday queue.');
                }
                return Todo.workdayRequest(command, {run_id: run.id, issue});
            })
            .then(response => {
                if (!response.success) {
                    throw new Error(response.error);
                }
                this.pollNeedsYouCount();
                return response;
            });
    }

    prepareWorkdayCode(run) {
        return this.getWorkdayIssueSnapshot(run.issue_url)
            .then(issue => {
                if (!issue) {
                    throw new Error('The issue is no longer in your assigned Workday queue.');
                }
                return Todo.workdayRequest('code-prepare', {run_id: run.id, issue});
            })
            .then(response => {
                if (!response.success) {
                    throw new Error(response.error);
                }
                return response;
            });
    }

    startWorkdayCode(run) {
        return Promise.all([
            this.getWorkdayIssueSnapshot(run.issue_url),
            API.getIssueCommentsForWorkday(run.issue_url),
        ])
            .then(([issue, comments]) => {
                if (!issue) {
                    throw new Error('The issue is no longer in your assigned Workday queue.');
                }
                return Todo.workdayRequest('code-start', {
                    run_id: run.id,
                    issue: {...issue, comments},
                });
            })
            .then(response => {
                if (!response.success) {
                    throw new Error(response.error);
                }
                this.pollWorkday();
                this.pollWorkdayBudget();
                return response;
            });
    }

    pauseWorkday() {
        this.setState({workdayAutoMessage: 'Stopping the active worker and Workday batch…'});
        Todo.workdayRequest('pause-now').then(response => {
            if (response.success) {
                this.setState({
                    workdayStatus: response,
                    workdayError: null,
                    workdayStartError: null,
                });
                this.pollWorkdayBudget();
            } else {
                this.setState({
                    workdayError: response.error,
                    workdayNeedsPermission: !!response.needsPermission,
                });
            }
        });
    }

    /**
     * @param {String} tag
     */
    toggleTag(tag) {
        this.setState(prevState => {
            const {activeTags} = prevState.tagFilter;
            return {
                tagFilter: {
                    ...prevState.tagFilter,
                    activeTags: _.contains(activeTags, tag)
                        ? _.without(activeTags, tag)
                        : [...activeTags, tag],
                },
            };
        });
    }

    /**
     * Parse search text into structured filters
     * Supports:
     * - label:"Label Name" or label:labelname for label filtering (with - prefix for exclusion)
     * - Regular text terms for title search (with - prefix for exclusion)
     *
     * @param {string} searchText - The search text to parse
     * @returns {Object}
     */
    parseSearchText(searchText) {
        const includeLabels = [];
        const excludeLabels = [];
        const quotedTerms = extractQuotedTitleTerms(searchText);
        const {includeTerms, excludeTerms} = quotedTerms;
        let remaining = quotedTerms.remaining;

        // Match label:"quoted value" or label:unquoted patterns (with optional - prefix)
        // Named capture groups: exclude (-), quoted (value in quotes), unquoted (value without quotes)
        const labelPattern = /(?<exclude>-?)label:(?:"(?<quoted>[^"]+)"|(?<unquoted>\S+))/gi;
        const matches = remaining.match(labelPattern) || [];

        _.each(matches, matchStr => {
            // Re-parse each match to extract named capture groups
            const singleMatch = /(?<exclude>-?)label:(?:"(?<quoted>[^"]+)"|(?<unquoted>\S+))/i.exec(
                matchStr,
            );
            if (singleMatch && singleMatch.groups) {
                const isExclusion = singleMatch.groups.exclude === '-';
                const labelValue = (
                    singleMatch.groups.quoted || singleMatch.groups.unquoted
                ).toLowerCase();

                if (isExclusion) {
                    excludeLabels.push(labelValue);
                } else {
                    includeLabels.push(labelValue);
                }

                // Remove matched pattern from remaining text
                remaining = remaining.replace(matchStr, ' ');
            }
        });

        // Parse remaining text for regular title search terms
        const textTerms = _.filter(remaining.trim().split(/\s+/), term => term.length > 0);
        _.each(textTerms, term => {
            if (term.startsWith('-') && term.length > 1) {
                excludeTerms.push(term.slice(1).toLowerCase());
            } else {
                includeTerms.push(term.toLowerCase());
            }
        });

        return {
            includeLabels,
            excludeLabels,
            includeTerms,
            excludeTerms,
        };
    }

    filterIssues(issues) {
        const {includeLabels, excludeLabels, includeTerms, excludeTerms} = this.parseSearchText(
            this.state.searchText,
        );

        return _.filter(issues, item => {
            if (
                this.state.shouldHideHeldIssues && item.title.toLowerCase().indexOf('[hold') > -1
                    ? ' hold'
                    : ''
            ) {
                return false;
            }
            if (
                this.state.shouldHideUnderReviewIssues &&
                _.find(item.labels, label => label.name.toLowerCase() === 'reviewing')
            ) {
                return false;
            }
            if (
                this.state.shouldHideOwnedBySomeoneElseIssues &&
                item.issueHasOwner &&
                !item.currentUserIsOwner
            ) {
                return false;
            }
            if (
                this.state.shouldHideNotOverdueIssues &&
                !_.find(item.labels, label => label.name.toLowerCase() === 'overdue')
            ) {
                return false;
            }

            if (this.state.shouldHideAwaitingPaymentIssues && IssueTags.isAwaitingPayment(item)) {
                return false;
            }
            if (!IssueTags.issueHasAllTags(item, this.state.tagFilter.activeTags)) {
                return false;
            }

            // Get all label names for this issue (lowercase for comparison)
            const itemLabels = _.map(item.labels, label => label.name.toLowerCase());

            // Must have ALL include labels
            const hasAllIncludeLabels = _.every(includeLabels, label =>
                _.some(itemLabels, itemLabel => itemLabel.indexOf(label) !== -1),
            );
            if (!hasAllIncludeLabels) {
                return false;
            }

            // Must NOT have ANY exclude labels
            const hasAnyExcludeLabel = _.some(excludeLabels, label =>
                _.some(itemLabels, itemLabel => itemLabel.indexOf(label) !== -1),
            );
            if (hasAnyExcludeLabel) {
                return false;
            }

            // Free text search filter (case insensitive)
            // Title must contain ALL include terms
            const titleLower = IssueTitle.numberedIssueTitle(item.title, item.url).toLowerCase();
            const matchesAllIncludes = _.every(
                includeTerms,
                term => titleLower.indexOf(term) !== -1,
            );
            if (!matchesAllIncludes) {
                return false;
            }

            // Title must NOT contain ANY exclude terms
            const matchesAnyExclude = _.some(excludeTerms, term => titleLower.indexOf(term) !== -1);
            if (matchesAnyExclude) {
                return false;
            }

            return true;
        });
    }

    render() {
        const nextWorkdayIssue =
            this.state.coverage &&
            _.find(this.state.coverage.rows, row => row.disposition === 'Queued');
        const unprioritizedCount = _.filter(
            this.props.issues || {},
            issue =>
                !_.some(issue.labels, label =>
                    _.contains(['Hourly', 'Daily', 'Weekly', 'Monthly'], label.name),
                ),
        ).length;
        const hourlyIssues = this.filterIssues(
            _.pick(this.props.issues, issue => _.findWhere(issue.labels, {name: 'Hourly'})),
        );
        const dailyIssues = this.filterIssues(
            _.pick(this.props.issues, issue => _.findWhere(issue.labels, {name: 'Daily'})),
        );
        const weeklyIssues = this.filterIssues(
            _.pick(this.props.issues, issue => _.findWhere(issue.labels, {name: 'Weekly'})),
        );
        const monthlyIssues = this.filterIssues(
            _.pick(this.props.issues, issue => _.findWhere(issue.labels, {name: 'Monthly'})),
        );
        const issuesNoLabel = this.filterIssues(
            _.pick(
                this.props.issues,
                issue =>
                    _.intersection(
                        _.map(issue.labels, label => label.name),
                        ['Hourly', 'Daily', 'Weekly', 'Monthly'],
                    ).length === 0,
            ),
        );

        const {activeTags} = this.state.tagFilter;
        const workdayRun = this.state.workdayStatus && this.state.workdayStatus.run;
        const runTitle =
            workdayRun && IssueTitle.numberedIssueTitle(workdayRun.title, workdayRun.issue_url);
        const nextIssueTitle =
            nextWorkdayIssue &&
            IssueTitle.numberedIssueTitle(nextWorkdayIssue.title, nextWorkdayIssue.url);
        const workdayRunToday =
            workdayRun &&
            workdayRun.started_at &&
            new Date(workdayRun.started_at).toDateString() === new Date().toDateString();
        const workdayVisibleError = this.state.workdayStartError || this.state.workdayError;
        let workdayState = 'idle';
        let workdayStateText = 'Idle — no Workday run started today.';
        if (this.state.workdayStartStage === 'refreshing') {
            workdayState = 'starting';
            workdayStateText = 'Starting — refreshing assigned issues…';
        } else if (this.state.workdayStartStage === 'selecting') {
            workdayState = 'starting';
            workdayStateText = 'Starting — selecting the next eligible issue…';
        } else if (this.state.workdayStartStage === 'comments') {
            workdayState = 'starting';
            workdayStateText = 'Starting — loading that issue’s recent comments…';
        } else if (this.state.workdayStartStage === 'starting') {
            workdayState = 'starting';
            workdayStateText = 'Starting — sending the next eligible issue to the local companion…';
        } else if (workdayVisibleError) {
            workdayState = 'error';
            workdayStateText = `${this.state.workdayStartError ? 'Start failed' : 'Workday error'} — ${workdayVisibleError}`;
        } else if (this.state.workdayStatus && this.state.workdayStatus.paused) {
            workdayState = 'idle';
            workdayStateText =
                workdayRun && workdayRun.status === 'running'
                    ? `Stopping worker — ${runTitle}`
                    : 'Paused — no worker is running. Resume workday rechecks the queue before starting one issue.';
        } else if (workdayRunToday && workdayRun.status === 'running') {
            workdayState = 'running';
            workdayStateText = `Running — ${runTitle}`;
        } else if (workdayRunToday) {
            workdayState = workdayRun.status === 'complete' ? 'complete' : 'idle';
            workdayStateText = `Latest run today: ${workdayRun.status} — ${runTitle}. Open Workday history for details.`;
        } else if (!this.state.workdayStatus) {
            workdayStateText = 'Checking the local companion for a Workday run…';
        }
        const shownCount = _.reduce(
            [hourlyIssues, dailyIssues, weeklyIssues, monthlyIssues, issuesNoLabel],
            (total, list) => total + _.size(list),
            0,
        );

        const hiddenCount = _.filter([
            this.state.shouldHideHeldIssues,
            this.state.shouldHideUnderReviewIssues,
            this.state.shouldHideOwnedBySomeoneElseIssues,
            this.state.shouldHideNotOverdueIssues,
            this.state.shouldHideAwaitingPaymentIssues,
        ]).length;
        let main = <div className="blankslate capped clean-background">Loading</div>;
        if (this.props.issues && !_.size(this.props.issues)) {
            main = <div className="blankslate capped clean-background">No items</div>;
        } else if (this.props.issues) {
            main = (
                <section className="k2-section">
                    <div className="panel-title k2-section-head">
                        <div className="k2-title-main">
                            <h2 className="k2-title-text">
                                Assigned issues
                                <span className="k2-title-count">{shownCount}</span>
                            </h2>
                        </div>
                        <Dropdown label="Show" note={hiddenCount ? `${hiddenCount} hidden` : 'All'}>
                            <FilterChip
                                label="On hold"
                                isOn={!this.state.shouldHideHeldIssues}
                                onToggle={this.toggleHeldFilter}
                            />
                            <FilterChip
                                label="Under review"
                                isOn={!this.state.shouldHideUnderReviewIssues}
                                onToggle={this.toggleUnderReviewFilter}
                            />
                            <FilterChip
                                label="Owned by someone else"
                                isOn={!this.state.shouldHideOwnedBySomeoneElseIssues}
                                onToggle={this.toggleOwnedBySomeoneElseFilter}
                            />
                            <FilterChip
                                label="Not overdue"
                                isOn={!this.state.shouldHideNotOverdueIssues}
                                onToggle={this.toggleNotOverdueFilter}
                            />
                            <FilterChip
                                label="Awaiting payment"
                                isOn={!this.state.shouldHideAwaitingPaymentIssues}
                                onToggle={this.toggleAwaitingPaymentFilter}
                            />
                        </Dropdown>
                        {activeTags.length > 0 && (
                            <span className="k2-only-group">
                                <span className="k2-hide-label">Only</span>
                                {_.map(activeTags, tag => (
                                    <FilterChip
                                        key={tag}
                                        label={`${tag} \u00d7`}
                                        isOn
                                        onToggle={() => this.toggleTag(tag)}
                                    />
                                ))}
                            </span>
                        )}
                        <input
                            type="search"
                            placeholder="Filter issues by title or number"
                            aria-label="Filter issues by title or number"
                            className="k2-search"
                            value={this.state.searchInputText}
                            onChange={this.applySearchFilter}
                        />
                        <TableViewToggle tableKey="issues" text="assigned issues" />
                    </div>
                    <div className="k2-workday-preview">
                        <button
                            type="button"
                            className="btn btn-sm"
                            aria-expanded={this.state.workdayPanel === 'preview'}
                            onClick={this.previewWorkday}
                        >
                            {this.state.workdayPanel === 'preview'
                                ? 'Hide preview'
                                : 'Preview workday'}
                        </button>
                        <button
                            type="button"
                            className="btn btn-sm k2-workday-history-toggle"
                            aria-expanded={this.state.workdayPanel === 'history'}
                            onClick={() => {
                                const openingHistory = this.state.workdayPanel !== 'history';
                                this.setState({workdayPanel: openingHistory ? 'history' : null});
                                if (openingHistory) {
                                    this.pollWorkday();
                                }
                            }}
                        >
                            {this.state.workdayPanel === 'history'
                                ? 'Hide history'
                                : 'Workday history'}
                        </button>
                        <button
                            type="button"
                            className="btn btn-sm k2-workday-history-toggle"
                            aria-expanded={this.state.workdayPanel === 'requests'}
                            onClick={() => {
                                const openingRequests = this.state.workdayPanel !== 'requests';
                                this.setState({workdayPanel: openingRequests ? 'requests' : null});
                                if (openingRequests) {
                                    this.pollWorkday();
                                    this.pollNeedsYouCount();
                                }
                            }}
                        >
                            {`${this.state.workdayPanel === 'requests' ? 'Hide requests' : 'Needs you'} (${this.state.needsYouCount === null ? '?' : this.state.needsYouCount})`}
                        </button>
                        <WorkdayOverdue
                            open={this.state.workdayPanel === 'overdue'}
                            onToggle={() =>
                                this.setState(prev => ({
                                    workdayPanel:
                                        prev.workdayPanel === 'overdue' ? null : 'overdue',
                                }))
                            }
                        />
                        <WorkdayPullRequests
                            ref={this.prPanel}
                            open={this.state.workdayPanel === 'pulls'}
                            onToggle={() =>
                                this.setState(prev => ({
                                    workdayPanel: prev.workdayPanel === 'pulls' ? null : 'pulls',
                                }))
                            }
                            getBoard={() => Issues.getAllAssigned(true)}
                        />
                        {this.state.workdayPanel === 'preview' && (
                            <div className="k2-workday-preview-content">
                                <div className="k2-workday-budget">
                                    <strong>Estimated Workday usage</strong>
                                    {this.state.workdayBudget && (
                                        <span>
                                            {this.state.workdayBudget.estimate_available
                                                ? `$${this.state.workdayBudget.estimated_counted_usd.toFixed(2)} / $${this.state.workdayBudget.daily_usd_limit.toFixed(2)} estimated today; ${this.state.workdayBudget.reported_tokens.toLocaleString()} tokens reported; $${this.state.workdayBudget.estimated_remaining_usd.toFixed(2)} remaining`
                                                : 'Estimate unavailable for the selected model or a saved run; new starts are blocked.'}
                                        </span>
                                    )}
                                    {this.state.workdayBudget && (
                                        <small>{`Next ${this.state.workdayBudget.next_model} estimated reservation: ${this.state.workdayBudget.next_reservation_usd === null ? 'unpriced' : `$${this.state.workdayBudget.next_reservation_usd.toFixed(2)}`}.`}</small>
                                    )}
                                    {this.state.workdayBudget &&
                                        this.state.workdayBudget.estimate_available &&
                                        !this.state.workdayBudget.can_start_usd && (
                                            <small role="status">
                                                The estimated usage ceiling has no room for another
                                                run reservation. Approve an increase to allow new
                                                starts.
                                            </small>
                                        )}
                                    <form onSubmit={this.approveWorkdaySpend}>
                                        <label>
                                            Approve additional estimated dollars today
                                            <input
                                                type="number"
                                                min="0.01"
                                                max="1000"
                                                step="0.01"
                                                value={this.state.workdaySpendInput}
                                                onChange={event =>
                                                    this.setState({
                                                        workdaySpendInput: event.target.value,
                                                    })
                                                }
                                            />
                                        </label>
                                        <button
                                            type="submit"
                                            className="btn btn-sm"
                                            disabled={
                                                this.state.workdayBudgetBusy ||
                                                !this.state.workdaySpendInput
                                            }
                                        >
                                            Approve increase
                                        </button>
                                    </form>
                                    {this.state.workdayBudget && (
                                        <small>
                                            This is an API-equivalent token estimate from reported
                                            tokens, not your Business workspace charge. An active
                                            run can exceed its reservation.{' '}
                                            <a
                                                href={this.state.workdayBudget.price_source}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                            >
                                                Pricing source
                                            </a>
                                        </small>
                                    )}
                                    {this.state.workdayBudgetError && (
                                        <p role="alert">{this.state.workdayBudgetError}</p>
                                    )}
                                    {this.state.workdayBudget &&
                                        this.state.workdayBudget.issues.length > 0 && (
                                            <details>
                                                <summary>Usage by issue today</summary>
                                                <ul>
                                                    {_.map(
                                                        this.state.workdayBudget.issues,
                                                        issue => (
                                                            <li key={issue.issue_url}>
                                                                <a
                                                                    href={issue.issue_url}
                                                                    target="_blank"
                                                                    rel="noopener noreferrer"
                                                                >
                                                                    {IssueTitle.numberedIssueTitle(
                                                                        issue.title,
                                                                        issue.issue_url,
                                                                    )}
                                                                </a>
                                                                {` — ${issue.reported_tokens.toLocaleString()} reported tokens; ${issue.estimated_counted_usd === null ? 'estimate unavailable' : `$${issue.estimated_counted_usd.toFixed(2)} estimated`}`}
                                                            </li>
                                                        ),
                                                    )}
                                                </ul>
                                            </details>
                                        )}
                                </div>
                                <div className="k2-workday-checkout">
                                    <label htmlFor="k2-workday-repository">
                                        Optional checkout override
                                    </label>
                                    <input
                                        id="k2-workday-repository"
                                        type="text"
                                        placeholder="App or Auth"
                                        value={this.state.workdayRepository}
                                        onChange={event =>
                                            this.setState({workdayRepository: event.target.value})
                                        }
                                    />
                                    <small>
                                        Leave blank for automatic selection. If K2 cannot identify
                                        one local checkout, it starts issue-level triage and records
                                        the source needed for deeper work.
                                    </small>
                                    {nextWorkdayIssue && (
                                        <small>{`Next eligible issue: ${nextIssueTitle}`}</small>
                                    )}
                                </div>
                                <div className="k2-workday-controls">
                                    <WorkdayRunLimit
                                        value={this.state.workdayScope}
                                        onChange={workdayScope => this.setState({workdayScope})}
                                        disabled={
                                            this.state.workdayBusy ||
                                            !!(
                                                this.state.workdayStatus &&
                                                this.state.workdayStatus.dispatch &&
                                                this.state.workdayStatus.dispatch.active
                                            )
                                        }
                                    />
                                    <button
                                        type="button"
                                        className="btn btn-sm"
                                        disabled={
                                            this.state.workdayBusy ||
                                            !this.state.workdayBudget ||
                                            !this.state.workdayBudget.can_start ||
                                            (this.state.workdayStatus &&
                                                this.state.workdayStatus.dispatch &&
                                                this.state.workdayStatus.dispatch.active) ||
                                            (workdayRun && workdayRun.status === 'running')
                                        }
                                        onClick={() => this.startWorkday()}
                                    >
                                        {this.state.workdayStatus && this.state.workdayStatus.paused
                                            ? 'Resume workday'
                                            : 'Start workday'}
                                    </button>
                                    <button
                                        type="button"
                                        className="btn btn-sm"
                                        disabled={
                                            this.state.workdayStatus &&
                                            this.state.workdayStatus.paused
                                        }
                                        onClick={this.pauseWorkday}
                                    >
                                        Pause now
                                    </button>
                                    <small>
                                        K2 checks the current queue before each read-only worker and
                                        runs one at a time within the daily estimated allowance. The
                                        batch survives a dashboard refresh, and resumes when K2 is
                                        open. Keep this tab open for continuous dispatch. Each run
                                        is capped at 10 minutes or 30 commands. Pause now stops the
                                        worker and batch.
                                    </small>
                                </div>
                                {this.state.workdayAutoMessage && (
                                    <div role="status">{this.state.workdayAutoMessage}</div>
                                )}
                                <div
                                    className={`k2-workday-state k2-workday-state-${workdayState}`}
                                    role={workdayState === 'error' ? 'alert' : 'status'}
                                >
                                    {workdayStateText}
                                </div>
                                <div className="k2-workday-preview-heading">
                                    <strong>Workday queue</strong>
                                    {this.state.workdayCheckedAt && (
                                        <span>{`Checked ${this.state.workdayCheckedAt.toLocaleTimeString()}`}</span>
                                    )}
                                </div>
                                {this.state.workdayNeedsPermission && (
                                    <button
                                        type="button"
                                        className="btn btn-sm"
                                        onClick={() => Todo.requestPermission('companion')}
                                    >
                                        Allow local companion
                                    </button>
                                )}
                                {workdayRun && workdayRun.status === 'running' && (
                                    <div className="k2-workday-run">
                                        <a
                                            href={workdayRun.issue_url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                        >
                                            {runTitle}
                                        </a>
                                        <WorkdayResult run={workdayRun} />
                                    </div>
                                )}
                                <p>
                                    {nextWorkdayIssue
                                        ? `First to triage: ${nextIssueTitle}`
                                        : 'No issue is ready for triage in these columns.'}
                                </p>
                                {unprioritizedCount > 0 && (
                                    <p>{`${unprioritizedCount} assigned issue${unprioritizedCount === 1 ? '' : 's'} need a priority column before joining this queue.`}</p>
                                )}
                                <WorkdayCoverage
                                    coverage={this.state.coverage}
                                    getOwners={API.getWorkdayHandoffOwners}
                                    save={this.saveHandoff}
                                />
                            </div>
                        )}
                        {this.state.workdayPanel === 'history' && (
                            <WorkdayHistory
                                renderHandoff={this.renderHandoff}
                                latestRun={workdayRun}
                                onContinueSource={this.continueWorkdaySource}
                                onRecheckComments={run => this.recheckWorkdayComments(run)}
                                onVerifyLocal={run => this.prepareWorkdayQA(run, 'verify-local')}
                                onPrepareQA={run => this.prepareWorkdayQA(run)}
                                onPrepareCode={run => this.prepareWorkdayCode(run)}
                                onStartCode={run => this.startWorkdayCode(run)}
                            />
                        )}
                        {this.state.workdayPanel === 'requests' && (
                            <WorkdayNeedsYou
                                key={this.state.handoffVersion}
                                renderHandoff={this.renderHandoff}
                                latestRun={workdayRun}
                                getIssueSnapshot={this.getWorkdayIssueSnapshot}
                                onCountChange={count => {
                                    this.needsYouRequestID += 1;
                                    this.setState({needsYouCount: count});
                                }}
                            />
                        )}
                    </div>
                    <SortableGroup
                        groupKey="issue-columns"
                        className="k2-columns"
                        items={[
                            {
                                id: 'hourly',
                                label: 'Hourly',
                                node: (
                                    <PanelIssues
                                        title="Hourly"
                                        extraClass="k2-column hourly"
                                        wrapperClass=""
                                        hideOnEmpty
                                        data={hourlyIssues}
                                    />
                                ),
                            },
                            {
                                id: 'daily',
                                label: 'Daily',
                                node: (
                                    <PanelIssues
                                        title="Daily"
                                        extraClass="k2-column daily"
                                        wrapperClass=""
                                        hideOnEmpty
                                        data={dailyIssues}
                                    />
                                ),
                            },
                            {
                                id: 'weekly',
                                label: 'Weekly',
                                node: (
                                    <PanelIssues
                                        title="Weekly"
                                        extraClass="k2-column weekly"
                                        wrapperClass=""
                                        hideOnEmpty
                                        data={weeklyIssues}
                                    />
                                ),
                            },
                            {
                                id: 'monthly',
                                label: 'Monthly',
                                node: (
                                    <PanelIssues
                                        title="Monthly"
                                        extraClass="k2-column monthly"
                                        wrapperClass=""
                                        hideOnEmpty
                                        data={monthlyIssues}
                                    />
                                ),
                            },
                        ]}
                    />
                </section>
            );
        }

        return (
            <TagFilterContext.Provider value={this.state.tagFilter}>
                {/* The issues and the side column can trade places */}
                <SortableGroup
                    groupKey="layout"
                    className="k2-layout"
                    items={[
                        {
                            id: 'issues',
                            label: 'Assigned issues',
                            className: 'k2-main',
                            tableKey: 'issues',
                            node: main,
                        },
                        {
                            id: 'side',
                            label: 'Side column',
                            className: 'k2-side-slot',
                            node: (
                                <SortableGroup
                                    groupKey="side"
                                    className="k2-side"
                                    items={[
                                        ...this.props.sidePanels,
                                        {
                                            id: 'no-priority',
                                            label: 'No Priority',
                                            tableKey: 'issues',
                                            node: (
                                                <PanelIssues
                                                    title="No Priority"
                                                    extraClass="no-priority mb-3"
                                                    wrapperClass=""
                                                    hideOnEmpty
                                                    data={issuesNoLabel}
                                                />
                                            ),
                                        },
                                    ]}
                                />
                            ),
                        },
                    ]}
                />
            </TagFilterContext.Provider>
        );
    }
}

ListIssuesAssigned.propTypes = propTypes;
ListIssuesAssigned.defaultProps = defaultProps;

export default withOnyx({
    issues: {
        key: ONYXKEYS.ISSUES.ASSIGNED,
    },
    checkboxes: {
        key: ONYXKEYS.ISSUES.CHECKBOXES,
    },
    dailyPriorities: {key: `${ONYXKEYS.ISSUES.COLLECTION_PRIORITIES}Daily`},
    weeklyPriorities: {key: `${ONYXKEYS.ISSUES.COLLECTION_PRIORITIES}Weekly`},
    monthlyPriorities: {key: `${ONYXKEYS.ISSUES.COLLECTION_PRIORITIES}Monthly`},
})(ListIssuesAssigned);
