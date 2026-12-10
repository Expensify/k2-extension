const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {afterEach, beforeEach, test} = require('node:test');
const {createReleaseArtifact, verifyReleaseArtifact} = require('../releaseArtifact');

const COMMIT = '0123456789abcdef0123456789abcdef01234567';
let directory;

beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'k2-release-'));
    await fs.writeFile(path.join(directory, 'chrome-edge.zip'), 'chrome');
    await fs.writeFile(path.join(directory, 'firefox.zip'), 'firefox');
});

afterEach(async () => {
    await fs.rm(directory, {recursive: true, force: true});
});

test('creates and verifies release metadata', async () => {
    await createReleaseArtifact(directory, '1.2.3', COMMIT, '1.2.3');
    const metadata = await verifyReleaseArtifact(directory, COMMIT);

    assert.equal(metadata.tag, '1.2.3');
    assert.match(metadata.artifacts.chromeEdge.sha256, /^[0-9a-f]{64}$/);
});

test('rejects artifacts changed after metadata creation', async () => {
    await createReleaseArtifact(directory, '1.2.3', COMMIT, '1.2.3');
    await fs.writeFile(path.join(directory, 'firefox.zip'), 'tampered');

    await assert.rejects(
        verifyReleaseArtifact(directory, COMMIT),
        /Checksum mismatch for firefox.zip/,
    );
});

test('rejects mismatched tags and package versions', async () => {
    await assert.rejects(
        createReleaseArtifact(directory, '1.2.3', COMMIT, '1.2.4'),
        /does not match version/,
    );
});
