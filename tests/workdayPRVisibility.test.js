const _ = require('underscore');
const assert = require('node:assert/strict');
const {test} = require('node:test');
const requireSource = require('./requireSource');

const client = {};
globalThis.prVisibilityClient = client;
globalThis.window = {location: {search: '?currentUser=reviewer'}};
const {getWorkdayPRInventory} = requireSource('../src/js/lib/api', {
    octokit: 'export class Octokit { constructor() {return globalThis.prVisibilityClient;} }',
    './GitHubOAuth': 'export default {};',
    jquery: 'export default () => null;',
});
const repo = {name: 'App', nameWithOwner: 'Expensify/App'};
function pull(id) {
    const connection = {nodes: [], pageInfo: {}};
    return {
        id,
        url: `https://github.com/Expensify/App/pull/${id}`,
        number: id,
        title: `Change ${id}`,
        state: 'OPEN',
        isDraft: true,
        repository: repo,
        body: '',
        closingIssuesReferences: connection,
        reviewRequests: connection,
        reviewThreads: connection,
        latestReviews: connection,
        comments: connection,
        labels: connection,
    };
}
function denied(data, path) {
    const error = new Error('Resource not accessible by integration');
    error.errors = [{type: 'FORBIDDEN', path, message: error.message}];
    error.data = data;
    return error;
}
test('keeps PRs and links while marking inaccessible checks, reviews and issue connections', async () => {
    client.paginate = async () => [];
    const first = pull(1);
    const second = pull(2);
    const third = pull(3);
    const issueURL = 'https://github.com/Expensify/App/issues/5';
    client.graphql = async query => {
        if (query.includes('search(query:')) {
            return {search: {nodes: [first, second], pageInfo: {}}};
        }
        if (query.includes('closing:closedBy')) {
            throw denied(
                {
                    nodes: [
                        {
                            id: 'i',
                            url: issueURL,
                            closing: null,
                            mentions: {nodes: [{source: third}], pageInfo: {}},
                        },
                    ],
                },
                ['nodes', 0, 'closing'],
            );
        }
        if (query.includes('reviewRequests')) {
            throw denied({nodes: [first, null, third]}, ['nodes', 1, 'reviewRequests']);
        }
        if (query.includes('statusCheckRollup')) {
            throw denied(
                {
                    nodes: [
                        null,
                        {
                            id: 3,
                            commits: {nodes: [{commit: {statusCheckRollup: {state: 'SUCCESS'}}}]},
                        },
                    ],
                },
                ['nodes', 0, 'commits'],
            );
        }
        throw new Error('Unexpected query');
    };
    const report = await getWorkdayPRInventory([{id: 'i', title: 'Assigned issue'}]);
    assert.equal(report.rows.length, 3);
    const rowFor = id => _.find(report.rows, row => row.pr.id === id);
    assert.ok(_.some(rowFor(1).actions, a => a.action === 'CI unavailable to K2'));
    assert.equal(rowFor(2).requested, null);
    assert.equal(rowFor(2).actions[0].action, 'Review details unavailable');
    assert.deepEqual(rowFor(3).related, [issueURL]);
    assert.ok(!_.some(rowFor(3).actions, a => a.action.includes('CI')));
    assert.equal(report.warnings.length, 3);
});
test('distinguishes an inaccessible inventory from an empty one and propagates transport errors', async () => {
    client.graphql = async () => {
        throw denied(null, ['search']);
    };
    await assert.rejects(() => getWorkdayPRInventory([]), /could not read the PR inventory/);
    client.graphql = async () => {
        throw new Error('Network unavailable');
    };
    await assert.rejects(() => getWorkdayPRInventory([]), /Network unavailable/);
});
