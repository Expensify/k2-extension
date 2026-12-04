import _ from 'underscore';
import getPullRequestGroups from '../src/js/lib/getPullRequestGroups';

function issue(name, priority) {
    return {
        title: name,
        url: `https://github.com/Expensify/App/issues/${name}`,
        labels: priority ? [{name: 'Bug'}, {name: priority}] : [],
    };
}

function pr(id, updatedAt, linkedIssues) {
    return {id, title: id, updatedAt, linkedIssues};
}

function outline(groups) {
    return _.map(groups, group => [
        group.issue ? group.issue.title : null,
        _.pluck(group.prs, 'id'),
    ]);
}

describe('getPullRequestGroups', () => {
    test('grouped by issue', () => {
        const monthly = issue('monthly', 'Monthly');
        const hourly = issue('hourly', 'Hourly');
        const daily = issue('daily', 'Daily');
        const unlabeled = issue('unlabeled');
        const prs = {
            a: pr('a', '2026-12-01T00:00:00Z', [monthly]),
            b: pr('b', '2026-12-02T00:00:00Z', [unlabeled]),
            c: pr('c', '2026-12-03T00:00:00Z', [daily]),
            d: pr('d', '2026-12-04T00:00:00Z', []),
            e: pr('e', '2026-12-05T00:00:00Z', [hourly, monthly]),
            f: pr('f', '2026-12-06T00:00:00Z', [daily]),
        };

        expect(outline(getPullRequestGroups(prs, true, false))).toEqual([
            ['daily', ['f', 'c']],
            ['hourly', ['e']],
            ['monthly', ['e', 'a']],
            ['unlabeled', ['b']],
            [null, ['d']],
        ]);

        // Groups go from most to least urgent, then by their most recently updated PR, with no linked issue last
        expect(outline(getPullRequestGroups(prs, true, true))).toEqual([
            ['hourly', ['e']],
            ['daily', ['f', 'c']],
            ['monthly', ['e', 'a']],
            ['unlabeled', ['b']],
            [null, ['d']],
        ]);
    });

    test('not grouped by issue', () => {
        const prs = {
            a: pr('a', '2026-12-01T00:00:00Z', [issue('weekly', 'Weekly')]),
            b: pr('b', '2026-12-02T00:00:00Z', []),
            c: pr('c', '2026-12-03T00:00:00Z', [
                issue('monthly', 'Monthly'),
                issue('hourly', 'Hourly'),
            ]),
            d: pr('d', '2026-12-04T00:00:00Z', [issue('weekly too', 'Weekly')]),
        };

        expect(outline(getPullRequestGroups(prs, false, false))).toEqual([
            [null, ['d', 'c', 'b', 'a']],
        ]);

        // A PR takes the most urgent priority of the issues it addresses
        expect(outline(getPullRequestGroups(prs, false, true))).toEqual([
            [null, ['c', 'd', 'a', 'b']],
        ]);
    });
});
