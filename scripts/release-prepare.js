'use strict';
// Assemble only. No publishing identity, marketplace call, Git write or execution of the candidate.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { checkReport } = require('./run-host');

const sha = data => createHash('sha256').update(data).digest('hex');
const text = file => fs.readFileSync(file, 'utf8');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trimEnd();
const json = file => JSON.parse(text(file));
const matrix = {
    linux: ['smoke', 'editor', '316', '319', '328'],
    win32: ['smoke', 'editor', '316']
};

function checkVersion(before, after, lock, nextLock) {
    const version = after.version;
    assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
    const n = version.split('.').map(Number);
    const old = before.version.split('.').map(Number);
    const changed = n.findIndex((v, i) => v !== old[i]);
    assert.ok(changed >= 0 && n[changed] > old[changed], 'version must increase');
    assert.deepEqual(after, { ...before, version });
    assert.equal(lock.version, before.version);
    assert.equal(lock.packages[''].version, before.version);
    const expected = structuredClone(lock);
    expected.version = expected.packages[''].version = version;
    assert.deepEqual(nextLock, expected, 'dependency drift');
    return version;
}

function notes(changelog, version) {
    const lines = changelog.replace(/\r\n/g, '\n').split('\n');
    const heading = '## [' + version + ']';
    const start = lines.indexOf(heading);
    assert.ok(start > 0 && lines.lastIndexOf(heading) === start, 'missing or duplicate release heading');
    const end = lines.findIndex((v, i) => i > start && v.startsWith('## ['));
    assert.ok(end > start && lines.slice(start + 1, end).some(v => /^[*-] /.test(v)), 'empty release');
    return lines.slice(start, end).join('\n').trimEnd() + '\n';
}

function validateReports(inputs, manifest) {
    const ids = new Set();
    const checks = [];
    for (const [os, suites] of Object.entries(matrix)) {
        for (const suite of suites) {
            const name = 'host-' + suite + '-' + (os === 'linux' ? 'ubuntu' : 'windows') + '-latest';
            const dir = path.join(inputs, name);
            const identity = json(path.join(dir, 'candidate.json'));
            const report = json(path.join(dir, 'report.json'));
            const { revision, tree, base, driver, sha256, version, entrySha256 } = manifest;
            assert.deepEqual(identity, { revision, tree, parents: [base], driver, sha256, suite, os });
            checkReport(report, suite, 0, identity);
            assert.equal(report.version, version);
            assert.equal(report.revision, revision);
            assert.equal(report.base, base);
            assert.equal(report.head, revision);
            assert.equal(report.driverRevision, driver);
            assert.equal(report.entrySha256, entrySha256);
            assert.equal(report.platform, os);
            assert.equal(report.desktop, '1.150.0');
            assert.ok(!ids.has(report.runId), 'duplicate report');
            ids.add(report.runId);
            if (os === 'linux' && ['316', '319'].includes(suite)) {
                assert.ok(fs.statSync(path.join(dir, 'preview.png')).size > 0);
            }
            checks.push({ name, code: report.code, desktop: report.desktop, runId: report.runId,
                reportSha256: sha(fs.readFileSync(path.join(dir, 'report.json'))) });
        }
    }
    return checks;
}

function main() {
    const { RUNNER_TEMP: root, GITHUB_SHA: driver, CT_REVISION: revision,
        CT_PARENTS: base, CT_TREE_SHA: tree, CT_SHA256: sha256 } = process.env;
    for (const id of [base, revision, tree, driver]) assert.match(id, /^[0-9a-f]{40}$/);
    assert.equal(git('rev-parse', 'HEAD'), driver);
    assert.equal(git('show', '-s', '--format=%T %P', revision), tree + ' ' + base);
    assert.equal(git('rev-parse', 'origin/master'), base, 'master moved, prepare a fresh candidate');
    assert.equal(git('diff', '--name-only', base, revision), 'CHANGELOG.md\npackage-lock.json\npackage.json');
    const read = (commit, file) => git('show', commit + ':' + file);
    const pkg = commit => JSON.parse(read(commit, 'package.json'));
    const lock = commit => JSON.parse(read(commit, 'package-lock.json'));
    const before = pkg(base);
    const after = pkg(revision);
    const version = checkVersion(before, after, lock(base), lock(revision));
    const tag = 'v' + before.version;
    assert.equal(git('merge-base', '--is-ancestor', 'refs/tags/' + tag, base), '');
    assert.equal(git('tag', '--list', 'v' + version), '', 'version already tagged');
    assert.equal(git('rev-parse', 'origin/codex/release-' + version), revision, 'candidate moved');
    const log = read(revision, 'CHANGELOG.md');
    const section = notes(log, version);
    const previous = '## [' + before.version + ']';
    const oldLog = read(base, 'CHANGELOG.md');
    assert.ok(oldLog.includes(previous) && log.endsWith(oldLog.slice(oldLog.indexOf(previous))), 'history changed');
    const inputs = path.join(root, 'inputs');
    const file = path.join(inputs, 'checked-vsix', 'comment-translate.vsix');
    assert.equal(sha(fs.readFileSync(file)), sha256);
    const entry = name => execFileSync('unzip', ['-p', file, 'extension/' + name], { maxBuffer: 32 * 1024 * 1024 });
    const installed = JSON.parse(entry('package.json'));
    assert.equal(installed.publisher + '.' + installed.name, 'intellsmi.comment-translate');
    assert.equal(installed.version, version);
    assert.equal(notes(entry('changelog.md').toString(), version), section);
    const manifest = { version, revision, tree, base, driver, sha256,
        previousTag: tag, entrySha256: sha(entry('dist/extension.js')), notesSha256: sha(section),
        run: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT };
    const checks = validateReports(inputs, manifest);
    const out = path.join(root, 'candidate');
    fs.mkdirSync(out);
    fs.copyFileSync(file, path.join(out, 'comment-translate-' + version + '.vsix'));
    const write = (name, value) => fs.writeFileSync(path.join(out, name), value, { flag: 'wx' });
    write('CHANGELOG.md', log + '\n');
    write('release-notes.md', section);
    write('release-manifest.json', JSON.stringify(manifest, null, 2) + '\n');
    write('acceptance-report.json', JSON.stringify({ manifest, checks, publication: 'not requested' }, null, 2) + '\n');
    for (const check of checks) {
        fs.cpSync(path.join(inputs, check.name), path.join(out, 'evidence', check.name), { recursive: true });
    }
    console.log('Verified candidate', manifest, checks.length, 'desktop checks. No publication.');
}
if (require.main === module) main();
module.exports = { checkVersion, notes, validateReports, matrix };
