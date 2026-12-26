const GITHUB_ISSUE_URL = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/issues\/(\d+)(?:[/?#]|$)/i;

function isBugBotIssue(title) {
    return /\[bugbot\]/i.test(title || '');
}

function getBugBotInvestigationURL(issueURL) {
    const match = GITHUB_ISSUE_URL.exec(issueURL);
    if (!match) {
        return null;
    }

    const url = `https://github.com/${match[1]}/${match[2]}/issues/${match[3]}`;
    const prompt = `$investigate-bugbot-issue Investigate ${url}. Determine whether the BugBot report is valid, find its root cause and affected scope, and recommend the next action. Keep the investigation read-only; do not change code or post to GitHub.`;
    return `codex://threads/new?prompt=${encodeURIComponent(prompt)}`;
}

export {getBugBotInvestigationURL, isBugBotIssue};
