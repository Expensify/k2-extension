const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {after, before, test} = require('node:test');
const {publishChrome} = require('../publishChrome');
const {publishEdge} = require('../publishEdge');
const {createJWT, publishFirefox} = require('../publishFirefox');

let packagePath;

before(async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'k2-publish-'));
    packagePath = path.join(directory, 'extension.zip');
    await fs.writeFile(packagePath, 'extension');
});

after(async () => {
    await fs.rm(path.dirname(packagePath), {recursive: true, force: true});
});

function jsonResponse(data, options = {}) {
    return new Response(JSON.stringify(data), {
        status: options.status || 200,
        headers: options.headers,
    });
}

test('Chrome polls asynchronous uploads and accepts pending review', async () => {
    const requests = [];
    const responses = [
        jsonResponse({uploadState: 'IN_PROGRESS'}),
        jsonResponse({lastAsyncUploadState: 'SUCCEEDED'}),
        jsonResponse({state: 'PENDING_REVIEW'}),
    ];
    const fetchImpl = async (url, options = {}) => {
        requests.push({url, options});
        return responses.shift();
    };

    const result = await publishChrome({
        accessToken: 'token',
        extensionID: 'extension',
        fetchImpl,
        packagePath,
        publisherID: 'publisher',
        pollOptions: {sleep: async () => {}},
    });

    assert.equal(result.state, 'PENDING_REVIEW');
    assert.match(requests[0].url, /\/upload\/v2\/publishers\/publisher\/items\/extension:upload$/);
    assert.equal(requests[2].options.body, JSON.stringify({blockOnWarnings: true}));
});

test('Chrome rejects failed uploads', async () => {
    await assert.rejects(
        publishChrome({
            accessToken: 'token',
            extensionID: 'extension',
            fetchImpl: async () => jsonResponse({uploadState: 'FAILED'}),
            packagePath,
            publisherID: 'publisher',
        }),
        /Chrome upload ended in state: FAILED/,
    );
});

test('Edge uploads and publishes with API key authentication', async () => {
    const requests = [];
    const responses = [
        jsonResponse({}, {status: 202, headers: {location: 'upload-operation'}}),
        jsonResponse({status: 'Succeeded'}),
        jsonResponse({}, {status: 202, headers: {location: 'publish-operation'}}),
        jsonResponse({status: 'Succeeded'}),
    ];
    const fetchImpl = async (url, options = {}) => {
        requests.push({url, options});
        return responses.shift();
    };

    await publishEdge({
        apiKey: 'api-key',
        clientID: 'client-id',
        fetchImpl,
        packagePath,
        productID: 'product',
        pollOptions: {sleep: async () => {}},
    });

    assert.equal(requests[0].options.headers.Authorization, 'ApiKey api-key');
    assert.equal(requests[0].options.headers['X-ClientID'], 'client-id');
    assert.match(requests[1].url, /operations\/upload-operation$/);
    assert.match(requests[3].url, /operations\/publish-operation$/);
});

test('Edge rejects failed operations', async () => {
    const responses = [
        jsonResponse({}, {status: 202, headers: {location: 'upload-operation'}}),
        jsonResponse({status: 'Failed', errorCode: 'InvalidPackage'}),
    ];
    await assert.rejects(
        publishEdge({
            apiKey: 'api-key',
            clientID: 'client-id',
            fetchImpl: async () => responses.shift(),
            packagePath,
            productID: 'product',
            pollOptions: {sleep: async () => {}},
        }),
        /InvalidPackage/,
    );
});

test('Firefox uploads to the listed channel before creating a version', async () => {
    const requests = [];
    const responses = [
        jsonResponse({uuid: 'upload-id'}),
        jsonResponse({processed: true, valid: true}),
        jsonResponse({version: '1.2.3'}),
    ];
    const fetchImpl = async (url, options = {}) => {
        requests.push({url, options});
        return responses.shift();
    };

    const result = await publishFirefox({
        addonID: 'addon@example.com',
        apiKey: 'api-key',
        apiSecret: 'api-secret',
        fetchImpl,
        packagePath,
        pollOptions: {sleep: async () => {}},
    });

    assert.equal(requests[0].options.body.get('channel'), 'listed');
    assert.equal(requests[0].options.body.get('upload').name, 'extension.zip');
    assert.equal(requests[2].options.body, JSON.stringify({upload: 'upload-id'}));
    assert.equal(result.version, '1.2.3');
});

test('Firefox JWT is a valid HS256 signature', () => {
    const token = createJWT('api-key', 'api-secret', 1000000);
    const [header, payload, signature] = token.split('.');
    const expected = crypto
        .createHmac('sha256', 'api-secret')
        .update(`${header}.${payload}`)
        .digest('base64url');

    assert.equal(signature, expected);
    assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url')), {alg: 'HS256', typ: 'JWT'});
    assert.equal(JSON.parse(Buffer.from(payload, 'base64url')).iss, 'api-key');
});
