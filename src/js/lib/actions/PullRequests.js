import _ from 'underscore';
import ReactNativeOnyx from 'react-native-onyx';
import * as API from '../api';
import ONYXKEYS from '../../ONYXKEYS';
import CONST from '../../CONST';
import ActionThrottle from '../ActionThrottle';
import getPullRequestIssueURLs from '../getPullRequestIssueURLs';

const CHECK_POLL_TIMEOUT_MS = 10000;

/**
 * Resolve each issue once, even when several PRs address it, with the labels that show its priority.
 *
 * @param {Object} prs
 * @returns {Promise<Object>}
 */
function getLinkedIssues(prs) {
    const issueURLsByPR = _.mapObject(prs, getPullRequestIssueURLs);

    // Titles GitHub already sent with the PRs, for issues the lookup below can't resolve
    const closingIssuesByURL = {};
    _.each(prs, pr => {
        _.each(pr.closingIssuesReferences && pr.closingIssuesReferences.nodes, issue => {
            closingIssuesByURL[issue.url.toLowerCase()] = issue;
        });
    });

    const issueURLs = _.uniq(_.flatten(_.values(issueURLsByPR)));
    const lookup = issueURLs.length ? API.getIssuesAndPullRequests(issueURLs) : Promise.resolve([]);
    return lookup
        .catch(() => [])
        .then(issues => {
            const issuesByURL = {};
            _.each(issueURLs, (url, index) => {
                const issue = issues[index];
                if (issue) {
                    issuesByURL[url] = {
                        title: issue.title,
                        url: issue.url,
                        labels: issue.labels ? issue.labels.nodes : [],
                    };
                    return;
                }

                // Keep the issue link usable when its title is unavailable, including for private issues
                const [, owner, repo, , number] = new URL(url).pathname.split('/');
                issuesByURL[url] = {
                    url,
                    title: closingIssuesByURL[url]
                        ? closingIssuesByURL[url].title
                        : `${owner}/${repo} #${number}`,
                    labels: [],
                };
            });
            return _.mapObject(prs, pr => ({
                ...pr,
                linkedIssues: _.map(issueURLsByPR[pr.id], url => issuesByURL[url]),
            }));
        });
}

async function getChecks(prs, onyxKey) {
    const checks = {};
    let failure;
    let isCollecting = true;
    let timeoutID;
    const deadline = new Promise(resolve => {
        timeoutID = setTimeout(() => {
            isCollecting = false;
            resolve();
        }, CHECK_POLL_TIMEOUT_MS);
    });
    const requests = _.map(prs, async pr => {
        try {
            const {data} = await API.getCheckRuns(
                pr.repository.owner.login,
                pr.repository.name,
                pr.headRefOid,
            );
            if (!isCollecting || !data.check_runs || !data.check_runs.length) {
                return;
            }
            checks[pr.id] = {
                headRefOid: pr.headRefOid,
                conclusion: _.reduce(
                    data.check_runs,
                    (previousValue, currentValue) => {
                        if (_.contains(CONST.IGNORED_CHECK_RUN_NAMES, currentValue.name)) {
                            return previousValue;
                        }

                        const conclusion = currentValue.conclusion;

                        // If any check runs are failing, mark it failed
                        if (conclusion === 'failure' || previousValue === 'failure') {
                            return 'failure';
                        }

                        // Check runs only get a conclusion once they complete, so any run that isn't
                        // completed yet means the overall result is still pending
                        if (currentValue.status !== 'completed' || previousValue === 'pending') {
                            return 'pending';
                        }

                        // If the current check run is successful, mark it success. If the previous one is
                        // successful, this one could only be successful or skipped, and either way, we
                        // want to mark the whole thing as successful
                        if (conclusion === 'success' || previousValue === 'success') {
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
            };
        } catch (error) {
            if (isCollecting && !failure) {
                failure = error;
            }
        }
    });
    await Promise.race([Promise.all(requests), deadline]);
    clearTimeout(timeoutID);
    // Check results belong to a commit and must never mutate the PR list.
    await ReactNativeOnyx.set(onyxKey, checks);
    if (failure) {
        throw failure;
    }
}

function getAssigned(shouldForce = false) {
    return ActionThrottle(
        'getAssigned',
        () =>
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

                        return getChecks(prsWithIssues, ONYXKEYS.PRS.ASSIGNED_CHECKS);
                    }),
            ),
        shouldForce,
    );
}

function getReviewing(shouldForce = false) {
    return ActionThrottle(
        'getReviewing',
        () => {
            const promises = [];
            promises.push(API.getPullsByType('review-requested'));
            promises.push(API.getPullsByType('reviewed-by'));

            return Promise.all(promises).then(values => {
                const reviewRequested = _.mapObject(values[0], pr => ({
                    ...pr,
                    isReviewRequested: true,
                }));
                const reviewedBy = _.mapObject(values[1], pr => ({
                    ...pr,
                    isReviewRequested: false,
                }));
                const allPRs = {
                    ...reviewedBy,
                    ...reviewRequested,
                };

                const currentUser = API.getCurrentUser();
                const prsAuthoredByOtherUsers = _.chain(allPRs)
                    .reject(pr => pr.author.login === currentUser)
                    .reject(pr =>
                        _.any(pr.assignees.nodes, assignee => assignee.login === currentUser),
                    )
                    .indexBy('id')
                    .value();

                // Always use set() here because there is no way to remove issues from Onyx
                // that get closed and are no longer assigned
                ReactNativeOnyx.set(ONYXKEYS.PRS.REVIEWING, prsAuthoredByOtherUsers);

                return getChecks(prsAuthoredByOtherUsers, ONYXKEYS.PRS.REVIEWING_CHECKS);
            });
        },
        shouldForce,
    );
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
