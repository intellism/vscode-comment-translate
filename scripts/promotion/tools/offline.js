'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync, execFileSync } = require('node:child_process');
const { publisherResult } = require('../diagnostics');
const { sha } = require('../policy');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-simulation-'));
const home = path.join(root, 'empty');
const filename = 'comment-translate-4.2.1.vsix';
const identity = '<Identity Publisher="intellsmi" Id="comment-translate" Version="4.2.1"/>';
const engine = '<Property Id="Microsoft.VisualStudio.Code.Engine" Value="^1.92.0"/>';
const marker = '<Property Id="Microsoft.VisualStudio.Code.PreRelease" Value="true"/>';
const properties = body => '<Properties>' + body + '</Properties>';
const metadata = body => '<Metadata>' + identity + body + '</Metadata>';
const manifest = body => '<PackageManifest xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">' +
    body + '</PackageManifest>';
const stable = manifest(metadata(properties(engine)));
let file, recoveryFile;
before(() => {
    fs.mkdirSync(home);
    file = fixture(stable);
    recoveryFile = fixture(stable.replace('4.2.1', '3.1.1'), '3.1.1');
});
function fixture(xml, version = '4.2.1') {
    const vsix = path.join(fs.mkdtempSync(path.join(root, 'case-')), 'comment-translate-' + version + '.vsix');
    execFileSync('python3', ['-I', '-c', [
        'import json,sys,zipfile,os',
        'def add(name, data):',
        '    entry = zipfile.ZipInfo(name)',
        '    entry.external_attr = 0o100644 << 16',
        '    z.writestr(entry, data)',
        'with zipfile.ZipFile(sys.argv[1], "w") as z:',
        '    add("extension/package.json", json.dumps(dict(name="comment-translate",publisher="intellsmi",version=sys.argv[3],engines=dict(vscode="^1.92.0"))))',
        '    add("extension.vsixmanifest", sys.argv[2])',
        '    add("extension/changelog.md", "notes")',
        '    add("extension/dist/extension.js", "")',
        'with zipfile.ZipFile(sys.argv[1] + ".zip", "w") as z:',
        '    z.write(sys.argv[1], os.path.basename(sys.argv[1]))'
    ].join('\n'), vsix, xml, version]);
    return vsix;
}
after(() => fs.rmSync(root, { recursive: true, force: true }));

const reads = 'oidc exchange discovery query';
for (const [fault, events, label] of [
    ['success', reads + ' PUT', 'accepted ok'],
    ['numeric', reads + ' PUT', 'accepted ok'],
    ['query', reads, 'query http HTTP 403'],
    ['missing', reads, 'query http HTTP 404'],
    ...['truncated', 'missing-truncation', 'string-truncation', 'numeric-truncation', 'null-truncation',
        'pending', 'missing-flags', 'unknown-flag', 'rejected', 'locked', 'unpublished', 'missing-conflict',
        'conflict', 'bad-platform', 'platform-target', 'existing', 'platform-baseline', 'duplicate-baseline',
        'missing-properties', 'prerelease', 'bad-digest', 'wrong-owner', 'wrong', 'broken']
        .map(fault => [fault, reads, 'query invalid']),
    ['submit', reads + ' PUT', 'submit conflict HTTP 409'],
    ['redirect', reads + ' PUT', 'submit http HTTP 307'],
    ['client-timeout', reads + ' PUT', 'submit timeout'],
    ['reset', reads + ' PUT', 'submit network'],
    ['failed-receipt', reads + ' PUT', 'submit invalid HTTP 200'],
    ['wrong-receipt', reads + ' PUT', 'submit invalid HTTP 200']
]) {
    test('3.1.1 recovery with locked SDK: ' + fault, () => {
        const result = simulate('recover', fault, recoveryFile);
        const lines = [];
        const report = () => publisherResult(result, 0, (...args) => lines.push(args.join(' ')));
        assert.equal(readTrace(result), events);
        if (label === 'accepted ok') report();
        else assert.throws(report, /Publisher stopped/);
        assert.match(lines.join('\n'), new RegExp(label));
        assert.doesNotMatch(lines.join('\n'), /DO_NOT_COPY|https?:|::error|Bearer|FederatedToken/);
        console.log('SIMULATED recovery', fault, events, label);
    });
}
for (const [name, xml] of [
    ['stable', stable],
    ['prerelease', manifest(metadata(properties(engine + marker)))],
    ['duplicate prerelease', manifest(metadata(properties(marker + engine + marker)))],
    ['false marker', manifest(metadata(properties(engine + marker.replace('true', 'false'))))],
    ['case variant', manifest(metadata(properties(engine + marker.replace('PreRelease', 'prerelease'))))],
    ['encoded marker', manifest(metadata(properties(engine + marker.replace('PreRelease', 'Pre&#82;elease'))))],
    ['second group', manifest(metadata(properties(engine) + properties(marker)))],
    ['second metadata', manifest(metadata(properties(engine)) + metadata(properties(marker)))],
    ['second identity', manifest(metadata(identity + properties(engine)))],
    ['duplicate ID', manifest(metadata(properties(engine + engine)))],
    ['missing ID', manifest(metadata(properties(engine + '<Property Value="true"/>')))],
    ['missing value', manifest(metadata(properties(engine + '<Property Id="Other"/>')))],
    ['duplicate attribute', stable.replace('Id="Microsoft', 'Id="Other" Id="Microsoft')],
    ['foreign property', manifest(metadata(properties(engine + marker.replace('Property', 'Property xmlns="urn:other"'))))],
    ['misplaced property', manifest(metadata(properties(engine) + marker))],
    ['invalid child', manifest(metadata(properties(engine + '<Other/>')))],
    ['empty properties', manifest(metadata(properties('')))],
    ['property with body', stable.replace('Value="^1.92.0"/>', 'Value="^1.92.0">text</Property>')],
    ['doctype', '<!DOCTYPE PackageManifest>' + stable],
    ['missing properties', manifest(metadata(''))],
    ['multiple roots', stable + manifest(metadata(properties(marker)))]
]) {
    test('independent archive and publisher checks: ' + name, () => {
        const vsix = fixture(xml);
        const pin = { version: '4.2.1', sha256: sha(fs.readFileSync(vsix)) };
        const archive = spawnSync('python3', ['-I', path.resolve(__dirname, '../archive.py'),
            path.join(path.dirname(vsix), 'extract'), JSON.stringify(pin), JSON.stringify([filename])], {
            input: fs.readFileSync(vsix + '.zip')
        });
        // Independently invoke the actual adapter even if the archive gate already refused it.
        const result = simulate('guarded', 'success', vsix);
        const good = name === 'stable';
        const events = readTrace(result);
        assert.deepEqual([archive.status, result.status, events], good ? [0, 0, reads + ' PUT'] : [1, 1, '']);
        if (!good) {
            assert.match(archive.stderr.toString(), /ValueError: VSIX|ParseError:/);
            assert.match(result.output[3].toString(), /^package start 0 \d+\npackage invalid 0 \d+\n$/);
            console.log('SIMULATED', name, 'archive=refused adapter=refused identity=0 submissions=0');
        }
    });
}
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
    ['wrong-receipt', reads + ' PUT', 'submit invalid HTTP 200'],
    ['duplicate-receipt', reads + ' PUT', 'submit invalid HTTP 200'],
    ['client-timeout', reads + ' PUT', 'submit timeout HTTP 0'],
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
        if (label.startsWith('submit ')) {
            assert.equal(result.status, 1);
            assert.match(lines.join('\n'), /Submission unconfirmed/);
            assert.doesNotMatch(lines.join('\n'), /accepted|_apis/);
        }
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
function simulate(mode, fault, vsix = file) {
    const result = spawnSync(process.execPath, [
        '--permission', '--allow-fs-read=' + path.resolve(__dirname, '..', '..'), '--allow-fs-read=' + root,
        path.join(__dirname, 'fake-runner.js'), mode, fault, vsix
    ], { cwd: home, env: { HOME: home, CI: 'true' }, timeout: 15000,
        stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    assert.equal(result.signal, null);
    assert.equal(result.error, undefined);
    return result;
}
