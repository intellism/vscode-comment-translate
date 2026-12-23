'use strict';
// Test process only. No socket, real identity, filesystem write, CLI executable or endpoint.
// The parent starts Node with a fresh environment and synthetic package in an empty directory.
const { Writable, Readable } = require('node:stream');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { sha } = require('../policy');
const [mode, fault, file] = process.argv.slice(2);
const sentinel = 'DO_NOT_COPY_fake_secret';
const trace = event => fs.writeSync(4, event + '\n');
const blocked = () => { trace('blocked'); throw new Error(sentinel); };
require('node:net').Socket.prototype.connect = blocked;
require('node:http').request = blocked;
require('node:tls').connect = blocked;
const actions = 'https://runner.invalid/id';
const legacy = mode === 'legacy';
const recovering = mode === 'recover';
const version = recovering ? '3.1.1' : '4.2.1';
const previous = recovering ? '3.1.0' : '4.2.0';
const gallery = legacy ? 'https://gallery.invalid' : 'https://marketplace.visualstudio.com';
const routes = [
    ['e11ea35a-16fe-4b80-ab11-c4cab88a0966', 'publishers/{publisherName}/extensions/{extensionName}/{version}'],
    ['a41192c8-9525-4b58-bc86-179fa549d80d', 'extensions']
].map(([id, path]) => ({ id, area: 'gallery', resourceName: 'extensions',
    routeTemplate: '_apis/{area}/' + path, releasedVersion: '7.2', maxVersion: '7.2', resourceVersion: 2 }));
const item = { publisher: { publisherName: 'intellsmi' }, extensionName: 'comment-translate',
    versions: [{ version: previous }] };
function publisherView() {
    const baseline = { version: previous, flags: 'validated', targetPlatform: null,
        properties: [{ key: 'Microsoft.VisualStudio.Code.Engine', value: '^1.92.0' }] };
    const older = { version: '3.0.0', flags: 1, targetPlatform: 'linux-x64' };
    const view = { ...item, flags: 'validated, public, multiVersion', presentInConflictList: 'False', versionsTruncated: false,
        versions: [baseline, older] };
    switch (fault) {
        case 'numeric': view.flags = 260; delete baseline.targetPlatform; break;
        case 'truncated': view.versionsTruncated = true; break;
        case 'missing-truncation': delete view.versionsTruncated; break;
        case 'string-truncation': view.versionsTruncated = 'false'; break;
        case 'numeric-truncation': view.versionsTruncated = 0; break;
        case 'null-truncation': view.versionsTruncated = null; break;
        case 'pending': older.flags = 'none'; break;
        case 'missing-flags': delete older.flags; break;
        case 'unknown-flag': older.flags += ',future'; break;
        case 'rejected': older.validationResultMessage = sentinel; break;
        case 'locked': view.flags += ', locked'; break;
        case 'unpublished': view.flags = 260 | 4096; break;
        case 'missing-conflict': delete view.presentInConflictList; break;
        case 'conflict': view.presentInConflictList = 'true'; break;
        case 'bad-platform': older.targetPlatform = 'unknown'; break;
        case 'platform-target': older.version = version; break;
        case 'existing': view.versions.push({ ...baseline, version }); break;
        case 'platform-baseline': baseline.targetPlatform = 'web'; break;
        case 'duplicate-baseline': view.versions.push(baseline); break;
        case 'missing-properties': delete baseline.properties; break;
        case 'prerelease': baseline.properties.push({ key: 'Microsoft.VisualStudio.Code.PreRelease', value: 'true' }); break;
        case 'bad-digest': baseline.properties.push({ key: 'Microsoft.VisualStudio.Services.VsixSha256', value: '0'.repeat(64) }); break;
        case 'wrong-owner': view.publisher = { publisherName: 'other' }; break;
    }
    return view;
}
const bytes = fs.readFileSync(file);
const oidc = sentinel + '-oidc', session = sentinel + '-session';
let submitted = false;

function respond(method, url, headers, body) {
    const header = key => headers[Object.keys(headers).find(k => k.toLowerCase() === key)];
    const auth = header('authorization');
    if (method === 'GET' && url === actions + '?audience=marketplace.visualstudio.com') {
        assert.equal(auth, 'Bearer ' + sentinel);
        trace('oidc');
        return fault === 'oidc' ? [401, sentinel] : [200, { value: oidc }];
    }
    if (method === 'POST' && url === gallery + '/_apis/gallery/token?api-version=7.2-preview.1') {
        assert.equal(auth, 'FederatedToken ' + oidc);
        assert.deepEqual(JSON.parse(body), { publisherName: 'intellsmi' });
        trace('exchange');
        if (fault === 'exchange') return [403, { message: sentinel }];
        if (fault === 'exchange-redirect') return [307, sentinel];
        if (fault === 'empty') return [200, {}];
        return [200, { credential: session }];
    }
    assert.equal(auth, 'Basic ' + Buffer.from('OAuth:' + session).toString('base64'));
    assert.equal(header('x-market-ci-provider'), 'github-actions');
    if (method === 'OPTIONS') {
        trace('discovery');
        return [200, { value: fault === 'discovery' ? [] : routes }];
    }
    if (method === 'GET') {
        assert.equal(new URL(url).search, recovering ? '?flags=32785' : '?flags=1');
        trace('query');
        assert.equal(header('x-market-accounttoken'), legacy ? 'accountTokenHeader' : undefined);
        if (fault === 'header' && header('x-market-accounttoken')) return [401, sentinel];
        if (fault === 'query') return [403, sentinel];
        if (fault === 'missing') return [404, ''];
        if (fault === 'broken') return [200, 'not-json'];
        if (fault === 'duplicate') return [200, { ...item, versions: [{ version: '4.2.1' }, ...item.versions] }];
        if (fault === 'wrong') return [200, { ...item, extensionName: 'other' }];
        return [200, recovering ? publisherView() : item];
    }
    assert.deepEqual(body, bytes);
    if (!legacy) assert.equal(header('content-length'), String(bytes.length));
    trace(method);
    submitted = true;
    if (fault === 'redirect') return [307, sentinel];
    if (fault === 'submit') return [409, { message: sentinel }];
    if (fault === 'ambiguous') return [200, {}];
    if (fault === 'wrong-receipt') return [200, item];
    if (fault === 'duplicate-receipt') return [200, { ...item, versions: Array(2).fill({ version: '4.2.1' }) }];
    if (fault === 'timeout') throw Object.assign(new Error(sentinel), { code: 'ETIMEDOUT' });
    if (fault === 'reset') throw Object.assign(new Error(sentinel), { code: 'ECONNRESET' });
    if (fault === 'failed-receipt') return [200, { ...item, versions: [{ version, validationResultMessage: sentinel }] }];
    return [200, { ...item, versions: [{ version }] }];
}

global.fetch = async (url, init) => {
    const [status, body] = respond(init.method, url, init.headers, init.body);
    return new Response(JSON.stringify(body), { status });
};
require('node:https').request = (options, callback) => {
    if (submitted) {
        trace('repeat-' + options.method);
        throw new Error(sentinel);
    }
    const chunks = [];
    let onTimeout;
    const req = new Writable({
        write(chunk, _, done) { chunks.push(chunk); done(); },
        final(done) {
            try {
                const [statusCode, body] = respond(options.method, 'https://' + options.host + options.path,
                    options.headers, Buffer.concat(chunks));
                if (fault === 'client-timeout' && options.method === 'PUT') {
                    onTimeout(); // Exercise typed-rest-client's own Error without a code.
                    return done();
                }
                const content = typeof body === 'string' ? body : JSON.stringify(body);
                const msg = Readable.from([Buffer.from(content)]);
                callback(Object.assign(msg, { statusCode, headers: { location: gallery + '/redirect' } }));
                done();
            } catch (error) { done(error); }
        }
    });
    req.setTimeout = (_, callback) => { onTimeout = callback; return req; };
    return req;
};

// All I/O is sealed before loading the locked entry point. Never delegate to a shell.
process.env.GITHUB_ACTIONS = 'true';
process.env.ACTIONS_ID_TOKEN_REQUEST_URL = actions;
process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN = sentinel;
if (legacy) {
    process.env.VSCE_MARKETPLACE_URL = gallery;
    const cli = require.resolve('@vscode/vsce/out/main');
    require(cli)([process.execPath, 'vsce', 'publish', '--oidc', '--packagePath', file]);
} else {
    const { update } = require('./marketplace');
    update([file, version, previous, sha(bytes)], line => fs.writeSync(3, line + '\n'))
        .then(code => { process.exitCode = code; });
}
