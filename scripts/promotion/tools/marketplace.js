'use strict';
// The same Microsoft clients as VSCE, with an update-only transport and no ambient configuration.
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const assert = require('node:assert/strict');
const { readVSIXPackage } = require('@vscode/vsce/out/zip');
const { getOIDCCredential } = require('@vscode/vsce/out/oidc');
const { CIProviderRequestHandler } = require('@vscode/vsce/out/ciProvider');
const { GalleryApi } = require('azure-devops-node-api/GalleryApi');
const { ExtensionQueryFlags } = require('azure-devops-node-api/interfaces/GalleryInterfaces');
const { getBasicHandler } = require('azure-devops-node-api/WebApi');
const { HttpClient } = require('typed-rest-client/HttpClient');
const { failure } = require('../diagnostics');
const { sha, checkMarket } = require('../policy');

const host = 'https://marketplace.visualstudio.com';
const publisher = 'intellsmi', name = 'comment-translate';
const options = { allowRedirects: false, allowRetries: false, socketTimeout: 30000 };

// The SDK otherwise resolves 404 as null and may follow redirects with the original verb.
class GalleryTransport extends HttpClient {
    constructor(handlers, trace) {
        super('node-Gallery-api', handlers, options);
        this.trace = trace;
        this.remaining = ['OPTIONS', 'GET', 'PUT'];
    }

    async request(method, url, data, headers) {
        const route = host + '/_apis/gallery/publishers/' + publisher + '/extensions/' + name;
        const expected = { OPTIONS: host + '/_apis/gallery',
            GET: route + '?flags=' + ExtensionQueryFlags.IncludeVersions, PUT: route };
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
        assert.ok(path.isAbsolute(file) && path.basename(file) === 'comment-translate-' + version + '.vsix');
        const bytes = fs.readFileSync(file);
        assert.equal(sha(bytes), sha256);
        const { manifest, xmlManifest } = await readVSIXPackage(file);
        const identity = xmlManifest.PackageManifest.Metadata[0].Identity[0].$;
        assert.ok(manifest.name === name && manifest.publisher === publisher && manifest.version === version &&
            !manifest.enableProposedApi && !manifest.enabledApiProposals?.length && /^\d+\.\d+\.\d+$/.test(version));
        assert.ok(identity.Id === name && identity.Publisher === publisher && identity.Version === version &&
            !identity.TargetPlatform);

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
        const gallery = new GalleryApi(host, handlers, options);
        gallery.rest.client = new GalleryTransport(handlers, trace);
        const item = await gallery.getExtension(null, publisher, name, undefined, ExtensionQueryFlags.IncludeVersions);
        assert.equal(stage, 'query');
        checkMarket({ version, marketplace }, {
            MoreInfo: { UniqueIdentifierValue: item.publisher.publisherName + '.' + item.extensionName,
                VersionValue: item.versions[0].version },
            Versions: item.versions
        }, 'before-market');

        trace.next('submit');
        const receipt = await gallery.updateExtension({ 'Content-Length': String(bytes.length) },
            Readable.from([bytes]), publisher, name);
        assert.ok(receipt?.publisher?.publisherName === publisher && receipt.extensionName === name);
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
module.exports = { update };
