#!/usr/bin/env node

const fs = require('node:fs/promises');
const {apiRequest, pollOperation, requiredEnv} = require('./publishUtils');

const API_BASE = 'https://api.addons.microsoftedge.microsoft.com/v1';

function operationID(response, operation) {
    const location = response.headers.get('location');
    const id = location && location.replace(/\/$/, '').split('/').pop();
    if (!id) {
        throw new Error(`${operation} response did not include an operation ID`);
    }
    return encodeURIComponent(id);
}

async function waitForOperation(fetchImpl, url, headers, operation, pollOptions) {
    return pollOperation(
        async () => {
            const {data} = await apiRequest(fetchImpl, url, {headers}, `${operation} status`);
            if (data && data.status === 'InProgress') {
                return {done: false};
            }
            if (!data || data.status !== 'Succeeded') {
                throw new Error(`${operation} failed: ${JSON.stringify(data)}`);
            }
            return {done: true, value: data};
        },
        {operation, ...pollOptions},
    );
}

async function publishEdge(options) {
    const {
        apiKey,
        clientID,
        fetchImpl = fetch,
        notes = 'Automated extension update',
        packagePath,
        pollOptions,
        productID,
    } = options;
    const productPath = `${API_BASE}/products/${encodeURIComponent(productID)}/submissions`;
    const headers = {
        Authorization: `ApiKey ${apiKey}`,
        'X-ClientID': clientID,
    };

    process.stdout.write('Uploading package to Edge Add-ons...\n');
    const packageData = await fs.readFile(packagePath);
    const {response: uploadResponse} = await apiRequest(
        fetchImpl,
        `${productPath}/draft/package`,
        {
            method: 'POST',
            headers: {...headers, 'Content-Type': 'application/zip'},
            body: packageData,
        },
        'Edge upload',
    );
    const uploadID = operationID(uploadResponse, 'Edge upload');
    await waitForOperation(
        fetchImpl,
        `${productPath}/draft/package/operations/${uploadID}`,
        headers,
        'Edge upload',
        pollOptions,
    );

    process.stdout.write('Submitting the Edge extension for publication...\n');
    const {response: publishResponse} = await apiRequest(
        fetchImpl,
        productPath,
        {
            method: 'POST',
            headers: {...headers, 'Content-Type': 'text/plain'},
            body: notes,
        },
        'Edge publish',
    );
    const publishID = operationID(publishResponse, 'Edge publish');
    const publication = await waitForOperation(
        fetchImpl,
        `${productPath}/operations/${publishID}`,
        headers,
        'Edge publish',
        pollOptions,
    );

    process.stdout.write('Edge submission accepted.\n');
    return publication;
}

async function main() {
    const packagePath = process.argv[2];
    if (!packagePath) {
        throw new Error('Usage: node tools/publishEdge.js <package.zip>');
    }
    await publishEdge({
        packagePath,
        apiKey: requiredEnv('EDGE_API_KEY'),
        clientID: requiredEnv('EDGE_CLIENT_ID'),
        productID: requiredEnv('EDGE_PRODUCT_ID'),
    });
}

if (require.main === module) {
    main().catch(error => {
        process.stderr.write(`${error.message}\n`);
        process.exitCode = 1;
    });
}

module.exports = {publishEdge};
