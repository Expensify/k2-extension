import * as WorkdayPullRequests from './workdayPullRequests';
import $ from 'jquery';
import _ from 'underscore';
import {Octokit} from 'octokit';
import * as GitHubOAuth from './GitHubOAuth';

const CHECK_RUN_CACHE_LIFETIME_MS = 60000;
const checkRunRequests = {};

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
    const auth = async () => {
        const authResponse = await GitHubOAuth.getValidGitHubToken();
        return {
            type: 'token',
            tokenType: authResponse.authType,
            token: authResponse.token,
        };
    };

    auth.hook = async (request, route, parameters) => {
        const endpoint = request.endpoint.merge(route, parameters);
        const authResponse = await GitHubOAuth.getValidGitHubToken();
        const tokenUsed = authResponse.token;
        endpoint.headers.authorization = `token ${tokenUsed}`;

        try {
            return await request(endpoint);
        } catch (error) {
            if (error.status !== 401) {
                throw error;
            }

            if (authResponse.authType !== 'oauth') {
                throw error;
            }

            let retryAuthResponse;
            try {
                retryAuthResponse = await GitHubOAuth.getValidGitHubToken(true, tokenUsed);
            } catch {
                // The background only clears credentials when GitHub rejects the refresh token.
                throw error;
            }

            if (retryAuthResponse.authType !== 'oauth' || retryAuthResponse.token === tokenUsed) {
                throw error;
            }

            // Retry once with the new token. `request` here is the bare inner
            // request, so no other hook can overwrite this header.
            endpoint.headers.authorization = `token ${retryAuthResponse.token}`;
            try {
                return await request(endpoint);
            } catch (retryError) {
                if (retryError.status === 401) {
                    await GitHubOAuth.clearGitHubAuth(retryAuthResponse.token);
                }
                throw retryError;
            }
        }
    };

    return auth;
}

const octokit = new Octokit({
    authStrategy: createDynamicAuth,
    userAgent: 'expensify-k2-extension',
});

/**
 * @returns {Octokit}
 */
function getOctokit() {
    return octokit;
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
 * Run a GraphQL search query until every page has been read.
 *
 * @param {String} query
 * @returns {Promise<Array>}
 */
async function getFullResultsUsingPagination(query) {
    const results = [];
    let cursor = null;

    do {
        // eslint-disable-next-line no-await-in-loop
        const queryResults = await getOctokit().graphql(query, {cursor});
        results.push(...queryResults.search.nodes);

        if (!queryResults.search.pageInfo.hasNextPage) {
            return results;
        }

        const nextCursor = queryResults.search.pageInfo.endCursor;
        if (!nextCursor || nextCursor === cursor) {
            throw new Error('GitHub returned an invalid pagination cursor');
        }
        cursor = nextCursor;
    } while (cursor);

    return results;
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
                    owner {
                        login
                    }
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
 * Looks up GitHub issues and PRs in one request: each one's title, URL and labels, and for a PR also its body and
 * the issues it closes, since its priority comes from the issues it addresses.
 *
 * @param {String[]} urls
 * @returns {Promise<Array<Object|null>>} GitHub's issue or PR for each URL, or null for one the user can't see
 */
function getIssuesAndPullRequests(urls, closureEvidence = false) {
    const closureFields = closureEvidence
        ? `body state stateReason closedAt
        closedByPullRequestsReferences(first: 6, includeClosedPrs: true) { nodes { title state url } }`
        : '';
    const fields = `
        ... on Issue { title url ${closureFields} labels(first: 50) { nodes { name } } }
        ... on PullRequest {
            title
            url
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

async function getWorkdayPRInventory(board) {
    const login = getCurrentUser();
    if (!/^[\w-]+$/.test(login)) {
        throw new Error('Could not identify the dashboard user.');
    }
    // Discover basic PRs independently of fields that can require additional GitHub App permissions.
    const identity = 'id state title number url repository{name nameWithOwner} isDraft';
    const warnings = new Set();
    async function queryVisible(query, variables, warning) {
        try {
            return {data: await getOctokit().graphql(query, variables), errors: []};
        } catch (error) {
            const errors = error.errors || [];
            if (
                !errors.length ||
                !_.every(
                    errors,
                    e =>
                        ['FORBIDDEN', 'NOT_FOUND'].includes(e.type) ||
                        /resource not accessible by integration/i.test(e.message),
                )
            ) {
                throw error;
            }
            warnings.add(warning);
            return {data: error.data || {}, errors};
        }
    }
    const known = new Map();
    let authoredVisible = false;
    let searchCursor = null;
    const seenCursors = new Set();
    do {
        // eslint-disable-next-line no-await-in-loop
        const {data} = await queryVisible(
            `query($cursor: String) {
        search(query:"org:Expensify is:pr is:open author:${login}",type:ISSUE,first:100,after:$cursor){
            pageInfo {hasNextPage endCursor} nodes {... on PullRequest {${identity}}}
        }}`,
            {cursor: searchCursor},
            'Some authored PRs are inaccessible to K2.',
        );
        if (!data.search) {
            break;
        }
        authoredVisible = true;
        _.each(data.search.nodes, pr => {
            if (!pr || !pr.id) {
                return;
            }
            known.set(pr.id, pr);
        });
        searchCursor = data.search.pageInfo.endCursor;
        if (data.search.pageInfo.hasNextPage && (!searchCursor || seenCursors.has(searchCursor))) {
            throw new Error('GitHub returned an invalid PR search cursor.');
        }
        seenCursors.add(searchCursor);
        if (!data.search.pageInfo.hasNextPage) {
            break;
        }
    } while (searchCursor);
    const related = new Map();

    const records = _.filter(board, i => i.id && !/^\s*\[?fistbump\b/i.test(i.title));
    const recordPR = (url, pr) => {
        if (!pr || pr.state !== 'OPEN') {
            return;
        }
        known.set(pr.id, pr);
        if (!related.has(pr.id)) {
            related.set(pr.id, new Set());
        }
        related.get(pr.id).add(url);
    };
    const connections = {
        closing: `closedByPullRequestsReferences(first:50,after:$cursor){pageInfo{hasNextPage endCursor} nodes{${identity}}}`,
        mentions: `timelineItems(first:50,after:$cursor,itemTypes:[CROSS_REFERENCED_EVENT]){pageInfo{hasNextPage endCursor} nodes{... on CrossReferencedEvent{source{... on PullRequest{${identity}}}}}}`,
    };
    const collect = (url, key, page) =>
        _.each(page.nodes, node => recordPR(url, key === 'closing' ? node : node && node.source));
    const nextPages = [];
    for (const group of _.chunk(records, 20)) {
        // Limit concurrent GitHub queries across large boards.
        // eslint-disable-next-line no-await-in-loop
        const {data} = await queryVisible(
            `query($ids:[ID!]!, $cursor:String) { nodes(ids:$ids) {... on Issue {
            id url closing:${connections.closing} mentions:${connections.mentions}
        }}}`,
            {ids: _.pluck(group, 'id'), cursor: null},
            'Some assigned issue links are inaccessible to K2.',
        );
        _.each(data.nodes, issue => {
            if (!issue) {
                warnings.add('An assigned issue was inaccessible.');
                return;
            }
            _.each(connections, (fields, key) => {
                const page = issue[key];
                if (!page) {
                    return;
                }
                collect(issue.url, key, page);
                if (page.pageInfo.hasNextPage) {
                    nextPages.push({issue, fields, key, info: page.pageInfo});
                }
            });
        });
    }
    for (const {issue, fields, key, info} of nextPages) {
        let pageInfo = info;
        const seen = new Set();
        while (pageInfo.hasNextPage) {
            const cursor = pageInfo.endCursor;
            if (!cursor || seen.has(cursor)) {
                throw new Error('GitHub returned an invalid issue-link cursor.');
            }
            seen.add(cursor);
            // eslint-disable-next-line no-await-in-loop
            const pageResult = await queryVisible(
                `query($id:ID!,$cursor:String){node(id:$id){... on Issue{page:${fields}}}}`,
                {id: issue.id, cursor},
                'Some assigned issue links are inaccessible to K2.',
            );
            const node = pageResult.data.node;
            if (!node || !node.page) {
                warnings.add(`Some links were inaccessible for ${issue.url}`);
                break;
            }
            collect(issue.url, key, node.page);
            pageInfo = node.page.pageInfo;
        }
    }
    if (!authoredVisible && !known.size) {
        throw new Error('K2 could not read the PR inventory with its current GitHub access.');
    }
    const pulls = [];
    const limited = [];
    const commits = new Map();
    const unavailableChecks = new Set();
    for (const group of _.chunk([...known.keys()], 10)) {
        // Limit concurrent GitHub queries across large boards.
        // eslint-disable-next-line no-await-in-loop
        const {data, errors} = await queryVisible(
            `query($ids:[ID!]!) {nodes(ids:$ids){... on PullRequest {
            id title url number state body headRefOid repository{name nameWithOwner} mergeable isDraft reviewDecision
            assignees(first:50){nodes{login}} labels(first:100){nodes{name}}
            closingIssuesReferences(first:50){nodes{url state} pageInfo{hasNextPage}}
            reviewRequests(first:50){pageInfo{hasNextPage} nodes{requestedReviewer{... on User{login} ... on Team{slug}}}}
            reviewThreads(first:60){pageInfo{hasNextPage} nodes{isResolved}}
            latestReviews(first:40){nodes{state body url commit{oid} author{login}}}
            comments(last:25){nodes{body url author{login}}}

        }}}`,
            {ids: group},
            'Some PR review details are inaccessible to K2.',
        );
        _.each(group, (id, index) => {
            const pr = _.get(data, ['nodes', index]);
            if (pr && pr.state !== 'OPEN') {
                return;
            }
            if (
                !pr ||
                _.some(errors, e => !Number.isInteger(_.get(e, ['path', 1])) || e.path[1] === index)
            ) {
                limited.push(known.get(id));
                warnings.add('Some PR review details are inaccessible to K2.');
                return;
            }
            pulls.push(pr);
        });
    }
    for (const group of _.chunk(pulls, 30)) {
        // CI visibility can differ from pull request visibility in the same repository.
        // eslint-disable-next-line no-await-in-loop
        const {data, errors} = await queryVisible(
            `query($ids:[ID!]!) {nodes(ids:$ids){... on PullRequest {
            id commits(last:1){nodes{commit{statusCheckRollup{state}}}}
        }}}`,
            {ids: _.pluck(group, 'id')},
            'Some CI results are inaccessible to K2.',
        );
        _.each(group, (pr, index) => {
            const node = _.get(data, ['nodes', index]);
            if (
                !node ||
                _.some(errors, e => !Number.isInteger(_.get(e, ['path', 1])) || e.path[1] === index)
            ) {
                unavailableChecks.add(pr.id);
                warnings.add('Some CI results are inaccessible to K2.');
                return;
            }
            commits.set(pr.id, node.commits);
        });
    }
    const templateLinks = _.uniq(pulls.flatMap(pr => WorkdayPullRequests.fixedIssues(pr.body)));
    const issues = new Map();
    for (const urls of _.chunk(templateLinks, 30)) {
        const fields = _.map(
            urls,
            (url, index) =>
                `r${index}: resource(url:${JSON.stringify(url)}){... on Issue{url state}}`,
        );
        // eslint-disable-next-line no-await-in-loop
        const {data: result} = await queryVisible(
            `query { ${fields.join('\n')} }`,
            {},
            'Some linked issue states are inaccessible to K2.',
        );
        _.values(result).forEach(issue => {
            if (!issue || !issue.url) {
                return;
            }
            issues.set(issue.url.toLowerCase(), issue);
        });
    }
    const roles = {engineering: new Set(), contributors: new Set()};
    await Promise.all(
        _.map(['engineering', 'contributor-plus', 'backend-contributors'], async slug => {
            try {
                const members = await getOctokit().paginate(
                    'GET /orgs/{org}/teams/{team_slug}/members',
                    {org: 'Expensify', team_slug: slug, per_page: 100},
                );
                const set = slug === 'engineering' ? roles.engineering : roles.contributors;
                members.forEach(m => set.add(m.login.toLowerCase()));
            } catch {
                warnings.add(`Could not verify membership of the ${slug} team.`);
            }
        }),
    );
    return {
        rows: _.map(pulls, pr => ({
            needsLocalEvidence:
                unavailableChecks.has(pr.id) ||
                pr.reviewThreads.pageInfo.hasNextPage ||
                pr.reviewRequests.pageInfo.hasNextPage ||
                _.some(pr.reviewRequests.nodes, r => {
                    const reviewerLogin = _.get(r, ['requestedReviewer', 'login']);
                    return (
                        reviewerLogin &&
                        !roles.engineering.has(reviewerLogin.toLowerCase()) &&
                        !roles.contributors.has(reviewerLogin.toLowerCase())
                    );
                }),
            ...WorkdayPullRequests.assessPull(
                {...pr, commits: commits.get(pr.id)},
                issues,
                roles,
                unavailableChecks.has(pr.id),
            ),
            related: [...(related.get(pr.id) || [])],
        })).concat(
            _.map(limited, pr => ({
                pr,
                linked: [],
                requested: null,
                needsLocalEvidence: true,
                related: [...(related.get(pr.id) || [])],
                actions: [
                    {
                        action: 'Review details unavailable',
                        reason: 'Open the PR in GitHub to inspect its checks and review requests.',
                    },
                ],
            })),
        ),
        warnings: [...warnings],
    };
}

async function getOverdueIssues(login) {
    if (!/^[a-z0-9-]+$/i.test(login)) {
        throw new Error('Could not identify the GitHub assignee.');
    }
    return getFullResultsUsingPagination(`query($cursor: String) {
        search(query: "is:open is:issue assignee:${login} label:Overdue", type: ISSUE, first: 100, after: $cursor) {
            pageInfo { hasNextPage endCursor }
            nodes { ... on Issue { id url title } }
        }
    }`);
}

async function getOverdueEvidence(ids) {
    const data = await getOctokit().graphql(
        `query($ids: [ID!]!) {
            nodes(ids: $ids) { ... on Issue {
                id title url state updatedAt
                labels(first: 100) { nodes { name } }
                assignees(first: 100) { nodes { login } }
                comments(last: 12) { totalCount nodes { url bodyText author { login kind: __typename } createdAt } }
                timelineItems(last: 12, itemTypes: [CROSS_REFERENCED_EVENT]) {
                    nodes { ... on CrossReferencedEvent { source { ... on PullRequest {
                        url state isDraft reviewDecision updatedAt author { login }
                    } } } }
                }
                closedByPullRequestsReferences(first: 6, includeClosedPrs: true) {
                    nodes { url state isDraft reviewDecision updatedAt author { login } }
                }
            } }
        }`,
        {ids},
    );
    return _.filter(data.nodes, issue => issue && issue.id);
}

/** Known owners for the local handoff picker, requested only when the form opens. */
async function getWorkdayHandoffOwners(url) {
    const match = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/issues\/(\d+)$/.exec(url);
    if (!match) {
        throw new Error('Invalid issue URL');
    }
    const [, owner, repo, number] = match;
    const data = await getOctokit().graphql(
        `query($owner: String!, $repo: String!, $number: Int!) {
            repository(owner: $owner, name: $repo) {
                issue(number: $number) {
                    assignees(first: 100) { nodes { login name } }
                    participants(first: 100) { nodes { login name } }
                }
            }
        }`,
        {owner, repo, number: Number(number)},
    );
    const issue = data.repository.issue;
    return _.uniq([...issue.assignees.nodes, ...issue.participants.nodes], user => user.login);
}

/** Fetch a small, recent slice of an issue's discussion for one Workday investigation. */
function getIssueCommentsForWorkday(url) {
    const match = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/issues\/(\d+)$/.exec(url);
    if (!match) {
        return Promise.reject(new Error('Invalid Workday issue URL'));
    }
    const [, owner, repo, number] = match;
    return getOctokit()
        .graphql(
            `query($owner: String!, $repo: String!, $number: Int!) {
                repository(owner: $owner, name: $repo) {
                    issue(number: $number) {
                        comments(last: 8) { nodes { body url createdAt author { login } } }
                    }
                }
            }`,
            {owner, repo, number: Number(number)},
        )
        .then(data => {
            if (!data.repository || !data.repository.issue) {
                throw new Error('Could not read the issue discussion. No worker started.');
            }
            return _.map(data.repository.issue.comments.nodes || [], comment => ({
                url: comment.url,
                created_at: comment.createdAt,
                author: comment.author ? comment.author.login : null,
                body: (comment.body || '').slice(0, 5000),
            }));
        });
}

function getCheckRuns(owner, repo, headSHA) {
    const key = `${owner}/${repo}/${headSHA}`;
    const cached = checkRunRequests[key];
    if (cached) {
        return cached;
    }

    const promise = getOctokit()
        .paginate('GET /repos/{owner}/{repo}/commits/{ref}/check-runs', {
            owner,
            repo,
            ref: headSHA,
            per_page: 100,
        })
        .then(checkRuns => {
            setTimeout(() => {
                delete checkRunRequests[key];
            }, CHECK_RUN_CACHE_LIFETIME_MS);
            return {data: {check_runs: checkRuns}};
        })
        .catch(error => {
            delete checkRunRequests[key];
            throw error;
        });
    checkRunRequests[key] = promise;
    return promise;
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
 * Replaces the priority label of any issue, not only the one on the current page
 *
 * @param {Object} issue with url and labels
 * @param {String[]} priorities every priority label there is
 * @param {String|null} priority the one to keep, or null for none
 * @returns {Promise}
 */
function setIssuePriority(issue, priorities, priority) {
    const matches = issue.url.match(/github\.com\/([\w-]+)\/([\w.-]+)\/(?:issues|pull)\/(\d+)/);
    if (!matches) {
        return Promise.reject(new Error(`Not an issue URL: ${issue.url}`));
    }
    const params = {owner: matches[1], repo: matches[2], issue_number: Number(matches[3])};
    const current = _.intersection(_.pluck(issue.labels, 'name'), priorities);
    const removals = _.map(_.without(current, priority), name =>
        getOctokit().rest.issues.removeLabel({...params, name}),
    );
    return Promise.all(removals).then(() => {
        if (!priority || _.contains(current, priority)) {
            return;
        }
        return getOctokit().rest.issues.addLabels({...params, labels: [priority]});
    });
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
 * @param {String} workflowId
 * @param {Object} [options]
 * @param {String} [options.owner] defaults to the owner of the current page
 * @param {String} [options.repo] defaults to the repo of the current page
 * @param {Object} [options.inputs] defaults to the inputs for the current pull request
 * @returns {Promise}
 */
function triggerWorkflow(workflowId, options = {}) {
    const params = getRequestParams();
    const owner = options.owner || params.owner;
    const repo = options.repo || params.repo;
    const inputs = options.inputs || {
        PULL_REQUEST_URL: `https://github.com/${owner}/${repo}/pull/${params.issue_number}`,
    };
    return getOctokit().rest.actions.createWorkflowDispatch({
        owner,
        repo,
        workflow_id: workflowId,
        ref: 'main',
        inputs,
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
    setIssuePriority,
    removeLabel,
    getMilestones,
    getCurrentUser,
    getPullsByType,
    getIssuesAndPullRequests,
    getIssueCommentsForWorkday,
    getWorkdayHandoffOwners,
    getOverdueIssues,
    getOverdueEvidence,
    getCurrentIssueDescription,
    getCurrentIssuePullRequests,
    getWorkdayPRInventory,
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
