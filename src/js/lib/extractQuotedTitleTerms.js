/**
 * Extract quoted title phrases before other search syntax is parsed.
 *
 * @param {string} searchText Search input
 * @returns {Object}
 */
export default function extractQuotedTitleTerms(searchText) {
    const includeTerms = [];
    const excludeTerms = [];

    // The closing quote must end the token.
    const remaining = searchText.replace(
        /(^|\s)(-?)"([^"]+)"(?=\s|$)/g,
        (matchStr, prefix, exclude, term) => {
            if (term.trim().length > 0) {
                if (exclude === '-') {
                    excludeTerms.push(term.toLowerCase());
                } else {
                    includeTerms.push(term.toLowerCase());
                }
            }
            return ' ';
        },
    );

    return {remaining, includeTerms, excludeTerms};
}
