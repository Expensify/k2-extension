const BOUNTY_REGEX = /\[\s*(\$\s*[\d,.]+)\s*\]/g;
const SENTRY_REGEX = /\[\s*sentry:\s*([^\]]+?)\s*\]/gi;
const PAYMENT_DATE_REGEX = /\[\s*due for payment\s+(\d{4}-\d{2}-\d{2})\s*\]/gi;

/**
 * Split the bounty, payment date and Sentry prefixes out of an issue title so they can be shown as tags.
 * Every other bracketed prefix (e.g. [HOLD]) stays in the title.
 *
 * @param {String} title
 * @returns {{displayTitle: String, bounties: String[], paymentDates: String[], sentryIds: String[]}}
 */
function parseIssueTitle(title) {
    const bounties = [];
    const paymentDates = [];
    const sentryIds = [];

    const stripped = (title || '')
        .replace(PAYMENT_DATE_REGEX, (match, date) => {
            paymentDates.push(date);
            return ' ';
        })
        .replace(SENTRY_REGEX, (match, id) => {
            sentryIds.push(id);
            return ' ';
        })
        .replace(BOUNTY_REGEX, (match, amount) => {
            bounties.push(amount.replace(/\s+/g, ''));
            return ' ';
        })
        .replace(/\s+/g, ' ')
        .trim();

    return {
        // A title made only of tags would otherwise render as an empty link
        displayTitle: stripped || title || '',
        bounties,
        paymentDates,
        sentryIds,
    };
}

function issueNumberLabel(url) {
    const match = /^https:\/\/github\.com\/[^/?#]+\/[^/?#]+\/issues\/(\d+)\/?(?:[?#].*)?$/i.exec(
        url || '',
    );
    return match ? `[#${match[1]}]` : '';
}

function numberedIssueTitle(title, url) {
    const label = issueNumberLabel(url);
    return label && !title.startsWith(label) ? `${label} ${title}` : title;
}

function historySearchTerm(value) {
    const term = value.trim();
    const match = /^\[#(\d+)\]$|^#(\d+)$/.exec(term);
    return match ? match[1] || match[2] : term;
}

export {historySearchTerm, issueNumberLabel, numberedIssueTitle};
export default parseIssueTitle;
