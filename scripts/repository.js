const { execFileSync } = require('node:child_process');
const { existsSync } = require('node:fs');

// Include new local files even before git add, and ignore unstaged deletions.
function files() {
    const output = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
    return output.toString().split('\0').filter(file => file && existsSync(file));
}

function compare(label, actual, expected) {
    const found = new Set(actual);
    const wanted = new Set(expected);
    const errors = [];
    for (const item of found) {
        if (!wanted.has(item)) errors.push('Unexpected ' + label + ' — ' + item);
    }
    for (const item of wanted) {
        if (!found.has(item)) errors.push('Missing ' + label + ' — ' + item);
    }
    if (errors.length) throw new Error(errors.join('\n'));
}

module.exports = { files, compare };
