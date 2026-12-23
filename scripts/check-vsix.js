const fs = require('node:fs');
const path = require('node:path').posix;
const { execFileSync } = require('node:child_process');
const { files, compare } = require('./repository');

function checkArchive(entries, repositoryFiles, manifest, wasm) {
    const shipped = repositoryFiles.filter(file =>
        file.startsWith('resources/') || /^package\.nls(\.[^.]+)?\.json$/.test(file));
    const entry = path.normalize(manifest.main).replace(/\.js$/, '') + '.js';
    if (!wasm.length) throw new Error('No WASM in production build');
    const expected = [
        'package.json', 'readme.md', 'changelog.md', 'LICENSE.txt', manifest.icon, 'icon_mini.png',
        entry, entry + '.LICENSE.txt', ...wasm.map(name => 'dist/' + name), ...shipped
    ];
    compare('VSIX file', entries, [
        'extension.vsixmanifest', '[Content_Types].xml', ...expected.map(name => 'extension/' + name)
    ]);
}

if (require.main === module) {
    const archive = process.argv[2];
    if (!archive) throw new Error('Usage: npm run check:vsix -- path/to/package.vsix');
    const entries = execFileSync('unzip', ['-Z1', archive], { encoding: 'utf8' }).trim().split(/\r?\n/);
    const wasm = fs.readdirSync('dist').filter(name => name.endsWith('.wasm'));
    const manifest = require('../package.json');
    checkArchive(entries, files(), manifest, wasm);
    execFileSync('python3', [require.resolve('./check_vsix_icon.py'), archive, manifest.icon],
        { stdio: 'inherit' });
    console.log('Verified %d files in %s', entries.length, archive);
}
module.exports = { checkArchive };
