'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const vscode = require('vscode');
const { commands, workspace, window, languages } = vscode;
const { fence, inline, checkFence, checkInline, checkLoads } = require('./cases');
const { realPath, cld3Digest, paragraphs } = require('./evidence');
const previewCommand = 'commentTranslate.openMarkdownTranslatePreview';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const lf = text => text.replace(/\r\n?/g, '\n');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(description, read) {
    const end = Date.now() + 30000;
    do {
        const value = read();
        if (value) return value;
        await delay(40);
    } while (Date.now() < end);
    throw new Error('Timeout waiting for ' + description);
}

async function installed(config, record) {
    const extension = vscode.extensions.getExtension(config.id);
    assert.ok(extension && extension.id === config.id, 'installed extension not found');
    const directory = realPath(extension.extensionPath);
    assert.equal(path.dirname(directory), realPath(config.extensions));
    const entry = path.join(directory, 'dist', 'extension.js');
    assert.equal(realPath(entry), entry);
    const manifest = extension.packageJSON;
    record.installed = {
        id: extension.id, path: directory, version: manifest.version, entrySha256: digest(fs.readFileSync(entry))
    };
    assert.equal(manifest.version, config.version);
    assert.equal(record.installed.entrySha256, config.entrySha256);
    assert.equal(workspace.getConfiguration('commentTranslate').get('source'), config.source);
    const local = vscode.extensions.getExtension('ct-acceptance.host-driver');
    const provider = await local.activate();
    await extension.activate();
    assert.ok(extension.isActive);
    record.installed.active = true;
    await provider.ready; // The translation manager selects sources asynchronously.
    const registered = new Set(await commands.getCommands(true));
    const declared = manifest.contributes.commands.map(item => item.command);
    assert.ok(declared.includes(previewCommand) && declared.includes('commentTranslate.select'));
    for (const name of declared) assert.ok(registered.has(name), 'missing command ' + name);
    record.commands = declared;
    record.requests = provider.requests;
    return provider;
}

async function withSource(config, record, name, text, exercise) {
    const file = path.join(config.workspace, name);
    const bytes = Buffer.from(text);
    fs.writeFileSync(file, bytes, { flag: 'wx' });
    const document = await workspace.openTextDocument(vscode.Uri.file(file));
    const version = document.version;
    const source = { name, sha256: digest(bytes), eol: text.includes('\r\n') ? 'CRLF' : 'LF' };
    record.sources.push(source);
    function unchanged() {
        assert.deepEqual(fs.readFileSync(file), bytes);
        assert.equal(document.isDirty, false);
        assert.equal(document.version, version);
        assert.equal(document.getText(), text);
        assert.equal(document.eol, vscode.EndOfLine[source.eol]);
    }
    unchanged();
    try {
        return await exercise(document);
    } finally {
        unchanged();
        source.unchanged = true;
    }
}

// cld3-asm 4.0.0 embeds the same WASM in its Node and browser loaders.
// Count only these bytes, never unrelated instantiations such as Oniguruma.
function observeCld3(record) {
    const sha = cld3Digest;
    const original = WebAssembly.instantiate;
    const probe = record.wasm = { sha256: sha, starts: 0, completed: 0, beforeFirstCompletion: 0 };
    WebAssembly.instantiate = function (bytes, ...args) {
        const match = bytes?.byteLength === 744144 &&
            digest(new Uint8Array(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, bytes.byteLength)) === sha;
        if (match) {
            probe.starts++;
            if (!probe.completed) probe.beforeFirstCompletion++;
        }
        const result = original.call(this, bytes, ...args);
        if (match) result.then(() => probe.completed++, () => {});
        return result;
    };
    return () => { WebAssembly.instantiate = original; };
}

async function hover(document, provider, record, count) {
    const collection = languages.createDiagnosticCollection('ct-host');
    const range = new vscode.Range(0, 0, 0, 4);
    const runs = record.hover = [];
    try {
        for (const round of count === 64 ? ['cold', 'warm'] : ['smoke']) {
            const lines = paragraphs(round);
            const diagnostic = new vscode.Diagnostic(range, lines.join('\n\n'));
            diagnostic.source = 'ct-host';
            collection.set(document.uri, [diagnostic]);
            assert.ok(languages.getDiagnostics(document.uri).some(d => d.message === diagnostic.message));
            const offset = provider.requests.length;
            const before = record.wasm?.starts;
            if (round === 'cold') assert.equal(before, 0, 'cld3 was prewarmed');
            const start = performance.now();
            const hovers = await commands.executeCommand('vscode.executeHoverProvider', document.uri, range.start);
            const values = hovers.flatMap(h => h.contents.map(c => typeof c === 'string' ? c : c.value));
            const run = { round, elapsedMs: performance.now() - start, values };
            runs.push(run);
            if (record.wasm) {
                run.initializations = record.wasm.starts - before;
                assert.equal(record.wasm.starts, record.wasm.completed);
            }
            const inputs = provider.requests.slice(offset).flatMap(r => r.text.split('\n'));
            assert.deepEqual(inputs, lines);
            const actual = values.flatMap(value => value.match(/LOCAL Read the full description for the \w+ sample number \d+\./g) || []);
            assert.deepEqual(actual, lines.map(line => 'LOCAL ' + line));
            run.translated = actual.length;
        }
    } finally {
        collection.dispose();
    }
    if (count !== 64) return null;
    const [cold, warm] = runs;
    assert.equal(record.wasm.beforeFirstCompletion, cold.initializations);
    return checkLoads(cold.initializations, warm.initializations);
}

async function preview(document, provider, config, record) {
    const isInline = config.phase === '319';
    const view = record.preview = {};
    const offset = provider.requests.length;
    const first = Promise.withResolvers();
    const second = Promise.withResolvers();
    provider.hold(text => text === 'literal' ? second.promise : first.promise);
    try {
        await window.showTextDocument(document, { preview: false });
        assert.equal(window.activeTextEditor.document, document);
        await commands.executeCommand(previewCommand);
        const target = await until('matching virtual document', () => workspace.textDocuments.find(doc =>
            doc.uri.scheme === 'translated-markdown' && doc.uri.authority === 'preview' &&
            doc.uri.path === document.uri.path && doc.uri.query === document.uri.toString()));
        view.uri = target.uri.toString();
        const snapshot = () => lf(target.getText());
        await until('local translation request', () => provider.requests.length > offset);
        view.loading = snapshot();
        assert.ok(view.loading.includes('class="ct-loading"'));
        first.resolve();
        if (isInline) {
            await until('first translated batch', () => snapshot().includes('Batch one') &&
                provider.requests.some(r => r.text === 'literal'));
            view.intermediate = snapshot();
        }
        second.resolve();
        view.final = await until('completed preview', () => {
            const text = snapshot();
            return text && !text.includes('ct-loading') && text;
        });
        const raw = Buffer.from(await workspace.fs.readFile(target.uri));
        view.rawSha256 = digest(raw);
        assert.equal(lf(raw.toString()), view.final);
        view.requests = provider.requests.slice(offset).map(r => r.text);
        if (isInline || config.capture) {
            view.rendered = await until('final Markdown tokens', () =>
                provider.renders.find(render => lf(render.text).trimEnd() === view.final));
        }
        const code = isInline ? checkInline(view) : checkFence(view, config.phase === '316');
        if (config.capture) {
            await until('visible preview tab', () =>
                window.tabGroups.all.some(group => group.activeTab?.input instanceof vscode.TabInputWebview));
            // Allow the webview to paint after the renderer has seen the completed document.
            await delay(1500);
            require('./capture').capture(config.capture);
            view.screenshot = 'preview.png';
        }
        return code;
    } finally {
        first.resolve();
        second.resolve();
        provider.hold(undefined);
    }
}

exports.run = async () => {
    const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf8'));
    const record = { runId: config.runId, phase: config.phase, host: vscode.version, sources: [] };
    const restore = config.phase === '328' && observeCld3(record);
    try {
        assert.equal(vscode.version, config.desktop);
        assert.equal(workspace.workspaceFolders.length, 1);
        assert.equal(realPath(workspace.workspaceFolders[0].uri.fsPath), realPath(config.workspace));
        const provider = await installed(config, record);
        assert.equal(provider.requests.length, 0);
        let regression = null;
        if (['smoke', '328'].includes(config.phase)) {
            regression = await withSource(config, record, 'hover.txt', 'Test\n', doc =>
                hover(doc, provider, record, config.phase === '328' ? 64 : 1));
        }
        if (config.phase === 'editor') {
            await require('./editor').exercise(config, record, provider, until, withSource);
        } else if (config.phase !== '328') {
            const text = (config.phase === '319' ? inline : fence).join(config.phase === '316' ? '\r\n' : '\n');
            regression = await withSource(config, record, 'preview.md', text, doc =>
                preview(doc, provider, config, record));
        }
        assert.ok(provider.requests.length && provider.requests.every(r => r.to === 'zh-CN'));
        record.code = regression || 'PASS';
    } catch (error) {
        record.error = error.stack;
        throw error;
    } finally {
        if (restore) restore();
        fs.writeFileSync(config.result, JSON.stringify(record, null, 2), { flag: 'wx' });
    }
};
