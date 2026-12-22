'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { fence, inline, translate, checkFence, checkInline, checkLoads } = require('./cases');

const cld3Digest = 'fbbc082e3b310b7e25749866ab47e4537f653a85c8d0957bb38a90a150e76641';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function driveLetter(value) {
    return value.replace(/^[a-z](?=:[\\/])/, letter => letter.toUpperCase());
}

function realPath(file) {
    const resolved = fs.realpathSync(file);
    return process.platform === 'win32' ? driveLetter(resolved) : resolved;
}

function paragraphs(round) {
    return Array.from({ length: round === 'smoke' ? 1 : 64 }, (_, i) =>
        'Read the full description for the ' + round + ' sample number ' + (101 + i) + '.');
}

function source(name, text) {
    return { name, sha256: digest(text), eol: text.includes('\r\n') ? 'CRLF' : 'LF', unchanged: true };
}

// Run in the parent against the trusted driver, before accepting a host outcome.
function classify(record, config) {
    const { phase, runId, desktop, id, version, entrySha256 } = config;
    assert.equal(record?.runId, runId, 'missing or stale host result');
    assert.equal(record.phase, phase);
    assert.equal(record.host, desktop);
    assert.ok(!record.error && record.installed.active === true);
    const directory = realPath(record.installed.path);
    assert.equal(path.dirname(directory), realPath(config.extensions));
    assert.equal(record.installed.id, id);
    assert.equal(record.installed.version, version);
    assert.equal(record.installed.entrySha256, entrySha256);
    const entry = path.join(directory, 'dist', 'extension.js');
    assert.equal(realPath(entry), entry);
    assert.equal(digest(fs.readFileSync(entry)), entrySha256);
    for (const command of ['commentTranslate.openMarkdownTranslatePreview', 'commentTranslate.select']) {
        assert.ok(record.commands.includes(command));
    }
    const sources = [];
    const requests = [];
    let regression = null;
    if (phase === 'smoke' || phase === '328') {
        sources.push(source('hover.txt', 'Test\n'));
        const rounds = phase === '328' ? ['cold', 'warm'] : ['smoke'];
        assert.deepEqual(record.hover.map(h => h.round), rounds);
        for (const hover of record.hover) {
            const lines = paragraphs(hover.round);
            requests.push(lines.join('\n'));
            assert.equal(hover.translated, lines.length);
            const translated = hover.values.flatMap(value =>
                value.match(/LOCAL Read the full description for the \w+ sample number \d+\./g) || []);
            assert.deepEqual(translated, lines.map(line => 'LOCAL ' + line));
        }
        if (phase === '328') {
            const [cold, warm] = record.hover.map(h => h.initializations);
            assert.ok(Number.isInteger(cold) && cold <= 64);
            assert.deepEqual(record.wasm, {
                sha256: cld3Digest, starts: cold, completed: cold, beforeFirstCompletion: cold
            });
            regression = checkLoads(cold, warm);
        }
    }
    if (phase === 'editor') {
        require('./editor').verify(record, source);
        assert.equal(record.code, 'PASS');
        return record.code;
    }
    if (phase !== '328') {
        const view = record.preview;
        const isInline = phase === '319';
        sources.push(source('preview.md', (isInline ? inline : fence).join(phase === '316' ? '\r\n' : '\n')));
        assert.match(view.uri, /^translated-markdown:\/\/preview\/.+\/preview\.md\?/);
        regression = isInline ? checkInline(view) : checkFence(view, phase === '316');
        requests.push(...view.requests);
        // The fixed parser emits LF. Only the known leaking baseline retains CRLF.
        const raw = regression === 'REGRESSION_316_CRLF_FENCE' ? view.final.replace(/\n/g, '\r\n') : view.final;
        assert.equal(view.rawSha256, digest(raw), 'unexpected virtual file bytes or line endings');
        if (isInline || config.capture) {
            assert.equal(view.rendered.text.replace(/\r\n/g, '\n').trimEnd(), view.final);
        }
        if (config.capture) {
            assert.equal(view.screenshot, 'preview.png');
            assert.ok(fs.lstatSync(config.capture.output).isFile());
            const png = fs.readFileSync(config.capture.output);
            assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
            assert.ok(png.readUInt32BE(16) > 0 && png.readUInt32BE(20) > 0);
        }
    }
    assert.deepEqual(record.sources, sources);
    assert.deepEqual(record.requests.map(r => r.text), requests);
    for (const request of record.requests) {
        assert.equal(request.to, 'zh-CN');
        assert.equal(request.response, translate(request.text));
    }
    assert.equal(record.code, regression || 'PASS');
    return record.code;
}

module.exports = { classify, cld3Digest, paragraphs, driveLetter, realPath };
