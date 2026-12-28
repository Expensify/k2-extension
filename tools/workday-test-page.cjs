// Compile the shared controls into the isolated test server's temporary directory.
const path = require('node:path');
const webpack = require('webpack');

webpack(
    {
        mode: 'development',
        devtool: false,
        entry: './src/js/workdayTestPage.js',
        output: {path: path.resolve(process.argv[2]), filename: 'page.js'},
        module: {rules: [{test: /\.js$/, include: path.resolve('src'), use: 'babel-loader'}]},
    },
    (error, stats) => {
        if (!error && !stats.hasErrors()) {
            return;
        }
        console.error(error || stats.toString({all: false, errors: true}));
        process.exitCode = 1;
    },
);
