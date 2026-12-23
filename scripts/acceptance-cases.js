'use strict';
// Offline only. These synthetic histories, report records and packages are never acceptance evidence.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { crc32, deflateSync } = require('node:zlib');
const rules = require('./icon-acceptance');
const { checkMatrix, validateReports, matrix } = require('./release-prepare');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const json = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
const read = file => JSON.parse(fs.readFileSync(file));
const fixture = t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'assembly-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    return root;
};
const driver = 'a'.repeat(40), revision = 'b'.repeat(40), tree = 'c'.repeat(40), icon = 'd'.repeat(40);
const env = {
    GITHUB_SHA: driver, GITHUB_WORKFLOW_SHA: driver, GITHUB_RUN_ID: '100', GITHUB_RUN_ATTEMPT: '1',
    GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/master', GITHUB_REF_PROTECTED: 'true',
    GITHUB_WORKFLOW_REF: 'intellism/vscode-comment-translate/.github/workflows/pr.yml@refs/heads/master',
    GITHUB_REPOSITORY: 'intellism/vscode-comment-translate', GITHUB_REPOSITORY_ID: '153733322',
    GITHUB_ACTOR: 'intellism', GITHUB_TRIGGERING_ACTOR: 'intellism', GITHUB_ACTOR_ID: '442894',
    GITHUB_REPOSITORY_OWNER_ID: '442894', CT_CHECKED: '222', CT_ARCHIVE: sha('archive'),
    CT_TREE_SHA: tree, CT_REVISION: revision, CT_PARENTS: icon + ' ' + driver
};

test('only the owner release on protected master, first attempt, can prepare a sync merge', () => {
    const event = { inputs: { suite: 'release', revision } };
    assert.deepEqual(rules.dispatch(env, event), { driver, revision, tree, parents: [icon, driver] });
    for (const [key, value] of Object.entries({
        GITHUB_ACTOR: 'other', GITHUB_ACTOR_ID: '1', GITHUB_TRIGGERING_ACTOR: 'other',
        GITHUB_REPOSITORY_ID: '2', GITHUB_REPOSITORY: 'fork/repo', GITHUB_REPOSITORY_OWNER_ID: '1',
        GITHUB_REF: 'refs/heads/other', GITHUB_REF_PROTECTED: 'false', GITHUB_RUN_ATTEMPT: '2',
        GITHUB_EVENT_NAME: 'push', GITHUB_WORKFLOW_REF: 'another', GITHUB_WORKFLOW_SHA: revision
    })) assert.throws(() => rules.dispatch({ ...env, [key]: value }, event), key);
    for (const inputs of [{ suite: 'all', revision }, { suite: 'release', revision: icon }]) {
        assert.throws(() => rules.dispatch(env, { inputs }));
    }
    for (const bad of [{ CT_ARCHIVE: '' }, { CT_CHECKED: '17661433918' }, { GITHUB_RUN_ID: '51339855788' }]) {
        assert.throws(() => rules.buildIdentity({ ...env, ...bad }));
    }
});

function repository(root) {
    const options = { cwd: root, encoding: 'utf8', stdio: 'pipe', env: {
        PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
        GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid'
    } };
    const git = (...args) => execFileSync('git', args, options).trimEnd();
    git('init', '-q');
    function makeTree(base, entries, mode = '100644') {
        git('read-tree', base || '--empty');
        const lines = Object.entries(entries).map(([name, content]) => {
            const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { ...options, input: content }).trim();
            return mode + ' ' + blob + '\t' + name + '\n';
        });
        execFileSync('git', ['update-index', '--index-info'], { ...options, input: lines.join('') });
        return git('write-tree');
    }
    const commit = (tree, ...parents) => git('commit-tree', tree, '-m', 'Fixture', ...parents.flatMap(p => ['-p', p]));
    return { git, makeTree, commit, options };
}

test('real Git objects require both ordered merges, exact modes and blobs, live refs and tags', t => {
    const { git, makeTree, commit } = repository(fixture(t));
    const previous = commit(makeTree(null, { 'package.json': 'before' }));
    const versionBase = commit(makeTree(previous, { 'icon.png': 'old' }), previous);
    const versionTree = makeTree(versionBase, { 'package.json': 'version' });
    const versionHead = commit(versionTree, versionBase);
    const versionMerge = commit(versionTree, versionBase, versionHead);
    const start = commit(makeTree(versionMerge, { marker: 'initial' }), versionMerge);
    const patch = Object.fromEntries(['docs/testing.md', 'icon.png', 'scripts/check-vsix.js',
        'scripts/check_vsix_icon.py', 'scripts/governance.test.js', 'scripts/icon_cases.py'].map(f => [f, f]));
    const iconTree = makeTree(start, patch);
    const icon = commit(iconTree, start);
    const pins = { previous, versionBase, versionTree, versionHead, versionMerge, start, iconTree, icon };
    const files = ['.github/workflows/pr.yml', '.github/workflows/release-prepare.yml', 'AGENTS.md',
        'docs/architecture.md', 'docs/release-acceptance.md', 'docs/release-policy.md', 'scripts/acceptance-cases.js',
        'scripts/icon-acceptance.js', 'scripts/icon-package-cases.py', 'scripts/icon-package.py', 'scripts/release-prepare.js'];
    const driverTree = makeTree(start, Object.fromEntries(files.map(f => [f, f])));
    const head = commit(driverTree, start);
    const driver = commit(driverTree, start, head);
    const tree = makeTree(driver, patch);
    const revision = commit(tree, icon, driver);
    const refs = new Map([['refs/heads/codex/prepare-311-icon-acceptance', head], ['refs/heads/master', driver],
        ['refs/heads/codex/fix-vsix-icon-size', revision], ['refs/heads/codex/release-3.1.1', versionHead],
        ['refs/pull/999/head', head], ['refs/pull/339/head', revision], ['refs/tags/v3.1.0', previous]]);
    for (const [ref, id] of refs) git('update-ref', ref.replace('refs/heads/', 'refs/remotes/origin/'), id);
    const data = { revision, tree, driver, parents: [icon, driver] };
    const check = (change = {}, remote = refs) => rules.checkHistory({ ...data, ...change }, git, remote, pins);
    assert.equal(check().engineeringPR, 999);
    for (const key of [...refs.keys(), 'refs/tags/v3.1.1', 'refs/tags/3.1.1']) {
        assert.throws(() => check({}, new Map(refs).set(key, versionBase)), key);
    }
    assert.throws(() => check({}, new Map(refs).set('refs/pull/888/head', head)));
    for (const change of [{ tree: iconTree }, { driver: start }, { parents: [driver, icon] },
        { parents: [driver] }, { revision: icon }]) assert.throws(() => check(change));
    const moved = (ref, value) => git('update-ref', 'refs/remotes/origin/' + ref, value);
    for (const bad of [makeTree(tree, { 'icon.png': 'other' }), makeTree(tree, { extra: 'file' }),
        makeTree(tree, { 'icon.png': 'icon.png' }, '100755')]) {
        const changed = commit(bad, icon, driver);
        moved('codex/fix-vsix-icon-size', changed);
        assert.throws(() => check({ tree: bad, revision: changed }), /icon patch drift/);
    }
    const wrong = commit(tree, driver, icon);
    moved('codex/fix-vsix-icon-size', wrong);
    assert.throws(() => check({ revision: wrong }));
    const edited = commit(tree, start, head);
    moved('master', edited);
    const sync = commit(tree, icon, edited);
    moved('codex/fix-vsix-icon-size', sync);
    assert.throws(() => check({ driver: edited, revision: sync, parents: [icon, edited] }));
    const another = commit(driverTree, head);
    for (const merge of [commit(driverTree, start, another), commit(driverTree, head, start),
        commit(driverTree, start, head, another), commit(driverTree, driver)]) {
        const candidate = commit(tree, icon, merge);
        moved('master', merge);
        moved('codex/fix-vsix-icon-size', candidate);
        assert.throws(() => check({ driver: merge, revision: candidate, parents: [icon, merge] }),
            /engineering history|wrong engineering merge/);
    }
    git('update-ref', 'refs/tags/v3.1.1', versionHead);
    moved('master', driver);
    moved('codex/fix-vsix-icon-size', revision);
    assert.throws(() => check(), /already tagged/);
});

function preview() {
    function chunk(type, data) {
        const buf = Buffer.alloc(data.length + 12);
        buf.writeUInt32BE(data.length);
        buf.write(type, 4);
        data.copy(buf, 8);
        buf.writeUInt32BE(crc32(buf.subarray(4, -4)), buf.length - 4);
        return buf;
    }
    return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'),
        chunk('IHDR', Buffer.from('00000640000003e80800000000', 'hex')),
        chunk('IDAT', deflateSync(Buffer.alloc(1601 * 1000))), chunk('IEND', Buffer.alloc(0))]);
}

function hosts(inputs, manifest, sync) {
    const { revision, tree, driver, version, sha256, entrySha256 } = manifest;
    const parents = sync ? sync.history.parents : [manifest.base];
    for (const [os, suites] of Object.entries(matrix)) {
        for (const suite of suites) {
            const linux = os === 'linux';
            const dir = path.join(inputs, 'host-' + suite + '-' + (linux ? 'ubuntu' : 'windows') + '-latest');
            fs.mkdirSync(dir, { recursive: true });
            const runId = randomUUID(), desktop = '1.150.0', id = 'intellsmi.comment-translate';
            const phases = (suite === '316' ? ['lf', suite] : [suite]).map(phase => ({
                phase, runId, host: desktop, code: 'PASS', requests: [{ synthetic: true }],
                sources: [{ unchanged: true, sha256: sha('source') }],
                installed: { active: true, id, version, entrySha256,
                    path: (linux ? '/tmp/' : 'D:/tmp/') + phase + '/extensions/' + id + '-' + version }
            }));
            json(path.join(dir, 'candidate.json'), { revision, tree, parents, driver, sha256, suite, os });
            json(path.join(dir, 'report.json'), { id, version, entrySha256, phases, runId, desktop, platform: os,
                node: 'v24.13.0', arch: 'x64', revision, tree, base: parents[0], head: parents[1] || revision,
                checkout: revision, driverRevision: driver, vsixSha256: sha256, suite, code: 'PASS',
                status: 'passed', passed: true, exitCode: 0 });
            const capture = linux && ['316', '319'].includes(suite);
            if (capture) fs.writeFileSync(path.join(dir, 'preview.png'), preview());
            if (sync) json(path.join(dir, 'binding.json'), rules.binding(dir, sync.build, capture));
        }
    }
}

test('evidence stays with its run, driver, checked artifact, report, phase and screenshot', t => {
    const inputs = fixture(t);
    const manifest = { revision, tree, driver, base: driver, version: '3.1.1', sha256: sha('vsix'), entrySha256: sha('entry') };
    const sync = { rules, history: { parents: [icon, driver] }, build: rules.buildIdentity(env) };
    const check = () => checkMatrix(inputs, manifest, sync);
    fs.mkdirSync(path.join(inputs, 'checked-vsix'));
    hosts(inputs, manifest, sync);
    assert.equal(check().length, 8);
    assert.throws(() => validateReports(inputs, manifest), 'ordinary verification cannot accept the sync manifest');
    const dir = path.join(inputs, 'host-316-ubuntu-latest');
    const proof = path.join(dir, 'binding.json'), file = path.join(dir, 'report.json');
    const expected = read(proof), report = read(file);
    for (const key of Object.keys(expected)) {
        json(proof, { ...expected, [key]: 'other' });
        assert.throws(check, key);
    }
    json(proof, expected);
    json(file, { ...report, unbound: true });
    assert.throws(check);
    for (const patch of [{ base: driver }, { head: revision }, { driverRevision: icon }, { checkout: icon },
        { tree: driver }, { desktop: '1.149.0' }, { arch: 'arm64' }, { exitCode: 1 }, { vsixSha256: sha('other') },
        { phases: [] }, { entrySha256: sha('wrong') }]) {
        json(file, { ...report, ...patch });
        json(proof, rules.binding(dir, sync.build, true));
        assert.throws(check);
    }
    const other = read(path.join(inputs, 'host-smoke-windows-latest/report.json'));
    const duplicate = structuredClone(report);
    duplicate.runId = other.runId;
    for (const phase of duplicate.phases) phase.runId = other.runId;
    json(file, duplicate);
    json(proof, rules.binding(dir, sync.build, true));
    assert.throws(check, /duplicate report/);
    json(file, report);
    json(proof, expected);
    const image = path.join(dir, 'preview.png');
    const invalid = fs.readFileSync(image);
    invalid[invalid.length - 1] ^= 1;
    fs.writeFileSync(image, invalid);
    assert.throws(check);
    fs.truncateSync(path.join(dir, 'preview.png'), 24);
    assert.throws(check);
    fs.unlinkSync(path.join(dir, 'preview.png'));
    assert.throws(check);
    hosts(inputs, manifest, sync);
    fs.unlinkSync(file);
    assert.throws(check);
    fs.symlinkSync(proof, file);
    assert.throws(check, /invalid evidence file/);
    fs.unlinkSync(file);
    json(file, report);
    json(path.join(dir, 'old.json'), {});
    assert.throws(check, /unexpected evidence files/);
});

test('ordinary version-only assembly still validates and copies one new package', t => {
    const root = fixture(t);
    const { git, makeTree, commit, options } = repository(root);
    const log = v => '## [Unreleased]\n\n## [' + v + ']\n* Example\n';
    const files = (version, changelog) => ({
        'package.json': JSON.stringify({ name: 'comment-translate', publisher: 'intellsmi', version }),
        'package-lock.json': JSON.stringify({ version, packages: { '': { version } } }),
        'CHANGELOG.md': changelog
    });
    const version = '4.2.1', old = log('4.2.0');
    const baseline = files('4.2.0', old);
    const driver = commit(makeTree(null, baseline));
    const next = files(version, log(version) + '\n' + old.slice(old.indexOf('## [4.2.0]')));
    const tree = makeTree(driver, next);
    const revision = commit(tree, driver);
    git('update-ref', 'HEAD', driver);
    git('update-ref', 'refs/remotes/origin/master', driver);
    git('update-ref', 'refs/remotes/origin/codex/release-' + version, revision);
    git('update-ref', 'refs/tags/v4.2.0', driver);
    const inputs = path.join(root, 'inputs');
    const folder = path.join(inputs, 'checked-vsix');
    fs.mkdirSync(folder, { recursive: true });
    const file = path.join(folder, 'comment-translate.vsix');
    execFileSync('python3', ['-I', '-c', [
        'import zipfile,sys',
        'with zipfile.ZipFile(sys.argv[1],"w") as z:',
        '    z.writestr("extension/package.json",sys.argv[2])',
        '    z.writestr("extension/changelog.md",sys.argv[3])',
        '    z.writestr("extension/dist/extension.js","fixture")'
    ].join('\n'), file, next['package.json'], next['CHANGELOG.md']], options);
    const sha256 = sha(fs.readFileSync(file));
    hosts(inputs, { base: driver, revision, tree, driver, sha256, version, entrySha256: sha('fixture') });
    const assemble = () => execFileSync(process.execPath, [require.resolve('./release-prepare')], {
        ...options, env: { ...options.env, RUNNER_TEMP: root, GITHUB_SHA: driver, CT_REVISION: revision,
            CT_TREE_SHA: tree, CT_PARENTS: driver, CT_SHA256: sha256, GITHUB_RUN_ID: '555', GITHUB_RUN_ATTEMPT: '1' }
    });
    git('update-ref', 'refs/tags/v4.2.1', driver);
    assert.throws(assemble, /already tagged/);
    git('update-ref', '-d', 'refs/tags/v4.2.1');
    assemble();
    const result = read(path.join(root, 'candidate/acceptance-report.json'));
    assert.equal(result.checks.length, 8);
    assert.equal(result.manifest.acceptanceOnly, undefined);
    assert.equal(result.manifest.previousTag, 'v4.2.0');
    assert.equal(sha(fs.readFileSync(path.join(root, 'candidate/comment-translate-4.2.1.vsix'))), sha256);
});

test('archive inspection rejects non-icon drift, duplicates, unsafe paths and wrong manifests', () => {
    execFileSync('python3', ['-I', '-B', 'scripts/icon-package-cases.py'], { stdio: 'inherit' });
});
