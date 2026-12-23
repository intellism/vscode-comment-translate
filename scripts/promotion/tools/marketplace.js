'use strict';
// The same Microsoft clients as VSCE, with an update-only transport and no ambient configuration.
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const assert = require('node:assert/strict');
const { readVSIXPackage, readZip } = require('@vscode/vsce/out/zip');
const { Targets } = require('@vscode/vsce/out/package');
const sax = require('sax');
const { getOIDCCredential } = require('@vscode/vsce/out/oidc');
const { CIProviderRequestHandler } = require('@vscode/vsce/out/ciProvider');
const { GalleryApi } = require('azure-devops-node-api/GalleryApi');
const { ExtensionQueryFlags, PublishedExtensionFlags, ExtensionVersionFlags } =
    require('azure-devops-node-api/interfaces/GalleryInterfaces');
const { getBasicHandler } = require('azure-devops-node-api/WebApi');
const { HttpClient } = require('typed-rest-client/HttpClient');
const { failure } = require('../diagnostics');
const { sha, checkMarket } = require('../policy');
const { original, baselineDigest } = require('../recovery');

const host = 'https://marketplace.visualstudio.com';
const publisher = 'intellsmi', name = 'comment-translate';
const options = { allowRedirects: false, allowRetries: false, socketTimeout: 30000 };

// The SDK otherwise resolves 404 as null and may follow redirects with the original verb.
class GalleryTransport extends HttpClient {
    constructor(handlers, trace, flags) {
        super('node-Gallery-api', handlers, options);
        this.trace = trace;
        this.flags = flags;
        this.remaining = ['OPTIONS', 'GET', 'PUT'];
    }

    async request(method, url, data, headers) {
        const route = host + '/_apis/gallery/publishers/' + publisher + '/extensions/' + name;
        const expected = { OPTIONS: host + '/_apis/gallery',
            GET: route + '?flags=' + this.flags, PUT: route };
        assert.equal(method, this.remaining.shift());
        assert.equal(url.toLowerCase(), expected[method].toLowerCase());
        if (method === 'GET') {
            this.trace.next('query');
            // GalleryApi 12.5.0 inserts this literal even without an account token.
            // Only the SDK's OAuth handler should provide authorization.
            assert.equal(headers['X-Market-AccountToken'], 'accountTokenHeader');
            delete headers['X-Market-AccountToken'];
        }
        const response = await super.request(method, url, data, headers);
        this.trace.status(response.message);
        return response;
    }
}

// The SDK's enum conversion silently drops unknown flag names. Inspect the wire values
// on the incident path, using the same SDK, routes and transport for both calls.
class RecoveryGallery extends GalleryApi {
    formatResponse(data) { return data; }
}

function checkPublisherView(item) {
    // This field is absent from the pinned SDK's model. Require it on the wire.
    assert.ok(Object.hasOwn(item, 'versionsTruncated') && item.versionsTruncated === false);
    assert.ok(item.publisher.publisherName === publisher && item.extensionName === name);
    const { Public, Validated, MultiVersion } = PublishedExtensionFlags;
    if (typeof item.flags === 'string') {
        const flags = item.flags.toLowerCase().split(',').map(s => s.trim()).sort().join(',');
        assert.ok(['public,validated', 'multiversion,public,validated'].includes(flags));
    } else {
        assert.ok([Public | Validated, Public | Validated | MultiVersion].includes(item.flags));
    }
    assert.ok(['false', 'False'].includes(item.presentInConflictList));
    const seen = new Set();
    for (const entry of item.versions) {
        assert.ok(entry.flags === ExtensionVersionFlags.Validated ||
            (typeof entry.flags === 'string' && entry.flags.toLowerCase() === 'validated'));
        assert.ok(entry.validationResultMessage == null || entry.validationResultMessage === '');
        assert.ok(entry.targetPlatform == null || Targets.has(entry.targetPlatform));
        const key = entry.version + '/' + (entry.targetPlatform ?? '');
        assert.ok(!seen.has(key));
        seen.add(key);
    }
    const baseline = item.versions.filter(entry => entry.version === '3.1.0');
    assert.ok(baseline.length === 1 && baseline[0].targetPlatform == null);
    const properties = baseline[0].properties;
    assert.ok(Array.isArray(properties) && properties.length > 0);
    const keys = new Set();
    for (const { key, value } of properties) {
        assert.ok(typeof key === 'string' && key && typeof value === 'string');
        const id = key.toLowerCase();
        assert.ok(id !== 'microsoft.visualstudio.code.prerelease' && !keys.has(id));
        keys.add(id);
        if (id === 'microsoft.visualstudio.code.engine') assert.equal(value, '^1.92.0');
        if (id === 'microsoft.visualstudio.services.vsixsha256') assert.equal(value, baselineDigest);
    }
    assert.ok(keys.has('microsoft.visualstudio.code.engine'));
}

// VSCE's XML object can omit trailing roots. Check the entire document before using that object.
async function readStablePackage(file, version, sha256) {
    assert.ok(path.isAbsolute(file) && path.basename(file) === 'comment-translate-' + version + '.vsix');
    const bytes = fs.readFileSync(file);
    assert.equal(sha(bytes), sha256);
    const entries = [];
    const files = await readZip(file, key => {
        if (key === 'extension.vsixmanifest' || key === 'extension/package.json') entries.push(key);
        return key === 'extension.vsixmanifest';
    });
    assert.deepEqual(entries.sort(), ['extension.vsixmanifest', 'extension/package.json']);
    const parser = sax.parser(true, { strictEntities: true });
    const stack = [], ids = new Set();
    const parents = new Map([['PackageManifest', undefined], ['Metadata', 'PackageManifest'],
        ['Identity', 'Metadata'], ['Properties', 'Metadata'], ['Property', 'Properties']]);
    const singletons = new Set();
    parser.onerror = parser.ondoctype = () => assert.fail('Invalid XML');
    parser.onopentag = ({ name: tag, attributes }) => {
        const parent = stack.at(-1);
        assert.match(tag, /^[A-Za-z][A-Za-z0-9]*$/);
        if (!parent) assert.equal(tag, 'PackageManifest');
        if (parent === 'Properties') assert.equal(tag, 'Property');
        assert.ok(parent !== 'Identity' && parent !== 'Property');
        if (tag === 'PackageManifest') {
            assert.equal(attributes.xmlns, 'http://schemas.microsoft.com/developer/vsx-schema/2011');
        } else {
            assert.ok(!Object.hasOwn(attributes, 'xmlns'));
        }
        if (parents.has(tag)) {
            assert.equal(parent, parents.get(tag));
            if (tag === 'Property') {
                assert.deepEqual(Object.keys(attributes).sort(), ['Id', 'Value']);
                assert.match(attributes.Id, /^[A-Za-z0-9_.-]+$/);
                const key = attributes.Id.toLowerCase();
                assert.ok(key !== 'microsoft.visualstudio.code.prerelease' && !ids.has(key));
                ids.add(key);
            } else {
                assert.ok(!singletons.has(tag));
                singletons.add(tag);
                if (tag === 'Metadata' || tag === 'Properties') assert.equal(Object.keys(attributes).length, 0);
                if (tag === 'Identity') assert.ok(Object.keys(attributes).every(k =>
                    ['Id', 'Publisher', 'Version', 'Language'].includes(k)));
            }
        } else {
            assert.doesNotMatch(tag, /^(PackageManifest|Metadata|Identity|Properties|Property)$/i);
        }
        stack.push(tag);
    };
    parser.onclosetag = () => stack.pop();
    parser.ontext = parser.oncdata = text => {
        if (parents.has(stack.at(-1))) assert.equal(text.trim(), '');
    };
    parser.write(new TextDecoder('utf-8', { fatal: true }).decode(files.get('extension.vsixmanifest'))).close();
    assert.ok(singletons.size === parents.size - 1 && ids.size > 0 && !stack.length);

    const { manifest, xmlManifest } = await readVSIXPackage(file);
    const identity = xmlManifest.PackageManifest.Metadata[0].Identity[0].$;
    assert.ok(manifest.name === name && manifest.publisher === publisher && manifest.version === version &&
        !manifest.enableProposedApi && !manifest.enabledApiProposals?.length && /^\d+\.\d+\.\d+$/.test(version));
    assert.ok(identity.Id === name && identity.Publisher === publisher && identity.Version === version &&
        !identity.TargetPlatform);
    return bytes;
}

async function update([file, version, marketplace, sha256], emit) {
    let stage, started, http, transportFailure;
    const record = state => emit([stage, state, http, Math.floor(performance.now() - started)].join(' '));
    const trace = {
        next(next) {
            if (stage) record('ok');
            stage = next;
            http = 0;
            started = performance.now();
            record('start');
        },
        status(message) {
            http = message.statusCode;
            if (!Number.isInteger(http) || http < 200 || http >= 300) {
                message.destroy();
                throw Object.assign(new Error(), { statusCode: http });
            }
        }
    };
    try {
        trace.next('package');
        // The parent binds the version, archive and digest before invoking this child.
        const recovery = version === original.version;
        if (recovery) assert.equal(marketplace, '3.1.0');
        const bytes = await readStablePackage(file, version, sha256);

        trace.next('oidc');
        const client = new HttpClient('vsce', [], options);
        const calls = ['GET', 'POST'];
        const credential = await getOIDCCredential(publisher, {
            marketplaceUrl: host,
            async request(url, init) {
                assert.equal(init.method, calls.shift());
                if (init.method === 'POST') {
                    assert.equal(stage, 'oidc');
                    trace.next('exchange');
                    assert.equal(url, host + '/_apis/gallery/token?api-version=7.2-preview.1');
                } else {
                    assert.ok(stage === 'oidc' && init.method === 'GET' && new URL(url).protocol === 'https:');
                }
                // VSCE wraps request failures with server text. Preserve only the class here.
                try {
                    const response = await client.request(init.method, url, init.body, init.headers);
                    trace.status(response.message);
                    return { statusCode: http, readBody: () => response.readBody() };
                } catch (error) {
                    transportFailure = failure(error);
                    throw error;
                }
            }
        });
        assert.equal(calls.length, 0);
        trace.next('discovery');
        const handlers = [getBasicHandler('OAuth', credential, false), new CIProviderRequestHandler()];
        const Client = recovery ? RecoveryGallery : GalleryApi;
        const flags = ExtensionQueryFlags.IncludeVersions | (recovery ?
            ExtensionQueryFlags.IncludeNameConflictInfo | ExtensionQueryFlags.IncludeVersionProperties : 0);
        const gallery = new Client(host, handlers, options);
        gallery.rest.client = new GalleryTransport(handlers, trace, flags);
        const item = await gallery.getExtension(null, publisher, name, undefined, flags);
        assert.equal(stage, 'query');
        checkMarket({ version, marketplace }, {
            MoreInfo: { UniqueIdentifierValue: item.publisher.publisherName + '.' + item.extensionName,
                VersionValue: item.versions[0].version },
            Versions: item.versions
        }, 'before-market');
        if (recovery) checkPublisherView(item);

        trace.next('submit');
        const receipt = await gallery.updateExtension({ 'Content-Length': String(bytes.length) },
            Readable.from([bytes]), publisher, name);
        assert.ok(receipt?.publisher?.publisherName === publisher && receipt.extensionName === name &&
            Array.isArray(receipt.versions) && receipt.versions[0]?.version === version &&
            receipt.versions.filter(entry => entry.version === version).length === 1);
        if (recovery) {
            const target = receipt.versions[0];
            assert.ok(target.targetPlatform == null &&
                (target.validationResultMessage == null || target.validationResultMessage === ''));
        }
        trace.next('accepted');
        record('ok');
        return 0;
    } catch (error) {
        record(transportFailure || failure(error));
        return 1;
    }
}

if (require.main === module) {
    update(process.argv.slice(2), line => fs.writeSync(3, line + '\n')).then(code => { process.exitCode = code; });
}
module.exports = { readStablePackage, update };
