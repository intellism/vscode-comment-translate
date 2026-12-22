'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const original = 'Keep this | Translate these words | and this';
const phrase = 'Translate these words';
const paragraph = 'This paragraph should be translated during immersive reading.';
const alternate = 'ct-acceptance.host-driver-alternate';

// Use the real picker. No network provider is called even if the item order changes.
async function switchSource(commands, workspace, until) {
    const { extensions } = require('vscode');
    // Four built-ins precede the registered extensions, including the packaged Ali Cloud source.
    // The extension collection can have a different order on different desktops.
    const choices = extensions.all.flatMap(ext =>
        (ext.packageJSON.contributes?.translates || []).map(item => ext.id + '-' + item.translate));
    const position = choices.indexOf(alternate);
    assert.ok(position >= 0, 'missing offline provider');
    const picker = commands.executeCommand('commentTranslate.changeTranslateSource');
    // The picker has no public ready event.
    await new Promise(resolve => setTimeout(resolve, 500));
    for (let i = 0; i < 4 + position; i++) await commands.executeCommand('workbench.action.quickOpenSelectNext');
    await commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
    await picker;
    const get = () => workspace.getConfiguration('commentTranslate').get('source');
    await until('second local translator selected, got ' + get(), () => get() === alternate);
    return get();
}

async function exercise(config, record, provider, until, withSource) {
    const { window, commands, workspace, Selection, Uri } = require('vscode');
    const settings = () => workspace.getConfiguration('commentTranslate');
    const result = record.editor = { replacements: [] };
    assert.equal(settings().get('selectTargetLanguageWhenReplacing'), false);
    assert.equal(settings().get('browse.mode'), 'contrast');
    await withSource(config, record, 'read.txt', paragraph + '\n', async doc => {
        await window.showTextDocument(doc);
        await commands.executeCommand('commentTranslate.toggleDocumentBrowseMode');
        await until('immersive paragraph', () => provider.requests.some(r => r.text === paragraph));
        await commands.executeCommand('commentTranslate.toggleDocumentBrowseMode');
    });
    const file = path.join(config.workspace, 'edit.txt');
    fs.writeFileSync(file, original, { flag: 'wx' });
    const doc = await workspace.openTextDocument(Uri.file(file));
    const editor = await window.showTextDocument(doc, { preview: false });
    const start = original.indexOf(phrase);
    for (const prefix of ['LOCAL ', 'ALT LOCAL ']) {
        if (result.replacements.length) result.source = await switchSource(commands, workspace, until);
        assert.equal(window.activeTextEditor.document, doc);
        editor.selection = new Selection(0, start, 0, start + phrase.length);
        const before = doc.version;
        await commands.executeCommand('commentTranslate.replaceSelections');
        await until('selection replacement', () => doc.version > before);
        const edited = doc.getText();
        assert.equal(edited, original.replace(phrase, prefix + phrase));
        assert.ok(doc.isDirty);
        assert.equal(fs.readFileSync(file, 'utf8'), original);
        await commands.executeCommand('undo');
        await until('one-step undo', () => !doc.isDirty && doc.getText() === original);
        result.replacements.push({ edited, restored: doc.getText() });
    }
    assert.equal(fs.readFileSync(file, 'utf8'), original);
    const persisted = JSON.parse(fs.readFileSync(path.join(config.workspace, '.vscode', 'settings.json'), 'utf8'));
    assert.equal(persisted['commentTranslate.source'], alternate);
    result.target = persisted['commentTranslate.targetLanguage'];
    result.browseMode = persisted['commentTranslate.browse.mode'];
    result.disk = fs.readFileSync(file, 'utf8');
}

// Recheck the exercise from the parent. Only this fixture is intended to change in memory.
function verify(record, source) {
    assert.deepEqual(record.sources, [source('read.txt', paragraph + '\n')]);
    assert.deepEqual(record.editor, {
        source: alternate, target: 'zh-CN', browseMode: 'contrast', disk: original,
        replacements: [
            { edited: 'Keep this | LOCAL Translate these words | and this', restored: original },
            { edited: 'Keep this | ALT LOCAL Translate these words | and this', restored: original }
        ]
    });
    assert.deepEqual(record.requests.map(r => [r.text, r.to, r.response]), [
        [paragraph, 'zh-CN', 'LOCAL ' + paragraph],
        [phrase, 'zh-CN', 'LOCAL ' + phrase],
        [phrase, 'zh-CN', 'ALT LOCAL ' + phrase]
    ]);
}
module.exports = { exercise, verify };
