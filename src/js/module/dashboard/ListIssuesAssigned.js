import React from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import {withOnyx} from 'react-native-onyx';
import * as Issues from '../../lib/actions/Issues';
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
import describeWorkdayIssue from '../../lib/workdayPreview';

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
            showWorkdayPreview: false,
            workdayCheckedAt: null,
            workdayError: null,
        };
        this.fetch = this.fetch.bind(this);
        this.previewWorkday = this.previewWorkday.bind(this);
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

        if (this.props.pollInterval && !this.interval) {
            this.interval = setInterval(this.fetch, this.props.pollInterval);
        }
    }

    componentWillUnmount() {
        if (this.interval) {
            clearInterval(this.interval);
        }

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
        this.setState({showWorkdayPreview: true, workdayCheckedAt: null, workdayError: null});
        Issues.getAllAssigned(true).then(
            () => this.setState({workdayCheckedAt: new Date(), workdayError: null}),
            () => this.setState({workdayError: 'Could not refresh assigned issues. Try again.'}),
        );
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
            const titleLower = item.title.toLowerCase();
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
        const workdayColumns = [
            {name: 'Daily', priorities: this.props.dailyPriorities},
            {name: 'Weekly', priorities: this.props.weeklyPriorities},
            {name: 'Monthly', priorities: this.props.monthlyPriorities},
        ];
        const seenWorkdayIssues = new Set();
        const workdayRows = _.flatten(
            _.map(workdayColumns, column => {
                const columnIssues = _.filter(this.props.issues || {}, issue =>
                    _.some(issue.labels, label => label.name === column.name),
                );
                return _.filter(
                    _.map(
                        getOrderedFilteredIssues({
                            issues: columnIssues,
                            priorities: column.priorities || {},
                        }),
                        issue => ({issue, column: column.name, ...describeWorkdayIssue(issue)}),
                    ),
                    row => {
                        if (seenWorkdayIssues.has(row.issue.url)) {
                            return false;
                        }
                        seenWorkdayIssues.add(row.issue.url);
                        return true;
                    },
                );
            }),
        );
        const nextWorkdayIssue = _.find(workdayRows, row => row.actionable);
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
                            placeholder="Filter issues by title"
                            aria-label="Filter issues by title"
                            className="k2-search"
                            value={this.state.searchInputText}
                            onChange={this.applySearchFilter}
                        />
                        <TableViewToggle tableKey="issues" text="assigned issues" />
                    </div>
                    <div className="k2-workday-preview">
                        <button type="button" className="btn btn-sm" onClick={this.previewWorkday}>
                            Preview workday
                        </button>
                        {this.state.showWorkdayPreview && (
                            <div className="k2-workday-preview-content">
                                <div className="k2-workday-preview-heading">
                                    <strong>Workday queue</strong>
                                    {this.state.workdayCheckedAt && (
                                        <span>{`Checked ${this.state.workdayCheckedAt.toLocaleTimeString()}`}</span>
                                    )}
                                </div>
                                {this.state.workdayError && (
                                    <p role="alert">{this.state.workdayError}</p>
                                )}
                                <p>
                                    {nextWorkdayIssue
                                        ? `First to triage: ${nextWorkdayIssue.issue.title}`
                                        : 'No issue is ready for triage in these columns.'}
                                </p>
                                {unprioritizedCount > 0 && (
                                    <p>{`${unprioritizedCount} assigned issue${unprioritizedCount === 1 ? '' : 's'} need a priority column before joining this queue.`}</p>
                                )}
                                <ol className="k2-workday-preview-list">
                                    {_.map(workdayRows, row => (
                                        <li key={row.issue.url}>
                                            <span className="k2-workday-preview-column">
                                                {row.column}
                                            </span>
                                            <a
                                                href={row.issue.url}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                            >
                                                {row.issue.title}
                                            </a>
                                            <span>{row.state}</span>
                                            <small>{row.next}</small>
                                        </li>
                                    ))}
                                </ol>
                            </div>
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
