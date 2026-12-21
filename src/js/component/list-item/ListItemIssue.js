import React from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import IssuePropTypes from './IssuePropTypes';
import * as IssueTags from '../../lib/issueTags';
import IssueTag from './IssueTag';
import AddToPlanButton from '../todo/AddToPlanButton';
import * as BugBotInvestigation from '../../lib/bugBotInvestigation';

const propTypes = {
    /** Information about the issue that is being displayed */
    issue: IssuePropTypes.isRequired,

    /** Whether or not the attendees should be shown */
    showAttendees: PropTypes.bool,
};
const defaultProps = {
    showAttendees: false,
};

class ListItemIssue extends React.Component {
    getClassName() {
        let className = 'issue';

        // See if it's under review
        if (this.isUnderReview) {
            className += ' reviewing';
        }

        if (this.isOverdue) {
            className += ' overdue';
        }

        if (this.issueHasOwner && !this.isCurrentUserOwner) {
            className += ' nonowner';
        }

        return (
            className +
            this.isPlanning +
            this.isWaitingOnCustomer +
            this.isHeld +
            this.isChallengeSent +
            this.isHelpWanted +
            this.isContributorAssigned
        );
    }

    parseIssue() {
        this.isExternal = _.some(this.props.issue.labels, {name: 'External'});
        this.isImprovement = _.some(this.props.issue.labels, {name: 'Improvement'});
        this.isTask = _.some(this.props.issue.labels, {name: 'Task'});
        this.isFeature = _.some(this.props.issue.labels, {name: 'NewFeature'});
        this.isHourly = _.findWhere(this.props.issue.labels, {name: 'Hourly'}) ? (
            <span className="label hourly" title="Hourly">
                H
            </span>
        ) : null;
        this.isDaily = _.findWhere(this.props.issue.labels, {name: 'Daily'}) ? (
            <span className="label daily" title="Daily">
                D
            </span>
        ) : null;
        this.isWeekly = _.findWhere(this.props.issue.labels, {name: 'Weekly'}) ? (
            <span className="label weekly" title="Weekly">
                W
            </span>
        ) : null;
        this.isMonthly = _.findWhere(this.props.issue.labels, {name: 'Monthly'}) ? (
            <span className="label monthly" title="Monthly">
                M
            </span>
        ) : null;
        this.isNewhire = _.findWhere(this.props.issue.labels, {name: 'FirstPick'}) ? (
            <span className="label newhire" title="First Pick">
                FP
            </span>
        ) : (
            ''
        );
        this.isWaitingForCustomer = _.findWhere(this.props.issue.labels, {
            name: 'Waiting for customer',
        }) ? (
            <span className="label waiting">Waiting</span>
        ) : (
            ''
        );
        this.isWhatsNext = _.findWhere(this.props.issue.labels, {name: 'WhatsNext'}) ? (
            <span className="label whatsnext" title="WhatsNext">
                WN
            </span>
        ) : null;
        this.isPlanning = _.findWhere(this.props.issue.labels, {name: 'Planning'})
            ? ' planning'
            : '';
        this.isOverdue = _.find(
            this.props.issue.labels,
            label => label.name.toLowerCase() === 'overdue',
        );
        this.isWaitingOnCustomer = _.findWhere(this.props.issue.labels, {
            name: 'Waiting for customer',
        })
            ? ' waiting-for-customer'
            : '';
        this.isHeld = this.props.issue.title.toLowerCase().indexOf('[hold') > -1 ? ' hold' : '';
        this.isChallengeSent = _.findWhere(this.props.issue.labels, {
            name: 'Take Home Challenge Sent',
        })
            ? ' challenge-sent'
            : '';
        this.isHelpWanted = _.some(this.props.issue.labels, {name: 'Help Wanted'})
            ? ' help-wanted'
            : '';
        this.isContributorAssigned =
            this.isExternal && !this.isHelpWanted ? ' contributor-assigned' : '';
        this.isUnderReview = _.find(
            this.props.issue.labels,
            label => label.name.toLowerCase() === 'reviewing',
        );
        this.issueHasOwner = this.props.issue.issueHasOwner;
        this.isCurrentUserOwner = this.props.issue.currentUserIsOwner;
    }

    render() {
        this.parseIssue();
        const {displayTitle, statuses, cells, tags} = IssueTags.getIssueTags(this.props.issue);
        const bugBotChatURL = BugBotInvestigation.isBugBotIssue(this.props.issue.title)
            ? BugBotInvestigation.getBugBotInvestigationURL(this.props.issue.url)
            : null;
        return (
            <div className="panel-item">
                {bugBotChatURL ? (
                    <span className="k2-item-actions">
                        <a
                            className="k2-bugbot-investigate"
                            href={bugBotChatURL}
                            title="Open a new Codex chat with the BugBot investigation prompt. Press Send to start it."
                            onPointerDown={event => event.stopPropagation()}
                        >
                            Investigate with Codex
                        </a>
                        <AddToPlanButton
                            url={this.props.issue.url}
                            title={this.props.issue.title}
                        />
                    </span>
                ) : (
                    <AddToPlanButton url={this.props.issue.url} title={this.props.issue.title} />
                )}
                <a
                    href={this.props.issue.url}
                    className={this.getClassName()}
                    title={this.props.issue.title}
                    target="_blank"
                    rel="noopener noreferrer"
                >
                    {this.isHourly}
                    {this.isDaily}
                    {this.isWeekly}
                    {this.isMonthly}
                    {this.isWhatsNext}
                    {this.isNewhire}
                    {this.isWaitingForCustomer}
                    {displayTitle}
                </a>

                {this.props.showAttendees && (
                    <div className="AvatarStack AvatarStack--right ml-2 flex-1 flex-shrink-0">
                        <div
                            className="AvatarStack-body tooltipped tooltipped-sw tooltipped-multiline tooltipped-align-right-1 mt-1"
                            aria-label={`Assigned to ${_.pluck(this.props.issue.assignees, 'login').join(', ')}`}
                        >
                            {_.map(this.props.issue.assignees.reverse(), assignee => (
                                <a
                                    className="avatar avatar-user"
                                    aria-label={`${assignee.login}'s assigned issues`}
                                    href={`/Expensify/App/issues?q=assignee%3A${assignee.login}+is%3Aopen`}
                                    data-turbo-frame="repo-content-turbo-frame"
                                    key={assignee.login}
                                >
                                    <img
                                        className="from-avatar avatar-user"
                                        src={assignee.avatarUrl}
                                        width="20"
                                        height="20"
                                        alt={`@${assignee.login}`}
                                    />
                                </a>
                            ))}
                        </div>
                    </div>
                )}

                {statuses.length + tags.length > 0 && (
                    <div className="k2-issue-tags">
                        <span className="k2-cell k2-cell-status">
                            {_.map(statuses, status => (
                                <IssueTag
                                    key={status.text}
                                    text={status.text}
                                    className={`k2-status ${status.className}`}
                                />
                            ))}
                        </span>
                        {_.map(cells, cell => (
                            <span className={`k2-cell k2-cell-${cell.key}`} key={cell.key}>
                                {_.map(cell.tags, tag => (
                                    <IssueTag key={tag} text={tag} className="k2-tag" />
                                ))}
                            </span>
                        ))}
                    </div>
                )}
            </div>
        );
    }
}

ListItemIssue.propTypes = propTypes;
ListItemIssue.defaultProps = defaultProps;

export default ListItemIssue;
