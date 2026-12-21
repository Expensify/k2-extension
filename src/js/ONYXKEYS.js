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

    TODO: {
        // The items of the user's to-do list, in order
        ITEMS: 'todoItems',

        // The number of the last event applied from the local AI chat companion
        COMPANION_EVENT: 'todoCompanionEvent',

        // The priority of each GitHub issue or PR on the list, by lowercase URL
        GITHUB_PRIORITIES: 'todoGitHubPriorities',
    },
};
