KS Browser Extension
=============

GitHub UI integration for KS - Kernel Scheduling Method

# Installing the Chrome Extension

## Easy (auto-updating), only for internal employees

1. Download the extension from [here](https://chrome.google.com/webstore/detail/k2-for-github/hmhoemhekchomabhoccbidjnoenbphno?hl=en-US)
1. Click on 'Add to Chrome'

## From the Source Code (for development or for external contributors)

1. Open Source code and then run `npm i` then `npm run web` or `npm run build`
2. Go to `chrome://extensions`
3. Make sure you have _Developer Mode_ enabled at the top
4. Click _Load Unpacked Extension_
5. Navigate to the `dist` folder and select it

Unpacked Chrome builds use the shared development ID `goponelbopkkdppllniggobmpndhbpba`,
which is separate from the published extension. Reloading with this ID may require
signing in again if you previously used a path-derived ID. Firefox already uses a
fixed add-on ID.

For OAuth sign-in from the unpacked Chrome build, the K2 GitHub App must allow the
callback URL `https://goponelbopkkdppllniggobmpndhbpba.chromiumapp.org/`.

# Installing on Firefox

## The "published" version

1. https://stackoverflow.com/c/expensify/questions/7053/7054#7054

## From the Source Code (for development or for external contributors)

1. Open Source code and then run `npm i` then `npm run web` or `npm run build`
2. Open up this page in firefox: `about:debugging#/runtime/this-firefox`
3. Click **Load temporary add-on**
4. Select the `dist/manifest.json` file in this repo (really any file within the dist should work) [more info](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Your_first_WebExtension#Trying_it_out)
5. Go to https://github.com/Expensify/App#k2
   Note: We don't save all of the dist directory to the repo, so you may need to run `npm run build` within the root of the repo to ensure all files have been generated properly.

## Authentication Options

Sign in from the K2 dashboard with your GitHub account. OAuth credentials are
kept in extension storage and refreshed automatically.

Existing personal access tokens are migrated to extension storage when the K2
dashboard first opens. New sign-ins use OAuth; the dashboard does not offer
personal access token entry.

# Installing this repo

```
git clone git@github.com:Expensify/k2-extension.git
cd k2-extension
npm i
npm run web
```

# Developing

There are three NPM tasks to use with this project. All files are output to the `dist` folder.

1. `npm run web` - Run this when doing development. It will watch files and run all code standardizing tasks whenever the files are saved. It will build all the JS code together in an unminified version for easier debugging.
1. `npm run build` - This will also build all the JS code together but it won't watch files, it will minify the output, and will exit when finished.
1. `npm run package` - This will bundle up the files in the `/dist` directory into a file `dist.zip` which can be used to submit to the Chrome Store. It removes the development key from the packaged manifest without changing the unpacked build.

In order to test your changes, you need to have the extension loaded into Chrome from your local folder.

1. In Chrome, go to chrome://extensions
1. Make sure you have Developer Mode selected at the top
1. Click on **Load Unpacked Extension**
1. Select the `dist` folder in this repo
1. Now the extension should be installed and enabled
1. Go to https://github.com/Expensify/App#k2 and you should see the extension working

### Caution When Using the Publicly Installed Extension

Sometimes it is necessary to install and enable the public version of the extension. You want to take care not to have both the public extension and the local extension enabled at the same time. It will make everything run twice and you'll get a lot of DOM conflicts, plus API calls will run twice so you'll hit rate limits faster.

# Publishing

**Note:** Publishing KSv2 requires ring3 access. If you are not in ring 3 or below, tag your issue with the `ring3` label to assign a deployer.

Publishing starts automatically after the version workflow creates a release tag:

1. `Build release artifacts` checks that the tag matches `package.json` and points to a commit on `main`.
1. The build job installs dependencies once and creates separate Chrome/Edge and Firefox packages with release metadata and SHA-256 checksums.
1. `Publish release artifacts` runs from the trusted workflow and publisher code on `main`, verifies the immutable artifact, tag, commit, and checksums, then submits it to each store.
1. Approve the protected `chrome-web-store`, `edge-add-ons`, and `firefox-add-ons` environments when prompted.
1. If a store submission fails, rerun only its failed job after correcting the environment configuration.

The publish jobs do not install dependencies or execute code from the release artifact. Chrome uses GitHub OIDC and Google Workload Identity Federation to impersonate the service account linked to the Chrome Web Store publisher. Edge and Firefox do not support federated publishing, so their API credentials remain scoped to their protected environments.

Protect the semantic-version tag pattern so only `os-botify[bot]` can create release tags. Both workflows reject tags created by other actors, but the repository ruleset remains the first authorization boundary.

Required environment configuration:

- `chrome-web-store`: `GCP_WORKLOAD_IDENTITY_PROVIDER`, `CHROME_SERVICE_ACCOUNT`, `CHROME_EXTENSION_ID`, and `CHROME_PUBLISHER_ID`.
- `edge-add-ons`: `EDGE_API_KEY`, `EDGE_CLIENT_ID`, and `EDGE_PRODUCT_ID` from the Edge Publish API v1.1 dashboard.
- `firefox-add-ons`: `FIREFOX_ADDON_ID`, `FIREFOX_API_KEY`, and `FIREFOX_API_SECRET` from AMO.

Finally, send an email to all@expensify.com with the update instructions.

# Code Standards

This repo uses several tools to keep the code standardized.

### [Oxfmt](https://oxc.rs/docs/guide/usage/formatter)

Run `npm run format` to format the codebase or `npm run format:check` to check formatting without writing changes.

### [Oxlint](https://oxc.rs/docs/guide/usage/linter)

Run `npm run lint` to lint the codebase or `npm run lintfix` to apply automatic fixes.

### [Editorconfig](http://editorconfig.org/) - Use a plugin for your editor of choice

There is no configuration required as it should read the `.editorconfig` file in the root of the repo
