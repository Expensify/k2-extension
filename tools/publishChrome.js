#!/usr/bin/env node

const fs = require('node:fs/promises');
const {apiRequest, pollOperation, requiredEnv} = require('./publishUtils');

const API_BASE = 'https://chromewebstore.googleapis.com';
const SUCCESSFUL_PUBLISH_STATES = new Set([
    'PENDING_REVIEW',
    'STAGED',
    'PUBLISHED',
    'PUBLISHED_TO_TESTERS',
]);

async function publishChrome(options) {
    const {
        accessToken,
        extensionID,
        fetchImpl = fetch,
        packagePath,
        publisherID,
        pollOptions,
    } = options;
    const itemName = `publishers/${publisherID}/items/${extensionID}`;
    const authorization = `Bearer ${accessToken}`;
    const packageData = await fs.readFile(packagePath);

    process.stdout.write('Uploading package to the Chrome Web Store...\n');
    const {data: upload} = await apiRequest(
        fetchImpl,
        `${API_BASE}/upload/v2/${itemName}:upload`,
        {
            method: 'POST',
            headers: {
                Authorization: authorization,
                'Content-Type': 'application/zip',
            },
            body: packageData,
        },
        'Chrome upload',
    );

    let uploadState = upload && upload.uploadState;
    if (uploadState === 'IN_PROGRESS') {
        uploadState = await pollOperation(
            async () => {
                const {data: status} = await apiRequest(
                    fetchImpl,
                    `${API_BASE}/v2/${itemName}:fetchStatus`,
                    {
                        headers: {Authorization: authorization},
                    },
                    'Chrome upload status',
                );
                const state = status && status.lastAsyncUploadState;
                return state === 'IN_PROGRESS' ? {done: false} : {done: true, value: state};
            },
            {operation: 'Chrome upload', ...pollOptions},
        );
    }
    if (uploadState !== 'SUCCEEDED') {
        throw new Error(`Chrome upload ended in state: ${uploadState || 'UNKNOWN'}`);
    }

    process.stdout.write('Submitting the Chrome extension for publication...\n');
    const {data: publication} = await apiRequest(
        fetchImpl,
        `${API_BASE}/v2/${itemName}:publish`,
        {
            method: 'POST',
            headers: {
                Authorization: authorization,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({blockOnWarnings: true}),
        },
        'Chrome publish',
    );
    if (!publication || !SUCCESSFUL_PUBLISH_STATES.has(publication.state)) {
        throw new Error(
            `Chrome publish ended in state: ${(publication && publication.state) || 'UNKNOWN'}`,
        );
    }

    process.stdout.write(`Chrome submission accepted with state ${publication.state}.\n`);
    return publication;
}

async function main() {
    const packagePath = process.argv[2];
    if (!packagePath) {
        throw new Error('Usage: node tools/publishChrome.js <package.zip>');
    }
    await publishChrome({
        packagePath,
        accessToken: requiredEnv('CHROME_ACCESS_TOKEN'),
        extensionID: requiredEnv('CHROME_EXTENSION_ID'),
        publisherID: requiredEnv('CHROME_PUBLISHER_ID'),
    });
}

if (require.main === module) {
    main().catch(error => {
        process.stderr.write(`${error.message}\n`);
        process.exitCode = 1;
    });
}

module.exports = {publishChrome};
