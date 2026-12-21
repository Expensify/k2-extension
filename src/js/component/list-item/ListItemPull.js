import React from 'react';
import moment from 'moment';
import PropTypes from 'prop-types';
import pullRequestPropTypes from '../../lib/pullRequestPropTypes';
import WorkflowDispatchMenu from './WorkflowDispatchMenu';
import AddToPlanButton from '../todo/AddToPlanButton';
import getPullRequestIssueURLs from '../../lib/getPullRequestIssueURLs';

const propTypes = {
    /** Data about the pull request being displayed. The `data` and `pr` props are the same and can come from multiple
     * sources. The new refactored code users `pr` because it's more semantically correct, but old data uses `data`.
     * Once all the refactoring is done to move all this data to Onyx, then `data` can be removed. */
    data: pullRequestPropTypes,

    /** Data about the pull request being displayed */
    pr: pullRequestPropTypes,

    /** The separately cached check result for this PR */
    check: PropTypes.shape({
        headRefOid: PropTypes.string.isRequired,
        conclusion: PropTypes.string.isRequired,
    }),

    /** Whether the repo tag also shows the number of the PR */
    shouldShowNumber: PropTypes.bool,

    /** Whether the PR is laid out as one row of a list rather than as a card */
    isRow: PropTypes.bool,
};
const defaultProps = {
    data: null,
    pr: null,
    check: null,
    shouldShowNumber: false,
    isRow: false,
};

function ListItemPull(props) {
    const pr = props.pr || props.data;
    const {check} = props;
    const checkConclusion =
        check && check.headRefOid === pr.headRefOid ? check.conclusion : pr.checkConclusion;
    const numberTag = props.shouldShowNumber && pr.number ? ` #${pr.number}` : '';
    const repoPrefix = pr.repository ? `[${pr.repository.name}${numberTag}]` : '';
    const isAppPR = pr.url.indexOf('https://github.com/Expensify/App/pull/') === 0;

    if (!pr.id) {
        return null;
    }
    const staleAfterDays = 7;
    const isOverdue = moment(pr.updatedAt).isBefore(
        moment().subtract(staleAfterDays, 'days'),
        'day',
    );
    const isHeld = pr.title.indexOf('[HOLD') > -1 || pr.title.indexOf('[WIP') > -1;

    function getClassName() {
        let className = 'issue';

        if (isOverdue) {
            className += ' overdue';
        }

        if (isHeld) {
            className += ' hold';
        }

        return className;
    }

    let mergeability = 'Done reviewing';

    switch (pr.mergeable) {
        case 'MERGEABLE':
            mergeability = 'Approved';
            break;
        case 'CONFLICTING':
            mergeability = 'Merge Conflicts';
            break;
        case 'UNKNOWN':
            mergeability = 'Mergeability Unknown';
            break;
        default:
            break;
    }

    switch (pr.reviewDecision) {
        case 'CHANGES_REQUESTED':
            mergeability = 'Changes Requested';
            break;
        case 'REVIEW_REQUIRED':
            mergeability = 'Needs Review';
            break;
        default:
            break;
    }

    if (pr.isDraft) {
        mergeability = 'Draft';
    }

    let checksText = `Checks: ${checkConclusion}`;
    if (checkConclusion === 'success') {
        checksText = 'Checks passing';
    } else if (checkConclusion === 'failure') {
        checksText = 'Checks failing';
    }

    const commentsText = `${pr.comments.totalCount} ${pr.comments.totalCount === 1 ? 'comment' : 'comments'}`;
    const reviewsText = `${pr.reviews.totalCount} ${pr.reviews.totalCount === 1 ? 'review' : 'reviews'}`;
    const updatedTitle = `Updated ${moment(pr.updatedAt).format('LLL')}`;

    return (
        <div
            className={`panel-item k2-pr${props.isRow ? ' k2-pr-row' : ''}${pr.isReviewRequested === false ? ' reviewed' : ''}`}
        >
            <span className="k2-item-actions">
                {isAppPR && <WorkflowDispatchMenu prUrl={pr.url} />}
                <AddToPlanButton
                    url={pr.url}
                    title={pr.title}
                    issueURLs={getPullRequestIssueURLs(pr)}
                />
            </span>
            <a href={pr.url} className={getClassName()} target="_blank" rel="noreferrer noopener">
                <span className="octicon octicon-alert" />
                {`${repoPrefix} ${pr.title}`}{' '}
            </a>

            {mergeability === 'Draft' && <span className="Counter">draft</span>}

            <div className="panel-item-meta">
                {isOverdue && (
                    <span className="k2-status overdue">{`No update in ${staleAfterDays} days`}</span>
                )}

                {isHeld && <span className="k2-status hold">On hold</span>}

                {checkConclusion && (
                    <span className={`k2-status github-actions-status ${checkConclusion}`}>
                        {checksText}
                    </span>
                )}

                {mergeability && (
                    <span
                        className={`k2-status mergeable-state ${pr.reviewDecision} ${pr.mergeable} ${(mergeability === 'Draft' && 'DRAFT') || ''}`}
                    >
                        {mergeability}
                    </span>
                )}

                {props.isRow ? (
                    <span className="k2-pr-info" title={updatedTitle}>
                        {`${commentsText}, ${reviewsText}, ${moment(pr.updatedAt).fromNow()}`}
                    </span>
                ) : (
                    <>
                        <span className="comments">{commentsText}</span>

                        <span className="comments">{reviewsText}</span>

                        <span className="age" title={updatedTitle}>
                            {moment(pr.updatedAt).fromNow()}
                        </span>
                    </>
                )}
            </div>
        </div>
    );
}

ListItemPull.propTypes = propTypes;
ListItemPull.defaultProps = defaultProps;
ListItemPull.displayName = 'ListItemPull';

export default ListItemPull;
