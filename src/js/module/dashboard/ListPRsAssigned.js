import BoardState from './BoardState';
import {Button} from '@primer/react';
import React from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import {withOnyx} from 'react-native-onyx';
import CONST from '../../CONST';
import ONYXKEYS from '../../ONYXKEYS';
import pullRequestPropTypes from '../../lib/pullRequestPropTypes';
import Title from '../../component/panel-title/Title';
import ListItemPull from '../../component/list-item/ListItemPull';
import PullRequestTable, {
    PULL_REQUEST_COLUMN_COUNT,
} from '../../component/list/PullRequestTable';
import * as PullRequests from '../../lib/actions/PullRequests';
import * as Preferences from '../../lib/actions/Preferences';
import openAllUrls from '../../lib/openAllUrls';
import parseIssueTitle from '../../lib/issueTitle';
import {SortableContext, verticalListSortingStrategy, arrayMove} from '@dnd-kit/sortable';
import SortableItem from '../../component/list-item/SortableItem';
import applySavedOrder from '../../lib/applySavedOrder';
import getPullRequestGroups from '../../lib/getPullRequestGroups';

// The name the order of this list is saved under
const LIST_ID = 'prs-assigned';

const propTypes = {
    /** The number of milliseconds to refresh the data */
    pollInterval: PropTypes.number.isRequired,

    /** All the PRs assigned to the current user */
    prs: PropTypes.objectOf(pullRequestPropTypes),

    /** Check results keyed by PR ID */
    checks: PropTypes.object,

    /** The preferences of the current user */
    preferences: PropTypes.shape({
        /** Whether the repo tag also shows the number of the PR */
        shouldShowPRNumbers: PropTypes.bool,

        /** The order the user dragged the cards of each list into, as ids */
        itemOrder: PropTypes.objectOf(PropTypes.arrayOf(PropTypes.string)),

        /** Whether PRs are grouped under the issues they address */
        shouldGroupPRsByIssue: PropTypes.bool,

        /** Whether PRs, or their issue groups, are sorted from Hourly to Monthly first */
        shouldSortPRsByPriority: PropTypes.bool,

        /** Whether the Open All buttons are shown */
        showOpenAllButtons: PropTypes.bool,
    }),
};
const defaultProps = {
    prs: null,
    checks: null,
    preferences: {},
};

function renderIssueGroup({issue, prs}, showOpenAllButtons) {
    return (
        <tr className="k2-pr-group-row">
            <th scope="rowgroup" colSpan={PULL_REQUEST_COLUMN_COUNT}>
                <h4 className="pr-issue-group-title">
                    <span className="pr-issue-group-label">Issue</span>
                    {issue ? (
                        <span className="pr-issue-group-issue">
                            {/* Shown the same way as on the issue rows above */}
                            {_.map(
                                _.filter(_.pairs(CONST.PRIORITY_LETTERS), ([name]) =>
                                    _.findWhere(issue.labels, {name}),
                                ),
                                ([name, letter]) => (
                                    <span
                                        key={name}
                                        className={`label ${name.toLowerCase()}`}
                                        title={name}
                                    >
                                        {letter}
                                    </span>
                                ),
                            )}
                            <a
                                href={issue.url}
                                title={issue.title}
                                target="_blank"
                                rel="noreferrer noopener"
                            >
                                {parseIssueTitle(issue.title).displayTitle}
                            </a>
                        </span>
                    ) : (
                        <span className="pr-issue-group-none">No linked issue</span>
                    )}
                    {prs.length > 1 && (
                        <span className="pr-issue-group-actions">
                            {`${prs.length} PRs`}
                            {showOpenAllButtons && (
                                <Button
                                    size="small"
                                    variant="invisible"
                                    onClick={() => openAllUrls(prs)}
                                    title={`Open all ${prs.length} PRs in new tabs`}
                                >
                                    Open all
                                </Button>
                            )}
                        </span>
                    )}
                </h4>
            </th>
        </tr>
    );
}

class ListPRsAssigned extends React.Component {
    constructor(props) {
        super(props);

        this.fetch = this.fetch.bind(this);
    }

    componentDidMount() {
        this.fetch();
    }

    componentWillUnmount() {
        if (!this.interval) {
            return;
        }
        clearInterval(this.interval);
    }

    fetch() {
        PullRequests.getAssigned();

        if (this.props.pollInterval && !this.interval) {
            this.interval = setInterval(this.fetch, this.props.pollInterval);
        }
    }

    render() {
        if (this.props.prs && !_.size(this.props.prs)) {
            return null;
        }

        // Defaults to true so the numbers show until the user turns them off.
        const shouldShowPRNumbers = this.props.preferences.shouldShowPRNumbers !== false;
        const shouldGroupPRsByIssue = !!this.props.preferences.shouldGroupPRsByIssue;
        const shouldSortPRsByPriority = !!this.props.preferences.shouldSortPRsByPriority;
        const shouldShowOpenAllButtons = this.props.preferences.showOpenAllButtons !== false;
        const checks = this.props.checks || {};
        const savedOrder = (this.props.preferences.itemOrder || {})[LIST_ID];

        // Sorting by priority decides the order itself, so the order the user dragged waits until it is off
        const groups = _.map(
            getPullRequestGroups(this.props.prs, shouldGroupPRsByIssue, shouldSortPRsByPriority),
            group => ({
                ...group,
                prs: shouldSortPRsByPriority ? group.prs : applySavedOrder(group.prs, savedOrder),
            }),
        );
        const shownIds = _.uniq(_.pluck(_.flatten(_.pluck(groups, 'prs'), true), 'id'));
        const reorder = (activeId, overId) => {
            if (shouldSortPRsByPriority) {
                return;
            }
            Preferences.setItemOrder(
                LIST_ID,
                arrayMove(shownIds, shownIds.indexOf(activeId), shownIds.indexOf(overId)),
            );
        };

        return (
            <section className="k2-section your-pull-requests">
                <Title
                    text="Your Pull Requests"
                    headingTag="h2"
                    className="k2-section-head"
                    count={_.size(this.props.prs) || 0}
                    onOpenAll={() => openAllUrls(this.props.prs)}
                    collapseKey="prs-assigned"
                    checkboxes={[
                        {
                            id: 'shouldShowPRNumbers',
                            label: 'Show PR numbers',
                            isChecked: shouldShowPRNumbers,
                            onChange: () =>
                                Preferences.setShouldShowPRNumbers(!shouldShowPRNumbers),
                        },
                        {
                            id: 'shouldGroupPRsByIssue',
                            label: 'Group by issue',
                            isChecked: shouldGroupPRsByIssue,
                            onChange: () =>
                                Preferences.setShouldGroupPRsByIssue(!shouldGroupPRsByIssue),
                        },
                        {
                            id: 'shouldSortPRsByPriority',
                            label: 'Sort by priority',
                            isChecked: shouldSortPRsByPriority,
                            onChange: () =>
                                Preferences.setShouldSortPRsByPriority(!shouldSortPRsByPriority),
                        },
                    ]}
                />

                <div className="panel k2-pr-table-panel">
                    {!this.props.prs && (
                        <BoardState loading>Loading your pull requests…</BoardState>
                    )}
                    {this.props.prs && !shownIds.length && (
                        <BoardState>No pull requests match this view</BoardState>
                    )}

                    {shownIds.length > 0 && (
                        <PullRequestTable label="Your Pull Requests">
                            {_.map(groups, group => (
                                <tbody key={group.issue ? group.issue.url : 'unlinked'}>
                                    {shouldGroupPRsByIssue &&
                                        renderIssueGroup(group, shouldShowOpenAllButtons)}
                                    <SortableContext
                                        items={_.map(
                                            group.prs,
                                            pr => `${LIST_ID}:${group.issue ? group.issue.url : ''}:${pr.id}`,
                                        )}
                                        strategy={verticalListSortingStrategy}
                                    >
                                        {_.map(group.prs, pr => (
                                            <SortableItem
                                                as="tr"
                                                key={pr.id}
                                                listId={LIST_ID}
                                                itemId={pr.id}
                                                instanceKey={group.issue ? group.issue.url : ''}
                                                label={pr.title}
                                                onReorder={reorder}
                                            >
                                                <ListItemPull
                                                    pr={pr}
                                                    check={checks[pr.id]}
                                                    shouldShowNumber={shouldShowPRNumbers}
                                                    isTableRow
                                                />
                                            </SortableItem>
                                        ))}
                                    </SortableContext>
                                </tbody>
                            ))}
                        </PullRequestTable>
                    )}
                </div>
            </section>
        );
    }
}

ListPRsAssigned.propTypes = propTypes;
ListPRsAssigned.defaultProps = defaultProps;

export default withOnyx({
    prs: {
        key: ONYXKEYS.PRS.ASSIGNED,
    },
    checks: {
        key: ONYXKEYS.PRS.ASSIGNED_CHECKS,
    },
    preferences: {
        key: ONYXKEYS.PREFERENCES,
    },
})(ListPRsAssigned);
