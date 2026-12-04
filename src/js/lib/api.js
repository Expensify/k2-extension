import $ from 'jquery';
import _ from 'underscore';
import {Octokit} from 'octokit';
import * as Preferences from './actions/Preferences';
import * as GitHubOAuth from './GitHubOAuth';

/**
 * Custom Octokit auth strategy that resolves the token at request time instead
 * of baking it into the instance at construction. The hook receives the bare
 * inner request function, so retrying inside it does NOT re-run any auth hooks
 * (avoiding stale-token contamination), and we can await a token refresh before
 * the request is sent.
 *
 * @returns {Function} auth function with a `hook` property (Octokit authStrategy contract)
 */
function createDynamicAuth() {
    const auth = async () => ({
        type: 'token',
        tokenType: 'oauth',
        token: Preferences.getGitHubToken() || '',
    });

    auth.hook = async (request, route, parameters) => {
        // Proactively refresh the OAuth token when it's expired or about to
        // expire, so requests rarely ever see a 401
        await GitHubOAuth.refreshIfNeeded();

        const endpoint = request.endpoint.merge(route, parameters);

        // getGitHubToken() returns the OAuth token when present and valid, and
        // falls back to a legacy Personal Access Token otherwise
        const tokenUsed = Preferences.getGitHubToken();
        if (tokenUsed) {
            endpoint.headers.authorization = `token ${tokenUsed}`;
        }

        try {
            return await request(endpoint);
        } catch (error) {
            if (error.status !== 401) {
                throw error;
            }

            const shouldClearOAuthAuth = Preferences.getAuthType() === 'oauth';

            const clearOAuthAuthAndThrow = async () => {
                if (shouldClearOAuthAuth) {
                    await GitHubOAuth.clearOAuthAuth();
                }
                throw error;
            };

            let retryToken = Preferences.getGitHubToken();
            if (!retryToken || retryToken === tokenUsed) {
                // The stored token is the one that just failed, so rotate it.
                // But if it was *just* rotated, another rotation won't fix the
                // 401 and would burn the single-use refresh token chain.
                if (GitHubOAuth.wasTokenJustRefreshed()) {
                    await clearOAuthAuthAndThrow();
                }
                try {
                    await GitHubOAuth.refreshTokenViaBackground(true);
                } catch (refreshError) {
                    // Refresh isn't possible (e.g. PAT user) or failed - surface the original 401
                    await clearOAuthAuthAndThrow();
                }
                retryToken = Preferences.getGitHubToken();
                if (!retryToken || retryToken === tokenUsed) {
                    await clearOAuthAuthAndThrow();
                }
            }

            // Retry once with the new token. `request` here is the bare inner
            // request, so no other hook can overwrite this header.
            endpoint.headers.authorization = `token ${retryToken}`;
            try {
                return await request(endpoint);
            } catch (retryError) {
                if (retryError.status === 401) {
                    await clearOAuthAuthAndThrow();
                }
                throw retryError;
            }
        }
    };

    return auth;
}

/**
 * @returns {Octokit}
 */
function getOctokit() {
    return new Octokit({
        authStrategy: createDynamicAuth,
        userAgent: 'expensify-k2-extension',
    });
}

/**
 * Returns the current github user
 *
 * @returns {String}
 */
function getCurrentUser() {
    const params = new URLSearchParams(window.location.search);
    const currentUser = params.get('currentUser')
        ? params.get('currentUser')
        : $('meta[name=user-login]').attr('content');
    return currentUser.replace('@', '');
}

/**
 * Returns the name of the repository, the repo owner and the issue number from the current url for calls to the Github API
 * Issue URLs are in the format: github.com/<repoName>/<owner>/issues/<issue-number> Example: https://github.com/Expensify/App/issues/16640
 * PR URLs are in the format: github.com/<repoName>/<owner>/pulls/<issue-number> Example: https://github.com/Expensify/App/pull/21242
 *
 * @returns {Object}
 */
function getRequestParams() {
    const url = window.location.href;
    const regex =
        /github.com\/(?<owner>[\w-]+)\/(?<repo>[\w.-]+)(?:\/(?:issues|pull)\/(?<issue_number>\d+))?/;
    const matches = url.match(regex);

    return {
        owner: (matches && matches.groups && matches.groups.owner) || '',
        repo: (matches && matches.groups && matches.groups.repo) || '',
        issue_number: (matches && matches.groups && matches.groups.issue_number) || '',
    };
}

/**
 * Return all of our milestone data
 *
 * @returns {Promise}
 */
function getMilestones() {
    const graphQLQuery = `
{
    repository(name: "expensify", owner: "expensify") {
        milestones(first: 100, states: OPEN) {
            nodes {
                title
                id
            }
        }
    }
}
    `;

    return getOctokit()
        .graphql(graphQLQuery)
        .then(data => {
            // Put the data into a format that the rest of the app will use to remove things like edges and nodes
            const results = _.reduce(
                data.repository.milestones.nodes,
                (milestones, milestonesNode) => {
                    milestones.push({
                        ...milestonesNode,
                    });
                    return milestones;
                },
                [],
            );

            // Index the results by their ID so they are easier to access as a collection
            return _.indexBy(results, 'id');
        });
}

/**
 * A utility method that will run a graphql query and keep paginating the results until
 * there are no more results to get. This should automatically apply all of GH's best practices
 * to avoid hitting rate limits.
 *
 * @param {String} query
 * @returns {Promise<Array>}
 */
function getFullResultsUsingPagination(query) {
    return new Promise(resolve => {
        let results = [];

        // This does all the pagination on the graphQL query
        function fetchPageOfIssues(cursor) {
            getOctokit()
                .graphql(query, {cursor})
                .then(queryResults => {
                    results = results.concat(queryResults.search.nodes);

                    // When there is another page, this function needs to be called recursively to get the next page
                    if (queryResults.search.pageInfo.hasNextPage) {
                        fetchPageOfIssues(queryResults.search.pageInfo.endCursor);
                        return;
                    }

                    // When there are no more pages, then we can resolve the final promise with all our results
                    resolve(results);
                });
        }
        fetchPageOfIssues();
    });
}

/**
 * A utility method that takes the raw GraphQL query results for issues and turns it into a format that
 * the rest of the app can use. This removes things like "edges" and "nodes" from the data.
 *
 * @param {Array<Object>}rawIssueData
 * @returns {Object}
 */
function formatIssueResults(rawIssueData) {
    const cleanData = _.reduce(
        rawIssueData,
        (cleanSearchResults, searchNode) => {
            cleanSearchResults.push({
                ...searchNode,
                labels: _.reduce(
                    searchNode.labels.nodes,
                    (cleanLabels, labelNode) => {
                        cleanLabels.push({
                            ...labelNode,
                        });
                        return cleanLabels;
                    },
                    [],
                ),
                assignees: _.reduce(
                    searchNode.assignees.nodes,
                    (cleanAssignees, assigneeNode) => {
                        cleanAssignees.push({
                            ...assigneeNode,
                        });
                        return cleanAssignees;
                    },
                    [],
                ),
            });
            return cleanSearchResults;
        },
        [],
    );

    // Index the results by ID so that they can be accessed as a collection easier
    return _.indexBy(cleanData, 'id');
}

function getHotPickIssues() {
    let query = '';
    query += ' state:open';
    query += ' type:issue';
    query += ' repo:Expensify/App';
    query += ' repo:Expensify/Expensify';
    query += ' NOT hold in:title';
    query += ' label:\\"Hot Pick\\"';

    const graphQLQuery = `
        query($cursor:String) {
            search(
                query: "${query}"
                type: ISSUE
                first: 100
                after:$cursor
            ) {
                pageInfo {
                    endCursor
                    hasNextPage
                }
                nodes {
                    ... on Issue {
                        title
                        id
                        url
                        createdAt
                        updatedAt
                        assignees(first: 100) {
                          nodes {
                            avatarUrl
                            login
                          }
                        }
                        labels(first: 100) {
                            nodes {
                                name
                            }
                        }
                        milestone {
                            id
                        }
                    }
                }
            }
        }
    `;

    return getFullResultsUsingPagination(graphQLQuery).then(formatIssueResults);
}

/**
 * Get all the pull requests where the current user is either assigned
 * or the author
 *
 * @param {string} type 'assignee' or 'author'
 * @returns {Promise}
 */
function getPullsByType(type) {
    let query = '';
    query += ' state:open';
    query += ' type:pr';

    query += ' org:expensify';
    query += ` ${type}:${getCurrentUser()}`;

    const graphQLQuery = `
query {
    search(query: "${query}", type: ISSUE, first: 100) {
        nodes {
            ... on PullRequest {
                headRefOid
                id
                body
                isDraft
                mergeable
                number
                reviewDecision
                title
                url
                updatedAt
                author {
                    login
                }
                assignees(first:1) {
                    nodes {
                        login
                    }
                }
                comments {
                    totalCount
                }
                closingIssuesReferences(first: 100) {
                    nodes {
                        title
                        url
                    }
                }
                repository {
                    name
                }
                reviews {
                    totalCount
                }
            }
        }
    }
}
    `;

    return getOctokit()
        .graphql(graphQLQuery)
        .then(data => {
            // Put the data into a format that the rest of the app will use to remove things like edges and nodes
            const results = _.reduce(
                data.search.nodes,
                (pullRequests, searchNodes) => {
                    pullRequests.push({
                        ...searchNodes,
                    });
                    return pullRequests;
                },
                [],
            );

            // Index the results by their ID so they are easier to access as a collection
            return _.indexBy(results, 'id');
        });
}

/**
 * Get the SHA of the commit at the head of a pull request, which is the commit whose checks GitHub's
 * favicon and merge box report on.
 *
 * @param {String} owner
 * @param {String} repo
 * @param {Number} pullRequestNumber
 * @returns {Promise<String|null>}
 */
function getPullRequestHeadRefOid(owner, repo, pullRequestNumber) {
    const graphQLQuery = `
query($owner:String!, $repo:String!, $number:Int!) {
    repository(owner: $owner, name: $repo) {
        pullRequest(number: $number) {
            headRefOid
        }
    }
}
    `;

    return getOctokit()
        .graphql(graphQLQuery, {owner, repo, number: pullRequestNumber})
        .then(
            data =>
                (data.repository &&
                    data.repository.pullRequest &&
                    data.repository.pullRequest.headRefOid) ||
                null,
        );
}

/**
 * Get every check run and commit status that feeds the status indicator GitHub shows for a single commit.
 * These are two separate concepts in the GitHub API, and the "status check rollup" is what combines them.
 *
 * @param {String} owner
 * @param {String} repo
 * @param {String} oid The full 40 character commit SHA
 * @returns {Promise<Array<Object>>}
 */
async function getStatusCheckRollup(owner, repo, oid) {
    const graphQLQuery = `
query($owner:String!, $repo:String!, $oid:GitObjectID!, $cursor:String) {
    repository(owner: $owner, name: $repo) {
        object(oid: $oid) {
            ... on Commit {
                statusCheckRollup {
                    contexts(first: 100, after: $cursor) {
                        pageInfo {
                            endCursor
                            hasNextPage
                        }
                        nodes {
                            type: __typename
                            ... on CheckRun {
                                name
                                status
                                conclusion
                                checkSuite {
                                    workflowRun {
                                        workflow {
                                            resourcePath
                                        }
                                    }
                                }
                            }
                            ... on StatusContext {
                                context
                                state
                            }
                        }
                    }
                }
            }
        }
    }
}
    `;

    let contexts = [];
    let cursor = null;

    do {
        // eslint-disable-next-line no-await-in-loop
        const data = await getOctokit().graphql(graphQLQuery, {
            owner,
            repo,
            oid,
            cursor,
        });

        const rollup =
            data.repository && data.repository.object && data.repository.object.statusCheckRollup;
        if (!rollup) {
            // A commit that has no checks at all has a null rollup. Once pages have already been read,
            // a missing one instead means an incomplete set, and callers must not mistake the checks we
            // did manage to read for all of them.
            if (contexts.length) {
                throw new Error(`Incomplete status check rollup for ${oid}`);
            }
            return [];
        }

        contexts = contexts.concat(rollup.contexts.nodes);
        cursor = rollup.contexts.pageInfo.hasNextPage ? rollup.contexts.pageInfo.endCursor : null;
    } while (cursor);

    return contexts;
}

/**
 * Get every pull request that mentions the current issue.
 * GitHub leaves out pull requests from repositories that the user can't see.
 *
 * @returns {Promise<Array<Object>>} Pull requests in the order they appear on the issue timeline
 */
async function getCurrentIssuePullRequests() {
    const {owner, repo, issue_number: issueNumber} = getRequestParams();
    const graphQLQuery = `
query($owner:String!, $repo:String!, $number:Int!, $cursor:String) {
    repository(owner: $owner, name: $repo) {
        issue(number: $number) {
            timelineItems(first: 100, after: $cursor, itemTypes: [CROSS_REFERENCED_EVENT]) {
                pageInfo {
                    endCursor
                    hasNextPage
                }
                nodes {
                    ... on CrossReferencedEvent {
                        source {
                            ... on PullRequest {
                                number
                                title
                                url
                                state
                                isDraft
                                author {
                                    login
                                    avatarUrl(size: 40)
                                }
                                repository {
                                    name
                                    nameWithOwner
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
    `;

    let pullRequests = [];
    let cursor = null;
    do {
        // eslint-disable-next-line no-await-in-loop
        const data = await getOctokit().graphql(graphQLQuery, {
            owner,
            repo,
            number: Number(issueNumber),
            cursor,
        });
        const timelineItems =
            data.repository && data.repository.issue && data.repository.issue.timelineItems;
        if (!timelineItems) {
            break;
        }

        pullRequests = pullRequests.concat(_.map(timelineItems.nodes, node => node && node.source));
        cursor = timelineItems.pageInfo.hasNextPage ? timelineItems.pageInfo.endCursor : null;
    } while (cursor);

    // Issues also show up as cross references, and those have no url in this query.
    // A pull request can mention the issue more than once, so this keeps the first mention of each one.
    return _.uniq(
        _.filter(pullRequests, pullRequest => pullRequest && pullRequest.url),
        false,
        pullRequest => pullRequest.url,
    );
}

/**
 * Get the titles and labels of GitHub issues in one request. An issue link can also lead to a PR, which has a
 * title but no labels here.
 *
 * @param {String[]} urls
 * @returns {Promise<Array<Object|null>>} One {title, url, labels} per URL, or null for one the user can't see
 */
function getIssuesByURL(urls) {
    const lookups = _.map(urls, (url, index) => {
        const [, owner, repo, , number] = new URL(url).pathname.split('/');
        return `r${index}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(repo)}) {
            issueOrPullRequest(number: ${Number(number)}) {
                ... on Issue { title url labels(first: 50) { nodes { name } } }
                ... on PullRequest { title url }
            }
        }`;
    });
    return getOctokit()
        .graphql(`query { ${lookups.join('\n')} }`)
        .catch(error => {
            // GitHub answers the issues it can find and reports the others, like ones in private repos, as errors
            if (error.data) {
                return error.data;
            }
            throw error;
        })
        .then(data =>
            _.map(urls, (url, index) => {
                const repository = data[`r${index}`];
                const issue = repository && repository.issueOrPullRequest;
                if (!issue) {
                    return null;
                }
                return {
                    title: issue.title,
                    url: issue.url,
                    labels: issue.labels ? issue.labels.nodes : [],
                };
            }),
        );
}

/**
 * Get the labels of GitHub issues and PRs in one request. A PR also includes its body and the issues it closes,
 * since its priority comes from the issues it addresses.
 *
 * @param {String[]} urls
 * @returns {Promise<Array<Object|null>>} One result per URL, null for one the user can't see
 */
function getLabelsForURLs(urls) {
    const fields = `
        ... on Issue { labels(first: 50) { nodes { name } } }
        ... on PullRequest {
            body
            closingIssuesReferences(first: 10) { nodes { url labels(first: 50) { nodes { name } } } }
        }`;
    // GitHub's resource(url:) lookup is case-sensitive, so look each one up by its repository and number instead
    const lookups = _.map(urls, (url, index) => {
        const [, owner, repo, , number] = new URL(url).pathname.split('/');
        return `r${index}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(repo)}) {
            issueOrPullRequest(number: ${Number(number)}) { ${fields} }
        }`;
    });
    return getOctokit()
        .graphql(`query { ${lookups.join('\n')} }`)
        .catch(error => {
            // GitHub answers the URLs it can resolve and reports the others, like private repos, as errors
            if (error.data) {
                return error.data;
            }
            throw error;
        })
        .then(data =>
            _.map(urls, (url, index) => {
                const repository = data[`r${index}`];
                return (repository && repository.issueOrPullRequest) || null;
            }),
        );
}

function getCheckRuns(repo, headSHA) {
    return getOctokit().rest.checks.listForRef({
        owner: getRequestParams().owner,
        repo,
        ref: headSHA,
    });
}

/**
 * Get all open issue for a particular area depending on who is assigned and what label it has
 *
 * @param {String} assignee
 * @param {String[]} [labels]
 * @returns {Promise}
 */
function getIssues(assignee = 'none', labels = []) {
    let query = '';

    // Get the PRs assigned to me
    query += ' state:open';
    query += ' is:issue';

    if (labels && labels.length) {
        for (let i = 0; i < labels.length; i++) {
            query += ` label:${labels[i]}`;
        }
    }

    query += ' repo:Expensify/Expensify';
    query += ' repo:Expensify/App';
    query += ' repo:Expensify/VendorTasks';
    query += ' repo:Expensify/Insiders';
    query += ' repo:Expensify/Alteryx-Data';
    query += ' repo:Expensify/Expensify-Guides';
    query += ' repo:Expensify/react-native-onyx';
    query += ' repo:Expensify/CX-Sales-Vendors';

    if (assignee === 'none') {
        query += ' no:assignee';
    } else if (assignee) {
        query += ` assignee:${assignee}`;
    }

    const graphQLQuery = `
        query($cursor:String) {
            search(
                query: "${query}"
                type: ISSUE
                first: 100
                after:$cursor
            ) {
                pageInfo {
                    endCursor
                    hasNextPage
                }
                nodes {
                    ... on Issue {
                        title
                        id
                        url
                        createdAt
                        updatedAt
                        body
                        assignees(first: 100) {
                          nodes {
                            avatarUrl
                            login
                          }
                        }
                        labels(first: 100) {
                            nodes {
                                name
                            }
                        }
                        milestone {
                            id
                        }
                    }
                }
            }
        }
    `;

    return getFullResultsUsingPagination(graphQLQuery).then(formatIssueResults);
}

/**
 * Get previous instance of issue - used by accounting team to find the previous issue for the currently open chore
 *
 * @param {String[]} titleParts
 * @returns {Promise}
 */
function getPreviousInstancesOfIssue(titleParts) {
    let query = '';
    query += ' state:closed';
    query += ' type:issue';
    query += ' repo:Expensify/Insiders';
    query += ' repo:Expensify/Expensify';

    for (let i = 0; i < titleParts.length; i++) {
        query += ` '${titleParts[i]}' in:title`;
    }

    const graphQLQuery = `
        query($cursor:String) {
            search(
                query: "${query}"
                type: ISSUE
                first: 100
                after:$cursor
            ) {
                pageInfo {
                    endCursor
                    hasNextPage
                }
                nodes {
                    ... on Issue {
                        title
                        id
                        url
                        createdAt
                        updatedAt
                        assignees(first: 100) {
                          nodes {
                            avatarUrl
                            login
                          }
                        }
                        labels(first: 100) {
                            nodes {
                                name
                            }
                        }
                        milestone {
                            id
                            title
                        }
                    }
                }
            }
        }
    `;

    return getFullResultsUsingPagination(graphQLQuery).then(formatIssueResults);
}

/**
 * Get all issues assigned to the current user
 *
 * @returns {Promise}
 */
function getIssuesAssigned() {
    return getIssues(getCurrentUser());
}

/**
 * Get all unassigned engineering issues
 *
 * @returns {Promise}
 */
function getEngineeringIssues() {
    return getIssues('none', ['engineering']);
}

/**
 * Add labels to a github issue
 * @param {String} label
 * @returns {Promise}
 */
function addLabel(label) {
    return getOctokit().rest.issues.addLabels({...getRequestParams(), labels: [label]});
}

/**
 * Remove a label from a github issue
 * @param {String} label
 * @returns {Promise}
 */
function removeLabel(label) {
    return getOctokit().rest.issues.removeLabel({...getRequestParams(), name: label});
}

/**
 * @returns {Promise}
 */
function getDailyImprovements() {
    return getIssues('none', ['improvement', 'daily']);
}

/**
 * @param {String} comment
 * @returns {Promise}
 */
function addComment(comment) {
    return getOctokit().rest.issues.createComment({...getRequestParams(), body: comment});
}

/**
 * @returns {Promise}
 */
function getCurrentIssueDescription() {
    return getOctokit().rest.issues.get({...getRequestParams()});
}

/**
 * @param {String} body
 * @returns {Promise}
 */
function setCurrentIssueBody(body) {
    return getOctokit().rest.issues.update({...getRequestParams(), body});
}

/**
 * @param {String} workflow
 * @returns {Promise}
 */
function triggerWorkflow(workflow) {
    const {owner, repo, issue_number} = getRequestParams();
    return getOctokit().rest.actions.createWorkflowDispatch({
        owner,
        repo,
        workflow_id: workflow,
        ref: 'main',
        inputs: {
            PULL_REQUEST_URL: `https://github.com/${owner}/${repo}/pull/${issue_number}`,
        },
    });
}

/**
 * Update an existing comment
 * @param {Number} commentId
 * @param {String} body
 * @returns {Promise}
 */
function updateComment(commentId, body) {
    const {owner, repo} = getRequestParams();
    return getOctokit().rest.issues.updateComment({
        owner,
        repo,
        comment_id: commentId,
        body,
    });
}

/**
 * Look up an issue comment's GraphQL node ID by its numeric REST ID.
 * @param {Number|String} commentID
 * @returns {Promise<String>}
 */
function getIssueCommentNodeID(commentID) {
    const {owner, repo} = getRequestParams();
    return getOctokit()
        .rest.issues.getComment({owner, repo, comment_id: Number(commentID)})
        .then(response => response.data.node_id);
}

/**
 * Look up a pull-request review's GraphQL node ID by its numeric REST ID.
 * @param {Number|String} reviewID
 * @returns {Promise<String>}
 */
function getPullRequestReviewNodeID(reviewID) {
    const {owner, repo, issue_number} = getRequestParams();
    return getOctokit()
        .rest.pulls.getReview({
            owner,
            repo,
            pull_number: Number(issue_number),
            review_id: Number(reviewID),
        })
        .then(response => response.data.node_id);
}

/**
 * Look up an inline PR review-thread comment's GraphQL node ID by its numeric REST ID.
 * @param {Number|String} commentID
 * @returns {Promise<String>}
 */
function getPullRequestReviewCommentNodeID(commentID) {
    const {owner, repo} = getRequestParams();
    return getOctokit()
        .rest.pulls.getReviewComment({
            owner,
            repo,
            comment_id: Number(commentID),
        })
        .then(response => response.data.node_id);
}

/**
 * Minimize a comment with a GitHub reported-content classifier.
 * @param {String} nodeID GraphQL node ID of the comment subject
 * @param {String} classifier ReportedContentClassifiers enum value
 * @returns {Promise}
 */
function minimizeComment(nodeID, classifier) {
    const mutation = `
        mutation MinimizeComment($id: ID!, $classifier: ReportedContentClassifiers!) {
            minimizeComment(input: {subjectId: $id, classifier: $classifier}) {
                minimizedComment {
                    isMinimized
                    minimizedReason
                }
            }
        }
    `;
    return getOctokit().graphql(mutation, {id: nodeID, classifier});
}

/**
 * Get the reason GitHub stored for a minimized issue comment.
 * @param {Number|String} commentID
 * @returns {Promise<String>}
 */
function getIssueCommentMinimizedReason(commentID) {
    const {owner, repo} = getRequestParams();
    return getOctokit()
        .rest.issues.getComment({owner, repo, comment_id: Number(commentID)})
        .then(response => response.data.minimized && response.data.minimized.reason);
}

/**
 * Get recent workflow runs for a specific workflow
 * @param {String} workflowId
 * @param {Number} perPage
 * @returns {Promise}
 */
function getWorkflowRuns(workflowId, perPage = 5) {
    const {owner, repo} = getRequestParams();
    return getOctokit().rest.actions.listWorkflowRuns({
        owner,
        repo,
        workflow_id: workflowId,
        per_page: perPage,
    });
}

/**
 * Get a specific workflow run
 * @param {Number} runId
 * @returns {Promise}
 */
function getWorkflowRun(runId) {
    const {owner, repo} = getRequestParams();
    return getOctokit().rest.actions.getWorkflowRun({
        owner,
        repo,
        run_id: runId,
    });
}

export {
    addComment,
    getCheckRuns,
    getEngineeringIssues,
    getIssuesAssigned,
    getDailyImprovements,
    getHotPickIssues,
    addLabel,
    removeLabel,
    getMilestones,
    getCurrentUser,
    getPullsByType,
    getIssuesByURL,
    getLabelsForURLs,
    getCurrentIssueDescription,
    getCurrentIssuePullRequests,
    setCurrentIssueBody,
    getPreviousInstancesOfIssue,
    triggerWorkflow,
    updateComment,
    getWorkflowRuns,
    getWorkflowRun,
    getIssueCommentNodeID,
    getPullRequestReviewNodeID,
    getPullRequestReviewCommentNodeID,
    minimizeComment,
    getIssueCommentMinimizedReason,
    getStatusCheckRollup,
    getPullRequestHeadRefOid,
};
