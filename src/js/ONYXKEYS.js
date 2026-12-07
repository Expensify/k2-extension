/**
 * This is a file containing constants for all the top level keys in our store
 */
export default {
    // Holds all the user preferences
    PREFERENCES: 'preferences',

    PRS: {
        ASSIGNED: 'prsAssigned',
        ASSIGNED_CHECKS: 'prsAssignedChecks',
        REVIEWING: 'prsReviewing',
        REVIEWING_CHECKS: 'prsReviewingChecks',
        CHECKBOXES: 'prsCheckboxes',
    },

    ISSUES: {
        ASSIGNED: 'issueAssigned',
        DAILY_IMPROVEMENTS: 'issueDailyImprovements',
        ENGINEERING: 'issueEngineering',
        FILTER: 'issueFilter',
        CHECKBOXES: 'issueCheckboxes',
        HOTPICKS: 'issueHotPicks',
        COLLECTION_PRIORITIES: 'issuePriorities_',
    },

    MILESTONES: 'milestones',
};
