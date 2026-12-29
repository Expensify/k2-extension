import _ from 'underscore';
import moment from 'moment';
// eslint-disable-next-line import/extensions -- the node test runner cannot resolve it without the extension
import parseIssueTitle from './issueTitle.js';

/**
 * @param {Object} issue
 * @param {String} name
 * @returns {Boolean}
 */
function hasLabel(issue, name) {
    return _.some(issue.labels, label => label.name.toLowerCase() === name.toLowerCase());
}

/**
 * Everything a dashboard card says about an issue besides its title. The card renders these and
 * the tag filter matches on the same texts, so the two cannot drift apart.
 *
 * @param {Object} issue
 * @returns {{displayTitle: String, owner: String|null, statuses: Array<{text: String, className: String}>, cells: Array<{key: String, tags: String[]}>, tags: String[]}}
 */
function getIssueTags(issue) {
    const {displayTitle, bounties, paymentDates, sentryIds} = parseIssueTitle(issue.title);
    const isHelpWanted = hasLabel(issue, 'Help Wanted');

    const statuses = _.filter(
        [
            hasLabel(issue, 'Overdue') && {text: 'Overdue', className: 'overdue'},
            hasLabel(issue, 'Reviewing') && {text: 'Under review', className: 'reviewing'},
            hasLabel(issue, 'Planning') && {text: 'Planning', className: 'planning'},
            (issue.title || '').toLowerCase().indexOf('[hold') > -1 && {
                text: 'On hold',
                className: 'hold',
            },
            isHelpWanted && {text: 'Help wanted', className: 'help-wanted'},

            // An external issue that no longer asks for help has a contributor working on it
            hasLabel(issue, 'External') &&
                !isHelpWanted && {text: 'Contributor assigned', className: 'contributor-assigned'},
            hasLabel(issue, 'Waiting for customer') && {
                text: 'Waiting for customer',
                className: 'waiting-for-customer',
            },
            hasLabel(issue, 'Take Home Challenge Sent') && {
                text: 'Challenge sent',
                className: 'challenge-sent',
            },
        ],
        Boolean,
    );

    // One entry per column of the table view. The card view shows them in the same order.
    const cells = [
        {key: 'bounty', tags: _.uniq(bounties)},
        {
            key: 'payment',
            tags: _.map(paymentDates, date => `Payment due ${moment(date).format('D MMM')}`),
        },
        {
            key: 'type',
            tags: [
                ..._.map(sentryIds, id => `Sentry ${id}`),
                ..._.filter(
                    [
                        hasLabel(issue, 'External') && 'External',
                        hasLabel(issue, 'Improvement') && 'Improvement',
                        hasLabel(issue, 'Task') && 'Task',
                        hasLabel(issue, 'NewFeature') && 'New feature',
                    ],
                    Boolean,
                ),
            ],
        },
    ];

    let owner = null;
    if (issue.currentUserIsOwner) {
        owner = 'Owner';
    } else if (issue.issueHasOwner) {
        owner = 'Owned by someone else';
    }

    return {
        displayTitle,
        owner,
        statuses,
        cells,
        tags: _.flatten(_.pluck(cells, 'tags')),
    };
}

/**
 * @param {Object} issue
 * @param {String[]} activeTags
 * @returns {Boolean}
 */
function issueHasAllTags(issue, activeTags) {
    if (!activeTags.length) {
        return true;
    }
    const {owner, statuses, tags} = getIssueTags(issue);
    const texts = [owner, ..._.pluck(statuses, 'text'), ...tags];
    return _.every(activeTags, tag => _.contains(texts, tag));
}

/**
 * An issue whose fix is done and that is only waiting to be paid out
 *
 * @param {Object} issue
 * @returns {Boolean}
 */
function isAwaitingPayment(issue) {
    return (
        hasLabel(issue, 'Awaiting Payment') || parseIssueTitle(issue.title).paymentDates.length > 0
    );
}

export {getIssueTags, issueHasAllTags, isAwaitingPayment};
