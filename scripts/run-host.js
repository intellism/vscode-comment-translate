// The workflow builds a VSIX in a separate job. Only the installed package
// crosses into the desktop runner, never the candidate's development checkout.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function checkReport(report, suite, exitCode, identity) {
    assert.equal(report.suite, suite, 'wrong suite');
    assert.equal(report.exitCode, exitCode, 'driver exit disagrees with report');
    assert.equal(exitCode, 0, 'host did not pass: ' + report.code);
    assert.equal(report.status, 'passed');
    assert.equal(report.code, 'PASS');
    assert.equal(report.passed, true);
    assert.equal(report.vsixSha256, identity.sha256);
    assert.equal(report.checkout, identity.revision);
    assert.equal(report.tree, identity.tree);
    assert.equal(report.id, 'intellsmi.comment-translate');
    assert.ok(report.version && report.runId && report.desktop);
    assert.match(report.entrySha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(report.phases.map(p => p.phase), suite === '316' ? ['lf', '316'] : [suite]);
    for (const phase of report.phases) {
        assert.equal(phase.code, 'PASS');
        assert.equal(phase.runId, report.runId);
        assert.equal(phase.host, report.desktop);
        assert.ok(phase.installed.active && phase.installed.path);
        for (const key of ['id', 'version', 'entrySha256']) assert.equal(phase.installed[key], report[key]);
        assert.ok(phase.requests.length && phase.sources.length && phase.sources.every(s => s.unchanged));
    }
}

function main() {
    const { RUNNER_TEMP, GITHUB_SHA, CT_REVISION, CT_SHA256, CT_SUITE: suite } = process.env;
    assert.match(CT_REVISION, /^[a-f0-9]{40}$/);
    assert.ok(['smoke', 'editor', '316', '319', '328'].includes(suite));
    const vsix = path.join(RUNNER_TEMP, 'input', 'comment-translate.vsix');
    const digest = createHash('sha256').update(fs.readFileSync(vsix)).digest('hex');
    assert.equal(digest, CT_SHA256, 'installed artifact differs from verified package');
    const out = path.join(RUNNER_TEMP, 'host-output');
    const evidence = path.join(RUNNER_TEMP, 'evidence');
    fs.mkdirSync(evidence);
    const parents = process.env.CT_PARENTS.split(' ').filter(Boolean);
    const identity = { revision: CT_REVISION, tree: process.env.CT_TREE_SHA, parents,
        driver: GITHUB_SHA, sha256: digest, suite, os: process.platform };
    assert.match(identity.tree, /^[a-f0-9]{40}$/);
    console.log('Testing installed VSIX', identity);
    fs.writeFileSync(path.join(evidence, 'candidate.json'), JSON.stringify(identity, null, 2));

    const linux = process.platform === 'linux';
    const capture = linux && ['316', '319'].includes(suite);
    const cmd = [process.execPath, 'test/host/run.js', '--vsix', vsix, '--suite', suite, '--out', out];
    if (linux) cmd.unshift('xvfb-run', '-a', '-s', '-screen 0 1600x1000x24');
    const result = spawnSync(cmd[0], cmd.slice(1), {
        stdio: 'inherit',
        env: { ...process.env, CT_CAPTURE_DESKTOP: capture ? '1' : '0', CT_CHECKOUT_SHA: CT_REVISION,
            CT_BASE_SHA: parents[0], CT_HEAD_SHA: parents[1] || CT_REVISION }
    });
    if (result.error) throw result.error;
    // Retain the diagnostic report even when the base reproduces the defect.
    for (const name of ['report.json', 'preview.png']) {
        const file = path.join(out, name);
        if (fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
            fs.copyFileSync(file, path.join(evidence, name));
        }
    }
    const report = JSON.parse(fs.readFileSync(path.join(evidence, 'report.json'), 'utf8'));
    console.log('Host outcome:', report.status, report.code);
    if (report.error) console.error(report.error);
    checkReport(report, suite, result.status, identity);
    if (capture) assert.ok(fs.statSync(path.join(evidence, 'preview.png')).size > 0, 'no preview image');
}

if (require.main === module) main();
module.exports = { checkReport };
