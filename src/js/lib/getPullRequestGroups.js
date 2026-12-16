import _ from 'underscore';
import * as FormatPlan from './todo/formatPlan';

/**
 * How urgent an issue is from its priority label: 0 for Hourly through 3 for Monthly, and 4 without one
 *
 * @param {Object} issue
 * @returns {Number}
 */
function getPriorityRank(issue) {
    const priority = FormatPlan.getPriorityFromLabels(_.pluck(issue.labels, 'name'));
    return priority ? _.indexOf(FormatPlan.PRIORITIES, priority) : FormatPlan.PRIORITIES.length;
}

/**
 * The PRs to show in Your Pull Requests, most recently updated first. Grouped by issue, the groups are ordered
 * by their most recently updated PR, with unlinked PRs last, and a PR addressing several issues shows in each
 * issue's group. Sorted by priority, the groups, or the PRs when they aren't grouped, go from Hourly to Monthly
 * first, and a PR takes the most urgent priority of the issues it addresses.
 *
 * @param {Object} prs
 * @param {Boolean} shouldGroupByIssue
 * @param {Boolean} shouldSortByPriority
 * @returns {Object[]} Groups of {issue, prs}, where issue is null for PRs that aren't grouped
 */
export default function getPullRequestGroups(prs, shouldGroupByIssue, shouldSortByPriority) {
    const sortedPRs = _.sortBy(prs, 'updatedAt').reverse();
    if (!shouldGroupByIssue) {
        return [
            {
                issue: null,
                prs: shouldSortByPriority
                    ? _.sortBy(sortedPRs, pr =>
                          _.min([
                              FormatPlan.PRIORITIES.length,
                              ..._.map(pr.linkedIssues, getPriorityRank),
                          ]),
                      )
                    : sortedPRs,
            },
        ];
    }

    const groups = {};
    const unlinkedGroup = {issue: null, prs: []};
    _.each(sortedPRs, pr => {
        if (!_.size(pr.linkedIssues)) {
            unlinkedGroup.prs.push(pr);
            return;
        }

        _.each(pr.linkedIssues, issue => {
            const key = issue.url.toLowerCase();
            if (!groups[key]) {
                groups[key] = {issue, prs: []};
            }
            groups[key].prs.push(pr);
        });
    });

    // Sorting is stable, so groups with the same priority stay in order of their most recently updated PR
    const issueGroups = shouldSortByPriority
        ? _.sortBy(_.values(groups), group => getPriorityRank(group.issue))
        : _.values(groups);
    return [...issueGroups, ...(unlinkedGroup.prs.length ? [unlinkedGroup] : [])];
}
