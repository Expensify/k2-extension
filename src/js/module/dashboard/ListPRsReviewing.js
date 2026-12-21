import BoardState from './BoardState';
import {ActionList, TextInput} from '@primer/react';
import {SearchIcon} from '@primer/octicons-react';
import React from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import {withOnyx} from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';
import IssuePropTypes from '../../component/list-item/IssuePropTypes';
import Title from '../../component/panel-title/Title';
import ListItemPull from '../../component/list-item/ListItemPull';
import PullRequestTable from '../../component/list/PullRequestTable';
import * as PullRequests from '../../lib/actions/PullRequests';
import openAllUrls from '../../lib/openAllUrls';
import Dropdown from '../../component/dropdown/Dropdown';
import {SortableContext, verticalListSortingStrategy, arrayMove} from '@dnd-kit/sortable';
import SortableItem from '../../component/list-item/SortableItem';
import applySavedOrder from '../../lib/applySavedOrder';
import * as Preferences from '../../lib/actions/Preferences';
import extractQuotedTitleTerms from '../../lib/extractQuotedTitleTerms';

// The name the order of this list is saved under
const LIST_ID = 'prs-reviewing';

const propTypes = {
    /** The number of milliseconds to refresh the data */
    pollInterval: PropTypes.number.isRequired,

    /** All the PRs assigned to the current user */
    prs: PropTypes.objectOf(IssuePropTypes),

    /** Check results keyed by PR ID */
    checks: PropTypes.object,

    checkboxes: PropTypes.shape({
        /** Should draft PRs be hidden? */
        shouldHideDraft: PropTypes.bool,

        /** Should PRs that have already been reviewed be hidden? */
        shouldHideAlreadyReviewed: PropTypes.bool,

        /** Should PRs that are on hold be hidden? */
        shouldHideOnHold: PropTypes.bool,
    }),
    /** The preferences of the current user */
    preferences: PropTypes.shape({
        /** The order the user dragged the cards of each list into, as ids */
        itemOrder: PropTypes.objectOf(PropTypes.arrayOf(PropTypes.string)),
    }),
};
const defaultProps = {
    prs: null,
    checks: null,
    checkboxes: {
        shouldHideDraft: false,
        shouldHideAlreadyReviewed: false,
        shouldHideOnHold: false,
    },
};

class ListPRsReviewing extends React.Component {
    constructor(props) {
        super(props);

        this.state = {
            shouldHideDraft: props.checkboxes.shouldHideDraft,
            shouldHideAlreadyReviewed: props.checkboxes.shouldHideAlreadyReviewed,
            shouldHideOnHold: props.checkboxes.shouldHideOnHold,

            // searchInputText is the immediate value shown in the input field
            // searchText is the debounced value used for filtering
            searchInputText: '',
            searchText: '',
        };

        this.fetch = this.fetch.bind(this);
        this.toggleDraftFilter = this.toggleDraftFilter.bind(this);
        this.toggleAlreadyReviewedFilter = this.toggleAlreadyReviewedFilter.bind(this);
        this.toggleOnHoldFilter = this.toggleOnHoldFilter.bind(this);
        this.applySearchFilter = this.applySearchFilter.bind(this);
        this.applyDebouncedSearchFilter = _.debounce(
            this.applyDebouncedSearchFilter.bind(this),
            300,
        );
        this.filterPRs = this.filterPRs.bind(this);
    }

    componentDidMount() {
        this.fetch();
    }

    componentWillUnmount() {
        if (this.interval) {
            clearInterval(this.interval);
        }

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

    toggleDraftFilter() {
        this.setState(prevState => ({shouldHideDraft: !prevState.shouldHideDraft}));
        PullRequests.saveCheckboxes({shouldHideDraft: !this.state.shouldHideDraft});
    }

    toggleAlreadyReviewedFilter() {
        this.setState(prevState => ({
            shouldHideAlreadyReviewed: !prevState.shouldHideAlreadyReviewed,
        }));
        PullRequests.saveCheckboxes({
            shouldHideAlreadyReviewed: !this.state.shouldHideAlreadyReviewed,
        });
    }

    toggleOnHoldFilter() {
        this.setState(prevState => ({shouldHideOnHold: !prevState.shouldHideOnHold}));
        PullRequests.saveCheckboxes({shouldHideOnHold: !this.state.shouldHideOnHold});
    }

    fetch() {
        PullRequests.getReviewing();

        if (this.props.pollInterval && !this.interval) {
            this.interval = setInterval(this.fetch, this.props.pollInterval);
        }
    }

    filterPRs(prs) {
        const {remaining, includeTerms, excludeTerms} = extractQuotedTitleTerms(
            this.state.searchText,
        );

        const terms = _.filter(remaining.trim().split(/\s+/), term => term.length > 0);
        _.each(terms, term => {
            if (term.startsWith('-') && term.length > 1) {
                excludeTerms.push(term.slice(1).toLowerCase());
            } else {
                includeTerms.push(term.toLowerCase());
            }
        });

        return _.filter(prs, pr => {
            if (!pr || typeof pr.title !== 'string') {
                return false;
            }
            if (this.state.shouldHideDraft && pr.isDraft) {
                return false;
            }
            if (this.state.shouldHideAlreadyReviewed && pr.isReviewRequested === false) {
                return false;
            }
            if (
                this.state.shouldHideOnHold &&
                (pr.title.indexOf('[HOLD') > -1 || pr.title.indexOf('[WIP') > -1)
            ) {
                return false;
            }

            const titleLower = pr.title.toLowerCase();
            const matchesAllIncludes = _.every(
                includeTerms,
                term => titleLower.indexOf(term) !== -1,
            );
            if (!matchesAllIncludes) {
                return false;
            }

            const matchesAnyExclude = _.some(excludeTerms, term => titleLower.indexOf(term) !== -1);
            if (matchesAnyExclude) {
                return false;
            }

            return true;
        });
    }

    render() {
        if (this.props.prs && !_.size(this.props.prs)) {
            return null;
        }

        const filteredPRs = this.props.prs ? this.filterPRs(this.props.prs) : [];

        // Most recently updated first
        const savedOrder = ((this.props.preferences || {}).itemOrder || {})[LIST_ID];
        const sortedPRs = applySavedOrder(_.sortBy(filteredPRs, 'updatedAt').reverse(), savedOrder);
        const shownIds = _.pluck(sortedPRs, 'id');
        const reorder = (activeId, overId) =>
            Preferences.setItemOrder(
                LIST_ID,
                arrayMove(shownIds, shownIds.indexOf(activeId), shownIds.indexOf(overId)),
            );
        const checks = this.props.checks || {};

        const hiddenCount = _.filter([
            this.state.shouldHideDraft,
            this.state.shouldHideAlreadyReviewed,
            this.state.shouldHideOnHold,
        ]).length;

        return (
            <section className="k2-section">
                <Title
                    text="Review these PRs today"
                    headingTag="h2"
                    className="k2-section-head"
                    count={_.size(filteredPRs)}
                    onOpenAll={() => openAllUrls(filteredPRs)}
                    collapseKey="prs-reviewing"
                >
                    <Dropdown label="Show" hiddenCount={hiddenCount}>
                        {[
                            ['Draft', this.state.shouldHideDraft, this.toggleDraftFilter],
                            [
                                'Already reviewed',
                                this.state.shouldHideAlreadyReviewed,
                                this.toggleAlreadyReviewedFilter,
                            ],
                            ['On hold', this.state.shouldHideOnHold, this.toggleOnHoldFilter],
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
                    <TextInput
                        type="search"
                        size="small"
                        leadingVisual={SearchIcon}
                        placeholder="Filter PRs by title"
                        aria-label="Filter PRs by title"
                        className="k2-search"
                        value={this.state.searchInputText}
                        onChange={this.applySearchFilter}
                    />
                </Title>

                <div className="panel k2-pr-table-panel">
                    {!this.props.prs && (
                        <BoardState loading>Loading pull requests to review…</BoardState>
                    )}
                    {this.props.prs && !sortedPRs.length && (
                        <BoardState>No pull requests match this view</BoardState>
                    )}

                    {sortedPRs.length > 0 && (
                        <PullRequestTable label="Pull requests to review">
                            <tbody>
                                <SortableContext
                                    items={_.map(shownIds, id => `${LIST_ID}::${id}`)}
                                    strategy={verticalListSortingStrategy}
                                >
                                    {_.map(sortedPRs, pr => (
                                        <SortableItem
                                            as="tr"
                                            key={pr.id}
                                            listId={LIST_ID}
                                            itemId={pr.id}
                                            label={pr.title}
                                            onReorder={reorder}
                                        >
                                            <ListItemPull
                                                pr={pr}
                                                check={checks[pr.id]}
                                                isTableRow
                                            />
                                        </SortableItem>
                                    ))}
                                </SortableContext>
                            </tbody>
                        </PullRequestTable>
                    )}
                </div>
            </section>
        );
    }
}

ListPRsReviewing.propTypes = propTypes;
ListPRsReviewing.defaultProps = defaultProps;

export default withOnyx({
    prs: {
        key: ONYXKEYS.PRS.REVIEWING,
    },
    checks: {
        key: ONYXKEYS.PRS.REVIEWING_CHECKS,
    },
    checkboxes: {
        key: ONYXKEYS.PRS.CHECKBOXES,
    },
    preferences: {
        key: ONYXKEYS.PREFERENCES,
    },
})(ListPRsReviewing);
