import BoardState from './BoardState';
import {ActionList, CounterLabel, TextInput} from '@primer/react';
import {SearchIcon} from '@primer/octicons-react';
import React from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import {withOnyx} from 'react-native-onyx';
import * as Issues from '../../lib/actions/Issues';
import PanelIssues from '../../component/panel/PanelIssues';
import ONYXKEYS from '../../ONYXKEYS';
import IssuePropTypes from '../../component/list-item/IssuePropTypes';
import SortableGroup from '../../component/sortable-group/SortableGroup';
import TableViewToggle from '../../component/table-toggle/TableViewToggle';
import Dropdown from '../../component/dropdown/Dropdown';
import FilterChip from '../../component/filter-chip/FilterChip';
import TagFilterContext from '../../component/list-item/ItemContext';
import * as IssueTags from '../../lib/issueTags';
import extractQuotedTitleTerms from '../../lib/extractQuotedTitleTerms';

const propTypes = {
    /** The number of milliseconds to refresh the data */
    pollInterval: PropTypes.number.isRequired,

    /** All the GH issues assigned to the current user */
    issues: PropTypes.objectOf(IssuePropTypes),

    /** The other panels of the side column. No Priority joins them there because it shares the filters of this list. */
    sidePanels: PropTypes.arrayOf(
        PropTypes.shape({
            id: PropTypes.string.isRequired,
            node: PropTypes.node,
            label: PropTypes.string.isRequired,
            className: PropTypes.string,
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
        };
        this.fetch = this.fetch.bind(this);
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
        let main = <BoardState loading>Loading assigned issues…</BoardState>;
        if (this.props.issues && !_.size(this.props.issues)) {
            main = <BoardState>No assigned issues</BoardState>;
        } else if (this.props.issues) {
            main = (
                <section className="k2-section">
                    <div className="panel-title k2-section-head">
                        <div className="k2-title-main k2-assigned-issues-title">
                            <h2 className="k2-title-text">
                                Assigned issues
                                <CounterLabel className="k2-title-count">{shownCount}</CounterLabel>
                            </h2>
                        </div>
                        <Dropdown label="Show" hiddenCount={hiddenCount}>
                            {[
                                ['On hold', this.state.shouldHideHeldIssues, this.toggleHeldFilter],
                                [
                                    'Under review',
                                    this.state.shouldHideUnderReviewIssues,
                                    this.toggleUnderReviewFilter,
                                ],
                                [
                                    'Owned by someone else',
                                    this.state.shouldHideOwnedBySomeoneElseIssues,
                                    this.toggleOwnedBySomeoneElseFilter,
                                ],
                                [
                                    'Not overdue',
                                    this.state.shouldHideNotOverdueIssues,
                                    this.toggleNotOverdueFilter,
                                ],
                                [
                                    'Awaiting payment',
                                    this.state.shouldHideAwaitingPaymentIssues,
                                    this.toggleAwaitingPaymentFilter,
                                ],
                            ].map(([label, isHidden, toggle]) => (
                                <ActionList.Item
                                    key={label}
                                    selected={!isHidden}
                                    onSelect={event => {
                                        event.preventDefault();
                                        toggle();
                                    }}
                                >
                                    {label}
                                </ActionList.Item>
                            ))}
                        </Dropdown>
                        {activeTags.length > 0 && (
                            <span className="k2-only-group">
                                <span className="k2-hide-label">Only</span>
                                {_.map(activeTags, tag => (
                                    <FilterChip
                                        key={tag}
                                        label={tag}
                                        onToggle={() => this.toggleTag(tag)}
                                    />
                                ))}
                            </span>
                        )}
                        <TextInput
                            type="search"
                            size="small"
                            leadingVisual={SearchIcon}
                            placeholder="Filter issues by title"
                            aria-label="Filter issues by title"
                            className="k2-search"
                            value={this.state.searchInputText}
                            onChange={this.applySearchFilter}
                        />
                        <TableViewToggle tableKey="issues" />
                    </div>
                    {!shownCount && <BoardState>No issues match this view</BoardState>}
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
                                isDragDisabled: true,
                                node: (
                                    <PanelIssues
                                        title="Daily"
                                        extraClass="k2-column daily"
                                        wrapperClass=""
                                        hideOnEmpty
                                        canCollapse={false}
                                        data={dailyIssues}
                                    />
                                ),
                            },
                            {
                                id: 'weekly',
                                label: 'Weekly',
                                isDragDisabled: true,
                                node: (
                                    <PanelIssues
                                        title="Weekly"
                                        extraClass="k2-column weekly"
                                        wrapperClass=""
                                        hideOnEmpty
                                        canCollapse={false}
                                        data={weeklyIssues}
                                    />
                                ),
                            },
                            {
                                id: 'monthly',
                                label: 'Monthly',
                                isDragDisabled: true,
                                node: (
                                    <PanelIssues
                                        title="Monthly"
                                        extraClass="k2-column monthly"
                                        wrapperClass=""
                                        hideOnEmpty
                                        canCollapse={false}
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
})(ListIssuesAssigned);
