'use strict';
// This file also runs directly from the protected workflow commit before npm ci.
// Keep the preflight independent of the candidate, its modules and its scripts.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { crc32 } = require('node:zlib');
const fs = require('node:fs');
const path = require('node:path');

const repo = 'intellism/vscode-comment-translate';
const owner = 442894;
const repository = 153733322;
const engineering = 'codex/prepare-311-icon-acceptance';
const fix = 'codex/fix-vsix-icon-size';
const history = Object.freeze({
    start: 'ae0b97dcccdc33452b63a7cd9901844bb8926c39',
    icon: '8daae18355602cda2113266dbd1e196b7aadc091',
    iconTree: 'bc50288d3453b823a430b7f620283c518e16ff93',
    previous: '008012f76816c1f57c3e05846c77ed01fea72f2c',
    versionBase: '0a83de2f98afd7cb6d32ae2a1d403831bbf6405f',
    versionHead: 'd1f95a3d8bb646dce3e2c2ad00d5b099a10085d3',
    versionMerge: 'f8bfa6d44bcea406b6844d23f27266d94f93f02c',
    versionTree: '865a177bc78b05d55b3bb86ba8fee6603975aad5'
});
const preparationFiles = [
    '.github/workflows/pr.yml', '.github/workflows/release-prepare.yml', 'AGENTS.md',
    'docs/architecture.md', 'docs/release-acceptance.md', 'docs/release-policy.md',
    'scripts/acceptance-cases.js', 'scripts/icon-acceptance.js', 'scripts/icon-package-cases.py', 'scripts/icon-package.py',
    'scripts/release-prepare.js'
];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const read = file => fs.readFileSync(file);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trimEnd();

function dispatch(env, event) {
    const { GITHUB_SHA: driver, CT_REVISION: revision, CT_TREE_SHA: tree } = env;
    for (const value of [driver, revision, tree]) assert.match(value, /^[0-9a-f]{40}$/);
    assert.match(env.GITHUB_RUN_ID, /^[1-9]\d+$/);
    assert.ok(env.GITHUB_REPOSITORY === repo && env.GITHUB_REPOSITORY_ID === String(repository) &&
        env.GITHUB_REPOSITORY_OWNER_ID === String(owner) && env.GITHUB_ACTOR_ID === String(owner) &&
        env.GITHUB_ACTOR === 'intellism' && env.GITHUB_TRIGGERING_ACTOR === 'intellism', 'owner only');
    assert.ok(env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.GITHUB_RUN_ATTEMPT === '1' &&
        env.GITHUB_REF === 'refs/heads/master' && env.GITHUB_REF_PROTECTED === 'true' &&
        env.GITHUB_WORKFLOW_REF === repo + '/.github/workflows/pr.yml@refs/heads/master' &&
        env.GITHUB_WORKFLOW_SHA === driver, 'protected release dispatch required');
    assert.deepEqual(event.inputs, { suite: 'release', revision });
    return { driver, revision, tree, parents: env.CT_PARENTS.split(' ') };
}

// Read one public ref advertisement. No API token, PR text or caller-supplied URL.
function remoteRefs() {
    const raw = execFileSync('git', ['-c', 'credential.helper=', 'ls-remote', '--refs',
        'https://github.com/' + repo + '.git', 'refs/pull/*/head', 'refs/heads/master',
        'refs/heads/' + engineering, 'refs/heads/' + fix, 'refs/heads/codex/release-3.1.1',
        'refs/tags/v3.1.0', 'refs/tags/v3.1.1', 'refs/tags/3.1.1'], {
        env: { PATH: process.env.PATH, GIT_TERMINAL_PROMPT: '0' }, encoding: 'utf8', timeout: 30000
    });
    return new Map(raw.trimEnd().split('\n').map(line => line.split('\t').reverse()));
}

function checkHistory({ driver, revision, tree, parents }, git, refs, pins) {
    const { start, icon, iconTree, previous, versionBase, versionHead, versionMerge, versionTree } = pins;
    const commit = sha => git('show', '-s', '--format=%T %P', sha).split(' ');
    const ref = name => git('rev-parse', '--verify', 'refs/remotes/origin/' + name);
    const delta = (from, to) => git('diff', '--raw', '--no-abbrev', '--no-renames', '-z', from, to);
    assert.equal(ref('master'), driver);
    assert.equal(ref(fix), revision);
    assert.deepEqual(parents, [icon, driver], 'wrong sync parents');
    assert.deepEqual(commit(revision), [tree, ...parents]);
    assert.deepEqual(commit(icon), [iconTree, start]);
    // Raw records include both blob IDs, both modes, status and the entire path.
    assert.equal(delta(driver, revision), delta(start, icon), 'icon patch drift');

    const [driverTree, first, head, ...extra] = commit(driver);
    assert.ok(first === start && head && !extra.length, 'wrong engineering merge');
    assert.deepEqual(commit(head), [driverTree, start], 'engineering history or merge edits');
    assert.equal(ref(engineering), head);
    assert.equal(git('diff', '--no-renames', '--name-only', start, head), preparationFiles.join('\n'));
    const files = git('ls-tree', head, '--', ...preparationFiles).split('\n');
    assert.ok(files.length === preparationFiles.length && files.every(line => line.startsWith('100644 blob ')));

    assert.deepEqual(commit(versionMerge), [versionTree, versionBase, versionHead]);
    assert.deepEqual(commit(versionHead), [versionTree, versionBase]);
    git('merge-base', '--is-ancestor', versionMerge, start);
    git('merge-base', '--is-ancestor', previous, versionBase);
    assert.equal(ref('codex/release-3.1.1'), versionHead);
    assert.equal(git('rev-parse', '--verify', 'refs/tags/v3.1.0'), previous);
    assert.equal(git('tag', '--list', 'v3.1.1', '3.1.1'), '', 'version already tagged');
    assert.equal(git('diff', '--name-only', versionMerge, revision, '--',
        'package.json', 'package-lock.json', 'CHANGELOG.md'), '', 'version metadata drift');

    for (const [branch, expected] of [['master', driver], [engineering, head], [fix, revision],
        ['codex/release-3.1.1', versionHead]]) {
        assert.equal(refs.get('refs/heads/' + branch), expected, 'remote branch moved: ' + branch);
    }
    assert.equal(refs.get('refs/tags/v3.1.0'), previous);
    assert.ok(!refs.has('refs/tags/v3.1.1') && !refs.has('refs/tags/3.1.1'), 'existing target tag');
    assert.equal(refs.get('refs/pull/339/head'), revision, 'PR #339 moved');
    const matches = [...refs].filter(([ref, sha]) => /^refs\/pull\/[1-9]\d*\/head$/.test(ref) && sha === head);
    assert.equal(matches.length, 1, 'missing or ambiguous engineering PR');
    const engineeringPR = Number(matches[0][0].split('/')[2]);
    return { kind: 'icon-acceptance-3.1.1', repo, repository, owner, suite: 'release', candidatePR: 339,
        engineeringPR, engineeringHead: head,
        driverTree, comparisonBase: driver, parents, ...pins };
}

function verifyHistory(env, checkout) {
    const data = dispatch(env, JSON.parse(read(env.GITHUB_EVENT_PATH)));
    assert.equal(git('rev-parse', 'HEAD'), checkout);
    return checkHistory(data, git, remoteRefs(), history);
}

function buildIdentity(env) {
    assert.equal(env.GITHUB_RUN_ATTEMPT, '1');
    assert.match(env.CT_CHECKED, /^[1-9]\d+$/);
    assert.match(env.CT_ARCHIVE, /^(sha256:)?[0-9a-f]{64}$/);
    assert.ok(!['51284373633', '51330660698', '51339855788'].includes(env.GITHUB_RUN_ID) &&
        !['17643585143', '17661433918'].includes(env.CT_CHECKED), 'historical evidence');
    return { run: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT, driver: env.GITHUB_SHA,
        checkedArtifact: env.CT_CHECKED, checkedArchiveSha256: env.CT_ARCHIVE.replace(/^sha256:/, '') };
}

function binding(dir, build, capture) {
    const hash = name => sha(read(path.join(dir, name)));
    const proof = { ...build, candidateSha256: hash('candidate.json'), reportSha256: hash('report.json') };
    if (capture) {
        const png = read(path.join(dir, 'preview.png'));
        assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
        assert.equal(png.readUInt32BE(8), 13);
        assert.equal(png.toString('latin1', 12, 16), 'IHDR');
        assert.equal(png.readUInt32BE(16), 1600);
        assert.equal(png.readUInt32BE(20), 1000);
        let data = false, complete = false;
        for (let start = 8; start < png.length;) {
            const length = png.readUInt32BE(start);
            const type = png.toString('latin1', start + 4, start + 8);
            const end = start + 8 + length;
            assert.equal(crc32(png.subarray(start + 4, end)), png.readUInt32BE(end));
            if (type === 'IDAT' && length) data = true;
            if (type === 'IEND') {
                complete = length === 0 && end + 4 === png.length;
                break;
            }
            start = end + 4;
        }
        assert.ok(data && complete, 'incomplete preview');
        proof.previewSha256 = sha(png);
    }
    return proof;
}

function inventory(dir, names) {
    assert.ok(fs.lstatSync(dir).isDirectory());
    assert.deepEqual(fs.readdirSync(dir).sort(), [...names].sort(), 'unexpected evidence files');
    for (const name of names) {
        const stat = fs.lstatSync(path.join(dir, name));
        assert.ok(stat.isFile() && stat.size > 0 && stat.size <= 16 * 1024 * 1024, 'invalid evidence file');
    }
}

function verifyBinding(dir, build, report, capture) {
    assert.deepEqual(JSON.parse(read(path.join(dir, 'binding.json'))), binding(dir, build, capture));
    assert.match(report.runId, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    assert.equal(report.arch, 'x64');
    assert.equal(report.node, 'v24.13.0');
    assert.ok(!report.error && !report.cleanupError);
    const paths = report.platform === 'win32' ? path.win32 : path.posix;
    for (const phase of report.phases) {
        const installed = phase.installed.path;
        assert.ok(!phase.error && paths.isAbsolute(installed));
        assert.equal(paths.basename(installed), 'intellsmi.comment-translate-3.1.1');
        assert.equal(paths.basename(paths.dirname(installed)), 'extensions');
        assert.equal(paths.basename(paths.dirname(paths.dirname(installed))), phase.phase);
        assert.ok(phase.sources.every(source => source.unchanged === true && /^[a-f0-9]{64}$/.test(source.sha256)));
    }
}

function inspect(file, expected) {
    inventory(path.dirname(file), ['comment-translate.vsix']);
    const digest = sha(read(file));
    // Content equivalence alone must never turn an old archive into this build.
    assert.ok(![
        'ca355bd9ca1b4cfa981cf5752a9b6591fcc48f9fd8d3c7032d56bd86177b6d78',
        '97fc103fcb07f2a4f54ae0041e7497a588b418cf905e72e60659f1fb991127bb',
        '87b6926ee0190c8bb546e3f1c012cfa5f021f2ae346438eec987ed38eccb8a5a'
    ].includes(digest), 'historical VSIX');
    assert.equal(digest, expected, 'checked VSIX changed');
    const python = process.platform === 'win32' ? 'python' : 'python3';
    return JSON.parse(execFileSync(python, ['-I', '-B', path.join(__dirname, 'icon-package.py'), file],
        { encoding: 'utf8' }));
}

if (require.main === module) {
    const env = process.env;
    if (process.argv[2] === 'preflight') {
        verifyHistory(env, env.CT_REVISION);
    } else {
        assert.equal(git('rev-parse', 'HEAD'), env.GITHUB_SHA);
        if (process.argv[2] === 'inspect') {
            inspect(path.join(env.RUNNER_TEMP, 'input', 'comment-translate.vsix'), env.CT_SHA256);
        } else {
            assert.equal(process.argv[2], 'bind');
            const dir = path.join(env.RUNNER_TEMP, 'evidence');
            const capture = fs.existsSync(path.join(dir, 'preview.png'));
            inventory(dir, ['candidate.json', 'report.json', ...(capture ? ['preview.png'] : [])]);
            const proof = binding(dir, buildIdentity(env), capture);
            fs.writeFileSync(path.join(dir, 'binding.json'), JSON.stringify(proof, null, 2), { flag: 'wx' });
        }
    }
}

module.exports = { checkHistory, dispatch, verifyHistory, inspect, inventory, buildIdentity, verifyBinding, binding };
