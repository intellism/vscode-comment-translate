'use strict';
// Mutate copies only. A refusal counts only when it matches the expected guard.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { checkSource, checkCommit, sha } = require('./policy');

function reject(label, check, expected) {
    assert.throws(check, expected, label);
    console.log('REFUSED', label);
}

function negative({ pin, data, root, log }, { unpack, verifyFiles, vsix }) {
    for (const [label, change] of [
        ['wrong repository', d => d.project.id++],
        ['workflow identity', d => d.definition.id++],
        ['source repository', d => d.run.head_repository.id++],
        ['source driver', d => { d.run.head_sha = pin.revision; }],
        ['assembly driver', d => { d.run.referenced_workflows[0].sha = pin.revision; }],
        ['source attempt', d => d.run.run_attempt++],
        ['source conclusion', d => { d.run.conclusion = 'failure'; }],
        ['incomplete source job', d => { d.jobs.jobs[0].conclusion = 'skipped'; }],
        ['artifact ID', d => d.artifact.id++],
        ['artifact provenance', d => d.artifact.workflow_run.id++],
        ['artifact digest', d => { d.artifact.digest = 'sha256:' + pin.sha256; }],
        ['expired artifact', d => { d.artifact.expired = true; }]
    ]) {
        const copy = structuredClone(data);
        change(copy);
        reject(label, () => checkSource(pin, copy, 'rehearse'), new RegExp(label));
    }
    const mixed = structuredClone(data);
    mixed.jobs.jobs.push({ ...mixed.jobs.jobs[0], name: 'rehearse', conclusion: 'skipped' });
    mixed.jobs.total_count++;
    reject('historical run with extra rehearse', () => checkSource(pin, mixed, 'rehearse'), /job count/);
    reject('historical source used for publication', () => checkSource(pin, data, 'preflight'), /master source/);
    reject('changed rehearsal pin', () => checkSource({ ...pin, archive: pin.sha256 }, data, 'rehearse'), /historical source/);
    reject('candidate parent', () => checkCommit(pin, pin.tree, [pin.revision]), /candidate parent/);
    reject('candidate tree', () => checkCommit(pin, pin.base, [pin.base]), /candidate tree/);
    reject('archive digest', () => unpack(pin, Buffer.from('broken'), root, log), /archive digest/);
    for (const [name, expected] of [['duplicate', 'duplicate path'], ['../outside', 'unsafe path'], ['link', 'non-regular file']]) {
        const bytes = execFileSync('python3', ['-I', '-c', [
            'import io, zipfile, sys, warnings',
            'warnings.simplefilter("ignore", UserWarning)',
            'out = io.BytesIO()',
            'with zipfile.ZipFile(out, "w") as z:',
            '    for _ in range(2):',
            '        entry = zipfile.ZipInfo(sys.argv[1])',
            '        entry.external_attr = (0o120777 if entry.filename == "link" else 0o100644) << 16',
            '        z.writestr(entry, "x")',
            'sys.stdout.buffer.write(out.getvalue())'
        ].join('\n'), name]);
        reject(expected, () => unpack({ ...pin, archive: sha(bytes) }, bytes, root + '-' + expected, log),
            error => error.stderr?.toString().includes('ValueError: ' + expected));
    }
    const copy = root + '-negative';
    fs.cpSync(root, copy, { recursive: true });
    const report = 'evidence/host-editor-ubuntu-latest/report.json';
    const first = JSON.parse(fs.readFileSync(path.join(root, 'evidence/host-smoke-ubuntu-latest/report.json')));
    const json = change => bytes => {
        const value = JSON.parse(bytes);
        change(value);
        return JSON.stringify(value);
    };
    for (const [label, file, mutate, expected] of [
        ['tampered VSIX', vsix(pin), () => 'bad', /VSIX digest/],
        ['tampered notes', 'release-notes.md', () => 'bad', /notes digest/],
        ['packaged notes', 'packaged-changelog.md', bytes => bytes.toString().replace('### Fixed', '### Changed'), /packaged notes/],
        ['wrong package version', 'packaged-package.json', json(v => { v.version = '0.0.0'; }), /packaged version/],
        ['missing report', report, null, { code: 'ENOENT' }],
        ['duplicate runId', report, json(v => {
            v.runId = first.runId;
            for (const phase of v.phases) phase.runId = first.runId;
        }), /duplicate report/],
        ['non-PASS', report, json(v => { v.code = 'FAIL'; }), /FAIL/]
    ]) {
        const target = path.join(copy, file);
        const original = fs.readFileSync(target);
        if (mutate) fs.writeFileSync(target, mutate(original));
        else fs.unlinkSync(target);
        reject(label, () => verifyFiles(pin, copy, log), expected);
        fs.writeFileSync(target, original);
    }
    verifyFiles(pin, root, log);
    console.log('PASS original bytes unchanged after negative controls');
}
module.exports = negative;
