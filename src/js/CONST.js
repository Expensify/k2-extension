import _ from 'underscore';

// Expensify employees use staging NewDot day to day, so the 10am is sent from it before production
const NEWDOT_ORIGINS = ['https://staging.new.expensify.com', 'https://new.expensify.com'];

/**
 * This is a file containing constants shared across the extension
 */
export default {
    // Check runs whose results should not affect the overall check conclusion shown for a commit or a PR.
    // "Check independent approval" (from the "Verify peer review" workflow) fails until a peer review
    // happens, which is not a CI failure the author needs to act on.
    IGNORED_CHECK_RUN_NAMES: ['Check independent approval'],

    // A ruleset-required workflow run keeps the repository the workflow came from in its resource path,
    // e.g. /Expensify/App/actions/workflows/required/Expensify/GitHub-Actions/.github/workflows/...
    // That is the part of the run a PR author cannot reproduce from a workflow file on their own branch,
    // so it is what tells a real peer review check apart from a job that merely shares its name.
    PEER_REVIEW_WORKFLOW_PATH:
        'required/Expensify/GitHub-Actions/.github/workflows/verifyPeerReview.yml',

    // GitHub's priority labels, most urgent first, with the letter K2 shows for each
    PRIORITY_LETTERS: {Hourly: 'H', Daily: 'D', Weekly: 'W', Monthly: 'M'},

    NEWDOT_ORIGINS,

    // Site access each to-do feature asks for the first time someone uses it, so a K2 update doesn't need it
    TODO_OPTIONAL_ORIGINS: {
        companion: ['http://127.0.0.1/*'],
        chronos: _.map(NEWDOT_ORIGINS, origin => `${origin}/*`),
    },
};
