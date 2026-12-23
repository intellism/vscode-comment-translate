'use strict';
// Run with node --test. Substitute the Git, HTTP and archive inputs, never a release decision.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { verify, parseListing, reads: { readTarget } } = require('./verify');
const { deliver, create } = require('./deliver');
const { repo, sha, authorize, checkSource, checkApproval, checkMarket, checkGitHub } = require('./policy');

const version = '4.2.1', previous = '4.2.0', run = '80001', artifact = '90002';
const base = 'a'.repeat(40), revision = 'b'.repeat(40), tree = 'c'.repeat(40), master = 'd'.repeat(40);
const previousCommit = 'e'.repeat(40);
const section = '## [4.2.1]\n* Synthetic fix\n';
const old = '## [4.2.0]\n* Synthetic baseline';
const log = '## [Unreleased]\n' + section + '\n' + old;
const actor = { id: 442894 };
const project = { id: 153733322, full_name: repo, owner: actor, fork: false, default_branch: 'master', visibility: 'public' };
const suites = ['smoke', 'editor', '316', '319', '328'].map(s => [s, 'ubuntu-latest'])
    .concat(['smoke', 'editor', '316'].map(s => [s, 'windows-latest']));
const latest = { tag_name: 'v4.2.0', id: 10, draft: false, prerelease: false };
const tag = previousCommit + '\trefs/tags/v4.2.0';

function archive(files) {
    const data = Object.entries(files).map(([name, bytes]) => [name, Buffer.from(bytes).toString('base64')]);
    return execFileSync('python3', ['-I', '-c', [
        'import sys, zipfile, json, io, base64',
        'out = io.BytesIO()',
        'with zipfile.ZipFile(out, "w") as z:',
        '    for name, content in json.load(sys.stdin):',
        '        entry = zipfile.ZipInfo(name)',
        '        entry.external_attr = 0o100644 << 16',
        '        z.writestr(entry, base64.b64decode(content))',
        'sys.stdout.buffer.write(out.getvalue())'
    ].join('\n')], { input: JSON.stringify(data) });
}

function fixture(manifestWhitespace = '') {
    const entry = 'synthetic data only';
    const pkg = { name: 'comment-translate', publisher: 'intellsmi', version };
    const vsix = archive({
        'extension.vsixmanifest': '<PackageManifest xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">' +
            '<Metadata><Identity Publisher="intellsmi" Id="comment-translate" Version="4.2.1"/>' +
            '<Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="^1.92.0"/></Properties>' +
            '</Metadata></PackageManifest>',
        'extension/package.json': JSON.stringify(pkg), 'extension/changelog.md': log, 'extension/dist/extension.js': entry
    });
    const sha256 = sha(vsix), entrySha256 = sha(entry);
    const manifest = { version, revision, base, driver: base, tree, previousTag: 'v4.2.0', run,
        attempt: '1', sha256, notesSha256: sha(section), entrySha256 };
    const files = { 'release-notes.md': section, 'CHANGELOG.md': log + '\n', 'comment-translate-4.2.1.vsix': vsix,
        'release-manifest.json': JSON.stringify(manifest) + manifestWhitespace };
    const checks = suites.map(([suite, platform]) => {
        const name = 'host-' + suite + '-' + platform;
        const dir = 'evidence/' + name + '/';
        const os = platform === 'ubuntu-latest' ? 'linux' : 'win32';
        const runId = 'synthetic-' + name, desktop = '1.150.0', code = 'PASS';
        const identity = { id: 'intellsmi.comment-translate', version, entrySha256 };
        const report = { suite, runId, code, desktop, ...identity, passed: true, exitCode: 0, status: 'passed',
            revision, base, tree, head: revision, driverRevision: base, platform: os, checkout: revision, vsixSha256: sha256,
            phases: (suite === '316' ? ['lf', '316'] : [suite]).map(phase => ({
                phase, code, runId, host: desktop, installed: { ...identity, active: true, path: 'fixture' },
                requests: ['test'], sources: [{ unchanged: true }]
            })) };
        files[dir + 'candidate.json'] = JSON.stringify({ revision, tree, parents: [base], driver: base, sha256, suite, os });
        files[dir + 'report.json'] = JSON.stringify(report);
        if (os === 'linux' && ['316', '319'].includes(suite)) files[dir + 'preview.png'] = 'synthetic';
        return { name, code, desktop, runId, reportSha256: sha(files[dir + 'report.json']) };
    });
    files['acceptance-report.json'] = JSON.stringify({ manifest, checks, publication: 'not requested' });
    return { bytes: archive(files), sha256 };
}

const { bytes, sha256 } = fixture();
const ctx = {
    CT_REQUEST: JSON.stringify({ version, run, artifact, operation: 'publish' }), GITHUB_REPOSITORY: repo, GITHUB_REPOSITORY_ID: '153733322',
    GITHUB_REPOSITORY_OWNER_ID: '442894', GITHUB_ACTOR_ID: '442894', GITHUB_ACTOR: 'intellism',
    GITHUB_TRIGGERING_ACTOR: 'intellism', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/master',
    GITHUB_REF_PROTECTED: 'true', GITHUB_WORKFLOW_REF: repo + '/.github/workflows/publish.yml@refs/heads/master',
    GITHUB_WORKFLOW_SHA: master, GITHUB_SHA: master, GITHUB_RUN_ATTEMPT: '1', GITHUB_RUN_ID: '70003'
};
const branch = { protected: true, commit: { sha: master } };
const env = { name: 'production', id: 12, deployment_branch_policy: { custom_branch_policies: true, protected_branches: false },
    protection_rules: [{ type: 'required_reviewers', prevent_self_review: false, reviewers: [{ type: 'User', reviewer: actor }] }] };
const policies = { total_count: 1, branch_policies: [{ type: 'branch', name: 'master' }] };
const approval = { environments: [env], state: 'approved', user: actor };
const common = { actor, triggering_actor: actor, run_attempt: 1, event: 'workflow_dispatch', head_branch: 'master',
    repository: project, head_repository: project };
const runs = { total_count: 1, workflow_runs: [{ ...common, id: 70003, head_sha: master, path: '.github/workflows/publish.yml' }] };
const success = { status: 'completed', conclusion: 'success' };
const source = { ...common, ...success, id: 80001, head_sha: base, path: '.github/workflows/pr.yml', workflow_id: 463591021,
    display_title: 'VSIX release · ' + revision, referenced_workflows: [{ ref: 'refs/heads/master', sha: base,
        path: repo + '/.github/workflows/release-prepare.yml@' + base }] };
const jobs = ['Comment Translate / build', 'Comment Translate / verify',
    'release / Verify release evidence and preserve the original package',
    ...suites.map(pair => 'VS Code / ' + pair.join(' / '))].map(name =>
    ({ ...success, name, run_attempt: 1, run_id: 80001, head_sha: base }));
jobs.push({ name: 'rehearse', status: 'completed', conclusion: 'skipped', run_attempt: 1, run_id: 80001, head_sha: base });
const responses = {
    '': project, '/actions/workflows/pr.yml': { id: 463591021, path: source.path, state: 'active' },
    '/actions/runs/80001': source, '/actions/runs/80001/attempts/1/jobs': { total_count: 12, jobs },
    '/actions/artifacts/90002': { id: 90002, name: 'release-candidate', digest: 'sha256:' + sha(bytes),
        workflow_run: { id: 80001, repository_id: project.id, head_repository_id: project.id, head_branch: 'master', head_sha: base },
        expired: false, expires_at: '2099-01-01T00:00:00Z' },
    '/git/ref/heads/codex/release-4.2.1': { object: { sha: revision } }, '/branches/master': branch,
    '/releases?per_page=100': [latest], '/releases/latest': latest,
    '/environments/production': env, '/environments/production/deployment-branch-policies': policies,
    ['/actions/workflows/publish.yml/runs?head_sha=' + master]: runs, '/actions/runs/70003/approvals': [approval]
};

function market(current) {
    return { MoreInfo: { UniqueIdentifierValue: 'intellsmi.comment-translate', VersionValue: current },
        Versions: [{ version: current }], ExtensionProperties: { 'Microsoft.VisualStudio.Services.VsixSha256': sha256 } };
}
const io = {
    git(...args) {
        const last = args.at(-1);
        if (args.join(' ') === 'rev-parse HEAD') return master;
        if (args[0] === 'rev-parse' && last === 'refs/tags/v4.2.0^{commit}') return previousCommit;
        if (args[0] === 'ls-remote') return tag;
        if (args[0] === 'diff') return 'CHANGELOG.md\npackage-lock.json\npackage.json';
        if (args[0] === 'merge-base') return '';
        assert.equal(args[0], 'show');
        if (last === master) return [tree, base, revision].join(' ');
        if (last === revision) return tree + ' ' + base;
        const [commit, file] = last.split(':');
        assert.ok([base, revision].includes(commit));
        const v = commit === base ? previous : version;
        if (file === 'CHANGELOG.md') return commit === base ? old : log;
        return JSON.stringify(file === 'package.json' ? { version: v } : { version: v, packages: { '': { version: v } } });
    },
    get(key) { assert.ok(Object.hasOwn(responses, key), key); return structuredClone(responses[key]); },
    api(key) { assert.equal(key, '/actions/artifacts/90002/zip'); return bytes; },
    readMarket() { return market(previous); }
};

const sourcePin = { driver: base, driverRef: 'master', run, revision, artifact, archive: sha(bytes) };
function sourceData() {
    return { project, definition: io.get('/actions/workflows/pr.yml'), run: source,
        jobs: io.get('/actions/runs/80001/attempts/1/jobs'), artifact: io.get('/actions/artifacts/90002') };
}

test('a master release cannot use the historical eleven-job layout', () => {
    const data = sourceData();
    data.jobs.jobs.pop();
    data.jobs.total_count--;
    assert.throws(() => checkSource(sourcePin, data, 'preflight'), /job count/);
    assert.throws(() => checkSource(sourcePin, data, 'rehearse'), /historical source/);
});

test('release job order is immaterial, including the skipped rehearsal', () => {
    const data = sourceData();
    data.jobs.jobs.reverse();
    checkSource(sourcePin, data, 'preflight');
});

for (const [label, change, refusal] of [
    ['wrong total', list => list.total_count--, /job count/],
    ['short array', list => list.jobs.shift(), /job array length/],
    ['long array', list => list.jobs.push(list.jobs[0]), /job array length/],
    ['missing assembly', list => { list.jobs.splice(2, 1); list.total_count--; }, /job count/],
    ['extra skipped job', list => {
        list.jobs.push({ ...list.jobs.at(-1), name: 'other' });
        list.total_count++;
    }, /job count/],
    ['duplicate required job', list => { list.jobs[1] = list.jobs[0]; }, /source jobs/],
    ['duplicate rehearse', list => { list.jobs[0] = list.jobs.at(-1); }, /source jobs/],
    ['wrong assembly name', list => { list.jobs[2].name = 'release'; }, /source jobs/],
    ['wrong skipped name', list => { list.jobs.at(-1).name = 'Rehearse'; }, /source jobs/],
    ['non-rehearse skipped', list => { list.jobs[3].conclusion = 'skipped'; }, /incomplete source job/],
    ['failed assembly', list => { list.jobs[2].conclusion = 'failure'; }, /incomplete source job/],
    ['rehearse executed', list => { list.jobs.at(-1).conclusion = 'success'; }, /incomplete source job/],
    ['rehearse cancelled', list => { list.jobs.at(-1).conclusion = 'cancelled'; }, /incomplete source job/],
    ['rehearse incomplete', list => { list.jobs.at(-1).status = 'in_progress'; }, /source job status/],
    ['required job queued', list => { list.jobs[1].status = 'queued'; }, /source job status/],
    ['foreign run', list => list.jobs[0].run_id++, /source job identity/],
    ['foreign skipped run', list => list.jobs.at(-1).run_id++, /source job identity/],
    ['wrong skipped attempt', list => list.jobs.at(-1).run_attempt++, /source job identity/],
    ['wrong skipped driver', list => { list.jobs.at(-1).head_sha = revision; }, /source job identity/]
]) {
    test('release source refuses ' + label, () => {
        const data = sourceData();
        change(data.jobs);
        assert.throws(() => checkSource(sourcePin, data, 'preflight'), refusal);
    });
}

function preflight(t) {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'promotion-fixture-'));
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
    const request = { ...ctx, RUNNER_TEMP: temp };
    const result = verify('preflight', request, io);
    assert.equal(result.pin.archive, sha(bytes));
    assert.equal(result.pin.sha256, sha256);
    assert.equal(result.pin.notesSha256, sha(section));
    request.PRODUCTION_ID = String(result.production);
    request.FINGERPRINT = result.fingerprint;
    return request;
}

test('future candidate passes the same preflight, owner approval and confirmed Marketplace gates', t => {
    const request = preflight(t);
    verify('before-market', request, io);
    verify('after-market', request, { ...io, readMarket: () => market(version) });
});

test('spoofed actor, unprotected or moved master, unsafe production, rerun and replay are refused', () => {
    for (const mutate of [
        c => { c.GITHUB_ACTOR_ID = '123'; }, c => { c.GITHUB_TRIGGERING_ACTOR = 'someone'; },
        c => { c.GITHUB_RUN_ATTEMPT = '2'; }, c => { c.GITHUB_WORKFLOW_SHA = revision; },
        c => { c.GITHUB_WORKFLOW_REF += '.fake'; }, c => { c.GITHUB_REF = 'refs/tags/master'; },
        (c, b) => { b.protected = false; }, (c, b) => { b.commit.sha = base; },
        (c, b, e) => { e.protection_rules = []; }, (c, b, e) => { e.protection_rules[0].prevent_self_review = true; },
        (c, b, e, p) => { p.branch_policies[0].type = 'tag'; },
        (c, b, e, p, r) => { r.total_count++; }, (c, b, e, p, r) => { r.workflow_runs[0].actor.id++; }
    ]) {
        const args = structuredClone([ctx, branch, env, policies, runs]);
        mutate(...args);
        assert.throws(() => authorize(...args));
    }
    assert.throws(() => checkApproval([], 12), /approval/);
    assert.throws(() => checkApproval([{ ...approval, user: { id: 123 } }], 12), /approval/);
});

test('invalid dispatch, non-merge, duplicate, unknown and partial states block handoff', () => {
    for (const extra of [{ run: '-1' }, { artifact: '../file' }, { version: '4.2.1\nx' }, { actor: 'intellism' }]) {
        const request = { ...ctx, CT_REQUEST: JSON.stringify({ version, run, artifact, ...extra }) };
        assert.throws(() => verify('preflight', request, io), /pattern|input/);
    }
    assert.throws(() => verify('preflight', ctx, { ...io, git: () => tree + ' ' + revision }), /exact candidate merge/);
    const pin = { version, marketplace: previous, sha256, previousCommit, previousTag: 'v4.2.0' };
    assert.throws(() => checkMarket(pin, market(version), 'preflight'), /Marketplace version/);
    assert.throws(() => checkMarket(pin, market(previous), 'after-market'), /Marketplace version/);
    assert.throws(() => checkMarket(pin, { ...market(version), ExtensionProperties: {} }, 'after-market'), /digest/);
    assert.throws(() => checkMarket(pin, { ...market(previous), Versions: [] }, 'preflight'), /baseline/);
    assert.throws(() => checkGitHub(pin, [tag, master + '\trefs/tags/v4.2.1'], [latest], latest), /existing tag/);
    assert.throws(() => checkGitHub(pin, [tag], [latest, { ...latest, tag_name: 'v4.2.1' }], latest), /existing or pending/);
});

const oldListing = market(previous);
const published = market(version);
const wrongDigest = market(version);
wrongDigest.ExtensionProperties['Microsoft.VisualStudio.Services.VsixSha256'] = sha('other VSIX');
const repacked = fixture('\n').bytes;
const endpoint = '/repos/' + repo;

// Replace only external operations. Both jobs run the real verification, command
// construction, response checks and exit handling. Importing deliver never starts its CLI.
function simulation(t, { listings = [], firstReadMs = 0, drift, child, final = published } = {}) {
    const request = preflight(t);
    const events = [], errors = [], timeouts = [], diagnostics = [];
    const zip = drift === 'archive' ? repacked : bytes;
    let time = 0;
    function spawn(command, args, options) {
        events.push('upload');
        const file = path.join(request.RUNNER_TEMP, 'reviewed-before-market', 'comment-translate-4.2.1.vsix');
        assert.equal(command, process.execPath);
        assert.deepEqual(args, [path.join(__dirname, 'tools/marketplace.js'), file, version, previous, sha256]);
        assert.equal(sha(fs.readFileSync(file)), sha256);
        assert.deepEqual(options.env, { HOME: options.cwd, CI: 'true', GITHUB_ACTIONS: 'true' });
        assert.deepEqual(options.stdio, ['ignore', 'ignore', 'ignore', 'pipe']);
        assert.equal(options.timeout, 180000);
        const report = ['package', 'oidc', 'exchange', 'discovery', 'query', 'submit', 'accepted']
            .flatMap(stage => [stage + ' start 0 0', stage + ' ok 200 1']).join('\n');
        return child || { status: 0, signal: null, output: [null, null, null, Buffer.from(report)] };
    }
    function exec(command, args) {
        assert.equal(command, 'gh');
        const [api, url, ...flags] = args;
        assert.equal(api, 'api');
        if (!flags.length) {
            events.push('gh-get');
            if (url === endpoint + '/releases/tags/v4.2.1') return '{"id":31}';
            assert.ok([endpoint + '/git/ref/tags/v4.2.1', endpoint + '/git/ref/heads/master'].includes(url));
            return JSON.stringify({ object: { sha: master } });
        }
        assert.fail('unexpected GitHub command');
    }
    function create(url, input, type) {
        if (url === 'https://api.github.com' + endpoint + '/git/refs') {
            events.push('tag');
            assert.equal(type, 'application/json');
            assert.deepEqual(JSON.parse(input), { ref: 'refs/tags/v4.2.1', sha: master });
            return { object: { sha: master } };
        }
        if (url === 'https://api.github.com' + endpoint + '/releases') {
            events.push('release');
            const payload = JSON.parse(input);
            assert.deepEqual(payload, { tag_name: 'v4.2.1', target_commitish: master, name: 'v4.2.1', body: section });
            return { ...payload, id: 31, draft: false };
        }
        assert.equal(type, 'application/octet-stream');
        const name = url.split('?name=')[1];
        events.push(name);
        assert.equal(url, 'https://uploads.github.com' + endpoint + '/releases/31/assets?name=' + name);
        const digest = sha(input);
        assert.equal(digest, name === 'release-notes.md' ? sha(section) : sha256);
        return { state: 'uploaded', name, digest: 'sha256:' + digest };
    }

    const adapters = {
        ...io, exec, spawn, create, log(...args) { diagnostics.push(args.join(' ')); },
        identity() { events.push('identity'); return {}; },
        error(...args) { errors.push(args.join(' ')); },
        get(key) {
            const value = io.get(key);
            if (key === '/environments/production' && drift === 'environment') value.id++;
            if (key === '/git/ref/heads/codex/release-4.2.1' && drift === 'candidate') value.object.sha = master;
            if (key === '/actions/artifacts/90002') value.digest = 'sha256:' + sha(zip);
            if (key.endsWith('/approvals')) events.push('approval');
            return value;
        },
        api(key) {
            assert.equal(key, '/actions/artifacts/90002/zip');
            events.push('archive');
            return zip;
        },
        now: () => time,
        wait(ms) { assert.ok(ms > 0 && ms <= 15000); time += ms; }
    };
    return {
        events, errors, timeouts, diagnostics, elapsed: () => time,
        run: job => deliver(job, request, {
            ...adapters,
            readMarket(timeout) {
                if (timeout === undefined) {
                    events.push('baseline-get');
                    return job === 'github' ? final : oldListing;
                }
                events.push('visibility-get');
                const result = listings[Math.min(timeouts.length, listings.length - 1)];
                timeouts.push(timeout);
                if (timeouts.length === 1) time += firstReadMs;
                if (result instanceof Error) throw result;
                if (typeof result === 'string') return parseListing(result);
                return result;
            }
        })
    };
}

function checkExit(label, simulation, code, failure, expected) {
    const { events, errors } = simulation;
    const counts = Object.fromEntries(['archive', 'baseline-get', 'approval', 'identity', 'upload', 'visibility-get',
        'gh-get', 'tag', 'release',
        'comment-translate-4.2.1.vsix', 'release-notes.md'].map(key => [key, events.filter(e => e === key).length]));
    console.log('SIMULATED', label, 'exit', code, 'ms', simulation.elapsed(), 'last read limit ms',
        simulation.timeouts.at(-1) ?? 0, JSON.stringify(counts), errors[0] || 'OK');
    assert.doesNotMatch([...errors, ...simulation.diagnostics].join(' '), /FAKE_SENSITIVE|::error/);
    assert.equal(code, failure ? 1 : 0);
    if (failure) {
        assert.match(errors[0], failure);
        assert.match(errors[1], /^STOP\./);
    } else assert.deepEqual(errors, []);
    assert.deepEqual(events, expected);
}

const beforeUpload = ['archive', 'baseline-get', 'approval', 'identity', 'upload'];
const githubSuccess = ['archive', 'baseline-get', 'approval', 'tag', 'gh-get', 'gh-get', 'release',
    'comment-translate-4.2.1.vsix', 'release-notes.md', 'gh-get', 'gh-get'];
for (const [label, listings, failure, reads, elapsed, firstReadMs = 0] of [
    ['old then verified', [oldListing, published], null, 2, 15000],
    ['wrong 64-digit digest', [wrongDigest], /Marketplace VSIX digest/, 1, 0],
    ['duplicate receipt', [{ ...published, Versions: [...published.Versions, ...published.Versions] }], /duplicate store receipt/, 1, 0],
    ['missing digest', [{ ...published, ExtensionProperties: {} }], /Marketplace VSIX digest/, 1, 0],
    ['old until timeout', [oldListing], /visibility timeout/, 20, 300000],
    ['six seconds remaining', [...Array(19).fill(oldListing), published], null, 20, 294000, 9000],
    ['unknown', [{}], /invalid Marketplace listing/, 1, 0],
    ['bad JSON', ['<script class="jiContent">FAKE_SENSITIVE</script>'], /failed invalid/, 1, 0],
    ['bad HTML', ['FAKE_SENSITIVE'], /unknown Marketplace response/, 1, 0],
    ['curl nonzero', [Object.assign(new Error('FAKE_SENSITIVE'), { status: 22 })], /failed subprocess/, 1, 0],
    ['unexpected version', [market('4.2.2')], /Marketplace version/, 1, 0],
    ['wrong extension', [{ ...oldListing, MoreInfo: { VersionValue: previous } }], /Marketplace ID/, 1, 0],
    ['late response', [published], /visibility timeout/, 1, 300000, 300000],
    ['read failed', [Object.assign(new Error(), { code: 'ETIMEDOUT' })], /failed timeout/, 1, 0]
]) {
    test('delivery entry with simulated I/O: ' + label, async t => {
        const sim = simulation(t, { listings, firstReadMs });
        const code = await sim.run('marketplace');
        const events = [...beforeUpload, ...Array(reads).fill('visibility-get')];
        checkExit(label, sim, code, failure, events);
        assert.equal(sim.elapsed(), elapsed);
        const limits = Array(reads).fill(10000);
        if (firstReadMs === 9000) limits[19] = 6000;
        assert.deepEqual(sim.timeouts, limits);
        if (code === 0) {
            const githubCode = await sim.run('github');
            checkExit(label + ' + GitHub', sim, githubCode, null, [...events, ...githubSuccess]);
        }
    });
}

// A new, internally consistent archive (including the API digest) still differs from preflight.
// Exercise both independent job entrances even when Marketplace is already visible.
for (const job of ['marketplace', 'github']) {
    for (const [drift, failure, events] of [
        ['environment', /production replaced/, ['archive', 'baseline-get']],
        ['candidate', /candidate moved/, ['archive', 'baseline-get']],
        ['archive', /preflight drift/, ['archive']]
    ]) {
        test(job + ' refuses post-approval ' + drift + ' drift before any writes', async t => {
            const sim = simulation(t, { drift });
            checkExit(job + ' ' + drift, sim, await sim.run(job), failure, events);
        });
    }
}

for (const [name, final, reason] of [
    ['wrong digest', wrongDigest, /Marketplace VSIX digest/],
    ['old listing', oldListing, /Marketplace version/]
]) {
    test('GitHub independently refuses ' + name + ' before creating the tag', async t => {
        const sim = simulation(t, { final });
        checkExit('GitHub ' + name, sim, await sim.run('github'), reason, ['archive', 'baseline-get']);
    });
}

for (const [name, exit, label] of [
    ['nonzero without code', { status: 1 }, /exit 1 signal -/],
    ['signal', { status: null, signal: 'SIGKILL' }, /exit - signal SIGKILL/],
    ['process timeout', { error: { code: 'ETIMEDOUT' } }, /timeout/],
    ['no receipt', { status: 0 }, /exit 0 signal -/]
]) {
    test('publisher stops without readback or further writes on ' + name, async t => {
        const secret = '::error::FAKE_SENSITIVE';
        const child = { ...exit, output: [null, secret, secret, Buffer.from('package start 0 1\n' + secret)] };
        const sim = simulation(t, { child });
        checkExit(name, sim, await sim.run('marketplace'), /Publisher stopped/, beforeUpload);
        assert.match(sim.diagnostics.join(' '), label);
    });
}

test('GitHub create refuses redirection without a second write', async () => {
    let calls = 0;
    function fake(url, options, respond) {
        calls++;
        assert.equal(options.method, 'POST');
        return { on() {}, end() { respond({ statusCode: 307, resume() {} }); } };
    }
    await assert.rejects(create('https://fake.invalid/', Buffer.from(''), 'application/json', 'fake', fake),
        { statusCode: 307 });
    assert.equal(calls, 1);
});

const { original, baselineDigest, recoveryPins, checkIncident, recoveryNotice, checkRecoveryMarket } = require('./recovery');
const recovery = { operation: 'complete-3.1.1', version: '3.1.1', run: '51284373633', artifact: '17643585143' };
const resubmit = { ...recovery, operation: 'recover-3.1.1' };
const request = { ...ctx, CT_REQUEST: JSON.stringify(recovery) };
const initial = '6c7e86e93435c3bad4ec3d2b5dd54e3eaee09de2';
const correction = 'c9f700be665f9ff40f3189be5a85c30523951f49';
const fix = 'ed0141fd3c7c123d4753292463b63113a4bb32af';
const fixTree = '7430e2cf68f484bb6b8d1f95ecaef2b3350104d1';
const start = '7ddda159cc16ca44fe72f7ad6c7c7f101ce177bc';
const startTree = '9f51b2d501ccda8b40acf6cc4f5ea0cd783a2712';
const commonFiles = ['docs/publishing.md', 'scripts/governance.test.js', 'scripts/promotion/diagnostics.js',
    'scripts/promotion/recovery.js', 'scripts/promotion/synthetic.js', 'scripts/promotion/tools/fake-runner.js',
    'scripts/promotion/tools/marketplace.js', 'scripts/promotion/tools/offline.js',
    'scripts/promotion/tools/package-lock.json', 'scripts/promotion/tools/package.json'];
const deployment = {
    [master]: [tree, fix, revision], [revision]: [tree, start], [start]: [startTree, fix],
    [fix]: [fixTree, original.merge, correction], [correction]: [fixTree, initial],
    [initial]: ['ef257a657ea36d24f012b8b2e6242286da355fa9', original.merge],
    [original.merge]: [original.tree, original.base, original.revision],
    priorHead: correction, prHead: revision,
    paths: {
        [initial]: [...commonFiles, '.github/workflows/pr.yml', '.github/workflows/publish.yml',
            'scripts/promotion/deliver.js', 'scripts/promotion/policy.js', 'scripts/promotion/verify.js',
            'scripts/promotion/visibility.js'].sort(),
        [correction]: [...commonFiles, 'scripts/promotion/archive.py'].sort(),
        [start]: ['.github/workflows/publish.yml', 'docs/publishing.md', 'scripts/governance.test.js',
            'scripts/promotion/recovery.js', 'scripts/promotion/synthetic.js', 'scripts/promotion/tools/fake-runner.js',
            'scripts/promotion/tools/marketplace.js', 'scripts/promotion/tools/offline.js', 'scripts/promotion/verify.js'],
        [revision]: ['docs/publishing.md',
            'scripts/promotion/recovery.js', 'scripts/promotion/synthetic.js', 'scripts/promotion/tools/fake-runner.js',
            'scripts/promotion/tools/marketplace.js', 'scripts/promotion/tools/offline.js', 'scripts/promotion/verify.js']
    },
    modes: { [initial]: '100644', [correction]: '100644', [start]: '100644', [revision]: '100644' }
};
function history(data) {
    return (...args) => {
        if (args[0] === 'show') return data[args.at(-1)].join(' ');
        if (args[0] === 'rev-parse') return original.previousCommit;
        if (args[0] === 'ls-remote') {
            assert.deepEqual(args.slice(1, 3), ['--refs', 'https://github.com/' + repo + '.git']);
            if (args[3] === 'refs/pull/337/head') return data.priorHead + '\t' + args[3];
            assert.equal(args[3], 'refs/pull/338/head');
            return data.prHead + '\t' + args[3];
        }
        if (args[0] === 'diff') {
            const to = args.at(-1);
            const from = { [initial]: original.merge, [correction]: initial, [start]: fix, [revision]: start };
            assert.deepEqual(args.slice(1, -1), ['--no-renames', '--name-only', from[to]]);
            return data.paths[to].join('\n');
        }
        const to = args[1];
        assert.deepEqual(args, ['ls-tree', to, '--', ...data.paths[to]]);
        return data.paths[to].map(p => data.modes[to] + ' blob ' + tree + '\t' + p).join('\n');
    };
}
test('3.1.1 completion binds the original package and cannot enter the publisher', () => {
    const pin = recoveryPins(recovery, master, history(deployment));
    assert.equal(pin.merge, original.merge);
    assert.equal(pin.sha256, 'ca355bd9ca1b4cfa981cf5752a9b6591fcc48f9fd8d3c7032d56bd86177b6d78');
    assert.throws(() => verify('before-market', request, { git: history(deployment) }), /no upload/);
    assert.throws(() => verify('preflight', { ...ctx,
        CT_REQUEST: JSON.stringify({ ...recovery, operation: 'publish' }) }, io), /spent release/);
    assert.throws(() => verify('reconcile', ctx, io), /recovery only/);
    assert.match(recoveryNotice(pin), /GitHub only/);
    const update = recoveryPins(resubmit, master, history(deployment));
    assert.deepEqual(update, { ...pin, operation: resubmit.operation });
    assert.match(recoveryNotice(update), /independently verify and record no effective receipt, nothing pending/);
    for (const change of [{ force: true }, { ticket: '123' }, { confirmed: true }]) {
        assert.throws(() => verify('preflight', { ...ctx,
            CT_REQUEST: JSON.stringify({ ...resubmit, ...change }) }, io), /unexpected release input/);
    }
    assert.throws(() => verify('reconcile', { ...ctx, CT_REQUEST: JSON.stringify(resubmit) },
        { git: history(deployment) }), /recovery only/);
    for (const op of [recovery, resubmit]) {
        for (const name of ['version', 'run', 'artifact']) {
            assert.throws(() => recoveryPins({ ...op, [name]: '1' }, master, history(deployment)), /recovery input/);
        }
    }
});
for (const [name, change, reason] of [
    ['original parent', d => { d[original.merge][2] = revision; }, /original merge/],
    ['original tree', d => { d[original.merge][0] = tree; }, /original merge/],
    ['third merge parent', d => d[master].push(tree), /deployment parents/],
    ['moved baseline', d => { d[master][1] = base; }, /deployment parents/],
    ['missing PR ref', d => { d.prHead = ''; }, /deployment PR head/],
    ['replaced PR head', d => { d.prHead = base; }, /deployment PR head/],
    ['replaced prior PR head', d => { d.priorHead = revision; }, /deployment PR head/],
    ['prior merge tree', d => { d[fix][0] = tree; }, /fix merge/],
    ['prior merge parent', d => { d[fix][2] = revision; }, /fix merge/],
    ['third prior merge parent', d => d[fix].push(base), /fix merge/],
    ['extra head after correction', d => { d[master][2] = d.prHead = base; d[base] = [tree, revision]; }, /tree or history/],
    ['edited merge tree', d => { d[master][0] = revision; }, /tree or history/],
    ['initial tree', d => { d[initial][0] = tree; }, /initial commit/],
    ['extra initial parent', d => d[initial].push(base), /initial commit/],
    ['inserted initial parent', d => { d[initial][1] = base; }, /initial commit/],
    ['extra correction parent', d => d[correction].push(base), /correction history/],
    ['skipped initial', d => { d[correction][1] = original.merge; }, /correction history/],
    ['skipped correction', d => { d[fix][2] = initial; }, /fix merge/],
    ['substituted initial', d => { d[correction][1] = base; d[base] = d[initial]; }, /correction history/],
    ['inserted commit', d => { d[correction][1] = base; d[base] = [tree, initial]; }, /correction history/],
    ['skipped deployment', d => { d[revision][1] = correction; }, /tree or history/],
    ['edited first recovery tree', d => { d[start][0] = tree; }, /recovery initial commit/],
    ['wrong first recovery parent', d => { d[start][1] = correction; }, /recovery initial commit/],
    ['extra first recovery parent', d => d[start].push(base), /recovery initial commit/],
    ['skipped first recovery commit', d => { d[revision][1] = fix; }, /tree or history/],
    ['substituted recovery commit', d => { d[revision][1] = base; d[base] = d[start]; }, /tree or history/],
    ['inserted recovery commit', d => { d[revision][1] = base; d[base] = [tree, start]; }, /tree or history/],
    ['missing recovery correction', d => { d[master][2] = d.prHead = start; }, /tree or history/],
    ['extra recovery parent', d => d[revision].push(base), /tree or history/],
    ['initial product edit', d => d.paths[initial].push('src/extension.ts'), /deployment scope/],
    ['initial missing file', d => d.paths[initial].pop(), /deployment scope/],
    ['correction product edit', d => d.paths[correction].push('src/extension.ts'), /deployment scope/],
    ['correction workflow edit', d => d.paths[correction].unshift('.github/workflows/publish.yml'), /deployment scope/],
    ['correction missing file', d => d.paths[correction].pop(), /deployment scope/],
    ['first recovery product edit', d => d.paths[start].push('src/extension.ts'), /deployment scope/],
    ['first recovery missing file', d => d.paths[start].pop(), /deployment scope/],
    ['first recovery executable', d => { d.modes[start] = '100755'; }, /deployment file type/],
    ['recovery workflow edit', d => d.paths[revision].unshift('.github/workflows/publish.yml'), /deployment scope/],
    ['recovery product edit', d => d.paths[revision].push('src/extension.ts'), /deployment scope/],
    ['recovery missing file', d => d.paths[revision].pop(), /deployment scope/],
    ['recovery symlink', d => { d.modes[revision] = '120000'; }, /deployment file type/],
    ['initial symlink', d => { d.modes[initial] = '120000'; }, /deployment file type/],
    ['correction executable', d => { d.modes[correction] = '100755'; }, /deployment file type/]
]) {
    test('3.1.1 deployment refuses ' + name, () => {
        const data = structuredClone(deployment);
        change(data);
        for (const op of [recovery, resubmit]) assert.throws(() => recoveryPins(op, master, history(data)), reason);
    });
}

function publicListing(version, digest) {
    return {
        MoreInfo: { ...market(version).MoreInfo, IsPublic: true },
        Versions: [{ version, targetPlatform: null }],
        ExtensionProperties: { 'Microsoft.VisualStudio.Services.VsixSha256': digest }
    };
}
const previousPublic = publicListing('3.1.0', baselineDigest);
const originalPublic = publicListing('3.1.1', original.sha256);
const available = { status: 200, digest: original.sha256 };
const targetUrl = 'https://marketplace.visualstudio.com/_apis/public/gallery/publishers/intellsmi/vsextensions/comment-translate/3.1.1/vspackage';
const sentinel = 'FAKE_SENSITIVE';
const missing = {
    $id: '1', innerException: null, message: sentinel,
    typeName: 'Microsoft.VisualStudio.Services.Gallery.WebApi.ExtensionAssetNotFoundException, Microsoft.VisualStudio.Services.Gallery.WebApi',
    typeKey: 'ExtensionAssetNotFoundException', errorCode: 0, eventId: 3000
};
const jsonType = 'application/json; charset=utf-8';
function transfer({ status = 404, exit = 0, redirects = 0, url = targetUrl, headers = {}, body = JSON.stringify(missing),
    ...result } = {}) {
    return { status: exit, signal: null, stdout: Buffer.from(body),
        stderr: Buffer.from(status + ' ' + redirects + ' ' + url + '\n' +
            JSON.stringify({ 'content-type': [jsonType], ...headers })), ...result };
}
const absent = readTarget(true, () => transfer());
test('public package GET pins the route and separates bounded metadata from the bytes', () => {
    const content = Buffer.from('binary\0\n404 0 ' + targetUrl + '\n{}');
    for (const before of [true, false]) {
        const response = readTarget(before, (cmd, args, options) => {
            assert.equal(cmd, 'curl');
            assert.deepEqual(args, ['-qs', '--compressed', '--proto', '=https', '--max-redirs', '0',
                '--max-time', '45', '--max-filesize', before ? '8192' : '16777216', '--write-out',
                '%{stderr}%{http_code} %{num_redirects} %{url_effective}\n%{header_json}', targetUrl]);
            assert.deepEqual(Object.keys(options.env), ['PATH']);
            assert.deepEqual(options.stdio, ['pipe', 'pipe', 'pipe']);
            return before ? transfer() : transfer({ status: 200, body: content });
        });
        assert.deepEqual(response, before ? { status: 404, assetMissing: true } : { status: 200, digest: sha(content) });
        assert.doesNotMatch(JSON.stringify(response), /FAKE_SENSITIVE|https?:/);
    }
});
const changedBody = fields => ({ body: JSON.stringify({ ...missing, ...fields }) });
for (const [label, altered] of [
    ['gateway HTML', { body: '<html>' + sentinel + '</html>', headers: { 'content-type': ['text/html'] } }],
    ['wrong content type', { headers: { 'content-type': ['text/plain'] } }],
    ['missing content type', { headers: { 'content-type': undefined } }],
    ['multiple content types', { headers: { 'content-type': [jsonType, 'text/html'] } }],
    ['wrong route', { url: targetUrl + '?token=' + sentinel }],
    ['redirect', { redirects: 1 }], ['location', { headers: { location: [sentinel] } }],
    ['partial content', { headers: { 'content-range': ['bytes 0-5/10'] } }],
    ['misrouted exception', changedBody({ typeKey: 'RouteNotFoundException' })],
    ['wrong type', changedBody({ typeName: 'Other.' + missing.typeKey })],
    ['wrong assembly', changedBody({ typeName: missing.typeName + '.Other' })],
    ['missing type', changedBody({ typeName: undefined })],
    ['wrong error code', changedBody({ errorCode: 1 })], ['untyped code', changedBody({ errorCode: '0' })],
    ['nested failure', changedBody({ innerException: { message: sentinel } })],
    ['conflicting status', changedBody({ status: 500 })],
    ['duplicate key', { body: '{"errorCode":1,' + JSON.stringify(missing).slice(1) }],
    ['bad JSON', { body: '{"' + sentinel }], ['empty', { body: '' }], ['empty JSON', { body: '{}' }],
    ['malformed UTF-8', { body: Buffer.from([255]) }], ['oversized', changedBody({ message: sentinel.repeat(600) })],
    ['bad metadata', { stderr: Buffer.from(sentinel) }], ['oversized metadata', { headers: { extra: sentinel.repeat(1200) } }],
    ['transfer error', { error: Error(sentinel) }], ['signal', { signal: 'SIGKILL' }],
    ['timeout after headers', { exit: 28 }],
    ['spawn exception', null],
    ...[0, 200, 206, 301, 403, 409, 500].map(status => ['HTTP ' + status, { status }])
]) {
    test('3.1.1 public target rejects ' + label + ' before and after approval without echoing input', () => {
        const pin = recoveryPins(resubmit, master, history(deployment));
        for (const phase of ['preflight', 'before-market']) {
            let calls = 0;
            assert.throws(() => checkRecoveryMarket(pin, phase, previousPublic, before => readTarget(before, () => {
                calls++;
                if (!altered) throw Error(sentinel);
                return transfer(altered);
            })), error => {
                assert.equal(error.message, 'invalid public package response');
                assert.doesNotMatch(error.stack + JSON.stringify(error), /FAKE_SENSITIVE|https?:|token=|ExtensionAsset/);
                return true;
            });
            assert.equal(calls, 1);
        }
    });
}
test('only the exact public package completes GitHub and the update path rechecks for vetoes', () => {
    for (const op of [resubmit, recovery]) {
        const pin = recoveryPins(op, master, history(deployment));
        const approval = op === resubmit ? 'before-market' : 'reconcile';
        for (const phase of ['preflight', approval, 'after-market']) {
            const before = op === resubmit && phase !== 'after-market';
            const listing = before ? previousPublic : originalPublic;
            const target = before ? absent : available;
            let reads = 0;
            checkRecoveryMarket(pin, phase, listing, mode => { reads++; assert.equal(mode, before); return target; });
            assert.equal(reads, 1);
            const check = (page, result) => checkRecoveryMarket(pin, phase, page, () => result);
            assert.throws(() => check(before ? originalPublic : previousPublic, target), /Marketplace version/);
            assert.throws(() => check(listing, before ? available : absent), /public/);
            assert.throws(() => check({ ...listing, MoreInfo: { ...listing.MoreInfo, IsPublic: false } }, target), /public/);
            assert.throws(() => check({ ...listing, Versions: listing.Versions.concat(listing.Versions) }, target),
                /ambiguous|duplicate/);
            assert.throws(() => check(publicListing(listing.MoreInfo.VersionValue, sha('wrong')), target), /digest|baseline/);
            for (const status of [0, 202, 302, 401, 403, 404, 409, 500]) {
                assert.throws(() => check(listing, { status }), /public/);
            }
            assert.throws(() => check(listing, { status: 200, digest: sha('wrong') }), /public/);
            assert.throws(() => checkRecoveryMarket(pin, phase, listing, () => { throw Error('timeout'); }), /timeout/);
        }
    }
});

test('both recovery operations require one exact failure, owner approval, one new run and no reruns', () => {
    const current = { ...runs.workflow_runs[0], run_number: 2, workflow_id: 465102104,
        status: 'in_progress', conclusion: null };
    const prior = { ...current, id: 51295255776, head_sha: original.merge, run_number: 1,
        status: 'completed', conclusion: 'failure' };
    const oldJobs = [[158456275285, 'preflight', 'success'], [158456497347, 'marketplace', 'failure'],
        [158457362794, 'release', 'skipped']].map(([id, name, conclusion]) => ({
            id, name, conclusion, run_id: prior.id, run_attempt: 1, status: 'completed', head_sha: prior.head_sha
        }));
    const data = { list: { total_count: 2, workflow_runs: [current, prior] },
        jobs: { total_count: 3, jobs: oldJobs }, approvals: [approval] };
    const check = d => checkIncident(request, key => ({
        '/actions/workflows/publish.yml/runs?per_page=100': d.list,
        '/actions/runs/51295255776/attempts/1/jobs': d.jobs, '/actions/runs/51295255776/approvals': d.approvals
    })[key], env.id);
    check(data);
    for (const change of [
        d => d.list.total_count++, d => d.list.workflow_runs.push(current),
        d => d.list.workflow_runs[0].run_number++, d => d.list.workflow_runs[1].run_attempt++,
        d => { d.list.workflow_runs[1].conclusion = 'success'; }, d => { d.list.workflow_runs[1].actor.id++; },
        d => { d.list.workflow_runs[1].head_sha = master; }, d => d.jobs.jobs.pop(),
        d => { d.jobs.jobs[2].conclusion = 'success'; }, d => { d.jobs.jobs[1].run_attempt++; },
        d => { d.approvals = []; }, d => d.approvals.push(approval)
    ]) {
        const copy = structuredClone(data);
        change(copy);
        assert.throws(() => check(copy), /incident|other publication|replay|approval/);
    }
});
