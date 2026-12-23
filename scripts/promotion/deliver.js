'use strict';
// The CLI binds its own adapters. The offline suite calls the same entry with synthetic I/O.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { confirmUpload } = require('./visibility');
const { verify, vsix, reads } = require('./verify');
const { repo, sha } = require('./policy');
const { publisherResult, failure } = require('./diagnostics');

function marketplace(ctx, io) {
    const { root, pin } = verify('before-market', ctx, io);
    const home = fs.mkdtempSync(path.join(ctx.RUNNER_TEMP, 'empty-'));
    const client = path.join(__dirname, 'tools/marketplace.js');
    const file = path.join(root, vsix(pin));
    assert.equal(sha(fs.readFileSync(file)), pin.sha256);
    console.log('Starting Marketplace', pin.version, pin.sha256);
    // No inherited PAT, endpoint overrides, repository token, node configuration or stored login.
    return confirmUpload(pin, () => {
        const started = performance.now();
        const result = io.spawn(process.execPath, [client, file, pin.version, pin.marketplace, pin.sha256], {
            cwd: home, stdio: ['ignore', 'ignore', 'ignore', 'pipe'], timeout: 180000, maxBuffer: 4096,
            env: { HOME: home, CI: 'true', GITHUB_ACTIONS: 'true', ...io.identity() }
        });
        publisherResult(result, Math.floor(performance.now() - started), io.log);
    }, io.readMarket, io.now, io.wait);
}

// One native POST with no redirect handler, socket reuse or retry loop.
function create(url, bytes, type, token, send = require('node:https').request) {
    return new Promise((resolve, reject) => {
        const request = send(url, { method: 'POST', agent: false, signal: AbortSignal.timeout(60000),
            headers: { Authorization: 'Bearer ' + token, 'User-Agent': 'release-automation',
                'Content-Length': bytes.length, 'Content-Type': type } }, response => {
            if (response.statusCode !== 201) {
                response.resume();
                reject(Object.assign(new Error(), { statusCode: response.statusCode }));
                return;
            }
            const chunks = [];
            response.on('error', reject);
            response.on('data', chunk => chunks.push(chunk));
            response.on('end', () => resolve(Buffer.concat(chunks)));
        });
        request.on('error', reject);
        request.end(bytes);
    }).then(result => JSON.parse(result));
}

async function github(ctx, io) {
    const { root, pin } = verify('after-market', ctx, io);
    const tag = 'v' + pin.version;
    const commit = pin.merge || ctx.GITHUB_SHA;
    const gh = (args, input) => JSON.parse(io.exec('gh', ['api', ...args],
        { input, stdio: 'pipe', timeout: 60000 }));
    const endpoint = '/repos/' + repo;
    const post = (suffix, body) => io.create('https://api.github.com' + endpoint + suffix,
        Buffer.from(JSON.stringify(body)), 'application/json', ctx.GH_TOKEN);
    const notes = fs.readFileSync(path.join(root, 'release-notes.md'));
    assert.equal(sha(notes), pin.notesSha256);
    // Create-only. Never update or delete a ref, existing release or asset.
    const created = await post('/git/refs', { ref: 'refs/tags/' + tag, sha: commit });
    assert.equal(created.object.sha, commit);
    assert.equal(gh([endpoint + '/git/ref/tags/' + tag]).object.sha, commit);
    assert.equal(gh([endpoint + '/git/ref/heads/master']).object.sha, ctx.GITHUB_SHA);
    const release = await post('/releases', { tag_name: tag, target_commitish: commit, name: tag, body: notes.toString() });
    assert.ok(Number.isSafeInteger(release.id) && release.id > 0 && release.tag_name === tag && release.draft === false);
    assert.equal(sha(release.body), pin.notesSha256);
    for (const [file, digest] of [[vsix(pin), pin.sha256], ['release-notes.md', pin.notesSha256]]) {
        const bytes = fs.readFileSync(path.join(root, file));
        assert.equal(sha(bytes), digest);
        const url = 'https://uploads.github.com' + endpoint + '/releases/' + release.id + '/assets?name=' + file;
        const asset = await io.create(url, bytes, 'application/octet-stream', ctx.GH_TOKEN);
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
            await github(ctx, io);
        } else {
            throw new Error('No such operation');
        }
        return 0;
    } catch (error) {
        const labels = ['Marketplace visibility timeout', 'Publisher stopped', 'Marketplace version',
            'Marketplace VSIX digest', 'Marketplace ID', 'production replaced', 'candidate moved',
            'preflight drift', 'unknown Marketplace response', 'invalid Marketplace listing', 'duplicate store receipt'];
        const label = error.message?.split('\n')[0];
        io.error(labels.includes(label) ? label : 'Operation failed ' + failure(error));
        io.error('STOP. Reconcile Marketplace, refs, releases and assets before any manual recovery.');
        return 1;
    }
}

if (require.main === module) {
    // No flag, input or environment setting selects test adapters or skips verification.
    const live = {
        ...reads, create, exec: require('node:child_process').execFileSync,
        spawn: require('node:child_process').spawnSync, error: console.error, log: console.log,
        identity: () => ({
            ACTIONS_ID_TOKEN_REQUEST_URL: process.env.ACTIONS_ID_TOKEN_REQUEST_URL,
            ACTIONS_ID_TOKEN_REQUEST_TOKEN: process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN
        })
    };
    deliver(process.argv[2], process.env, live).then(code => { process.exitCode = code; });
}
module.exports = { deliver, create };
