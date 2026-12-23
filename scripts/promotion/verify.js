'use strict';
// Shared by rehearsal, preflight and each protected handoff. All remote operations here are reads.
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { checkVersion, notes, validateReports } = require('../release-prepare');
const { original, recoveryPins, checkIncident, checkRecoveryMarket, recoveryNotice } = require('./recovery');
const { failure } = require('./diagnostics');
const { repo, suites, sha, checkPins, checkSource, checkCommit, checkMarket, checkGitHub,
    authorize, checkApproval } = require('./policy');
const options = { maxBuffer: 16 * 1024 * 1024, timeout: 60000, stdio: ['pipe', 'pipe', 'pipe'] };
const git = (...args) => execFileSync('git', args, options).toString().trimEnd();
function api(suffix) {
    try {
        return execFileSync('gh', ['api', 'repos/' + repo + suffix], options);
    } catch (error) {
        const status = error.stderr?.toString().match(/HTTP \d{3}/)?.[0];
        console.error('GitHub read failed', status || failure(error));
        throw error;
    }
}
const get = suffix => JSON.parse(api(suffix));
const vsix = pin => 'comment-translate-' + pin.version + '.vsix';

function checkCandidate(pin, git) {
    const [tree, ...parents] = git('show', '-s', '--format=%T %P', pin.revision).split(' ');
    checkCommit(pin, tree, parents);
    git('merge-base', '--is-ancestor', pin.previousCommit, pin.base);
    git('merge-base', '--is-ancestor', pin.base, pin.driver);
    assert.equal(git('diff', '--name-only', pin.base, pin.revision), 'CHANGELOG.md\npackage-lock.json\npackage.json');
    const read = (commit, file) => git('show', commit + ':' + file);
    const pkg = commit => JSON.parse(read(commit, 'package.json'));
    const lock = commit => JSON.parse(read(commit, 'package-lock.json'));
    assert.equal(pkg(pin.base).version, pin.marketplace);
    assert.equal(checkVersion(pkg(pin.base), pkg(pin.revision), lock(pin.base), lock(pin.revision)), pin.version);
    const log = read(pin.revision, 'CHANGELOG.md');
    const old = read(pin.base, 'CHANGELOG.md');
    const heading = '## [' + pin.marketplace + ']';
    assert.ok(old.includes(heading) && log.endsWith(old.slice(old.indexOf(heading))), 'history changed');
    return log;
}

// Master must be exactly the no-drift two-parent version merge. The first parent
// supplies all release code and the successful preparation run. No pin commit.
function releasePins(ctx, git) {
    const request = JSON.parse(ctx.CT_REQUEST);
    const fields = ['version', 'run', 'artifact', 'operation'];
    assert.deepEqual(Object.keys(request).sort(), fields.sort(), 'unexpected release input');
    for (const field of fields) assert.equal(typeof request[field], 'string', 'invalid release input');
    assert.match(ctx.GITHUB_SHA, /^[a-f0-9]{40}$/);
    for (const field of ['run', 'artifact']) assert.match(request[field], /^[1-9]\d{0,14}$/);
    if (['complete-3.1.1', 'recover-3.1.1'].includes(request.operation)) {
        return recoveryPins(request, ctx.GITHUB_SHA, git);
    }
    assert.ok(request.operation === 'publish' && request.version !== original.version &&
        request.run !== original.run && request.artifact !== original.artifact, 'spent release');
    const [tree, base, revision, ...extra] = git('show', '-s', '--format=%T %P', ctx.GITHUB_SHA).split(' ');
    assert.ok(/^[a-f0-9]{40}$/.test(revision) && !extra.length, 'missing exact candidate merge');
    assert.match(base, /^[a-f0-9]{40}$/);
    const marketplace = JSON.parse(git('show', base + ':package.json')).version;
    assert.match(marketplace, /^\d+\.\d+\.\d+$/);
    const previousTag = 'v' + marketplace;
    const previousCommit = git('rev-parse', 'refs/tags/' + previousTag + '^{commit}');
    return { ...request, revision, tree, base, driver: base, driverRef: 'master', marketplace, previousTag, previousCommit };
}

function unpack(pin, bytes, root, log) {
    assert.equal(sha(bytes), pin.archive, 'archive digest');
    const files = [vsix(pin), 'release-manifest.json', 'release-notes.md', 'CHANGELOG.md', 'acceptance-report.json'];
    for (const [test, os] of suites) {
        const prefix = 'evidence/host-' + test + '-' + os + '/';
        files.push(prefix + 'candidate.json', prefix + 'report.json');
        if (os === 'ubuntu-latest' && ['316', '319'].includes(test)) files.push(prefix + 'preview.png');
    }
    fs.mkdirSync(root, { mode: 0o700 });
    execFileSync('python3', ['-I', path.join(__dirname, 'archive.py'), root, JSON.stringify(pin), JSON.stringify(files)],
        { ...options, input: bytes });
    // On master the immutable API artifact ID and archive digest bind the exact bytes.
    // Recompute inner hashes independently of the manifest before comparing every report.
    const verified = { ...pin,
        sha256: pin.sha256 ?? sha(fs.readFileSync(path.join(root, vsix(pin)))),
        notesSha256: pin.notesSha256 ?? sha(notes(log, pin.version)),
        entrySha256: pin.entrySha256 ?? sha(fs.readFileSync(path.join(root, 'packaged-extension.js')))
    };
    checkPins(verified);
    verifyFiles(verified, root, log);
    return verified;
}

function verifyFiles(pin, root, log) {
    const read = name => fs.readFileSync(path.join(root, name));
    const json = name => JSON.parse(read(name));
    const { version, revision, tree, base, driver, sha256, previousTag, entrySha256, notesSha256, run } = pin;
    const manifest = { version, revision, tree, base, driver, sha256, previousTag, entrySha256, notesSha256, run, attempt: '1' };
    assert.deepEqual(json('release-manifest.json'), manifest, 'manifest');
    assert.equal(sha(read(vsix(pin))), sha256, 'VSIX digest');
    assert.equal(sha(read('release-notes.md')), notesSha256, 'notes digest');
    assert.equal(read('CHANGELOG.md').toString(), log + '\n', 'candidate changelog');
    const section = notes(log, version);
    assert.equal(read('release-notes.md').toString(), section, 'candidate notes');
    assert.equal(notes(read('packaged-changelog.md').toString(), version), section, 'packaged notes');
    const pkg = json('packaged-package.json');
    assert.equal(pkg.publisher + '.' + pkg.name, 'intellsmi.comment-translate', 'packaged identity');
    assert.equal(pkg.version, version, 'packaged version');
    assert.equal(sha(read('packaged-extension.js')), entrySha256, 'entry digest');
    const checks = validateReports(path.join(root, 'evidence'), manifest);
    assert.equal(checks.length, 8);
    assert.deepEqual(json('acceptance-report.json'), { manifest, checks, publication: 'not requested' }, 'acceptance');
}

function readSource(pin, get, phase) {
    const runPath = '/actions/runs/' + pin.run;
    const data = { project: get(''), definition: get('/actions/workflows/pr.yml'), run: get(runPath),
        jobs: get(runPath + '/attempts/1/jobs'), artifact: get('/actions/artifacts/' + pin.artifact) };
    if (!Object.hasOwn(pin, 'archive')) {
        assert.match(data.artifact.digest, /^sha256:[a-f0-9]{64}$/, 'missing archive digest');
        pin.archive = data.artifact.digest.slice(7);
    }
    checkSource(pin, data, phase);
    console.log('Verified', repo, 'pr.yml', data.definition.id, 'driver', pin.driver, 'run', pin.run,
        'attempt 1, artifact', pin.artifact, pin.archive, 'jobs', data.jobs.total_count);
    return data;
}

function parseListing(html) {
    const scripts = [...html.matchAll(/<script class="jiContent"[^>]*>(.*?)<\/script>/gs)];
    assert.equal(scripts.length, 1, 'unknown Marketplace response');
    return JSON.parse(scripts[0][1]);
}

function readMarket(timeout = 10000) {
    const read = url => execFileSync('curl', ['-qfsS', '--max-time', String(timeout / 1000),
        '--proto', '=https', url], { ...options, timeout }).toString();
    const html = read('https://marketplace.visualstudio.com/items?itemName=intellsmi.comment-translate');
    return parseListing(html);
}

// Keep transfer metadata separate from untrusted bytes. Never print either stream.
function readTarget(expectMissing, run = spawnSync) {
    const url = 'https://marketplace.visualstudio.com/_apis/public/gallery/publishers/intellsmi/vsextensions/comment-translate/3.1.1/vspackage';
    const limit = expectMissing ? 8192 : options.maxBuffer;
    try {
        const args = ['-qs', '--compressed', '--proto', '=https', '--max-redirs', '0',
            '--max-time', '45', '--max-filesize', String(limit), '--write-out',
            '%{stderr}%{http_code} %{num_redirects} %{url_effective}\n%{header_json}', url];
        const result = run('curl', args, { ...options, env: { PATH: process.env.PATH }, maxBuffer: limit + 16384 });
        const { stdout, stderr } = result;
        assert.ok(!result.error && result.status === 0 && result.signal === null);
        assert.ok(stdout.length > 0 && stdout.length <= limit && stderr.length <= 16384);
        const decode = bytes => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
        const metadata = decode(stderr);
        const expected = (expectMissing ? '404' : '200') + ' 0 ' + url + '\n';
        assert.ok(metadata.startsWith(expected));
        const headers = JSON.parse(metadata.slice(expected.length));
        assert.ok(headers && typeof headers === 'object' && !Array.isArray(headers) &&
            !Object.hasOwn(headers, 'location') && !Object.hasOwn(headers, 'content-range'));
        if (!expectMissing) return { status: 200, digest: sha(stdout) };

        const types = headers['content-type'];
        assert.ok(Array.isArray(types) && types.length === 1 && typeof types[0] === 'string' &&
            /^application\/json;\s*charset=utf-8$/i.test(types[0]));
        const text = decode(stdout);
        const body = JSON.parse(text);
        const key = 'ExtensionAssetNotFoundException';
        const api = 'Microsoft.VisualStudio.Services.Gallery.WebApi';
        // Require the observed compact representation too. JSON.parse alone accepts duplicate keys.
        assert.ok(JSON.stringify(body) === text);
        assert.deepEqual(Object.keys(body).sort(), ['$id', 'errorCode', 'eventId', 'innerException', 'message', 'typeKey', 'typeName']);
        assert.ok(body.typeKey === key && body.typeName === api + '.' + key + ', ' + api &&
            body.errorCode === 0 && body.innerException === null && Number.isSafeInteger(body.eventId) &&
            typeof body.$id === 'string' && body.$id && typeof body.message === 'string' && body.message.trim());
        return { status: 404, assetMissing: true };
    } catch {
        // Parser and subprocess exceptions may contain the response, URL or request metadata.
        assert.fail('invalid public package response');
    }
}

function checkRemote(pin, ctx, phase, { get, git }) {
    const head = name => get('/git/ref/heads/' + name).object.sha;
    assert.equal(head('codex/release-' + pin.version), pin.revision, 'candidate moved');
    if (pin.driverRef !== 'master') assert.equal(head(pin.driverRef), pin.driver, 'driver moved');
    const tags = git('ls-remote', '--tags', 'https://github.com/' + repo + '.git').split('\n');
    checkGitHub(pin, tags, get('/releases?per_page=100'), get('/releases/latest'));
    const master = get('/branches/master');
    if (phase === 'rehearse') {
        if (ctx.GITHUB_ACTIONS) {
            assert.equal(ctx.GITHUB_WORKFLOW_SHA, ctx.GITHUB_SHA);
            assert.equal(head(ctx.GITHUB_REF_NAME), ctx.GITHUB_SHA, 'rehearsal branch moved');
        }
        if (master.commit.sha === pin.base) console.log('BLOCKED: candidate has not been merged');
        else assert.fail('rehearsal baseline moved');
        if (pin.driver !== pin.base) console.log('BLOCKED: fresh integrated master acceptance required');
        if (!master.protected) console.log('BLOCKED: master unprotected');
        const list = get('/environments');
        if (!list.environments.some(e => e.name === 'production')) console.log('BLOCKED: production not configured');
        console.log('Rehearsal has no owner authorization, deployment or publishing permissions');
        return;
    }
    const env = get('/environments/production');
    authorize(ctx, master, env, get('/environments/production/deployment-branch-policies'),
        get('/actions/workflows/publish.yml/runs?head_sha=' + ctx.GITHUB_SHA));
    if (pin.merge) checkIncident(ctx, get, env.id);
    if (phase !== 'preflight') {
        assert.equal(String(env.id), ctx.PRODUCTION_ID, 'production replaced');
        const approvals = get('/actions/runs/' + ctx.GITHUB_RUN_ID + '/approvals');
        if (pin.merge) assert.equal(approvals.length, 1, 'recovery approval count');
        checkApproval(approvals, env.id);
    }
    return env.id;
}

const reads = Object.freeze({ git, get, api, readMarket, readTarget });
function verify(phase, ctx = process.env, io = reads) {
    assert.ok(['rehearse', 'preflight', 'before-market', 'reconcile', 'after-market'].includes(phase));
    const { git, get, api, readMarket } = io;
    const source = phase === 'rehearse' ? { ...require('./accepted.json') } : releasePins(ctx, git);
    if (phase === 'rehearse') checkPins(source);
    if (phase === 'reconcile') assert.equal(source.operation, 'complete-3.1.1', 'GitHub recovery only');
    if (phase === 'before-market') assert.notEqual(source.operation, 'complete-3.1.1', 'no upload during completion');
    assert.match(source.version, /^\d{1,8}\.\d{1,8}\.\d{1,8}$/);
    assert.equal(git('rev-parse', 'HEAD'), ctx.GITHUB_SHA, 'checkout drift');
    console.log('checkout', ctx.GITHUB_SHA, 'workflow', ctx.GITHUB_WORKFLOW_SHA, 'phase', phase);
    const data = readSource(source, get, phase);
    const log = checkCandidate(source, git);
    const root = path.join(ctx.RUNNER_TEMP, 'reviewed-' + phase);
    const pin = unpack(source, api('/actions/artifacts/' + source.artifact + '/zip'), root, log);
    const fingerprint = sha(JSON.stringify(Object.keys(pin).sort().map(key => [key, pin[key]])));
    if (phase !== 'preflight' && phase !== 'rehearse') {
        assert.equal(fingerprint, ctx.FINGERPRINT, 'preflight drift');
    }
    console.log('PASS 8 reports, candidate', pin.revision, 'tree', pin.tree, 'base', pin.base,
        'VSIX', pin.sha256, 'notes', pin.notesSha256);
    const market = readMarket();
    // No public 404, old version or dispatch assertion proves non-receipt.
    if (pin.merge) checkRecoveryMarket(pin, phase, market, io.readTarget);
    else checkMarket(pin, market, phase);
    console.log('Confirmed Marketplace', market.MoreInfo.VersionValue);
    const production = checkRemote(pin, ctx, phase, io);
    return { data, root, log, pin, production, fingerprint };
}

if (require.main === module) {
    try {
        const phase = process.argv[2];
        const result = verify(phase);
        if (phase === 'preflight' && result.pin.merge) {
            const notice = recoveryNotice(result.pin);
            console.log(notice);
            fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, notice);
        }
        if (phase === 'rehearse') require('./negative')(result, { unpack, verifyFiles, vsix });
        if (phase === 'preflight') fs.appendFileSync(process.env.GITHUB_OUTPUT, 'production=' + result.production + '\nfingerprint=' + result.fingerprint + '\n');
    } catch (error) {
        // Do not log API bodies, signed redirects, dispatch strings or report contents.
        console.error('Verification failed', failure(error));
        process.exitCode = 1;
    }
}
module.exports = { verify, verifyFiles, unpack, checkCandidate, vsix, reads, parseListing };
