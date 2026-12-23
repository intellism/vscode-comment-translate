'use strict';
// The CLI binds its own adapters. The offline suite calls the same entry with synthetic I/O.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { confirmUpload } = require('./visibility');
const { verify, vsix, reads } = require('./verify');
const { repo, sha } = require('./policy');

function marketplace(ctx, io) {
    const { root, pin } = verify('before-market', ctx, io);
    const home = fs.mkdtempSync(path.join(ctx.RUNNER_TEMP, 'empty-'));
    const cli = path.join(__dirname, 'tools/node_modules/.bin/vsce');
    const file = path.join(root, vsix(pin));
    assert.equal(sha(fs.readFileSync(file)), pin.sha256);
    console.log('Starting Marketplace', pin.version, pin.sha256);
    // No inherited PAT, endpoint overrides, repository token, node configuration or stored login.
    return confirmUpload(pin, () => io.exec(process.execPath, [cli, 'publish', '--oidc', '--packagePath', file], {
        cwd: home, stdio: 'ignore', timeout: 180000,
        env: { HOME: home, CI: 'true', GITHUB_ACTIONS: 'true', ...io.identity() }
    }), io.readMarket, io.now, io.wait);
}

function github(ctx, io) {
    const { root, pin } = verify('after-market', ctx, io);
    const tag = 'v' + pin.version;
    const commit = ctx.GITHUB_SHA;
    const gh = (args, input) => JSON.parse(io.exec('gh', ['api', ...args],
        { input, stdio: 'pipe', timeout: 60000 }));
    const endpoint = '/repos/' + repo;
    const post = (suffix, body) => gh([endpoint + suffix, '--method', 'POST', '--input', '-'], JSON.stringify(body));
    const notes = fs.readFileSync(path.join(root, 'release-notes.md'));
    assert.equal(sha(notes), pin.notesSha256);
    // Create-only. Never update or delete a ref, existing release or asset.
    const created = post('/git/refs', { ref: 'refs/tags/' + tag, sha: commit });
    assert.equal(created.object.sha, commit);
    assert.equal(gh([endpoint + '/git/ref/tags/' + tag]).object.sha, commit);
    assert.equal(gh([endpoint + '/git/ref/heads/master']).object.sha, commit);
    const release = post('/releases', { tag_name: tag, target_commitish: commit, name: tag, body: notes.toString() });
    assert.ok(Number.isSafeInteger(release.id) && release.id > 0 && release.tag_name === tag && release.draft === false);
    assert.equal(sha(release.body), pin.notesSha256);
    for (const [file, digest] of [[vsix(pin), pin.sha256], ['release-notes.md', pin.notesSha256]]) {
        const bytes = fs.readFileSync(path.join(root, file));
        assert.equal(sha(bytes), digest);
        const url = 'https://uploads.github.com' + endpoint + '/releases/' + release.id + '/assets?name=' + file;
        const asset = gh([url, '--method', 'POST', '-H', 'Content-Type: application/octet-stream', '--input', '-'], bytes);
        assert.ok(asset.name === file && asset.digest === 'sha256:' + digest && asset.state === 'uploaded');
    }
    assert.equal(gh([endpoint + '/git/ref/tags/' + tag]).object.sha, commit);
    assert.equal(gh([endpoint + '/releases/tags/' + tag]).id, release.id);
    console.log('Verified GitHub Release', release.id, tag, commit);
}

async function deliver(job, ctx, io) {
    try {
        if (job === 'marketplace') {
            await marketplace(ctx, io);
        } else if (job === 'github') {
            github(ctx, io);
        } else {
            throw new Error('No such operation');
        }
        return 0;
    } catch (error) {
        if (error.message === 'Marketplace visibility timeout') io.error(error.message);
        else if (error.name === 'AssertionError') io.error(error.message.split('\n')[0]);
        else io.error('Operation failed', error.code || 'unknown state');
        io.error('STOP. Reconcile Marketplace, refs, releases and assets before any manual recovery.');
        return 1;
    }
}

if (require.main === module) {
    // No flag, input or environment setting selects test adapters or skips verification.
    const live = {
        ...reads, exec: require('node:child_process').execFileSync, error: console.error,
        identity: () => ({
            ACTIONS_ID_TOKEN_REQUEST_URL: process.env.ACTIONS_ID_TOKEN_REQUEST_URL,
            ACTIONS_ID_TOKEN_REQUEST_TOKEN: process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN
        })
    };
    deliver(process.argv[2], process.env, live).then(code => { process.exitCode = code; });
}
module.exports = { deliver };
