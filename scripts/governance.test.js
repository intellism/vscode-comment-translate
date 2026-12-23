const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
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

test('check the icon declared by both manifests inside the VSIX', () => {
    execFileSync(process.platform === 'win32' ? 'python' : 'python3',
        ['-B', 'scripts/icon_cases.py'], { stdio: 'inherit' });
});

const outsideRehearsal = "github.event_name != 'workflow_dispatch' || inputs.suite != 'rehearse'";

function verifyWorkflow(workflows) {
    const workflow = workflows['.github/workflows/pr.yml'];
    const jobs = Object.values(workflows).flatMap(item => Object.entries(item.jobs));
    const name = 'Comment Translate / verify';
    assert.equal(jobs.filter(([id, job]) => (job.name || id) === name).length, 1, 'unique required check');
    const { build: job, verify } = workflow.jobs;
    assert.equal(verify.name, name);
    assert.deepEqual(verify.needs, ['build', 'host']);
    assert.equal(verify.if, 'always() && (' + outsideRehearsal + ')');
    assert.equal(verify['continue-on-error'], undefined, 'required job must block');
    assert.deepEqual(verify.permissions || workflow.permissions, workflow.permissions, 'verify permissions');
    assert.equal(verify.steps.length, 1);
    const final = verify.steps[0];
    assert.equal(final.if, undefined);
    assert.equal(final['continue-on-error'], undefined);
    assert.deepEqual(final.env, { BUILD: '${{ needs.build.result }}', HOST: '${{ needs.host.result }}' });
    assert.ok(final.run.trim().endsWith('test "$BUILD" = success && test "$HOST" = success'));
    assert.equal(job.name, 'Comment Translate / build');
    assert.equal(job.if, outsideRehearsal);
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

const { checkReport } = require('./run-host');

test('desktop evidence must match this scenario and the process result', () => {
    const identity = { sha256: 'a'.repeat(64), revision: 'b'.repeat(40), tree: 'c'.repeat(40) };
    const artifact = { id: 'intellsmi.comment-translate', version: '3.1.0', entrySha256: 'd'.repeat(64) };
    const pass = {
        suite: '316', passed: true, code: 'PASS', status: 'passed', exitCode: 0, ...artifact,
        vsixSha256: identity.sha256, checkout: identity.revision, tree: identity.tree,
        runId: 'attempt', desktop: '1.150.0', phases: ['lf', '316'].map(phase => ({
            phase, runId: 'attempt', host: '1.150.0', code: 'PASS',
            installed: { ...artifact, active: true, path: '/profile/extensions/example' },
            requests: [{ text: 'Before' }], sources: [{ unchanged: true }]
        }))
    };
    checkReport(pass, '316', 0, identity);
    for (const patch of [
        { phases: [] }, { phases: [pass.phases[1]] }, { vsixSha256: 'different' }, { id: 'wrong' },
        { suite: 'smoke' }, { passed: false }, { status: 'skipped' },
        { code: 'REGRESSION_316_CRLF_FENCE' }, { exitCode: undefined }
    ]) {
        assert.throws(() => checkReport({ ...pass, ...patch }, '316', 0, identity));
    }
    for (const code of [1, 2, null]) {
        assert.throws(() => checkReport({ ...pass, exitCode: code }, '316', code, identity));
    }
});

function checkHostJob(workflow) {
    const { build, host } = workflow.jobs;
    assert.equal(host.needs, 'build');
    assert.match(host.strategy.matrix.include, /"suite":"316","os":"windows-latest"/);
    assert.equal(host.steps[0].with.ref, '${{ github.sha }}');
    assert.equal(host.steps.at(-1).if, 'always()');
    assert.equal(host.steps.at(-1).with['if-no-files-found'], 'error');
    assert.equal(host.if, outsideRehearsal);
    assert.equal(host['continue-on-error'], undefined);
    assert.deepEqual(host.permissions || workflow.permissions, { contents: 'read' });
    for (const step of host.steps) assert.equal(step['continue-on-error'], undefined);
    const upload = build.steps.find(step => step.uses?.startsWith('actions/upload-artifact@'));
    const download = host.steps.find(step => step.uses?.startsWith('actions/download-artifact@'));
    assert.equal(upload.with.name, 'checked-vsix');
    assert.equal(download.with.name, upload.with.name);
    const run = host.steps.find(step => step.run === 'node scripts/run-host.js');
    assert.ok(run && !('if' in run), 'missing or conditional desktop runner');
    assert.equal(run.env.CT_SHA256, '${{ needs.build.outputs.digest }}');
    assert.equal(run.env.CT_REVISION, '${{ needs.build.outputs.revision }}');
    assert.equal(run.env.CT_SUITE, '${{ matrix.suite }}');
}

test('the desktop job must consume the checked VSIX and block on failure', () => {
    const copy = structuredClone(workflows['.github/workflows/pr.yml']);
    checkHostJob(copy);
    copy.jobs.host.steps.find(step => step.run === 'node scripts/run-host.js').if = 'false';
    assert.throws(() => checkHostJob(copy), /desktop runner/);
    for (const change of [
        job => { job.strategy.matrix.include = '[]'; },
        job => { delete job.steps.at(-1).if; },
        job => { job.steps[0].with.ref = '${{ inputs.revision }}'; }
    ]) {
        const broken = structuredClone(workflows['.github/workflows/pr.yml']);
        change(broken.jobs.host);
        assert.throws(() => checkHostJob(broken));
    }
});

test('release preparation is manual, read-only and depends on the verified package', () => {
    const checks = workflows['.github/workflows/pr.yml'];
    const prepare = workflows['.github/workflows/release-prepare.yml'];
    assert.ok(checks.on.workflow_dispatch.inputs.suite.options.includes('release'));
    assert.deepEqual(checks.jobs.release.needs, ['build', 'verify']);
    assert.equal(checks.jobs.release.if, "github.event_name == 'workflow_dispatch' && inputs.suite == 'release'");
    assert.equal(checks.jobs.release.uses, './.github/workflows/release-prepare.yml');
    assert.equal(checks.jobs.release.with.digest, '${{ needs.build.outputs.digest }}');
    assert.deepEqual(Object.keys(prepare.on), ['workflow_call']);
    assert.deepEqual(prepare.permissions, { contents: 'read' });
    assert.deepEqual(Object.keys(prepare.jobs), ['assemble']);
    const assemble = prepare.jobs.assemble;
    assert.equal(assemble.permissions, undefined);
    assert.equal(assemble.environment, undefined);
    assert.ok(!/secrets\.|publish\b|git push/i.test(JSON.stringify(prepare)));
    assert.equal(assemble.steps.at(-2).run, 'node scripts/release-prepare.js');
    assert.equal(assemble.steps.at(-1).with.name, 'release-candidate');
    for (const step of assemble.steps) {
        assert.equal(step['continue-on-error'], undefined);
        assert.equal(step.if, undefined);
        if (step.uses) assert.match(step.uses, /^actions\/[\w-]+@[0-9a-f]{40}$/);
    }
});

test('a candidate cannot change dependencies, downgrade or reuse release notes', () => {
    const { checkVersion, notes } = require('./release-prepare');
    const before = { version: '2.0.0' };
    const after = { version: '2.0.1' };
    const lock = { ...before, packages: { '': before } };
    const next = { ...after, packages: { '': after } };
    assert.equal(checkVersion(before, after, lock, next), '2.0.1');
    assert.throws(() => checkVersion(before, before, lock, lock));
    assert.throws(() => checkVersion(after, before, next, lock));
    assert.throws(() => checkVersion(before, after, lock, { ...next, extra: 'package' }));
    assert.throws(() => checkVersion(before, { ...after, main: 'new.js' }, lock, next));
    const entry = '## [2.0.1]\n* Useful change\n';
    const log = '## [Unreleased]\n' + entry + '\n## [2.0.0]\n* Previous\n';
    assert.equal(notes(log, '2.0.1'), entry);
    assert.throws(() => notes(log, '2.0.2'));
    assert.throws(() => notes(log + entry, '2.0.1'));
    assert.throws(() => notes(log.replace('* Useful change', ''), '2.0.1'));
});

test('release evidence requires the full platform matrix', () => {
    const { validateReports, matrix } = require('./release-prepare');
    assert.deepEqual(matrix, { linux: ['smoke', 'editor', '316', '319', '328'], win32: ['smoke', 'editor', '316'] });
    const dir = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'ct-missing-'));
    try {
        assert.throws(() => validateReports(dir, {}), /host-smoke-ubuntu-latest/);
    } finally {
        fs.rmdirSync(dir);
    }
});

function verifyPromotion(all) {
    const checks = all['.github/workflows/pr.yml'];
    const publish = all['.github/workflows/publish.yml'];
    const { rehearse } = checks.jobs;
    assert.deepEqual(Object.keys(checks.jobs), ['rehearse', 'build', 'host', 'verify', 'release']);
    assert.equal(rehearse.if, "github.event_name == 'workflow_dispatch' && inputs.suite == 'rehearse'");
    const read = { contents: 'read', actions: 'read' };
    assert.deepEqual(rehearse.permissions, read);
    assert.equal(rehearse.needs, undefined);
    assert.deepEqual(rehearse.steps.slice(3).map(s => s.run), [
        'node --test scripts/promotion/synthetic.js', 'node scripts/promotion/verify.js rehearse'
    ]);
    for (const [name, workflow] of Object.entries(all)) {
        if (name === '.github/workflows/publish.yml') continue;
        assert.deepEqual(workflow.permissions, { contents: 'read' });
        for (const job of Object.values(workflow.jobs)) {
            assert.equal(job.environment, undefined);
            if (job !== rehearse && job.permissions) assert.deepEqual(job.permissions, { contents: 'read' });
        }
        assert.doesNotMatch(JSON.stringify(workflow), /deliver\.js|publish\.yml|id-token|secrets\.|git push/);
    }
    assert.deepEqual(Object.keys(publish.on), ['workflow_dispatch']);
    assert.deepEqual(Object.keys(publish.on.workflow_dispatch.inputs), ['operation', 'version', 'run', 'artifact']);
    assert.deepEqual(publish.permissions, {});
    assert.deepEqual(publish.concurrency, { group: 'comment-translate-production', 'cancel-in-progress': false });
    const { operation } = publish.on.workflow_dispatch.inputs;
    assert.deepEqual(operation.options, ['publish', 'complete-3.1.1', 'recover-3.1.1']);
    assert.equal(operation.default, 'publish');
    assert.equal(operation.type, 'choice');
    assert.match(operation.description, /no effective receipt, nothing pending and permission to resubmit/);
    const { preflight, marketplace, reconcile, release } = publish.jobs;
    assert.equal(reconcile.needs, 'preflight');
    assert.equal(reconcile.environment, 'production');
    assert.deepEqual(reconcile.permissions, read);
    assert.equal(reconcile.steps.at(-1).run, 'node scripts/promotion/verify.js reconcile');
    assert.ok(checks.jobs.build.steps.some(step => step.run?.endsWith(
        'node --test scripts/promotion/synthetic.js scripts/promotion/tools/offline.js\n') && !step.if));
    assert.deepEqual(Object.keys(publish.jobs), ['preflight', 'marketplace', 'reconcile', 'release']);
    assert.deepEqual(preflight.permissions, read);
    assert.equal(preflight.environment, undefined);
    assert.equal(marketplace.needs, 'preflight');
    assert.equal(marketplace.environment, 'production');
    assert.deepEqual(marketplace.permissions, { ...read, 'id-token': 'write' });
    assert.deepEqual(release.needs, ['preflight', 'marketplace', 'reconcile']);
    assert.deepEqual(release.permissions, { contents: 'write', actions: 'read' });
    assert.equal(release.environment, undefined);
    assert.doesNotMatch(JSON.stringify(publish), /secrets\.|pull_request|npm exec|npx |npm run|--skip-duplicate/);
    const owner = "github.event_name == 'workflow_dispatch' && github.repository == 'intellism/vscode-comment-translate' && github.repository_id == '153733322' && github.repository_owner_id == '442894' && github.actor_id == '442894' && github.actor == 'intellism' && github.triggering_actor == 'intellism' && github.ref == 'refs/heads/master' && github.ref_protected && github.workflow_ref == 'intellism/vscode-comment-translate/.github/workflows/publish.yml@refs/heads/master' && github.workflow_sha == github.sha && github.run_attempt == '1'";
    assert.equal(preflight.if, owner);
    const upload = "(inputs.operation == 'publish' || inputs.operation == 'recover-3.1.1')";
    assert.equal(marketplace.if, owner + ' && ' + upload);
    assert.equal(reconcile.if, owner + " && inputs.operation == 'complete-3.1.1'");
    assert.equal(release.if, owner + " && !cancelled() && needs.preflight.result == 'success' && " +
        "((" + upload + " && needs.marketplace.result == 'success' && needs.reconcile.result == 'skipped') || " +
        "(inputs.operation == 'complete-3.1.1' && needs.marketplace.result == 'skipped' && needs.reconcile.result == 'success'))");
    for (const job of [rehearse, preflight, marketplace, reconcile, release]) {
        assert.equal(job['continue-on-error'], undefined);
        for (const step of job.steps) {
            assert.equal(step.if, undefined);
            assert.equal(step['continue-on-error'], undefined);
            if (step.uses) assert.match(step.uses, /^actions\/(checkout|setup-node)@[a-f0-9]{40}$/);
            if (step.run) assert.doesNotMatch(step.run, /\$\{\{/);
        }
        const checkout = job.steps.find(s => s.uses?.startsWith('actions/checkout@'));
        assert.equal(checkout.with.ref, '${{ github.sha }}');
        assert.equal(checkout.with['persist-credentials'], false);
        assert.equal(checkout.with['fetch-depth'], 0);
        assert.equal(checkout.with['sparse-checkout'], '/scripts/promotion/\n/scripts/release-prepare.js\n/scripts/run-host.js\n');
        assert.equal(job.steps.find(s => s.uses?.startsWith('actions/setup-node@')).with['node-version'], '24.13.0');
    }
    assert.equal(preflight.steps.at(-1).run, 'node scripts/promotion/verify.js preflight');
    assert.equal(marketplace.steps.at(-1).run, 'node scripts/promotion/deliver.js marketplace');
    assert.match(marketplace.steps.at(-2).run, /npm ci --prefix scripts\/promotion\/tools --ignore-scripts /);
    assert.equal(release.steps.at(-1).run, 'node scripts/promotion/deliver.js github');
    assert.deepEqual(require('./promotion/tools/package.json').dependencies, {
        '@vscode/vsce': '4.1.1', 'azure-devops-node-api': '12.5.0', 'sax': '2.0.0', 'typed-rest-client': '1.8.11'
    });
}

test('only an approved owner dispatch can leave read-only checks', () => {
    verifyPromotion(workflows);
    for (const change of [
        (r, p) => { r.permissions['id-token'] = 'write'; },
        r => { r.environment = 'production'; },
        r => { r.steps.at(-1).run = 'node scripts/promotion/deliver.js marketplace'; },
        (r, p) => { p.on.push = {}; },
        (r, p) => { p.jobs.preflight.environment = 'production'; },
        (r, p) => { p.jobs.marketplace.if = 'true'; },
        (r, p) => { p.jobs.marketplace.permissions.contents = 'write'; },
        (r, p) => { p.jobs.marketplace.steps[0].with.ref = '${{ inputs.version }}'; },
        (r, p) => { p.jobs.reconcile.permissions['id-token'] = 'write'; },
        (r, p) => { p.jobs.reconcile.environment = undefined; },
        (r, p) => { p.jobs.marketplace.if = p.jobs.reconcile.if; },
        (r, p) => { p.on.workflow_dispatch.inputs.operation.default = 'recover-3.1.1'; },
        (r, p) => { p.on.workflow_dispatch.inputs.operation.options.push('force'); },
        (r, p) => { p.jobs.release.if = 'always()'; },
        (r, p) => { p.jobs.release.permissions['id-token'] = 'write'; },
        (r, p) => { p.jobs.release.needs = 'preflight'; }
    ]) {
        const copy = structuredClone(workflows);
        change(copy['.github/workflows/pr.yml'].jobs.rehearse, copy['.github/workflows/publish.yml']);
        assert.throws(() => verifyPromotion(copy));
    }
});
