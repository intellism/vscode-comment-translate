'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync, execFileSync } = require('node:child_process');
const { publisherResult } = require('../diagnostics');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-simulation-'));
const home = path.join(root, 'empty');
const file = path.join(root, 'comment-translate-4.2.1.vsix');
before(() => {
    fs.mkdirSync(home);
    execFileSync('python3', ['-I', '-c', [
        'import json,sys,zipfile',
        'with zipfile.ZipFile(sys.argv[1], "w") as z:',
        '    z.writestr("extension/package.json", json.dumps(dict(name="comment-translate",publisher="intellsmi",version="4.2.1",engines=dict(vscode="^1.92.0"))))',
        '    z.writestr("extension.vsixmanifest", \'<PackageManifest><Metadata><Identity Publisher="intellsmi" Id="comment-translate" Version="4.2.1"/></Metadata></PackageManifest>\')'
    ].join('\n'), file]);
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

const reads = 'oidc exchange discovery query';
for (const [fault, events, label] of [
    ['success', reads + ' PUT', 'accepted ok'],
    ['header', reads + ' PUT', 'accepted ok'],
    ['oidc', 'oidc', 'oidc http HTTP 401'],
    ['exchange', 'oidc exchange', 'exchange http HTTP 403'],
    ['exchange-redirect', 'oidc exchange', 'exchange http HTTP 307'],
    ['empty', 'oidc exchange', 'exchange unknown'],
    ['discovery', 'oidc exchange discovery', 'discovery unknown'],
    ['query', reads, 'query http HTTP 403'],
    ['missing', reads, 'query http HTTP 404'],
    ['broken', reads, 'query invalid'],
    ['wrong', reads, 'query invalid'],
    ['duplicate', reads, 'query invalid'],
    ['submit', reads + ' PUT', 'submit conflict HTTP 409'],
    ['redirect', reads + ' PUT', 'submit http HTTP 307'],
    ['ambiguous', reads + ' PUT', 'submit invalid'],
    ['reset', reads + ' PUT', 'submit network'],
    ['timeout', reads + ' PUT', 'submit timeout']
]) {
    test('locked publisher offline: ' + fault, () => {
        const result = simulate('guarded', fault);
        const lines = [];
        const report = () => publisherResult(result, 0, (...args) => lines.push(args.join(' ')));
        if (label === 'accepted ok') report();
        else assert.throws(report, /Publisher stopped/);
        assert.equal(readTrace(result), events);
        assert.doesNotMatch(lines.join('\n'), /DO_NOT_COPY|https?:|::error|Bearer|FederatedToken/);
        assert.match(lines.join('\n'), new RegExp(label));
        console.log('SIMULATED', fault, events, label);
    });
}
for (const [fault, expected] of [
    ['success', reads + ' PUT'],
    ['header', reads],
    ['missing', reads + ' POST'],
    ['redirect', reads + ' PUT repeat-PUT']
]) {
    test('VSCE 4.1.1 original parser with mock transport: ' + fault, () => {
        const result = simulate('legacy', fault);
        assert.equal(readTrace(result), expected);
        assert.equal(result.status, ['header', 'redirect'].includes(fault) ? 1 : 0);
        console.log('SIMULATED original', fault, expected);
    });
}
function readTrace(result) {
    return result.output[4].toString().trim().split('\n').join(' ');
}
function simulate(mode, fault) {
    const result = spawnSync(process.execPath, [
        '--permission', '--allow-fs-read=' + path.resolve(__dirname, '..', '..'), '--allow-fs-read=' + root,
        path.join(__dirname, 'fake-runner.js'), mode, fault, file
    ], { cwd: home, env: { HOME: home, CI: 'true' }, timeout: 15000,
        stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    assert.equal(result.signal, null);
    assert.equal(result.error, undefined);
    return result;
}
