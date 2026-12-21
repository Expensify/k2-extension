#!/usr/bin/env node

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {apiRequest, pollOperation, requiredEnv} = require('./publishUtils');

const API_BASE = 'https://addons.mozilla.org/api/v5';

function createJWT(apiKey, apiSecret, now = Date.now()) {
    const issuedAt = Math.floor(now / 1000);
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsignedToken = `${encode({alg: 'HS256', typ: 'JWT'})}.${encode({
        iss: apiKey,
        jti: crypto.randomUUID(),
        iat: issuedAt,
        exp: issuedAt + 300,
    })}`;
    const signature = crypto
        .createHmac('sha256', apiSecret)
        .update(unsignedToken)
        .digest('base64url');
    return `${unsignedToken}.${signature}`;
}

async function publishFirefox(options) {
    const {addonID, apiKey, apiSecret, fetchImpl = fetch, packagePath, pollOptions} = options;
    const authorization = () => `JWT ${createJWT(apiKey, apiSecret)}`;
    const packageData = await fs.readFile(packagePath);
    const form = new FormData();
    form.append(
        'upload',
        new Blob([packageData], {type: 'application/zip'}),
        path.basename(packagePath),
    );
    form.append('channel', 'listed');

    process.stdout.write('Uploading package to Firefox Add-ons...\n');
    const {data: upload} = await apiRequest(
        fetchImpl,
        `${API_BASE}/addons/upload/`,
        {
            method: 'POST',
            headers: {Authorization: authorization()},
            body: form,
        },
        'Firefox upload',
    );
    if (!upload || !upload.uuid) {
        throw new Error(`Firefox upload did not return a UUID: ${JSON.stringify(upload)}`);
    }

    const processedUpload = await pollOperation(
        async () => {
            const {data} = await apiRequest(
                fetchImpl,
                `${API_BASE}/addons/upload/${encodeURIComponent(upload.uuid)}/`,
                {
                    headers: {Authorization: authorization()},
                },
                'Firefox upload status',
            );
            return data && data.processed ? {done: true, value: data} : {done: false};
        },
        {operation: 'Firefox upload', ...pollOptions},
    );
    if (!processedUpload.valid) {
        throw new Error(`Firefox validation failed: ${JSON.stringify(processedUpload.validation)}`);
    }

    process.stdout.write('Creating the listed Firefox extension version...\n');
    const {data: publication} = await apiRequest(
        fetchImpl,
        `${API_BASE}/addons/addon/${encodeURIComponent(addonID)}/versions/`,
        {
            method: 'POST',
            headers: {
                Authorization: authorization(),
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({upload: upload.uuid}),
        },
        'Firefox version creation',
    );

    process.stdout.write('Firefox submission accepted.\n');
    return publication;
}

async function main() {
    const packagePath = process.argv[2];
    if (!packagePath) {
        throw new Error('Usage: node tools/publishFirefox.js <package.zip>');
    }
    await publishFirefox({
        packagePath,
        addonID: requiredEnv('FIREFOX_ADDON_ID'),
        apiKey: requiredEnv('FIREFOX_API_KEY'),
        apiSecret: requiredEnv('FIREFOX_API_SECRET'),
    });
}

if (require.main === module) {
    main().catch(error => {
        process.stderr.write(`${error.message}\n`);
        process.exitCode = 1;
    });
}

module.exports = {createJWT, publishFirefox};
