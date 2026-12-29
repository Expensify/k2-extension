#!/usr/bin/env node

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const ARTIFACTS = {
    chromeEdge: 'chrome-edge.zip',
    firefox: 'firefox.zip',
};
const SEMANTIC_VERSION = /^\d+\.\d+\.\d+$/;
const COMMIT_SHA = /^[0-9a-f]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;

async function sha256(filePath) {
    const contents = await fs.readFile(filePath);
    return crypto.createHash('sha256').update(contents).digest('hex');
}

function validateIdentity(tag, commit, version) {
    if (!SEMANTIC_VERSION.test(tag) || version !== tag) {
        throw new Error(`Release tag ${tag} does not match version ${version}`);
    }
    if (!COMMIT_SHA.test(commit)) {
        throw new Error(`Invalid release commit: ${commit}`);
    }
}

async function createReleaseArtifact(directory, tag, commit, version) {
    validateIdentity(tag, commit, version);
    const [chromeEdgeHash, firefoxHash] = await Promise.all([
        sha256(path.join(directory, ARTIFACTS.chromeEdge)),
        sha256(path.join(directory, ARTIFACTS.firefox)),
    ]);
    const artifacts = {
        chromeEdge: {file: ARTIFACTS.chromeEdge, sha256: chromeEdgeHash},
        firefox: {file: ARTIFACTS.firefox, sha256: firefoxHash},
    };
    const metadata = {
        schemaVersion: 1,
        tag,
        commit,
        version,
        artifacts,
    };
    await fs.writeFile(
        path.join(directory, 'release.json'),
        `${JSON.stringify(metadata, null, 2)}\n`,
    );
    return metadata;
}

async function verifyReleaseArtifact(directory, expectedCommit) {
    const metadata = JSON.parse(await fs.readFile(path.join(directory, 'release.json'), 'utf8'));
    if (metadata.schemaVersion !== 1) {
        throw new Error(`Unsupported release artifact schema: ${metadata.schemaVersion}`);
    }
    validateIdentity(metadata.tag, metadata.commit, metadata.version);
    if (metadata.commit !== expectedCommit) {
        throw new Error(
            `Artifact commit ${metadata.commit} does not match workflow commit ${expectedCommit}`,
        );
    }

    async function verifyFile(name, file) {
        const artifact = metadata.artifacts && metadata.artifacts[name];
        if (!artifact || artifact.file !== file || !SHA256.test(artifact.sha256)) {
            throw new Error(`Invalid metadata for ${file}`);
        }
        const actualHash = await sha256(path.join(directory, file));
        if (actualHash !== artifact.sha256) {
            throw new Error(`Checksum mismatch for ${file}`);
        }
    }
    await Promise.all([
        verifyFile('chromeEdge', ARTIFACTS.chromeEdge),
        verifyFile('firefox', ARTIFACTS.firefox),
    ]);
    return metadata;
}

async function main() {
    const [command, directory, first, second, third] = process.argv.slice(2);
    if (command === 'create' && directory && first && second && third) {
        await createReleaseArtifact(directory, first, second, third);
        return;
    }
    if (command === 'verify' && directory && first) {
        const metadata = await verifyReleaseArtifact(directory, first);
        process.stdout.write(`Verified release ${metadata.tag} from ${metadata.commit}.\n`);
        return;
    }
    throw new Error(
        'Usage: node tools/releaseArtifact.js <create directory tag commit version|verify directory commit>',
    );
}

if (require.main === module) {
    main().catch(error => {
        process.stderr.write(`${error.message}\n`);
        process.exitCode = 1;
    });
}

module.exports = {createReleaseArtifact, verifyReleaseArtifact};
