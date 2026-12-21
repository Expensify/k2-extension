import _ from 'underscore';

/**
 * Puts items in the order the user saved. An item the saved order does not know yet stays in front,
 * in the order it came in, so new work shows at the top.
 *
 * @param {Object[]} items
 * @param {String[]} savedOrder ids, first to last
 * @returns {Object[]}
 */
export default function applySavedOrder(items, savedOrder) {
    if (!savedOrder || !savedOrder.length) {
        return items;
    }
    const [known, unknown] = _.partition(items, item => _.contains(savedOrder, item.id));
    return [...unknown, ..._.sortBy(known, item => _.indexOf(savedOrder, item.id))];
}
