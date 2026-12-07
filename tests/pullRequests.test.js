const assert = require('node:assert/strict');
const {registerHooks} = require('node:module');
const {extname} = require('node:path');
const {test} = require('node:test');

const api = {};
const cache = new Map();
globalThis.pullRequestFixtures = {
    api,
    onyx: {
        set: async (key, value) => cache.set(key, value),
    },
};

const mockModules = {
    '../api': `
        const {api} = globalThis.pullRequestFixtures;
        export const getPullsByType = (...args) => api.getPullsByType(...args);
        export const getCheckRuns = (...args) => api.getCheckRuns(...args);
        export const getCurrentUser = () => 'viewer';
    `,
    'react-native-onyx': 'export default globalThis.pullRequestFixtures.onyx;',
};

const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (Object.hasOwn(mockModules, specifier)) {
            return nextResolve(
                `data:text/javascript,${encodeURIComponent(mockModules[specifier])}`,
                context,
            );
        }
        if (/^\.\.?\//.test(specifier) && !extname(specifier)) {
            return {...nextResolve(`${specifier}.js`, context), format: 'module'};
        }
        return nextResolve(specifier, context);
    },
});
const {getReviewing} = require('../src/js/lib/actions/PullRequests');
const {PRS} = require('../src/js/ONYXKEYS').default;

hooks.deregister();

test('bounds check polling and never writes late results to a refreshed PR list', async t => {
    t.mock.timers.enable({apis: ['Date', 'setTimeout'], now: Date.now()});
    const logError = t.mock.method(console, 'error', () => {});
    const lateCheck = Promise.withResolvers();
    const success = {
        data: {check_runs: [{name: 'CI', status: 'completed', conclusion: 'success'}]},
    };
    const makePR = (id, headRefOid = id) => ({
        id,
        headRefOid,
        author: {login: 'author'},
        assignees: {nodes: []},
        repository: {name: 'App', owner: {login: 'Expensify'}},
    });

    const fast = makePR('fast');
    const failed = makePR('failed');
    const slow = makePR('slow');
    let reviewedPRs = {fast, failed, slow};
    api.getPullsByType = async type => (type === 'review-requested' ? reviewedPRs : {});
    api.getCheckRuns = async (_owner, _repo, sha) => {
        if (sha === failed.headRefOid) {
            throw new Error('Not Found');
        }
        return sha === slow.headRefOid ? lateCheck.promise : success;
    };

    const firstPoll = getReviewing();
    await new Promise(setImmediate);
    assert.deepEqual(cache.get(PRS.REVIEWING), {
        fast: {...fast, isReviewRequested: true},
        failed: {...failed, isReviewRequested: true},
        slow: {...slow, isReviewRequested: true},
    });
    assert.equal(cache.has(PRS.REVIEWING_CHECKS), false);

    // Another tab can replace the PR snapshot while the check poll runs.
    const updated = {...makePR('fast', 'new-head'), isReviewRequested: true};
    cache.set(PRS.REVIEWING, {fast: updated});
    t.mock.timers.tick(10000);
    await firstPoll;
    assert.deepEqual(cache.get(PRS.REVIEWING), {fast: updated});
    assert.deepEqual(cache.get(PRS.REVIEWING_CHECKS), {
        fast: {headRefOid: fast.headRefOid, conclusion: 'success'},
    });
    assert.equal(logError.mock.callCount(), 1);

    reviewedPRs = {fast: updated};
    t.mock.timers.tick(150000);
    await getReviewing();
    lateCheck.resolve(success);
    await new Promise(setImmediate);
    assert.deepEqual(cache.get(PRS.REVIEWING), {fast: updated});
    assert.deepEqual(cache.get(PRS.REVIEWING_CHECKS), {
        fast: {headRefOid: updated.headRefOid, conclusion: 'success'},
    });
});
