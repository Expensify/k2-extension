const {registerHooks} = require('node:module');
const {extname} = require('node:path');

/**
 * Loads a source module, whose imports leave off the .js extension the way webpack allows.
 *
 * @param {String} path Relative to the tests folder
 * @param {Object} [mockModules] Source code to load in place of each import specifier, such as '../lib/browser'
 * @returns {Object} The module's exports
 */
module.exports = function requireSource(path, mockModules = {}) {
    const hooks = registerHooks({
        resolve(specifier, context, nextResolve) {
            if (Object.hasOwn(mockModules, specifier)) {
                return nextResolve(
                    `data:text/javascript,${encodeURIComponent(mockModules[specifier])}`,
                    context,
                );
            }
            if (/^\.\.?\//.test(specifier) && !extname(specifier)) {
                return {...nextResolve(`${specifier}.js`, context), format: 'module'};
            }
            return nextResolve(specifier, context);
        },
    });
    try {
        return require(path);
    } finally {
        hooks.deregister();
    }
};
