const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const yaml = require('js-yaml');
const { files, compare } = require('./repository');
const { inspectSource, checkManifest } = require('./check-rules');
const { checkResults } = require('./check-tests');
const { checkArchive } = require('./check-vsix');
const { checkOutcomes } = require('./check-outcomes');

test('an old entry-point import cannot pay for a new one', () => {
    for (const code of [
        'import { ctx } from "../extension";',
        'export * from "../extension.js";',
        'const ctx = require("../extension");',
        'void import("../extension");'
    ]) {
        const found = new Set();
        inspectSource('src/util/new.ts', code, found, new Set());
        assert.throws(() => compare('import', found, ['src/util/old.ts']), /Unexpected import .*new.ts/);
    }
    assert.throws(() => compare('import', [], ['src/util/old.ts']), /Missing import/);
});

test('pure transformations cannot call the host or providers', () => {
    for (const file of ['src/core/parse.ts', 'src/syntax/markdownDocument.ts']) {
        for (const target of ['vscode', 'got', '../translate/manager']) {
            assert.throws(() => inspectSource(file, 'import "' + target + '"'), /must stay pure/);
        }
    }
});

const manifest = { contributes: { commands: [{ command: 'show', title: '%title%' }] } };
const commands = new Set(['show', 'internal']);
const defaults = { title: 'Show', help: 'Help' };

test('commands and default messages must exist', () => {
    assert.throws(() => checkManifest(manifest, new Set(), defaults, {}, {}), /Unregistered command/);
    assert.throws(() => checkManifest(manifest, commands, {}, {}, {}), /Missing package.nls.json key title/);
});

test('a missing translation is specific to both locale and key', () => {
    const allowed = { title: ['fr'] };
    checkManifest(manifest, commands, defaults, { fr: { help: 'Aide' } }, allowed);
    for (const locales of [{ fr: { title: 'Voir' } }, { it: { help: 'Aiuto' } }]) {
        assert.throws(() => checkManifest(manifest, commands, defaults, locales, allowed), /Unexpected translation gap/);
    }
    assert.throws(() => checkManifest(manifest, commands, defaults, { fr: defaults }, allowed), /Missing translation gap/);
});

test('every Jest file must run and every passing case must assert something', () => {
    const file = 'test/unit/example.test.ts';
    assert.throws(() => checkResults([file], { testResults: [] }, []), /Missing Jest suite .*example.test.ts/);
    const result = { fullName: 'example', status: 'pending', numPassingAsserts: 0 };
    const results = { testResults: [{ testFilePath: file, testResults: [result] }] };
    assert.throws(() => checkResults([file], results, []), /Unexpected skipped test/);
    result.status = 'passed';
    assert.throws(() => checkResults([file], results, []), /No assertions/);
});

test('direct VSCE packaging runs checks before the production build', () => {
    const { scripts } = require('../package.json');
    assert.equal(scripts['vscode:prepublish'], 'npm run package');
    assert.equal(scripts.package, 'npm run check && npm run build');
});

test('the VSIX needs its entry point and WASM and must exclude development files', () => {
    const entries = ['extension.vsixmanifest', '[Content_Types].xml', ...[
        'package.json', 'readme.md', 'changelog.md', 'LICENSE.txt', 'icon.png', 'icon_mini.png',
        'dist/extension.js', 'dist/extension.js.LICENSE.txt', 'dist/onig.wasm', 'resources/example.json'
    ].map(name => 'extension/' + name)];
    const verify = names => checkArchive(names, ['resources/example.json'],
        { main: './dist/extension', icon: 'icon.png' }, ['onig.wasm']);
    verify(entries);
    for (const suffix of ['onig.wasm', 'extension.js', 'example.json']) {
        assert.throws(() => verify(entries.filter(name => !name.endsWith(suffix))), /Missing VSIX file/);
    }
    assert.throws(() => verify([...entries, 'extension/AGENTS.md']), /Unexpected VSIX file/);
});

function verifyWorkflow(workflows) {
    const workflow = workflows['.github/workflows/pr.yml'];
    const jobs = Object.values(workflows).flatMap(item => Object.entries(item.jobs));
    const name = 'Comment Translate / verify';
    assert.equal(jobs.filter(([id, job]) => (job.name || id) === name).length, 1, 'unique required check');
    const job = workflow.jobs.verify;
    assert.equal(job.name, name);
    assert.equal(job.if, undefined);
    assert.equal(job['continue-on-error'], undefined, 'required job must block');
    assert.deepEqual(workflow.permissions, { contents: 'read' });
    if ('permissions' in job) {
        assert.deepEqual(job.permissions, workflow.permissions, 'verify permissions must match the read-only workflow');
    }
    assert.deepEqual(workflow.on.pull_request, {
        types: ['opened', 'synchronize', 'reopened', 'ready_for_review', 'converted_to_draft']
    });
    assert.equal(workflow.on.pull_request_target, undefined);
    assert.ok(workflow.on.push.branches.includes('master'));
    for (const step of job.steps) assert.equal(step['continue-on-error'], undefined);
    const gate = job.steps.at(-1);
    assert.equal(gate.if, 'always()');
    assert.equal(gate.run, 'node scripts/check-outcomes.js');
    for (const id of ['checks', 'package', 'archive']) {
        const step = job.steps.find(item => item.id === id);
        assert.ok(step && !('if' in step), 'missing or conditional step ' + id);
        assert.equal(gate.env[id.toUpperCase()], '${{ steps.' + id + '.outcome }}');
    }
    assert.equal(job.steps.find(step => step.id === 'checks').run, 'npm run check');
    assert.ok(job.steps.find(step => step.id === 'package').run.includes('vsce package'));
    assert.ok(job.steps.find(step => step.id === 'archive').run.startsWith('npm run check:vsix '));
}

const workflows = Object.fromEntries(files().filter(file => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(file))
    .map(file => [file, yaml.safeLoad(fs.readFileSync(file, 'utf8'))]));

test('every PR runs all checks and the final step rejects absent, failed or skipped results', () => {
    verifyWorkflow(workflows);
    const success = { CHECKS: 'success', PACKAGE: 'success', ARCHIVE: 'success' };
    checkOutcomes(success);
    for (const name of Object.keys(success)) {
        for (const outcome of [undefined, 'skipped', 'failure', 'cancelled']) {
            assert.throws(() => checkOutcomes({ ...success, [name]: outcome }), new RegExp(name));
        }
    }
});

test('the verify job cannot override read-only permissions with write access', () => {
    const copy = structuredClone(workflows);
    const job = copy['.github/workflows/pr.yml'].jobs.verify;
    job.permissions = { contents: 'read' };
    verifyWorkflow(copy);
    job.permissions = { contents: 'write' };
    assert.throws(() => verifyWorkflow(copy), /verify permissions/);
});

test('a duplicate check name or a non-blocking job is rejected', () => {
    const copy = structuredClone(workflows);
    assert.throws(() => verifyWorkflow({ ...copy, duplicate: copy['.github/workflows/pr.yml'] }), /unique required check/);
    copy['.github/workflows/pr.yml'].jobs.verify['continue-on-error'] = true;
    assert.throws(() => verifyWorkflow(copy), /required job must block/);
});
