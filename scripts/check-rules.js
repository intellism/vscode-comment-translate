const fs = require('node:fs');
const path = require('node:path').posix;
const ts = require('typescript');
const { files, compare } = require('./repository');
const exceptions = require('./exceptions.json');

function inspectSource(file, source, imports, commands) {
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
    const pure = file.startsWith('src/core/') || file === 'src/syntax/markdownDocument.ts';

    function dependency(specifier) {
        const target = specifier.startsWith('.')
            ? path.join(path.dirname(file), specifier).replace(/\.[jt]s$/, '')
            : specifier;
        if (target === 'src/extension') imports.add(file);
        if (pure && target !== 'marked' && !target.startsWith('src/core/')) {
            throw new Error(file + ' must stay pure. Move ' + specifier + ' to an adapter.');
        }
    }

    function visit(node) {
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
            dependency(node.moduleSpecifier.text);
        } else if (ts.isExternalModuleReference(node) && ts.isStringLiteralLike(node.expression)) {
            dependency(node.expression.text);
        } else if (ts.isCallExpression(node)) {
            const callee = node.expression;
            const [arg] = node.arguments;
            if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require')) {
                if (arg && ts.isStringLiteralLike(arg)) dependency(arg.text);
                else if (pure) throw new Error(file + ' has a computed dependency');
            } else if (ts.isPropertyAccessExpression(callee) &&
                ['registerCommand', 'registerTextEditorCommand'].includes(callee.name.text) &&
                arg && ts.isStringLiteralLike(arg)) {
                commands.add(arg.text);
            }
        }
        ts.forEachChild(node, visit);
    }
    visit(tree);
}

function checkManifest(manifest, commands, defaults, locales, missingTranslations) {
    for (const { command } of manifest.contributes.commands) {
        if (!commands.has(command)) throw new Error('Unregistered command ' + command);
    }
    const valid = value => typeof value === 'string' && value.trim().length > 0;
    for (const [, key] of JSON.stringify(manifest).matchAll(/"%([^%"]+)%"/g)) {
        if (!valid(defaults[key])) throw new Error('Missing package.nls.json key ' + key);
    }
    const missing = [];
    for (const [locale, messages] of Object.entries(locales)) {
        for (const key of Object.keys(defaults)) {
            if (!valid(messages[key])) missing.push(locale + ' ' + key);
        }
    }
    const allowed = Object.entries(missingTranslations).flatMap(([key, languages]) =>
        languages.map(locale => locale + ' ' + key));
    compare('translation gap', missing, allowed);
}

function checkRules() {
    const imports = new Set();
    const commands = new Set();
    const locales = {};
    for (const file of files()) {
        if (/^src\/.*\.[cm]?[jt]sx?$/.test(file)) {
            inspectSource(file, fs.readFileSync(file, 'utf8'), imports, commands);
        }
        const locale = file.match(/^package\.nls\.([^.]+)\.json$/);
        if (locale) locales[locale[1]] = JSON.parse(fs.readFileSync(file, 'utf8'));
    }
    compare('import of src/extension', imports, exceptions.importsOfEntryPoint);
    for (const locale of ['de', 'es', 'fr', 'it', 'jp', 'ko', 'ru', 'zh-cn']) {
        if (!locales[locale]) throw new Error('Missing package.nls.' + locale + '.json');
    }
    const manifest = require('../package.json');
    checkManifest(manifest, commands, require('../package.nls.json'), locales, exceptions.missingTranslations);
    console.log('Checked dependency boundaries, %d public commands and %d locales.',
        manifest.contributes.commands.length, Object.keys(locales).length);
}

if (require.main === module) checkRules();
module.exports = { inspectSource, checkManifest };
