'use strict';
// Run with node --test. Substitute the Git, HTTP and archive inputs, never a release decision.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { verify } = require('./verify');
const { repo, sha, authorize, checkApproval, checkMarket, checkGitHub } = require('./policy');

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

function fixture() {
    const entry = 'synthetic data only';
    const pkg = { name: 'comment-translate', publisher: 'intellsmi', version };
    const vsix = archive({
        'extension.vsixmanifest': '<PackageManifest><Metadata><Identity Publisher="intellsmi" Id="comment-translate" Version="4.2.1"/></Metadata></PackageManifest>',
        'extension/package.json': JSON.stringify(pkg), 'extension/changelog.md': log, 'extension/dist/extension.js': entry
    });
    const sha256 = sha(vsix), entrySha256 = sha(entry);
    const manifest = { version, revision, base, driver: base, tree, previousTag: 'v4.2.0', run,
        attempt: '1', sha256, notesSha256: sha(section), entrySha256 };
    const files = { 'release-notes.md': section, 'CHANGELOG.md': log + '\n', 'comment-translate-4.2.1.vsix': vsix,
        'release-manifest.json': JSON.stringify(manifest) };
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
    CT_REQUEST: JSON.stringify({ version, run, artifact }), GITHUB_REPOSITORY: repo, GITHUB_REPOSITORY_ID: '153733322',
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
const responses = {
    '': project, '/actions/workflows/pr.yml': { id: 463591021, path: source.path, state: 'active' },
    '/actions/runs/80001': source, '/actions/runs/80001/attempts/1/jobs': { total_count: 11, jobs },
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

test('future candidate passes the same preflight, owner approval and confirmed Marketplace gates', t => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'promotion-fixture-'));
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
    const request = { ...ctx, RUNNER_TEMP: temp };
    const result = verify('preflight', request, io);
    assert.equal(result.pin.archive, sha(bytes));
    assert.equal(result.pin.sha256, sha256);
    assert.equal(result.pin.notesSha256, sha(section));
    request.PRODUCTION_ID = String(result.production);
    request.FINGERPRINT = result.fingerprint;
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

const { confirmUpload } = require('./visibility');
for (const [label, sequence, failure, reads, elapsed] of [
    ['old then verified', [market(previous), market(version)], null, 2, 15000],
    ['wrong digest', [{ ...market(version), ExtensionProperties: {} }], /digest/, 1, 0],
    ['old until timeout', [market(previous)], /timeout/, 20, 300000],
    ['unknown', [{}], /MoreInfo|undefined/, 1, 0],
    ['unexpected version', [market('4.2.2')], /Marketplace version/, 1, 0],
    ['wrong extension', [{ ...market(previous), MoreInfo: { VersionValue: previous } }], /Marketplace ID/, 1, 0],
    ['late response', ['late'], /timeout/, 1, 300000],
    ['read failed', ['error'], /read failure/, 1, 0]
]) {
    test('one upload and bounded read-only visibility checks: ' + label, async () => {
        let uploads = 0, queries = 0, time = 0, handoffs = 0;
        const read = timeout => {
            assert.ok(timeout > 0 && timeout <= 10000);
            const item = sequence[Math.min(queries++, sequence.length - 1)];
            if (item === 'error') throw new Error('read failure');
            if (item === 'late') { time += 300000; return market(version); }
            return item;
        };
        const result = confirmUpload({ version, marketplace: previous, sha256 }, () => uploads++, read,
            () => time, ms => { assert.ok(ms <= 15000); time += ms; }).then(() => handoffs++);
        if (failure) await assert.rejects(result, failure);
        else await result;
        assert.deepEqual([uploads, queries, time, handoffs], [1, reads, elapsed, failure ? 0 : 1]);
    });
}
