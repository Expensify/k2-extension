import {arrayMove, SortableContext, verticalListSortingStrategy} from '@dnd-kit/sortable';
import React, {useMemo, useState, useEffect, useCallback, useRef} from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import {withOnyx, useOnyx} from 'react-native-onyx';
import Title from '../panel-title/Title';
import IssueTableHead from '../table-head/IssueTableHead';
import IssuePropTypes from '../list-item/IssuePropTypes';
import ListItemIssue from '../list-item/ListItemIssue';
import DropZone from '../dashboard-dnd/DropZone';
import ONYXKEYS from '../../ONYXKEYS';
import filterPropTypes from '../../lib/filterPropTypes';
import * as Issues from '../../lib/actions/Issues';
import SortableItem from '../list-item/SortableItem';
import openAllUrls from '../../lib/openAllUrls';

const propTypes = {
    /** A CSS class to add to this panel to give it some color */
    extraClass: PropTypes.string.isRequired,

    /** A CSS class to add to the wrapper div of this panel for layout purposes */
    wrapperClass: PropTypes.string.isRequired,

    /** The title of the panel */
    title: PropTypes.string.isRequired,

    /** The data that will be displayed in the list */
    data: PropTypes.objectOf(IssuePropTypes).isRequired,

    /** For the views at the top of the dashboard, we need to ignore the milestone/ksv2 filters */
    applyFilters: PropTypes.bool,

    /** The filters to apply to the issue data */
    filters: filterPropTypes,

    /** If there are no issues to list in the panel, hide the panel entirely */
    hideOnEmpty: PropTypes.bool,
};
const defaultProps = {
    filters: {
        improvement: true,
        task: true,
        feature: true,
        milestone: '',
    },
    applyFilters: false,
    hideOnEmpty: false,
};

function getOrderedFilteredIssues({
    issues,
    filters = {},
    priorities = {},
    localOrder = [],
    applyFilters = false,
}) {
    let preparedIssues = issues;
    if (!preparedIssues) {
        return [];
    }

    // Apply filters
    if (applyFilters && filters && !_.isEmpty(filters)) {
        preparedIssues = _.filter(preparedIssues, item => {
            const isImprovement = _.findWhere(item.labels, {name: 'Improvement'});
            const isTask = _.findWhere(item.labels, {name: 'Task'});
            const isFeature = _.findWhere(item.labels, {name: 'NewFeature'});
            const isOnMilestone = item.milestone && item.milestone.id === filters.milestone;

            // If we are filtering on milestone, remove everything not on that milestone
            if (filters.milestone && !isOnMilestone) {
                return false;
            }
            return (
                (filters.improvement && isImprovement) ||
                (filters.task && isTask) ||
                (filters.feature && isFeature)
            );
        });
    }

    // Use localOrder if available, while waiting for Onyx to update
    if (localOrder.length && localOrder.length === _.size(preparedIssues)) {
        const dataById = _.indexBy(preparedIssues, 'id');
        return _.filter(
            _.map(localOrder, id => dataById[id]),
            Boolean,
        );
    }

    // Iteratee for sorting by owner (secondary sort, for un-prioritized issues)
    const ownerSortIteratee = item => {
        const priorityValue =
            priorities[item.url ?? ''] && priorities[item.url].priority !== undefined
                ? priorities[item.url].priority
                : Number.MAX_SAFE_INTEGER;
        if (priorityValue === Number.MAX_SAFE_INTEGER) {
            // Sort un-prioritized issues by owner
            return item.currentUserIsOwner ? 0 : 1;
        }

        // Prioritized issues get the same value to maintain stability for the next sort
        return 0;
    };

    // Iteratee for sorting by priority (primary sort)
    const priorityIteratee = item => {
        // If an issue doesn't have a priority, return -1 so that is appears at the top of the list, which will prompt the user to set a priority
        const priorityValue =
            priorities[item.url ?? ''] && priorities[item.url].priority !== undefined
                ? priorities[item.url].priority
                : -1;

        return priorityValue;
    };

    // Sort by priority, then owner. Sorting has to be chained, since _.sortBy doesn't support multi-criteria sorting.
    // If an array is returned, it will be sorted lexicographically and won't sort properly according to priority when there are more than 10 issues.
    return _.chain(preparedIssues).sortBy(ownerSortIteratee).sortBy(priorityIteratee).value();
}

// The columns an issue moves between by changing its priority label
const PRIORITY_COLUMNS = ['Hourly', 'Daily', 'Weekly', 'Monthly', 'No Priority'];

function PanelIssues(props) {
    const [priorities = {}] = useOnyx(`${ONYXKEYS.ISSUES.COLLECTION_PRIORITIES}${props.title}`);
    const prevPrioritiesRef = useRef();

    // Add local state for ordered issues so that it can be updated synchronously when the user drags an issue and drops it,
    // preventing the item from jumping back to its original position briefly
    const [localOrder, setLocalOrder] = useState([]);

    // When priorities or filteredData change (i.e., Onyx updates), clear localOrder only if it's set
    useEffect(() => {
        if (!localOrder.length) {
            return;
        }

        // If priorities have changed since the last render, it means Onyx has updated.
        // We can now clear localOrder as the persisted order should be reflected.
        if (!_.isEqual(prevPrioritiesRef.current, priorities)) {
            setLocalOrder([]);
        }

        // Update the ref to the current priorities for the next render.
        prevPrioritiesRef.current = priorities;
    }, [priorities, localOrder]);

    const filteredData = useMemo(
        () =>
            getOrderedFilteredIssues({
                issues: props.data,
                filters: props.filters,
                priorities,
                localOrder,
                applyFilters: props.applyFilters,
            }),
        [props.data, props.applyFilters, props.filters, priorities, localOrder],
    );

    const issueIds = _.map(filteredData, issue => issue.id.toString());
    const updatePriorities = useCallback(
        (activeId, overId) => {
            // Early return: If either the dragged or target item is not found in the list.
            const oldIndex = issueIds.indexOf(activeId);
            const newIndex = issueIds.indexOf(overId);
            if (oldIndex === -1 || newIndex === -1) {
                return;
            }

            // Update local order immediately for UI feedback
            const newOrder = arrayMove(_.pluck(filteredData, 'id'), oldIndex, newIndex);
            setLocalOrder(newOrder);

            // Also update priorities in Onyx
            const reorderedData = arrayMove(filteredData, oldIndex, newIndex);
            const newPriorities = {};
            for (let i = 0; i < reorderedData.length; i++) {
                const issue = reorderedData[i];
                newPriorities[issue.url] = {
                    priority: i,
                };
            }
            Issues.setPriorities(newPriorities, props.title);
        },
        [issueIds, filteredData, props.title],
    );

    const listId = `issues-${props.title}`;
    const column = _.contains(PRIORITY_COLUMNS, props.title) ? props.title : null;

    if (!_.size(filteredData) && props.hideOnEmpty) {
        return null;
    }

    return (
        <DropZone
            id={`column:${props.title}`}
            data={{type: 'column', title: props.title}}
            className={props.wrapperClass}
        >
            <div className={`panel ${props.extraClass}`}>
                <Title
                    text={props.title}
                    count={_.size(filteredData) || 0}
                    onOpenAll={() => openAllUrls(filteredData)}
                    collapseKey={`issues-${props.title}`}
                    planEntries={_.map(filteredData, issue => ({
                        url: issue.url,
                        title: issue.title,
                    }))}
                />
                <IssueTableHead />
                {!_.size(filteredData) ? (
                    <div className="blankslate capped clean-background">No items</div>
                ) : (
                    <SortableContext
                        items={_.map(issueIds, id => `${listId}::${id}`)}
                        strategy={verticalListSortingStrategy}
                    >
                        {_.map(filteredData, issue => (
                            <SortableItem
                                key={issue.id}
                                listId={listId}
                                itemId={issue.id.toString()}
                                label={issue.title}
                                entry={{url: issue.url, title: issue.title}}
                                onReorder={updatePriorities}
                                column={column}
                                issue={issue}
                            >
                                <ListItemIssue issue={issue} />
                            </SortableItem>
                        ))}
                    </SortableContext>
                )}
            </div>
        </DropZone>
    );
}

PanelIssues.propTypes = propTypes;
PanelIssues.defaultProps = defaultProps;
PanelIssues.displayName = 'PanelIssues';

export {getOrderedFilteredIssues};

export default withOnyx({
    filters: {
        key: ONYXKEYS.ISSUES.FILTER,
    },
})(PanelIssues);
