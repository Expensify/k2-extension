import _ from 'underscore';
import ReactNativeOnyx from 'react-native-onyx';
import * as API from '../api';
import ONYXKEYS from '../../ONYXKEYS';
import CONST from '../../CONST';
import ActionThrottle from '../ActionThrottle';
import getPullRequestIssueURLs from '../getPullRequestIssueURLs';

/**
 * Resolve each issue once, even when several PRs address it.
 *
 * @param {Object} prs
 * @returns {Promise<Object>}
 */
function getLinkedIssues(prs) {
    const issueURLsByPR = _.mapObject(prs, getPullRequestIssueURLs);
    const issuesByURL = {};
    _.each(prs, pr => {
        _.each(pr.closingIssuesReferences && pr.closingIssuesReferences.nodes, issue => {
            issuesByURL[issue.url.toLowerCase()] = issue;
        });
    });

    const issueURLs = _.uniq(_.flatten(_.values(issueURLsByPR)));
    return Promise.all(
        _.map(issueURLs, url => {
            if (issuesByURL[url]) {
                return Promise.resolve();
            }

            return API.getIssueByURL(url)
                .catch(() => {
                    // Keep the issue link usable when its title is unavailable, including for private issues.
                    const [, owner, repo, , number] = new URL(url).pathname.split('/');
                    return {url, title: `${owner}/${repo} #${number}`};
                })
                .then(issue => {
                    issuesByURL[url] = issue;
                });
        }),
    ).then(() =>
        _.mapObject(prs, pr => ({
            ...pr,
            linkedIssues: _.map(issueURLsByPR[pr.id], url => issuesByURL[url]),
        })),
    );
}

async function getChecks(prs, onyxKey) {
    const checkRunPromises = _.reduce(
        prs,
        (finalPromiseArray, pr) => {
            finalPromiseArray.push(
                API.getCheckRuns(pr.repository.owner.login, pr.repository.name, pr.headRefOid).then(
                    response => {
                        if (!response.data.check_runs || !response.data.check_runs.length) {
                            return;
                        }
                        return ReactNativeOnyx.merge(onyxKey, {
                            [pr.id]: {
                                checkConclusion: _.reduce(
                                    response.data.check_runs,
                                    (previousValue, currentValue) => {
                                        if (
                                            _.contains(
                                                CONST.IGNORED_CHECK_RUN_NAMES,
                                                currentValue.name,
                                            )
                                        ) {
                                            return previousValue;
                                        }

                                        const conclusion = currentValue.conclusion;

                                        // If any check runs are failing, mark it failed
                                        if (
                                            conclusion === 'failure' ||
                                            previousValue === 'failure'
                                        ) {
                                            return 'failure';
                                        }

                                        // Check runs only get a conclusion once they complete, so any run that isn't
                                        // completed yet means the overall result is still pending
                                        if (
                                            currentValue.status !== 'completed' ||
                                            previousValue === 'pending'
                                        ) {
                                            return 'pending';
                                        }

                                        // If the current check run is successful, mark it success. If the previous one is
                                        // successful, this one could only be successful or skipped, and either way, we
                                        // want to mark the whole thing as successful
                                        if (
                                            conclusion === 'success' ||
                                            previousValue === 'success'
                                        ) {
                                            return 'success';
                                        }

                                        // If the check is skipped, mark it skipped
                                        if (conclusion === 'skipped') {
                                            return 'skipped';
                                        }

                                        // All possible states include: action_required, cancelled, failure, neutral,
                                        // success, skipped, stale, timed_out. We may wish to consider some of these states
                                        // failures, such as "cancelled". If we get here, we have reached a state we have
                                        // not handled above and therefore consider "unknown." In that case, return
                                        // previousValue which should be set to the seed value of 'unknown'.
                                        return previousValue;
                                    },
                                    'unknown',
                                ),
                            },
                        });
                    },
                ),
            );
            return finalPromiseArray;
        },
        [],
    );
    // Keep the poll in flight until all writes finish, even if one check request fails.
    // Otherwise a late status update can recreate a PR that the next poll removed.
    const results = await Promise.allSettled(checkRunPromises);
    const failure = _.find(results, result => result.status === 'rejected');
    if (failure) {
        throw failure.reason;
    }
}

function getAssigned() {
    return ActionThrottle('getAssigned', () =>
        API.getPullsByType('assignee').then(prs =>
            API.getPullsByType('author')
                .then(authorPrs => {
                    _.each(authorPrs, authorPr => {
                        if (authorPr.assignees.nodes.length > 0) {
                            return;
                        }

                        // eslint-disable-next-line no-param-reassign
                        prs[authorPr.id] = authorPr;
                    });
                    return getLinkedIssues(prs);
                })
                .then(prsWithIssues => {
                    // Always use set() here because there is no way to remove issues from Onyx
                    // that get closed and are no longer assigned
                    ReactNativeOnyx.set(ONYXKEYS.PRS.ASSIGNED, prsWithIssues);

                    // Get the check-runs for each PR and then merge that information into the PR information in Onyx.
                    return getChecks(prsWithIssues, ONYXKEYS.PRS.ASSIGNED);
                }),
        ),
    );
}

function getReviewing() {
    return ActionThrottle('getReviewing', () => {
        const promises = [];
        promises.push(API.getPullsByType('review-requested'));
        promises.push(API.getPullsByType('reviewed-by'));

        return Promise.all(promises).then(values => {
            const reviewRequested = _.mapObject(values[0], pr => ({
                ...pr,
                isReviewRequested: true,
            }));
            const reviewedBy = _.mapObject(values[1], pr => ({...pr, isReviewRequested: false}));
            const allPRs = {
                ...reviewedBy,
                ...reviewRequested,
            };

            const currentUser = API.getCurrentUser();
            const prsAuthoredByOtherUsers = _.chain(allPRs)
                .reject(pr => pr.author.login === currentUser)
                .reject(pr => _.any(pr.assignees.nodes, assignee => assignee.login === currentUser))
                .indexBy('id')
                .value();

            // Always use set() here because there is no way to remove issues from Onyx
            // that get closed and are no longer assigned
            ReactNativeOnyx.set(ONYXKEYS.PRS.REVIEWING, prsAuthoredByOtherUsers);

            // Get the check-runs for each PR and then merge that information into the PR information in Onyx.
            return getChecks(prsAuthoredByOtherUsers, ONYXKEYS.PRS.REVIEWING);
        });
    });
}

/**
 * @param {Object} checkboxes
 * @param {Boolean} [checkboxes.shouldHideDraft]
 * @param {Boolean} [checkboxes.shouldHideAlreadyReviewed]
 * @param {Boolean} [checkboxes.shouldHideOnHold]
 */
function saveCheckboxes(checkboxes) {
    ReactNativeOnyx.merge(ONYXKEYS.PRS.CHECKBOXES, checkboxes);
}

export {getAssigned, getReviewing, saveCheckboxes};
