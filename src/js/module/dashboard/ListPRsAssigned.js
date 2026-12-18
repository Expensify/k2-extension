import React from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import {withOnyx} from 'react-native-onyx';
import CONST from '../../CONST';
import ONYXKEYS from '../../ONYXKEYS';
import pullRequestPropTypes from '../../lib/pullRequestPropTypes';
import Title from '../../component/panel-title/Title';
import ListItemPull from '../../component/list-item/ListItemPull';
import * as PullRequests from '../../lib/actions/PullRequests';
import * as Preferences from '../../lib/actions/Preferences';
import openAllUrls from '../../lib/openAllUrls';
import parseIssueTitle from '../../lib/issueTitle';
import getPullRequestGroups from '../../lib/getPullRequestGroups';
import getPullRequestIssueURLs from '../../lib/getPullRequestIssueURLs';

const propTypes = {
    /** The number of milliseconds to refresh the data */
    pollInterval: PropTypes.number.isRequired,

    /** All the PRs assigned to the current user */
    prs: PropTypes.objectOf(pullRequestPropTypes),

    /** Check results keyed by PR ID */
    checks: PropTypes.object,

    /** The preferences of the current user */
    preferences: PropTypes.shape({
        /** Whether the repo tag also shows the number of the PR */
        shouldShowPRNumbers: PropTypes.bool,

        /** Whether PRs are grouped under the issues they address */
        shouldGroupPRsByIssue: PropTypes.bool,

        /** Whether PRs, or their issue groups, are sorted from Hourly to Monthly first */
        shouldSortPRsByPriority: PropTypes.bool,

        /** Whether the Open All buttons are shown */
        showOpenAllButtons: PropTypes.bool,
    }),
};
const defaultProps = {
    prs: null,
    checks: null,
    preferences: {},
};

class ListPRsAssigned extends React.Component {
    constructor(props) {
        super(props);

        this.fetch = this.fetch.bind(this);
    }

    componentDidMount() {
        this.fetch();
    }

    componentWillUnmount() {
        if (!this.interval) {
            return;
        }
        clearInterval(this.interval);
    }

    fetch() {
        PullRequests.getAssigned();

        if (this.props.pollInterval && !this.interval) {
            this.interval = setInterval(this.fetch, this.props.pollInterval);
        }
    }

    render() {
        if (this.props.prs && !_.size(this.props.prs)) {
            return null;
        }

        // Defaults to true so the numbers show until the user turns them off.
        const shouldShowPRNumbers = this.props.preferences.shouldShowPRNumbers !== false;
        const shouldGroupPRsByIssue = !!this.props.preferences.shouldGroupPRsByIssue;
        const shouldSortPRsByPriority = !!this.props.preferences.shouldSortPRsByPriority;
        const shouldShowOpenAllButtons = this.props.preferences.showOpenAllButtons !== false;
        const checks = this.props.checks || {};
        const groups = getPullRequestGroups(
            this.props.prs,
            shouldGroupPRsByIssue,
            shouldSortPRsByPriority,
        );

        return (
            <div className="panel your-pull-requests mb-3">
                <Title
                    text="Your Pull Requests"
                    count={_.size(this.props.prs) || 0}
                    onOpenAll={() => openAllUrls(this.props.prs)}
                    collapseKey="prs-assigned"
                    tableKey="prs-assigned"
                    planEntries={_.map(_.flatten(_.pluck(groups, 'prs'), true), pr => ({
                        url: pr.url,
                        title: pr.title,
                        issueURLs: getPullRequestIssueURLs(pr),
                    }))}
                    checkboxes={[
                        {
                            id: 'shouldShowPRNumbers',
                            label: 'Show PR numbers',
                            isChecked: shouldShowPRNumbers,
                            onChange: () =>
                                Preferences.setShouldShowPRNumbers(!shouldShowPRNumbers),
                        },
                        {
                            id: 'shouldGroupPRsByIssue',
                            label: 'Group by issue',
                            isChecked: shouldGroupPRsByIssue,
                            onChange: () =>
                                Preferences.setShouldGroupPRsByIssue(!shouldGroupPRsByIssue),
                        },
                        {
                            id: 'shouldSortPRsByPriority',
                            label: 'Sort by priority',
                            isChecked: shouldSortPRsByPriority,
                            onChange: () =>
                                Preferences.setShouldSortPRsByPriority(!shouldSortPRsByPriority),
                        },
                    ]}
                />

                {!this.props.prs && (
                    <div className="blankslate capped clean-background">Loading</div>
                )}

                {_.map(groups, group => (
                    <div
                        key={group.issue ? group.issue.url : 'unlinked'}
                        className={shouldGroupPRsByIssue ? 'pr-issue-group' : undefined}
                    >
                        {shouldGroupPRsByIssue && (
                            <h4 className="pr-issue-group-title">
                                <span className="pr-issue-group-label">Issue</span>
                                {group.issue ? (
                                    <span className="pr-issue-group-issue">
                                        {/* Shown the same way as on the issue rows above */}
                                        {_.map(
                                            _.filter(_.pairs(CONST.PRIORITY_LETTERS), ([name]) =>
                                                _.findWhere(group.issue.labels, {name}),
                                            ),
                                            ([name, letter]) => (
                                                <span
                                                    key={name}
                                                    className={`label ${name.toLowerCase()}`}
                                                    title={name}
                                                >
                                                    {letter}
                                                </span>
                                            ),
                                        )}
                                        <a
                                            href={group.issue.url}
                                            title={group.issue.title}
                                            target="_blank"
                                            rel="noreferrer noopener"
                                        >
                                            {parseIssueTitle(group.issue.title).displayTitle}
                                        </a>
                                    </span>
                                ) : (
                                    <span className="pr-issue-group-none">No linked issue</span>
                                )}
                                {group.prs.length > 1 && (
                                    <span className="pr-issue-group-actions">
                                        {`${group.prs.length} PRs`}
                                        {shouldShowOpenAllButtons && (
                                            <button
                                                type="button"
                                                className="btn-link"
                                                onClick={() => openAllUrls(group.prs)}
                                                title={`Open all ${group.prs.length} PRs in new tabs`}
                                            >
                                                Open all
                                            </button>
                                        )}
                                    </span>
                                )}
                            </h4>
                        )}
                        {_.map(group.prs, pr => (
                            <ListItemPull
                                key={pr.id}
                                pr={pr}
                                check={checks[pr.id]}
                                shouldShowNumber={shouldShowPRNumbers}
                            />
                        ))}
                    </div>
                ))}
            </div>
        );
    }
}

ListPRsAssigned.propTypes = propTypes;
ListPRsAssigned.defaultProps = defaultProps;

export default withOnyx({
    prs: {
        key: ONYXKEYS.PRS.ASSIGNED,
    },
    checks: {
        key: ONYXKEYS.PRS.ASSIGNED_CHECKS,
    },
    preferences: {
        key: ONYXKEYS.PREFERENCES,
    },
})(ListPRsAssigned);
